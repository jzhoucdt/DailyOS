import io
import json
from datetime import date, timedelta
from types import SimpleNamespace

import pytest

from dailyos_cli import main as cli
from dailyos_cli.client import DailyOSAuthError, DailyOSToolError
from dailyos_cli.formatting import print_result

URL = "https://dailyos.example.com"
TOKEN = "dos_pat_your_token_here"
TASK = "11111111-1111-4111-8111-111111111111"
PROJECT = "22222222-2222-4222-8222-222222222222"
TAG = "33333333-3333-4333-8333-333333333333"
SECOND_TAG = "44444444-4444-4444-8444-444444444444"
HABIT = "55555555-5555-4555-8555-555555555555"
FOCUS = "66666666-6666-4666-8666-666666666666"
DAY = "2030-04-03"
TASK_DATA = {"id": TASK, "title": "写报告", "status": "todo"}
FOCUS_DATA = {"id": FOCUS, "started_at": "2030-04-03T14:00:00Z", "status": "running"}
STATS = {"total_seconds": 1200, "sessions": [{**FOCUS_DATA, "status": "completed", "actual_seconds": 1200}]}


@pytest.fixture
def server(monkeypatch, tmp_path):
    path = tmp_path / "settings.json"
    monkeypatch.setenv("DAILYOS_CONFIG", str(path))
    monkeypatch.setenv("DAILYOS_URL", URL)
    monkeypatch.setenv("DAILYOS_TOKEN", TOKEN)
    monkeypatch.setattr(cli, "utc_today", lambda: date.fromisoformat(DAY))
    state = SimpleNamespace(config_path=path, connections=[], calls=[], replies=[], initialize_calls=0,
                            initialize_error=None, tools=[])

    class FakeClient:
        def __init__(self, url, token, *, timeout):
            state.connections.append((url, token, timeout))

        def __enter__(self):
            return self

        def __exit__(self, *_):
            pass

        def initialize(self):
            state.initialize_calls += 1
            if state.initialize_error:
                raise state.initialize_error
            return {"protocolVersion": "2025-03-26", "serverInfo": {"name": "Example Server", "version": "0.1.9",
                                                                  "websiteUrl": "https://example.com"}}

        def list_tools(self):
            return state.tools

        def call_tool(self, name, arguments):
            state.calls.append((name, arguments))
            response = state.replies.pop(0)
            if isinstance(response, Exception):
                raise response
            return response

    monkeypatch.setattr(cli, "MCPClient", FakeClient)
    return state


@pytest.mark.parametrize("placement", ["before", "after", "between", "human"])
def test_shared_options(server, capsys, placement):
    flags = ["--url", "https://flag.example.com", "--token", TOKEN, "--timeout", "1.25", "--json"]
    command = ["tasks", "list"]
    if placement == "before":
        args = flags + command
    elif placement == "after":
        args = command + flags
    elif placement == "between":
        args = [command[0], *flags, command[1]]
    else:
        args = command
    data = {"tasks": [TASK_DATA], "count": 1}
    server.replies.append(data)
    assert cli.main(args) == 0
    output = capsys.readouterr()
    assert not output.err
    assert server.calls == [("daily_list_tasks", {})]
    if placement == "human":
        assert "Tasks (1)" in output.out
        assert "写报告" in output.out
        assert TASK in output.out
        assert server.connections == [(URL, TOKEN, 30.0)]
    else:
        assert json.loads(output.out) == data
        assert "写报告" in output.out
        assert "\n  \"tasks\"" in output.out
        assert server.connections == [("https://flag.example.com", TOKEN, 1.25)]


