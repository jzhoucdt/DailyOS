"""Command-line interface for the DailyOS MCP tools."""

import argparse
import getpass
import json
import math
import re
import sys
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from uuid import UUID

from . import __version__
from .client import DailyOSError, DailyOSToolError, MCPClient
from .config import (
    Config,
    ConfigError,
    config_path,
    load_focus,
    mask_token,
    resolve_settings,
    save_config,
    save_focus,
)
from .formatting import print_result
from .update import check_update, update_hint


STATUSES = ("todo", "completed", "abandoned")
TASK_ID_TOOLS = {
    "get": "daily_get_task",
    "done": "daily_complete_task",
    "reopen": "daily_reopen_task",
    "delete": "daily_delete_task",
}


def positive_int(value: str) -> int:
    number = int(value)
    if number < 1:
        raise argparse.ArgumentTypeError("must be a positive integer")
    return number


def positive_timeout(value: str) -> float:
    seconds = float(value)
    if not math.isfinite(seconds) or seconds <= 0:
        raise argparse.ArgumentTypeError("must be a finite number greater than zero")
    return seconds


def iso_date(value: str) -> str:
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError:
        raise argparse.ArgumentTypeError("use a date in YYYY-MM-DD format") from None


def build_parser() -> argparse.ArgumentParser:
    shared = argparse.ArgumentParser(add_help=False, argument_default=argparse.SUPPRESS)
    shared.add_argument("--url", help="DailyOS instance URL")
    shared.add_argument("--token", help="DailyOS personal access token")
    shared.add_argument("--json", action="store_true", help="Output UTF-8 JSON")
    shared.add_argument("--timeout", type=positive_timeout, metavar="SECONDS", help="HTTP timeout (default: 30)")
    shared.add_argument("--version", action="version", version=f"dailyos {__version__}")

    parser = argparse.ArgumentParser(
        prog="dailyos", description="Manage DailyOS through its MCP endpoint.",
        parents=[shared], allow_abbrev=False,
    )
    commands = parser.add_subparsers(dest="command", required=True)

    def add(group, name: str, help_text: str) -> argparse.ArgumentParser:
        return group.add_parser(name, help=help_text, description=help_text,
                                parents=[shared], allow_abbrev=False)

    login = add(commands, "login", "Save the instance URL and access token")
    login.add_argument("--no-verify", action="store_true", help="Save without connecting to the server")
    add(commands, "status", "Verify authentication and list server capabilities")
    add(commands, "check-update", "Check GitHub or Gitee for a newer CLI version")

    tasks = add(commands, "tasks", "List and manage tasks").add_subparsers(dest="action", required=True)
    listing = add(tasks, "list", "List tasks with optional filters")
    scope = listing.add_mutually_exclusive_group()
    scope.add_argument("--today", dest="scope", action="store_const", const="today", help="Due today in UTC")
    scope.add_argument("--week", dest="scope", action="store_const", const="week", help="Due this UTC week")
    scope.add_argument("--inbox", dest="scope", action="store_const", const="inbox", help="Tasks without a project")
    listing.add_argument("--project", metavar="ID_OR_NAME")
    listing.add_argument("--tag", action="append", metavar="ID_OR_NAME", help="Require this tag (repeatable)")
    listing.add_argument("--status", choices=STATUSES)
    listing.add_argument("--query")
    listing.add_argument("--limit", type=positive_int, metavar="N", help="Maximum tasks (default: 100, maximum: 500)")
    for name, help_text in (("get", "Get a task"), ("done", "Complete a task"), ("reopen", "Reopen a task")):
        add(tasks, name, help_text).add_argument("id", metavar="ID")
    delete = add(tasks, "delete", "Permanently remove a task entry for an advance plan change, a mistake, or a "
                                  "duplicate. Use 'tasks update ID --status abandoned' for unfinished work.")
    delete.add_argument("id", metavar="ID")
    create = add(tasks, "add", "Create a task")
    create.add_argument("title")
    update = add(tasks, "update", "Update a task")
    update.add_argument("id", metavar="ID")
    update.add_argument("--title")
    update.add_argument("--status", choices=STATUSES,
                        help="Use abandoned for work that went unfinished. It stays in reviews and completion-rate "
                             "statistics. Use 'tasks delete' for advance plan changes or mistaken or duplicate entries.")
    for command in (create, update):
        command.add_argument("--start", dest="start_at", metavar="ISO_TIMESTAMP")
        command.add_argument("--due", dest="due_at", metavar="ISO_TIMESTAMP")
        command.add_argument("--priority", type=int, choices=range(4))
        command.add_argument("--project", metavar="ID_OR_NAME")
        command.add_argument("--tags", action="append", metavar="ID_OR_NAME[,ID_OR_NAME...]", help="Tag IDs or names (repeatable)")
        command.add_argument("--notes", dest="content")
    create.add_argument("--all-day", dest="is_all_day", action="store_true", default=None)
    update.add_argument("--all-day", dest="is_all_day", action=argparse.BooleanOptionalAction)

    calendar = add(commands, "calendar", "Show open due tasks and calendar days in UTC")
    calendar.add_argument("--from", dest="start_at", metavar="DATE_OR_ISO")
    calendar.add_argument("--to", dest="end_at", metavar="DATE_OR_ISO")

    for name in ("projects", "tags"):
        group = add(commands, name, f"List and manage {name}").add_subparsers(dest="action", required=True)
        add(group, "list", f"List {name}")
        create = add(group, "add", "Create a project" if name == "projects" else "Create or update a tag by name")
        create.add_argument("name")
        create.add_argument("--color", dest="color_hex", metavar="HEX")

    habits = add(commands, "habits", "List habits and manage check-ins").add_subparsers(dest="action", required=True)
    add(habits, "list", "List habits")
    checkin = add(habits, "checkin", "Set a habit check-in for a date")
    checkin.add_argument("--value", dest="count", type=positive_int)
    checkin.add_argument("--note")
    for command in (checkin, add(habits, "uncheck", "Remove a habit check-in for a date")):
        command.add_argument("id", metavar="HABIT_ID")
        command.add_argument("--date", dest="checkin_date", type=iso_date, metavar="YYYY-MM-DD")

    focus = add(commands, "focus", "Track and review focus sessions").add_subparsers(dest="action", required=True)
    for name, help_text in (("list", "List completed focus sessions"), ("stats", "Summarize completed focus sessions")):
        command = add(focus, name, help_text)
        command.add_argument("--from", dest="start_date", type=iso_date, metavar="YYYY-MM-DD")
        command.add_argument("--to", dest="end_date", type=iso_date, metavar="YYYY-MM-DD")
    start = add(focus, "start", "Start a focus session")
    start.add_argument("--task-id")
    start.add_argument("--duration", dest="planned_minutes", type=positive_int, metavar="MINUTES")
    start.add_argument("--note")
    stop = add(focus, "stop", "Stop a focus session by ID or use the last session started by this CLI")
    stop.add_argument("id", nargs="?", metavar="ID")

    tool = add(commands, "tool", "List or call DailyOS MCP tools")
    target = tool.add_mutually_exclusive_group(required=True)
    target.add_argument("name", nargs="?", metavar="DAILY_TOOL_NAME")
    target.add_argument("--list", action="store_true", dest="list_tools", help="List tools with their schemas in JSON mode")
    arguments = tool.add_mutually_exclusive_group()
    arguments.add_argument("--args", metavar="JSON")
    arguments.add_argument("--args-file", type=Path, metavar="PATH")
    return parser


