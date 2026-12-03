from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from itertools import count
from unittest.mock import AsyncMock
from uuid import UUID, uuid4

import httpx
import pytest
import pytest_asyncio
from fastapi import FastAPI
from mcp.types import CallToolResult
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings
from app.db.models import Base, FocusSession, Habit, HabitCheckin, McpToken, Project, SyncChangelog, Tag, Task, User
from app.db.session import create_db_engine
from app.mcp_server.asgi import create_mcp_asgi_app
from app.ws.hub import hub


@pytest_asyncio.fixture
async def daily_mcp(request):
    settings = Settings(database_url="sqlite+aiosqlite:///:memory:", jwt_secret="test")
    engine = create_db_engine(settings.database_url)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    user_id = uuid4()
    pat = "dos_pat_dailytest_fixture-secret"
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with factory.begin() as session:
            session.add(User(id=user_id, phone_e164="+15555550124"))
            await session.flush()
            session.add(McpToken(
                user_id=user_id,
                key_prefix="dailytest",
                token_hash=hashlib.sha256(pat.encode()).hexdigest(),
                name="DailyOS workflow tests",
                scopes_json=getattr(request, "param", ["read", "write"]),
            ))

        app = FastAPI()
        app.mount("/mcp", create_mcp_asgi_app(factory, settings))
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://testserver",
            headers={
                "Authorization": f"Bearer {pat}",
                "Accept": "application/json, text/event-stream",
            },
        ) as client:
            request_ids = count(1)

            async def rpc_request(method, params):
                request_id = next(request_ids)
                response = await client.post("/mcp/", json={
                    "jsonrpc": "2.0", "id": request_id, "method": method, "params": params,
                })
                assert response.status_code == 200, response.text
                body = response.json()
                assert body["id"] == request_id
                assert "error" not in body, body
                return body["result"]

            initialized = await rpc_request("initialize", {
                "protocolVersion": "2025-03-26",
                "capabilities": {},
                "clientInfo": {"name": "daily-workflow-test", "version": "1"},
            })
            client.headers["MCP-Protocol-Version"] = initialized["protocolVersion"]

            async def call(name, /, *, expect_error=None, **arguments):
                result = CallToolResult.model_validate(await rpc_request("tools/call", {
                    "name": name, "arguments": arguments,
                }))
                call.raw_result = result
                if expect_error is not None:
                    assert result.isError, (name, result)
                    assert expect_error in result.content[0].text
                    return
                assert not result.isError, (name, result.content)
                assert result.structuredContent is not None, name
                structured = result.structuredContent
                return structured["result"] if set(structured) == {"result"} else structured

            yield call, factory, user_id
    finally:
        await engine.dispose()


@pytest.fixture
def sync_broadcast(monkeypatch):
    broadcast = AsyncMock()
    monkeypatch.setattr(hub, "broadcast", broadcast)
    return broadcast


async def assert_delete_sync(factory, user_id, broadcast, expected):
    async with factory() as session:
        changes = (await session.scalars(select(SyncChangelog).where(
            SyncChangelog.user_id == user_id, SyncChangelog.op == "delete",
        ).order_by(SyncChangelog.seq))).all()
    assert {(change.entity_type, str(change.entity_id)): change.version for change in changes} == expected
    assert len(changes) == len(expected)
    [(recipient, _, payload)] = [
        event.args for event in broadcast.await_args_list if event.args[1] == "sync_available"
    ]
    assert recipient == user_id
    assert payload["latest_seq"] == changes[-1].seq
    assert payload["changes"] == [
        {
            "seq": change.seq,
            "entity_type": change.entity_type,
            "entity_id": str(change.entity_id),
            "op": "delete",
            "version": change.version,
            "payload": change.payload_json,
            "created_at": change.created_at.isoformat(),
            "deleted_at": change.payload_json["deleted_at"],
        }
        for change in changes
    ]


@pytest.mark.asyncio
async def test_daily_task_crud_and_status_tools(daily_mcp):
    call, factory, user_id = daily_mcp
    task = await call("daily_create_task", title="Review budget", subtasks=["Confirm totals"])
    task_id = task["id"]
    assert task["status"] == "todo"
    child = task["subtasks"][0]
    assert child["title"] == "Confirm totals"
    assert child["is_completed"] is False

    changed = await call("daily_update_task", task_id=task_id, title="Review Q4 budget", priority=2)
    assert changed["id"] == task_id
    assert changed["title"] == "Review Q4 budget"
    assert changed["priority"] == 2
    assert changed["version"] == task["version"] + 1

    toggled = await call("daily_toggle_subtask", subtask_id=child["id"])
    assert toggled["task_id"] == task_id
    assert toggled["is_completed"] is True
    assert toggled["version"] == child["version"] + 1
    fetched = await call("daily_get_task", task_id=task_id)
    assert fetched["title"] == changed["title"]
    assert fetched["subtasks"][0]["is_completed"] is True

    posted = await call("daily_add_comment", task_id=task_id, content="Totals confirmed", kind="log")
    assert posted["task_id"] == task_id
    assert posted["kind"] == "log"
    comments = (await call("daily_list_comments", task_id=task_id))["comments"]
    assert [(item["id"], item["content"]) for item in comments] == [(posted["id"], "Totals confirmed")]

    completed = await call("daily_complete_task", task_id=task_id)
    assert completed["status"] == "completed"
    assert completed["completed_at"] is not None
    assert completed["version"] == changed["version"] + 1
    abandoned = await call("daily_abandon_task", task_id=task_id)
    assert abandoned["status"] == "abandoned"
    assert abandoned["completed_at"] is None
    assert abandoned["version"] == completed["version"] + 1
    assert (await call("daily_get_task", task_id=task_id))["status"] == "abandoned"
    reopened = await call("daily_reopen_task", task_id=task_id)
    assert reopened["status"] == "todo"
    assert reopened["completed_at"] is None
    assert reopened["version"] == abandoned["version"] + 1

    assert await call("daily_delete_task", task_id=task_id) is True
    assert await call("daily_get_task", task_id=task_id) is None
    assert (await call("daily_list_tasks"))["tasks"] == []
    async with factory() as session:
        changes = (await session.scalars(select(SyncChangelog).where(
            SyncChangelog.user_id == user_id,
            SyncChangelog.entity_id == UUID(task_id),
        ).order_by(SyncChangelog.seq))).all()
    assert [change.op for change in changes] == ["upsert"] * 5 + ["delete"]
    assert [change.payload_json["status"] for change in changes if change.op == "upsert"] == [
        "todo", "todo", "completed", "abandoned", "todo",
    ]
    assert changes[3].payload_json["completed_at"] is None
    assert changes[-1].version == reopened["version"] + 1


