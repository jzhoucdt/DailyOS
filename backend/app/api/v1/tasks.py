from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import create_row, dump_model, owned, update_row
from app.api.deps import get_current_user
from app.db.models import FocusSession, Project, Subtask, Tag, Task, TaskComment, UserPreference
from app.db.session import get_session
from app.services.lunar_holiday import date_metadata
from app.services.reminders import default_reminder_offsets
from app.services.sync_engine import TaskStatus, commit_entity

router = APIRouter(tags=["tasks"])


class TaskWrite(BaseModel):
    model_config = ConfigDict(extra="allow")

    status: TaskStatus = "todo"
    completed_at: datetime | None = None


@router.get("/tasks")
async def list_tasks(
    status: TaskStatus | None = None, project_id: UUID | None = None, include_completed: bool = False,
    user=Depends(get_current_user), db: AsyncSession = Depends(get_session),
):
    query = select(Task).where(Task.user_id == user.id, Task.deleted_at.is_(None))
    if status is not None:
        query = query.where(Task.status == status)
    elif not include_completed:
        query = query.where(Task.status != "abandoned")
    if project_id:
        query = query.where(Task.project_id == project_id)
    rows = (await db.scalars(query.order_by(Task.sort_order, Task.created_at))).all()
    return [dump_model(row) for row in rows]


