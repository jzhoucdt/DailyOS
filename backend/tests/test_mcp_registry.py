import json
from uuid import uuid4

import pytest
from jsonschema import Draft202012Validator
from mcp.server.fastmcp.exceptions import ToolError

from app.core.config import Settings
from app.mcp_server.auth import McpPrincipal
from app.mcp_server.modules import DAILY_MODULES, tool_module
from app.mcp_server.server import create_mcp_server
from app.mcp_server.tools.daily import BatchCreateItem, BatchUpdateItem, current_principal
from test_mcp import database


ID = str(uuid4())
DAY = "2026-09-15"
TOOLS = [
    ("daily_list_tasks", "read", {
        "tag_ids": [ID], "priority": 2, "due_from": "2026-09-15T00:00:00Z",
        "due_to": "2026-09-16T00:00:00Z", "timezone": "UTC", "offset": 1,
    }),
    ("daily_get_task", "read", {"task_id": ID}),
    ("daily_create_task", "write", {
        "title": "Test", "is_all_day": True, "rrule_json": {"freq": "DAILY"}, "timezone": "UTC",
    }),
    ("daily_update_task", "write", {
        "task_id": ID, "status": "abandoned", "is_all_day": False, "rrule_json": {"freq": "WEEKLY"},
        "timezone": "UTC",
    }),
    ("daily_batch_create_tasks", "write", {
        "items": [{"title": "Test", "subtasks": ["Step"], "priority": 2, "tag_ids": [ID]}],
        "idempotency_key": "fixture-batch-create",
    }),
    ("daily_batch_update_tasks", "write", {
        "items": [{"task_id": ID, "status": "completed", "reminder_offsets": [15]}],
        "idempotency_key": "fixture-batch-update",
    }),
    ("daily_complete_task", "write", {"task_id": ID}),
    ("daily_abandon_task", "write", {"task_id": ID}),
    ("daily_reopen_task", "write", {"task_id": ID}),
    ("daily_delete_task", "write", {"task_id": ID}),
    ("daily_create_subtask", "write", {"task_id": ID, "title": "Step"}),
    ("daily_update_subtask", "write", {"subtask_id": ID, "is_completed": True}),
    ("daily_delete_subtask", "write", {"subtask_id": ID}),
    ("daily_toggle_subtask", "write", {"subtask_id": ID}),
    ("daily_add_comment", "write", {"task_id": ID, "content": "Test"}),
    ("daily_list_comments", "read", {"task_id": ID}),
    ("daily_get_today", "read", {"day": DAY, "timezone": "UTC"}),
    ("daily_get_week_view", "read", {"week_start": DAY, "timezone": "UTC"}),
    ("daily_get_overdue", "read", {"timezone": "UTC"}),
    ("daily_analyze_schedule", "read", {"start_date": DAY, "end_date": DAY, "timezone": "UTC"}),
    ("daily_get_execution_summary", "read", {"start_date": DAY, "end_date": DAY, "timezone": "UTC"}),
    ("daily_list_projects", "read", {}),
    ("daily_create_project", "write", {"name": "Test"}),
    ("daily_update_project", "write", {"project_id": ID}),
    ("daily_delete_project", "write", {"project_id": ID}),
    ("daily_list_tags", "read", {}),
    ("daily_upsert_tag", "write", {"name": "Test"}),
    ("daily_delete_tag", "write", {"tag_id": ID}),
    ("daily_get_view_preferences", "read", {}),
    ("daily_update_view_preferences", "write", {"preferences": {}}),
    ("daily_start_focus", "write", {}),
    ("daily_stop_focus", "write", {"focus_id": ID}),
    ("daily_log_focus", "write", {}),
    ("daily_get_focus_stats", "read", {}),
    ("daily_delete_focus_session", "write", {"session_id": ID}),
    ("daily_list_habits", "read", {}),
    ("daily_create_habit", "write", {"name": "Test"}),
    ("daily_update_habit", "write", {"habit_id": ID, "archived": True}),
    ("daily_checkin_habit", "write", {"habit_id": ID}),
    ("daily_get_habit_stats", "read", {"habit_id": ID}),
    ("daily_delete_habit", "write", {"habit_id": ID}),
    ("daily_delete_habit_checkin", "write", {"checkin_id": ID}),
]

DAILY_DEFAULTS = {
    "daily_list_tasks": {
        "tag_ids": None, "priority": None, "due_from": None, "due_to": None, "timezone": None,
        "offset": 0,
    },
    "daily_create_task": {"is_all_day": None, "rrule_json": None, "timezone": None},
    "daily_update_task": {"is_all_day": None, "rrule_json": None, "timezone": None},
    "daily_get_today": {"timezone": None},
    "daily_get_week_view": {"timezone": None},
    "daily_get_overdue": {"timezone": None},
    "daily_analyze_schedule": {
        "start_date": None, "end_date": None, "timezone": None, "active_hours_start": None, "active_hours_end": None,
    },
    "daily_get_focus_stats": {"start_date": None, "end_date": None, "timezone": None},
    "daily_checkin_habit": {"timezone": None},
    "daily_get_execution_summary": {"start_date": None, "end_date": None, "timezone": None},
}