def arguments_from(args: argparse.Namespace, *keys: str) -> dict:
    return {key: value for key in keys if (value := getattr(args, key, None)) is not None}


def call(client: MCPClient, name: str, arguments: dict | None = None):
    result = client.call_tool(name, arguments or {})
    if isinstance(result, dict) and result.get("error"):
        details = json.dumps(result, ensure_ascii=False)
        raise DailyOSToolError(f"{name} failed: {details}")
    return result


def resolve_ids(client: MCPClient, values: list[str], *, collection: str) -> list[str]:
    tool, kind = {
        "projects": ("daily_list_projects", "project"),
        "tags": ("daily_list_tags", "tag"),
    }[collection]
    records = None
    resolved = []
    for value in values:
        try:
            resolved.append(str(UUID(value)))
            continue
        except ValueError:
            pass
        if records is None:
            records = call(client, tool)[collection]
        matches = [record for record in records if record["name"] == value]
        if not matches:
            matches = [record for record in records if record["name"].casefold() == value.casefold()]
        if not matches:
            raise DailyOSToolError(f"No {kind} named {value!r}.")
        if len(matches) > 1:
            raise DailyOSToolError(f"Multiple {kind}s match {value!r}. Specify an ID.")
        resolved.append(matches[0]["id"])
    return resolved