@pytest.mark.parametrize("verify", [True, False])
def test_login_and_status_round_trip(server, monkeypatch, capsys, verify):
    flags = [] if verify else ["--no-verify"]
    assert cli.main(["login", "--url", URL, "--token", TOKEN, *flags, "--json"]) == 0
    output = capsys.readouterr()
    assert not output.err
    data = json.loads(output.out)
    assert data["verified"] is verify
    assert data["token"] == "dos_pat_****here"
    assert TOKEN not in output.out
    assert json.loads(server.config_path.read_text(encoding="utf-8")) == {"url": URL, "token": TOKEN}
    assert server.initialize_calls == int(verify)

    monkeypatch.delenv("DAILYOS_URL")
    monkeypatch.delenv("DAILYOS_TOKEN")
    server.tools.extend([{"name": f"daily_example_{index}"} for index in range(38)] + [{"name": "other_tool"}])
    assert cli.main(["--json", "status"]) == 0
    output = capsys.readouterr()
    assert not output.err
    assert json.loads(output.out) == {
        "connected": True, "url": URL, "token": "dos_pat_****here", "server": {"name": "DailyOS", "version": "0.1.9"},
        "protocol_version": "2025-03-26", "tool_count": 38,
    }
    assert TOKEN not in output.out
    assert cli.main(["status"]) == 0
    assert "Tool count" in capsys.readouterr().out


def test_login_prompts_without_echoing_token(server, monkeypatch, capsys):
    monkeypatch.delenv("DAILYOS_URL")
    monkeypatch.delenv("DAILYOS_TOKEN")
    monkeypatch.setattr(cli.sys.stdin, "isatty", lambda: True)
    monkeypatch.setattr("builtins.input", lambda: URL)
    monkeypatch.setattr(cli.getpass, "getpass", lambda prompt: TOKEN)
    assert cli.main(["login"]) == 0
    output = capsys.readouterr()
    assert "DailyOS instance URL" in output.err
    assert "Config file" in output.out
    assert TOKEN not in output.out + output.err


def test_failed_auth_preserves_saved_login(server, capsys):
    assert cli.main(["login", "--no-verify"]) == 0
    capsys.readouterr()
    saved = server.config_path.read_bytes()
    server.initialize_error = DailyOSAuthError(f"Rejected credential {TOKEN}")
    assert cli.main(["login", "--url", "https://other.example.com", "--json"]) == 1
    output = capsys.readouterr()
    assert not output.out
    assert "Rejected credential" in output.err
    assert TOKEN not in output.err
    assert server.config_path.read_bytes() == saved


@pytest.mark.parametrize(("args", "tool", "params", "data", "human"), [
    (["tasks", "get", TASK], "daily_get_task", {"task_id": TASK}, TASK_DATA, "写报告"),
    (["tasks", "done", TASK], "daily_complete_task", {"task_id": TASK}, {**TASK_DATA, "status": "completed"}, "completed"),
    (["tasks", "reopen", TASK], "daily_reopen_task", {"task_id": TASK}, TASK_DATA, "todo"),
    (["tasks", "delete", TASK], "daily_delete_task", {"task_id": TASK}, True, "true"),
    (["projects", "list"], "daily_list_projects", {}, {"projects": [{"name": "Work", "id": PROJECT}], "count": 1}, "Projects (1)"),
    (["projects", "add", "Work", "--color", "#445566"], "daily_create_project",
     {"name": "Work", "color_hex": "#445566"}, {"name": "Work", "id": PROJECT}, "Work"),
    (["tags", "list"], "daily_list_tags", {}, {"tags": [{"name": "Review", "id": TAG}], "count": 1}, "Tags (1)"),
    (["tags", "add", "Review", "--color", "#446677"], "daily_upsert_tag",
     {"name": "Review", "color_hex": "#446677"}, {"name": "Review", "id": TAG}, "Review"),
    (["habits", "list"], "daily_list_habits", {}, {"habits": [{"name": "Read", "id": HABIT}]}, "Habits (1)"),
    (["habits", "checkin", HABIT, "--date", "2030-04-02", "--value", "3", "--note", "Pages"], "daily_checkin_habit",
     {"habit_id": HABIT, "checkin_date": "2030-04-02", "count": 3, "note": "Pages", "timezone": "UTC"}, {"count": 3}, "Count"),
    (["habits", "uncheck", HABIT], "daily_delete_habit_checkin",
     {"habit_id": HABIT, "checkin_date": DAY}, {"deleted": True}, "Deleted"),
    (["calendar"], "daily_get_week_view", {"timezone": "UTC"}, {"days": [], "tasks": [], "week_start": "2030-04-01"}, "Tasks (0)"),
    (["focus", "stats", "--from", "2030-04-01", "--to", DAY], "daily_get_focus_stats",
     {"start_date": "2030-04-01", "end_date": DAY}, STATS, "Total seconds"),
    (["focus", "stop", FOCUS], "daily_stop_focus", {"focus_id": FOCUS}, STATS["sessions"][0], "completed"),
])
def test_command_mapping_and_output_modes(server, capsys, args, tool, params, data, human):
    server.replies.extend([data, data])
    assert cli.main([*args, "--json"]) == 0
    output = capsys.readouterr()
    assert not output.err
    assert json.loads(output.out) == data
    assert cli.main(args) == 0
    output = capsys.readouterr()
    assert not output.err
    assert human in output.out
    assert server.calls == [(tool, params), (tool, params)]