def test_mcp_registry_schemas():
    server = create_mcp_server(None, Settings(_env_file=None, database_url="sqlite+aiosqlite:///:memory:", jwt_secret="test"))
    tools = server._tool_manager.list_tools()
    assert len(tools) == len(TOOLS) == 42
    assert {tool.name for tool in tools} == {name for name, _, _ in TOOLS}
    arguments_by_tool = {name: arguments for name, _, arguments in TOOLS}
    for tool in tools:
        assert tool.description.strip(), tool.name
        Draft202012Validator.check_schema(tool.parameters)
        validator = Draft202012Validator(tool.parameters, format_checker=Draft202012Validator.FORMAT_CHECKER)
        validator.validate(arguments_by_tool[tool.name])
        for key, default in DAILY_DEFAULTS.get(tool.name, {}).items():
            assert tool.parameters["properties"][key]["default"] == default, (tool.name, key)


def test_module_registry_covers_every_tool_once():
    assert set(DAILY_MODULES) == {"tasks", "calendar", "focus", "habits", "projects", "views"}
    names = [name for group in DAILY_MODULES.values() for name in group]
    assert len(names) == len(set(names)) == 42
    assert set(names) == {name for name, _, _ in TOOLS}
    for module, group in DAILY_MODULES.items():
        assert all(name.startswith("daily_") and tool_module(name) == module for name in group)


@pytest.mark.asyncio
@pytest.mark.parametrize("name,model", [
    ("daily_batch_create_tasks", BatchCreateItem), ("daily_batch_update_tasks", BatchUpdateItem),
])
async def test_daily_batch_tool_schema(name, model):
    server = create_mcp_server(None, Settings(_env_file=None, database_url="sqlite+aiosqlite:///:memory:", jwt_secret="test"))
    schema = next(tool.inputSchema for tool in await server.list_tools() if tool.name == name)
    assert "$ref" not in json.dumps(schema) and "$defs" not in json.dumps(schema)
    assert set(schema["required"]) == {"items", "idempotency_key"}
    items = schema["properties"]["items"]
    assert (items["minItems"], items["maxItems"]) == (1, 50)
    assert items["items"] == model.model_json_schema()
    assert items["items"]["properties"]["tag_ids"]["description"]
    key = schema["properties"]["idempotency_key"]
    assert (key["minLength"], key["maxLength"]) == (16, 160)
    assert key["pattern"] == r"^[A-Za-z0-9._:-]+$"


@pytest.mark.parametrize(("name", "item_schema"), [
    ("daily_create_task", None),
    ("daily_update_task", None),
    ("daily_batch_create_tasks", "BatchCreateItem"),
    ("daily_batch_update_tasks", "BatchUpdateItem"),
])
def test_daily_reminder_schema_describes_start_as_the_anchor(name, item_schema):
    server = create_mcp_server(None, Settings(_env_file=None, database_url="sqlite+aiosqlite:///:memory:", jwt_secret="test"))
    tool = server._tool_manager.get_tool(name)
    schema = tool.parameters["properties"]["items"]["items"] if item_schema else tool.parameters
    description = schema["properties"]["reminder_offsets"]["description"]
    assert "Minutes before start_at, or due_at if start_at is unset" in description
    assert "anchor date for all-day tasks" in description
    if item_schema is None:
        assert "minutes before `start_at`, or `due_at` when `start_at` is unset" in tool.description


@pytest.mark.parametrize(("name", "parameter", "parameter_text", "tool_text"), [
    ("daily_update_task", "status", "went unfinished during execution", "`daily_delete_task`"),
    ("daily_batch_update_tasks", "items", "`daily_delete_task`", "`abandoned` (wont_do)"),
    ("daily_complete_task", "task_id", "actually completed", "`daily_abandon_task`"),
    ("daily_abandon_task", "task_id", "Keeps the task for reviews", "`daily_delete_task`"),
    ("daily_reopen_task", "task_id", "return to `todo`", "missed attempt `abandoned`"),
    ("daily_delete_task", "task_id", "mistaken or duplicate entry", "`daily_abandon_task`"),
])
def test_daily_task_mutation_guidance(name, parameter, parameter_text, tool_text):
    server = create_mcp_server(None, Settings(_env_file=None, database_url="sqlite+aiosqlite:///:memory:", jwt_secret="test"))
    tool = server._tool_manager.get_tool(name)
    assert tool_text in tool.description
    assert parameter_text in tool.parameters["properties"][parameter]["description"]

    if name == "daily_batch_update_tasks":
        status = tool.parameters["properties"]["items"]["items"]["properties"]["status"]
        assert "`abandoned` (wont_do)" in status["description"]
        assert "`daily_delete_task`" in status["description"]


@pytest.mark.asyncio
@pytest.mark.parametrize(("name", "scope", "arguments"), TOOLS, ids=[name for name, _, _ in TOOLS])
async def test_mcp_tool_requires_expected_scope(name, scope, arguments):
    server = create_mcp_server(None, Settings(_env_file=None, database_url="sqlite+aiosqlite:///:memory:", jwt_secret="test"))
    opposite_scope = "write" if scope == "read" else "read"
    context = current_principal.set(McpPrincipal(uuid4(), uuid4(), frozenset({opposite_scope})))
    try:
        with pytest.raises(ToolError, match=f"requires the '{scope}' scope"):
            await server.call_tool(name, arguments)
    finally:
        current_principal.reset(context)


@pytest.mark.asyncio
async def test_admin_scope_can_read_and_write(database):
    factory, user_id = database
    server = create_mcp_server(factory, Settings(_env_file=None, database_url="sqlite+aiosqlite:///:memory:", jwt_secret="test"))
    context = current_principal.set(McpPrincipal(user_id, uuid4(), frozenset({"admin"})))
    try:
        await server.call_tool("daily_create_task", {"title": "Admin test"})
        assert await server.call_tool("daily_list_tasks", {})
    finally:
        current_principal.reset(context)