@pytest.mark.asyncio
async def test_daily_batch_create_tasks_persists_one_sync_batch(daily_mcp, sync_broadcast):
    call, factory, user_id = daily_mcp
    result = await call(
        "daily_batch_create_tasks", idempotency_key="batch-create:test-1",
        items=[
            {"title": "Plan release", "subtasks": ["Write notes", "Check dependencies"]},
            {"title": "Review release", "due_at": "2020-01-07T16:30:00+00:00", "priority": 2},
            {"title": "Publish release", "reminder_offsets": [15, 5, 15]},
        ],
    )

    assert result["failed"] == []
    first, second, third = result["created"]
    assert [item["title"] for item in (first, second, third)] == [
        "Plan release", "Review release", "Publish release",
    ]
    assert [(item["title"], item["sort_order"], item["is_completed"]) for item in first["subtasks"]] == [
        ("Write notes", 0, False), ("Check dependencies", 1, False),
    ]
    assert second["priority"] == 2
    assert second["reminder_offsets_json"] == [0, 5]
    assert third["reminder_offsets_json"] == [5, 15]
    assert {item["id"] for item in (await call("daily_list_tasks"))["tasks"]} == {first["id"], second["id"], third["id"]}
    assert (await call("daily_get_task", task_id=first["id"]))["subtasks"] == first["subtasks"]

    async with factory() as session:
        changes = (await session.scalars(select(SyncChangelog).order_by(SyncChangelog.seq))).all()
    assert len(changes) == 5
    assert {(change.entity_type, str(change.entity_id)) for change in changes} == {
        ("task", first["id"]), ("task", second["id"]), ("task", third["id"]),
    } | {("subtask", item["id"]) for item in first["subtasks"]}
    sync_broadcast.assert_awaited_once_with(user_id, "sync_available", {"latest_seq": changes[-1].seq})


@pytest.mark.asyncio
async def test_daily_batch_create_tasks_rejects_all_items_when_links_are_invalid(daily_mcp, sync_broadcast):
    call, factory, _ = daily_mcp
    result = await call(
        "daily_batch_create_tasks", idempotency_key="batch-create:test-2",
        items=[
            {"title": "Valid task", "subtasks": ["Would be created"]},
            {"title": "Missing project", "project_id": str(uuid4())},
            {"title": "Missing tag", "tag_ids": [str(uuid4())]},
        ],
    )

    assert result == {"error": "validation_failed", "failures": [
        {"index": 1, "error": "project_id does not identify an active project"},
        {"index": 2, "error": "tag_ids must identify active tags owned by the user"},
    ]}
    assert (await call("daily_list_tasks", include_completed=True))["tasks"] == []
    async with factory() as session:
        assert (await session.scalars(select(Task))).all() == []
        assert (await session.scalars(select(SyncChangelog))).all() == []
    sync_broadcast.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("tool", ["daily_batch_create_tasks", "daily_batch_update_tasks"], ids=["create", "update"])
async def test_daily_task_batch_tools_reject_invalid_idempotency_key(daily_mcp, tool):
    call, _, _ = daily_mcp
    item = {"title": "Batch task"}
    if tool == "daily_batch_update_tasks":
        item["task_id"] = str(uuid4())
    await call(tool, items=[item], idempotency_key="invalid batch key!", expect_error="match pattern")
    assert (await call("daily_list_tasks", include_completed=True))["tasks"] == []


@pytest.mark.asyncio
async def test_daily_batch_update_tasks_persists_changes_and_recurs(daily_mcp, sync_broadcast):
    call, _, _ = daily_mcp
    first = await call("daily_create_task", title="Review original", priority=2, reminder_offsets=[15])
    second = await call(
        "daily_create_task", title="Review recurring checklist", due_at="2020-01-06T15:00:00+00:00",
        rrule_json={"freq": "DAILY", "count": 3},
    )
    missing_id = str(uuid4())
    sync_broadcast.reset_mock()

    result = await call(
        "daily_batch_update_tasks", idempotency_key="batch-update:test-1",
        items=[
            {"task_id": first["id"], "title": "Review revised", "priority": 0, "reminder_offsets": []},
            {"task_id": missing_id, "title": "Missing task"},
            {"task_id": second["id"], "status": "completed", "reminder_offsets": None},
        ],
    )

    assert result["not_found"] == [missing_id]
    assert result.get("failures", []) == []
    updated_first, updated_second = result["updated"]
    assert (updated_first["id"], updated_first["title"], updated_first["priority"]) == (
        first["id"], "Review revised", 0,
    )
    assert updated_first["reminder_offsets_json"] == []
    assert updated_first["version"] == first["version"] + 1
    assert updated_second["id"] == second["id"]
    assert updated_second["status"] == "completed"
    assert updated_second["completed_at"] is not None
    assert updated_second["reminder_offsets_json"] == [0, 5]
    assert updated_second["version"] == second["version"] + 1
    for updated in (updated_first, updated_second):
        fetched = await call("daily_get_task", task_id=updated["id"])
        assert {key: fetched[key] for key in updated} == updated
    [successor] = (await call("daily_list_tasks", status="todo", query=second["title"]))["tasks"]
    # list_tasks localizes to Asia/Shanghai by default: 15:00Z == 23:00+08 on 2020-01-07.
    assert successor["due_at"] == "2020-01-07T23:00:00+08:00"
    assert successor["id"] != second["id"]
    assert sync_broadcast.await_count == 1


@pytest.mark.asyncio
async def test_daily_batch_update_tasks_leaves_invalid_item_untouched(daily_mcp):
    call, _, _ = daily_mcp
    kept = await call("daily_create_task", title="Keep original", reminder_offsets=[15])
    changed = await call("daily_create_task", title="Change original")
    original = await call("daily_get_task", task_id=kept["id"])

    result = await call(
        "daily_batch_update_tasks", idempotency_key="batch-update:test-2",
        items=[
            {"task_id": kept["id"], "title": "Invalid change", "tag_ids": [str(uuid4())], "status": "completed"},
            {"task_id": changed["id"], "title": "Valid change"},
        ],
    )

    assert result["not_found"] == []
    assert result["failures"] == [{
        "index": 0, "task_id": kept["id"], "error": "tag_ids must identify active tags owned by the user",
    }]
    [updated] = result["updated"]
    assert updated["id"] == changed["id"]
    assert updated["title"] == "Valid change"
    assert (await call("daily_get_task", task_id=changed["id"]))["title"] == "Valid change"
    assert await call("daily_get_task", task_id=kept["id"]) == original


@pytest.mark.asyncio
async def test_daily_list_tasks_emits_single_content_block_over_http(daily_mcp):
    call, _, _ = daily_mcp
    tasks = [
        await call("daily_create_task", title=title)
        for title in ("Write outline", "Review draft", "Send report")
    ]

    listed = (await call("daily_list_tasks", limit=50))["tasks"]

    # Regression: the MCP SDK splits a bare list into one content block per element;
    # the dict envelope must keep the whole result inside a single block.
    raw = call.raw_result
    assert len(raw.content) == 1, raw.content
    parsed = json.loads(raw.content[0].text)
    assert parsed["count"] == len(tasks)
    assert len(parsed["tasks"]) == len(tasks)
    assert {item["id"] for item in listed} == {task["id"] for task in tasks}


@pytest.mark.asyncio
async def test_daily_list_tools_emit_single_content_block(daily_mcp):
    call, _, _ = daily_mcp
    task = await call("daily_create_task", title="Overdue anchor", due_at="2020-01-01T00:00:00+00:00")
    await call("daily_add_comment", task_id=task["id"], content="Note", kind="log")
    await call("daily_create_project", name="Work")
    await call("daily_upsert_tag", name="Tag", color_hex="#123456")
    await call("daily_create_habit", name="Read", frequency={"type": "daily"}, target_count=1)

    cases = [
        ("daily_list_comments", "comments", {"task_id": task["id"]}),
        ("daily_get_overdue", "tasks", {}),
        ("daily_list_projects", "projects", {}),
        ("daily_list_tags", "tags", {}),
        ("daily_list_habits", "habits", {}),
    ]
    for tool, key, args in cases:
        fetched = (await call(tool, **args))[key]
        raw = call.raw_result
        assert len(raw.content) == 1, (tool, raw.content)
        parsed = json.loads(raw.content[0].text)
        assert parsed["count"] == len(fetched), tool
        assert len(parsed[key]) == len(fetched), tool


