from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from uuid import UUID, uuid4, uuid5

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update

from app.core.config import Settings
from app.db.models import Base, DeviceSession, Habit
from app.db.session import create_db_engine
from app.main import create_app
from app.services.accounts import create_account
from sqlalchemy.ext.asyncio import async_sessionmaker


def _client(tmp_path, **settings_overrides):
    tmp_path.mkdir(parents=True, exist_ok=True)
    database = tmp_path / "dailyos-sync.sqlite3"
    settings = Settings(
        database_url=f"sqlite+aiosqlite:///{database.as_posix()}",
        jwt_secret="test-secret-long-enough",
        files_root=tmp_path / "files",
        **settings_overrides,
    )
    engine = create_db_engine(settings.database_url)

    async def prepare():
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        async with async_sessionmaker(engine, expire_on_commit=False).begin() as session:
            await create_account(session, username="tester", email="tester@example.test",
                                 password="test-password", phone="+15555550123", is_admin=True)
        await engine.dispose()

    import asyncio

    asyncio.run(prepare())
    return TestClient(create_app(settings))


def test_captcha_config_disabled_and_enabled(tmp_path):
    with _client(tmp_path / "disabled") as client:
        response = client.get("/api/v1/auth/captcha/config")
        assert response.status_code == 200
        assert response.json()["auth_mode"] == "password"
        assert response.json()["provider"] == "none"
        assert response.json()["allow_signup"] is False

        config = client.get("/api/v1/auth/config")
        assert config.status_code == 200
        assert config.json() == {
            **response.json(),
            "version": "0.1.15",
            "signup_mode": "closed",
            "announcements": [],
            "needs_setup": False,
        }

    with _client(
        tmp_path / "enabled",
        auth_mode="sms",
        captcha_provider="aliyun",
        aliyun_captcha_prefix="captcha-prefix",
        aliyun_captcha_scene_id="scene-123",
        aliyun_captcha_region="cn",
    ) as client:
        response = client.get("/api/v1/auth/captcha/config")
        assert response.status_code == 200
        assert response.json()["provider"] == "aliyun"
        assert response.json()["scene_id"] == "scene-123"


def test_sms_send_requires_captcha_when_enabled(tmp_path):
    with _client(
        tmp_path,
        auth_mode="sms",
        captcha_provider="aliyun",
        aliyun_captcha_prefix="captcha-prefix",
        aliyun_captcha_scene_id="scene-123",
    ) as client:
        response = client.post("/api/v1/auth/sms/send", json={"phone": "+15555550123"})
        assert response.status_code == 400
        assert response.json()["detail"].startswith("CAPTCHA")


def test_sms_send_rejects_failed_captcha(tmp_path, monkeypatch):
    from app.services import aliyun_captcha, aliyun_sms

    async def verify(self, captcha_verify_param, scene_id=None):
        return False, "Invalid"

    monkeypatch.setattr(aliyun_captcha.AliyunCaptchaClient, "verify", verify)
    with _client(
        tmp_path,
        auth_mode="sms",
        captcha_provider="aliyun",
        aliyun_captcha_prefix="captcha-prefix",
        aliyun_captcha_scene_id="scene-123",
    ) as client:
        response = client.post(
            "/api/v1/auth/sms/send",
            json={"phone": "+15555550123", "captcha_verify_param": "token"},
        )
        assert response.status_code == 403
        assert response.json()["detail"].startswith("CAPTCHA")


def test_sms_send_sends_sms_after_successful_captcha(tmp_path, monkeypatch):
    from app.services import aliyun_captcha, aliyun_sms

    calls = {"captcha": 0, "sms": 0}

    async def verify(self, captcha_verify_param, scene_id=None):
        calls["captcha"] += 1
        return True, "Success"

    async def send_sms(self, phone, code, template_code=None):
        calls["sms"] += 1
        return {"Code": "OK"}

    monkeypatch.setattr(aliyun_captcha.AliyunCaptchaClient, "verify", verify)
    monkeypatch.setattr(aliyun_sms.AliyunSmsClient, "send_sms_verify_code", send_sms)
    with _client(
        tmp_path,
        auth_mode="sms",
        captcha_provider="aliyun",
        aliyun_captcha_prefix="captcha-prefix",
        aliyun_captcha_scene_id="scene-123",
    ) as client:
        response = client.post(
            "/api/v1/auth/sms/send",
            json={"phone": "+15555550123", "captcha_verify_param": "token"},
        )
        assert response.status_code == 200, response.text
        assert calls == {"captcha": 1, "sms": 1}


def test_sms_send_maps_captcha_upstream_error_to_502(tmp_path, monkeypatch):
    from app.services import aliyun_captcha, aliyun_sms

    async def verify(self, captcha_verify_param, scene_id=None):
        raise RuntimeError("upstream unavailable")

    monkeypatch.setattr(aliyun_captcha.AliyunCaptchaClient, "verify", verify)
    with _client(
        tmp_path,
        auth_mode="sms",
        captcha_provider="aliyun",
        aliyun_captcha_prefix="captcha-prefix",
        aliyun_captcha_scene_id="scene-123",
    ) as client:
        response = client.post(
            "/api/v1/auth/sms/send",
            json={"phone": "+15555550123", "captcha_verify_param": "token"},
        )
        assert response.status_code == 502
        assert response.json()["detail"].startswith("CAPTCHA")


def _login(client: TestClient, **details):
    response = client.post(
        "/api/v1/auth/login",
        json={"identifier": "tester", "password": "test-password", **details},
    )
    assert response.status_code == 200, response.text
    result = response.json()
    return result, {"Authorization": f"Bearer {result['access_token']}"}


