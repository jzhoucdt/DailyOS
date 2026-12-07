import logging
from datetime import UTC, date, datetime, timedelta
from hashlib import sha256
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import Request
from icalendar import Calendar
from sqlalchemy import select

from app.core.security import as_utc, create_access_token
from app.db.models import CalendarFeedToken, DeviceSession, User
from app.services.ical_service import parse_vcalendar
from app.ws.hub import hub
from test_api_core import _auth, _client


CALENDAR_URL = "/api/v1/calendar"
TASKS_URL = "/api/v1/tasks"

GOOGLE_ICS = b"""BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Google Inc//Google Calendar 70.9054//EN
CALSCALE:GREGORIAN
X-WR-TIMEZONE:Asia/Shanghai
BEGIN:VEVENT
UID:shanghai@calendar.test
DTSTAMP:20260601T000000Z
DTSTART;TZID=Asia/Shanghai:20260713T090000
DTEND;TZID=Asia/Shanghai:20260713T100000
SUMMARY:Shanghai meeting
DESCRIPTION:Agenda\\, notes
RRULE:FREQ=WEEKLY;COUNT=4;BYDAY=MO,WE
END:VEVENT
BEGIN:VEVENT
UID:utc@calendar.test
DTSTAMP:20260601T000000Z
DTSTART:20260713T182000Z
DURATION:PT45M
SUMMARY:UTC meeting
END:VEVENT
BEGIN:VEVENT
UID:all-day@calendar.test
DTSTAMP:20260601T000000Z
DTSTART;VALUE=DATE:20260715
DTEND;VALUE=DATE:20260718
SUMMARY:Conference
END:VEVENT
BEGIN:VEVENT
UID:floating@calendar.test
DTSTAMP:20260601T000000Z
DTSTART:20260713T113000
SUMMARY:Floating appointment
END:VEVENT
END:VCALENDAR
"""

APPLE_ICS = b"""BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Apple Inc.//macOS Calendar//EN
CALSCALE:GREGORIAN
BEGIN:VTIMEZONE
TZID:America/New_York
BEGIN:STANDARD
DTSTART:19701101T020000
TZOFFSETFROM:-0400
TZOFFSETTO:-0500
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700308T020000
TZOFFSETFROM:-0500
TZOFFSETTO:-0400
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:new-york@calendar.test
DTSTAMP:20260601T000000Z
DTSTART;TZID=America/New_York:20260714T093000
DTEND;TZID=America/New_York:20260714T103000
STATUS:CANCELLED
SUMMARY:Cancelled New York meeting
END:VEVENT
BEGIN:VTODO
UID:done@calendar.test
DTSTAMP:20260601T000000Z
DTSTART;TZID=America/New_York:20260112T083000
DUE;TZID=America/New_York:20260112T093000
COMPLETED:20260112T131500Z
STATUS:COMPLETED
PRIORITY:1
SUMMARY:Completed item
END:VTODO
BEGIN:VTODO
UID:date-due@calendar.test
DTSTAMP:20260601T000000Z
DUE;VALUE=DATE:20260719
SUMMARY:Date-only deadline
END:VTODO
END:VCALENDAR
"""


def _upload(client, headers, content):
    return client.post(
        f"{CALENDAR_URL}/import-ics",
        headers=headers,
        files={"file": ("calendar.ics", content, "text/calendar")},
    )


def _components(content):
    return {
        str(part["UID"]): part
        for part in Calendar.from_ical(content).walk()
        if part.name in {"VEVENT", "VTODO"}
    }


def _stored_tasks(client, headers):
    response = client.get(f"{TASKS_URL}?include_completed=true", headers=headers)
    assert response.status_code == 200, response.text
    return {task["ical_uid"]: task for task in response.json()}


def _utc_string(value):
    return as_utc(datetime.fromisoformat(value)).isoformat()


def test_parse_calendar_fixtures():
    google = parse_vcalendar(GOOGLE_ICS)
    apple = parse_vcalendar(APPLE_ICS)
    assert google.skipped == apple.skipped == 0
    items = {item.ical_uid: item for item in google.items + apple.items}
    assert len(items) == 7

    shanghai = items["shanghai@calendar.test"]
    assert shanghai.ical_component == "VEVENT"
    assert shanghai.start_at == datetime(2026, 7, 13, 1, tzinfo=UTC)
    assert shanghai.end_at == datetime(2026, 7, 13, 2, tzinfo=UTC)
    assert shanghai.content == "Agenda, notes"
    assert shanghai.rrule_json["freq"] == "weekly"
    assert shanghai.rrule_json["count"] == 4
    assert items["utc@calendar.test"].end_at == datetime(2026, 7, 13, 19, 5, tzinfo=UTC)
    assert items["floating@calendar.test"].start_at == datetime(2026, 7, 13, 3, 30, tzinfo=UTC)

    all_day = items["all-day@calendar.test"]
    assert all_day.is_all_day
    assert all_day.start_at == datetime(2026, 7, 15, tzinfo=UTC)
    assert all_day.end_at == datetime(2026, 7, 17, tzinfo=UTC)

    cancelled = items["new-york@calendar.test"]
    assert cancelled.start_at == datetime(2026, 7, 14, 13, 30, tzinfo=UTC)
    assert cancelled.status == "abandoned"
    completed = items["done@calendar.test"]
    assert completed.ical_component == "VTODO"
    assert completed.start_at == datetime(2026, 1, 12, 13, 30, tzinfo=UTC)
    assert completed.due_at == datetime(2026, 1, 12, 14, 30, tzinfo=UTC)
    assert completed.completed_at == datetime(2026, 1, 12, 13, 15, tzinfo=UTC)
    assert completed.status == "completed"
    assert completed.priority == 3
    assert items["date-due@calendar.test"].is_all_day


