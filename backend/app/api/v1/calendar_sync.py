import asyncio
import logging
import re
import secrets
from dataclasses import asdict
from datetime import UTC, datetime
from hashlib import sha256
from itertools import batched
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, UploadFile
from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.models import CalendarFeedToken, Task, User
from app.db.session import get_session
from app.services.ical_service import parse_vcalendar, tasks_to_vcalendar
from app.services.sync_engine import acquire_user_sync_lock, commit_changes, record_change

router = APIRouter(prefix="/calendar", tags=["calendar"])
MAX_ICS_BYTES = 5 * 1024 * 1024
FEED_TOKEN_PATTERN = re.compile(r"[A-Za-z0-9_-]{43}")
FEED_PATH_PREFIX = "/api/v1/calendar/feed/"


def _redact_feed_access_log(record: logging.LogRecord) -> bool:
    args = record.args
    if isinstance(args, tuple) and len(args) == 5:
        path = args[2]
        if isinstance(path, str) and path.startswith(FEED_PATH_PREFIX):
            record.args = (*args[:2], f"{FEED_PATH_PREFIX}[redacted].ics", *args[3:])
    return True


def install_feed_access_log_filter() -> None:
    logging.getLogger("uvicorn.access").addFilter(_redact_feed_access_log)


def _native_task_id(uid: str) -> UUID | None:
    value, separator, domain = uid.partition("@")
    if not separator or domain != "dailyos":
        return None
    try:
        task_id = UUID(value)
    except ValueError:
        return None
    return task_id if str(task_id) == value else None


@router.post("/import-ics")
async def import_ics(
    file: UploadFile,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_session),
):
    try:
        if not (file.filename or "").lower().endswith(".ics"):
            raise HTTPException(422, "Upload an .ics file")
        if file.size is not None and file.size > MAX_ICS_BYTES:
            raise HTTPException(413, "ICS file exceeds the 5 MB limit")
        contents = await file.read(MAX_ICS_BYTES + 1)
    finally:
        await file.close()
    if len(contents) > MAX_ICS_BYTES:
        raise HTTPException(413, "ICS file exceeds the 5 MB limit")
    try:
        result = await asyncio.to_thread(parse_vcalendar, contents)
    except ValueError as exc:
        raise HTTPException(422, "Invalid iCalendar file") from exc

    created = updated = 0
    if result.items:
        await acquire_user_sync_lock(db, user.id)
        existing_by_uid: dict[str, Task] = {}
        native_by_id: dict[UUID, Task] = {}
        # Limit bind parameters on SQLite, including the generated UID fallback.
        for uids in batched(dict.fromkeys(item.ical_uid for item in result.items), 400):
            native_ids = [task_id for uid in uids if (task_id := _native_task_id(uid)) is not None]
            rows = await db.scalars(select(Task).where(
                Task.user_id == user.id,
                or_(Task.ical_uid.in_(uids), Task.ical_uid.is_(None) & Task.id.in_(native_ids)),
            ))
            for task in rows:
                if task.ical_uid is None:
                    native_by_id[task.id] = task
                else:
                    existing_by_uid[task.ical_uid] = task

        now = datetime.now(UTC)
        changed_tasks = []
        for item in result.items:
            task = existing_by_uid.get(item.ical_uid)
            if task is None:
                task = native_by_id.get(_native_task_id(item.ical_uid))
            values = asdict(item)
            if task is None:
                task = Task(user_id=user.id, **values)
                db.add(task)
                created += 1
            else:
                for field, value in values.items():
                    setattr(task, field, value)
                task.deleted_at = None
                task.version += 1
                task.updated_at = now
                updated += 1
            changed_tasks.append(task)

        await db.flush()
        changes = [record_change(db, "task", task) for task in changed_tasks]
        await commit_changes(db, changes)

    return {"created": created, "updated": updated, "skipped": result.skipped, "warnings": result.warnings}


async def _calendar_response(db: AsyncSession, user_id: UUID, headers: dict[str, str]) -> Response:
    tasks = (await db.scalars(
        select(Task).where(Task.user_id == user_id, Task.deleted_at.is_(None))
        .order_by(Task.created_at, Task.id)
    )).all()
    calendar = await asyncio.to_thread(tasks_to_vcalendar, tasks)
    return Response(calendar, media_type="text/calendar; charset=utf-8", headers=headers)


@router.get("/export.ics")
async def export_ics(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_session),
):
    return await _calendar_response(db, user.id, {
        "Content-Disposition": 'attachment; filename="dailyos.ics"',
        "Cache-Control": "no-store",
    })


def _hash_token(token: str) -> str:
    return sha256(token.encode("ascii")).hexdigest()


def _token_timestamp(value: datetime | None) -> str | None:
    return value.replace(tzinfo=value.tzinfo or UTC).astimezone(UTC).isoformat() if value else None


@router.get("/feed-token")
async def get_feed_token_status(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_session),
):
    created_at = await db.scalar(select(CalendarFeedToken.created_at).where(
        CalendarFeedToken.user_id == user.id, CalendarFeedToken.revoked_at.is_(None),
    ))
    return {"active": created_at is not None, "created_at": _token_timestamp(created_at)}


async def _revoke_active_feed(db: AsyncSession, user_id: UUID, now: datetime) -> None:
    await db.execute(update(CalendarFeedToken).where(
        CalendarFeedToken.user_id == user_id, CalendarFeedToken.revoked_at.is_(None),
    ).values(revoked_at=now))


@router.post("/feed-token")
async def rotate_feed_token(
    response: Response, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_session),
):
    await acquire_user_sync_lock(db, user.id)
    now = datetime.now(UTC)
    await _revoke_active_feed(db, user.id, now)
    token = secrets.token_urlsafe(32)
    db.add(CalendarFeedToken(user_id=user.id, token_hash=_hash_token(token), created_at=now))
    await db.commit()
    response.headers["Cache-Control"] = "no-store"
    return {
        "token": token,
        "feed_path": f"{FEED_PATH_PREFIX}{token}.ics",
        "created_at": now.isoformat(),
    }


@router.delete("/feed-token", status_code=204)
async def revoke_feed_token(
    user: User = Depends(get_current_user), db: AsyncSession = Depends(get_session),
) -> Response:
    await acquire_user_sync_lock(db, user.id)
    await _revoke_active_feed(db, user.id, datetime.now(UTC))
    await db.commit()
    return Response(status_code=204)


@router.get("/feed/{token}.ics")
async def read_feed(token: str, db: AsyncSession = Depends(get_session)):
    if FEED_TOKEN_PATTERN.fullmatch(token) is None:
        raise HTTPException(404, "Calendar feed not found")
    user_id = await db.scalar(select(CalendarFeedToken.user_id).where(
        CalendarFeedToken.token_hash == _hash_token(token), CalendarFeedToken.revoked_at.is_(None),
    ))
    if user_id is None:
        raise HTTPException(404, "Calendar feed not found")
    return await _calendar_response(db, user_id, {"Cache-Control": "no-cache"})
