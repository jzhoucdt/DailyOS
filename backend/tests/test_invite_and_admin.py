from __future__ import annotations

import asyncio
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings
from app.db.models import Base
from app.db.session import create_db_engine
from app.main import create_app
from app.services.accounts import create_account

AUTH = "/api/v1/auth"
INVITES = "/api/v1/admin/invites"
USERS = "/api/v1/admin/users"
ANNOUNCEMENTS = "/api/v1/admin/announcements"
ACTIVE_ANNOUNCEMENTS = "/api/v1/announcements/active"
PASSWORD = "test-password"


@pytest.fixture(autouse=True)
def clear_signup_environment(monkeypatch):
    monkeypatch.delenv("SIGNUP_MODE", raising=False)
    monkeypatch.delenv("ALLOW_SIGNUP", raising=False)


def _settings(tmp_path, **overrides):
    database = tmp_path / "invite-admin.sqlite3"
    return Settings(
        _env_file=None,
        database_url=f"sqlite+aiosqlite:///{database.as_posix()}",
        jwt_secret="test-invite-admin-signing-key-only",
        files_root=tmp_path / "files",
        auth_mode="password",
        captcha_provider="none",
        **overrides,
    )


def _client(tmp_path, **overrides):
    settings = _settings(tmp_path, **overrides)

    async def prepare():
        engine = create_db_engine(settings.database_url)
        try:
            async with engine.begin() as connection:
                await connection.run_sync(Base.metadata.create_all)
            async with async_sessionmaker(engine).begin() as session:
                now = datetime.now(UTC)
                admin = await create_account(
                    session, username="admin", email=None, password=PASSWORD,
                    is_admin=True, with_default_projects=False,
                )
                admin.created_at = now - timedelta(days=2)
                member = await create_account(
                    session, username="member", email="member@example.test", password=PASSWORD,
                    with_default_projects=False,
                )
                member.created_at = now - timedelta(days=1)
        finally:
            await engine.dispose()

    asyncio.run(prepare())
    return TestClient(create_app(settings))


def _login(client, username="admin"):
    response = client.post(f"{AUTH}/login", json={"identifier": username, "password": PASSWORD})
    assert response.status_code == 200, response.text
    body = response.json()
    return body, {"Authorization": f"Bearer {body['access_token']}"}


def _register(client, username, **fields):
    return client.post(f"{AUTH}/register", json={"username": username, "password": PASSWORD, **fields})


def _create_invite(client, headers, **fields):
    response = client.post(INVITES, headers=headers, json=fields)
    assert response.status_code == 201, response.text
    return response.json()


@pytest.mark.parametrize(
    ("environment", "overrides", "mode", "registration_status"),
    [
        ({}, {}, "closed", 403),
        ({"SIGNUP_MODE": "ClOsEd", "ALLOW_SIGNUP": "true"}, {}, "closed", 403),
        ({"SIGNUP_MODE": "InViTe", "ALLOW_SIGNUP": "true"}, {}, "invite", 400),
        ({"SIGNUP_MODE": "OpEn", "ALLOW_SIGNUP": "false"}, {}, "open", 201),
        ({"ALLOW_SIGNUP": "true"}, {}, "open", 201),
        ({"ALLOW_SIGNUP": "true"}, {"signup_mode": "closed"}, "closed", 403),
        ({}, {"allow_signup": True}, "open", 201),
    ],
)
def test_signup_mode_settings_and_public_auth_config(
    tmp_path, monkeypatch, environment, overrides, mode, registration_status,
):
    for key, value in environment.items():
        monkeypatch.setenv(key, value)

    with _client(tmp_path, **overrides) as client:
        config = client.get(f"{AUTH}/config")
        assert config.status_code == 200, config.text
        assert config.json()["signup_mode"] == mode
        assert config.json()["announcements"] == []
        assert config.json()["allow_signup"] is (mode == "open")

        registered = _register(client, "new-user")
        if mode == "invite":
            assert registered.status_code in {400, 403}, registered.text
            assert "required" in registered.json()["detail"].lower()
        else:
            assert registered.status_code == registration_status, registered.text
        if registration_status == 201:
            user = registered.json()
            assert user == {
                "id": user["id"], "phone": None, "nickname": "new-user", "username": "new-user",
                "email": None, "is_admin": False, "is_active": True,
            }
            login, headers = _login(client, "new-user")
            assert login["user"] == user
            me = client.get(f"{AUTH}/me", headers=headers)
            assert me.status_code == 200, me.text
            assert me.json() == user


