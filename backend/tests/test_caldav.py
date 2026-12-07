from datetime import UTC, datetime
from unittest.mock import AsyncMock
from urllib.parse import unquote
from uuid import UUID, uuid4
from xml.etree import ElementTree as ET

import pytest
from icalendar import Calendar

from app.db.models import User
from app.ws.hub import hub
from test_api_core import _auth, _client


NS = {"d": "DAV:", "c": "urn:ietf:params:xml:ns:caldav", "cs": "http://calendarserver.org/ns/"}
XML_NAMESPACES = 'xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/"'
DAV_ROOT = "/caldav/"
CHALLENGE = 'Basic realm="DailyOS CalDAV"'


def _create_pat(client, headers, **settings):
    response = client.post("/api/v1/auth/pats", headers=headers, json={
        "name": "CalDAV client", "scopes": ["read", "write"], **settings,
    })
    assert response.status_code == 201, response.text
    return response.json()


async def _seed_identifiers(session_factory, owner_id, foreign_id):
    async with session_factory.begin() as session:
        owner = await session.get(User, owner_id)
        owner.email = "owner@example.test"
        session.add(User(id=foreign_id, email="foreign@example.test"))


@pytest.fixture
def caldav(tmp_path):
    with _client(tmp_path) as client:
        headers = _auth(client)
        response = client.get("/api/v1/me", headers=headers)
        assert response.status_code == 200, response.text
        profile = response.json()
        owner_id = UUID(profile["id"])
        foreign_id = uuid4()
        client.portal.call(_seed_identifiers, client.app.state.session_factory, owner_id, foreign_id)
        pat = _create_pat(client, headers)
        yield client, headers, (str(owner_id), pat["token"]), foreign_id, profile


def _path(auth, collection=""):
    home = f"{DAV_ROOT}calendars/{auth[0]}/"
    return f"{home}{collection}/" if collection else home


def _multistatus(response):
    assert response.status_code == 207, response.text
    assert response.headers["content-type"].lower() == "application/xml; charset=utf-8"
    root = ET.fromstring(response.content)
    assert root.tag == "{DAV:}multistatus"
    return root, {
        unquote(entry.findtext("d:href", namespaces=NS)): entry
        for entry in root.findall("d:response", NS)
    }


def _props(entry):
    properties = {}
    for status in entry.findall("d:propstat", NS):
        if " 200 " in status.findtext("d:status", namespaces=NS):
            properties.update((prop.tag, prop) for prop in status.find("d:prop", NS))
    return properties


def _propfind(client, url, auth, properties, *, depth="0", user_agent="pytest"):
    response = client.request(
        "PROPFIND", url, auth=auth,
        headers={"Depth": depth, "User-Agent": user_agent},
        content=f"<d:propfind {XML_NAMESPACES}><d:prop>{properties}</d:prop></d:propfind>",
    )
    return _multistatus(response)[1]


def _report(client, url, auth, report, body):
    return _multistatus(client.request(
        "REPORT", url, auth=auth, headers={"Depth": "1"},
        content=f"<{report} {XML_NAMESPACES}>{body}</{report}>",
    ))


def _sync(client, url, auth, token="", properties="<d:getetag/>"):
    root, entries = _report(
        client, url, auth, "d:sync-collection",
        f"<d:sync-token>{token}</d:sync-token><d:sync-level>1</d:sync-level>"
        f"<d:prop>{properties}</d:prop>",
    )
    next_token = root.findtext("d:sync-token", namespaces=NS)
    assert next_token
    return next_token, entries


def _ics(uid, summary, *, component="VEVENT", dates=None):
    if dates is None:
        dates = "DTSTART:20260713T090000Z\r\nDTEND:20260713T100000Z"
    return (
        f"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//DailyOS Test//CalDAV//EN\r\n"
        f"BEGIN:{component}\r\nUID:{uid}\r\nDTSTAMP:20260701T000000Z\r\n{dates}\r\n"
        f"SUMMARY:{summary}\r\nEND:{component}\r\nEND:VCALENDAR\r\n"
    )


def _put(client, url, auth, data, **headers):
    return client.put(url, auth=auth, content=data, headers={"Content-Type": "text/calendar", **headers})


def _pull(client, headers, since=0):
    response = client.get("/api/v1/sync/pull", headers=headers, params={"since_seq": since})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("user_agent", ["macOS Calendar", "DAVx5", "Thunderbird"])
