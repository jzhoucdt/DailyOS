from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import Any
from urllib.parse import quote
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import as_utc
from app.db.models import SyncChangelog, Task
from app.services.ical_service import task_to_vcalendar

COMPONENTS = {"events": "VEVENT", "tasks": "VTODO"}
ROOT = "/caldav/"
ICAL_TYPE = "text/calendar; charset=utf-8"


def principal_href(user_id: UUID) -> str:
    return f"{ROOT}principals/{user_id}/"


def home_href(user_id: UUID) -> str:
    return f"{ROOT}calendars/{user_id}/"


def collection_href(user_id: UUID, collection: str) -> str:
    return f"{home_href(user_id)}{collection}/"


def valid_name(name: str) -> bool:
    return 0 < len(name) <= 255 and not any(
        char in "/\\" or ord(char) < 32 or ord(char) == 127 for char in name
    )


def name_for(task_id: UUID, uid: str | None, resource_name: str | None) -> str:
    if resource_name:
        return resource_name
    return uid if uid and valid_name(uid) else f"{task_id}@dailyos"


def item_href(user_id: UUID, collection: str, name: str) -> str:
    return f"{collection_href(user_id, collection)}{quote(name, safe='@')}.ics"


def collection_for(component: str | None, start: Any) -> str:
    return "events" if start is not None and component in (None, "VEVENT") else "tasks"


def task_name(task: Task) -> str:
    return name_for(task.id, task.ical_uid, task.caldav_resource_name)


def task_href(task: Task) -> str:
    return item_href(task.user_id, collection_for(task.ical_component, task.start_at), task_name(task))


def representation(task: Task) -> tuple[bytes, str]:
    body = task_to_vcalendar(task)
    return body, f'"{sha256(body).hexdigest()}"'


def native_id(name: str) -> UUID | None:
    if name.endswith("@dailyos"):
        try:
            value = UUID(name.removesuffix("@dailyos"))
        except ValueError:
            return None
        if f"{value}@dailyos" == name:
            return value
    return None


async def find_item(db: AsyncSession, user_id: UUID, collection: str, name: str) -> Task | None:
    by_name = or_(Task.caldav_resource_name == name, Task.ical_uid == name)
    if (task_id := native_id(name)) is not None:
        by_name = or_(by_name, Task.id == task_id)
    rows = await db.scalars(select(Task).where(Task.user_id == user_id, by_name))
    matches = [
        task for task in rows
        if collection_for(task.ical_component, task.start_at) == collection and task_name(task) == name
    ]
    return min(matches, key=lambda task: (task.deleted_at is not None, task.caldav_resource_name is None), default=None)


async def live_tasks(db: AsyncSession, user_id: UUID, collection: str) -> list[Task]:
    is_event = Task.start_at.is_not(None) & or_(Task.ical_component.is_(None), Task.ical_component == "VEVENT")
    return list(await db.scalars(
        select(Task)
        .where(Task.user_id == user_id, Task.deleted_at.is_(None), is_event if collection == "events" else ~is_event)
        .order_by(Task.id)
    ))


async def latest_seq(db: AsyncSession, user_id: UUID) -> int:
    return await db.scalar(select(func.max(SyncChangelog.seq)).where(SyncChangelog.user_id == user_id)) or 0


def sync_token(user_id: UUID, collection: str, seq: int) -> str:
    return f"urn:dailyos:caldav:{user_id}:{collection}:{seq}"


def _change_href(user_id: UUID, task_id: UUID, payload: Mapping[str, Any]) -> str | None:
    if not payload:
        return None
    return item_href(
        user_id,
        collection_for(payload.get("ical_component"), payload.get("start_at")),
        name_for(task_id, payload.get("ical_uid"), payload.get("caldav_resource_name")),
    )


async def changed_hrefs(db: AsyncSession, user_id: UUID, since: int, latest: int) -> set[str]:
    base = select(SyncChangelog).where(
        SyncChangelog.user_id == user_id, SyncChangelog.entity_type.in_(("task", "tasks"))
    )
    changes = list(await db.scalars(base.where(
        SyncChangelog.seq > since, SyncChangelog.seq <= latest,
    ).order_by(SyncChangelog.seq)))
    if not changes:
        return set()

    previous = {}
    if since:
        rows = await db.scalars(base.where(SyncChangelog.seq.in_(
            select(func.max(SyncChangelog.seq)).where(
                SyncChangelog.user_id == user_id,
                SyncChangelog.entity_type.in_(("task", "tasks")),
                SyncChangelog.seq <= since,
                SyncChangelog.entity_id.in_(select(SyncChangelog.entity_id).where(
                    SyncChangelog.user_id == user_id,
                    SyncChangelog.entity_type.in_(("task", "tasks")),
                    SyncChangelog.seq > since,
                    SyncChangelog.seq <= latest,
                )),
            ).group_by(SyncChangelog.entity_id)
        )))
        previous = {row.entity_id: row for row in rows if row.op == "upsert"}

    # The old href needs a tombstone when a native task changes collections.
    return {
        href for change in (*previous.values(), *changes)
        if (href := _change_href(user_id, change.entity_id, change.payload_json)) is not None
    }


def overlaps(task: Task, lower: datetime, upper: datetime, collection: str) -> bool:
    start = as_utc(task.start_at) if task.start_at is not None else None
    if collection == "events":
        end = as_utc(task.end_at) if task.end_at is not None else start
        if task.is_all_day:
            end += timedelta(days=1)
        return start < upper and (end > lower or lower <= start)

    due = as_utc(task.due_at) if task.due_at is not None else None
    if start is not None and due is not None:
        return start < upper and due >= lower
    if (point := start or due) is not None:
        return lower <= point < upper
    if task.completed_at is not None:
        return as_utc(task.created_at) < upper and as_utc(task.completed_at) >= lower
    return True
