"""Optional, request-local filters applied within the caller's MCP permissions."""

from contextvars import ContextVar
from urllib.parse import parse_qs


DAILY_MODULES = {
    "tasks": {
        "daily_list_tasks", "daily_get_task", "daily_create_task", "daily_update_task",
        "daily_batch_create_tasks", "daily_batch_update_tasks", "daily_complete_task",
        "daily_abandon_task", "daily_reopen_task", "daily_delete_task",
        "daily_create_subtask", "daily_update_subtask", "daily_delete_subtask", "daily_toggle_subtask",
        "daily_add_comment", "daily_list_comments",
    },
    "calendar": {"daily_get_week_view", "daily_analyze_schedule"},
    "focus": {
        "daily_start_focus", "daily_stop_focus", "daily_log_focus", "daily_get_focus_stats",
        "daily_delete_focus_session",
    },
    "habits": {
        "daily_list_habits", "daily_create_habit", "daily_update_habit", "daily_delete_habit",
        "daily_checkin_habit", "daily_get_habit_stats", "daily_delete_habit_checkin",
    },
    "projects": {
        "daily_list_projects", "daily_create_project", "daily_update_project", "daily_delete_project",
        "daily_list_tags", "daily_upsert_tag", "daily_delete_tag",
    },
    "views": {
        "daily_get_today", "daily_get_overdue", "daily_get_execution_summary",
        "daily_get_view_preferences", "daily_update_view_preferences",
    },
}
_DAILY_BY_NAME = {name: module for module, names in DAILY_MODULES.items() for name in names}
current_modules: ContextVar[frozenset[str]] = ContextVar("mcp_modules", default=frozenset())


def parse_modules(query_string: bytes) -> frozenset[str]:
    query = parse_qs(query_string.decode("latin-1"))
    return frozenset(
        part.strip().lower()
        for key in ("modules", "toolsets")
        for value in query.get(key, ())
        for part in value.split(",") if part.strip()
    )


def tool_module(name: str) -> str | None:
    return _DAILY_BY_NAME.get(name)


def module_enabled(name: str) -> bool:
    modules = current_modules.get()
    return not modules or tool_module(name) in modules
