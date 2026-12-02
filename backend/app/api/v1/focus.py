from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import create_row, dump_model, owned, update_row
from app.api.deps import get_current_user
from app.db.models import FocusSession, TaskComment
from app.db.session import get_session
from app.services.sync_engine import acquire_user_sync_lock, commit_entity, find_active_focus

router = APIRouter(prefix="/focus", tags=["focus"])


async def _broadcast(request: Request, user_id: UUID, session: FocusSession):
    hub = getattr(request.app.state, "ws_hub", None)
    if hub is None:
        from app.ws.hub import hub as hub_instance
        hub = hub_instance
    await hub.broadcast(user_id, "focus_state_changed", dump_model(session))


@router.post("/start", status_code=201)
async def start_focus(data: dict[str, Any], request: Request, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    await acquire_user_sync_lock(db, user.id)
    if await find_active_focus(db, user.id):
        raise HTTPException(409, "A focus session is already active")
    data.setdefault("mode", "stopwatch")
    data["status"] = "running"
    data.setdefault("started_at", datetime.now(UTC).isoformat())
    data.setdefault("actual_seconds", 0)
    session = await create_row(db, FocusSession, user.id, data)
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
async def stop_focus(session_id: UUID, request: Request, data: dict[str, Any] | None = None, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    session = await owned(db, FocusSession, user.id, session_id, for_write=True)
    if session.status == "running":
        now = datetime.now(UTC)
        started = session.started_at if session.started_at.tzinfo else session.started_at.replace(tzinfo=UTC)
        session.actual_seconds += max(0, int((now - started).total_seconds()))
    session.status, session.ended_at = "completed", datetime.now(UTC)
    if data and data.get("note"):
        session.note = data["note"]
    session.version += 1
    await commit_entity(db, session)
    await _broadcast(request, user.id, session)
    return dump_model(session)


@router.post("/{session_id}/log", status_code=201)
async def log_focus(session_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    session = await owned(db, FocusSession, user.id, session_id, for_write=True)
    session.note = data.get("note", session.note)
    if "actual_seconds" in data:
        session.actual_seconds = int(data["actual_seconds"])
    session.version += 1
    await commit_entity(db, session)
    return dump_model(session)


@router.get("/stats")
async def focus_stats(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    rows = (await db.execute(select(func.count(FocusSession.id), func.coalesce(func.sum(FocusSession.actual_seconds), 0)).where(FocusSession.user_id == user.id, FocusSession.status == "completed", FocusSession.deleted_at.is_(None)))).one()
    return {"sessions": rows[0], "actual_seconds": int(rows[1])}