def test_login_replaces_client_session_after_rotation(tmp_path):
    client_id = str(uuid4())
    with _client(tmp_path, allow_signup=True) as client:
        metadata = {"client_id": client_id, "device_name": "DailyOS Web", "platform": "web"}
        signup = client.post("/api/v1/auth/signup", json={
            "username": "another", "password": "test-password", **metadata,
        })
        assert signup.status_code == 201, signup.text
        assert set(signup.json()) == {
            "id", "phone", "nickname", "username", "email", "is_admin", "is_active",
        }
        first, _ = _login(client, identifier="another", **metadata)
        rotated = client.post("/api/v1/auth/refresh", json={"refresh_token": first["refresh_token"]})
        assert rotated.status_code == 200, rotated.text

        latest, headers = _login(client, identifier="another", client_id=client_id, device_name="DailyOS Web (Firefox)")
        sessions = client.get("/api/v1/auth/sessions", headers=headers)
        assert sessions.status_code == 200
        assert [(row["id"], row["device_name"]) for row in sessions.json()] == [
            (latest["session_id"], "DailyOS Web (Firefox)"),
        ]
        for replaced in (first, rotated.json()):
            old_headers = {"Authorization": f"Bearer {replaced['access_token']}"}
            assert client.get("/api/v1/auth/sessions", headers=old_headers).status_code == 401
            assert client.post("/api/v1/auth/refresh", json={
                "refresh_token": replaced["refresh_token"],
            }).status_code == 401
        assert client.post("/api/v1/auth/refresh", json={
            "refresh_token": latest["refresh_token"],
        }).status_code == 200


def test_login_without_client_id_keeps_independent_sessions(tmp_path):
    with _client(tmp_path) as client:
        cli, cli_headers = _login(client, device_name="DailyOS CLI")
        other, headers = _login(client, device_name="DailyOS CLI")
        sessions = client.get("/api/v1/auth/sessions", headers=headers)
        assert sessions.status_code == 200
        assert {row["id"] for row in sessions.json()} == {cli["session_id"], other["session_id"]}
        assert client.get("/api/v1/auth/sessions", headers=cli_headers).status_code == 200


def test_revoke_other_sessions_preserves_calling_device_and_other_users(tmp_path):
    revoke_url = "/api/v1/auth/sessions/revoke-others"
    sessions_url = "/api/v1/auth/sessions"
    refresh_url = "/api/v1/auth/refresh"
    client_id = str(uuid4())
    with _client(tmp_path, allow_signup=True) as client:
        current, current_headers = _login(client, client_id=client_id)
        other, other_headers = _login(client)
        assert client.post("/api/v1/auth/signup", json={
            "username": "another", "password": "test-password",
        }).status_code == 201
        _, different_user_headers = _login(client, identifier="another", client_id=client_id)
        rotate_current = client.post(refresh_url, json={"refresh_token": current["refresh_token"]})
        rotate_other = client.post(refresh_url, json={"refresh_token": other["refresh_token"]})
        assert rotate_current.status_code == rotate_other.status_code == 200

        assert client.post(revoke_url).status_code == 401
        revoked = client.post(revoke_url, headers=current_headers)
        assert revoked.status_code == 200
        assert revoked.json() == {"revoked_count": 1}
        assert client.post(revoke_url, headers=current_headers).json() == {"revoked_count": 0}

        active = client.get(sessions_url, headers=current_headers)
        assert active.status_code == 200
        assert [row["id"] for row in active.json()] == [rotate_current.json()["session_id"]]
        assert client.get(sessions_url, headers=different_user_headers).status_code == 200
        assert client.get(sessions_url, headers=other_headers).status_code == 401
        assert client.post(refresh_url, json={"refresh_token": rotate_other.json()["refresh_token"]}).status_code == 401
        assert client.post(refresh_url, json={"refresh_token": rotate_current.json()["refresh_token"]}).status_code == 200


def test_custom_theme_is_authenticated_and_uses_last_write_wins(tmp_path):
    theme_url = "/api/v1/auth/theme"
    original = {
        "custom_theme": {"version": 1, "light": {"accent": "#112233"}, "dark": {"canvas": "#222222"}},
        "updated_at": "2026-12-01T10:00:00Z",
    }
    newer = {
        "custom_theme": {"version": 1, "light": {}, "dark": {"accent": "#445566"}},
        "updated_at": "2026-12-01T11:00:00Z",
    }
    reset = {"custom_theme": None, "updated_at": "2026-12-01T12:00:00Z"}

    with _client(tmp_path) as client:
        _, first = _login(client)
        _, second = _login(client)
        assert client.get(theme_url).status_code == 401
        assert client.put(theme_url, json=original).status_code == 401
        assert client.get(theme_url, headers=first).json() == {"custom_theme": None, "updated_at": None}
        for invalid in (
            {**original, "updated_at": "2026-12-01T10:00:00"},
            {**original, "custom_theme": {"light": {"accent": "red"}, "dark": {}}},
        ):
            assert client.put(theme_url, headers=first, json=invalid).status_code == 422

        created = client.put(theme_url, headers=first, json=original)
        assert created.status_code == 200, created.text
        assert created.json() == original
        assert client.get(theme_url, headers=second).json() == original
        changed = client.put(theme_url, headers=second, json={**newer, "updated_at": "2026-12-01T12:00:00+01:00"})
        assert changed.json() == newer
        assert client.put(theme_url, headers=first, json=original).json() == newer
        assert client.put(theme_url, headers=first, json={**original, "updated_at": newer["updated_at"]}).json() == newer

        profile = client.get("/api/v1/me", headers=first).json()
        assert profile["custom_theme"] == newer["custom_theme"]
        assert datetime.fromisoformat(profile["custom_theme_updated_at"]) == datetime.fromisoformat(newer["updated_at"])
        snapshot = client.get("/api/v1/sync/snapshot", headers=first).json()
        assert snapshot["entities"]["user_profile"] == [profile]
        assert client.put(theme_url, headers=first, json=reset).json() == reset

    with TestClient(create_app(Settings(
        database_url=f"sqlite+aiosqlite:///{(tmp_path / 'dailyos-sync.sqlite3').as_posix()}",
        jwt_secret="test-secret-long-enough",
        files_root=tmp_path / "files",
    ))) as client:
        _, headers = _login(client)
        assert client.get(theme_url, headers=headers).json() == reset
        assert client.put(theme_url, headers=headers, json=newer).json() == reset


