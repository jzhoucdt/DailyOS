"""OAuth hardening regression tests: PKCE mandatory, aud binding, refresh rotation."""

from __future__ import annotations

import base64
import hashlib
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import hashlib

import httpx
import jwt
import pytest
import pytest_asyncio
from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1.mcp_oauth import router as oauth_router
from app.core.config import Settings
from app.services.accounts import _hash_password
from app.db.models import Base, McpOAuthGrant, McpToken, User
from app.db.session import create_db_engine
from app.main import McpRootPathMiddleware
from app.mcp_server.asgi import create_mcp_asgi_app

MCP_BASE = "https://mcp.example.test"
SECRET = "test-hardening-secret"
PHONE = "oauth-user@example.test"
PASSWORD = "test-password"


@pytest_asyncio.fixture
async def oauth_app():
    engine = create_db_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    user_id = uuid4()
    async with factory() as session:
        session.add(User(id=user_id, email=PHONE, password_hash=_hash_password(PASSWORD)))
        await session.commit()

    settings = Settings(
        database_url="sqlite+aiosqlite:///:memory:",
        jwt_secret=SECRET,
    )
    app = FastAPI()
    app.state.settings = settings
    app.state.session_factory = factory
    app.include_router(oauth_router)
    app.add_middleware(McpRootPathMiddleware)
    app.mount("/mcp", create_mcp_asgi_app(factory, settings))

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url=MCP_BASE, follow_redirects=False
    ) as client:
        yield client, user_id, factory
    await engine.dispose()


def _pkce_pair():
    verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
    digest = hashlib.sha256(verifier.encode()).digest()
    challenge = base64.urlsafe_b64encode(digest).decode().rstrip("=")
    return verifier, challenge


async def _register(client):
    response = await client.post(
        "/oauth/register",
        json={
            "client_name": "Hardening probe",
            "redirect_uris": ["http://127.0.0.1:3000/callback"],
        },
    )
    return response.json()["client_id"]


async def _authorize(client, client_id, challenge=None):
    response = await client.post(
        "/oauth/authorize",
        data={
            "response_type": "code",
            "client_id": client_id,
            "redirect_uri": "http://127.0.0.1:3000/callback",
            "code_challenge": challenge if challenge is not None else "",
            "code_challenge_method": "S256",
            "scope": "read write",
            "identifier": PHONE,
            "credential": PASSWORD,
        },
        follow_redirects=False,
    )
    return response


async def _exchange(client, client_id, code, verifier):
    response = await client.post(
        "/oauth/token",
        data={
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": "http://127.0.0.1:3000/callback",
            "client_id": client_id,
            "code_verifier": verifier,
        },
    )
    return response


def _code_from(location: str) -> str:
    return location.split("code=", 1)[1].split("&", 1)[0]


async def _mcp_call(client, access_token: str, path: str = "/mcp/"):
    return await client.post(
        path,
        headers={
            "authorization": f"Bearer {access_token}",
            "accept": "application/json, text/event-stream",
        },
        json={
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}},
        },
    )


# --- 1. PKCE mandatory ------------------------------------------------------

@pytest.mark.asyncio
async def test_pkce_missing_is_rejected(oauth_app):
    client, _user_id, _factory = oauth_app
    client_id = await _register(client)

    # GET authorize without code_challenge must be refused outright.
    get_response = await client.get(
        "/oauth/authorize",
        params={
            "response_type": "code", "client_id": client_id,
            "redirect_uri": "http://127.0.0.1:3000/callback",
            "scope": "read write",
        },
    )
    assert get_response.status_code == 400

    # POST authorize without code_challenge must be refused outright.
    post_response = await _authorize(client, client_id, challenge=None)
    assert post_response.status_code == 400


# --- 2. aud binding ---------------------------------------------------------

@pytest.mark.asyncio
async def test_access_token_carries_aud_and_mcp_accepts(oauth_app):
    client, _user_id, _factory = oauth_app
    client_id = await _register(client)
    verifier, challenge = _pkce_pair()

    auth = await _authorize(client, client_id, challenge)
    assert auth.status_code == 302
    code = _code_from(auth.headers["location"])

    token_response = await _exchange(client, client_id, code, verifier)
    assert token_response.status_code == 200
    tokens = token_response.json()

    access = jwt.decode(
        tokens["access_token"], SECRET, algorithms=["HS256"], audience=f"{MCP_BASE}/mcp/"
    )
    assert access["aud"] == f"{MCP_BASE}/mcp/"
    assert access["typ"] == "mcp_oauth"

    mcp_response = await _mcp_call(client, tokens["access_token"])
    assert mcp_response.status_code == 200


@pytest.mark.asyncio
async def test_token_without_or_wrong_aud_is_rejected(oauth_app):
    client, user_id, _factory = oauth_app

    def craft(aud: str | None) -> str:
        claims = {
            "typ": "mcp_oauth", "sub": str(user_id), "jti": str(uuid4()),
            "client_id": "dos_cid_test", "scopes": ["read", "write"],
            "iat": datetime.now(UTC), "exp": datetime.now(UTC) + timedelta(days=1),
        }
        if aud is not None:
            claims["aud"] = aud
        return jwt.encode(claims, SECRET, algorithm="HS256")

    missing_aud = craft(None)
    rejected = await _mcp_call(client, missing_aud)
    assert rejected.status_code == 401

    wrong_aud = craft("https://evil.example/mcp/")
    rejected_wrong = await _mcp_call(client, wrong_aud)
    assert rejected_wrong.status_code == 401


# --- 3. refresh rotation: old jti invalidated -------------------------------