def test_invite_registration_and_rejection_reasons(tmp_path):
    with _client(tmp_path, signup_mode="invite") as client:
        admin, headers = _login(client)
        valid = _create_invite(client, headers, code=" daily-2345-6789 ", note="Test invitation")
        expired = _create_invite(
            client, headers, expires_at=(datetime.now(UTC) - timedelta(days=1)).isoformat(),
        )
        revoked = _create_invite(client, headers)
        response = client.post(f"{INVITES}/{revoked['id']}/revoke", headers=headers)
        assert response.status_code == 200, response.text

        for fields, reason in (
            ({}, "required"),
            ({"invite_code": "  "}, "required"),
            ({"invite_code": "nonexistent"}, "invalid"),
            ({"invite_code": expired["code"]}, "expired"),
            ({"invite_code": revoked["code"]}, "revoked"),
        ):
            rejected = _register(client, "new-user", **fields)
            assert rejected.status_code in {400, 403}, rejected.text
            assert reason in rejected.json()["detail"].lower()

        registered = client.post(f"{AUTH}/signup", json={
            "username": "new-user", "password": PASSWORD, "invite_code": " Daily-2345-6789 ",
            "is_admin": True, "is_active": False,
        })
        assert registered.status_code == 201, registered.text
        assert registered.json()["is_admin"] is False
        assert registered.json()["is_active"] is True

        rejected = _register(client, "another-user", invite_code=valid["code"])
        assert rejected.status_code in {400, 403}, rejected.text
        assert "exhausted" in rejected.json()["detail"].lower()

        invites = {row["id"]: row for row in client.get(INVITES, headers=headers).json()}
        assert invites[valid["id"]] == {**valid, "used_count": 1, "status": "exhausted"}
        assert invites[expired["id"]]["used_count"] == invites[revoked["id"]]["used_count"] == 0
        assert invites[expired["id"]]["status"] == "expired"
        assert invites[revoked["id"]]["status"] == "revoked"
        assert valid["created_by"] == admin["user"]["id"]

        users = client.get(USERS, headers=headers).json()
        assert [user["username"] for user in users] == ["new-user", "member", "admin"]
        assert users[0] == {
            "id": registered.json()["id"],
            "username": "new-user",
            "email": None,
            "is_admin": False,
            "is_active": True,
            "created_at": users[0]["created_at"],
            "invited_by_code_id": valid["id"],
            "invited_by_code": "DAILY-2345-6789",
        }


def test_invite_usage_is_rolled_back_when_account_creation_fails(tmp_path):
    with _client(tmp_path, signup_mode="invite") as client:
        _, headers = _login(client)
        invite = _create_invite(client, headers)
        for username, expected in (("member", 409), ("invalid user", 422)):
            failed = _register(client, username, invite_code=invite["code"])
            assert failed.status_code == expected, failed.text
            assert client.get(INVITES, headers=headers).json() == [invite]

        registered = _register(client, "new-user", invite_code=invite["code"])
        assert registered.status_code == 201, registered.text
        assert client.get(INVITES, headers=headers).json()[0]["used_count"] == 1