@pytest.mark.asyncio
async def test_daily_list_tasks_combines_tag_priority_due_and_pagination_filters(daily_mcp):
    call, _, _ = daily_mcp
    tag_a = (await call("daily_upsert_tag", name="A", color_hex="#123456"))["id"]
    tag_b = (await call("daily_upsert_tag", name="B", color_hex="#654321"))["id"]
    both_tags = [tag_a, tag_b]
    window_start = "2020-01-07T00:00:00+00:00"
    window_end = "2020-01-08T00:00:00+00:00"
    lower = await call("daily_create_task", title="Lower boundary", due_at=window_start, priority=0, tag_ids=both_tags)
    upper = await call("daily_create_task", title="Upper boundary", due_at=window_end, priority=0, tag_ids=[tag_b, tag_a])
    await call("daily_create_task", title="Only A", due_at=window_start, priority=0, tag_ids=[tag_a])
    await call("daily_create_task", title="Only B", due_at=window_start, priority=0, tag_ids=[tag_b])
    await call("daily_create_task", title="Different priority", due_at=window_start, priority=1, tag_ids=both_tags)
    await call(
        "daily_create_task", title="Before window", due_at="2020-01-06T23:59:59+00:00", priority=0, tag_ids=both_tags,
    )
    await call(
        "daily_create_task", title="After window", due_at="2020-01-08T00:00:01+00:00", priority=0, tag_ids=both_tags,
    )
    await call("daily_create_task", title="No due date", priority=0, tag_ids=both_tags)

    filters = {
        "tag_ids": both_tags, "priority": 0,
        "due_from": "2020-01-07T08:00:00+08:00", "due_to": "2020-01-08T08:00:00+08:00",
    }
    matched = [item["id"] for item in (await call("daily_list_tasks", **filters))["tasks"]]
    assert set(matched) == {lower["id"], upper["id"]}
    assert [item["id"] for item in (await call("daily_list_tasks", limit=1, **filters))["tasks"]] == matched[:1]
    assert [item["id"] for item in (await call("daily_list_tasks", offset=1, limit=1, **filters))["tasks"]] == matched[1:]
    assert (await call("daily_list_tasks", offset=2, limit=1, **filters))["tasks"] == []
    assert (await call("daily_list_tasks", tag_ids=[str(uuid4())]))["tasks"] == []
    unscheduled = (await call("daily_list_tasks", unscheduled_only=True))["tasks"]
    assert [item["title"] for item in unscheduled] == ["No due date"]

    await call(
        "daily_list_tasks", due_from=window_end, due_to=window_start,
        expect_error="due_from must be on or before due_to",
    )
    await call("daily_list_tasks", offset=-1, expect_error="greater than or equal to 0")


@pytest.mark.asyncio
async def test_daily_task_schedule_fields_round_trip(daily_mcp):
    call, _, _ = daily_mcp
    initial = {"is_all_day": True, "rrule_json": {"freq": "WEEKLY", "interval": 2}, "timezone": "Asia/Shanghai"}
    task = await call("daily_create_task", title="Plan recurring work", **initial)
    task_id = task["id"]
    fetched = await call("daily_get_task", task_id=task_id)
    assert {key: task[key] for key in initial} == initial
    assert {key: fetched[key] for key in initial} == initial

    await call("daily_update_task", task_id=task_id, is_all_day=False, rrule_json={"freq": "DAILY"})
    fetched = await call("daily_get_task", task_id=task_id)
    assert fetched["is_all_day"] is False
    assert fetched["rrule_json"] == {"freq": "DAILY"}
    assert fetched["timezone"] == "Asia/Shanghai"

    await call("daily_update_task", task_id=task_id, timezone="UTC", is_all_day=None, rrule_json=None)
    fetched = await call("daily_get_task", task_id=task_id)
    assert fetched["is_all_day"] is False
    assert fetched["rrule_json"] == {"freq": "DAILY"}
    assert fetched["timezone"] == "UTC"

    defaulted = await call("daily_create_task", title="Unscheduled task")
    assert defaulted["is_all_day"] is False
    assert defaulted["rrule_json"] is None
    assert defaulted["timezone"] is None


@pytest.mark.asyncio
async def test_daily_task_rejects_non_object_recurrence_rules(daily_mcp):
    call, _, _ = daily_mcp
    error = "rrule_json must be an object"
    await call("daily_create_task", title="Invalid recurrence", rrule_json=[], expect_error=error)
    assert (await call("daily_list_tasks"))["tasks"] == []

    task = await call("daily_create_task", title="Recurring task", rrule_json={"freq": "DAILY"})
    await call("daily_update_task", task_id=task["id"], rrule_json=[], expect_error=error)
    assert await call("daily_get_task", task_id=task["id"]) == task


@pytest.mark.asyncio
async def test_daily_task_tag_order_is_preserved(daily_mcp):
    call, _, _ = daily_mcp
    tag_a = await call("daily_upsert_tag", name="Content", color_hex="#123456")
    tag_b = await call("daily_upsert_tag", name="Source", color_hex="#654321")

    created = await call("daily_create_task", title="Tagged task", tag_ids=[tag_b["id"], tag_a["id"]])
    assert created["tag_ids_json"] == [tag_b["id"], tag_a["id"]]

    updated = await call(
        "daily_update_task", task_id=created["id"], tag_ids=[tag_a["id"], tag_b["id"]],
    )
    assert updated["tag_ids_json"] == [tag_a["id"], tag_b["id"]]
    fetched = await call("daily_get_task", task_id=created["id"])
    assert fetched["tag_ids_json"] == [tag_a["id"], tag_b["id"]]


@pytest.mark.asyncio
async def test_daily_task_reminder_offsets_create_and_read(daily_mcp):
    call, _, _ = daily_mcp
    task = await call("daily_create_task", title="Review reminders", reminder_offsets=[15, 30, 15])
    assert task["reminder_offsets_json"] == [15, 30]

    fetched = await call("daily_get_task", task_id=task["id"])
    assert fetched["reminder_offsets_json"] == [15, 30]
    listed = (await call("daily_list_tasks"))["tasks"]
    assert [(item["id"], item["reminder_offsets_json"]) for item in listed] == [(task["id"], [15, 30])]


@pytest.mark.asyncio
async def test_daily_task_reminder_offsets_replace_and_clear(daily_mcp):
    call, factory, user_id = daily_mcp
    task = await call("daily_create_task", title="Review reminders", reminder_offsets=[10080, 0])
    task_id = task["id"]
    assert task["reminder_offsets_json"] == [0, 10080]

    updated = await call("daily_update_task", task_id=task_id, reminder_offsets=[10, 5])
    assert updated["reminder_offsets_json"] == [5, 10]
    assert updated["version"] == task["version"] + 1
    assert (await call("daily_get_task", task_id=task_id))["reminder_offsets_json"] == [5, 10]

    cleared = await call("daily_update_task", task_id=task_id, reminder_offsets=[])
    assert cleared["reminder_offsets_json"] == []
    assert cleared["version"] == updated["version"] + 1
    assert (await call("daily_get_task", task_id=task_id))["reminder_offsets_json"] == []

    async with factory() as session:
        changes = (await session.scalars(select(SyncChangelog).where(
            SyncChangelog.user_id == user_id,
            SyncChangelog.entity_id == UUID(task_id),
        ).order_by(SyncChangelog.seq))).all()
    assert [change.version for change in changes] == [task["version"], updated["version"], cleared["version"]]
    assert [change.payload_json["reminder_offsets_json"] for change in changes] == [[0, 10080], [5, 10], []]