@pytest.mark.asyncio
async def test_refresh_rotation_rejects_replayed_old_token(oauth_app):
    client, _user_id, factory = oauth_app
    client_id = await _register(client)
    verifier, challenge = _pkce_pair()

    auth = await _authorize(client, client_id, challenge)
    code = _code_from(auth.headers["location"])
    first = (await _exchange(client, client_id, code, verifier)).json()

    old_refresh = first["refresh_token"]
    old_claims = jwt.decode(
        old_refresh, SECRET, algorithms=["HS256"], audience=f"{MCP_BASE}/mcp/"
    )

    # First refresh succeeds and rotates to a new refresh token.
    rotated = await client.post(
        "/oauth/token",
        data={"grant_type": "refresh_token", "refresh_token": old_refresh, "client_id": client_id},
    )
    assert rotated.status_code == 200
    second = rotated.json()
    assert second["refresh_token"] != old_refresh

    # The rotated grant row is marked revoked and points at the new jti.
    async with factory() as session:
        grant = await session.scalar(
            select(McpOAuthGrant).where(McpOAuthGrant.refresh_jti == old_claims["jti"])
        )
        assert grant is not None
        assert grant.revoked_at is not None
        new_claims = jwt.decode(
            second["refresh_token"], SECRET, algorithms=["HS256"], audience=f"{MCP_BASE}/mcp/"
        )
        assert grant.rotated_to_jti == new_claims["jti"]

    # Replaying the old refresh token must now fail (anti-replay).
    replay = await client.post(
        "/oauth/token",
        data={"grant_type": "refresh_token", "refresh_token": old_refresh, "client_id": client_id},
    )
    assert replay.status_code == 400
    assert replay.json()["error"] == "invalid_grant"

    # The fresh rotated token still works.
    revived = await client.post(
        "/oauth/token",
        data={"grant_type": "refresh_token", "refresh_token": second["refresh_token"], "client_id": client_id},
    )
    assert revived.status_code == 200


# --- Regression: an already-bound Spark-style client still works -------------

@pytest.mark.asyncio
async def test_existing_bound_flow_still_completes(oauth_app):
    client, _user_id, _factory = oauth_app
    client_id = await _register(client)
    verifier, challenge = _pkce_pair()

    auth = await _authorize(client, client_id, challenge)
    assert auth.status_code == 302
    code = _code_from(auth.headers["location"])
    tokens = (await _exchange(client, client_id, code, verifier)).json()

    init = await _mcp_call(client, tokens["access_token"])
    assert init.status_code == 200

    tools_list = await client.post(
        "/mcp/",
        headers={
            "authorization": f"Bearer {tokens['access_token']}",
            "accept": "application/json, text/event-stream",
        },
        json={"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}},
    )
    assert tools_list.status_code == 200
    tool_names = {tool["name"] for tool in tools_list.json()["result"]["tools"]}
    assert len(tool_names) == 42
    assert all(name.startswith("daily_") for name in tool_names)

    refreshed = await client.post(
        "/oauth/token",
        data={"grant_type": "refresh_token", "refresh_token": tokens["refresh_token"], "client_id": client_id},
    )
    assert refreshed.status_code == 200


@pytest.mark.asyncio
@pytest.mark.parametrize("query", ["modules=calendar,habits", "toolsets=calendar&toolsets=habits"])
async def test_module_filter_limits_discovery_and_execution_per_request(oauth_app, query):
    client, _, _ = oauth_app
    client_id = await _register(client)
    verifier, challenge = _pkce_pair()
    auth = await _authorize(client, client_id, challenge)
    code = _code_from(auth.headers["location"])
    tokens = (await _exchange(client, client_id, code, verifier)).json()

    async def rpc(path, method, **params):
        response = await client.post(
            path,
            headers={
                "authorization": f"Bearer {tokens['access_token']}",
                "accept": "application/json, text/event-stream",
            },
            json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params},
        )
        assert response.status_code == 200, response.text
        return response.json()["result"]

    path = f"/mcp?{query}"
    tools = (await rpc(path, "tools/list"))["tools"]
    assert {tool["name"] for tool in tools} == {
        "daily_get_week_view", "daily_analyze_schedule", "daily_list_habits", "daily_create_habit",
        "daily_update_habit", "daily_delete_habit", "daily_checkin_habit", "daily_get_habit_stats",
        "daily_delete_habit_checkin",
    }
    allowed = await rpc(path, "tools/call", name="daily_list_habits", arguments={})
    assert not allowed["isError"]
    denied = await rpc(path, "tools/call", name="daily_list_tasks", arguments={})
    assert denied["isError"] and "outside the enabled MCP modules" in denied["content"][0]["text"]
    assert len((await rpc("/mcp/", "tools/list"))["tools"]) == 42
    assert not (await rpc("/mcp/", "tools/call", name="daily_list_tasks", arguments={}))["isError"]


@pytest.mark.asyncio
async def test_personal_access_token_still_authenticates(oauth_app):
    client, user_id, session_factory = oauth_app
    prefix, secret = "abcdef12", "0" * 32
    token = f"dos_pat_{prefix}_{secret}"
    async with session_factory() as session:
        session.add(McpToken(
            user_id=user_id, key_prefix=prefix,
            token_hash=hashlib.sha256(token.encode()).hexdigest(),
            name="regression", scopes_json=["read", "write"],
        ))
        await session.commit()

    response = await client.post(
        "/mcp/",
        headers={
            "authorization": f"Bearer {token}",
            "accept": "application/json, text/event-stream",
        },
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
    )
    assert response.status_code == 200
