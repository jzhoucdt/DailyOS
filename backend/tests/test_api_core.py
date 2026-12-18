from __future__ import annotations

import hashlib

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.core.config import Settings
from app.db.models import Base, SmsOtpCode
from app.db.session import create_db_engine
from app.main import create_app
from app.services.accounts import create_account
from sqlalchemy.ext.asyncio import async_sessionmaker


def _client(tmp_path, **overrides):
    database = tmp_path / "dailyos-core.sqlite3"
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{database.as_posix()}",
        jwt_secret="test-secret-long-enough",
        files_root=tmp_path / "files",
        **overrides,
    )
    engine = create_db_engine(settings.database_url)

    async def create_schema():
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with async_sessionmaker(engine, expire_on_commit=False).begin() as session:
            await create_account(session, username="tester", email="tester@example.test",
                                 password="test-password", phone="+15555550123", is_admin=True)
        await engine.dispose()

    import asyncio

    asyncio.run(create_schema())
    return TestClient(create_app(settings))


def _auth(client: TestClient) -> dict[str, str]:
    response = client.post(
        "/api/v1/auth/login",
        json={"identifier": "tester", "password": "test-password", "device_name": "pytest"},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


@pytest.mark.parametrize("invalid_date", ["tomorrow morning", ""])
def test_task_writes_reject_invalid_datetimes(tmp_path, invalid_date):
    with _client(tmp_path) as client:
        headers = _auth(client)
        tasks_url = "/api/v1/tasks"
        response = client.post(tasks_url, json={"title": "Invalid", "due_at": invalid_date}, headers=headers)
        assert response.status_code == 422
        assert response.json()["detail"] == "Invalid datetime for due_at"
        assert client.get(tasks_url, headers=headers).json() == []

        response = client.post(tasks_url, json={"title": "Original", "due_at": "2026-12-03T09:00:00Z"}, headers=headers)
        assert response.status_code == 201, response.text
        task = response.json()
        task_url = f"{tasks_url}/{task['id']}"
        response = client.patch(task_url, json={"title": "Changed", "due_at": invalid_date}, headers=headers)
        assert response.status_code == 422
        assert response.json()["detail"] == "Invalid datetime for due_at"
        stored = client.get(task_url, headers=headers).json()
        assert {key: stored[key] for key in task} == task


@pytest.mark.parametrize("rule", [{"freq": "daily", "interval": "invalid"}, ["malformed"]])
def test_task_completion_warns_about_invalid_recurrence(tmp_path, caplog, rule):
    with _client(tmp_path) as client:
        headers = _auth(client)
        tasks_url = "/api/v1/tasks"
        created = client.post(tasks_url, json={"title": "Recurring", "rrule_json": rule}, headers=headers)
        assert created.status_code == 201, created.text
        task_id = created.json()["id"]
        response = client.patch(f"{tasks_url}/{task_id}", json={"status": "completed"}, headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["rrule_json"] == rule
        assert response.json()["status"] == "completed"
        assert [task["id"] for task in client.get(tasks_url, headers=headers).json()] == [task_id]
        assert f"task_id={task_id} rrule={rule!r}" in caplog.text


def test_tasks_projects_week_and_habit_checkins(tmp_path):
    with _client(tmp_path) as client:
        headers = _auth(client)
        project = client.post("/api/v1/projects", json={"name": "研究", "color_hex": "#224466"}, headers=headers)
        assert project.status_code == 201, project.text
        tag = client.post("/api/v1/tags", json={"name": "重要", "color_hex": "#CC3300", "opacity": 0.6}, headers=headers)
        assert tag.status_code == 201, tag.text
        task = client.post(
            "/api/v1/tasks",
            json={"title": "写总结", "project_id": project.json()["id"], "tag_ids_json": [tag.json()["id"]], "priority": 2},
            headers=headers,
        )
        assert task.status_code == 201, task.text
        subtask = client.post(f"/api/v1/tasks/{task.json()['id']}/subtasks", json={"title": "整理笔记"}, headers=headers)
        assert subtask.status_code == 201, subtask.text
        comment = client.post(f"/api/v1/tasks/{task.json()['id']}/comments", json={"content": "先列提纲"}, headers=headers)
        assert comment.status_code == 201, comment.text
        details = client.get(f"/api/v1/tasks/{task.json()['id']}", headers=headers).json()
        assert len(details["subtasks"]) == 1
        assert details["comments"][0]["content"] == "先列提纲"

        preference = client.patch("/api/v1/preferences", json={"prefs_json": {"weekColorMode": "priority"}}, headers=headers)
        assert preference.status_code == 200
        week = client.get("/api/v1/calendar/week?start=2026-11-25", headers=headers)
        assert week.status_code == 200, week.text
        assert week.json()["color_mode"] == "priority"
        assert week.json()["tasks"][0]["resolved_color"]
        assert week.json()["days"][0]["lunar"]
        assert {"workday", "workday_mark"} <= week.json()["days"][0].keys()

        habit = client.post("/api/v1/habits", json={"name": "阅读", "frequency_json": {"freq": "daily"}}, headers=headers)
        assert habit.status_code == 201, habit.text
        checkin = client.post(
            f"/api/v1/habits/{habit.json()['id']}/checkins",
            json={"date": "2026-11-29", "timezone": "Asia/Shanghai"},
            headers=headers,
        )
        assert checkin.status_code == 201, checkin.text
        assert checkin.json()["checkin_date"] == "2026-11-29"
        assert client.get(f"/api/v1/habits/{habit.json()['id']}/stats", headers=headers).json()["total_checkins"] == 1


def test_rest_abandon_and_reopen_task(tmp_path):
    with _client(tmp_path) as client:
        headers = _auth(client)
        tasks_url = "/api/v1/tasks"
        due_at = "2026-11-24T09:00:00Z"
        completed_at = "2026-11-24T10:00:00Z"
        task_response = client.post(tasks_url, json={
            "title": "Recurring task", "status": "completed", "completed_at": completed_at,
            "due_at": due_at, "rrule_json": {"freq": "daily", "count": 3},
        }, headers=headers)
        assert task_response.status_code == 201, task_response.text
        task = task_response.json()
        task_url = f"{tasks_url}/{task['id']}"
        assert task["completed_at"] is not None
        other_response = client.post(tasks_url, json={"title": "Open task", "due_at": due_at}, headers=headers)
        assert other_response.status_code == 201, other_response.text
        other_id = other_response.json()["id"]

        pull_url = "/api/v1/sync/pull"
        cursor = client.get(pull_url, headers=headers).json()["latest_seq"]
        response = client.post(f"{task_url}/abandon", headers=headers)
        assert response.status_code == 200, response.text
        abandoned = response.json()
        assert abandoned["status"] == "abandoned"
        assert abandoned["completed_at"] is None
        assert abandoned["version"] == task["version"] + 1

        changes = client.get(pull_url, params={"since_seq": cursor}, headers=headers).json()["changes"]
        assert len(changes) == 1
        assert changes[0]["entity_id"] == task["id"]
        assert changes[0]["op"] == "upsert"
        assert changes[0]["payload"] == abandoned

        for params, expected_ids in (
            ({}, {other_id}),
            ({"status": "todo", "include_completed": True}, {other_id}),
            ({"status": "abandoned"}, {task["id"]}),
            ({"include_completed": True}, {task["id"], other_id}),
        ):
            response = client.get(tasks_url, params=params, headers=headers)
            assert response.status_code == 200, response.text
            assert {row["id"] for row in response.json()} == expected_ids
        week = client.get("/api/v1/calendar/week", params={"start": "2026-11-25"}, headers=headers)
        assert week.status_code == 200, week.text
        assert {row["id"] for row in week.json()["tasks"]} == {other_id}

        for invalid_status in ("discarded", None):
            assert client.patch(task_url, json={"status": invalid_status}, headers=headers).status_code == 422
        response = client.patch(task_url, json={"status": "todo"}, headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["status"] == "todo"
        assert response.json()["completed_at"] is None

        response = client.patch(task_url, json={
            "status": "abandoned", "completed_at": completed_at,
        }, headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["status"] == "abandoned"
        assert response.json()["completed_at"] is None
        assert client.delete(task_url, headers=headers).status_code == 204
        assert client.post(f"{task_url}/abandon", headers=headers).status_code == 404


def test_task_reminder_offsets_default_and_explicit(tmp_path):
    with _client(tmp_path) as client:
        headers = _auth(client)
        due_at = "2026-12-05T09:00:00Z"
        start_at = "2026-12-05T08:00:00Z"

        # 无时间锚点，未传提醒 → []
        no_anchor = client.post("/api/v1/tasks", json={"title": "无锚点任务"}, headers=headers)
        assert no_anchor.status_code == 201, no_anchor.text
        assert no_anchor.json()["reminder_offsets_json"] == []

        # 有 due_at 锚点，未传提醒 → 默认 [0, 5]
        defaulted_due = client.post(
            "/api/v1/tasks", json={"title": "截止提醒", "due_at": due_at}, headers=headers,
        )
        assert defaulted_due.status_code == 201, defaulted_due.text
        assert defaulted_due.json()["reminder_offsets_json"] == [0, 5]

        # 仅有 start_at 锚点，未传提醒 → 默认 [0, 5]
        defaulted_start = client.post(
            "/api/v1/tasks", json={"title": "开始提醒", "start_at": start_at}, headers=headers,
        )
        assert defaulted_start.status_code == 201, defaulted_start.text
        assert defaulted_start.json()["reminder_offsets_json"] == [0, 5]

        # 显式传 [] → []，不叠加默认
        explicit_empty = client.post(
            "/api/v1/tasks",
            json={"title": "显式空提醒", "due_at": due_at, "reminder_offsets_json": []},
            headers=headers,
        )
        assert explicit_empty.status_code == 201, explicit_empty.text
        assert explicit_empty.json()["reminder_offsets_json"] == []

        # 显式传 [10] → [10]，不叠加默认
        explicit_one = client.post(
            "/api/v1/tasks",
            json={"title": "显式单提醒", "due_at": due_at, "reminder_offsets_json": [10]},
            headers=headers,
        )
        assert explicit_one.status_code == 201, explicit_one.text
        assert explicit_one.json()["reminder_offsets_json"] == [10]

        # 已有任务走更新路径：未传提醒不得被打回默认
        kept = client.post(
            "/api/v1/tasks",
            json={"title": "保留原有提醒", "due_at": due_at, "reminder_offsets_json": [15]},
            headers=headers,
        ).json()
        assert kept["reminder_offsets_json"] == [15]
        patched = client.patch(
            f"/api/v1/tasks/{kept['id']}", json={"title": "保留原有提醒改标题"}, headers=headers,
        )
        assert patched.status_code == 200, patched.text
        assert patched.json()["reminder_offsets_json"] == [15]

        # 无锚点创建的空提醒任务，后续补上时间锚点，提醒仍为 []
        empty_task = client.post(
            "/api/v1/tasks", json={"title": "后补时间锚点"}, headers=headers,
        ).json()
        assert empty_task["reminder_offsets_json"] == []
        patched_empty = client.patch(
            f"/api/v1/tasks/{empty_task['id']}", json={"due_at": due_at}, headers=headers,
        )
        assert patched_empty.status_code == 200, patched_empty.text
        assert patched_empty.json()["reminder_offsets_json"] == []


def test_file_upload_is_authenticated(tmp_path):
    with _client(tmp_path) as client:
        headers = _auth(client)
        content = b"DailyOS authenticated file contents"
        uploaded = client.post("/api/v1/files/upload", files={"file": ("notes.txt", content, "text/plain")}, headers=headers)
        assert uploaded.status_code == 200, uploaded.text
        assert uploaded.json()["sha256"] == hashlib.sha256(content).hexdigest()
        downloaded = client.get(f"/api/v1/files/{uploaded.json()['id']}", headers=headers)
        assert downloaded.status_code == 200
        assert downloaded.content == content
        assert client.get(f"/api/v1/files/{uploaded.json()['id']}").status_code == 401


def test_focus_profile_smart_filter_and_release_routes(tmp_path):
    with _client(tmp_path) as client:
        headers = _auth(client)
        profile = client.patch("/api/v1/me", json={"nickname": "JZ"}, headers=headers)
        assert profile.status_code == 200, profile.text
        assert client.get("/api/v1/me", headers=headers).json()["nickname"] == "JZ"

        saved_filter = client.post(
            "/api/v1/smart-filters",
            json={"name": "高优先级", "query_json": {"priority": [2, 3]}},
            headers=headers,
        )
        assert saved_filter.status_code == 201, saved_filter.text
        assert client.get("/api/v1/smart-filters", headers=headers).json()[0]["query_json"] == {"priority": [2, 3]}

        focus = client.post("/api/v1/focus/start", json={"mode": "stopwatch", "note": "deep work"}, headers=headers)
        assert focus.status_code == 201, focus.text
        assert client.post(f"/api/v1/focus/{focus.json()['id']}/pause", headers=headers).status_code == 200
        assert client.post(f"/api/v1/focus/{focus.json()['id']}/resume", headers=headers).status_code == 200
        assert client.post(f"/api/v1/focus/{focus.json()['id']}/log", json={"actual_seconds": 60, "note": "done"}, headers=headers).status_code == 201
        stopped = client.post(f"/api/v1/focus/{focus.json()['id']}/stop", headers=headers)
        assert stopped.status_code == 200, stopped.text
        assert client.get("/api/v1/focus/stats", headers=headers).json()["sessions"] == 1

        release = client.post(
            "/api/v1/releases",
            json={"platform": "windows", "version_name": "1.0.0", "version_code": 1, "changelog": "Initial", "download_url": "https://github.com/jzhoucdt/DailyOS/releases/download/v1.0.0/DailyOS.exe", "sha256": "a" * 64, "signature": "test-signature"},
            headers=headers,
        )
        assert release.status_code == 201, release.text
        latest = client.get("/api/v1/releases/latest?platform=windows")
        assert latest.status_code == 200
        assert latest.json()["version_name"] == "1.0.0"


def test_sms_account_otp_refresh_grace_and_pat(tmp_path, monkeypatch):
    from app.services import aliyun_captcha, aliyun_sms

    captured = {}

    async def fake_send(self, phone, code, template_code=None):
        captured["code"] = code
        captured["phone"] = phone
        return {"Code": "OK"}

    monkeypatch.setattr(aliyun_sms.AliyunSmsClient, "send_sms_verify_code", fake_send)
    with _client(tmp_path, auth_mode="sms") as client:
        denied = client.post("/api/v1/auth/request-code", json={"phone": "+15555550199"})
        allowed = client.post("/api/v1/auth/request-code", json={"phone": "+15555550123"})
        assert denied.status_code == allowed.status_code == 200
        assert denied.json() == allowed.json()
        assert captured["phone"] == "+15555550123"
        assert client.post("/api/v1/auth/request-code", json={"phone": "+15555550123"}).status_code == 429
        session_factory = client.app.state.session_factory

        async def check_otp_hash():
            async with session_factory() as db:
                row = await db.scalar(select(SmsOtpCode).where(SmsOtpCode.phone_e164 == captured["phone"]))
                assert row is not None
                assert row.code_hash == hashlib.sha256(captured["code"].encode()).hexdigest()

        import asyncio

        asyncio.run(check_otp_hash())
        login = client.post("/api/v1/auth/verify-code", json={"phone": "+15555550123", "code": captured["code"]})
        assert login.status_code == 200, login.text
        assert client.post("/api/v1/auth/verify-code", json={"phone": "+15555550123", "code": captured["code"]}).status_code == 400
        original_refresh = login.json()["refresh_token"]
        first = client.post("/api/v1/auth/refresh", json={"refresh_token": original_refresh})
        second = client.post("/api/v1/auth/refresh", json={"refresh_token": original_refresh})
        assert first.status_code == second.status_code == 200
        assert first.json()["refresh_token"] == second.json()["refresh_token"]

        headers = {"Authorization": f"Bearer {first.json()['access_token']}"}
        assert [item["name"] for item in client.get("/api/v1/projects", headers=headers).json()] == [
            "课程", "自主学习", "科研", "家教·工作", "生活", "复盘",
        ]
        created = client.post("/api/v1/auth/pats", json={"name": "desktop", "scopes": ["read", "write"]}, headers=headers)
        assert created.status_code == 201, created.text
        token = created.json()["token"]
        assert token.startswith("dos_pat_")
        assert len(token.split("_")[2]) == 8
        assert len(token.split("_", 3)[3]) == 32
        assert client.get("/api/v1/auth/pats", headers=headers).json()[0]["key_prefix"] == token.split("_")[2]
        from app.core.security import verify_pat

        async def verify_issued_pat():
            async with session_factory() as db:
                assert await verify_pat(token, db) is not None
                assert await verify_pat(token + "x", db) is None

        asyncio.run(verify_issued_pat())
        assert client.delete(f"/api/v1/auth/pats/{created.json()['id']}", headers=headers).status_code == 204
