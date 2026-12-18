import csv
import io

import pytest
from test_api_core import _auth, _client

from app.api.v1.import_ticktick import _content, _reminder_offsets, _repeat, _status


def _csv(*rows):
    stream = io.StringIO(newline="")
    stream.write("# Synthetic backup\r\n")
    writer = csv.DictWriter(stream, fieldnames=list(dict.fromkeys(key for row in rows for key in row)))
    writer.writeheader()
    writer.writerows(rows)
    return stream.getvalue().encode("utf-8-sig")


def test_import_schedule_status_checklist_and_sync(tmp_path):
    start = "2032-04-12T08:30:00+0200"
    end = "2032-04-12T12:00:00+0200"
    data = _csv(
        {
            "taskId": "block", "Title": "Workshop", "Status": "0", "Start Date": start, "Due Date": end,
            "Reminder": "-PT30M,-PT60M\n-PT20M,PT0S,-P1D,TRIGGER:-PT15M,-PT30M",
            "Repeat": "RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR;COUNT=5",
            "Kind": "CHECKLIST", "Content": "Overview\r\n▫First\r▪ Second\r\n▫First\rFooter",
        },
        {
            "taskId": "cancelled", "Title": "Cancelled", "Status": "-1", "Completed Time": end,
            "Start Date": start, "Due Date": start, "Repeat": "ERULE:NAME=CUSTOM;BYDATE=20320101,20320105",
        },
        {
            "Title": "Finished", "Status": "2", "Completed Time": end, "Due Date": end,
            "Content": "one\r\ntwo\rthree", "Repeat": "FREQ=DAILY",
        },
        {"Title": "Backwards", "Start Date": end, "Due Date": start},
        {"Title": "Span", "Is All Day": "true", "Start Date": "2032-04-12", "Due Date": "2032-04-15"},
        {"Title": "Steps", "Is Check list": "Y", "Content": "▫Prepare\r", "Reminder": ";RELATED=END:PT0S"},
        {"Title": "Child", "taskId": "child", "parentId": "block", "Status": "-1", "Completed Time": end},
    )
    with _client(tmp_path) as client:
        headers = _auth(client)
        for expected in ({"imported": 7, "skipped": 0}, {"imported": 0, "skipped": 7}):
            response = client.post(
                "/api/v1/import/ticktick-csv", headers=headers, files={"file": ("synthetic.csv", data, "text/csv")},
            )
            assert response.status_code == 200, response.text
            assert response.json() == expected
        tasks = client.get("/api/v1/tasks?include_completed=true", headers=headers).json()
        assert len(tasks) == 6
        by_title = {task["title"]: task for task in tasks}
        block = by_title["Workshop"]
        assert block["status"] == "todo"
        assert block["start_at"].startswith("2032-04-12T06:30:00")
        assert block["due_at"].startswith("2032-04-12T10:00:00")
        assert block["end_at"] == block["due_at"]
        assert block["reminder_offsets_json"] == [0, 15, 20, 30, 60, 1440]
        assert block["rrule_json"] == {
            "freq": "weekly", "interval": 2, "byday": ["MO", "FR"], "byweekday": [0, 4], "count": 5,
        }
        assert block["content"] == "Overview\nFooter"
        details = client.get(f"/api/v1/tasks/{block['id']}", headers=headers).json()
        assert [(item["title"], item["is_completed"], item["sort_order"]) for item in details["subtasks"]] == [
            ("First", False, 0), ("Second", True, 1), ("First", False, 2), ("Child", False, 3),
        ]
        cancelled = by_title["Cancelled"]
        assert cancelled["status"] == "abandoned"
        assert cancelled["completed_at"] is cancelled["end_at"] is cancelled["rrule_json"] is None
        finished = by_title["Finished"]
        assert finished["status"] == "completed"
        assert finished["completed_at"].startswith("2032-04-12T10:00:00")
        assert finished["content"] == "one\ntwo\nthree"
        assert finished["rrule_json"] == {"freq": "daily", "interval": 1}
        assert finished["end_at"] is by_title["Backwards"]["end_at"] is None
        assert by_title["Span"]["end_at"].startswith("2032-04-15")
        assert by_title["Steps"]["content"] is None
        assert by_title["Steps"]["reminder_offsets_json"] == [9_999_002]
        changes = client.get("/api/v1/sync/pull?since_seq=0", headers=headers).json()["changes"]
        assert sum(change["entity_type"] == "task" for change in changes) == 6
        assert sum(change["entity_type"] == "subtask" for change in changes) == 5


@pytest.mark.parametrize("status", ["-1", "ABANDONED", "已放弃"])
def test_abandonment_takes_precedence(status):
    assert _status({"Status": status, "Completed Time": "2031-01-02"}) == "abandoned"


@pytest.mark.parametrize("status", ["1", "2", "completed", "DONE", "已完成"])
def test_completion_without_timestamp(status):
    assert _status({"Status": status}) == "completed"


def test_completion_fallback():
    assert _status({"Status": "0", "Completed Time": "2031-01-02"}) == "completed"


def test_only_representable_reminder_minutes():
    assert _reminder_offsets("-PT1H30M\r-P1DT2H,TRIGGER:-PT90M,-PT60S,-P1W") == [1, 90, 1560, 10080]
    assert _reminder_offsets("PT30M,-PT15S,-P8D,invalid,-PT,PT0S") == [0]


@pytest.mark.parametrize("flag", ["Y", "true", "1"])
def test_checklist_flags_and_plain_text(flag):
    content = "- [x] Packed\r\n[ ] Deliver\rNotes"
    assert _content({"Is Check list": flag, "Content": content}) == ("Notes", [("Packed", True), ("Deliver", False)])
    assert _content({"Content": content}) == ("- [x] Packed\n[ ] Deliver\nNotes", [])


def test_monthly_and_yearly_repeat():
    assert _repeat("FREQ=MONTHLY;BYMONTHDAY=12;UNTIL=20320501") == {
        "freq": "monthly", "interval": 1, "bymonthday": 12, "until": "2032-05-01",
    }
    assert _repeat("FREQ=YEARLY;INTERVAL=2") == {"freq": "yearly", "interval": 2}


@pytest.mark.parametrize("rule", [
    "FREQ=HOURLY", "FREQ=DAILY;INTERVAL=0", "FREQ=WEEKLY;BYDAY=BAD", "FREQ=MONTHLY;BYMONTHDAY=1,5",
    "FREQ=DAILY;UNTIL=invalid", "FREQ=MONTHLY;BYDAY=-1MO", "FREQ=DAILY;UNSUPPORTED=1", "not a rule",
])
def test_invalid_or_unsupported_rules_are_not_approximated(rule):
    assert _repeat(rule) is None