def test_caldav_discovery(caldav, user_agent):
    client, _, auth, _, _ = caldav
    principal = f"{DAV_ROOT}principals/{auth[0]}/"
    home = _path(auth)
    for method in ("GET", "HEAD", "OPTIONS", "PROPFIND"):
        response = client.request(method, "/.well-known/caldav", follow_redirects=False)
        assert response.status_code == 301
        assert response.headers["location"] == DAV_ROOT

    options = client.options(DAV_ROOT, auth=auth, headers={"User-Agent": user_agent})
    assert options.status_code == 200
    assert options.headers["dav"].split(", ") == ["1", "2", "3", "calendar-access"]
    assert set(options.headers["allow"].split(", ")) == {"OPTIONS", "PROPFIND", "REPORT", "GET", "HEAD", "PUT", "DELETE"}

    root_props = _props(_propfind(client, DAV_ROOT, auth, "<d:current-user-principal/>", user_agent=user_agent)[DAV_ROOT])
    assert root_props["{DAV:}current-user-principal"].findtext("d:href", namespaces=NS) == principal
    principal_props = _props(_propfind(
        client, principal, auth, "<d:principal-URL/><c:calendar-home-set/><d:resourcetype/>", user_agent=user_agent,
    )[principal])
    assert principal_props["{DAV:}principal-URL"].findtext("d:href", namespaces=NS) == principal
    assert principal_props[f"{{{NS['c']}}}calendar-home-set"].findtext("d:href", namespaces=NS) == home
    assert principal_props["{DAV:}resourcetype"].find("d:principal", NS) is not None

    collections = {"events": "VEVENT", "tasks": "VTODO"}
    requested = "<d:displayname/><d:resourcetype/><c:supported-calendar-component-set/><cs:getctag/>"
    homes = _propfind(client, home, auth, requested, depth="1", user_agent=user_agent)
    assert set(homes) == {home, *(_path(auth, name) for name in collections)}
    for name, component in collections.items():
        url = _path(auth, name)
        props = _props(_propfind(
            client, url, auth, requested + "<d:sync-token/><d:current-user-privilege-set/>", user_agent=user_agent,
        )[url])
        assert props["{DAV:}displayname"].text
        assert props["{DAV:}resourcetype"].find("d:collection", NS) is not None
        assert props["{DAV:}resourcetype"].find("c:calendar", NS) is not None
        assert [node.get("name") for node in props[f"{{{NS['c']}}}supported-calendar-component-set"]] == [component]
        assert props[f"{{{NS['cs']}}}getctag"].text
        assert props["{DAV:}sync-token"].text
        privileges = props["{DAV:}current-user-privilege-set"]
        assert privileges.find("d:privilege/d:read", NS) is not None
        assert privileges.find("d:privilege/d:write", NS) is not None


def test_caldav_authentication_and_owner_isolation(caldav):
    client, headers, auth, foreign_id, profile = caldav
    pat = auth[1]
    valid_names = [auth[0], "OWNER@EXAMPLE.TEST", profile["phone_e164"]]
    if profile.get("username"):
        valid_names.append(profile["username"].upper())
    for identifier in valid_names:
        assert client.options(DAV_ROOT, auth=(identifier, pat)).status_code == 200

    revoked = _create_pat(client, headers)
    assert client.delete(f"/api/v1/auth/pats/{revoked['id']}", headers=headers).status_code == 204
    expired = _create_pat(client, headers, expires_at=datetime(2000, 1, 1, tzinfo=UTC).isoformat())
    wrong = pat[:-1] + ("A" if pat[-1] != "A" else "B")
    for credentials in (None, (auth[0], wrong), (auth[0], revoked["token"]), (auth[0], expired["token"]), ("foreign@example.test", pat)):
        response = client.request("PROPFIND", DAV_ROOT, auth=credentials, headers={"Depth": "0"})
        assert response.status_code == 401
        assert response.headers["www-authenticate"] == CHALLENGE

    for url in (
        f"{DAV_ROOT}principals/{foreign_id}/",
        f"{DAV_ROOT}calendars/{foreign_id}/",
        f"{DAV_ROOT}calendars/{foreign_id}/events/",
        f"{DAV_ROOT}calendars/{foreign_id}/tasks/foreign.ics",
    ):
        assert client.request("PROPFIND", url, auth=auth, headers={"Depth": "0"}).status_code == 403