def test_concurrent_signup_respects_invite_capacity(tmp_path):
    with _client(tmp_path, signup_mode="invite") as client, ThreadPoolExecutor(max_workers=2) as pool:
        _, headers = _login(client)
        invite = _create_invite(client, headers, max_uses=1)
        barrier = Barrier(2)

        def register(username):
            barrier.wait(timeout=5)
            return _register(client, username, invite_code=invite["code"])

        pending = [pool.submit(register, username) for username in ("first", "second")]
        winner, loser = sorted((job.result(timeout=15) for job in pending), key=lambda row: row.status_code)
        assert winner.status_code == 201, winner.text
        assert loser.status_code in {400, 403}, loser.text
        assert "exhausted" in loser.json()["detail"].lower()
        assert client.get(INVITES, headers=headers).json() == [
            {**invite, "used_count": 1, "status": "exhausted"},
        ]
        users = client.get(USERS, headers=headers).json()
        assert [user["id"] for user in users if user["invited_by_code_id"] == invite["id"]] == [
            winner.json()["id"],
        ]


def test_admin_routes_require_active_admin(tmp_path):
    with _client(tmp_path) as client:
        admin, _ = _login(client)
        _, headers = _login(client, "member")
        missing_id = uuid4()
        for method, route, payload in (
            ("GET", INVITES, None),
            ("POST", INVITES, {}),
            ("POST", f"{INVITES}/{missing_id}/revoke", None),
            ("GET", USERS, None),
            ("PATCH", f"{USERS}/{admin['user']['id']}", {"is_admin": False}),
            ("GET", ANNOUNCEMENTS, None),
            ("POST", ANNOUNCEMENTS, {"title": "Notice", "message": "Example"}),
            ("PATCH", f"{ANNOUNCEMENTS}/{missing_id}", {"is_active": False}),
            ("DELETE", f"{ANNOUNCEMENTS}/{missing_id}", None),
        ):
            anonymous = client.request(method, route, json=payload)
            assert anonymous.status_code == 401, (method, route, anonymous.text)
            denied = client.request(method, route, headers=headers, json=payload)
            assert denied.status_code == 403, (method, route, denied.text)


def test_admin_invite_creation_listing_and_revocation(tmp_path):
    with _client(tmp_path) as client:
        admin, headers = _login(client)
        assert client.get(INVITES, headers=headers).json() == []
        generated = _create_invite(client, headers, note="New member", max_uses=3)
        assert re.fullmatch(r"DAILY-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}", generated["code"])
        assert generated == {
            "id": generated["id"],
            "code": generated["code"],
            "note": "New member",
            "max_uses": 3,
            "used_count": 0,
            "expires_at": None,
            "revoked_at": None,
            "created_by": admin["user"]["id"],
            "created_by_username": "admin",
            "created_at": generated["created_at"],
            "status": "active",
        }

        expiration = datetime.now(UTC) + timedelta(days=1)
        custom = _create_invite(client, headers, code=" custom-code ", expires_at=expiration.isoformat())
        assert custom["code"] == "CUSTOM-CODE"
        assert custom["max_uses"] == 1
        assert datetime.fromisoformat(custom["expires_at"]) == expiration
        assert client.get(INVITES, headers=headers).json() == [custom, generated]

        assert client.post(INVITES, headers=headers, json={"max_uses": 0}).status_code == 422
        duplicate = client.post(INVITES, headers=headers, json={"code": "custom-code"})
        assert duplicate.status_code == 409, duplicate.text

        revoked = client.post(f"{INVITES}/{custom['id']}/revoke", headers=headers)
        assert revoked.status_code == 200, revoked.text
        assert revoked.json()["revoked_at"] is not None
        assert revoked.json() == {**custom, "revoked_at": revoked.json()["revoked_at"], "status": "revoked"}
        assert client.get(INVITES, headers=headers).json() == [revoked.json(), generated]
        assert client.post(f"{INVITES}/{uuid4()}/revoke", headers=headers).status_code == 404


