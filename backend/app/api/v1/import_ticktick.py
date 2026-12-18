import csv
import io
from datetime import datetime, timezone
from uuid import uuid5

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.models import Project, Subtask, Tag, Task, TaskComment, User
from app.db.session import get_session
from app.services.sync_engine import acquire_user_sync_lock, commit_changes, record_change

router = APIRouter(prefix="/import", tags=["import"])
MAX_TICKTICK_CSV_BYTES = 10 * 1024 * 1024
MAX_TICKTICK_CSV_ROWS = 10_000


def _header_key(value: str) -> str:
    return " ".join(value.strip().lstrip("\ufeff").lower().split())


def _pick(row: dict[str, str], *names: str) -> str:
    normalized = {_header_key(key): value.strip() for key, value in row.items() if key and value is not None}
    for name in names:
        if normalized.get(_header_key(name)):
            return normalized[_header_key(name)]
    return ""


def _parse_datetime(value: str) -> datetime | None:
    if not value:
        return None
    for pattern in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d", "%m/%d/%Y %H:%M"):
        try:
            return datetime.strptime(value, pattern).replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _read_rows(raw: bytes | bytearray) -> list[dict[str, str]]:
    encodings = ("utf-16",) if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else ("utf-8-sig", "gb18030")
    for encoding in encodings:
        try:
            text = raw.decode(encoding)
        except UnicodeError:
            continue
        break
    else:
        raise HTTPException(400, "CSV file encoding is unsupported")

    try:
        reader = csv.reader(io.StringIO(text), strict=True)
        for columns in reader:
            if {_header_key(column) for column in columns} & {"task name", "title", "task", "任务名称", "标题"}:
                rows: list[dict[str, str]] = []
                for values in reader:
                    if not any(values):
                        continue
                    if len(rows) >= MAX_TICKTICK_CSV_ROWS:
                        raise HTTPException(413, "CSV row limit exceeded")
                    rows.append(dict(zip(columns, values)))
                return rows
    except csv.Error:
        raise HTTPException(400, "Invalid CSV data") from None
    raise HTTPException(400, "CSV task header not found")


def _completed(row: dict[str, str]) -> bool:
    return bool(_pick(row, "Completed Time", "Completed Date", "完成时间")) or _pick(
        row, "Status", "状态"
    ).lower() in {"2", "completed", "done", "已完成"}