def test_password_signup_disabled_and_email_login(tmp_path):
    with _client(tmp_path) as client:
        assert client.post("/api/v1/auth/signup", json={
            "username": "another", "password": "strong-password",
        }).status_code == 403
        assert client.post("/api/v1/auth/login", json={
            "identifier": "tester", "password": "wrong-password",
        }).status_code == 401
        result = client.post("/api/v1/auth/login", json={
            "identifier": " TESTER@EXAMPLE.TEST ", "password": "test-password",
        })
        assert result.status_code == 200, result.text
        assert result.json()["user"]["is_admin"] is True
        assert client.post("/api/v1/auth/sms/send", json={"phone": "+15555550123"}).status_code == 404


def test_mutation_id_and_release_access_are_isolated_by_account(tmp_path):
    with _client(tmp_path, allow_signup=True) as client:
        _, admin = _login(client)
        signup = client.post("/api/v1/auth/signup", json={
            "username": "second-user", "email": "second@example.test", "password": "second-password",
            "is_admin": True,
        })
        assert signup.status_code == 201, signup.text
        login = client.post("/api/v1/auth/login", json={
            "identifier": "second@example.test", "password": "second-password",
        }).json()
        assert login["user"]["phone"] is None
        assert login["user"]["is_admin"] is False
        regular = {"Authorization": f"Bearer {login['access_token']}"}
        assert client.post("/api/v1/releases", json={}, headers=regular).status_code == 403

        shared_mutation_id = str(uuid4())
        for name, headers in [("Admin task", admin), ("Regular task", regular)]:
            mutation = {"client_mutation_id": shared_mutation_id, "entity_id": str(uuid4()),
                        "entity_type": "task", "op": "upsert", "payload": {"title": name}}
            first = client.post("/api/v1/sync/push", json={"mutations": [mutation]}, headers=headers)
            assert first.status_code == 200, first.text
            assert first.json()["results"][0]["status"] == "applied", first.text
            retry = client.post("/api/v1/sync/push", json={"mutations": [mutation]}, headers=headers)
            assert retry.json() == first.json()
            tasks = client.get("/api/v1/tasks", headers=headers).json()
            assert [task["title"] for task in tasks] == [name]


def test_sync_abandoned_tasks_clear_completion_and_skip_recurrence(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        pull_url = "/api/v1/sync/pull"
        cursor = client.get(pull_url, headers=headers).json()["latest_seq"]
        completed_at = "2026-11-24T10:00:00Z"
        task_response = client.post("/api/v1/tasks", json={
            "title": "Previously completed", "status": "completed", "completed_at": completed_at,
            "due_at": "2026-11-24T09:00:00Z", "rrule_json": {"freq": "daily", "count": 3},
        }, headers=headers)
        assert task_response.status_code == 201, task_response.text
        task = task_response.json()
        cursor = client.get(pull_url, params={"since_seq": cursor}, headers=headers).json()["latest_seq"]
        new_id = str(uuid4())
        mutations = [
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "task",
                "entity_id": task["id"],
                "op": "upsert",
                "base_version": task["version"],
                "payload": {"status": "abandoned"},
            },
            {
                "client_mutation_id": str(uuid4()),
                "entity_type": "task",
                "entity_id": new_id,
                "op": "upsert",
                "base_version": 0,
                "payload": {
                    "title": "New abandoned task", "status": "abandoned", "completed_at": completed_at,
                    "due_at": "2026-11-24T09:00:00Z", "rrule_json": {"freq": "daily", "count": 3},
                },
            },
        ]
        push_url = "/api/v1/sync/push"
        response = client.post(push_url, json={"mutations": mutations}, headers=headers)
        assert response.status_code == 200, response.text
        results = response.json()["results"]
        assert [result["status"] for result in results] == ["applied", "applied"]
        assert [result["version"] for result in results] == [task["version"] + 1, 1]
        for result in results:
            assert result["entity"]["status"] == "abandoned"
            assert result["entity"]["completed_at"] is None
        assert client.post(push_url, json={"mutations": mutations}, headers=headers).json()["results"] == results

        pulled = client.get(pull_url, params={"since_seq": cursor}, headers=headers)
        assert pulled.status_code == 200, pulled.text
        changes = pulled.json()["changes"]
        assert [change["entity_id"] for change in changes] == [task["id"], new_id]
        assert [change["payload"] for change in changes] == [result["entity"] for result in results]