def test_import_updates_existing_tasks_and_broadcasts_sync(tmp_path, monkeypatch):
    with _client(tmp_path) as client:
        headers = _auth(client)
        broadcast = AsyncMock()
        monkeypatch.setattr(hub, "broadcast", broadcast)

        first = _upload(client, headers, GOOGLE_ICS)
        assert first.status_code == 200, first.text
        assert first.json() == {"created": 4, "updated": 0, "skipped": 0, "warnings": []}
        initial_tasks = _stored_tasks(client, headers)

        changed = GOOGLE_ICS.replace(b"Shanghai meeting", b"Shanghai follow-up")
        second = _upload(client, headers, changed)
        assert second.status_code == 200, second.text
        assert second.json() == {"created": 0, "updated": 4, "skipped": 0, "warnings": []}
        tasks = _stored_tasks(client, headers)
        assert {uid: task["id"] for uid, task in tasks.items()} == {
            uid: task["id"] for uid, task in initial_tasks.items()
        }
        assert tasks["shanghai@calendar.test"]["title"] == "Shanghai follow-up"
        assert tasks["shanghai@calendar.test"]["start_at"] == "2026-07-13T01:00:00+00:00"

        pull = client.get("/api/v1/sync/pull?since_seq=0", headers=headers).json()
        changes = [change for change in pull["changes"] if change["entity_type"] == "task"]
        assert len(changes) == 8
        shanghai_changes = [change for change in changes if change["payload"]["ical_uid"] == "shanghai@calendar.test"]
        assert [change["op"] for change in shanghai_changes] == ["upsert", "upsert"]
        assert shanghai_changes[1]["version"] == shanghai_changes[0]["version"] + 1
        assert shanghai_changes[1]["payload"]["title"] == "Shanghai follow-up"
        assert shanghai_changes[1]["payload"]["start_at"] == tasks["shanghai@calendar.test"]["start_at"]
        assert broadcast.await_count == 2
        assert broadcast.await_args.args[1] == "sync_available"
        assert broadcast.await_args.args[2]["latest_seq"] == pull["latest_seq"]


def test_import_validates_size_and_reports_invalid_components(tmp_path):
    with _client(tmp_path) as client:
        headers = _auth(client)
        assert _upload(client, headers, b" " * (5 * 1024 * 1024 + 1)).status_code == 413
        assert _upload(client, headers, b"Invalid calendar file").status_code == 422
        assert _stored_tasks(client, headers) == {}

        mixed = GOOGLE_ICS.replace(b"UID:utc@calendar.test\n", b"")
        response = _upload(client, headers, mixed)
        assert response.status_code == 200, response.text
        assert response.json()["created"] == 3
        assert response.json()["skipped"] == 1
        assert response.json()["warnings"]


def test_export_round_trip_and_excludes_deleted_tasks(tmp_path):
    with _client(tmp_path) as client:
        headers = _auth(client)
        for fixture in (GOOGLE_ICS, APPLE_ICS):
            response = _upload(client, headers, fixture)
            assert response.status_code == 200, response.text
        native = client.post(
            TASKS_URL, headers=headers, json={"title": "Native task", "due_at": "2026-08-01T00:00:00Z"},
        )
        assert native.status_code == 201, native.text
        native_uid = f"{native.json()['id']}@dailyos"
        deleted_id = _stored_tasks(client, headers)["utc@calendar.test"]["id"]
        assert client.delete(f"{TASKS_URL}/{deleted_id}", headers=headers).status_code == 204

        export = client.get(f"{CALENDAR_URL}/export.ics", headers=headers)
        assert export.status_code == 200, export.text
        assert export.headers["content-type"] == "text/calendar; charset=utf-8"
        assert export.headers["content-disposition"] == 'attachment; filename="dailyos.ics"'
        components = _components(export.content)
        assert len(components) == 7
        assert "utc@calendar.test" not in components
        assert components[native_uid].name == "VTODO"
        assert components["all-day@calendar.test"].decoded("DTSTART") == date(2026, 7, 15)
        assert components["all-day@calendar.test"].decoded("DTEND") == date(2026, 7, 18)
        assert components["date-due@calendar.test"].decoded("DUE") == date(2026, 7, 19)
        assert set(components["shanghai@calendar.test"]["RRULE"]["BYDAY"]) == {"MO", "WE"}
        assert components["new-york@calendar.test"]["STATUS"] == "CANCELLED"
        assert components["done@calendar.test"].name == "VTODO"
        assert components["done@calendar.test"]["STATUS"] == "COMPLETED"
        assert components["done@calendar.test"].decoded("COMPLETED") == datetime(2026, 1, 12, 13, 15, tzinfo=UTC)

        report = _upload(client, headers, export.content)
        assert report.status_code == 200, report.text
        assert report.json()["created"] == 0
        assert report.json()["updated"] == 7
        tasks = _stored_tasks(client, headers)
        assert tasks[native_uid]["id"] == native.json()["id"]
        assert _utc_string(tasks["all-day@calendar.test"]["end_at"]) == "2026-07-17T00:00:00+00:00"
        assert _utc_string(tasks["done@calendar.test"]["due_at"]) == "2026-01-12T14:30:00+00:00"