@router.post("/ticktick-csv")
async def import_ticktick_csv(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    if file.size is not None and file.size > MAX_TICKTICK_CSV_BYTES:
        raise HTTPException(413, "Payload Too Large")
    raw = bytearray()
    while chunk := await file.read(64 * 1024):
        if len(raw) + len(chunk) > MAX_TICKTICK_CSV_BYTES:
            raise HTTPException(413, "Payload Too Large")
        raw.extend(chunk)
    rows = _read_rows(raw)
    del raw
    await acquire_user_sync_lock(session, user.id)
    projects: dict[tuple[str, bool, object], Project] = {}
    tags: dict[str, Tag] = {}
    task_ids = {}
    children = []
    changes = []
    imported = skipped = 0

    async def get_project(name: str, is_folder: bool, parent_id=None) -> Project:
        key = name, is_folder, parent_id
        if key not in projects:
            project = await session.scalar(
                select(Project).where(
                    Project.user_id == user.id, Project.name == name,
                    Project.is_folder == is_folder, Project.parent_id == parent_id,
                    Project.deleted_at.is_(None),
                ).order_by(Project.sort_order, Project.created_at)
            )
            if project is None:
                project = Project(user_id=user.id, name=name, is_folder=is_folder, parent_id=parent_id)
                session.add(project)
                await session.flush()
                changes.append(record_change(session, "project", project))
            projects[key] = project
        return projects[key]

    for row in rows:
        title = _pick(row, "Task Name", "Title", "Task", "任务名称", "标题")
        if not title:
            skipped += 1
            continue
        source_id = _pick(row, "Task ID", "taskId", "ID")
        parent_source_id = _pick(row, "Parent ID", "parentId")
        if parent_source_id and parent_source_id != "0":
            children.append((row, title, source_id, parent_source_id))
            continue
        folder_name = _pick(row, "Folder Name", "文件夹")
        folder = await get_project(folder_name, True) if folder_name else None
        list_name = _pick(row, "List Name", "List", "Folder", "清单名称", "清单")
        project = await get_project(list_name, False, folder.id if folder else None) if list_name else None
        project_id = project.id if project else None
        due_at = _parse_datetime(_pick(row, "Due Date", "Due", "截止日期"))
        task_id = uuid5(user.id, f"ticktick:task:{source_id}") if source_id else None
        existing = await session.get(Task, task_id) if task_id else await session.scalar(
            select(Task).where(
                Task.user_id == user.id, Task.project_id == project_id,
                Task.title == title, Task.due_at == due_at, Task.deleted_at.is_(None),
            )
        )
        if existing:
            task_ids[source_id] = existing.id
            skipped += 1
            continue

        tag_ids = []
        for tag_name in filter(None, (part.strip() for part in _pick(row, "Tags", "标签").replace(";", ",").split(","))):
            tag = tags.get(tag_name)
            if tag is None:
                tag = await session.scalar(
                    select(Tag).where(Tag.user_id == user.id, Tag.name == tag_name, Tag.deleted_at.is_(None))
                )
                if tag is None:
                    tag = Tag(user_id=user.id, name=tag_name)
                    session.add(tag)
                    await session.flush()
                    changes.append(record_change(session, "tag", tag))
                tags[tag_name] = tag
            tag_ids.append(str(tag.id))
        completed = _completed(row)
        completed_at = _parse_datetime(_pick(row, "Completed Time", "Completed Date", "完成时间"))
        try:
            priority = int(_pick(row, "Priority") or 0)
        except ValueError:
            priority = 0
        # TickTick exports commonly use 0/1/3/5, map those values onto DailyOS 0-3.
        priority = {0: 0, 1: 1, 3: 2, 5: 3}.get(priority, min(3, max(0, priority)))
        task = Task(
            user_id=user.id,
            id=task_id,
            project_id=project_id,
            title=title,
            content=_pick(row, "Content", "Description", "内容") or None,
            priority=priority,
            status="completed" if completed else "todo",
            completed_at=completed_at,
            due_at=due_at,
            start_at=_parse_datetime(_pick(row, "Start Date", "Start")),
            is_all_day=_pick(row, "Is All Day").lower() in {"true", "yes", "1"},
            timezone=_pick(row, "Time Zone", "Timezone") or None,
            tag_ids_json=tag_ids,
        )
        session.add(task)
        await session.flush()
        changes.append(record_change(session, "task", task))
        if source_id:
            task_ids[source_id] = task.id
        note = _pick(row, "Notes", "Note", "Memo", "备注")
        if note:
            comment = TaskComment(user_id=user.id, task_id=task.id, content=note)
            session.add(comment)
            await session.flush()
            changes.append(record_change(session, "task_comment", comment))
        imported += 1

    for position, (row, title, source_id, parent_source_id) in enumerate(children):
        parent_id = task_ids.get(parent_source_id) or uuid5(user.id, f"ticktick:task:{parent_source_id}")
        parent = await session.get(Task, parent_id)
        child_id = uuid5(user.id, f"ticktick:subtask:{source_id or f'{parent_source_id}:{position}:{title}'}")
        if parent is None or parent.deleted_at is not None or await session.get(Subtask, child_id):
            skipped += 1
            continue
        subtask = Subtask(
            id=child_id, user_id=user.id, task_id=parent_id, title=title,
            is_completed=_completed(row), sort_order=position,
        )
        session.add(subtask)
        await session.flush()
        changes.append(record_change(session, "subtask", subtask))
        imported += 1

    await commit_changes(session, changes)
    return {"imported": imported, "skipped": skipped}
