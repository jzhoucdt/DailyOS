import logging
from datetime import date, datetime, time, timezone
from hashlib import sha256
from typing import Any, Literal, get_args
from uuid import UUID, uuid5
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select, text
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import models
from app.services.lunar_holiday import next_occurrence
from app.services.reminders import default_reminder_offsets, reminder_anchor
from app.ws.hub import hub


logger = logging.getLogger(__name__)

ENTITY_MODELS: dict[str, type[models.SyncEntity]] = {
    "project": models.Project,
    "projects": models.Project,
    "tag": models.Tag,
    "tags": models.Tag,
    "task": models.Task,
    "tasks": models.Task,
    "subtask": models.Subtask,
    "subtasks": models.Subtask,
    "task_comment": models.TaskComment,
    "task_comments": models.TaskComment,
    "attachment": models.Attachment,
    "attachments": models.Attachment,
    "smart_filter": models.SmartFilter,
    "smart_filters": models.SmartFilter,
    "focus_session": models.FocusSession,
    "focus_sessions": models.FocusSession,
    "habit": models.Habit,
    "habits": models.Habit,
    "habit_checkin": models.HabitCheckin,
    "habit_checkins": models.HabitCheckin,
}
ACTIVE_FOCUS_STATUSES = ("running", "paused")
TaskStatus = Literal["todo", "completed", "abandoned"]
TASK_STATUSES = get_args(TaskStatus)
SYNC_MANAGED_FIELDS = {"id", "user_id", "version", "created_at", "updated_at", "deleted_at", "caldav_resource_name"}
ATTACHMENT_BLOB_FIELDS = {"size_bytes", "sha256", "storage_path", "mime_type"}