async def _create_second_owner(session_factory):
    async with session_factory.begin() as session:
        user = User(phone_e164="+15555550124")
        session.add(user)
        await session.flush()
        device = DeviceSession(
            user_id=user.id,
            device_name="pytest",
            platform="web",
            refresh_token_hash="test-session",
            family_id=uuid4(),
            expires_at=datetime.now(UTC) + timedelta(hours=1),
        )
        session.add(device)
        await session.flush()
        return user.id, device.id


async def _tokens(session_factory):
    async with session_factory() as session:
        return {
            row.token_hash: row.revoked_at is not None
            for row in (await session.scalars(select(CalendarFeedToken))).all()
        }


def test_feed_lifecycle_scopes_data_and_stores_only_hashes(tmp_path, caplog):
    with _client(tmp_path) as client:
        headers = _auth(client)
        token_url = f"{CALENDAR_URL}/feed-token"
        assert client.get(f"{CALENDAR_URL}/export.ics").status_code == 401
        assert _upload(client, {}, GOOGLE_ICS).status_code == 401
        for method in (client.get, client.post, client.delete):
            assert method(token_url).status_code == 401
        assert client.get(token_url, headers=headers).json() == {"active": False, "created_at": None}

        session_factory = client.app.state.session_factory
        second_user, second_session = client.portal.call(_create_second_owner, session_factory)
        second_token = create_access_token(Request({"type": "http", "app": client.app}), second_user, second_session)
        second_headers = {"Authorization": f"Bearer {second_token}"}
        assert _upload(client, headers, GOOGLE_ICS).json()["created"] == 4
        other_calendar = GOOGLE_ICS.replace(b"Shanghai meeting", b"Other owner's meeting")
        assert _upload(client, second_headers, other_calendar).json()["created"] == 4
        second_export = client.get(f"{CALENDAR_URL}/export.ics", headers=second_headers)
        assert _components(second_export.content)["shanghai@calendar.test"]["SUMMARY"] == "Other owner's meeting"

        create = client.post(token_url, headers=headers)
        assert create.is_success, create.text
        first = create.json()
        assert first["feed_path"] == f"{CALENDAR_URL}/feed/{first['token']}.ics"
        assert client.get(token_url, headers=headers).json() == {"active": True, "created_at": first["created_at"]}
        assert client.get(token_url, headers=second_headers).json() == {"active": False, "created_at": None}
        first_hash = sha256(first["token"].encode()).hexdigest()
        assert client.portal.call(_tokens, session_factory) == {first_hash: False}

        feed = client.get(first["feed_path"])
        assert feed.status_code == 200, feed.text
        assert feed.headers["content-type"] == "text/calendar; charset=utf-8"
        assert feed.headers["cache-control"] == "no-cache"
        assert _components(feed.content)["shanghai@calendar.test"]["SUMMARY"] == "Shanghai meeting"
        access_logger = logging.getLogger("uvicorn.access")
        with caplog.at_level(logging.INFO, logger=access_logger.name):
            access_logger.info(
                '%s - "%s %s HTTP/%s" %d', "127.0.0.1", "GET", first["feed_path"], "1.1", 200,
            )
        assert "[redacted].ics" in caplog.text
        assert first["token"] not in caplog.text
        assert client.post(first["feed_path"], content=GOOGLE_ICS).status_code == 405
        assert client.get(f"{CALENDAR_URL}/feed/invalid.ics").status_code == 404

        rotate = client.post(token_url, headers=headers)
        assert rotate.is_success, rotate.text
        second = rotate.json()
        second_hash = sha256(second["token"].encode()).hexdigest()
        assert second_hash != first_hash
        assert client.portal.call(_tokens, session_factory) == {first_hash: True, second_hash: False}
        assert client.get(first["feed_path"]).status_code == 404
        assert client.get(second["feed_path"]).status_code == 200

        assert client.delete(token_url, headers=headers).status_code == 204
        assert client.get(second["feed_path"]).status_code == 404
        assert client.get(token_url, headers=headers).json() == {"active": False, "created_at": None}
        assert client.portal.call(_tokens, session_factory) == {first_hash: True, second_hash: True}
