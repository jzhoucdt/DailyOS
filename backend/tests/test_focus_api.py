from contextlib import asynccontextmanager
from datetime import UTC, datetime
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from fastapi import Depends, FastAPI, Header
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.api.deps import get_current_user
from app.api.v1 import focus, sync, tasks
from app.db.models import Base, User
from app.db.session import create_db_engine, get_session


FOCUS_URL = "/api/v1/focus"
STARTED_AT = "2025-01-01T12:00:00"
ENDED_AT = "2025-01-01T12:02:00"
OWNER_PHONE = "+8613800138000"
OTHER_PHONE = "+8613800138001"


@pytest.fixture
def focus_api():
    @asynccontextmanager
    async def lifespan(app):
        engine = create_db_engine("sqlite+aiosqlite:///:memory:")
        app.state.session_factory = async_sessionmaker(engine, expire_on_commit=False)
        try:
            async with engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)
            async with app.state.session_factory() as db:
                db.add_all([User(phone_e164=OWNER_PHONE), User(phone_e164=OTHER_PHONE)])
                await db.commit()
            yield
        finally:
            await engine.dispose()

    async def current_user(x_test_phone: str = Header(), db: AsyncSession = Depends(get_session)):
        return await db.scalar(select(User).where(User.phone_e164 == x_test_phone))

    app = FastAPI(lifespan=lifespan)
    app.state.ws_hub = AsyncMock()
    app.dependency_overrides[get_current_user] = current_user
    for router in (focus.router, sync.router, tasks.router):
        app.include_router(router, prefix="/api/v1")
    with TestClient(app) as client:
        yield client, {"X-Test-Phone": OWNER_PHONE}