def test_caldav_writes_publish_sync_and_honor_preconditions(caldav, monkeypatch):
    client, headers, auth, _, _ = caldav
    broadcast = AsyncMock()
    monkeypatch.setattr(hub, "broadcast", broadcast)
    start_seq = _pull(client, headers)["latest_seq"]
    collection = _path(auth, "events")
    url = collection + "client-filename.ics"
    first = _ics("stable-calendar-uid", "Created in CalDAV")
    second = _ics("stable-calendar-uid", "Updated in CalDAV")

    assert _put(client, url, auth, first, **{"If-Match": "*"}).status_code == 412
    created = _put(client, url, auth, first, **{"If-None-Match": "*"})
    assert created.status_code == 201, created.text
    etag = created.headers["etag"]
    assert etag.startswith('"') and etag.endswith('"')
    assert _put(client, url, auth, first, **{"If-None-Match": "*"}).status_code == 412
    assert _put(client, url, auth, second, **{"If-Match": '"stale"'}).status_code == 412
    assert _put(client, url, auth, second, **{"If-Match": f"W/{etag}"}).status_code == 412
    assert client.delete(url, auth=auth, headers={"If-Match": '"stale"'}).status_code == 412

    fetched = client.get(url, auth=auth)
    assert fetched.status_code == 200
    assert fetched.headers["content-type"].lower() == "text/calendar; charset=utf-8"
    assert fetched.headers["etag"] == etag
    event = Calendar.from_ical(fetched.content).walk("VEVENT")[0]
    assert str(event["UID"]) == "stable-calendar-uid"
    assert str(event["SUMMARY"]) == "Created in CalDAV"
    head = client.head(url, auth=auth)
    assert head.status_code == 200 and head.content == b""
    assert head.headers["etag"] == etag
    item = _props(_propfind(client, collection, auth, "<d:getetag/><d:getcontenttype/>", depth="1")[url])
    assert item["{DAV:}getetag"].text == etag
    assert item["{DAV:}getcontenttype"].text.startswith("text/calendar")

    created_sync = _pull(client, headers, start_seq)
    change, = created_sync["changes"]
    assert change["op"] == "upsert" and change["entity_type"] == "task"
    assert change["payload"]["ical_uid"] == "stable-calendar-uid"
    assert change["payload"]["ical_component"] == "VEVENT"
    task_id = change["entity_id"]
    assert created_sync["latest_seq"] > start_seq

    updated = _put(client, url, auth, second, **{"If-Match": etag})
    assert updated.status_code == 204, updated.text
    new_etag = updated.headers["etag"]
    assert new_etag != etag
    updated_sync = _pull(client, headers, created_sync["latest_seq"])
    change, = updated_sync["changes"]
    assert change["op"] == "upsert" and change["entity_id"] == task_id
    assert change["payload"]["title"] == "Updated in CalDAV"
    assert updated_sync["latest_seq"] > created_sync["latest_seq"]

    assert client.delete(url, auth=auth, headers={"If-Match": new_etag}).status_code == 204
    assert client.delete(url, auth=auth).status_code == 404
    assert client.get(url, auth=auth).status_code == 404
    deleted_sync = _pull(client, headers, updated_sync["latest_seq"])
    change, = deleted_sync["changes"]
    assert change["op"] == "delete" and change["entity_id"] == task_id
    assert change["payload"]["deleted_at"]
    assert deleted_sync["latest_seq"] > updated_sync["latest_seq"]
    assert [call.args[:2] for call in broadcast.await_args_list] == [(UUID(auth[0]), "sync_available")] * 3
    assert [call.args[2]["latest_seq"] for call in broadcast.await_args_list] == [
        created_sync["latest_seq"], updated_sync["latest_seq"], deleted_sync["latest_seq"],
    ]


