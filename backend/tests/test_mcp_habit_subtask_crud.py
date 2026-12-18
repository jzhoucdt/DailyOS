from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from app.db.models import Habit, Subtask, SyncChangelog, Task, User
from test_mcp_daily import daily_mcp

pytestmark = pytest.mark.asyncio


async def test_update_habit_partial_archive_and_sync(daily_mcp):
    call, factory, user_id = daily_mcp
    habit = await call("daily_create_habit", name="Read", reminder_time="08:30")
    habit_id = habit["id"]
    updated = await call(
        "daily_update_habit", habit_id=habit_id, name="Write", frequency=[1, 3, 5], target_count=2,
        icon="pen", color_hex="#123456", sort_order=4, archived=True,
    )
    assert updated["archived_at"] is not None
    assert updated == {
        **habit, "name": "Write", "frequency_json": [1, 3, 5], "target_count": 2, "icon": "pen",
        "color_hex": "#123456", "sort_order": 4, "archived_at": updated["archived_at"],
        "version": habit["version"] + 1,
    }
    assert (await call("daily_list_habits"))["habits"] == []
    repeated = await call("daily_update_habit", habit_id=habit_id, archived=True, reminder_time="09:15:42")
    assert repeated == {**updated, "reminder_time": "09:15:42", "version": updated["version"] + 1}
    restored = await call(
        "daily_update_habit", habit_id=habit_id, archived=False, frequency={"type": "daily"}, reminder_time="13:45",
    )
    assert restored["archived_at"] is None
    assert restored["frequency_json"] == {"type": "daily"}
    assert (await call("daily_list_habits"))["habits"][0]["reminder_time"] == "13:45:00"
    cleared = await call("daily_update_habit", habit_id=habit_id, reminder_time="", sort_order=0)
    assert cleared == {**restored, "version": restored["version"] + 1, "reminder_time": None, "sort_order": 0}
    async with factory() as session:
        changes = (await session.scalars(select(SyncChangelog).where(
            SyncChangelog.user_id == user_id, SyncChangelog.entity_id == UUID(habit_id),
        ).order_by(SyncChangelog.seq))).all()
    assert [(change.entity_type, change.op, change.version) for change in changes] == [
        ("habit", "upsert", version) for version in range(1, 6)
    ]
    assert changes[-1].payload_json["reminder_time"] is None


async def test_invalid_habit_updates_leave_habit_unchanged(daily_mcp):
    call, _, _ = daily_mcp
    habit = await call("daily_create_habit", name="Read", reminder_time="08:30")
    for value in ("08:00+01:00", "08:00:00Z"):
        await call("daily_update_habit", habit_id=habit["id"], reminder_time=value, expect_error="without an offset")
    for value in ("08", "0800", "24:00", "09:00:00.5", "oops"):
        await call("daily_update_habit", habit_id=habit["id"], reminder_time=value, expect_error="HH:MM")
    for field, value in (("name", " "), ("target_count", 0), ("color_hex", "#1234567"), ("frequency", 3)):
        await call("daily_update_habit", habit_id=habit["id"], expect_error=field, **{field: value})
    assert (await call("daily_list_habits"))["habits"] == [habit]


async def test_subtask_lifecycle_and_sync(daily_mcp):
    call, factory, user_id = daily_mcp
    task = await call("daily_create_task", title="Packing")
    child = await call("daily_create_subtask", task_id=task["id"], title="Shoes", sort_order=5)
    child_id = child["id"]
    assert child == {
        "id": child_id, "task_id": task["id"], "title": "Shoes", "sort_order": 5, "is_completed": False, "version": 1,
    }
    done = await call("daily_update_subtask", subtask_id=child_id, title="Boots", is_completed=True)
    assert done == {**child, "title": "Boots", "is_completed": True, "version": 2}
    reopened = await call("daily_update_subtask", subtask_id=child_id, is_completed=False, sort_order=0)
    assert reopened == {**done, "is_completed": False, "sort_order": 0, "version": 3}
    assert await call("daily_delete_subtask", subtask_id=child_id) == {"deleted": True, "subtask_id": child_id}
    assert (await call("daily_get_task", task_id=task["id"]))["subtasks"] == []
    await assert_inactive_subtask(call, child_id)
    async with factory() as session:
        row = await session.get(Subtask, UUID(child_id))
        assert row.deleted_at is not None and row.version == 4
        changes = (await session.scalars(select(SyncChangelog).where(
            SyncChangelog.user_id == user_id, SyncChangelog.entity_id == UUID(child_id),
        ).order_by(SyncChangelog.seq))).all()
    assert [(change.entity_type, change.op, change.version) for change in changes] == [
        ("subtask", "upsert", 1), ("subtask", "upsert", 2), ("subtask", "upsert", 3), ("subtask", "delete", 4),
    ]
    assert changes[1].payload_json["is_completed"] is True
    assert changes[-1].payload_json["task_id"] == task["id"]
    assert changes[-1].payload_json["deleted_at"] is not None


async def assert_inactive_subtask(call, child_id):
    await call("daily_update_subtask", subtask_id=child_id, title="Denied", expect_error="active subtask")
    await call("daily_delete_subtask", subtask_id=child_id, expect_error="active subtask")


async def test_cannot_mutate_foreign_habit_or_subtasks(daily_mcp):
    call, factory, _ = daily_mcp
    other_id = uuid4()
    async with factory.begin() as session:
        session.add(User(id=other_id, phone_e164="+15555550125"))
        await session.flush()
        task = Task(user_id=other_id, title="Private")
        habit = Habit(user_id=other_id, name="Private", frequency_json={})
        session.add_all([task, habit])
        await session.flush()
        child = Subtask(user_id=other_id, task_id=task.id, title="Private")
        session.add(child)
    await call("daily_update_habit", habit_id=str(habit.id), archived=True, expect_error="active habit")
    await call("daily_create_subtask", task_id=str(task.id), title="Denied", expect_error="active task")
    await assert_inactive_subtask(call, str(child.id))
    async with factory() as session:
        assert await session.scalar(select(SyncChangelog)) is None


async def test_cannot_mutate_deleted_habit_or_children_of_deleted_task(daily_mcp):
    call, _, _ = daily_mcp
    habit = await call("daily_create_habit", name="Read")
    await call("daily_delete_habit", habit_id=habit["id"])
    await call("daily_update_habit", habit_id=habit["id"], name="Denied", expect_error="active habit")
    task = await call("daily_create_task", title="Packing")
    child = await call("daily_create_subtask", task_id=task["id"], title="Shoes")
    await call("daily_delete_task", task_id=task["id"])
    await call("daily_create_subtask", task_id=task["id"], title="Denied", expect_error="active task")
    await assert_inactive_subtask(call, child["id"])


@pytest.mark.parametrize("daily_mcp", [["read"]], indirect=True)
async def test_habit_and_subtask_mutations_require_write(daily_mcp):
    call, _, _ = daily_mcp
    entity_id = str(uuid4())
    denied = "write"
    await call("daily_update_habit", habit_id=entity_id, name="Denied", expect_error=denied)
    await call("daily_create_subtask", task_id=entity_id, title="Denied", expect_error=denied)
    await call("daily_update_subtask", subtask_id=entity_id, is_completed=True, expect_error=denied)
    await call("daily_delete_subtask", subtask_id=entity_id, expect_error=denied)