def test_admin_user_permissions_and_last_active_admin(tmp_path):
    with _client(tmp_path) as client:
        admin, headers = _login(client)
        member, member_headers = _login(client, "member")
        admin_url = f"{USERS}/{admin['user']['id']}"
        member_url = f"{USERS}/{member['user']['id']}"
        listed = client.get(USERS, headers=headers)
        assert listed.status_code == 200, listed.text
        assert [(user["username"], user["email"]) for user in listed.json()] == [
            ("member", "member@example.test"), ("admin", None),
        ]
        assert all(user["invited_by_code_id"] is None and user["invited_by_code"] is None for user in listed.json())

        self_disable = client.patch(admin_url, headers=headers, json={"is_active": False})
        assert self_disable.status_code == 400, self_disable.text
        assert self_disable.json() == {"detail": "Cannot disable your own account"}
        last_demotion = client.patch(admin_url, headers=headers, json={"is_admin": False})
        assert last_demotion.status_code == 400, last_demotion.text
        assert last_demotion.json() == {"detail": "Cannot remove or disable the last active administrator"}

        promoted = client.patch(member_url, headers=headers, json={"is_admin": True})
        assert promoted.status_code == 200, promoted.text
        assert promoted.json() == {**listed.json()[0], "is_admin": True}
        assert client.get(USERS, headers=member_headers).status_code == 200

        disabled = client.patch(member_url, headers=headers, json={"is_active": False})
        assert disabled.status_code == 200, disabled.text
        assert disabled.json() == {**promoted.json(), "is_active": False}
        assert client.get(USERS, headers=member_headers).status_code == 403
        last_demotion = client.patch(admin_url, headers=headers, json={"is_admin": False})
        assert last_demotion.status_code == 400, last_demotion.text
        assert last_demotion.json() == {"detail": "Cannot remove or disable the last active administrator"}

        reenabled = client.patch(member_url, headers=headers, json={"is_active": True})
        assert reenabled.status_code == 200, reenabled.text
        assert reenabled.json() == promoted.json()
        demoted = client.patch(admin_url, headers=headers, json={"is_admin": False})
        assert demoted.status_code == 200, demoted.text
        assert demoted.json() == {**listed.json()[1], "is_admin": False}
        assert client.get(USERS, headers=headers).status_code == 403
        _, member_headers = _login(client, "member")
        assert client.patch(f"{USERS}/{uuid4()}", headers=member_headers, json={"is_admin": True}).status_code == 404


def test_concurrent_admin_demotions_preserve_one_active_admin(tmp_path):
    with _client(tmp_path) as client, ThreadPoolExecutor(max_workers=2) as pool:
        admin, admin_headers = _login(client)
        member, member_headers = _login(client, "member")
        admin_url = f"{USERS}/{admin['user']['id']}"
        member_url = f"{USERS}/{member['user']['id']}"
        assert client.patch(member_url, headers=admin_headers, json={"is_admin": True}).status_code == 200
        barrier = Barrier(2)

        def demote(url, headers):
            barrier.wait(timeout=5)
            return client.patch(url, headers=headers, json={"is_admin": False})

        jobs = [pool.submit(demote, url, headers) for url, headers in (
            (admin_url, admin_headers), (member_url, member_headers),
        )]
        results = [job.result(timeout=15) for job in jobs]
        assert sorted(row.status_code for row in results) == [200, 400]
        remaining = client.get(USERS, headers=(admin_headers, member_headers)[
            next(index for index, row in enumerate(results) if row.status_code == 400)
        ])
        assert remaining.status_code == 200, remaining.text
        assert sum(user["is_active"] and user["is_admin"] for user in remaining.json()) == 1


def test_disabled_user_cannot_login_refresh_or_use_existing_access_tokens(tmp_path):
    with _client(tmp_path) as client:
        _, admin_headers = _login(client)
        member, member_headers = _login(client, "member")
        rotated = client.post(f"{AUTH}/refresh", json={"refresh_token": member["refresh_token"]})
        assert rotated.status_code == 200, rotated.text
        pat = client.post(f"{AUTH}/pats", headers=member_headers, json={"name": "Test MCP client"})
        assert pat.status_code == 201, pat.text
        mcp_headers = {"Authorization": f"Bearer {pat.json()['token']}"}
        assert client.get("/mcp", headers=mcp_headers).status_code == 405
        disable = client.patch(f"{USERS}/{member['user']['id']}", headers=admin_headers, json={"is_active": False})
        assert disable.status_code == 200, disable.text

        login = client.post(f"{AUTH}/login", json={"identifier": "member", "password": PASSWORD})
        assert login.status_code == 403, login.text
        for token in (member["refresh_token"], rotated.json()["refresh_token"]):
            rejected = client.post(f"{AUTH}/refresh", json={"refresh_token": token})
            assert rejected.status_code == 403, rejected.text
        assert client.get(f"{AUTH}/me", headers=member_headers).status_code == 403
        assert client.get("/api/v1/tasks", headers=member_headers).status_code == 403
        assert client.get("/mcp", headers=mcp_headers).status_code == 403