def is_valid_required_text(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _invalid_required_field(
    entity_model: type[models.SyncEntity], payload: dict[str, Any], *, is_new: bool,
) -> str | None:
    if entity_model is models.Tag and not is_valid_required_text(payload.get("name")):
        return "name"

    for column in entity_model.__table__.columns:
        name = column.name
        if column.nullable or name in SYNC_MANAGED_FIELDS:
            continue
        if name == "storage_path" or name not in payload:
            if is_new and column.default is None and column.server_default is None:
                return name
            continue
        value = payload[name]
        if value is None or (name in {"name", "title"} and not is_valid_required_text(value)):
            return name
    return None


async def find_active_focus(
    session: AsyncSession, user_id: UUID, *, exclude_id: UUID | None = None,
) -> UUID | None:
    query = select(models.FocusSession.id).where(
        models.FocusSession.user_id == user_id,
        models.FocusSession.deleted_at.is_(None),
        models.FocusSession.status.in_(ACTIVE_FOCUS_STATUSES),
    )
    if exclude_id is not None:
        query = query.where(models.FocusSession.id != exclude_id)
    return await session.scalar(query.limit(1))


async def find_habit_checkin(
    session: AsyncSession, user_id: UUID, habit_id: UUID, checkin_date: date,
) -> models.HabitCheckin | None:
    return await session.scalar(select(models.HabitCheckin).where(
        models.HabitCheckin.user_id == user_id,
        models.HabitCheckin.habit_id == habit_id,
        models.HabitCheckin.checkin_date == checkin_date,
        models.HabitCheckin.deleted_at.is_(None),
    ))


def habit_checkin_id(habit_id: UUID, checkin_date: date) -> UUID:
    # Matches the deterministic ID the offline client assigns to a habit and local date.
    digest = bytearray(sha256(f"dailyos:habit-checkin:{habit_id}:{checkin_date}".encode()).digest()[:16])
    digest[6] = (digest[6] & 0x0F) | 0x80
    digest[8] = (digest[8] & 0x3F) | 0x80
    return UUID(bytes=bytes(digest))


def _parse_value(column: Any, value: Any) -> Any:
    if value is None:
        return None
    python_type = column.type.python_type
    if python_type is UUID and not isinstance(value, UUID):
        return UUID(str(value))
    if python_type is datetime and isinstance(value, str):
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    if python_type is date and isinstance(value, str):
        return date.fromisoformat(value)
    if python_type is time and isinstance(value, str):
        return time.fromisoformat(value)
    return value


def serialize_entity(entity: models.SyncEntity) -> dict[str, Any]:
    result: dict[str, Any] = {}
    loaded_values = sa_inspect(entity).dict
    for column in entity.__table__.columns:
        value = loaded_values.get(column.name)
        if isinstance(value, UUID):
            value = str(value)
        elif isinstance(value, (datetime, date, time)):
            if isinstance(value, datetime) and value.tzinfo is None and loaded_values.get("ical_uid"):
                # Imported timestamps are UTC, including naive values read back from SQLite.
                value = value.replace(tzinfo=timezone.utc)
            value = value.isoformat()
        result[column.name] = value
    return result


def record_change(
    session: AsyncSession, entity_type: str, entity: models.SyncEntity, op: str = "upsert"
) -> models.SyncChangelog:
    change = models.SyncChangelog(
        user_id=entity.user_id,
        entity_type=entity_type,
        entity_id=entity.id,
        op=op,
        version=entity.version,
        payload_json=serialize_entity(entity),
    )
    session.add(change)
    return change


def serialize_change(change: models.SyncChangelog) -> dict[str, Any]:
    data = {
        "seq": change.seq,
        "entity_type": change.entity_type,
        "entity_id": str(change.entity_id),
        "op": change.op,
        "version": change.version,
        "payload": change.payload_json,
        "created_at": change.created_at.isoformat(),
    }
    if change.op == "delete":
        payload = change.payload_json
        deleted_at = payload.get("deleted_at") if isinstance(payload, dict) else None
        data["deleted_at"] = deleted_at or data["created_at"]
    return data


async def acquire_user_sync_lock(session: AsyncSession, user_id: UUID) -> None:
    dialect = session.get_bind().dialect.name
    if dialect == "postgresql":
        await session.execute(
            text("SELECT pg_advisory_xact_lock(hashtext(CAST(:user_id AS text)))"),
            {"user_id": str(user_id)},
        )
    elif dialect == "sqlite" and (
        not session.in_transaction()
        or session.info.get("write_transaction") is not session.sync_session.get_transaction()
    ):
        # A deferred SQLite transaction does not reserve its writer until the first write.
        await session.execute(text("UPDATE users SET id = id WHERE 0"))
        session.info["write_transaction"] = session.sync_session.get_transaction()


async def commit_changes(
    session: AsyncSession, changes: list[models.SyncChangelog], *, include_inline_changes: bool = False,
) -> None:
    await session.commit()
    if changes:
        payload: dict[str, Any] = {"latest_seq": max(change.seq for change in changes)}
        if include_inline_changes:
            payload["changes"] = [serialize_change(change) for change in sorted(changes, key=lambda change: change.seq)]
        await hub.broadcast(changes[0].user_id, "sync_available", payload)


def normalize_task_completion(task: models.Task, *, newly_completed: bool) -> None:
    if task.status != "completed":
        task.completed_at = None
    elif newly_completed and task.completed_at is None:
        task.completed_at = datetime.now(timezone.utc)


async def commit_entity(
    session: AsyncSession, entity: models.SyncEntity, op: str = "upsert", *, repeat_task: bool = False,
    include_inline_changes: bool = False,
) -> None:
    if op == "upsert" and isinstance(entity, models.Task):
        normalize_task_completion(entity, newly_completed=repeat_task)
    await session.flush()
    await session.refresh(entity)
    entity_type = next(name for name, model in ENTITY_MODELS.items() if isinstance(entity, model))
    changes = [record_change(session, entity_type, entity, op)]
    if repeat_task and isinstance(entity, models.Task):
        changes.extend(await record_task_recurrence(session, entity))
    await commit_changes(session, changes, include_inline_changes=include_inline_changes)


async def record_task_recurrence(session: AsyncSession, task: models.Task) -> list[models.SyncChangelog]:
    raw_rule = task.rrule_json
    if task.status != "completed" or raw_rule is None or raw_rule == {}:
        return []
    try:
        zone = ZoneInfo(task.timezone) if task.timezone else timezone.utc
    except ZoneInfoNotFoundError:
        zone = timezone.utc

    def local_time(value: datetime) -> datetime:
        return value.replace(tzinfo=value.tzinfo or timezone.utc).astimezone(zone)

    anchor = reminder_anchor(task.start_at, task.due_at)
    reference = local_time(anchor or task.completed_at or datetime.now(timezone.utc))
    try:
        if not isinstance(raw_rule, dict):
            raise ValueError("recurrence rule must be an object")
        rule = raw_rule.copy()
        if "count" in rule:
            count = int(rule["count"])
            if count <= 1:
                return []
            rule["count"] = count - 1
        next_at = next_occurrence(rule, reference)
        if next_at is None:
            return []
        # A reopened task may already have a successor created with the old due-based ID.
        legacy_reference = local_time(task.due_at) if task.due_at else reference
        legacy_next_at = next_occurrence(rule, legacy_reference) if legacy_reference != reference else None
    except (TypeError, ValueError, OverflowError) as exc:
        logger.warning("Invalid task recurrence task_id=%s rrule=%r: %s", task.id, raw_rule, exc)
        return []
    if str(rule.get("freq", "")).lower() == "ebbinghaus":
        rule["ebbinghaus_step"] = rule.get("ebbinghaus_step", 0) + 1
    next_id = uuid5(task.id, next_at.isoformat())
    if await session.get(models.Task, next_id) is not None:
        return []
    if legacy_next_at is not None and await session.get(models.Task, uuid5(task.id, legacy_next_at.isoformat())) is not None:
        return []

    offset = next_at - reference
    next_task = models.Task(
        id=next_id, user_id=task.user_id, project_id=task.project_id,
        title=task.title, content=task.content, priority=task.priority,
        start_at=local_time(task.start_at) + offset if task.start_at else None,
        end_at=local_time(task.end_at) + offset if task.end_at else None,
        due_at=local_time(task.due_at) + offset if task.due_at else (None if task.start_at else next_at),
        is_all_day=task.is_all_day, timezone=task.timezone, rrule_json=rule,
        tag_ids_json=task.tag_ids_json, reminder_offsets_json=task.reminder_offsets_json,
        sort_order=task.sort_order,
    )
    session.add(next_task)
    await session.flush()
    changes = [record_change(session, "task", next_task)]
    subtasks = await session.scalars(select(models.Subtask).where(
        models.Subtask.user_id == task.user_id,
        models.Subtask.task_id == task.id,
        models.Subtask.deleted_at.is_(None),
    ))
    children = [
        models.Subtask(user_id=task.user_id, task_id=next_id, title=child.title, sort_order=child.sort_order)
        for child in subtasks.all()
    ]
    session.add_all(children)
    await session.flush()
    changes.extend(record_change(session, "subtask", child) for child in children)
    return changes


async def apply_mutation(
    session: AsyncSession,
    user_id: UUID,
    mutation: dict[str, Any],
    *,
    tag_id_remap: dict[UUID, UUID] | None = None,
    batch_created_ids: set[UUID] | None = None,
) -> dict[str, Any]:
    mutation_id = UUID(str(mutation["client_mutation_id"]))
    await acquire_user_sync_lock(session, user_id)

    previous = await session.get(models.ProcessedMutation, (user_id, mutation_id))
    if previous is not None:
        return previous.result_json

    async def reject(error: str) -> dict[str, Any]:
        result = {"client_mutation_id": str(mutation_id), "status": "rejected", "error": error}
        session.add(models.ProcessedMutation(
            user_id=user_id, client_mutation_id=mutation_id, seq=0, result_json=result,
        ))
        await session.flush()
        return result

    entity_type = str(mutation["entity_type"]).lower()
    entity_model = ENTITY_MODELS.get(entity_type)
    if entity_model is None:
        return {"client_mutation_id": str(mutation_id), "status": "invalid_entity"}
    entity_id = UUID(str(mutation["entity_id"]))
    op = str(mutation["op"])
    if op not in {"upsert", "delete"}:
        return {"client_mutation_id": str(mutation_id), "status": "invalid_op"}

    entity = await session.scalar(
        select(entity_model)
        .where(entity_model.id == entity_id, entity_model.user_id == user_id)
        .with_for_update()
    )
    payload = mutation.get("payload") or {}
    if op == "upsert" and entity_model is models.Attachment:
        if "size_bytes" in payload and (type(payload["size_bytes"]) is not int or payload["size_bytes"] < 0):
            return await reject("Attachment size_bytes must be a non-negative integer")
        if entity is None:
            return await reject("Attachment must be uploaded before syncing changes")
        payload = {key: value for key, value in payload.items() if key not in ATTACHMENT_BLOB_FIELDS}
    if op == "upsert" and entity_model is models.Task and "tag_ids_json" in payload:
        raw_tag_ids = payload["tag_ids_json"]
        if not isinstance(raw_tag_ids, list):
            logger.warning("Invalid tag_ids_json for task_id=%s: expected a list", entity_id)
            return await reject("tag_ids_json must be a list")
        canonical_tag_ids = []
        seen_tag_ids = set()
        for raw_tag_id in raw_tag_ids:
            try:
                tag_id = UUID(str(raw_tag_id))
            except ValueError:
                logger.warning("Invalid tag_id=%r for task_id=%s", raw_tag_id, entity_id)
                return await reject("Task has an invalid tag_id")
            tag_id = (tag_id_remap or {}).get(tag_id, tag_id)
            if tag_id not in seen_tag_ids:
                canonical_tag_ids.append(tag_id)
                seen_tag_ids.add(tag_id)
        if canonical_tag_ids:
            active_tag_ids = set((await session.scalars(
                select(models.Tag.id).where(
                    models.Tag.user_id == user_id,
                    models.Tag.deleted_at.is_(None),
                    models.Tag.id.in_(canonical_tag_ids),
                )
            )).all())
            if inactive_tag_ids := seen_tag_ids - active_tag_ids:
                logger.warning("Inactive tag_ids=%s for task_id=%s", sorted(inactive_tag_ids), entity_id)
            canonical_tag_ids = [tag_id for tag_id in canonical_tag_ids if tag_id in active_tag_ids]
        payload = {**payload, "tag_ids_json": [str(tag_id) for tag_id in canonical_tag_ids]}
    if op == "upsert" and entity_model is models.Task and "status" in payload and payload["status"] not in TASK_STATUSES:
        return {"client_mutation_id": str(mutation_id), "status": "invalid_payload", "reason": "invalid_task_status"}
    if op == "upsert":
        invalid_field = _invalid_required_field(entity_model, payload, is_new=entity is None)
        if invalid_field is not None:
            entity_label = entity_type.removesuffix("s").replace("_", " ").capitalize()
            return await reject(f"{entity_label} {invalid_field.replace('_', ' ')} is required")
    if op == "upsert" and entity is None and entity_model is models.Tag and entity_id in (tag_id_remap or {}):
        canonical = await session.scalar(
            select(models.Tag).where(
                models.Tag.id == tag_id_remap[entity_id],
                models.Tag.user_id == user_id,
                models.Tag.deleted_at.is_(None),
            )
        )
        if canonical is not None:
            change = record_change(session, "tag", canonical)
            await session.flush()
            result = {
                "client_mutation_id": str(mutation_id),
                "status": "applied",
                "seq": change.seq,
                "version": canonical.version,
                "entity": change.payload_json,
                "canonical_entity_id": str(canonical.id),
            }
            session.add(models.ProcessedMutation(
                user_id=user_id,
                client_mutation_id=mutation_id,
                seq=change.seq,
                result_json=result,
            ))
            await session.flush()
            return result

    habit_id = None
    if op == "upsert" and entity_model is models.HabitCheckin:
        try:
            habit_id = UUID(str(payload.get("habit_id", entity.habit_id if entity else None)))
        except ValueError:
            return await reject("Habit checkin has an invalid habit_id")
        parent = await session.scalar(select(models.Habit.id).where(
            models.Habit.id == habit_id,
            models.Habit.user_id == user_id,
            models.Habit.deleted_at.is_(None),
        ))
        if parent is None:
            return await reject("Habit checkin requires an active habit")

    base_version = mutation.get("base_version")
    previous_status = entity.status if isinstance(entity, models.Task) else None
    if entity is None and op == "delete":
        result = {"client_mutation_id": str(mutation_id), "status": "not_found"}
        aliases = [name for name, model in ENTITY_MODELS.items() if model is entity_model]
        latest = await session.scalar(
            select(models.SyncChangelog)
            .where(
                models.SyncChangelog.user_id == user_id,
                models.SyncChangelog.entity_type.in_(aliases),
                models.SyncChangelog.entity_id == entity_id,
            )
            .order_by(models.SyncChangelog.seq.desc()).limit(1)
        )
        seq = 0
        if latest and latest.op == "upsert" and latest.payload_json.get("deleted_at") is None:
            deleted_at = datetime.now(timezone.utc).isoformat()
            version = latest.version + 1
            payload = {**latest.payload_json, "version": version, "deleted_at": deleted_at, "updated_at": deleted_at}
            change = models.SyncChangelog(
                user_id=user_id, entity_type=latest.entity_type, entity_id=entity_id,
                op="delete", version=version, payload_json=payload,
            )
            session.add(change)
            await session.flush()
            seq = change.seq
            result.update(status="applied", seq=seq, version=version, entity=payload)
        processed = models.ProcessedMutation(
            user_id=user_id, client_mutation_id=mutation_id, seq=seq, result_json=result
        )
        session.add(processed)
        await session.flush()
        return result
    if entity is not None:
        if entity.deleted_at is not None and not (
            op == "upsert" and payload.get("restore") is True
        ):
            result = {
                "client_mutation_id": str(mutation_id),
                "status": "conflict",
                "reason": "deleted",
                "version": entity.version,
            }
            session.add(
                models.ProcessedMutation(
                    user_id=user_id,
                    client_mutation_id=mutation_id,
                    seq=0,
                    result_json=result,
                )
            )
            await session.flush()
            return result
        if base_version in (None, 0) and batch_created_ids is not None and entity_id in batch_created_ids:
            base_version = entity.version
    elif base_version not in (None, 0):
        result = {"client_mutation_id": str(mutation_id), "status": "conflict", "reason": "missing"}
        session.add(
            models.ProcessedMutation(
                user_id=user_id, client_mutation_id=mutation_id, seq=0, result_json=result
            )
        )
        await session.flush()
        return result

    conflict_reason = None
    if op == "upsert" and entity_model is models.FocusSession:
        status = payload.get("status", entity.status if entity else "running")
        if status in ACTIVE_FOCUS_STATUSES and await find_active_focus(session, user_id, exclude_id=entity_id):
            conflict_reason = "focus_already_active"
    if habit_id is not None:
        day = payload.get("checkin_date", entity.checkin_date if entity else None)
        if day is not None:
            checkin = await find_habit_checkin(
                session, user_id, habit_id,
                _parse_value(models.HabitCheckin.__table__.c.checkin_date, day),
            )
            if checkin is not None and checkin.id != entity_id:
                conflict_reason = "habit_already_checked_in"
    if conflict_reason:
        result = {"client_mutation_id": str(mutation_id), "status": "conflict", "reason": conflict_reason}
        session.add(models.ProcessedMutation(
            user_id=user_id, client_mutation_id=mutation_id, seq=0, result_json=result,
        ))
        await session.flush()
        return result

    now = datetime.now(timezone.utc)
    is_new_entity = entity is None
    if entity is None:
        entity = entity_model(id=entity_id, user_id=user_id)
        session.add(entity)
        entity.version = 1
        if batch_created_ids is not None:
            batch_created_ids.add(entity_id)
    else:
        entity.version += 1

    if op == "delete":
        entity.deleted_at = now
    else:
        entity.deleted_at = None if payload.get("restore") is True else entity.deleted_at
        allowed = {column.name for column in entity_model.__table__.columns}
        for key, value in payload.items():
            if key in allowed and key not in SYNC_MANAGED_FIELDS and key != "storage_path":
                if key == "completed_at" and isinstance(entity, models.Task) and payload.get("status", entity.status) != "completed":
                    continue
                setattr(entity, key, _parse_value(entity_model.__table__.columns[key], value))
    if (
        is_new_entity and isinstance(entity, models.Task)
        and "reminder_offsets_json" not in payload
    ):
        # 客户端新建任务且未显式提供提醒偏移：有时间锚点落默认 [0, 5]，无锚点保持空。
        # 仅作用于本次插入；已有任务的提醒不被改写，批量导入（import_ticktick）也不走本路径。
        entity.reminder_offsets_json = default_reminder_offsets(entity.start_at, entity.due_at)
    completed_task = False
    if op == "upsert" and isinstance(entity, models.Task):
        completed_task = entity.status == "completed" and previous_status != "completed"
        normalize_task_completion(entity, newly_completed=completed_task)
    await session.flush()
    await session.refresh(entity)
    change = record_change(session, entity_type, entity, op)
    await session.flush()
    if completed_task:
        await record_task_recurrence(session, entity)
    result = {
        "client_mutation_id": str(mutation_id),
        "status": "applied",
        "seq": change.seq,
        "version": entity.version,
        "entity": change.payload_json,
    }
    session.add(
        models.ProcessedMutation(
            user_id=user_id,
            client_mutation_id=mutation_id,
            seq=change.seq,
            result_json=result,
        )
    )
    await session.flush()
    return result