@pytest.mark.asyncio
@pytest.mark.parametrize("arguments", [{}, {"reminder_offsets": None}], ids=["omitted", "null"])
async def test_daily_task_reminder_offsets_preserve_on_none(daily_mcp, arguments):
    call, _, _ = daily_mcp
    defaulted = await call("daily_create_task", title="No reminders", **arguments)
    assert defaulted["reminder_offsets_json"] == []

    task = await call("daily_create_task", title="Review reminders", reminder_offsets=[15, 30])
    updated = await call("daily_update_task", task_id=task["id"], title="Review again", **arguments)
    assert updated["reminder_offsets_json"] == [15, 30]
    assert (await call("daily_get_task", task_id=task["id"]))["reminder_offsets_json"] == [15, 30]


@pytest.mark.asyncio
@pytest.mark.parametrize("anchor", ["due_at", "start_at"], ids=["due-at", "start-at"])
@pytest.mark.parametrize("arguments", [{}, {"reminder_offsets": None}], ids=["omitted", "null"])
async def test_daily_task_reminder_offsets_default_with_anchor(daily_mcp, anchor, arguments):
    call, _, _ = daily_mcp
    task = await call(
        "daily_create_task", title="Default reminders",
        **{anchor: "2026-01-07T14:00:00+00:00"}, **arguments,
    )
    assert task["reminder_offsets_json"] == [0, 5]
    fetched = await call("daily_get_task", task_id=task["id"])
    assert fetched["reminder_offsets_json"] == [0, 5]


@pytest.mark.asyncio
async def test_daily_task_reminder_offsets_explicit_empty_and_single(daily_mcp):
    call, _, _ = daily_mcp
    due_at = "2026-01-07T14:00:00+00:00"

    cleared = await call("daily_create_task", title="No reminders", due_at=due_at, reminder_offsets=[])
    assert cleared["reminder_offsets_json"] == []

    single = await call("daily_create_task", title="One reminder", due_at=due_at, reminder_offsets=[10])
    assert single["reminder_offsets_json"] == [10]

    # 显式非空列表仍去重升序，且不叠加默认提醒
    mixed = await call("daily_create_task", title="Dedup reminders", due_at=due_at, reminder_offsets=[7, 7, 2])
    assert mixed["reminder_offsets_json"] == [2, 7]


@pytest.mark.asyncio
async def test_daily_task_existing_reminders_not_defaulted_on_update(daily_mcp):
    call, _, _ = daily_mcp
    due_at = "2026-01-07T14:00:00+00:00"

    kept = await call("daily_create_task", title="Keep reminders", due_at=due_at, reminder_offsets=[15])
    assert kept["reminder_offsets_json"] == [15]
    updated = await call("daily_update_task", task_id=kept["id"], title="Keep reminders again")
    assert updated["reminder_offsets_json"] == [15]
    assert (await call("daily_get_task", task_id=kept["id"]))["reminder_offsets_json"] == [15]

    empty = await call("daily_create_task", title="Empty reminders", due_at=due_at, reminder_offsets=[])
    assert empty["reminder_offsets_json"] == []
    updated_empty = await call("daily_update_task", task_id=empty["id"], title="Empty reminders again")
    assert updated_empty["reminder_offsets_json"] == []
    assert (await call("daily_get_task", task_id=empty["id"]))["reminder_offsets_json"] == []


@pytest.mark.asyncio
@pytest.mark.parametrize("offset", [10081, -5, 9999001, 9999002])
async def test_daily_task_reminder_offsets_reject_out_of_range(daily_mcp, offset):
    call, _, _ = daily_mcp
    error = "between 0 and 10080 minutes"
    await call("daily_create_task", title="Invalid reminders", reminder_offsets=[offset], expect_error=error)
    assert (await call("daily_list_tasks"))["tasks"] == []

    task = await call("daily_create_task", title="Review reminders", reminder_offsets=[15])
    await call("daily_update_task", task_id=task["id"], reminder_offsets=[offset], expect_error=error)
    fetched = await call("daily_get_task", task_id=task["id"])
    assert fetched["reminder_offsets_json"] == [15]
    assert fetched["version"] == task["version"]


@pytest.mark.asyncio
@pytest.mark.parametrize("offset", [15.5, 15.0, True, "15"], ids=["float", "integral-float", "bool", "string"])
async def test_daily_task_reminder_offsets_reject_non_integer(daily_mcp, offset):
    call, _, _ = daily_mcp
    await call("daily_create_task", title="Invalid reminders", reminder_offsets=[offset], expect_error="integer")
    assert (await call("daily_list_tasks"))["tasks"] == []

    task = await call("daily_create_task", title="Review reminders", reminder_offsets=[15])
    await call("daily_update_task", task_id=task["id"], reminder_offsets=[offset], expect_error="integer")
    fetched = await call("daily_get_task", task_id=task["id"])
    assert fetched["reminder_offsets_json"] == [15]
    assert fetched["version"] == task["version"]


@pytest.mark.asyncio
async def test_daily_task_views_search_and_abandoned_recurrence(daily_mcp):
    call, factory, user_id = daily_mcp
    tag = await call("daily_upsert_tag", name="Review", color_hex="#127488", opacity=0.45)
    today = await call(
        "daily_create_task", title="Review agenda", due_at="2020-01-07T14:00:00+00:00", tag_ids=[tag["id"]],
    )
    overdue = await call("daily_create_task", title="Prepare notes", due_at="2020-01-06T14:00:00+00:00")
    skipped = await call("daily_create_task", title="Skip meeting", due_at="2020-01-07T15:00:00+00:00")
    skipped = await call("daily_update_task", task_id=skipped["id"], status="abandoned")
    assert skipped["status"] == "abandoned"
    assert skipped["completed_at"] is None
    recurring = Task(
        user_id=user_id,
        title="Review recurring checklist",
        due_at=datetime(2020, 1, 6, 15, tzinfo=UTC),
        rrule_json={"freq": "DAILY", "count": 3},
    )
    async with factory.begin() as session:
        session.add(recurring)

    abandoned = await call("daily_abandon_task", task_id=str(recurring.id))
    assert abandoned["completed_at"] is None
    async with factory() as session:
        task_ids = set(await session.scalars(select(Task.id).where(Task.user_id == user_id)))
    assert {str(task_id) for task_id in task_ids} == {today["id"], overdue["id"], skipped["id"], str(recurring.id)}

    assert {item["id"] for item in (await call("daily_list_tasks"))["tasks"]} == {today["id"], overdue["id"]}
    assert [item["id"] for item in (await call("daily_list_tasks", status="todo", query="review"))["tasks"]] == [today["id"]]
    assert [item["id"] for item in (await call("daily_list_tasks", status="abandoned", query="review"))["tasks"]] == [str(recurring.id)]
    assert {item["id"] for item in (await call("daily_list_tasks", include_completed=True, query="review"))["tasks"]} == {
        today["id"], str(recurring.id),
    }
    assert [item["id"] for item in (await call("daily_list_tasks", query="review"))["tasks"]] == [today["id"]]

    current = await call("daily_get_today", day="2020-01-07")
    assert current["date"] == "2020-01-07"
    assert [item["id"] for item in current["tasks"]] == [today["id"]]
    assert current["overdue_count"] == 1
    assert {item["id"] for item in (await call("daily_get_overdue"))["tasks"]} == {today["id"], overdue["id"]}

    week = await call("daily_get_week_view", week_start="2020-01-06")
    assert week["week_start"] == "2020-01-06"
    assert [day["date"] for day in week["days"]] == [f"2020-01-{day:02}" for day in range(6, 13)]
    assert [item["id"] for item in week["tasks"]] == [overdue["id"], today["id"]]
    assert week["tasks"][1]["tags"] == [{
        "id": tag["id"], "name": "Review", "color_hex": "#127488", "opacity": 0.45,
    }]

    await call("daily_complete_task", task_id=str(recurring.id))
    async with factory() as session:
        successor = await session.scalar(select(Task).where(
            Task.user_id == user_id, Task.id != recurring.id, Task.title == recurring.title,
        ))
    assert successor is not None
    assert successor.status == "todo"
    assert successor.due_at.date().isoformat() == "2020-01-07"


