from __future__ import annotations

import base64
import hashlib
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import pytest
import pytest_asyncio
from fastapi import FastAPI
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.api.v1.mcp_oauth import router as oauth_router
from app.core.config import Settings
from app.services.accounts import _hash_password
from app.db.models import Base, McpToken, User
from app.db.session import create_db_engine
from app.mcp_server import BRAND_ASSETS
from app.mcp_server.asgi import create_mcp_asgi_app

LOGO_PATH = "/mcp/icons/dailyos-192.png"


@pytest_asyncio.fixture
async def oauth_app():
    engine = create_db_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    user_id = uuid4()
    phone = "oauth-user@example.test"
    pat = "dos_pat_12345678_abcdefghijklmnopqrstuvwxyz123456"
    async with factory() as session:
        session.add(User(id=user_id, email=phone, password_hash=_hash_password("test-password")))
        await session.flush()
        session.add(McpToken(
            user_id=user_id,
            key_prefix="12345678",
            token_hash=hashlib.sha256(pat.encode()).hexdigest(),
            name="OAuth test PAT",
            scopes_json=["read", "write"],
            expires_at=None,
            revoked_at=None,
        ))
        await session.commit()
    settings = Settings(
        database_url="sqlite+aiosqlite:///:memory:",
        jwt_secret="test-oauth-secret",
    )
    app = FastAPI()
    app.state.settings = settings
    app.state.session_factory = factory
    app.include_router(oauth_router)
    app.mount("/mcp", create_mcp_asgi_app(factory, settings))
    try:
        yield app, factory, user_id, phone, pat
    finally:
        await engine.dispose()


async def _client(app):
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="https://mcp.example.test",
        follow_redirects=False,
    )


