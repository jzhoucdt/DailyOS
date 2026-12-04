from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

import httpx
import pytest
import pytest_asyncio
from sqlalchemy import select

from app.core.config import Settings
from app.db.models import Base, User
from app.db.session import create_db_engine
from app.main import create_app


AUTH = "/api/v1/auth"
ADMIN = "/api/v1/admin"
PASSWORD = "test-password"
SETUP_COMPLETE = {"detail": "Initial setup already completed"}


@asynccontextmanager
async def _auth_client(app):
    async with app.router.lifespan_context(app), httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost:8080",
    ) as client:
        yield client


@pytest_asyncio.fixture
async def setup_settings(tmp_path):
    database = tmp_path / "setup.sqlite3"
    settings = Settings(
        _env_file=None,
        database_url=f"sqlite+aiosqlite:///{database.as_posix()}",
        jwt_secret="test-setup-signing-key-only-32-bytes",
        files_root=tmp_path / "files",
        auth_mode="password",
        signup_mode="closed",
        captcha_provider="none",
    )
    engine = create_db_engine(settings.database_url)
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
    finally:
        await engine.dispose()
    return settings


@pytest.mark.asyncio
async def test_auth_config_and_setup_close_when_any_user_exists(setup_settings):
    app = create_app(setup_settings)
    async with _auth_client(app) as client:
        config = await client.get(f"{AUTH}/config")
        assert config.status_code == 200, config.text
        assert config.json()["needs_setup"] is True

        async with app.state.session_factory.begin() as session:
            session.add(User(username="existing", is_admin=False, is_active=False))

        config = await client.get(f"{AUTH}/config")
        assert config.status_code == 200, config.text
        assert config.json()["needs_setup"] is False

        rejected = await client.post(f"{AUTH}/setup", json={"username": "second", "password": PASSWORD})
        assert rejected.status_code == 403, rejected.text
        assert rejected.json() == SETUP_COMPLETE
        rejected = await client.post(f"{AUTH}/setup", json={})
        assert rejected.status_code == 403, rejected.text
        assert rejected.json() == SETUP_COMPLETE
        async with app.state.session_factory() as session:
            assert (await session.scalars(select(User.username))).all() == ["existing"]


@pytest.mark.asyncio
async def test_setup_creates_admin_and_issues_login_session(setup_settings):
    app = create_app(setup_settings)
    async with _auth_client(app) as client:
        response = await client.post(f"{AUTH}/setup", json={
            "username": "  First-Admin  ", "password": PASSWORD,
            "device_name": "Test Browser", "platform": "web", "client_id": "setup-browser",
        })
        assert response.status_code == 200, response.text
        setup = response.json()
        assert setup["token_type"] == "bearer"
        assert setup["expires_in"] == 900
        assert setup["refresh_token"]
        assert setup["user"] == {
            "id": setup["user"]["id"], "phone": None, "nickname": "first-admin",
            "username": "first-admin", "email": None, "is_admin": True, "is_active": True,
        }

        headers = {"Authorization": f"Bearer {setup['access_token']}"}
        me = await client.get(f"{AUTH}/me", headers=headers)
        assert me.status_code == 200, me.text
        assert me.json() == setup["user"]

        users = await client.get(f"{ADMIN}/users", headers=headers)
        assert users.status_code == 200, users.text
        user, = users.json()
        assert user["id"] == setup["user"]["id"]
        assert user["is_admin"] is True
        for collection in ("invites", "announcements"):
            response = await client.get(f"{ADMIN}/{collection}", headers=headers)
            assert response.status_code == 200, response.text

        sessions = await client.get(f"{AUTH}/sessions", headers=headers)
        assert sessions.status_code == 200, sessions.text
        device, = sessions.json()
        assert device["id"] == setup["session_id"]
        assert device["device_name"] == "Test Browser"
        assert device["platform"] == "web"

        login = await client.post(f"{AUTH}/login", json={"identifier": "first-admin", "password": PASSWORD})
        assert login.status_code == 200, login.text
        assert login.json().keys() == setup.keys()
        assert login.json()["user"] == setup["user"]
        async with app.state.session_factory() as session:
            admin = (await session.scalars(select(User))).one()
            assert admin.is_admin is True
            assert admin.password_hash and admin.password_hash != PASSWORD


@pytest.mark.asyncio
async def test_invalid_setup_credentials_leave_setup_available(setup_settings):
    async with _auth_client(create_app(setup_settings)) as client:
        for fields in (
            {"username": "invalid name", "password": PASSWORD},
            {"username": "admin", "password": "short"},
            {"password": PASSWORD},
        ):
            rejected = await client.post(f"{AUTH}/setup", json=fields)
            assert rejected.status_code == 422, rejected.text

        assert (await client.get(f"{AUTH}/config")).json()["needs_setup"] is True
        response = await client.post(f"{AUTH}/setup", json={
            "email": "  Admin@EXAMPLE.TEST  ", "password": PASSWORD,
        })
        assert response.status_code == 200, response.text
        assert response.json()["user"]["email"] == "admin@example.test"


@pytest.mark.asyncio
async def test_concurrent_setup_creates_one_admin_across_app_instances(setup_settings):
    first_app = create_app(setup_settings)
    second_app = create_app(setup_settings)
    async with _auth_client(first_app) as first_client, _auth_client(second_app) as second_client:
        responses = await asyncio.wait_for(asyncio.gather(
            first_client.post(f"{AUTH}/setup", json={"username": "first", "password": PASSWORD}),
            second_client.post(f"{AUTH}/setup", json={"username": "second", "password": PASSWORD}),
        ), timeout=15)

        winner, loser = sorted(responses, key=lambda response: response.status_code)
        assert winner.status_code == 200, winner.text
        assert loser.status_code == 403, loser.text
        assert loser.json() == SETUP_COMPLETE
        async with first_app.state.session_factory() as session:
            admin = (await session.scalars(select(User))).one()
            assert admin.is_admin is True
            assert str(admin.id) == winner.json()["user"]["id"]