@pytest.mark.asyncio
async def test_daily_task_views_include_schedule_fields(daily_mcp):
    call, _, _ = daily_mcp
    project = await call("daily_create_project", name="Planning")
    tag = await call("daily_upsert_tag", name="Review", color_hex="#127488", opacity=0.45)
    task = await call(
        "daily_create_task", title="Review plan", content="Confirm dates", project_id=project["id"],
        priority=2, start_at="2020-01-07T12:00:00+00:00", end_at="2020-01-07T13:00:00+00:00",
        due_at="2020-01-07T14:00:00+00:00", is_all_day=True, timezone="Asia/Shanghai",
        rrule_json={"freq": "WEEKLY"}, tag_ids=[tag["id"]],
    )
    fields = (
        "id", "project_id", "title", "content", "priority", "status", "start_at", "end_at", "due_at",
        "is_all_day", "timezone", "rrule_json", "tag_ids_json",
    )
    expected = {field: task[field] for field in fields}

    today = await call("daily_get_today", day="2020-01-07", timezone="UTC")
    assert set(today) == {"date", "tasks", "overdue_count"}
    [today_task] = today["tasks"]
    assert {field: today_task[field] for field in fields} == expected
    assert today_task["completed_at"] is None

    week = await call("daily_get_week_view", week_start="2020-01-06", timezone="UTC")
    assert set(week) == {"week_start", "days", "tasks"}
    [week_task] = week["tasks"]
    assert {field: week_task[field] for field in fields} == expected
    assert week_task["tags"] == [{key: tag[key] for key in ("id", "name", "color_hex", "opacity")}]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("timezone", "start_at", "due_at", "end_at"),
    [
        ("Asia/Shanghai", "2020-01-07T07:30:00+08:00", "2020-01-07T08:30:00+08:00", "2020-01-07T09:30:00+08:00"),
        ("UTC", "2020-01-06T23:30:00+00:00", "2020-01-07T00:30:00+00:00", "2020-01-07T01:30:00+00:00"),
    ],
    ids=["shanghai", "utc"],
)
async def test_daily_task_read_tools_localize_timestamps(daily_mcp, timezone, start_at, due_at, end_at):
    call, _, _ = daily_mcp
    stored = {
        "start_at": "2020-01-06T23:30:00+00:00",
        "due_at": "2020-01-07T00:30:00+00:00",
        "end_at": "2020-01-07T01:30:00+00:00",
    }
    task = await call("daily_create_task", title="Review overnight queue", **stored)
    today = await call("daily_get_today", day="2020-01-07", timezone=timezone)
    week = await call("daily_get_week_view", week_start="2020-01-06", timezone=timezone)
    listed = (await call("daily_list_tasks", timezone=timezone))["tasks"]
    overdue = (await call("daily_get_overdue", timezone=timezone))["tasks"]

    for items in (today["tasks"], week["tasks"], listed):
        [item] = items
        assert item["id"] == task["id"]
        assert (item["start_at"], item["due_at"], item["end_at"]) == (start_at, due_at, end_at)
    assert [(item["id"], item["due_at"]) for item in overdue] == [(task["id"], due_at)]

    fetched = await call("daily_get_task", task_id=task["id"])
    assert {field: fetched[field] for field in stored} == stored


@pytest.mark.asyncio
async def test_daily_project_and_tag_tools(daily_mcp):
    call, _, _ = daily_mcp
    parent = await call("daily_create_project", name="Work", is_folder=True)
    project = await call("daily_create_project", name="Finance", parent_id=parent["id"])
    assert project["parent_id"] == parent["id"]
    updated = await call("daily_update_project", project_id=project["id"], name="Budget", color_hex="#125698")
    assert updated["version"] == project["version"] + 1
    assert updated["color_hex"] == "#125698"
    projects = {item["id"]: item for item in (await call("daily_list_projects"))["projects"]}
    assert projects[parent["id"]]["is_folder"] is True
    assert projects[project["id"]]["name"] == "Budget"
    assert await call("daily_delete_project", project_id=project["id"]) is True
    assert [item["id"] for item in (await call("daily_list_projects"))["projects"]] == [parent["id"]]

    original = await call("daily_upsert_tag", name="Priority", color_hex="#123456", opacity=0.5)
    updated = await call("daily_upsert_tag", tag_id=original["id"], name="Important", color_hex="#654321", opacity=0.6)
    assert updated["id"] == original["id"]
    assert updated["version"] == original["version"] + 1
    tags = (await call("daily_list_tags"))["tags"]
    assert [(tag["name"], tag["color_hex"], tag["opacity"]) for tag in tags] == [("Important", "#654321", 0.6)]
    assert await call("daily_delete_tag", tag_id=original["id"]) is True
    assert (await call("daily_list_tags"))["tags"] == []


@pytest.mark.asyncio
async def test_daily_preference_tools(daily_mcp):
    call, _, _ = daily_mcp
    assert await call("daily_get_view_preferences") == {}
    preferences = {"weekStart": 1, "groupBy": "project"}
    assert await call("daily_update_view_preferences", preferences=preferences) == preferences
    merged = {**preferences, "groupBy": "priority"}
    assert await call("daily_update_view_preferences", preferences={"groupBy": "priority"}) == merged
    assert await call("daily_get_view_preferences") == merged


@pytest.mark.asyncio
async def test_daily_focus_tools(daily_mcp):
    call, _, _ = daily_mcp
    focus = await call("daily_start_focus", mode="pomodoro", planned_minutes=20)
    assert focus["status"] == "running"
    assert focus["mode"] == "pomodoro"
    assert focus["planned_minutes"] == 20
    stopped = await call("daily_stop_focus", focus_id=focus["id"], actual_seconds=60, note="Read sources")
    assert stopped["status"] == "completed"
    assert stopped["actual_seconds"] == 60
    assert stopped["note"] == "Read sources"
    assert stopped["version"] == focus["version"] + 1
    assert stopped["ended_at"] is not None

    logged = await call(
        "daily_log_focus", started_at="2020-01-07T14:00:00+00:00",
        ended_at="2020-01-07T14:02:00+00:00", actual_seconds=120, note="Summarized sources",
    )
    assert logged["status"] == "completed"
    assert logged["actual_seconds"] == 120
    assert logged["note"] == "Summarized sources"
    stats = await call("daily_get_focus_stats")
    assert stats["total_seconds"] == 180
    assert {session["id"] for session in stats["sessions"]} == {focus["id"], logged["id"]}
    history = await call("daily_get_focus_stats", start_date="2020-01-07", end_date="2020-01-07")
    assert history["total_seconds"] == 120
    assert [session["id"] for session in history["sessions"]] == [logged["id"]]