def _start(client, headers, **payload):
    response = client.post(f"{FOCUS_URL}/start", headers=headers, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def _stored_sessions(client, headers):
    response = client.get("/api/v1/sync/snapshot", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["entities"].get("focus_session", [])


@pytest.mark.parametrize(("mode", "planned_minutes"), [("pomodoro", 1), ("stopwatch", 180)])
def test_start_focus_preserves_valid_fields(focus_api, mode, planned_minutes):
    client, headers = focus_api
    task = client.post("/api/v1/tasks", headers=headers, json={"title": "Review notes"})
    assert task.status_code == 201, task.text
    task_id = task.json()["id"]

    session = _start(
        client, headers, id=str(uuid4()), title="Focus", task_id=task_id, mode=mode,
        planned_minutes=planned_minutes, actual_seconds=45, note="Starting with notes",
        started_at=STARTED_AT,
    )

    assert session["status"] == "running"
    assert session["task_id"] == task_id
    assert session["mode"] == mode
    assert session["planned_minutes"] == planned_minutes
    assert session["actual_seconds"] == 45
    assert session["note"] == "Starting with notes"
    assert session["started_at"] == STARTED_AT


@pytest.mark.parametrize("pause", [False, True], ids=["running", "paused"])
def test_start_focus_rejects_existing_active_session(focus_api, pause):
    client, headers = focus_api
    session = _start(client, headers, task_id=None)
    assert session["mode"] == "stopwatch"
    assert session["planned_minutes"] is None
    assert session["actual_seconds"] == 0
    assert session["task_id"] is None
    if pause:
        response = client.post(f"{FOCUS_URL}/{session['id']}/pause", headers=headers)
        assert response.status_code == 200, response.text

    response = client.post(f"{FOCUS_URL}/start", headers=headers, json={"mode": "pomodoro"})
    assert response.status_code == 409, response.text
    assert response.json()["detail"] == "A focus session is already active"
    assert [row["id"] for row in _stored_sessions(client, headers)] == [session["id"]]


@pytest.mark.parametrize(("field", "value"), [
    ("mode", "countdown"),
    ("planned_minutes", 0),
    ("planned_minutes", -5),
    ("planned_minutes", 181),
    ("planned_minutes", 999),
    ("planned_minutes", True),
    ("planned_minutes", 2.5),
    ("actual_seconds", -1),
    ("actual_seconds", 2**31),
    ("actual_seconds", False),
    ("actual_seconds", "60"),
    ("task_id", "not-a-uuid"),
    ("started_at", "not-a-datetime"),
])
def test_start_focus_rejects_invalid_parameters(focus_api, field, value):
    client, headers = focus_api
    response = client.post(f"{FOCUS_URL}/start", headers=headers, json={field: value})
    assert response.status_code in {400, 422}, response.text
    assert _stored_sessions(client, headers) == []


def test_start_focus_rejects_missing_other_user_and_deleted_tasks(focus_api):
    client, headers = focus_api
    other_headers = {"X-Test-Phone": OTHER_PHONE}
    other_task = client.post("/api/v1/tasks", headers=other_headers, json={"title": "Other user's task"})
    assert other_task.status_code == 201, other_task.text

    deleted_task = client.post("/api/v1/tasks", headers=headers, json={"title": "Deleted task"})
    assert deleted_task.status_code == 201, deleted_task.text
    deleted_task_id = deleted_task.json()["id"]
    deleted = client.delete(f"/api/v1/tasks/{deleted_task_id}", headers=headers)
    assert deleted.status_code == 204, deleted.text

    for task_id in (str(uuid4()), other_task.json()["id"], deleted_task_id):
        response = client.post(f"{FOCUS_URL}/start", headers=headers, json={"task_id": task_id})
        assert response.status_code == 404, response.text
        assert response.json()["detail"] == "Task not found"
    assert _stored_sessions(client, headers) == []


def test_stop_running_focus_counts_elapsed_time_and_is_idempotent(focus_api):
    client, headers = focus_api
    session = _start(client, headers, started_at=STARTED_AT, actual_seconds=30)
    stop_url = f"{FOCUS_URL}/{session['id']}/stop"

    response = client.post(
        stop_url, headers=headers, json={"note": "Done", "ended_at": "2025-01-01T07:02:00-05:00"},
    )
    assert response.status_code == 200, response.text
    completed = response.json()
    assert completed["status"] == "completed"
    assert completed["actual_seconds"] == 150
    assert completed["ended_at"] == ENDED_AT
    assert completed["note"] == "Done"
    assert completed["version"] == session["version"] + 1

    repeated = client.post(
        stop_url, headers=headers, json={"note": "Repeated", "ended_at": "2025-01-01T12:03:00"},
    )
    assert repeated.status_code == 200, repeated.text
    assert repeated.json() == completed


def test_stop_running_focus_rejects_duration_overflow(focus_api):
    client, headers = focus_api
    session = _start(client, headers, started_at=STARTED_AT, actual_seconds=2**31 - 1)
    original = _stored_sessions(client, headers)
    response = client.post(f"{FOCUS_URL}/{session['id']}/stop", headers=headers, json={"ended_at": ENDED_AT})
    assert response.status_code in {400, 422}, response.text
    assert _stored_sessions(client, headers) == original


@pytest.mark.parametrize("body", [
    pytest.param({}, id="no-body"),
    pytest.param({"json": {}}, id="empty-object"),
    pytest.param({"content": "null"}, id="json-null"),
    pytest.param({"json": {"note": None, "ended_at": None}}, id="null-fields"),
])
def test_stop_paused_focus_keeps_elapsed_time(focus_api, body):
    client, headers = focus_api
    session = _start(client, headers, actual_seconds=30, note="Original note")
    url = f"{FOCUS_URL}/{session['id']}"
    paused = client.post(f"{url}/pause", headers=headers)
    assert paused.status_code == 200, paused.text

    before = datetime.now(UTC)
    response = client.post(f"{url}/stop", headers={**headers, "Content-Type": "application/json"}, **body)
    assert response.status_code == 200, response.text
    completed = response.json()
    assert completed["status"] == "completed"
    assert completed["actual_seconds"] == paused.json()["actual_seconds"]
    assert completed["note"] == "Original note"
    ended_at = datetime.fromisoformat(completed["ended_at"]).replace(tzinfo=UTC)
    assert before <= ended_at <= datetime.now(UTC)


def test_stop_abandoned_focus_preserves_session(focus_api):
    client, headers = focus_api
    session_id = str(uuid4())
    response = client.post("/api/v1/sync/push", headers=headers, json={"mutations": [{
        "client_mutation_id": str(uuid4()),
        "entity_type": "focus_session",
        "entity_id": session_id,
        "op": "upsert",
        "payload": {
            "mode": "stopwatch", "status": "abandoned", "started_at": STARTED_AT,
            "ended_at": ENDED_AT, "actual_seconds": 120, "note": "Abandoned",
        },
    }]})
    assert response.status_code == 200, response.text
    assert response.json()["results"][0]["status"] == "applied"
    original = _stored_sessions(client, headers)

    response = client.post(f"{FOCUS_URL}/{session_id}/stop", headers=headers, json={"note": "Done"})
    assert response.status_code == 409, response.text
    assert response.json()["detail"] == "Cannot stop an abandoned focus session"
    assert _stored_sessions(client, headers) == original


@pytest.mark.parametrize("payload", [{"note": 7}, {"ended_at": "not-a-datetime"}, []])
def test_stop_focus_rejects_invalid_body(focus_api, payload):
    client, headers = focus_api
    session = _start(client, headers, actual_seconds=30)
    original = _stored_sessions(client, headers)
    response = client.post(f"{FOCUS_URL}/{session['id']}/stop", headers=headers, json=payload)
    assert response.status_code in {400, 422}, response.text
    assert _stored_sessions(client, headers) == original


def test_log_focus_updates_only_supplied_fields(focus_api):
    client, headers = focus_api
    session = _start(client, headers)
    log_url = f"{FOCUS_URL}/{session['id']}/log"

    response = client.post(log_url, headers=headers, json={"actual_seconds": 75, "note": "Reviewed notes"})
    assert response.status_code == 201, response.text
    logged = response.json()
    assert logged["actual_seconds"] == 75
    assert logged["note"] == "Reviewed notes"
    assert logged["version"] == session["version"] + 1

    response = client.post(log_url, headers=headers, json={"note": "Review complete"})
    assert response.status_code == 201, response.text
    assert response.json()["actual_seconds"] == 75
    assert response.json()["note"] == "Review complete"

    response = client.post(log_url, headers=headers, json={"actual_seconds": 0})
    assert response.status_code == 201, response.text
    assert response.json()["actual_seconds"] == 0
    assert response.json()["note"] == "Review complete"

    response = client.post(log_url, headers=headers, json={"note": None})
    assert response.status_code == 201, response.text
    assert response.json()["actual_seconds"] == 0
    assert response.json()["note"] is None


@pytest.mark.parametrize("payload", [
    {"actual_seconds": -1},
    {"actual_seconds": 2**31},
    {"actual_seconds": True},
    {"actual_seconds": 2.5},
    {"actual_seconds": "not-a-number"},
    {"actual_seconds": "60"},
    {"actual_seconds": None},
    {"note": 7},
])
def test_log_focus_rejects_invalid_parameters(focus_api, payload):
    client, headers = focus_api
    session = _start(client, headers, actual_seconds=30, note="Original note")
    original = _stored_sessions(client, headers)
    response = client.post(f"{FOCUS_URL}/{session['id']}/log", headers=headers, json=payload)
    assert response.status_code in {400, 422}, response.text
    assert _stored_sessions(client, headers) == original