async def _authorize(client, client_id, credential, phone=""):
    verifier = "A" * 43
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    params = {
        "response_type": "code",
        "client_id": client_id,
        "redirect_uri": "https://client.example/callback",
        "state": "state-value",
        "scope": "read write",
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    response = await client.get("/oauth/authorize", params=params)
    assert response.status_code == 200
    assert "<title>DailyOS</title>" in response.text
    assert '<link rel="icon" href="/mcp/favicon.ico">' in response.text
    assert "<h1>DailyOS</h1>" in response.text
    assert f'<img src="{LOGO_PATH}" alt="DailyOS" width="48" height="48" style="border-radius:12px;" />' in response.text
    response = await client.post("/oauth/authorize", data={**params, "credential": credential, "identifier": phone})
    assert response.status_code == 302, response.text
    query = parse_qs(urlsplit(response.headers["location"]).query)
    assert query["state"] == ["state-value"]
    return query["code"][0], verifier


async def _exchange(client, client_id, code, verifier):
    return await client.post("/oauth/token", data={
        "grant_type": "authorization_code",
        "client_id": client_id,
        "code": code,
        "redirect_uri": "https://client.example/callback",
        "code_verifier": verifier,
    })


@pytest.mark.asyncio
@pytest.mark.parametrize("host", ["mcp.example.test", "daily.example.test"])
async def test_metadata_and_mcp_unauthorized_challenge(oauth_app, host):
    app, _, _, _, _ = oauth_app
    origin = f"https://{host}"
    async with await _client(app) as client:
        client.headers["Host"] = host
        response = await client.post("/mcp/", json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        assert response.status_code == 401
        assert response.headers["www-authenticate"] == f'Bearer resource_metadata="{origin}/.well-known/oauth-protected-resource"'
        resource = await client.get("/.well-known/oauth-protected-resource")
        assert resource.json() == {
            "resource": f"{origin}/mcp/",
            "resource_name": "DailyOS",
            "logo_uri": f"{origin}{LOGO_PATH}",
            "authorization_servers": [origin],
            "bearer_methods_supported": ["header"],
            "scopes_supported": ["read", "write"],
        }
        metadata = (await client.get("/.well-known/oauth-authorization-server")).json()
        assert metadata["issuer"] == origin
        assert metadata["token_endpoint"] == f"{origin}/oauth/token"
        assert metadata["logo_uri"] == f"{origin}{LOGO_PATH}"


@pytest.mark.asyncio
@pytest.mark.parametrize("prefix", ["/mcp", ""])
async def test_public_mcp_brand_assets_serve_without_redirect(oauth_app, prefix):
    app, _, _, _, _ = oauth_app
    async with await _client(app) as client:
        assets = {
            "/icons/dailyos-192.png": ("image/png", b"\x89PNG\r\n\x1a\n"),
            "/icons/dailyos-512.png": ("image/png", b"\x89PNG\r\n\x1a\n"),
            "/icons/dailyos-logo.svg": ("image/svg+xml", b"<svg"),
            "/favicon.ico": ("image/vnd.microsoft.icon", b"\x00\x00\x01\x00"),
        }
        for path, (media_type, magic) in assets.items():
            response = await client.get(prefix + path, headers={"Origin": "https://gemini.google.com"})
            assert response.status_code == 200
            assert response.headers["content-type"] == media_type
            assert response.headers["cross-origin-resource-policy"] == "cross-origin"
            assert response.headers["access-control-allow-origin"] == "*"
            assert response.content.startswith(magic)

            head = await client.head(prefix + path, headers={"Origin": "https://gemini.google.com"})
            assert head.status_code == 200
            assert head.headers["cross-origin-resource-policy"] == "cross-origin"
            assert head.headers["access-control-allow-origin"] == "*"
            assert head.headers["content-length"] == response.headers["content-length"]
            assert head.content == b""

        assert (await client.get(prefix + "/icons/unknown.png")).status_code == 404


@pytest.mark.asyncio
@pytest.mark.parametrize("credential_type", ["pat", "password"])
async def test_oauth_authorization_code_pkce_mcp_and_refresh(oauth_app, credential_type):
    app, _, _, phone, pat = oauth_app
    credential = pat if credential_type == "pat" else "test-password"
    async with await _client(app) as client:
        registration = await client.post("/oauth/register", json={
            "client_name": "Test MCP client",
            "redirect_uris": ["https://client.example/callback"],
        })
        assert registration.status_code == 201
        client_id = registration.json()["client_id"]
        code, verifier = await _authorize(client, client_id, credential, phone)
        exchange = await _exchange(client, client_id, code, verifier)
        assert exchange.status_code == 200, exchange.text
        tokens = exchange.json()
        assert tokens["token_type"] == "Bearer"
        assert tokens["expires_in"] == 2592000
        mcp_response = await client.post("/mcp/", headers={
            "Authorization": f"Bearer {tokens['access_token']}",
            "Accept": "application/json, text/event-stream",
        }, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}})
        assert mcp_response.status_code == 200, mcp_response.text
        refresh = await client.post("/oauth/token", data={
            "grant_type": "refresh_token", "client_id": client_id,
            "refresh_token": tokens["refresh_token"],
        })
        assert refresh.status_code == 200, refresh.text
        assert refresh.json()["access_token"] != tokens["access_token"]


@pytest.mark.asyncio
async def test_existing_pat_still_authenticates_mcp(oauth_app):
    app, _, _, _, pat = oauth_app
    async with await _client(app) as client:
        response = await client.post("/mcp/", headers={
            "Authorization": f"Bearer {pat}",
            "Accept": "application/json, text/event-stream",
        }, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}})
    assert response.status_code == 200, response.text


@pytest.mark.asyncio
async def test_initialize_advertises_mcp_branding(oauth_app):
    app, _, _, _, pat = oauth_app
    async with await _client(app) as client:
        response = await client.post("/mcp/", headers={
            "Authorization": f"Bearer {pat}",
            "Accept": "application/json, text/event-stream",
        }, json={
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-11-25",
                "capabilities": {},
                "clientInfo": {"name": "test", "version": "1"},
            },
        })
    assert response.status_code == 200, response.text
    server_info = response.json()["result"]["serverInfo"]
    assert server_info["name"] == "DailyOS"
    assert server_info["version"] == "0.1.15"
    icon, = server_info["icons"]
    prefix = "data:image/svg+xml;base64,"
    assert icon["mimeType"] == "image/svg+xml"
    assert icon["sizes"] == ["any"]
    assert icon["src"].startswith(prefix)
    assert len(icon["src"]) <= 6 * 1024
    assert base64.b64decode(icon["src"][len(prefix):], validate=True) == (
        BRAND_ASSETS / "dailyos-logo.svg"
    ).read_bytes()