def test_sync_applies_offline_edits_after_creation_in_the_same_batch(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        push_url = "/api/v1/sync/push"
        task_id = str(uuid4())
        task_upsert = {"entity_type": "task", "entity_id": task_id, "op": "upsert"}
        start_at = "2026-11-30T09:00:00"
        mutations = [
            {
                **task_upsert,
                "client_mutation_id": str(uuid4()),
                "base_version": None,
                "payload": {"title": "Offline task"},
            },
            {
                **task_upsert,
                "client_mutation_id": str(uuid4()),
                "base_version": 0,
                "payload": {"start_at": start_at},
            },
            {
                **task_upsert,
                "client_mutation_id": str(uuid4()),
                "base_version": None,
                "payload": {"title": "Edited offline"},
            },
        ]
        response = client.post(push_url, json={"mutations": mutations}, headers=headers)
        assert response.status_code == 200, response.text
        results = response.json()["results"]
        assert [result["status"] for result in results] == ["applied", "applied", "applied"]
        assert [result["version"] for result in results] == [1, 2, 3]
        assert results[-1]["entity"]["start_at"] == start_at
        assert results[-1]["entity"]["title"] == "Edited offline"

        stale_edit = {**mutations[1], "client_mutation_id": str(uuid4())}
        retry = client.post(push_url, json={"mutations": [*mutations, stale_edit]}, headers=headers)
        assert retry.status_code == 200, retry.text
        retry_results = retry.json()["results"]
        assert retry_results[:-1] == results
        assert retry_results[-1]["status"] == "applied"
        assert retry_results[-1]["version"] == 4
        assert retry_results[-1]["entity"]["title"] == "Edited offline"
        assert retry_results[-1]["entity"]["start_at"] == start_at


def test_sync_task_reminder_offsets_default_on_insert_only(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        push_url = "/api/v1/sync/push"
        due_at = "2026-12-05T09:00:00+00:00"

        def push(payload, entity_id=None, base_version=None):
            mutation = {
                "client_mutation_id": str(uuid4()), "entity_type": "task",
                "entity_id": entity_id or str(uuid4()), "op": "upsert",
                "base_version": base_version, "payload": payload,
            }
            response = client.post(push_url, json={"mutations": [mutation]}, headers=headers)
            assert response.status_code == 200, response.text
            result = response.json()["results"][0]
            assert result["status"] == "applied", result
            return result["entity"]

        # 新建 + 有锚点 + 未传提醒 → 默认 [0, 5]
        defaulted = push({"title": "默认提醒", "due_at": due_at})
        assert defaulted["reminder_offsets_json"] == [0, 5]

        # 新建 + 无锚点 + 未传提醒 → []
        no_anchor = push({"title": "无锚点任务"})
        assert no_anchor["reminder_offsets_json"] == []

        # 新建 + 显式 [] → []，不叠加默认
        explicit_empty = push({"title": "显式空提醒", "due_at": due_at, "reminder_offsets_json": []})
        assert explicit_empty["reminder_offsets_json"] == []

        # 新建 + 显式 [10] → [10]，不叠加默认
        explicit_one = push({"title": "显式单提醒", "due_at": due_at, "reminder_offsets_json": [10]})
        assert explicit_one["reminder_offsets_json"] == [10]

        # 已有任务打补丁：未传提醒不注入默认，原有提醒保留
        patched_default = push(
            {"title": "默认提醒改标题"}, entity_id=defaulted["id"], base_version=defaulted["version"],
        )
        assert patched_default["reminder_offsets_json"] == [0, 5]

        kept = push({"title": "保留提醒", "due_at": due_at, "reminder_offsets_json": [15]})
        patched_kept = push(
            {"title": "保留提醒改标题"}, entity_id=kept["id"], base_version=kept["version"],
        )
        assert patched_kept["reminder_offsets_json"] == [15]

        # 无锚点创建的空提醒任务，后续补丁补上时间锚点，提醒仍为 []
        patched_empty = push(
            {"due_at": due_at}, entity_id=no_anchor["id"], base_version=no_anchor["version"],
        )
        assert patched_empty["reminder_offsets_json"] == []


def test_sync_push_pull_idempotency_conflict_and_tombstone(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        initial_pull = client.get("/api/v1/sync/pull?since_seq=0", headers=headers).json()
        assert [change["payload"]["name"] for change in initial_pull["changes"]] == [
            "课程", "自主学习", "科研", "家教·工作", "生活", "复盘",
        ]
        _, second_headers = _login(client)
        assert client.get("/api/v1/sync/pull?since_seq=0", headers=second_headers).json() == initial_pull
        initial_cursor = initial_pull["latest_seq"]
        project_id = str(uuid4())
        mutation_id = str(uuid4())
        mutation = {
            "client_mutation_id": mutation_id,
            "entity_type": "project",
            "entity_id": project_id,
            "op": "upsert",
            "base_version": 0,
            "payload": {"name": "首次离线项目", "is_folder": True, "color_hex": "#123456"},
        }
        pushed = client.post("/api/v1/sync/push", json={"mutations": [mutation]}, headers=headers)
        assert pushed.status_code == 200, pushed.text
        result = pushed.json()["results"][0]
        assert result["status"] == "applied"
        replay = client.post("/api/v1/sync/push", json={"mutations": [mutation]}, headers=headers)
        assert replay.json()["results"][0] == result

        conflict = {
            "client_mutation_id": str(uuid4()),
            "entity_type": "project",
            "entity_id": project_id,
            "op": "upsert",
            "base_version": 0,
            "payload": {"name": "过期客户端修改"},
        }
        stale_result = client.post("/api/v1/sync/push", json={"mutations": [conflict]}, headers=headers).json()["results"][0]
        assert stale_result["status"] == "applied"
        assert stale_result["version"] == 2
        assert stale_result["entity"]["name"] == "过期客户端修改"

        deletion = {
            "client_mutation_id": str(uuid4()),
            "entity_type": "project",
            "entity_id": project_id,
            "op": "delete",
            "base_version": 1,
            "payload": {},
        }
        deleted = client.post("/api/v1/sync/push", json={"mutations": [deletion]}, headers=headers).json()["results"][0]
        assert deleted["status"] == "applied"
        restore_without_flag = {
            "client_mutation_id": str(uuid4()),
            "entity_type": "project",
            "entity_id": project_id,
            "op": "upsert",
            "base_version": deleted["version"],
            "payload": {"name": "被墓碑保护"},
        }
        tombstone = client.post("/api/v1/sync/push", json={"mutations": [restore_without_flag]}, headers=headers).json()["results"][0]
        assert tombstone["status"] == "conflict"
        assert tombstone["reason"] == "deleted"

        second_entity = {
            "client_mutation_id": str(uuid4()),
            "entity_type": "project",
            "entity_id": str(uuid4()),
            "op": "upsert",
            "base_version": 0,
            "payload": {"name": "第二个项目"},
        }
        assert client.post("/api/v1/sync/push", json={"mutations": [second_entity]}, headers=headers).json()["results"][0]["status"] == "applied"

        pull = client.get(f"/api/v1/sync/pull?since_seq={initial_cursor}&limit=3", headers=headers)
        assert pull.status_code == 200, pull.text
        assert len(pull.json()["changes"]) == 3
        delete_changes = [change for change in pull.json()["changes"] if change["op"] == "delete"]
        assert delete_changes
        assert isinstance(delete_changes[0].get("deleted_at"), str) and delete_changes[0]["deleted_at"]
        assert pull.json()["has_more"] is True
        next_pull = client.get(f"/api/v1/sync/pull?since_seq={pull.json()['latest_seq']}", headers=headers)
        assert len(next_pull.json()["changes"]) == 1
        snapshot = client.get("/api/v1/sync/snapshot", headers=headers)
        assert snapshot.status_code == 200
        assert "project" in snapshot.json()["entities"]
        active_ids = {row["id"] for row in snapshot.json()["entities"]["project"]}
        assert project_id not in active_ids
        assert second_entity["entity_id"] in active_ids
        client.app.state.sync_compaction_floor = 10
        stale_pull = client.get("/api/v1/sync/pull?since_seq=2", headers=headers)
        assert stale_pull.status_code == 410
        assert stale_pull.json()["detail"] == "resync_required"


def test_sync_tombstones_a_physically_missing_habit_with_active_history(tmp_path):
    import asyncio

    with _client(tmp_path) as client:
        _, headers = _login(client)
        habit_id = uuid4()
        mutation = {
            "client_mutation_id": str(uuid4()), "entity_type": "habits",
            "entity_id": str(habit_id), "op": "upsert",
            "payload": {"name": "Walk", "frequency_json": {"type": "daily"}},
        }

        def push(*mutations):
            response = client.post("/api/v1/sync/push", json={"mutations": mutations}, headers=headers)
            assert response.status_code == 200, response.text
            return response.json()["results"]

        created, = push(mutation)

        async def remove_habit_row():
            engine = create_db_engine(f"sqlite+aiosqlite:///{(tmp_path / 'dailyos-sync.sqlite3').as_posix()}")
            async with engine.begin() as connection:
                await connection.execute(delete(Habit).where(Habit.id == habit_id))
            await engine.dispose()

        asyncio.run(remove_habit_row())
        removal = {**mutation, "client_mutation_id": str(uuid4()), "entity_type": "habit",
                   "op": "delete", "base_version": created["version"], "payload": {}}
        unknown = {**removal, "client_mutation_id": str(uuid4()), "entity_id": str(uuid4())}
        removed, missing = push(removal, unknown)
        assert removed["status"] == "applied"
        assert removed["version"] == created["version"] + 1
        assert missing["status"] == "not_found"
        assert push(removal) == [removed]
        assert push({**removal, "client_mutation_id": str(uuid4())})[0]["status"] == "not_found"
        changes = client.get(f"/api/v1/sync/pull?since_seq={created['seq']}", headers=headers).json()["changes"]
        tombstone, = changes
        assert (tombstone["entity_id"], tombstone["op"], tombstone["version"]) == (
            str(habit_id), "delete", removed["version"],
        )
        assert tombstone["payload"]["deleted_at"] == removed["deleted_at"]


def test_sync_rejects_invalid_missing_and_deleted_habit_checkins_without_rolling_back(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)

        def mutation(entity_type, entity_id, payload, op="upsert"):
            return {"client_mutation_id": str(uuid4()), "entity_type": entity_type,
                    "entity_id": str(entity_id), "op": op, "payload": payload}

        def push(*mutations):
            response = client.post("/api/v1/sync/push", json={"mutations": mutations}, headers=headers)
            assert response.status_code == 200, response.text
            return response.json()["results"]

        deleted_id, active_id = uuid4(), uuid4()
        habit = {"name": "Walk", "frequency_json": {"type": "daily"}}
        assert push(mutation("habit", deleted_id, habit))[0]["status"] == "applied"
        assert push(mutation("habit", deleted_id, {}, op="delete"))[0]["status"] == "applied"

        def checkin(parent):
            return mutation("habit_checkin", uuid4(), {"habit_id": str(parent),
                            "checkin_date": "2026-12-01", "timezone": "Asia/Shanghai"})

        missing, deleted, valid = checkin(uuid4()), checkin(deleted_id), checkin(active_id)
        malformed = checkin("not-a-uuid")
        results = push(malformed, missing, mutation("habit", active_id, habit), deleted, valid)
        assert [result["status"] for result in results] == ["rejected", "rejected", "applied", "rejected", "applied"]
        assert results[0]["error"] == "Habit checkin has an invalid habit_id"
        assert results[1]["error"] == results[3]["error"] == "Habit checkin requires an active habit"
        assert push(malformed, missing, deleted) == [results[0], results[1], results[3]]
        snapshot = client.get("/api/v1/sync/snapshot", headers=headers).json()["entities"]
        assert [row["id"] for row in snapshot["habit_checkin"]] == [valid["entity_id"]]


def test_sync_rejects_dirty_tag_and_commits_valid_task(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        dirty_tag = {
            "client_mutation_id": str(uuid4()), "entity_type": "tag",
            "entity_id": str(uuid4()), "op": "upsert", "base_version": 0,
            "payload": {"name": None},
        }
        task = {
            "client_mutation_id": str(uuid4()), "entity_type": "task",
            "entity_id": str(uuid4()), "op": "upsert", "base_version": 0,
            "payload": {"title": "Task from the same batch"},
        }
        batch = {"mutations": [dirty_tag, task]}
        response = client.post("/api/v1/sync/push", headers=headers, json=batch)
        assert response.status_code == 200, response.text
        tag_result, task_result = response.json()["results"]
        assert tag_result == {
            "client_mutation_id": dirty_tag["client_mutation_id"],
            "status": "rejected",
            "error": "Tag name is required",
        }
        assert task_result["status"] == "applied"

        snapshot = client.get("/api/v1/sync/snapshot", headers=headers)
        assert snapshot.status_code == 200, snapshot.text
        entities = snapshot.json()["entities"]
        assert all(tag["id"] != dirty_tag["entity_id"] for tag in entities["tag"])
        assert any(
            row["id"] == task["entity_id"] and row["title"] == task["payload"]["title"]
            for row in entities["task"]
        )

        replay = client.post("/api/v1/sync/push", headers=headers, json=batch)
        assert replay.status_code == 200, replay.text
        assert replay.json() == response.json()


def test_sync_rejects_invalid_tag_id_without_overwriting_task_tags(tmp_path, caplog):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        tag = client.post("/api/v1/tags", json={"name": "Keep"}, headers=headers).json()
        task = client.post("/api/v1/tasks", json={"title": "Keep tags", "tag_ids_json": [tag["id"]]}, headers=headers).json()
        invalid = {
            "client_mutation_id": str(uuid4()), "entity_type": "task",
            "entity_id": task["id"], "op": "upsert", "base_version": task["version"],
            "payload": {"tag_ids_json": ["not-a-uuid"]},
        }
        batch = {"mutations": [invalid]}
        push_url = "/api/v1/sync/push"
        response = client.post(push_url, json=batch, headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["results"] == [{
            "client_mutation_id": invalid["client_mutation_id"], "status": "rejected",
            "error": "Task has an invalid tag_id",
        }]
        assert f"tag_id='not-a-uuid' for task_id={task['id']}" in caplog.text
        assert client.post(push_url, json=batch, headers=headers).json() == response.json()
        stored = client.get(f"/api/v1/tasks/{task['id']}", headers=headers).json()
        assert stored["tag_ids_json"] == [tag["id"]]
        assert stored["version"] == task["version"]


def test_sync_duplicate_tag_uuid_is_remapped_for_tasks(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        push_url = "/api/v1/sync/push"
        pull_url = "/api/v1/sync/pull"
        canonical_tag_id = str(uuid4())
        first_tag = {
            "client_mutation_id": str(uuid4()), "entity_type": "tag",
            "entity_id": canonical_tag_id, "op": "upsert", "base_version": 0,
            "payload": {"name": "Sync collision regression", "color_hex": "#4772FA"},
        }
        created = client.post(push_url, headers=headers, json={"mutations": [first_tag]})
        assert created.status_code == 200, created.text
        cursor = client.get(pull_url, headers=headers).json()["latest_seq"]

        duplicate_tag_id = str(uuid4())
        duplicate_tag = {
            "client_mutation_id": str(uuid4()), "entity_type": "tag",
            "entity_id": duplicate_tag_id, "op": "upsert", "base_version": 0,
            "payload": {"name": "Sync collision regression", "color_hex": "#CC3300"},
        }
        task = {
            "client_mutation_id": str(uuid4()), "entity_type": "task",
            "entity_id": str(uuid4()), "op": "upsert", "base_version": 0,
            "payload": {
                "title": "Task with remapped tag",
                "tag_ids_json": [
                    duplicate_tag_id, str(uuid4()), canonical_tag_id, duplicate_tag_id,
                ],
            },
        }
        response = client.post(push_url, headers=headers, json={"mutations": [duplicate_tag, task]})
        assert response.status_code == 200, response.text
        duplicate_result, task_result = response.json()["results"]
        assert duplicate_result["status"] == task_result["status"] == "applied"
        assert duplicate_result["canonical_entity_id"] == canonical_tag_id
        assert duplicate_result["entity"]["id"] == canonical_tag_id
        assert task_result["entity"]["tag_ids_json"] == [canonical_tag_id]

        snapshot = client.get("/api/v1/sync/snapshot", headers=headers).json()
        matching_tags = [
            row for row in snapshot["entities"]["tag"]
            if row["name"] == "Sync collision regression"
        ]
        assert [row["id"] for row in matching_tags] == [canonical_tag_id]
        pulled = client.get(pull_url, params={"since_seq": cursor}, headers=headers)
        assert pulled.status_code == 200, pulled.text
        assert any(change["entity_id"] == canonical_tag_id for change in pulled.json()["changes"])
        assert any(change["entity_id"] == task["entity_id"] for change in pulled.json()["changes"])


def test_refresh_reuse_after_grace_revokes_family_and_kick_revokes_access(tmp_path):
    with _client(tmp_path) as client:
        login, headers = _login(client)
        original = login["refresh_token"]
        rotated = client.post("/api/v1/auth/refresh", json={"refresh_token": original})
        assert rotated.status_code == 200
        session_factory = client.app.state.session_factory

        async def age_source_session():
            async with session_factory() as db:
                row = await db.scalar(select(DeviceSession).where(DeviceSession.id == UUID(login["session_id"])))
                assert row is not None
                row.used_at = datetime.now(UTC) - timedelta(seconds=15)
                await db.commit()

        import asyncio

        asyncio.run(age_source_session())
        reuse = client.post("/api/v1/auth/refresh", json={"refresh_token": original})
        assert reuse.status_code == 401
        sessions = client.get("/api/v1/auth/sessions", headers=headers)
        assert sessions.status_code == 401  # the old access JWT references the revoked source session
        assert client.get("/api/v1/me", headers={"Authorization": f"Bearer {rotated.json()['access_token']}"}).status_code == 401

    with _client(tmp_path / "kick") as client:
        login, headers = _login(client)
        rotated = client.post("/api/v1/auth/refresh", json={"refresh_token": login["refresh_token"]}).json()
        sessions = client.get("/api/v1/auth/sessions", headers=headers)
        assert sessions.status_code == 200
        assert [row["id"] for row in sessions.json()] == [rotated["session_id"]]
        kicked = client.delete(f"/api/v1/auth/sessions/{login['session_id']}", headers=headers)
        assert kicked.status_code == 204
        assert client.get("/api/v1/me", headers=headers).status_code == 401
        assert client.post("/api/v1/auth/refresh", json={"refresh_token": rotated["refresh_token"]}).status_code == 401


@pytest.mark.parametrize(("schedule", "next_schedule"), [
    (
        {"start_at": "2026-12-01T21:15:00", "end_at": "2026-12-01T22:05:00", "due_at": "2026-12-01T22:05:00"},
        {"start_at": "2026-12-02T21:15:00+00:00", "end_at": "2026-12-02T22:05:00+00:00", "due_at": "2026-12-02T22:05:00+00:00"},
    ),
    (
        {"start_at": "2026-12-01T23:45:00", "end_at": "2026-12-02T00:35:00", "due_at": "2026-12-02T00:50:00"},
        {"start_at": "2026-12-02T23:45:00+00:00", "end_at": "2026-12-03T00:35:00+00:00", "due_at": "2026-12-03T00:50:00+00:00"},
    ),
    (
        {"start_at": "2026-12-01T21:15:00", "due_at": None},
        {"start_at": "2026-12-02T21:15:00+00:00", "due_at": None},
    ),
    (
        {"start_at": None, "due_at": "2026-12-01T22:05:00"},
        {"start_at": None, "due_at": "2026-12-02T22:05:00+00:00"},
    ),
    (
        {"start_at": "2026-12-01T00:00:00", "due_at": "2026-12-03T00:00:00", "is_all_day": True},
        {"start_at": "2026-12-02T00:00:00+00:00", "due_at": "2026-12-04T00:00:00+00:00", "is_all_day": True},
    ),
], ids=["timed-range", "overnight-range", "start-only", "due-only", "all-day-range"])
def test_sync_completion_advances_recurring_task_once(tmp_path, schedule, next_schedule):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        task_id = str(uuid4())
        reminders = [0, 5, 9_999_001, 9_999_002]
        task = {
            "client_mutation_id": str(uuid4()), "entity_type": "task", "entity_id": task_id,
            "op": "upsert", "payload": {
                "title": "Repeat", **schedule, "reminder_offsets_json": reminders,
                "rrule_json": {"freq": "daily", "count": 2, "until": "2026-12-02"}, "timezone": "UTC",
            },
        }
        created = client.post("/api/v1/sync/push", headers=headers, json={"mutations": [task]}).json()["results"][0]
        completion = {
            **task, "client_mutation_id": str(uuid4()), "base_version": created["version"],
            "payload": {"status": "completed"},
        }
        for _ in range(2):
            response = client.post("/api/v1/sync/push", headers=headers, json={"mutations": [completion]})
            assert response.json()["results"][0]["status"] == "applied"

        response = client.get(f"/api/v1/sync/pull?since_seq={created['seq']}", headers=headers)
        changes = response.json()["changes"]
        assert len(changes) == 2
        assert changes[0]["payload"]["status"] == "completed"
        successor = changes[1]["payload"]
        assert successor["status"] == "todo"
        assert {key: successor[key] for key in next_schedule} == next_schedule
        assert successor["reminder_offsets_json"] == reminders
        assert successor["rrule_json"]["count"] == 1


def test_sync_completion_keeps_existing_due_based_recurrence_successor(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)

        def upsert(task_id, payload, base_version=None):
            mutation = {
                "client_mutation_id": str(uuid4()), "entity_type": "task", "entity_id": str(task_id),
                "op": "upsert", "payload": payload, "base_version": base_version,
            }
            response = client.post("/api/v1/sync/push", headers=headers, json={"mutations": [mutation]})
            result = response.json()["results"][0]
            assert result["status"] == "applied", result
            return result

        task_id = uuid4()
        task = upsert(task_id, {
            "title": "Reopened task", "start_at": "2026-12-01T21:15:00", "due_at": "2026-12-01T22:05:00",
            "rrule_json": {"freq": "daily"}, "timezone": "UTC",
        })
        legacy_id = uuid5(task_id, "2026-12-02T22:05:00+00:00")
        legacy = upsert(legacy_id, {
            "title": "Existing successor", "start_at": "2026-12-02T21:15:00", "due_at": "2026-12-02T22:05:00",
            "rrule_json": {"freq": "daily"}, "timezone": "UTC",
        })

        upsert(task_id, {"status": "completed"}, task["version"])
        response = client.get(f"/api/v1/sync/pull?since_seq={legacy['seq']}", headers=headers)
        (change,) = response.json()["changes"]
        assert change["payload"]["id"] == str(task_id)
        assert change["payload"]["status"] == "completed"


def test_sync_completion_advances_and_finishes_ebbinghaus_series(tmp_path):
    with _client(tmp_path) as client:
        _, headers = _login(client)

        def push(task_id, payload, base_version=None):
            mutation = {
                "client_mutation_id": str(uuid4()), "entity_type": "task", "entity_id": task_id,
                "op": "upsert", "payload": payload, "base_version": base_version,
            }
            response = client.post("/api/v1/sync/push", headers=headers, json={"mutations": [mutation]})
            assert response.status_code == 200, response.text
            result = response.json()["results"][0]
            assert result["status"] == "applied"
            return result["entity"]

        due = datetime(2026, 1, 1, 9)
        task = push(str(uuid4()), {
            "title": "Review", "due_at": due.isoformat(), "timezone": "UTC",
            "rrule_json": {"freq": "ebbinghaus"},
        })
        for step, days in enumerate((1, 2, 4, 7, 15, 30), start=1):
            completed = push(task["id"], {"status": "completed"}, task["version"])
            assert completed["rrule_json"] == task["rrule_json"]

            response = client.get("/api/v1/tasks?status=todo", headers=headers)
            assert response.status_code == 200, response.text
            (task,) = response.json()
            due += timedelta(days=days)
            assert datetime.fromisoformat(task["due_at"]).replace(tzinfo=None) == due
            assert task["rrule_json"] == {"freq": "ebbinghaus", "ebbinghaus_step": step}

        push(task["id"], {"status": "completed"}, task["version"])
        response = client.get("/api/v1/tasks?status=todo", headers=headers)
        assert response.status_code == 200, response.text
        assert response.json() == []


def test_concurrent_rest_and_sync_focus_and_habit_uniqueness(tmp_path):
    with _client(tmp_path) as client, ThreadPoolExecutor(max_workers=2) as pool:
        _, headers = _login(client)

        def push(*mutations):
            response = client.post("/api/v1/sync/push", headers=headers, json={"mutations": mutations})
            assert response.status_code == 200, response.text
            return response.json()["results"]

        focus_mutation = {
            "client_mutation_id": str(uuid4()), "entity_type": "focus_session",
            "entity_id": str(uuid4()), "op": "upsert", "base_version": 0,
            "payload": {"mode": "stopwatch", "started_at": "2026-12-01T08:00:00+00:00"},
        }
        focus_barrier = Barrier(2)

        def start_rest():
            focus_barrier.wait(timeout=5)
            return client.post("/api/v1/focus/start", headers=headers, json={"mode": "stopwatch"})

        pending_start = pool.submit(start_rest)
        focus_barrier.wait(timeout=5)
        synced = push(focus_mutation)[0]
        opened = pending_start.result(timeout=10)
        assert (opened.status_code, synced["status"]) in {(201, "conflict"), (409, "applied")}
        if synced["status"] == "conflict":
            assert synced["reason"] == "focus_already_active"
            assert push(focus_mutation)[0] == synced
        snapshot = client.get("/api/v1/sync/snapshot", headers=headers).json()
        assert len(snapshot["entities"]["focus_session"]) == 1

        habit = client.post("/api/v1/habits", headers=headers, json={"name": "Read"}).json()
        route = f"/api/v1/habits/{habit['id']}/checkins"
        checkin_barrier = Barrier(2)

        def check_in():
            checkin_barrier.wait(timeout=5)
            return client.post(route, headers=headers, json={"date": "2026-12-01", "timezone": "UTC"})

        pending_checkin = pool.submit(check_in)
        current = check_in()
        other = pending_checkin.result(timeout=10)
        assert current.status_code == other.status_code == 201
        assert current.json()["id"] == other.json()["id"]
        assert sorted((current.json()["count"], other.json()["count"])) == [1, 2]
        duplicate = {
            "client_mutation_id": str(uuid4()), "entity_type": "habit_checkin",
            "entity_id": str(uuid4()), "op": "upsert", "base_version": 0,
            "payload": {"habit_id": habit["id"], "checkin_date": "2026-12-01", "timezone": "UTC"},
        }
        task = {
            "client_mutation_id": str(uuid4()), "entity_type": "task",
            "entity_id": str(uuid4()), "op": "upsert", "base_version": 0,
            "payload": {"title": "Still applied"},
        }
        rejected, applied = push(duplicate, task)
        assert rejected["status"] == "conflict"
        assert rejected["reason"] == "habit_already_checked_in"
        assert applied["status"] == "applied"
        assert push(duplicate)[0] == rejected
