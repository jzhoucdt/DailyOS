from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, BeforeValidator, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import create_row, dump_model, owned, update_row
from app.api.deps import get_current_user
from app.db.models import FocusSession, Task
from app.db.session import get_session
from app.services.sync_engine import ACTIVE_FOCUS_STATUSES, acquire_user_sync_lock, commit_entity, find_active_focus

router = APIRouter(prefix="/focus", tags=["focus"])
MAX_ACTUAL_SECONDS = 2_147_483_647  # PostgreSQL integer column limit.
FocusDuration = Annotated[int, Field(strict=True, ge=0, le=MAX_ACTUAL_SECONDS)]


def _parse_focus_datetime(value: object) -> datetime:
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    if not isinstance(value, datetime):
        raise ValueError("Expected an ISO 8601 datetime")
    try:
        return value.replace(tzinfo=value.tzinfo or UTC).astimezone(UTC)
    except OverflowError as exc:
        raise ValueError("Datetime is out of range in UTC") from exc


FocusDatetime = Annotated[datetime, BeforeValidator(_parse_focus_datetime)]


class FocusStart(BaseModel):
    mode: Literal["stopwatch", "pomodoro"] = "stopwatch"
    planned_minutes: Annotated[int, Field(strict=True, ge=1, le=180)] | None = None
    actual_seconds: FocusDuration = 0
    task_id: UUID | None = None
    note: str | None = None
    started_at: FocusDatetime = Field(default_factory=lambda: datetime.now(UTC))
    ended_at: FocusDatetime | None = None


class FocusStop(BaseModel):
    note: str | None = None
    ended_at: FocusDatetime | None = None


class FocusLog(BaseModel):
    note: str | None = None
    actual_seconds: FocusDuration = 0


async def _broadcast(request: Request, user_id: UUID, session: FocusSession):
    hub = getattr(request.app.state, "ws_hub", None)
    if hub is None:
        from app.ws.hub import hub as hub_instance
        hub = hub_instance
    await hub.broadcast(user_id, "focus_state_changed", dump_model(session))


@router.post("/start", status_code=201)
async def start_focus(data: FocusStart, request: Request, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    await acquire_user_sync_lock(db, user.id)
    if await find_active_focus(db, user.id):
        raise HTTPException(409, "A focus session is already active")
    if data.task_id is not None:
        task_id = await db.scalar(select(Task.id).where(
            Task.id == data.task_id, Task.user_id == user.id, Task.deleted_at.is_(None),
        ))
        if task_id is None:
            raise HTTPException(404, "Task not found")
    session = await create_row(db, FocusSession, user.id, {**data.model_dump(), "status": "running"})
    await _broadcast(request, user.id, session)
    return dump_model(session)


@router.post("/{session_id}/pause")
async def pause_focus(session_id: UUID, request: Request, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    session = await owned(db, FocusSession, user.id, session_id, for_write=True)
    if session.status != "running":
        raise HTTPException(409, "Session is not running")
    now = datetime.now(UTC)
    started = session.started_at if session.started_at.tzinfo else session.started_at.replace(tzinfo=UTC)
    session.actual_seconds += max(0, int((now - started).total_seconds()))
    session.status = "paused"
    session.version += 1
    await commit_entity(db, session)
    await _broadcast(request, user.id, session)
    return dump_model(session)


@router.post("/{session_id}/resume")
async def resume_focus(session_id: UUID, request: Request, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    session = await owned(db, FocusSession, user.id, session_id, for_write=True)
    if session.status != "paused":
        raise HTTPException(409, "Session is not paused")
    session.status, session.started_at = "running", datetime.now(UTC)
    session.version += 1
    await commit_entity(db, session)
    await _broadcast(request, user.id, session)
    return dump_model(session)


@router.post("/{session_id}/stop")
async def stop_focus(session_id: UUID, request: Request, data: FocusStop | None = None, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    session = await owned(db, FocusSession, user.id, session_id, for_write=True)
    if session.status == "completed":
        return dump_model(session)
    if session.status not in ACTIVE_FOCUS_STATUSES:
        raise HTTPException(409, "Cannot stop an abandoned focus session")

    ended_at = data.ended_at if data and data.ended_at is not None else datetime.now(UTC)
    if session.status == "running":
        started = session.started_at if session.started_at.tzinfo else session.started_at.replace(tzinfo=UTC)
        actual_seconds = session.actual_seconds + max(0, int((ended_at - started).total_seconds()))
        if actual_seconds > MAX_ACTUAL_SECONDS:
            raise HTTPException(422, "Focus duration exceeds the maximum actual_seconds")
        session.actual_seconds = actual_seconds
    session.status, session.ended_at = "completed", ended_at
    if data and data.note:
        session.note = data.note
    session.version += 1
    await commit_entity(db, session)
    await _broadcast(request, user.id, session)
    return dump_model(session)


@router.post("/{session_id}/log", status_code=201)
async def log_focus(session_id: UUID, data: FocusLog, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    session = await owned(db, FocusSession, user.id, session_id, for_write=True)
    update_row(session, data.model_dump(exclude_unset=True))
    await commit_entity(db, session)
    return dump_model(session)


@router.get("/stats")
async def focus_stats(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    rows = (await db.execute(select(func.count(FocusSession.id), func.coalesce(func.sum(FocusSession.actual_seconds), 0)).where(FocusSession.user_id == user.id, FocusSession.status == "completed", FocusSession.deleted_at.is_(None)))).one()
    return {"sessions": rows[0], "actual_seconds": int(rows[1])}
