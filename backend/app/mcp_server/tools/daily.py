"""DailyOS database-backed MCP tools."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from contextvars import ContextVar
from datetime import UTC, date, datetime, time, timedelta
from itertools import combinations
from typing import Annotated, Any, Literal, NamedTuple
from uuid import UUID
from zoneinfo import ZoneInfo

from mcp.server.fastmcp import FastMCP
from pydantic import BaseModel, BeforeValidator, Field, StrictInt, StringConstraints, WithJsonSchema
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.db.models import (
    FocusSession,
    Habit,
    HabitCheckin,
    Project,
    Subtask,
    SyncChangelog,
    Tag,
    Task,
    TaskComment,
    UserPreference,
)
from app.mcp_server.auth import McpPrincipal, require_scope
from app.services.lunar_holiday import date_metadata
from app.services.reminders import default_reminder_offsets
from app.services.sync_engine import (
    TaskStatus, acquire_user_sync_lock, commit_changes, commit_entity, find_active_focus,
    find_habit_checkin, habit_checkin_id, normalize_task_completion, record_change, record_task_recurrence,
)
from app.services.time_preferences import (
    DEFAULT_TIMEZONE, TIME_PREFERENCE_KEYS, active_hours, time_zone as _time_zone, validate_time_preferences,
)
from app.ws.hub import hub

current_principal: ContextVar[McpPrincipal | None] = ContextVar("mcp_principal", default=None)

NonBlank = Annotated[str, StringConstraints(pattern=r"\S")]
PositiveCount = Annotated[int, Field(ge=1, le=2_147_483_647)]
Duration = Annotated[int, Field(ge=0, le=2_147_483_647)]
Priority = Annotated[int, Field(ge=0, le=3)]
Opacity = Annotated[float, Field(ge=0, le=1)]
Color = Annotated[str, Field(max_length=7)]
OptionalUUID = UUID | Literal[""]
OptionalTimestamp = datetime | Literal[""]
BatchIdempotencyKey = Annotated[str, Field(min_length=16, max_length=160, pattern=r"^[A-Za-z0-9._:-]+$")]
TAG_IDS_DESCRIPTION = (
    "Tag order is preserved and meaningful: `tag_ids[0]` (the first tag) determines the task's primary display color "
    "in Calendar and Task views. Place the primary domain/color tag first (e.g. content tag before metadata tags "
    "like source/scheduling)."
)
REMINDER_OFFSETS_DESCRIPTION = (
    "Minutes before start_at, or due_at if start_at is unset. "
    "The same rule selects the anchor date for all-day tasks. "
    "Use integers from 0 (at the anchor time) through 10080 (7 days)."
)
REMINDER_OFFSETS_CREATE_DESCRIPTION = (
    REMINDER_OFFSETS_DESCRIPTION + " "
    "Omit or pass null: if the task has an anchor, "
    "default to two reminders, 5 minutes before and on time ([0, 5]); a task without any anchor "
    "gets no default reminders. Pass [] for no reminders; a non-empty list replaces the offsets "
    "as-is, sorted ascending with duplicates removed."
)
REMINDER_OFFSETS_UPDATE_DESCRIPTION = (
    REMINDER_OFFSETS_DESCRIPTION + " "
    "Omit or pass null to keep the existing reminders. Pass [] to clear them; a non-empty list "
    "replaces them, sorted ascending with duplicates removed."
)
TASK_STATUS_UPDATE_DESCRIPTION = (
    "Use `todo` to reopen a task and `completed` for work actually done. Use `abandoned` (wont_do) "
    "when planned work went unfinished during execution, for example due to procrastination or low energy. "
    "This keeps the task for daily and weekly reviews and completion-rate statistics. Use `daily_delete_task` "
    "for a plan canceled or superseded before execution, or a mistaken or duplicate entry."
)
PROJECT_FIELDS = ("id", "parent_id", "name", "color_hex", "icon", "sort_order", "is_folder", "version")
TAG_FIELDS = ("id", "name", "color_hex", "opacity", "sort_order", "version")
COMMENT_FIELDS = ("id", "task_id", "content", "kind", "version", "created_at")
SUBTASK_FIELDS = ("id", "task_id", "title", "is_completed", "sort_order", "version")
FOCUS_FIELDS = (
    "id", "task_id", "mode", "status", "planned_minutes", "actual_seconds",
    "note", "started_at", "ended_at", "version",
)

TASK_DETAIL_FIELDS = (
    "id", "project_id", "title", "content", "priority", "status", "is_all_day",
    "start_at", "end_at", "due_at", "completed_at", "timezone", "rrule_json",
    "tag_ids_json", "reminder_offsets_json", "version",
)
TASK_SCHEDULE_FIELDS = tuple(
    field for field in TASK_DETAIL_FIELDS if field not in {"completed_at", "version"}
)


def _principal(scope: str = "read") -> McpPrincipal:
    principal = current_principal.get()
    if principal is None:
        raise RuntimeError("MCP authentication context is missing")
    require_scope(principal, scope)
    return principal


def _jsonable(value: Any) -> Any:
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, datetime):
        return value.replace(tzinfo=value.tzinfo or UTC).isoformat()
    if isinstance(value, (date, time)):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: _jsonable(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_jsonable(item) for item in value]
    return value


def _entity_dict(entity: Any, fields: tuple[str, ...], *, zone: ZoneInfo | None = None) -> dict[str, Any]:
    result = {}
    for field in fields:
        value = getattr(entity, field)
        if zone is not None and isinstance(value, datetime):
            value = _utc_datetime(value).astimezone(zone)
        result[field] = _jsonable(value)
    return result


def _bump(entity) -> None:
    entity.version = (entity.version or 0) + 1


def _active(model, user_id: UUID):
    return select(model).where(model.user_id == user_id, model.deleted_at.is_(None))


async def _require_active(session, model, user_id: UUID, entity_id: UUID, argument: str):
    entity = await session.scalar(_active(model, user_id).where(model.id == entity_id))
    if entity is None:
        raise ValueError(f"{argument} does not identify an active {model.__name__.lower()}")
    return entity


async def _active_subtask(session, user_id: UUID, subtask_id: UUID) -> Subtask | None:
    return await session.scalar(
        _active(Subtask, user_id).join(Task, Task.id == Subtask.task_id).where(
            Subtask.id == subtask_id, Task.user_id == user_id, Task.deleted_at.is_(None)
        )
    )


def _habit_reminder(value: str) -> time | None:
    if value == "":
        return None
    try:
        parsed = time.fromisoformat(value)
    except ValueError:
        raise ValueError("reminder_time must use HH:MM or HH:MM:SS") from None
    if parsed.tzinfo is not None:
        raise ValueError("reminder_time must be a local time without an offset")
    if value not in (parsed.isoformat(timespec="minutes"), parsed.isoformat(timespec="seconds")):
        raise ValueError("reminder_time must use HH:MM or HH:MM:SS")
    return parsed


async def _validate_project_parent(session, user_id: UUID, parent_id: UUID, project_id: UUID):
    await _require_active(session, Project, user_id, parent_id, "parent_id")
    parents = dict((await session.execute(
        select(Project.id, Project.parent_id).where(Project.user_id == user_id)
    )).all())
    seen = {project_id}
    while parent_id is not None:
        if parent_id in seen:
            raise ValueError("parent_id would create or enter a project cycle")
        seen.add(parent_id)
        parent_id = parents.get(parent_id)


async def _user_preferences(session: AsyncSession, user_id: UUID) -> dict[str, Any]:
    row = await session.get(UserPreference, user_id)
    return row.prefs_json if row else {}


async def _resolve_timezone(session: AsyncSession, user_id: UUID, timezone: str | None) -> ZoneInfo:
    if timezone is None:
        prefs = await _user_preferences(session, user_id)
        timezone = prefs.get("timezone", DEFAULT_TIMEZONE)
    return _time_zone(timezone)


async def _resolve_active_hours(
    session: AsyncSession, user_id: UUID, active_hours_start: str | None, active_hours_end: str | None,
) -> tuple[time, time]:
    overrides = {"active_hours_start": active_hours_start, "active_hours_end": active_hours_end}
    if active_hours_start is not None and active_hours_end is not None:
        return active_hours(overrides)
    prefs = await _user_preferences(session, user_id)
    return active_hours({**prefs, **{key: value for key, value in overrides.items() if value is not None}})


def _utc_datetime(value: datetime) -> datetime:
    return value.replace(tzinfo=value.tzinfo or UTC).astimezone(UTC)


class _ScheduleInterval(NamedTuple):
    task_id: str
    title: str
    start: datetime
    end: datetime


def _schedule_conflicts(intervals: list[_ScheduleInterval], zone: ZoneInfo) -> list[dict[str, Any]]:
    overlaps = []
    for first, second in combinations(sorted(intervals, key=lambda interval: interval.task_id), 2):
        start = max(first.start, second.start)
        end = min(first.end, second.end)
        if start < end:
            overlaps.append((start, first, second, end))
    overlaps.sort(key=lambda overlap: (overlap[0], overlap[1].task_id))
    return [
        {
            "tasks": [first.task_id, second.task_id],
            "titles": [first.title, second.title],
            "overlap_seconds": int((end - start).total_seconds()),
            "overlap_start": start.astimezone(zone).isoformat(),
            "overlap_end": end.astimezone(zone).isoformat(),
        }
        for start, first, second, end in overlaps
    ]


def _schedule_free_windows(
    intervals: list[_ScheduleInterval], days: Iterable[date], zone: ZoneInfo, hours: tuple[time, time],
) -> list[dict[str, Any]]:
    intervals_by_start = sorted(intervals, key=lambda interval: interval.start)
    result = []
    for day in days:
        core_start = _utc_datetime(datetime.combine(day, hours[0], zone))
        core_end = _utc_datetime(datetime.combine(day, hours[1], zone))
        cursor = core_start
        gaps = []
        for interval in intervals_by_start:
            if interval.start >= core_end:
                break
            if interval.end <= cursor:
                continue
            if cursor < interval.start:
                gaps.append((cursor, interval.start))
            cursor = min(interval.end, core_end)
            if cursor >= core_end:
                break
        if cursor < core_end:
            gaps.append((cursor, core_end))

        windows = [
            {
                "start": start.astimezone(zone).isoformat(),
                "end": end.astimezone(zone).isoformat(),
                "minutes": (end - start).total_seconds() / 60,
            }
            for start, end in gaps
        ]
        result.append({"date": day.isoformat(), "windows": windows})
    return result


def _validate_date_range(start_date: date | None, end_date: date | None) -> None:
    if start_date is not None and end_date is not None and start_date > end_date:
        raise ValueError("start_date must be on or before end_date")


def _validate_rrule(value: Any) -> dict[str, Any] | None:
    if value is not None and not isinstance(value, dict):
        raise ValueError("rrule_json must be an object")
    return value


class BatchCreateItem(BaseModel):
    title: NonBlank
    content: str | None = None
    project_id: OptionalUUID | None = None
    priority: Priority = 0
    due_at: OptionalTimestamp | None = None
    start_at: OptionalTimestamp | None = None
    end_at: OptionalTimestamp | None = None
    tag_ids: Annotated[list[UUID] | None, Field(description=TAG_IDS_DESCRIPTION)] = None
    subtasks: list[NonBlank] | None = None
    reminder_offsets: Annotated[list[StrictInt] | None, Field(description=REMINDER_OFFSETS_CREATE_DESCRIPTION)] = None
    is_all_day: bool | None = None
    rrule_json: Annotated[dict[str, Any] | None, BeforeValidator(_validate_rrule)] = None
    timezone: str | None = None


class BatchUpdateItem(BaseModel):
    task_id: UUID
    title: NonBlank | None = None
    content: str | None = None
    project_id: OptionalUUID | None = None
    priority: Priority | None = None
    due_at: OptionalTimestamp | None = None
    start_at: OptionalTimestamp | None = None
    end_at: OptionalTimestamp | None = None
    tag_ids: Annotated[list[UUID] | None, Field(description=TAG_IDS_DESCRIPTION)] = None
    status: Annotated[TaskStatus | None, Field(description=TASK_STATUS_UPDATE_DESCRIPTION)] = None
    reminder_offsets: Annotated[list[StrictInt] | None, Field(description=REMINDER_OFFSETS_UPDATE_DESCRIPTION)] = None
    is_all_day: bool | None = None
    rrule_json: Annotated[dict[str, Any] | None, BeforeValidator(_validate_rrule)] = None
    timezone: str | None = None


InlineCreateItem = Annotated[BatchCreateItem, WithJsonSchema(BatchCreateItem.model_json_schema())]
InlineUpdateItem = Annotated[BatchUpdateItem, WithJsonSchema(BatchUpdateItem.model_json_schema())]


def _normalize_reminder_offsets(reminder_offsets: list[int]) -> list[int]:
    for value in reminder_offsets:
        if not isinstance(value, int) or isinstance(value, bool):
            raise ValueError("reminder_offsets values must be integers")
        if not 0 <= value <= 10080:
            raise ValueError("reminder_offsets values must be between 0 and 10080 minutes")
    return sorted(set(reminder_offsets))


def _view_preferences(prefs: dict[str, Any]) -> dict[str, Any]:
    view = prefs.get("view")
    result = dict(view) if isinstance(view, dict) else {}
    for key in TIME_PREFERENCE_KEYS:
        result.pop(key, None)
    result.update({key: value for key, value in prefs.items() if key.startswith("week") or key in TIME_PREFERENCE_KEYS})
    return result


async def _validate_task_links(session, user_id: UUID, project_id: UUID | None, tag_ids: list[UUID] | None):
    if project_id is not None:
        await _require_active(session, Project, user_id, project_id, "project_id")
    if tag_ids:
        tags = await session.scalars(_active(Tag, user_id).where(Tag.id.in_(tag_ids)))
        if {tag.id for tag in tags} != set(tag_ids):
            raise ValueError("tag_ids must identify active tags owned by the user")


async def _prepare_task(session, user_id: UUID, item: BatchCreateItem) -> Task:
    await _validate_task_links(session, user_id, item.project_id or None, item.tag_ids)
    task = Task(
        user_id=user_id, title=item.title, content=item.content, project_id=item.project_id or None,
        priority=item.priority, due_at=_utc_datetime(item.due_at) if item.due_at else None,
        start_at=_utc_datetime(item.start_at) if item.start_at else None,
        end_at=_utc_datetime(item.end_at) if item.end_at else None,
        tag_ids_json=[str(tag_id) for tag_id in item.tag_ids or []], status="todo",
    )
    if item.is_all_day is not None:
        task.is_all_day = item.is_all_day
    if item.rrule_json is not None:
        task.rrule_json = item.rrule_json
    if item.timezone is not None:
        task.timezone = item.timezone
    if item.reminder_offsets is not None:
        task.reminder_offsets_json = _normalize_reminder_offsets(item.reminder_offsets)
    else:
        task.reminder_offsets_json = default_reminder_offsets(task.start_at, task.due_at)
    return task


async def _insert_task(
    session, task: Task, subtasks: list[str] | None, changes: list[SyncChangelog],
) -> dict[str, Any]:
    session.add(task)
    await session.flush()
    changes.append(record_change(session, "task", task))
    children = [
        Subtask(user_id=task.user_id, task_id=task.id, title=title, sort_order=index)
        for index, title in enumerate(subtasks or [])
    ]
    if children:
        session.add_all(children)
        await session.flush()
        changes.extend(record_change(session, "subtask", child) for child in children)
    result = _entity_dict(task, TASK_DETAIL_FIELDS)
    result["subtasks"] = [
        _entity_dict(child, ("id", "title", "is_completed", "sort_order", "version")) for child in children
    ]
    return result


async def _apply_task_update(session, task: Task, item: BatchUpdateItem) -> bool:
    await _validate_task_links(session, task.user_id, item.project_id or None, item.tag_ids)
    fields = {
        "title": item.title, "content": item.content, "priority": item.priority, "status": item.status,
        "is_all_day": item.is_all_day, "rrule_json": item.rrule_json, "timezone": item.timezone,
    }
    updates = {key: value for key, value in fields.items() if value is not None}
    if item.project_id is not None:
        updates["project_id"] = item.project_id or None
    if item.tag_ids is not None:
        updates["tag_ids_json"] = [str(tag_id) for tag_id in item.tag_ids]
    if item.reminder_offsets is not None:
        updates["reminder_offsets_json"] = _normalize_reminder_offsets(item.reminder_offsets)
    for key, value in (("due_at", item.due_at), ("start_at", item.start_at), ("end_at", item.end_at)):
        if value is not None:
            updates[key] = _utc_datetime(value) if value else None

    repeat_task = item.status == "completed" and task.status != "completed"
    for key, value in updates.items():
        setattr(task, key, value)
    _bump(task)
    return repeat_task


async def _save(
    session, entity_type: str, entity, op: str = "upsert", *, include_inline_changes: bool = False,
) -> None:
    await commit_entity(session, entity, op, include_inline_changes=include_inline_changes)
    if entity_type == "focus_session":
        await hub.broadcast(entity.user_id, "focus_state_changed", _entity_dict(
            entity, tuple(column.name for column in entity.__table__.columns)
        ))


def register_daily_tools(mcp: FastMCP, session_factory: async_sessionmaker) -> None:
    @mcp.tool()
    async def daily_list_tasks(
        status: TaskStatus | None = None, project_id: OptionalUUID | None = None, limit: int = 100,
        include_completed: bool = False, query: str | None = None,
        tag_ids: list[UUID] | None = None, priority: Priority | None = None,
        due_from: OptionalTimestamp | None = None, due_to: OptionalTimestamp | None = None,
        unscheduled_only: bool = False,
        offset: Annotated[int, Field(ge=0)] = 0, timezone: str | None = None,
    ) -> dict[str, Any]:
        """List or search tasks with optional filters and pagination.

        Returns an envelope ``{"tasks": [...], "count": n, "offset": o, "limit": l,
        "has_more": bool}`` so the result stays a single MCP content block (the SDK
        otherwise splits a bare list into one block per element, which clients reading
        only the first block would misreport as a single result).

        Abandoned tasks require status="abandoned" or include_completed=True.
        Tasks must match every requested tag. The due window includes both endpoints.
        ``unscheduled_only`` keeps only tasks with neither a start nor a due anchor.
        Timestamps use the requested IANA time zone.
        """
        principal = _principal()
        due_start = _utc_datetime(due_from) if due_from else None
        due_end = _utc_datetime(due_to) if due_to else None
        if due_start is not None and due_end is not None and due_start > due_end:
            raise ValueError("due_from must be on or before due_to")
        async with session_factory() as session:
            zone = await _resolve_timezone(session, principal.user_id, timezone)
            tasks = _active(Task, principal.user_id)
            if status is not None:
                tasks = tasks.where(Task.status == status)
            elif not include_completed:
                tasks = tasks.where(Task.status != "abandoned")
            if project_id:
                tasks = tasks.where(Task.project_id == project_id, Project.deleted_at.is_(None)).join(
                    Project, (Project.id == Task.project_id) & (Project.user_id == Task.user_id)
                )
            if term := (query or "").strip():
                tasks = tasks.where(or_(
                    Task.title.icontains(term, autoescape=True),
                    Task.content.icontains(term, autoescape=True),
                ))
            if priority is not None:
                tasks = tasks.where(Task.priority == priority)
            if due_start is not None:
                tasks = tasks.where(Task.due_at >= due_start)
            if due_end is not None:
                tasks = tasks.where(Task.due_at <= due_end)
            if tag_ids:
                required_tags = sorted({str(tag_id) for tag_id in tag_ids})
                if session.get_bind().dialect.name == "sqlite":
                    task_tags = func.json_each(Task.tag_ids_json).table_valued("value")
                    matching_tags = select(func.count(task_tags.c.value.distinct())).where(
                        task_tags.c.value.in_(required_tags)
                    ).scalar_subquery()
                    tasks = tasks.where(matching_tags == len(required_tags))
                else:
                    tasks = tasks.where(Task.tag_ids_json.contains(required_tags))
            if unscheduled_only:
                tasks = tasks.where(Task.start_at.is_(None), Task.due_at.is_(None))
            effective_limit = max(1, min(limit, 500))
            rows = (await session.scalars(
                tasks.order_by(Task.sort_order, Task.created_at, Task.id).offset(offset).limit(effective_limit)
            )).all()
            tasks = [_entity_dict(row, TASK_DETAIL_FIELDS, zone=zone) for row in rows]
            return {
                "tasks": tasks,
                "count": len(tasks),
                "offset": offset,
                "limit": effective_limit,
                "has_more": len(rows) == effective_limit,
            }

    @mcp.tool()
    async def daily_get_task(task_id: UUID) -> dict[str, Any] | None:
        """Get a task and its active subtasks."""
        principal = _principal()
        async with session_factory() as session:
            task = await session.scalar(_active(Task, principal.user_id).where(Task.id == task_id))
            if task is None:
                return None
            result = _entity_dict(task, TASK_DETAIL_FIELDS)
            subtasks = (await session.execute(select(Subtask).where(Subtask.task_id == task.id, Subtask.user_id == principal.user_id, Subtask.deleted_at.is_(None)).order_by(Subtask.sort_order))).scalars().all()
            result["subtasks"] = [_entity_dict(item, ("id", "title", "is_completed", "sort_order", "version")) for item in subtasks]
            return result

    @mcp.tool()
    async def daily_create_task(
        title: NonBlank, content: str | None = None, project_id: OptionalUUID | None = None,
        priority: Priority = 0, due_at: OptionalTimestamp | None = None, start_at: OptionalTimestamp | None = None,
        end_at: OptionalTimestamp | None = None,
        tag_ids: Annotated[list[UUID] | None, Field(description=TAG_IDS_DESCRIPTION)] = None,
        subtasks: list[NonBlank] | None = None,
        reminder_offsets: Annotated[list[StrictInt] | None, Field(description=REMINDER_OFFSETS_CREATE_DESCRIPTION)] = None,
        is_all_day: bool | None = None,
        rrule_json: Annotated[dict[str, Any] | None, BeforeValidator(_validate_rrule)] = None,
        timezone: str | None = None,
    ) -> dict[str, Any]:
        """Create a task and optional subtasks.

        Tag order is preserved and meaningful: `tag_ids[0]` (the first tag) determines the task's primary display color
        in Calendar and Task views. Place the primary domain/color tag first (e.g. content tag before metadata tags
        like source/scheduling).

        Reminder offsets are minutes before `start_at`, or `due_at` when `start_at` is unset. The same rule
        selects the anchor date for all-day tasks. Zero means on time.
        Omit `reminder_offsets` or pass None to default to two reminders ([0, 5]) when the task has an
        anchor. Pass `[]` for no reminders, or a non-empty list to set reminders in ascending order with
        duplicates removed.
        """
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            item = BatchCreateItem(
                title=title, content=content, project_id=project_id, priority=priority, due_at=due_at,
                start_at=start_at, end_at=end_at, tag_ids=tag_ids, subtasks=subtasks, reminder_offsets=reminder_offsets,
                is_all_day=is_all_day, rrule_json=rrule_json, timezone=timezone,
            )
            task = await _prepare_task(session, principal.user_id, item)
            changes = []
            result = await _insert_task(session, task, item.subtasks, changes)
            await commit_changes(session, changes)
            return result

    @mcp.tool()
    async def daily_batch_create_tasks(
        items: Annotated[list[InlineCreateItem], Field(min_length=1, max_length=50)],
        idempotency_key: BatchIdempotencyKey,
    ) -> dict[str, Any]:
        """Create tasks and subtasks in one transaction after validating every item.

        Reuse the same idempotency key for retries. Replay tracking is caller-side.
        """
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            prepared = []
            failures = []
            for index, item in enumerate(items):
                try:
                    task = await _prepare_task(session, principal.user_id, item)
                except ValueError as exc:
                    failures.append({"index": index, "error": str(exc)})
                else:
                    prepared.append((task, item.subtasks))
            if failures:
                return {"error": "validation_failed", "failures": failures}

            changes = []
            created = [await _insert_task(session, task, subtasks, changes) for task, subtasks in prepared]
            await commit_changes(session, changes)
            return {"created": created, "failed": []}

    @mcp.tool()
    async def daily_update_task(
        task_id: UUID, title: NonBlank | None = None, content: str | None = None,
        project_id: OptionalUUID | None = None, priority: Priority | None = None, due_at: OptionalTimestamp | None = None,
        start_at: OptionalTimestamp | None = None, end_at: OptionalTimestamp | None = None,
        tag_ids: Annotated[list[UUID] | None, Field(description=TAG_IDS_DESCRIPTION)] = None,
        status: Annotated[TaskStatus | None, Field(description=TASK_STATUS_UPDATE_DESCRIPTION)] = None,
        reminder_offsets: Annotated[list[StrictInt] | None, Field(description=REMINDER_OFFSETS_UPDATE_DESCRIPTION)] = None,
        is_all_day: bool | None = None,
        rrule_json: Annotated[dict[str, Any] | None, BeforeValidator(_validate_rrule)] = None,
        timezone: str | None = None,
    ) -> dict[str, Any] | None:
        """Update task fields that are provided.

        Set `status` to `abandoned` (wont_do) for planned work that went unfinished during execution,
        keeping it in daily and weekly reviews and completion-rate statistics. Use `daily_delete_task`
        for plans canceled or superseded before execution and for mistaken or duplicate entries.

        Tag order is preserved and meaningful: `tag_ids[0]` (the first tag) determines the task's primary display color
        in Calendar and Task views. Place the primary domain/color tag first (e.g. content tag before metadata tags
        like source/scheduling).

        Reminder offsets are minutes before `start_at`, or `due_at` when `start_at` is unset. The same rule
        selects the anchor date for all-day tasks. Zero means on time.
        Omit `reminder_offsets` or pass None to keep the existing reminders unchanged. Pass `[]` to clear them,
        or a non-empty list to replace them in ascending order with duplicates removed.
        """
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            task = await session.scalar(_active(Task, principal.user_id).where(Task.id == task_id))
            if task is None:
                return None
            item = BatchUpdateItem(
                task_id=task_id, title=title, content=content, project_id=project_id, priority=priority, due_at=due_at,
                start_at=start_at, end_at=end_at, tag_ids=tag_ids, status=status, reminder_offsets=reminder_offsets,
                is_all_day=is_all_day, rrule_json=rrule_json, timezone=timezone,
            )
            repeat_task = await _apply_task_update(session, task, item)
            await commit_entity(session, task, repeat_task=repeat_task)
            return _entity_dict(task, TASK_DETAIL_FIELDS)

    @mcp.tool()
    async def daily_batch_update_tasks(
        items: Annotated[list[InlineUpdateItem], Field(
            min_length=1, max_length=50,
            description="Partial updates. Use `status: abandoned` (wont_do) to retain unfinished work for reviews "
                        "and completion-rate statistics. Use `daily_delete_task` for pre-execution cancellations, "
                        "superseded plans, and mistaken or duplicate entries.",
        )],
        idempotency_key: BatchIdempotencyKey,
    ) -> dict[str, Any]:
        """Apply partial task updates in one transaction and report missing or invalid items.

        Use `abandoned` (wont_do) for planned work that went unfinished during execution, keeping it in
        daily and weekly reviews and completion-rate statistics. Call `daily_delete_task` separately
        for plans canceled or superseded before execution and for mistaken or duplicate entries.

        Reuse the same idempotency key for retries. Replay tracking is caller-side.
        """
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            changes = []
            updated = []
            not_found = []
            failures = []
            for index, item in enumerate(items):
                task = await session.scalar(_active(Task, principal.user_id).where(Task.id == item.task_id))
                if task is None:
                    not_found.append(str(item.task_id))
                    continue
                try:
                    repeat_task = await _apply_task_update(session, task, item)
                except ValueError as exc:
                    failures.append({"index": index, "task_id": str(item.task_id), "error": str(exc)})
                    continue

                # Use commit_entity's completion and recurrence steps before the batch commit.
                normalize_task_completion(task, newly_completed=repeat_task)
                await session.flush()
                await session.refresh(task)
                changes.append(record_change(session, "task", task))
                if repeat_task:
                    changes.extend(await record_task_recurrence(session, task))
                updated.append(_entity_dict(task, TASK_DETAIL_FIELDS))

            if changes:
                await commit_changes(session, changes)
            result = {"updated": updated, "not_found": not_found}
            if failures:
                result["failures"] = failures
            return result

    async def set_task_status(task_id: UUID | str, status: TaskStatus) -> dict[str, Any] | None:
        principal = _principal("write")
        if isinstance(task_id, str):
            try:
                task_id = UUID(task_id)
            except ValueError:
                raise ValueError("task_id must be a valid UUID") from None
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            task = await session.scalar(_active(Task, principal.user_id).where(Task.id == task_id))
            if task is None:
                return None
            if task.status == status and (status == "completed" or task.completed_at is None):
                return _entity_dict(task, ("id", "title", "status", "completed_at", "version"))
            task.status = status
            _bump(task)
            await commit_entity(session, task, repeat_task=status == "completed")
            return _entity_dict(task, ("id", "title", "status", "completed_at", "version"))

    @mcp.tool()
    async def daily_complete_task(
        task_id: Annotated[UUID, Field(description="ID of the task whose work was actually completed.")],
    ) -> dict[str, Any] | None:
        """Mark work that was actually done as completed.

        Use `daily_abandon_task` for work that went unfinished during execution to keep its review history.
        Use `daily_delete_task` for plans canceled or superseded before execution and for mistaken or duplicate entries.
        """
        return await set_task_status(task_id, "completed")

    @mcp.tool()
    async def daily_abandon_task(
        task_id: Annotated[str, Field(description=(
            "UUID of planned work that went unfinished during execution. "
            "Keeps the task for reviews and completion-rate statistics."
        ))],
    ) -> dict[str, Any] | None:
        """Mark planned work that went unfinished during execution as `abandoned` (wont_do).

        Use this for procrastination, low energy, or other failure to get the work done. The task stays in
        daily and weekly reviews and completion-rate statistics, without generating a repeat occurrence.
        Use `daily_delete_task` for plans canceled or superseded before execution and for mistaken or duplicate entries.
        """
        return await set_task_status(task_id, "abandoned")

    @mcp.tool()
    async def daily_reopen_task(
        task_id: Annotated[UUID, Field(description="ID of the completed or abandoned task to return to `todo`.")],
    ) -> dict[str, Any] | None:
        """Return a completed or abandoned task to `todo` when the same task should be open again.

        Keep a genuine missed attempt `abandoned` (wont_do) and create a new task for a separate attempt.
        Use `daily_delete_task` for plans canceled or superseded before execution and for mistaken or duplicate entries.
        """
        return await set_task_status(task_id, "todo")

    @mcp.tool()
    async def daily_delete_task(
        task_id: Annotated[UUID, Field(description=(
            "ID of the canceled or superseded plan, or the mistaken or duplicate entry, "
            "to remove from plans and review statistics."
        ))],
    ) -> bool:
        """Remove a task from plans, review history, and completion-rate statistics.

        Use for a plan canceled or superseded before execution (for example a canceled meeting or the old
        entry for a rescheduled class), or a mistaken or duplicate entry. Deletion emits a sync tombstone.
        Use `daily_abandon_task` or `status=abandoned` (wont_do) for planned work that went unfinished
        during execution, so its outcome stays in the review history.
        """
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            task = await session.scalar(_active(Task, principal.user_id).where(Task.id == task_id))
            if task is None:
                return False
            task.deleted_at = datetime.now(UTC)
            _bump(task)
            await _save(session, "task", task, "delete")
            return True

    @mcp.tool()
    async def daily_create_subtask(task_id: UUID, title: NonBlank, sort_order: int = 0) -> dict[str, Any]:
        """Add a subtask to an active task."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            await _require_active(session, Task, principal.user_id, task_id, "task_id")
            subtask = Subtask(user_id=principal.user_id, task_id=task_id, title=title, sort_order=sort_order)
            session.add(subtask)
            await _save(session, "subtask", subtask)
            return _entity_dict(subtask, SUBTASK_FIELDS)

    @mcp.tool()
    async def daily_update_subtask(
        subtask_id: UUID, title: NonBlank | None = None, is_completed: bool | None = None,
        sort_order: int | None = None,
    ) -> dict[str, Any]:
        """Update only the supplied fields of a subtask on an active task."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            subtask = await _active_subtask(session, principal.user_id, subtask_id)
            if subtask is None:
                raise ValueError("subtask_id does not identify an active subtask on an active task")
            if title is not None:
                subtask.title = title
            if is_completed is not None:
                subtask.is_completed = is_completed
            if sort_order is not None:
                subtask.sort_order = sort_order
            _bump(subtask)
            await _save(session, "subtask", subtask)
            return _entity_dict(subtask, SUBTASK_FIELDS)

    @mcp.tool()
    async def daily_delete_subtask(subtask_id: UUID) -> dict[str, Any]:
        """Soft-delete a subtask on an active task and emit its sync tombstone."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            subtask = await _active_subtask(session, principal.user_id, subtask_id)
            if subtask is None:
                raise ValueError("subtask_id does not identify an active subtask on an active task")
            subtask.deleted_at = datetime.now(UTC)
            _bump(subtask)
            await _save(session, "subtask", subtask, "delete", include_inline_changes=True)
            return {"deleted": True, "subtask_id": str(subtask.id)}

    @mcp.tool()
    async def daily_toggle_subtask(subtask_id: UUID, is_completed: bool | None = None) -> dict[str, Any] | None:
        """Toggle or set subtask completion."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            subtask = await _active_subtask(session, principal.user_id, subtask_id)
            if subtask is None:
                return None
            subtask.is_completed = not subtask.is_completed if is_completed is None else is_completed
            _bump(subtask)
            await _save(session, "subtask", subtask)
            return _entity_dict(subtask, ("id", "task_id", "title", "is_completed", "version"))

    @mcp.tool()
    async def daily_add_comment(
        task_id: UUID, content: NonBlank, kind: Literal["comment", "log", "ai_note"] = "comment"
    ) -> dict[str, Any]:
        """Add a comment, log, or AI note to a task."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            task = await session.scalar(_active(Task, principal.user_id).where(Task.id == task_id))
            if task is None:
                return {"error": "task_not_found"}
            comment = TaskComment(user_id=principal.user_id, task_id=task.id, content=content, kind=kind)
            session.add(comment)
            await session.flush()
            await commit_changes(session, [record_change(session, "task_comment", comment)])
            return _entity_dict(comment, COMMENT_FIELDS)

    @mcp.tool()
    async def daily_list_comments(task_id: UUID) -> dict[str, Any]:
        """List comments for a task as ``{"comments": [...], "count": n}``."""
        principal = _principal()
        async with session_factory() as session:
            statement = _active(TaskComment, principal.user_id).join(Task, Task.id == TaskComment.task_id).where(
                TaskComment.task_id == task_id, Task.user_id == principal.user_id, Task.deleted_at.is_(None)
            ).order_by(TaskComment.created_at)
            comments = [_entity_dict(row, COMMENT_FIELDS) for row in await session.scalars(statement)]
            return {"comments": comments, "count": len(comments)}

    def due_tasks(user_id: UUID):
        return _active(Task, user_id).where(Task.status == "todo")

    async def quick_tasks(session, query, fields: tuple[str, ...], zone: ZoneInfo) -> list[dict[str, Any]]:
        rows = (await session.execute(query.order_by(Task.due_at).limit(500))).scalars().all()
        return [_entity_dict(row, fields, zone=zone) for row in rows]

    @mcp.tool()
    async def daily_get_today(day: date | None = None, timezone: str | None = None) -> dict[str, Any]:
        """Get open tasks due on a date and the count due before it in an IANA time zone."""
        principal = _principal()
        async with session_factory() as session:
            zone = await _resolve_timezone(session, principal.user_id, timezone)
            today = day or datetime.now(zone).date()
            start = _utc_datetime(datetime.combine(today, time.min, zone))
            end = _utc_datetime(datetime.combine(today + timedelta(days=1), time.min, zone))
            open_tasks = due_tasks(principal.user_id)
            tasks = await quick_tasks(
                session, open_tasks.where(Task.due_at >= start, Task.due_at < end),
                (*TASK_SCHEDULE_FIELDS, "completed_at"), zone,
            )
            overdue_count = await session.scalar(
                open_tasks.where(Task.due_at < start).with_only_columns(func.count(Task.id))
            )
        return {"date": today.isoformat(), "tasks": tasks, "overdue_count": overdue_count}

    @mcp.tool()
    async def daily_get_week_view(week_start: date | None = None, timezone: str | None = None) -> dict[str, Any]:
        """Get seven days of open tasks, tag appearance, and calendar notes in an IANA time zone."""
        principal = _principal()
        async with session_factory() as session:
            zone = await _resolve_timezone(session, principal.user_id, timezone)
            today = datetime.now(zone).date()
            start_day = week_start or today - timedelta(days=today.weekday())
            start = _utc_datetime(datetime.combine(start_day, time.min, zone))
            end = _utc_datetime(datetime.combine(start_day + timedelta(days=7), time.min, zone))
            tasks = await session.scalars(
                due_tasks(principal.user_id).where(Task.due_at >= start, Task.due_at < end).order_by(Task.due_at)
            )
            tags = (await session.execute(select(Tag).where(Tag.user_id == principal.user_id, Tag.deleted_at.is_(None)))).scalars().all()
            tag_map = {str(tag.id): tag for tag in tags}
            result = []
            for task in tasks:
                item = _entity_dict(task, TASK_SCHEDULE_FIELDS, zone=zone)
                item["tags"] = [_entity_dict(tag_map[tag_id], ("id", "name", "color_hex", "opacity")) for tag_id in (task.tag_ids_json or []) if tag_id in tag_map]
                result.append(item)
        days = [date_metadata(start_day + timedelta(days=offset)) for offset in range(7)]
        for day in days:
            day["holiday_name"], day["holiday"] = day["holiday"], bool(day["holiday"])
        return {"week_start": start_day.isoformat(), "days": days, "tasks": result}

    @mcp.tool()
    async def daily_get_overdue(timezone: str | None = None) -> dict[str, Any]:
        """List open tasks due before today as ``{"tasks": [...], "count": n}`` in an IANA time zone."""
        principal = _principal()
        async with session_factory() as session:
            zone = await _resolve_timezone(session, principal.user_id, timezone)
            today = _utc_datetime(datetime.combine(datetime.now(zone).date(), time.min, zone))
            tasks = await quick_tasks(
                session, due_tasks(principal.user_id).where(Task.due_at < today),
                ("id", "project_id", "title", "content", "priority", "status", "due_at", "tag_ids_json"),
                zone,
            )
        return {"tasks": tasks, "count": len(tasks)}

    @mcp.tool()
    async def daily_list_projects() -> dict[str, Any]:
        """List active projects as ``{"projects": [...], "count": n}``."""
        principal = _principal()
        async with session_factory() as session:
            rows = (await session.execute(select(Project).where(Project.user_id == principal.user_id, Project.deleted_at.is_(None)).order_by(Project.sort_order))).scalars().all()
            projects = [_entity_dict(row, PROJECT_FIELDS) for row in rows]
            return {"projects": projects, "count": len(projects)}

    @mcp.tool()
    async def daily_create_project(
        name: NonBlank, color_hex: Color | None = None, icon: str | None = None,
        parent_id: OptionalUUID | None = None, is_folder: bool = False,
    ) -> dict[str, Any]:
        """Create a project."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            if parent_id:
                await _require_active(session, Project, principal.user_id, parent_id, "parent_id")
            project = Project(
                user_id=principal.user_id, name=name, color_hex=color_hex, icon=icon,
                parent_id=parent_id or None, is_folder=is_folder,
            )
            session.add(project)
            await session.flush()
            await _save(session, "project", project)
            return _entity_dict(project, PROJECT_FIELDS)

    @mcp.tool()
    async def daily_update_project(
        project_id: UUID, name: NonBlank | None = None, color_hex: Color | None = None,
        icon: str | None = None, parent_id: OptionalUUID | None = None,
    ) -> dict[str, Any] | None:
        """Update project metadata."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            project = await session.scalar(_active(Project, principal.user_id).where(Project.id == project_id))
            if project is None:
                return None
            if parent_id:
                await _validate_project_parent(session, principal.user_id, parent_id, project_id)
            for key, value in (("name", name), ("color_hex", color_hex), ("icon", icon)):
                if value is not None:
                    setattr(project, key, value)
            if parent_id is not None:
                project.parent_id = parent_id or None
            _bump(project)
            await _save(session, "project", project)
            return _entity_dict(project, PROJECT_FIELDS)

    @mcp.tool()
    async def daily_delete_project(project_id: UUID) -> bool:
        """Soft-delete a project."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            project = await session.scalar(_active(Project, principal.user_id).where(Project.id == project_id))
            if project is None:
                return False
            project.deleted_at = datetime.now(UTC)
            _bump(project)
            await _save(session, "project", project, "delete")
            return True

    @mcp.tool()
    async def daily_list_tags() -> dict[str, Any]:
        """List active tags as ``{"tags": [...], "count": n}``."""
        principal = _principal()
        async with session_factory() as session:
            rows = (await session.execute(select(Tag).where(Tag.user_id == principal.user_id, Tag.deleted_at.is_(None)).order_by(Tag.sort_order))).scalars().all()
            tags = [_entity_dict(row, TAG_FIELDS) for row in rows]
            return {"tags": tags, "count": len(tags)}

    @mcp.tool()
    async def daily_upsert_tag(
        name: NonBlank, color_hex: Color | None = None, opacity: Opacity = 0.85, tag_id: UUID | None = None,
    ) -> dict[str, Any]:
        """Create or update a tag with color and opacity."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            named_tag = await session.scalar(_active(Tag, principal.user_id).where(Tag.name == name))
            tag = await _require_active(session, Tag, principal.user_id, tag_id, "tag_id") if tag_id else named_tag
            if named_tag is not None and named_tag is not tag:
                raise ValueError("name is already used by another active tag")
            if tag is None:
                tag = Tag(user_id=principal.user_id, name=name, color_hex=color_hex, opacity=opacity)
                session.add(tag)
            else:
                tag.name, tag.color_hex, tag.opacity = name, color_hex, opacity
                _bump(tag)
            await _save(session, "tag", tag)
            return _entity_dict(tag, TAG_FIELDS)

    @mcp.tool()
    async def daily_delete_tag(tag_id: UUID) -> bool:
        """Soft-delete a tag."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            tag = await session.scalar(_active(Tag, principal.user_id).where(Tag.id == tag_id))
            if tag is None:
                return False
            tag.deleted_at = datetime.now(UTC)
            _bump(tag)
            await _save(session, "tag", tag, "delete")
            return True

    @mcp.tool()
    async def daily_get_view_preferences() -> dict[str, Any]:
        """Get saved view preferences including timezone, active_hours_start and active_hours_end."""
        principal = _principal()
        async with session_factory() as session:
            return _view_preferences(await _user_preferences(session, principal.user_id))

    @mcp.tool()
    async def daily_update_view_preferences(preferences: dict[str, Any]) -> dict[str, Any]:
        """Merge view preferences, including timezone (IANA), active_hours_start and active_hours_end (HH:MM).

        Local active hours must start before they end. Defaults are Asia/Shanghai and 08:00–22:00.
        """
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            row = await session.get(UserPreference, principal.user_id)
            if row is None:
                row = UserPreference(user_id=principal.user_id, prefs_json={})
                session.add(row)
            prefs = dict(row.prefs_json or {})
            validate_time_preferences(prefs, preferences)
            view = {**_view_preferences(prefs), **preferences}
            prefs["view"] = {key: value for key, value in view.items() if key not in TIME_PREFERENCE_KEYS}
            prefs.update({
                key: value for key, value in preferences.items() if key.startswith("week") or key in TIME_PREFERENCE_KEYS
            })
            row.prefs_json = prefs
            row.version = (row.version or 0) + 1
            await session.commit()
            await hub.broadcast(principal.user_id, "preferences_updated", {"prefs_json": prefs, "version": row.version})
            return view

    @mcp.tool()
    async def daily_start_focus(
        task_id: UUID | None = None, mode: Literal["pomodoro", "stopwatch"] = "pomodoro",
        planned_minutes: PositiveCount | None = None, note: str | None = None,
    ) -> dict[str, Any]:
        """Start a focus session."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            active_id = await find_active_focus(session, principal.user_id)
            if active_id:
                return {"error": "focus_already_active", "focus_id": str(active_id)}
            if task_id is not None:
                await _require_active(session, Task, principal.user_id, task_id, "task_id")
            focus = FocusSession(
                user_id=principal.user_id, task_id=task_id, mode=mode, planned_minutes=planned_minutes,
                note=note, started_at=datetime.now(UTC), status="running",
            )
            session.add(focus)
            await _save(session, "focus_session", focus)
            return _entity_dict(focus, FOCUS_FIELDS)

    @mcp.tool()
    async def daily_stop_focus(
        focus_id: UUID, actual_seconds: Duration | None = None, note: str | None = None,
    ) -> dict[str, Any] | None:
        """Complete a running or paused focus session."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            focus = await session.scalar(_active(FocusSession, principal.user_id).where(FocusSession.id == focus_id))
            if focus is None:
                return None
            if focus.status == "completed":
                return _entity_dict(focus, FOCUS_FIELDS)
            if focus.status == "abandoned":
                raise ValueError("An abandoned focus session cannot be stopped")
            was_running = focus.status == "running"
            focus.ended_at = datetime.now(UTC)
            focus.status = "completed"
            if actual_seconds is not None:
                focus.actual_seconds = actual_seconds
            elif was_running:
                started = focus.started_at.replace(tzinfo=focus.started_at.tzinfo or UTC)
                focus.actual_seconds += max(0, int((focus.ended_at - started).total_seconds()))
            if note is not None:
                focus.note = note
            _bump(focus)
            await _save(session, "focus_session", focus)
            return _entity_dict(focus, FOCUS_FIELDS)

    @mcp.tool()
    async def daily_log_focus(
        task_id: UUID | None = None, actual_seconds: Duration = 0, note: str | None = None,
        started_at: datetime | None = None, ended_at: datetime | None = None,
    ) -> dict[str, Any]:
        """Record a completed focus session retroactively."""
        principal = _principal("write")
        end = _utc_datetime(ended_at) if ended_at else datetime.now(UTC)
        start = _utc_datetime(started_at) if started_at else end - timedelta(seconds=actual_seconds)
        if start > end:
            raise ValueError("started_at must be on or before ended_at")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            if task_id is not None:
                await _require_active(session, Task, principal.user_id, task_id, "task_id")
            focus = FocusSession(
                user_id=principal.user_id, task_id=task_id, mode="stopwatch", status="completed",
                actual_seconds=actual_seconds, note=note, started_at=start, ended_at=end,
            )
            session.add(focus)
            await _save(session, "focus_session", focus)
            return _entity_dict(focus, FOCUS_FIELDS)

    @mcp.tool()
    async def daily_delete_focus_session(session_id: str) -> dict[str, Any]:
        """Soft-delete a focus session and emit its sync tombstone."""
        principal = _principal("write")
        focus_id = UUID(session_id)
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            focus = await session.scalar(_active(FocusSession, principal.user_id).where(FocusSession.id == focus_id))
            if focus is None:
                raise ValueError("session_id does not identify an active focus session")
            focus.deleted_at = datetime.now(UTC)
            _bump(focus)
            await _save(session, "focus_session", focus, "delete", include_inline_changes=True)
            return {"deleted": True, "session_id": str(focus.id)}

    def in_date_window(statement, column, start_date: date | None, end_date: date | None, zone: ZoneInfo):
        if start_date is not None:
            start = _utc_datetime(datetime.combine(start_date, time.min, zone))
            statement = statement.where(column >= start)
        if end_date is not None and end_date < date.max:
            end = _utc_datetime(datetime.combine(end_date + timedelta(days=1), time.min, zone))
            statement = statement.where(column < end)
        return statement

    def completed_focus_sessions(user_id: UUID, start_date: date | None, end_date: date | None, zone: ZoneInfo):
        statement = _active(FocusSession, user_id).where(FocusSession.status == "completed")
        return in_date_window(statement, FocusSession.started_at, start_date, end_date, zone)

    @mcp.tool()
    async def daily_get_focus_stats(
        start_date: date | None = None, end_date: date | None = None, timezone: str | None = None,
    ) -> dict[str, Any]:
        """Get completed focus sessions and duration for an inclusive date range in an IANA time zone."""
        principal = _principal()
        _validate_date_range(start_date, end_date)
        async with session_factory() as session:
            zone = await _resolve_timezone(session, principal.user_id, timezone)
            statement = completed_focus_sessions(principal.user_id, start_date, end_date, zone)
            rows = (await session.scalars(statement.order_by(FocusSession.started_at))).all()
            return {
                "total_seconds": sum(row.actual_seconds for row in rows),
                "sessions": [_entity_dict(row, FOCUS_FIELDS) for row in rows],
            }

    def analytics_dates(
        start_date: date | None, end_date: date | None, today: date, days: int,
    ) -> tuple[date, date]:
        _validate_date_range(start_date, end_date)
        if start_date is None:
            end_date = end_date or today
            start_date = date.fromordinal(max(date.min.toordinal(), end_date.toordinal() - days + 1))
        if end_date is None:
            end_date = date.fromordinal(min(date.max.toordinal(), start_date.toordinal() + days - 1))
        return start_date, end_date

    async def focus_totals(session, user_id: UUID, start_date: date, end_date: date, zone: ZoneInfo):
        statement = completed_focus_sessions(user_id, start_date, end_date, zone).with_only_columns(
            func.count(FocusSession.id), func.coalesce(func.sum(FocusSession.actual_seconds), 0),
        )
        sessions, total_seconds = (await session.execute(statement)).one()
        return {"sessions": sessions, "total_seconds": total_seconds}

    @mcp.tool()
    async def daily_analyze_schedule(
        start_date: date | None = None, end_date: date | None = None, timezone: str | None = None,
        active_hours_start: str | None = None, active_hours_end: str | None = None,
    ) -> dict[str, Any]:
        """Summarize tasks, focus, scheduling conflicts, free windows, and planned time.

        Override the saved IANA timezone and local active hours (HH:MM) independently.
        Defaults: Asia/Shanghai, 08:00–22:00. Use seven days ending today or supply a date range.
        """
        user_id = _principal().user_id
        by_status = dict.fromkeys(("todo", "completed", "abandoned"), 0)
        by_priority = dict.fromkeys(("0", "1", "2", "3"), 0)
        by_project: dict[str, int] = {}
        scheduled = unscheduled = overdue_count = total = 0
        intervals: list[_ScheduleInterval] = []
        planned_total = timedelta()
        planned_by_project: defaultdict[str, timedelta] = defaultdict(timedelta)
        planned_by_tag: defaultdict[str, timedelta] = defaultdict(timedelta)
        statement = _active(Task, user_id).with_only_columns(
            Task.id, Task.title, Task.status, Task.priority, Task.start_at, Task.end_at,
            Task.due_at, Task.is_all_day, Task.project_id, Task.tag_ids_json,
        )
        async with session_factory() as session:
            zone = await _resolve_timezone(session, user_id, timezone)
            hours = await _resolve_active_hours(session, user_id, active_hours_start, active_hours_end)
            today = datetime.now(zone).date()
            start_date, end_date = analytics_dates(start_date, end_date, today, 7)
            due_by_day = {
                date.fromordinal(day): 0 for day in range(start_date.toordinal(), end_date.toordinal() + 1)
            }
            for task in await session.execute(statement):
                total += 1
                by_status[task.status] += 1
                by_priority[str(task.priority)] += 1
                project = str(task.project_id) if task.project_id is not None else "inbox"
                by_project[project] = by_project.get(project, 0) + 1
                start = _utc_datetime(task.start_at) if task.start_at is not None else None
                due_at = task.due_at
                due_day = _utc_datetime(due_at).astimezone(zone).date() if due_at is not None else None
                start_day = start.astimezone(zone).date() if start is not None else None
                if due_day in due_by_day:
                    due_by_day[due_day] += 1
                if due_day in due_by_day or start_day in due_by_day:
                    scheduled += 1
                if due_at is None and start is None:
                    unscheduled += 1
                if task.status == "todo" and due_day is not None and due_day < start_date:
                    overdue_count += 1

                if task.is_all_day or task.status == "abandoned" or start is None or task.end_at is None:
                    continue
                end = _utc_datetime(task.end_at)
                if end <= start:
                    continue
                intervals.append(_ScheduleInterval(str(task.id), task.title, start, end))
                duration = end - start
                planned_total += duration
                planned_by_project[project] += duration
                for tag_id in dict.fromkeys(task.tag_ids_json or []):
                    planned_by_tag[tag_id] += duration
            focus = await focus_totals(session, user_id, start_date, end_date, zone)
            tag_names = {}
            if planned_by_tag:
                tags = await session.execute(_active(Tag, user_id).with_only_columns(Tag.id, Tag.name))
                tag_names = {str(tag_id): name for tag_id, name in tags}
        return {
            "total": total,
            "by_status": by_status,
            "by_priority": by_priority,
            "by_project": by_project,
            "scheduled": scheduled,
            "unscheduled": unscheduled,
            "per_day": [{"date": day.isoformat(), "due": count} for day, count in due_by_day.items()],
            "overdue_count": overdue_count,
            "focus_seconds": focus["total_seconds"],
            "conflicts": _schedule_conflicts(intervals, zone),
            "free_windows": _schedule_free_windows(intervals, due_by_day, zone, hours),
            "planned_seconds": {
                "total": planned_total.total_seconds(),
                "by_project": {project: duration.total_seconds() for project, duration in planned_by_project.items()},
                "by_tag": {
                    tag_id: {
                        "name": tag_names.get(tag_id),
                        "seconds": duration.total_seconds(),
                        "share": round(duration / planned_total, 4) if planned_total else None,
                    }
                    for tag_id, duration in planned_by_tag.items()
                },
            },
        }

    @mcp.tool()
    async def daily_get_execution_summary(
        start_date: date | None = None, end_date: date | None = None, timezone: str | None = None,
    ) -> dict[str, Any]:
        """Summarize task execution and focus. Default to 30 local days ending today.

        Supply both dates for a custom range, or one date to anchor the 30-day window.
        Completion rate divides in-range completions by in-range completed and abandoned tasks plus
        open tasks. Deleted tasks are excluded from the summary.
        """
        user_id = _principal().user_id
        # Abandonment and legacy completions may only have the task's last update timestamp.
        status_at = func.coalesce(Task.completed_at, Task.updated_at)
        async with session_factory() as session:
            zone = await _resolve_timezone(session, user_id, timezone)
            today = datetime.now(zone).date()
            start_date, end_date = analytics_dates(start_date, end_date, today, 30)
            today_start = _utc_datetime(datetime.combine(today, time.min, zone))
            tasks_in_range = in_date_window(_active(Task, user_id), status_at, start_date, end_date, zone)
            completed = (await session.scalars(
                tasks_in_range.where(Task.status == "completed").order_by(status_at.desc(), Task.id),
            )).all()
            abandoned_count = await session.scalar(
                tasks_in_range.where(Task.status == "abandoned").with_only_columns(func.count(Task.id)),
            )
            open_todo_count, overdue_count = (await session.execute(due_tasks(user_id).with_only_columns(
                func.count(Task.id), func.count(Task.id).filter(Task.due_at < today_start),
            ))).one()
            focus = await focus_totals(session, user_id, start_date, end_date, zone)
            completed_tasks = [
                _entity_dict(task, ("id", "title", "project_id", "completed_at", "due_at"), zone=zone)
                for task in completed
            ]
        completed_count = len(completed_tasks)
        denominator = completed_count + abandoned_count + open_todo_count
        return {
            "completed_count": completed_count,
            "abandoned_count": abandoned_count,
            "open_todo_count": open_todo_count,
            "completion_rate": round(completed_count / denominator, 4) if denominator else None,
            "focus": focus,
            "completed_tasks": completed_tasks,
            "overdue_count": overdue_count,
        }

    @mcp.tool()
    async def daily_list_habits() -> dict[str, Any]:
        """List active habits as ``{"habits": [...], "count": n}``."""
        principal = _principal()
        async with session_factory() as session:
            rows = (await session.execute(select(Habit).where(Habit.user_id == principal.user_id, Habit.deleted_at.is_(None), Habit.archived_at.is_(None)).order_by(Habit.sort_order))).scalars().all()
            habits = [_entity_dict(row, ("id", "name", "icon", "color_hex", "frequency_json", "target_count", "reminder_time", "version")) for row in rows]
            return {"habits": habits, "count": len(habits)}

    @mcp.tool()
    async def daily_create_habit(
        name: NonBlank, frequency: dict[str, Any] | None = None, target_count: PositiveCount = 1,
        icon: str | None = None, color_hex: Color | None = None, reminder_time: time | None = None,
    ) -> dict[str, Any]:
        """Create a habit."""
        principal = _principal("write")
        if reminder_time is not None and reminder_time.tzinfo is not None:
            raise ValueError("reminder_time must be a local time without an offset")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            habit = Habit(
                user_id=principal.user_id, name=name, frequency_json=frequency or {"type": "daily"},
                target_count=target_count, icon=icon, color_hex=color_hex, reminder_time=reminder_time,
            )
            session.add(habit)
            await _save(session, "habit", habit)
            return _entity_dict(habit, ("id", "name", "frequency_json", "target_count", "icon", "color_hex", "reminder_time", "version"))

    @mcp.tool()
    async def daily_update_habit(
        habit_id: UUID, name: NonBlank | None = None, frequency: dict[str, Any] | list[Any] | None = None,
        target_count: PositiveCount | None = None, icon: str | None = None, color_hex: Color | None = None,
        reminder_time: str | None = None, sort_order: int | None = None, archived: bool | None = None,
    ) -> dict[str, Any]:
        """Update a habit, including archived habits. Omitted or null fields stay unchanged.

        Use local HH:MM or HH:MM:SS for reminder_time, or an empty string to clear it.
        Set archived to false to restore the habit to the active list.
        """
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            habit = await _require_active(session, Habit, principal.user_id, habit_id, "habit_id")
            if reminder_time is not None:
                habit.reminder_time = _habit_reminder(reminder_time)
            if name is not None:
                habit.name = name
            if frequency is not None:
                habit.frequency_json = frequency
            if target_count is not None:
                habit.target_count = target_count
            if icon is not None:
                habit.icon = icon
            if color_hex is not None:
                habit.color_hex = color_hex
            if sort_order is not None:
                habit.sort_order = sort_order
            if archived is True and habit.archived_at is None:
                habit.archived_at = datetime.now(UTC)
            elif archived is False:
                habit.archived_at = None
            _bump(habit)
            await _save(session, "habit", habit)
            return _entity_dict(habit, (
                "id", "name", "frequency_json", "target_count", "icon", "color_hex", "reminder_time",
                "sort_order", "archived_at", "version",
            ))

    @mcp.tool()
    async def daily_delete_habit(habit_id: str) -> dict[str, Any]:
        """Soft-delete a habit and its active check-ins and emit their sync tombstones."""
        principal = _principal("write")
        habit_uuid = UUID(habit_id)
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            habit = await _require_active(session, Habit, principal.user_id, habit_uuid, "habit_id")
            checkins = await session.scalars(
                _active(HabitCheckin, principal.user_id).where(HabitCheckin.habit_id == habit.id)
            )
            entities = [("habit", habit)]
            entities.extend(("habit_checkin", checkin) for checkin in checkins)
            deleted_at = datetime.now(UTC)
            for _, entity in entities:
                entity.deleted_at = deleted_at
                _bump(entity)
            await session.flush()
            for _, entity in entities:
                await session.refresh(entity)
            changes = [record_change(session, entity_type, entity, "delete") for entity_type, entity in entities]
            await commit_changes(session, changes, include_inline_changes=True)
            return {"deleted": True, "habit_id": str(habit.id)}

    @mcp.tool()
    async def daily_checkin_habit(
        habit_id: UUID, checkin_date: date | None = None, count: PositiveCount = 1,
        note: str | None = None, timezone: str | None = None,
    ) -> dict[str, Any]:
        """Create or update a habit check-in for a day."""
        principal = _principal("write")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            zone = await _resolve_timezone(session, principal.user_id, timezone)
            day = checkin_date or datetime.now(zone).date()
            habit = await session.scalar(_active(Habit, principal.user_id).where(Habit.id == habit_id))
            if habit is None:
                return {"error": "habit_not_found"}
            if habit.archived_at is not None:
                return {"error": "habit_archived"}
            checkin = await find_habit_checkin(session, principal.user_id, habit.id, day)
            if checkin is None:
                checkin_id = habit_checkin_id(habit.id, day)
                checkin = await session.get(HabitCheckin, checkin_id)
                if checkin is None:
                    checkin = HabitCheckin(id=checkin_id, user_id=principal.user_id, habit_id=habit.id, checkin_date=day)
                    session.add(checkin)
                else:
                    checkin.deleted_at = None
                    _bump(checkin)
            else:
                _bump(checkin)
            checkin.count, checkin.note, checkin.timezone = count, note, zone.key
            await _save(session, "habit_checkin", checkin)
            return _entity_dict(checkin, ("id", "habit_id", "checkin_date", "timezone", "count", "note", "version"))

    @mcp.tool()
    async def daily_delete_habit_checkin(
        checkin_id: str | None = None, habit_id: str | None = None, checkin_date: str | None = None,
    ) -> dict[str, Any]:
        """Soft-delete a habit check-in by ID or by habit ID and YYYY-MM-DD date."""
        principal = _principal("write")
        if checkin_id is not None:
            if habit_id is not None or checkin_date is not None:
                raise ValueError("Provide either checkin_id or both habit_id and checkin_date")
            checkin_uuid = UUID(checkin_id)
        else:
            if habit_id is None or checkin_date is None:
                raise ValueError("Provide either checkin_id or both habit_id and checkin_date")
            habit_uuid = UUID(habit_id)
            try:
                day = date.fromisoformat(checkin_date)
            except ValueError:
                raise ValueError("checkin_date must use YYYY-MM-DD") from None
            if day.isoformat() != checkin_date:
                raise ValueError("checkin_date must use YYYY-MM-DD")
        async with session_factory() as session:
            await acquire_user_sync_lock(session, principal.user_id)
            if checkin_id is not None:
                checkin = await session.scalar(
                    _active(HabitCheckin, principal.user_id).where(HabitCheckin.id == checkin_uuid)
                )
            else:
                checkin = await find_habit_checkin(session, principal.user_id, habit_uuid, day)
            if checkin is None:
                raise ValueError("No active habit check-in matches the supplied selector")
            checkin.deleted_at = datetime.now(UTC)
            _bump(checkin)
            await _save(session, "habit_checkin", checkin, "delete", include_inline_changes=True)
            return {"deleted": True, "checkin_id": str(checkin.id)}

    @mcp.tool()
    async def daily_get_habit_stats(
        habit_id: UUID, start_date: date | None = None, end_date: date | None = None,
    ) -> dict[str, Any]:
        """Get check-in history and aggregate count for a habit."""
        principal = _principal()
        _validate_date_range(start_date, end_date)
        statement = _active(HabitCheckin, principal.user_id).where(HabitCheckin.habit_id == habit_id)
        if start_date is not None:
            statement = statement.where(HabitCheckin.checkin_date >= start_date)
        if end_date is not None:
            statement = statement.where(HabitCheckin.checkin_date <= end_date)
        async with session_factory() as session:
            habit = await session.scalar(_active(Habit, principal.user_id).where(Habit.id == habit_id))
            if habit is None:
                return {"error": "habit_not_found"}
            rows = (await session.scalars(statement.order_by(HabitCheckin.checkin_date))).all()
            return {
                "total_count": sum(row.count for row in rows),
                "days_checked_in": len(rows),
                "checkins": [
                    _entity_dict(row, ("id", "habit_id", "checkin_date", "timezone", "count", "note", "version"))
                    for row in rows
                ],
            }