def test_task_create_with_name_lookups(server, capsys):
    server.replies.extend([{"projects": [{"id": PROJECT, "name": "Work"}]},
                           {"tags": [{"id": TAG, "name": "Review"}, {"id": SECOND_TAG, "name": "Office"}]}, TASK_DATA])
    start = "2030-04-03T08:00:00-04:00"
    due = "2030-04-03T10:00:00-04:00"
    args = ["tasks", "add", "写报告", "--start", start, "--due", due, "--all-day", "--project", "work",
            "--tags", "Review,Office", "--priority", "2", "--notes", "Outline", "--json"]
    assert cli.main(args) == 0
    assert json.loads(capsys.readouterr().out) == TASK_DATA
    assert server.calls == [
        ("daily_list_projects", {}), ("daily_list_tags", {}),
        ("daily_create_task", {"title": "写报告", "content": "Outline", "start_at": start, "due_at": due,
                              "is_all_day": True, "project_id": PROJECT, "tag_ids": [TAG, SECOND_TAG], "priority": 2}),
    ]


def test_task_update_preserves_omissions_and_false(server, capsys):
    server.replies.append(TASK_DATA)
    assert cli.main(["tasks", "update", TASK, "--no-all-day", "--priority", "0", "--project", "", "--tags", "",
                     "--due", "", "--notes", "", "--status", "abandoned"]) == 0
    assert "写报告" in capsys.readouterr().out
    assert server.calls == [("daily_update_task", {"task_id": TASK, "is_all_day": False, "priority": 0,
                                                   "content": "", "project_id": "", "tag_ids": [], "due_at": "",
                                                   "status": "abandoned"})]


@pytest.mark.parametrize(("action", "guidance"), [
    ("delete", ("Permanently remove", "advance plan change", "--status abandoned' for unfinished work")),
    ("update", ("abandoned for work that went unfinished", "reviews and completion-rate statistics", "'tasks delete'")),
])
def test_task_help_explains_abandon_and_delete(action, guidance, capsys):
    with pytest.raises(SystemExit) as exc:
        cli.main(["tasks", action, "--help"])

    assert exc.value.code == 0
    output = " ".join(capsys.readouterr().out.split())
    for phrase in guidance:
        assert phrase in output


@pytest.mark.parametrize(("scope", "start", "end", "flags", "status"), [
    ("--today", DAY, DAY, [], "todo"),
    ("--week", "2030-04-01", "2030-04-07", ["--status", "completed"], "completed"),
])
def test_due_filters_combine_with_other_task_filters(server, scope, start, end, flags, status):
    server.replies.extend([{"tags": [{"id": TAG, "name": "Review"}]}, {"tasks": []}])
    assert cli.main(["tasks", "list", scope, "--project", PROJECT, "--tag", "Review", "--tag", SECOND_TAG,
                     "--query", "report", "--limit", "20", *flags, "--json"]) == 0
    assert server.calls == [("daily_list_tags", {}), ("daily_list_tasks", {
        "status": status, "project_id": PROJECT, "tag_ids": [TAG, SECOND_TAG], "query": "report", "limit": 20,
        "timezone": "UTC", "due_from": f"{start}T00:00:00+00:00", "due_to": f"{end}T23:59:59.999999+00:00",
    })]