@pytest.mark.asyncio
@pytest.mark.parametrize("daily_mcp", [["read"]], indirect=True, ids=["read-only"])
async def test_daily_analyze_schedule_uses_local_days_and_counts_active_tasks(daily_mcp):
    call, factory, user_id = daily_mcp
    project_id = uuid4()
    before = datetime(2020, 1, 6, 15, 59, 59, tzinfo=UTC)
    first_day = datetime(2020, 1, 6, 16, tzinfo=UTC)
    second_day = datetime(2020, 1, 7, 16, 30, tzinfo=UTC)
    after = datetime(2020, 1, 8, 16, tzinfo=UTC)
    async with factory.begin() as session:
        session.add(Project(id=project_id, user_id=user_id, name="Release"))
        await session.flush()
        session.add_all([
            Task(user_id=user_id, title="At first midnight", project_id=project_id, priority=1, due_at=first_day),
            Task(user_id=user_id, title="With two anchors", status="completed", start_at=first_day, due_at=second_day),
            Task(user_id=user_id, title="Start only", status="abandoned", priority=2, start_at=second_day),
            Task(user_id=user_id, title="Before range", priority=3, due_at=before),
            Task(user_id=user_id, title="After range", status="completed", priority=3, due_at=after),
            Task(user_id=user_id, title="Unscheduled"),
            Task(user_id=user_id, title="Deleted", due_at=first_day, deleted_at=second_day),
            FocusSession(user_id=user_id, mode="stopwatch", status="completed", started_at=first_day, actual_seconds=60),
            FocusSession(user_id=user_id, mode="stopwatch", status="completed", started_at=before, actual_seconds=120),
        ])

    result = await call("daily_analyze_schedule", start_date="2020-01-07", end_date="2020-01-08", timezone="Asia/Shanghai")

    assert result == {
        "total": 6,
        "by_status": {"todo": 3, "completed": 2, "abandoned": 1},
        "by_priority": {"0": 2, "1": 1, "2": 1, "3": 2},
        "by_project": {"inbox": 5, str(project_id): 1},
        "scheduled": 3,
        "unscheduled": 1,
        "per_day": [{"date": "2020-01-07", "due": 1}, {"date": "2020-01-08", "due": 1}],
        "overdue_count": 1,
        "focus_seconds": 60,
        "conflicts": [],
        "free_windows": [
            {"date": day, "windows": [
                {"start": f"{day}T08:00:00+08:00", "end": f"{day}T22:00:00+08:00", "minutes": 840},
            ]}
            for day in ("2020-01-07", "2020-01-08")
        ],
        "planned_seconds": {"total": 0, "by_project": {}, "by_tag": {}},
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("daily_mcp", [["read"]], indirect=True, ids=["read-only"])
async def test_daily_analyze_schedule_empty_and_invalid_ranges(daily_mcp):
    call, _, _ = daily_mcp
    empty = await call("daily_analyze_schedule", timezone="Asia/Shanghai")
    assert len(empty["per_day"]) == 7
    assert empty == {
        "total": 0,
        "by_status": {"todo": 0, "completed": 0, "abandoned": 0},
        "by_priority": {"0": 0, "1": 0, "2": 0, "3": 0},
        "by_project": {},
        "scheduled": 0,
        "unscheduled": 0,
        "per_day": [{"date": day["date"], "due": 0} for day in empty["per_day"]],
        "overdue_count": 0,
        "focus_seconds": 0,
        "conflicts": [],
        "free_windows": [
            {
                "date": day["date"],
                "windows": [{
                    "start": f"{day['date']}T08:00:00+08:00", "end": f"{day['date']}T22:00:00+08:00", "minutes": 840,
                }],
            }
            for day in empty["per_day"]
        ],
        "planned_seconds": {"total": 0, "by_project": {}, "by_tag": {}},
    }
    await call(
        "daily_analyze_schedule", start_date="2020-01-08", end_date="2020-01-07",
        expect_error="start_date must be on or before end_date",
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("daily_mcp", [["read"]], indirect=True, ids=["read-only"])
@pytest.mark.parametrize(
    ("intervals", "has_conflict"),
    [
        pytest.param([("10:00", "11:00"), ("10:30", "11:30")], True, id="overlap"),
        pytest.param([("10:00", "10:30"), ("11:00", "11:30"), ("10:30", "11:00")], False, id="touching"),
    ],
)
async def test_daily_analyze_schedule_conflicts(daily_mcp, intervals, has_conflict):
    call, factory, user_id = daily_mcp
    day = "2020-01-07"
    tasks = [
        Task(
            user_id=user_id, title=f"Task {index}",
            start_at=datetime.fromisoformat(f"{day}T{start}:00+08:00").astimezone(UTC),
            end_at=datetime.fromisoformat(f"{day}T{end}:00+08:00").astimezone(UTC),
        )
        for index, (start, end) in enumerate(intervals, start=1)
    ]
    async with factory.begin() as session:
        session.add_all(tasks)

    result = await call("daily_analyze_schedule", start_date=day, end_date=day, timezone="Asia/Shanghai")

    if has_conflict:
        first, second = sorted(tasks, key=lambda task: task.id)
        assert result["conflicts"] == [{
            "tasks": [str(first.id), str(second.id)],
            "titles": [first.title, second.title],
            "overlap_seconds": 1800,
            "overlap_start": f"{day}T10:30:00+08:00",
            "overlap_end": f"{day}T11:00:00+08:00",
        }]
    else:
        assert result["conflicts"] == []
        assert result["free_windows"] == [{"date": day, "windows": [
            {"start": f"{day}T08:00:00+08:00", "end": f"{day}T10:00:00+08:00", "minutes": 120},
            {"start": f"{day}T11:30:00+08:00", "end": f"{day}T22:00:00+08:00", "minutes": 630},
        ]}]


@pytest.mark.asyncio
@pytest.mark.parametrize("daily_mcp", [["read"]], indirect=True, ids=["read-only"])
async def test_daily_analyze_schedule_free_windows_ignore_ineligible_tasks(daily_mcp):
    call, factory, user_id = daily_mcp
    day = "2020-01-07"
    core_start = datetime(2020, 1, 7, 8, tzinfo=UTC)
    core_end = datetime(2020, 1, 7, 22, tzinfo=UTC)
    async with factory.begin() as session:
        session.add_all([
            Task(
                user_id=user_id, title="Busy", status="completed",
                start_at=datetime(2020, 1, 7, 10, tzinfo=UTC), end_at=datetime(2020, 1, 7, 11, tzinfo=UTC),
            ),
            Task(user_id=user_id, title="All-day", start_at=core_start, end_at=core_end, is_all_day=True),
            Task(user_id=user_id, title="Abandoned", start_at=core_start, end_at=core_end, status="abandoned"),
            Task(user_id=user_id, title="Deleted", start_at=core_start, end_at=core_end, deleted_at=core_end),
            Task(user_id=user_id, title="Zero length", start_at=core_start, end_at=core_start),
            Task(user_id=user_id, title="Reversed", start_at=core_end, end_at=core_start),
        ])
    schedule_rows = select(Task.id, Task.status, Task.start_at, Task.end_at, Task.version, Task.updated_at).order_by(Task.id)
    async with factory() as session:
        before = (await session.execute(schedule_rows)).all()

    result = await call("daily_analyze_schedule", start_date=day, end_date=day, timezone="UTC")

    assert result["conflicts"] == []
    assert result["free_windows"] == [{"date": day, "windows": [
        {"start": f"{day}T08:00:00+00:00", "end": f"{day}T10:00:00+00:00", "minutes": 120},
        {"start": f"{day}T11:00:00+00:00", "end": f"{day}T22:00:00+00:00", "minutes": 660},
    ]}]
    assert result["planned_seconds"] == {"total": 3600, "by_project": {"inbox": 3600}, "by_tag": {}}
    async with factory() as session:
        assert (await session.execute(schedule_rows)).all() == before
        assert (await session.scalars(select(SyncChangelog))).all() == []


@pytest.mark.asyncio
@pytest.mark.parametrize("daily_mcp", [["read"]], indirect=True, ids=["read-only"])
async def test_daily_analyze_schedule_clips_cross_day_busy_intervals(daily_mcp):
    call, factory, user_id = daily_mcp
    async with factory.begin() as session:
        session.add_all([
            Task(
                user_id=user_id, title="Crosses midnight and daylight saving time",
                start_at=datetime(2020, 3, 8, 1, tzinfo=UTC), end_at=datetime(2020, 3, 8, 14, tzinfo=UTC),
            ),
            Task(
                user_id=user_id, title="Covers a whole core day",
                start_at=datetime(2020, 3, 9, 11, tzinfo=UTC), end_at=datetime(2020, 3, 10, 3, tzinfo=UTC),
            ),
        ])

    result = await call(
        "daily_analyze_schedule", start_date="2020-03-07", end_date="2020-03-09", timezone="America/New_York",
    )

    assert result["free_windows"] == [
        {"date": "2020-03-07", "windows": [
            {"start": "2020-03-07T08:00:00-05:00", "end": "2020-03-07T20:00:00-05:00", "minutes": 720},
        ]},
        {"date": "2020-03-08", "windows": [
            {"start": "2020-03-08T10:00:00-04:00", "end": "2020-03-08T22:00:00-04:00", "minutes": 720},
        ]},
        {"date": "2020-03-09", "windows": []},
    ]
    assert result["planned_seconds"] == {"total": 29 * 3600, "by_project": {"inbox": 29 * 3600}, "by_tag": {}}


@pytest.mark.asyncio
@pytest.mark.parametrize("daily_mcp", [["read"]], indirect=True, ids=["read-only"])
async def test_daily_analyze_schedule_attributes_planned_seconds_to_projects_and_tags(daily_mcp):
    call, factory, user_id = daily_mcp
    first_day = "2020-01-07"
    other_user_id = uuid4()
    project_id = uuid4()
    shared_tag = Tag(id=uuid4(), user_id=user_id, name="Shared")
    single_tag = Tag(id=uuid4(), user_id=user_id, name="One task")
    deleted_tag = Tag(
        id=uuid4(), user_id=user_id, name="Deleted", deleted_at=datetime(2020, 1, 7, tzinfo=UTC),
    )
    foreign_tag = Tag(id=uuid4(), user_id=other_user_id, name="Private")
    async with factory.begin() as session:
        session.add(User(id=other_user_id, phone_e164="+15555550125"))
        await session.flush()
        session.add_all([
            Project(id=project_id, user_id=user_id, name="Release"), shared_tag, single_tag, deleted_tag, foreign_tag,
        ])
        await session.flush()
        session.add_all([
            Task(
                user_id=user_id, title="Untagged", project_id=project_id,
                start_at=datetime(2020, 1, 7, 8, tzinfo=UTC), end_at=datetime(2020, 1, 7, 9, tzinfo=UTC),
            ),
            Task(
                user_id=user_id, title="Project work", project_id=project_id,
                start_at=datetime(2020, 1, 7, 10, tzinfo=UTC), end_at=datetime(2020, 1, 7, 12, tzinfo=UTC),
                tag_ids_json=[str(shared_tag.id), str(deleted_tag.id)],
            ),
            Task(
                user_id=user_id, title="Inbox work on another day",
                start_at=datetime(2020, 1, 8, 10, tzinfo=UTC), end_at=datetime(2020, 1, 8, 11, 30, tzinfo=UTC),
                tag_ids_json=[str(shared_tag.id), str(single_tag.id), str(foreign_tag.id)],
            ),
            Task(
                user_id=other_user_id, title="Another user's task",
                start_at=datetime(2020, 1, 7, 8, tzinfo=UTC), end_at=datetime(2020, 1, 7, 22, tzinfo=UTC),
                tag_ids_json=[str(foreign_tag.id)],
            ),
        ])

    result = await call("daily_analyze_schedule", start_date=first_day, end_date=first_day, timezone="UTC")

    assert result["by_project"] == {str(project_id): 2, "inbox": 1}
    assert result["planned_seconds"] == {
        "total": 16200,
        "by_project": {str(project_id): 10800, "inbox": 5400},
        "by_tag": {
            str(shared_tag.id): {"name": "Shared", "seconds": 12600, "share": 0.7778},
            str(single_tag.id): {"name": "One task", "seconds": 5400, "share": 0.3333},
            str(deleted_tag.id): {"name": None, "seconds": 7200, "share": 0.4444},
            str(foreign_tag.id): {"name": None, "seconds": 5400, "share": 0.3333},
        },
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("daily_mcp", [["read"]], indirect=True, ids=["read-only"])
async def test_daily_get_execution_summary_localizes_and_orders_completed_tasks(daily_mcp):
    call, factory, user_id = daily_mcp
    before = datetime(2020, 1, 6, 15, 59, 59, tzinfo=UTC)
    first_day = datetime(2020, 1, 6, 16, tzinfo=UTC)
    second_day = datetime(2020, 1, 7, 16, 30, tzinfo=UTC)
    after = datetime(2020, 1, 8, 16, tzinfo=UTC)
    earlier = Task(user_id=user_id, title="Earlier", status="completed", completed_at=first_day)
    newer = Task(user_id=user_id, title="Newer", status="completed", completed_at=second_day, due_at=first_day)
    async with factory.begin() as session:
        session.add_all([
            earlier, newer,
            Task(user_id=user_id, title="Completed before range", status="completed", completed_at=before),
            Task(user_id=user_id, title="Completed after range", status="completed", completed_at=after),
            Task(user_id=user_id, title="Abandoned in range", status="abandoned", updated_at=second_day),
            Task(user_id=user_id, title="Abandoned out of range", status="abandoned", updated_at=before),
            Task(user_id=user_id, title="Overdue todo", due_at=before),
            Task(user_id=user_id, title="Unscheduled todo"),
            Task(user_id=user_id, title="Future todo", due_at=datetime(2099, 1, 1, tzinfo=UTC)),
            Task(user_id=user_id, title="Deleted todo", due_at=before, deleted_at=second_day),
            Task(user_id=user_id, title="Deleted abandoned task", status="abandoned", updated_at=second_day,
                 deleted_at=second_day),
            FocusSession(user_id=user_id, mode="stopwatch", status="completed", started_at=first_day, actual_seconds=120),
            FocusSession(user_id=user_id, mode="stopwatch", status="completed", started_at=after, actual_seconds=60),
            FocusSession(user_id=user_id, mode="stopwatch", status="running", started_at=second_day, actual_seconds=20),
            FocusSession(
                user_id=user_id, mode="stopwatch", status="completed", started_at=second_day, actual_seconds=30,
                deleted_at=after,
            ),
        ])

    result = await call(
        "daily_get_execution_summary", start_date="2020-01-07", end_date="2020-01-08", timezone="Asia/Shanghai",
    )

    assert result == {
        "completed_count": 2,
        "abandoned_count": 1,
        "open_todo_count": 3,
        "completion_rate": 0.3333,
        "focus": {"sessions": 1, "total_seconds": 120},
        "completed_tasks": [
            {
                "id": str(newer.id), "title": "Newer", "project_id": None,
                "completed_at": "2020-01-08T00:30:00+08:00", "due_at": "2020-01-07T00:00:00+08:00",
            },
            {
                "id": str(earlier.id), "title": "Earlier", "project_id": None,
                "completed_at": "2020-01-07T00:00:00+08:00", "due_at": None,
            },
        ],
        "overdue_count": 1,
    }
    assert (await call("daily_get_task", task_id=str(newer.id)))["completed_at"] == "2020-01-07T16:30:00+00:00"


@pytest.mark.asyncio
async def test_daily_get_execution_summary_empty_and_invalid_ranges(daily_mcp):
    call, _, _ = daily_mcp
    assert await call("daily_get_execution_summary", timezone="Asia/Shanghai") == {
        "completed_count": 0,
        "abandoned_count": 0,
        "open_todo_count": 0,
        "completion_rate": None,
        "focus": {"sessions": 0, "total_seconds": 0},
        "completed_tasks": [],
        "overdue_count": 0,
    }
    await call(
        "daily_get_execution_summary", start_date="2020-01-08", end_date="2020-01-07",
        expect_error="start_date must be on or before end_date",
    )


@pytest.mark.asyncio
async def test_daily_habit_tools(daily_mcp):
    call, _, _ = daily_mcp
    habit = await call(
        "daily_create_habit", name="Read", frequency={"type": "daily"}, target_count=2, reminder_time="08:30",
    )
    assert habit["frequency_json"] == {"type": "daily"}
    assert habit["target_count"] == 2
    habits = (await call("daily_list_habits"))["habits"]
    assert [(item["id"], item["reminder_time"]) for item in habits] == [(habit["id"], "08:30:00")]

    first = await call("daily_checkin_habit", habit_id=habit["id"], checkin_date="2020-01-07", timezone="Europe/Paris")
    updated = await call(
        "daily_checkin_habit", habit_id=habit["id"], checkin_date="2020-01-07", timezone="Europe/Paris",
        count=2, note="Two chapters",
    )
    assert updated["id"] == first["id"]
    assert updated["timezone"] == "Europe/Paris"
    assert updated["version"] == first["version"] + 1
    await call("daily_checkin_habit", habit_id=habit["id"], checkin_date="2020-01-08", count=1)
    stats = await call("daily_get_habit_stats", habit_id=habit["id"])
    assert stats["days_checked_in"] == 2
    assert stats["total_count"] == 3
    history = await call("daily_get_habit_stats", habit_id=habit["id"], start_date="2020-01-07", end_date="2020-01-07")
    assert history["days_checked_in"] == 1
    assert history["total_count"] == 2
    assert [entry["note"] for entry in history["checkins"]] == ["Two chapters"]


@pytest.mark.asyncio
async def test_daily_delete_habit(daily_mcp, sync_broadcast):
    call, factory, user_id = daily_mcp
    habit = await call("daily_create_habit", name="Read")
    habit_id = habit["id"]
    kept = await call("daily_create_habit", name="Walk")
    checkins = [
        await call("daily_checkin_habit", habit_id=habit_id, checkin_date=day)
        for day in ("2020-01-07", "2020-01-08")
    ]
    assert {item["id"] for item in (await call("daily_list_habits"))["habits"]} == {habit_id, kept["id"]}
    assert (await call("daily_get_habit_stats", habit_id=habit_id))["days_checked_in"] == 2

    sync_broadcast.reset_mock()
    assert await call("daily_delete_habit", habit_id=habit_id) == {"deleted": True, "habit_id": habit_id}
    assert (await call("daily_list_habits"))["habits"] == [kept]
    assert await call("daily_get_habit_stats", habit_id=habit_id) == {"error": "habit_not_found"}
    async with factory() as session:
        assert (await session.get(Habit, UUID(habit_id))).deleted_at is not None
        for checkin in checkins:
            assert (await session.get(HabitCheckin, UUID(checkin["id"]))).deleted_at is not None
    await assert_delete_sync(factory, user_id, sync_broadcast, {
        ("habit", habit_id): habit["version"] + 1,
        **{("habit_checkin", checkin["id"]): checkin["version"] + 1 for checkin in checkins},
    })


@pytest.mark.asyncio
@pytest.mark.parametrize("by_id", [True, False], ids=["by-id", "by-date"])
async def test_daily_delete_habit_checkin(daily_mcp, sync_broadcast, by_id):
    call, factory, user_id = daily_mcp
    habit = await call("daily_create_habit", name="Read")
    habit_id = habit["id"]
    day = "2020-01-07"
    checkin = await call("daily_checkin_habit", habit_id=habit_id, checkin_date=day, count=2)
    checkin_id = checkin["id"]
    kept = await call("daily_checkin_habit", habit_id=habit_id, checkin_date="2020-01-08")
    assert (await call("daily_get_habit_stats", habit_id=habit_id))["total_count"] == 3

    sync_broadcast.reset_mock()
    selector = {"checkin_id": checkin_id} if by_id else {"habit_id": habit_id, "checkin_date": day}
    assert await call("daily_delete_habit_checkin", **selector) == {"deleted": True, "checkin_id": checkin_id}
    assert await call("daily_get_habit_stats", habit_id=habit_id) == {
        "total_count": 1, "days_checked_in": 1, "checkins": [kept],
    }
    async with factory() as session:
        assert (await session.get(HabitCheckin, UUID(checkin_id))).deleted_at is not None
    await assert_delete_sync(factory, user_id, sync_broadcast, {
        ("habit_checkin", checkin_id): checkin["version"] + 1,
    })

    restored = await call("daily_checkin_habit", habit_id=habit_id, checkin_date=day, count=2)
    assert restored["id"] == checkin_id
    assert restored["version"] == checkin["version"] + 2
    assert (await call("daily_get_habit_stats", habit_id=habit_id))["total_count"] == 3


@pytest.mark.asyncio
async def test_daily_delete_focus_session(daily_mcp, sync_broadcast):
    call, factory, user_id = daily_mcp
    focus = await call("daily_log_focus", actual_seconds=120)
    session_id = focus["id"]
    kept = await call("daily_log_focus", actual_seconds=60)
    assert (await call("daily_get_focus_stats"))["total_seconds"] == 180

    sync_broadcast.reset_mock()
    assert await call("daily_delete_focus_session", session_id=session_id) == {
        "deleted": True, "session_id": session_id,
    }
    assert await call("daily_get_focus_stats") == {"total_seconds": 60, "sessions": [kept]}
    async with factory() as session:
        assert (await session.get(FocusSession, UUID(session_id))).deleted_at is not None
    await assert_delete_sync(factory, user_id, sync_broadcast, {
        ("focus_session", session_id): focus["version"] + 1,
    })


@pytest.mark.asyncio
@pytest.mark.parametrize("daily_mcp", [["read"]], indirect=True, ids=["read-only"])
async def test_daily_delete_tools_reject_read_only_token(daily_mcp):
    call, _, _ = daily_mcp
    entity_id = str(uuid4())
    await call("daily_delete_habit", habit_id=entity_id, expect_error="requires the 'write' scope")
    await call("daily_delete_habit_checkin", checkin_id=entity_id, expect_error="requires the 'write' scope")
    await call("daily_delete_focus_session", session_id=entity_id, expect_error="requires the 'write' scope")