def utc_today() -> date:
    return datetime.now(UTC).date()


def inbox(client: MCPClient, params: dict, limit: int) -> dict:
    tasks = []
    offset = 0
    while len(tasks) <= limit:
        page = call(client, "daily_list_tasks", {**params, "offset": offset, "limit": max(100, limit)})
        rows = page["tasks"]
        tasks.extend(task for task in rows if task.get("project_id") is None)
        if not rows or not page["has_more"]:
            break
        offset += page["limit"]
    return {"tasks": tasks[:limit], "count": min(len(tasks), limit),
            "offset": 0, "limit": limit, "has_more": len(tasks) > limit}


def tasks_command(client: MCPClient, args: argparse.Namespace):
    if args.action in TASK_ID_TOOLS:
        return call(client, TASK_ID_TOOLS[args.action], {"task_id": args.id})
    if args.action == "list":
        if args.scope == "inbox" and args.project is not None:
            raise DailyOSToolError("The inbox contains tasks without a project. Drop --project to list it.")
        params = arguments_from(args, "status", "query")
        limit = min(args.limit or 100, 500)
        if args.project is not None:
            params["project_id"] = resolve_ids(client, [args.project], collection="projects")[0]
        if args.tag:
            params["tag_ids"] = resolve_ids(client, args.tag, collection="tags")
        if args.scope in {"today", "week"}:
            first = last = utc_today()
            if args.scope == "week":
                first -= timedelta(days=first.weekday())
                last = first + timedelta(days=6)
            params.setdefault("status", "todo")
            params.update(due_from=datetime.combine(first, time.min, UTC).isoformat(),
                          due_to=datetime.combine(last, time.max, UTC).isoformat(), timezone="UTC")
        if args.scope == "inbox":
            return inbox(client, params, limit)
        if args.limit is not None:
            params["limit"] = limit
        return call(client, "daily_list_tasks", params)

    params = arguments_from(args, "title", "start_at", "due_at", "is_all_day", "priority", "content", "status")
    if args.project is not None:
        params["project_id"] = resolve_ids(client, [args.project], collection="projects")[0] if args.project else ""
    if args.tags is not None:
        tags = [tag.strip() for group in args.tags for tag in group.split(",") if tag.strip()]
        params["tag_ids"] = resolve_ids(client, tags, collection="tags")
    if args.action == "add":
        return call(client, "daily_create_task", params)
    if not params:
        raise DailyOSToolError("Supply at least one task field to update.")
    return call(client, "daily_update_task", {"task_id": args.id, **params})


def calendar_bound(value: str, *, end: bool = False) -> tuple[datetime, bool]:
    try:
        day = date.fromisoformat(value)
    except ValueError:
        try:
            moment = datetime.fromisoformat(value)
            return (moment if moment.tzinfo else moment.replace(tzinfo=UTC)).astimezone(UTC), True
        except (ValueError, OverflowError):
            raise DailyOSToolError("Calendar bounds must be dates or ISO 8601 timestamps.") from None
    return datetime.combine(day, time.max if end else time.min, UTC), False