def test_inbox_paginates_and_keeps_scheduled_tasks(server, capsys):
    scheduled = {**TASK_DATA, "project_id": None, "due_at": f"{DAY}T10:00:00Z"}
    server.replies.extend([
        {"tasks": [{**TASK_DATA, "project_id": PROJECT}], "has_more": True, "limit": 100},
        {"tasks": [scheduled, {**TASK_DATA, "id": "second"}], "has_more": False, "limit": 100},
    ])
    assert cli.main(["tasks", "list", "--inbox", "--query", "report", "--limit", "1", "--json"]) == 0
    assert json.loads(capsys.readouterr().out) == {
        "tasks": [scheduled], "count": 1, "offset": 0, "limit": 1, "has_more": True,
    }
    assert server.calls == [("daily_list_tasks", {"offset": offset, "limit": 100, "query": "report"}) for offset in (0, 100)]


def test_ambiguous_name_is_rejected_before_write(server, capsys):
    server.replies.append({"projects": [{"id": PROJECT, "name": "Work"}, {"id": TASK, "name": "Work"}]})
    assert cli.main(["tasks", "add", "Report", "--project", "Work"]) == 1
    assert "Specify an ID" in capsys.readouterr().err
    assert server.calls == [("daily_list_projects", {})]


def week_days(start):
    first = date.fromisoformat(start)
    return [{"date": (first + timedelta(days=offset)).isoformat()} for offset in range(7)]


def test_calendar_filters_multiple_weeks_by_utc_timestamp(server, capsys):
    first, last_week = "2030-04-01", "2030-04-08"
    kept = {**TASK_DATA, "due_at": f"{last_week}T06:00:00Z"}
    server.replies.extend([
        {"days": week_days(first), "tasks": [{**TASK_DATA, "due_at": f"{first}T06:00:00Z"}]},
        {"days": week_days(last_week), "tasks": [kept, {**TASK_DATA, "due_at": f"{last_week}T23:00:00Z"}]},
    ])
    args = ["calendar", "--from", f"{first}T06:00:00-04:00", "--to", f"{last_week}T12:00:00Z", "--json"]
    assert cli.main(args) == 0
    assert server.calls == [("daily_get_week_view", {"timezone": "UTC", "week_start": day}) for day in (first, last_week)]
    assert json.loads(capsys.readouterr().out) == {
        "from": f"{first}T10:00:00+00:00", "to": f"{last_week}T12:00:00+00:00",
        "days": week_days(first) + [{"date": last_week}], "tasks": [kept],
    }


@pytest.mark.parametrize(("bounds", "first", "last"), [
    (["--from", "2030-04-01"], "2030-04-01", "2030-04-07"),
    (["--to", "2030-04-07"], "2030-04-01", "2030-04-07"),
    (["--from", "2030-04-01", "--to", "2030-04-01"], "2030-04-01", "2030-04-01"),
])
def test_calendar_date_only_bounds(server, capsys, bounds, first, last):
    server.replies.append({"days": week_days(first), "tasks": [{**TASK_DATA, "due_at": f"{last}T23:59:59Z"}]})
    assert cli.main(["calendar", *bounds, "--json"]) == 0
    result = json.loads(capsys.readouterr().out)
    assert (result["from"], result["to"]) == (first, last)
    assert result["days"][-1] == {"date": last}
    assert len(result["tasks"]) == 1