def test_announcement_crud_validation_and_active_windows(tmp_path):
    with _client(tmp_path) as client:
        admin, headers = _login(client)
        now = datetime.now(UTC)
        past = (now - timedelta(days=1)).isoformat()
        future = (now + timedelta(days=1)).isoformat()

        def create(title, **fields):
            response = client.post(ANNOUNCEMENTS, headers=headers, json={
                "title": title, "message": "Service notice", **fields,
            })
            assert response.status_code == 201, response.text
            return response.json()

        unbounded = create("Always shown")
        assert unbounded == {
            "id": unbounded["id"], "title": "Always shown", "message": "Service notice", "level": "info",
            "starts_at": None, "ends_at": None, "is_active": True, "dismissible": True,
            "created_by": admin["user"]["id"], "created_at": unbounded["created_at"],
        }
        live = create("In progress", starts_at=past, ends_at=future, level="maintenance", dismissible=False)
        scheduled = create("Scheduled", starts_at=future)
        finished = create("Finished", ends_at=now.isoformat())
        inactive = create("Inactive", is_active=False)
        assert client.get(ANNOUNCEMENTS, headers=headers).json() == [inactive, finished, scheduled, live, unbounded]
        public = client.get(ACTIVE_ANNOUNCEMENTS)
        assert public.status_code == 200, public.text
        assert public.json() == [live, unbounded]
        assert client.get(f"{AUTH}/config").json()["announcements"] == public.json()

        for invalid in (
            {"title": "  ", "message": "Message"},
            {"title": "Notice", "message": "  "},
            {"title": "Notice", "message": "Message", "level": "urgent"},
            {"title": "Notice", "message": "Message", "starts_at": future, "ends_at": past},
            {"title": "Notice", "message": "Message", "starts_at": future, "ends_at": future},
        ):
            response = client.post(ANNOUNCEMENTS, headers=headers, json=invalid)
            assert response.status_code == 422, response.text

        live_url = f"{ANNOUNCEMENTS}/{live['id']}"
        rejected = client.patch(live_url, headers=headers, json={"ends_at": past})
        assert rejected.status_code == 422, rejected.text
        assert client.get(ACTIVE_ANNOUNCEMENTS).json() == [live, unbounded]

        changed = client.patch(live_url, headers=headers, json={
            "title": "Updated", "level": "warning", "starts_at": None, "ends_at": None, "is_active": False,
        })
        assert changed.status_code == 200, changed.text
        assert changed.json() == {
            **live, "title": "Updated", "level": "warning", "starts_at": None, "ends_at": None, "is_active": False,
        }
        assert client.get(ACTIVE_ANNOUNCEMENTS).json() == [unbounded]

        unbounded_url = f"{ANNOUNCEMENTS}/{unbounded['id']}"
        deleted = client.delete(unbounded_url, headers=headers)
        assert deleted.status_code == 204, deleted.text
        assert deleted.content == b""
        assert client.delete(unbounded_url, headers=headers).status_code == 404
        assert client.patch(unbounded_url, headers=headers, json={"title": "Missing"}).status_code == 404
        assert client.get(ANNOUNCEMENTS, headers=headers).json() == [inactive, finished, scheduled, changed.json()]
        assert client.get(ACTIVE_ANNOUNCEMENTS).json() == []
        assert client.get(f"{AUTH}/config").json()["announcements"] == []