@router.post("/tasks", status_code=201)
async def create_task(data: TaskWrite, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    values = data.model_dump(exclude_unset=True)
    if not values.get("title"):
        raise HTTPException(422, "title is required")
    if "reminder_offsets_json" not in values:
        values["reminder_offsets_json"] = default_reminder_offsets(values.get("start_at"), values.get("due_at"))
    return dump_model(await create_row(db, Task, user.id, values))


@router.get("/tasks/{task_id}")
async def get_task(task_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    task = await owned(db, Task, user.id, task_id)
    result = dump_model(task)
    result["subtasks"] = [dump_model(row) for row in (await db.scalars(select(Subtask).where(Subtask.user_id == user.id, Subtask.task_id == task.id, Subtask.deleted_at.is_(None)).order_by(Subtask.sort_order))).all()]
    result["comments"] = [dump_model(row) for row in (await db.scalars(select(TaskComment).where(TaskComment.user_id == user.id, TaskComment.task_id == task.id, TaskComment.deleted_at.is_(None)).order_by(TaskComment.created_at))).all()]
    return result


@router.patch("/tasks/{task_id}")
async def patch_task(task_id: UUID, data: TaskWrite, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, Task, user.id, task_id, for_write=True)
    was_completed = row.status == "completed"
    update_row(row, data.model_dump(exclude_unset=True))
    await commit_entity(db, row, repeat_task=row.status == "completed" and not was_completed)
    return dump_model(row)


@router.post("/tasks/{task_id}/abandon")
async def abandon_task(task_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, Task, user.id, task_id, for_write=True)
    update_row(row, {"status": "abandoned"})
    await commit_entity(db, row)
    return dump_model(row)


@router.delete("/tasks/{task_id}", status_code=204)
async def delete_task(task_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, Task, user.id, task_id, for_write=True)
    row.deleted_at, row.version = datetime.now(UTC), row.version + 1
    await commit_entity(db, row, "delete")


@router.post("/tasks/{task_id}/subtasks", status_code=201)
async def create_subtask(task_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    await owned(db, Task, user.id, task_id)
    data["task_id"] = task_id
    return dump_model(await create_row(db, Subtask, user.id, data))


@router.patch("/subtasks/{subtask_id}")
async def patch_subtask(subtask_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, Subtask, user.id, subtask_id, for_write=True)
    update_row(row, data)
    await commit_entity(db, row)
    return dump_model(row)


@router.get("/subtasks/{subtask_id}")
async def get_subtask(subtask_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    return dump_model(await owned(db, Subtask, user.id, subtask_id))


@router.delete("/subtasks/{subtask_id}", status_code=204)
async def delete_subtask(subtask_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, Subtask, user.id, subtask_id, for_write=True)
    row.deleted_at, row.version = datetime.now(UTC), row.version + 1
    await commit_entity(db, row, "delete")


async def _create_comment(task_id: UUID, data: dict[str, Any], kind: str, user, db: AsyncSession):
    await owned(db, Task, user.id, task_id)
    data.update(task_id=task_id, kind=kind)
    return dump_model(await create_row(db, TaskComment, user.id, data))


@router.post("/tasks/{task_id}/comments", status_code=201)
async def create_comment(task_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    return await _create_comment(task_id, data, "comment", user, db)


@router.post("/tasks/{task_id}/logs", status_code=201)
async def create_task_log(task_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    return await _create_comment(task_id, data, "log", user, db)


@router.patch("/task-comments/{comment_id}")
async def patch_comment(comment_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, TaskComment, user.id, comment_id, for_write=True)
    update_row(row, data)
    await commit_entity(db, row)
    return dump_model(row)


@router.get("/task-comments/{comment_id}")
async def get_comment(comment_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    return dump_model(await owned(db, TaskComment, user.id, comment_id))


@router.delete("/task-comments/{comment_id}", status_code=204)
async def delete_comment(comment_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, TaskComment, user.id, comment_id, for_write=True)
    row.deleted_at, row.version = datetime.now(UTC), row.version + 1
    await commit_entity(db, row, "delete")


@router.get("/calendar/week")
async def week_view(start: date = Query(...), user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    start_day = start - timedelta(days=start.weekday())
    end_day = start_day + timedelta(days=7)
    start_dt = datetime.combine(start_day, time.min)
    end_dt = datetime.combine(end_day, time.min)
    tasks = (await db.scalars(select(Task).where(
        Task.user_id == user.id,
        Task.deleted_at.is_(None),
        Task.status != "abandoned",
        or_(
            and_(Task.start_at >= start_dt, Task.start_at < end_dt),
            and_(Task.due_at >= start_dt, Task.due_at < end_dt),
            and_(Task.start_at.is_(None), Task.due_at.is_(None)),
        ),
    ).order_by(Task.start_at, Task.sort_order))).all()
    mode = "tag"
    preference = await db.get(UserPreference, user.id)
    if preference:
        mode = preference.prefs_json.get("weekColorMode", "tag")
    projects = {row.id: row for row in (await db.scalars(select(Project).where(Project.user_id == user.id, Project.deleted_at.is_(None)))).all()}
    tags = {str(row.id): row for row in (await db.scalars(select(Tag).where(Tag.user_id == user.id, Tag.deleted_at.is_(None)))).all()}
    palette = {0: "#8A8A8A", 1: "#3B82F6", 2: "#F59E0B", 3: "#EF4444"}
    task_rows = []
    for task in tasks:
        record = dump_model(task)
        color, opacity = None, 1.0
        if mode == "priority":
            color = palette.get(task.priority, palette[0])
        elif mode == "project" and task.project_id in projects:
            color = projects[task.project_id].color_hex
        elif mode == "tag":
            tag_id = str(task.tag_ids_json[0]) if task.tag_ids_json else None
            if tag_id in tags:
                color, opacity = tags[tag_id].color_hex, tags[tag_id].opacity
        record["resolved_color"] = color
        record["resolved_opacity"] = opacity
        task_rows.append(record)
    sessions = (await db.scalars(select(FocusSession).where(FocusSession.user_id == user.id, FocusSession.deleted_at.is_(None), FocusSession.started_at >= start_dt, FocusSession.started_at < end_dt))).all()
    return {"start": start_day.isoformat(), "end": (end_day - timedelta(days=1)).isoformat(), "color_mode": mode, "tasks": task_rows, "timeblocks": [dump_model(row) for row in sessions], "days": [date_metadata(start_day + timedelta(days=i)) for i in range(7)]}