def test_focus_start_then_stop_and_list(server, capsys, monkeypatch):
    server.replies.extend([FOCUS_DATA, STATS["sessions"][0], STATS, STATS])
    assert cli.main(["--json", "focus", "start", "--task-id", TASK, "--duration", "25", "--note", "Drafting"]) == 0
    assert json.loads(capsys.readouterr().out) == FOCUS_DATA
    assert cli.main(["focus", "stop"]) == 0
    assert "completed" in capsys.readouterr().out
    assert cli.main(["focus", "list", "--from", DAY, "--json"]) == 0
    assert json.loads(capsys.readouterr().out) == STATS["sessions"]
    assert cli.main(["focus", "list"]) == 0
    assert "Sessions (1)" in capsys.readouterr().out
    monkeypatch.setenv("DAILYOS_TOKEN", "dos_pat_your_other_token_here")
    assert cli.main(["focus", "stop"]) == 1
    assert "Run `dailyos focus stop <id>`" in capsys.readouterr().err
    assert server.calls == [
        ("daily_start_focus", {"task_id": TASK, "planned_minutes": 25, "note": "Drafting"}),
        ("daily_stop_focus", {"focus_id": FOCUS}), ("daily_get_focus_stats", {"start_date": DAY}), ("daily_get_focus_stats", {}),
    ]


def test_focus_already_active_reports_id_without_saving(server, capsys):
    server.replies.append({"error": "focus_already_active", "focus_id": FOCUS})
    assert cli.main(["focus", "start", "--json"]) == 1
    output = capsys.readouterr()
    assert not output.out
    assert "focus_already_active" in output.err and FOCUS in output.err
    assert not list(server.config_path.parent.iterdir())


def test_tool_listing_and_passthrough(server, tmp_path, capsys):
    spec = {"name": "daily_add_comment", "description": "Add a comment", "inputSchema": {"type": "object"}}
    server.tools.extend([spec, {"name": "other_tool"}])
    assert cli.main(["--json", "tool", "--list"]) == 0
    assert json.loads(capsys.readouterr().out) == [spec]
    assert cli.main(["tool", "--list"]) == 0
    output = capsys.readouterr().out
    assert "daily_add_comment" in output and "other_tool" not in output

    arguments = {"task_id": TASK, "content": "写报告"}
    path = tmp_path / "args.json"
    path.write_text(json.dumps(arguments, ensure_ascii=False), encoding="utf-8-sig")
    result = {"error": "example user data", "count": 1}
    server.replies.extend([result, result, {}])
    for flag, value in (("--args", json.dumps(arguments)), ("--args-file", str(path))):
        assert cli.main(["tool", "daily_add_comment", flag, value, "--json"]) == 0
        assert json.loads(capsys.readouterr().out) == result
    assert cli.main(["tool", "daily_get_today", "--json"]) == 0
    assert json.loads(capsys.readouterr().out) == {}
    assert server.calls == [("daily_add_comment", arguments)] * 2 + [("daily_get_today", {})]


@pytest.mark.parametrize("value", ["[]", "{", '{"limit":NaN}', '{"limit":1e999}'])
def test_tool_arguments_require_a_valid_json_object(server, capsys, value):
    assert cli.main(["tool", "daily_list_tasks", "--args", value, "--json"]) == 1
    output = capsys.readouterr()
    assert "JSON" in output.err
    assert not output.out
    assert not server.calls


def test_cli_errors_go_to_stderr_in_json_mode(server, capsys):
    server.replies.append(DailyOSToolError("Example tool failure"))
    assert cli.main(["--json", "tasks", "get", TASK]) == 1
    output = capsys.readouterr()
    assert output.err == "dailyos: Example tool failure\n"
    assert not output.out


def test_json_is_utf8_on_a_legacy_encoded_pipe(monkeypatch):
    with io.BytesIO() as buffer, io.TextIOWrapper(buffer, encoding="cp1252") as stdout:
        with monkeypatch.context() as patch:
            patch.setattr(cli.sys, "stdout", stdout)
            print_result(TASK_DATA, json_output=True)
        assert "写报告".encode("utf-8") in buffer.getvalue()
        assert json.loads(buffer.getvalue()) == TASK_DATA


@pytest.mark.parametrize("args", [
    ["tool", "other_tool"], ["tool", "--list", "--args", "{}"], ["--timeout", "inf", "status"],
    ["tasks", "list", "--today", "--week"], ["tasks", "add", "Report", "--priority", "9"],
])
def test_invalid_cli_usage(server, capsys, args):
    with pytest.raises(SystemExit) as exc:
        cli.main(args)
    assert exc.value.code == 2
    assert "error:" in capsys.readouterr().err
    assert not server.connections