def calendar_command(client: MCPClient, args: argparse.Namespace) -> dict:
    if args.start_at is None and args.end_at is None:
        return call(client, "daily_get_week_view", {"timezone": "UTC"})
    start, start_timed = calendar_bound(args.start_at) if args.start_at is not None else (None, False)
    end, end_timed = calendar_bound(args.end_at, end=True) if args.end_at is not None else (None, False)
    try:
        if start is None:
            start = datetime.combine(end.date() - timedelta(days=6), time.min, UTC)
        if end is None:
            end = datetime.combine(start.date() + timedelta(days=6), time.max, UTC)
    except OverflowError:
        raise DailyOSToolError("Calendar date is outside the supported range.") from None
    if start > end:
        raise DailyOSToolError("--from must be on or before --to.")
    day = start.date()
    final_day = end.date()
    final_week = day + timedelta(weeks=(final_day - day).days // 7)
    if final_week > date.max - timedelta(days=7):
        raise DailyOSToolError("Calendar dates must leave room for the server's seven-day view.")
    days = []
    tasks = []
    while True:
        week = call(client, "daily_get_week_view", {"week_start": day.isoformat(), "timezone": "UTC"})
        days.extend(item for item in week["days"] if item["date"] <= final_day.isoformat())
        for task in week["tasks"]:
            due, _ = calendar_bound(task["due_at"])
            if start <= due <= end:
                tasks.append(task)
        if day == final_week:
            break
        day += timedelta(days=7)
    return {"from": start.isoformat() if start_timed else start.date().isoformat(),
            "to": end.isoformat() if end_timed else end.date().isoformat(), "days": days, "tasks": tasks}


def habits_command(client: MCPClient, args: argparse.Namespace):
    if args.action == "list":
        return call(client, "daily_list_habits")
    params = {"habit_id": args.id, "checkin_date": args.checkin_date or utc_today().isoformat()}
    if args.action == "uncheck":
        return call(client, "daily_delete_habit_checkin", params)
    return call(client, "daily_checkin_habit", {**params, **arguments_from(args, "count", "note"), "timezone": "UTC"})


def focus_command(client: MCPClient, args: argparse.Namespace, config: Config, path: Path):
    if args.action == "start":
        result = call(client, "daily_start_focus", arguments_from(args, "task_id", "planned_minutes", "note"))
        try:
            save_focus(config, path, result["id"])
        except OSError:
            print("DailyOS started the session. Local storage failed. Use `dailyos focus stop <id>` with the returned ID.",
                  file=sys.stderr)
        return result, None
    if args.action == "stop":
        focus_id = args.id or load_focus(config, path)
        if focus_id is None:
            raise DailyOSToolError("No focus session was saved for this connection. Run `dailyos focus stop <id>`.")
        return call(client, "daily_stop_focus", {"focus_id": focus_id}), None
    result = call(client, "daily_get_focus_stats", arguments_from(args, "start_date", "end_date"))
    return (result["sessions"], "Sessions") if args.action == "list" else (result, None)


def daily_tools(client: MCPClient) -> list[dict]:
    return [tool for tool in client.list_tools() if tool["name"].startswith("daily_")]


def reject_constant(value: str) -> None:
    raise DailyOSToolError(f"{value} is outside the JSON number format.")


def finite_json_number(value: str) -> float:
    number = float(value)
    if not math.isfinite(number):
        raise DailyOSToolError("A tool argument exceeds the supported JSON number range.")
    return number


def tool_arguments(args: argparse.Namespace) -> dict:
    if args.args_file is None and args.args is None:
        return {}
    try:
        raw = args.args_file.read_text(encoding="utf-8-sig") if args.args_file is not None else args.args
        parsed = json.loads(raw, parse_constant=reject_constant, parse_float=finite_json_number)
    except (OSError, UnicodeError):
        raise DailyOSToolError("Cannot read the tool argument file as UTF-8.") from None
    except json.JSONDecodeError as error:
        raise DailyOSToolError(f"Invalid tool argument JSON at line {error.lineno}, column {error.colno}.") from None
    if not isinstance(parsed, dict):
        raise DailyOSToolError("Tool arguments must be a JSON object.")
    return parsed


def dispatch(client: MCPClient, args: argparse.Namespace, config: Config, path: Path) -> tuple[object, str | None]:
    if args.command == "status":
        initialized = client.initialize()
        info = initialized.get("serverInfo") or {}
        return {"connected": True, "url": config.url, "token": mask_token(config.token),
                "server": {"name": "DailyOS", "version": info.get("version")},
                "protocol_version": initialized.get("protocolVersion"), "tool_count": len(daily_tools(client))}, None
    if args.command == "tasks":
        return tasks_command(client, args), None
    if args.command == "calendar":
        return calendar_command(client, args), None
    if args.command == "projects":
        if args.action == "list":
            return call(client, "daily_list_projects"), None
        return call(client, "daily_create_project", arguments_from(args, "name", "color_hex")), None
    if args.command == "tags":
        if args.action == "list":
            return call(client, "daily_list_tags"), None
        return call(client, "daily_upsert_tag", arguments_from(args, "name", "color_hex")), None
    if args.command == "habits":
        return habits_command(client, args), None
    if args.command == "focus":
        return focus_command(client, args, config, path)
    if args.list_tools:
        return daily_tools(client), "Tools"
    return client.call_tool(args.name, tool_arguments(args)), None


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    json_output = getattr(args, "json", False)
    if args.command == "tool":
        if args.list_tools and (args.args is not None or args.args_file is not None):
            parser.error("--list does not take tool arguments")
        if args.name is not None and not re.fullmatch(r"daily_[a-z][a-z0-9_]*", args.name):
            parser.error("supply a daily_* tool name from `dailyos tool --list`")

    token = None
    table = None
    try:
        if args.command == "check-update":
            result = check_update(force=True)
            if json_output:
                print_result(result, json_output=True)
            elif result["update_available"]:
                print(update_hint(result["latest_version"], result["source"]))
            elif result["update_available"] is False:
                print(f"DailyOS CLI {__version__} is up to date (source: {result['source']}).")
            else:
                print("Could not check for DailyOS CLI updates.")
            return 0

        path = config_path()
        url, token = resolve_settings(getattr(args, "url", None), getattr(args, "token", None), path)
        if args.command == "login" and sys.stdin.isatty():
            if url is None:
                print("DailyOS instance URL: ", end="", file=sys.stderr, flush=True)
                url = input().strip()
            if token is None:
                token = getpass.getpass("DailyOS personal access token: ").strip()
        if url is None or token is None:
            raise ConfigError("Set DAILYOS_URL and DAILYOS_TOKEN or run `dailyos login` in a terminal.")
        config = Config(url, token)
        timeout = getattr(args, "timeout", 30.0)
        if args.command == "login":
            if not args.no_verify:
                with MCPClient(config.url, config.token, timeout=timeout) as client:
                    client.initialize()
            save_config(config, path)
            result = {"url": config.url, "token": mask_token(config.token), "verified": not args.no_verify,
                      "config_file": str(path)}
        else:
            with MCPClient(config.url, config.token, timeout=timeout) as client:
                result, table = dispatch(client, args, config, path)
        update = check_update()
        if update["update_available"]:
            print(update_hint(update["latest_version"], update["source"]), file=sys.stderr)
        print_result(result, json_output=json_output, table=table)
    except (DailyOSError, ConfigError) as error:
        message = str(error)
        if token:
            message = message.replace(token, mask_token(token))
        print(f"dailyos: {message}", file=sys.stderr)
        return 1
    except (KeyboardInterrupt, EOFError):
        print("dailyos: Cancelled.", file=sys.stderr)
        return 130
    except BrokenPipeError:
        return 1
    return 0