def test_caldav_multiget_and_query(caldav):
    client, _, auth, foreign_id, _ = caldav
    events = _path(auth, "events")
    tasks = _path(auth, "tasks")
    event = events + "event.ics"
    missing = events + "missing.ics"
    foreign = f"{DAV_ROOT}calendars/{foreign_id}/events/event.ics"
    todo = tasks + "todo.ics"
    created = _put(client, event, auth, _ics("event", "Morning meeting"))
    assert created.status_code == 201, created.text
    assert _put(client, todo, auth, _ics(
        "todo", "Timed task", component="VTODO", dates="DTSTART:20260713T103000Z\r\nDUE:20260713T110000Z",
    )).status_code == 201

    _, entries = _report(
        client, events, auth, "c:calendar-multiget",
        "<d:prop><d:getetag/><c:calendar-data/></d:prop>"
        + "".join(f"<d:href>{href}</d:href>" for href in (event, missing, foreign)),
    )
    assert set(entries) == {event, missing, foreign}
    for href in (missing, foreign):
        assert " 404 " in entries[href].findtext("d:status", namespaces=NS)
    props = _props(entries[event])
    assert props["{DAV:}getetag"].text == created.headers["etag"]
    assert "SUMMARY:Morning meeting" in props[f"{{{NS['c']}}}calendar-data"].text

    for collection, component, window, expected in (
        (events, "VEVENT", ('20260713T093000Z', '20260713T100000Z'), {event}),
        (events, "VEVENT", ('20260713T100000Z', '20260713T103000Z'), set()),
        (events, "VTODO", ('20260713T080000Z', '20260713T120000Z'), set()),
        (tasks, "VTODO", ('20260713T103000Z', '20260713T120000Z'), {todo}),
        (tasks, "VEVENT", ('20260713T080000Z', '20260713T120000Z'), set()),
    ):
        _, entries = _report(
            client, collection, auth, "c:calendar-query",
            "<d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name='VCALENDAR'>"
            f"<c:comp-filter name='{component}'><c:time-range start='{window[0]}' end='{window[1]}'/>"
            "</c:comp-filter></c:comp-filter></c:filter>",
        )
        assert set(entries) == expected
        for resource in entries.values():
            assert f"BEGIN:{component}" in _props(resource)[f"{{{NS['c']}}}calendar-data"].text


def test_caldav_sync_collection_initial_incremental_and_deleted(caldav):
    client, headers, auth, _, _ = caldav
    events = _path(auth, "events")
    tasks = _path(auth, "tasks")
    deleted_url = events + "deleted.ics"
    deleted = _put(client, deleted_url, auth, _ics("deleted", "Event to delete"))
    assert deleted.status_code == 201
    created = client.post("/api/v1/tasks", headers=headers, json={"title": "Native task"})
    assert created.status_code == 201, created.text
    task_id = created.json()["id"]
    native_name = f"{task_id}@dailyos.ics"
    event_token, entries = _sync(client, events, auth)
    assert set(entries) == {deleted_url}
    assert _props(entries[deleted_url])["{DAV:}getetag"].text == deleted.headers["etag"]
    assert f"{{{NS['c']}}}calendar-data" not in _props(entries[deleted_url])
    task_token, entries = _sync(client, tasks, auth)
    assert set(entries) == {tasks + native_name}

    patched = client.patch(f"/api/v1/tasks/{task_id}", headers=headers, json={
        "title": "Moved to Calendar", "start_at": "2026-07-13T09:00:00Z",
    })
    assert patched.status_code == 200, patched.text
    assert client.delete(deleted_url, auth=auth).status_code == 204
    next_event_token, entries = _sync(client, events, auth, event_token, "<d:getetag/><c:calendar-data/>")
    assert next_event_token != event_token
    assert set(entries) == {events + native_name, deleted_url}
    assert " 404 " in entries[deleted_url].findtext("d:status", namespaces=NS)
    moved = _props(entries[events + native_name])
    assert moved["{DAV:}getetag"].text
    assert "SUMMARY:Moved to Calendar" in moved[f"{{{NS['c']}}}calendar-data"].text
    next_task_token, entries = _sync(client, tasks, auth, task_token)
    assert next_task_token != task_token
    assert set(entries) == {tasks + native_name}
    assert " 404 " in entries[tasks + native_name].findtext("d:status", namespaces=NS)
    assert _sync(client, events, auth, next_event_token) == (next_event_token, {})
    assert set(_sync(client, events, auth)[1]) == {events + native_name}


def test_caldav_rejects_unsafe_and_oversized_xml(caldav):
    client, _, auth, _, _ = caldav
    payload = (
        '<!DOCTYPE d:propfind [<!ENTITY example "expanded">]>'
        '<d:propfind xmlns:d="DAV:"><d:prop><d:displayname>&example;</d:displayname></d:prop></d:propfind>'
    )
    for content in (payload.encode(), payload.encode("utf-16"), b'<propfind xmlns="DAV:">'):
        response = client.request("PROPFIND", DAV_ROOT, auth=auth, content=content, headers={"Depth": "0"})
        assert response.status_code == 400
    response = client.request("PROPFIND", DAV_ROOT, auth=auth, content=b" " * (2 * 1024 * 1024), headers={"Depth": "0"})
    assert response.status_code == 413
