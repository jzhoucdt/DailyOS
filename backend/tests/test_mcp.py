from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import jwt
import pytest
import pytest_asyncio
from fastapi import FastAPI
from fastapi.testclient import TestClient
from mcp.types import CallToolResult, ImageContent
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import Settings
from app.db.models import Base, McpToken, SyncChangelog, User, UserPreference
from app.db.session import create_db_engine
from app.mcp_server.asgi import create_mcp_asgi_app
from app.mcp_server.auth import AuthenticationError, ScopeError, authenticate_token, require_scope
from app.mcp_server.server import create_mcp_server
from app.mcp_server.tools.daily import McpPrincipal, current_principal


@pytest_asyncio.fixture
async def database():
    engine = create_db_engine("sqlite+aiosqlite:///:memory:")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    user_id = uuid4()
    async with factory() as session:
        session.add(User(id=user_id, phone_e164="+15555550123"))
        await session.commit()
    try:
        yield factory, user_id
    finally:
        await engine.dispose()


def token_value(prefix: str = "prefix123", secret: str = "secret-value") -> str:
    return f"dos_pat_{prefix}_{secret}"


@pytest.mark.asyncio
async def test_pat_verification_and_scope_enforcement(database):
    factory, user_id = database
    token = token_value()
    async with factory() as session:
        row = McpToken(
            user_id=user_id,
            key_prefix="prefix123",
            token_hash=hashlib.sha256(token.encode()).hexdigest(),
            name="test",
            scopes_json=["read"],
            expires_at=datetime.now(UTC) + timedelta(days=1),
        )
        session.add(row)
        await session.commit()
        principal = await authenticate_token(session, f"Bearer {token}", "127.0.0.1")
        assert principal.user_id == user_id
        assert row.last_used_at is not None
        assert row.last_ip == "127.0.0.1"
        with pytest.raises(AuthenticationError):
            await authenticate_token(session, f"Bearer {token_value(secret='wrong')}")
        with pytest.raises(ScopeError):
            require_scope(principal, "write")
        row.revoked_at = datetime.now(UTC)
        await session.commit()
        with pytest.raises(AuthenticationError):
            await authenticate_token(session, f"Bearer {token}")
        row.revoked_at = None
        row.expires_at = datetime.now(UTC) - timedelta(seconds=1)
        await session.commit()
        with pytest.raises(AuthenticationError):
            await authenticate_token(session, f"Bearer {token}")


async def tool_result(server, name: str, arguments: dict):
    result = await server.call_tool(name, arguments)
    if isinstance(result, dict):
        if set(result) == {"result"}:
            return result["result"]
        return result
    if isinstance(result, tuple) and len(result) == 2 and isinstance(result[1], dict):
        structured = result[1]
        return structured.get("result", structured) if set(structured) == {"result"} else structured
    if isinstance(result, CallToolResult):
        return result
    if result and getattr(result[0], "text", None):
        try:
            return json.loads(result[0].text)
        except json.JSONDecodeError:
            return result[0].text
    return result


@pytest.mark.asyncio
async def test_daily_tools_roundtrip_and_changelog(database):
    factory, user_id = database
    principal_token = current_principal.set(McpPrincipal(user_id, uuid4(), frozenset({"read", "write"})))
    settings = Settings(database_url="sqlite+aiosqlite:///:memory:", jwt_secret="test")
    server = create_mcp_server(factory, settings)
    try:
        tag = await tool_result(server, "daily_upsert_tag", {"name": "MCP", "color_hex": "#112233", "opacity": 0.4})
        task = await tool_result(server, "daily_create_task", {"title": "MCP task", "due_at": "2026-11-29T09:00:00+08:00", "tag_ids": [tag["id"]], "subtasks": ["child"]})
        assert task["title"] == "MCP task"
        assert task["subtasks"][0]["title"] == "child"
        assert tag["color_hex"] == "#112233"
        week = await tool_result(server, "daily_get_week_view", {"week_start": "2026-11-23"})
        assert week["tasks"]
        assert week["tasks"][0]["tags"][0]["color_hex"] == "#112233"
        assert week["tasks"][0]["tags"][0]["opacity"] == 0.4
        assert week["days"][0]["date"] == "2026-11-23"
        focus = await tool_result(server, "daily_start_focus", {"mode": "stopwatch"})
        stopped = await tool_result(server, "daily_stop_focus", {"focus_id": focus["id"], "actual_seconds": 60})
        assert stopped["status"] == "completed"
        assert (await tool_result(server, "daily_get_focus_stats", {}))["total_seconds"] == 60
        habit = await tool_result(server, "daily_create_habit", {"name": "Read", "frequency": {"type": "daily"}})
        checkin = await tool_result(server, "daily_checkin_habit", {"habit_id": habit["id"], "checkin_date": "2026-11-29"})
        assert checkin["count"] == 1
        assert (await tool_result(server, "daily_get_habit_stats", {"habit_id": habit["id"]}))["days_checked_in"] == 1
        async with factory() as session:
            changes = (await session.execute(select(SyncChangelog))).scalars().all()
            types = {change.entity_type for change in changes}
            assert {"task", "subtask", "tag", "focus_session", "habit", "habit_checkin"} <= types
            task_change = next(change for change in changes if change.entity_type == "task")
            assert task_change.version >= 1
            assert task_change.payload_json["title"] == "MCP task"
        read_only = current_principal.set(McpPrincipal(user_id, uuid4(), frozenset({"read"})))
        with pytest.raises(Exception, match="write"):
            await tool_result(server, "daily_create_task", {"title": "blocked"})
        current_principal.reset(read_only)
    finally:
        current_principal.reset(principal_token)


@pytest.mark.asyncio
async def test_pat_middleware_rejects_missing_pat(database):
    factory, _ = database
    app = create_mcp_asgi_app(factory, Settings(database_url="sqlite+aiosqlite:///:memory:", jwt_secret="test"))
    with TestClient(app) as client:
        response = client.post("/", json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
    assert response.status_code == 401


@pytest.mark.asyncio
async def test_mounted_mcp_asgi_authenticates_and_serves_initialize(database):
    factory, user_id = database
    token = token_value("mounted", "secret")
    async with factory() as session:
        session.add(McpToken(user_id=user_id, key_prefix="mounted", token_hash=hashlib.sha256(token.encode()).hexdigest(), name="mounted", scopes_json=["read", "write"]))
        await session.commit()
        await authenticate_token(session, f"Bearer {token}")
    app = FastAPI()
    app.mount("/mcp", create_mcp_asgi_app(factory, Settings(database_url="sqlite+aiosqlite:///:memory:", jwt_secret="test")))
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://localhost:8080") as client:
        response = await client.post(
                "/mcp/",
            headers={"Authorization": f"Bearer {token}", "Accept": "application/json, text/event-stream"},
            json={"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}}},
        )
    assert response.status_code == 200, response.text


@pytest.mark.asyncio
async def test_mcp_singleton_lifespan_concurrency_isolation_and_get_405(database):
    import asyncio
    from app.db.models import Task

    factory, user_a = database
    user_b = uuid4()
    async with factory() as session:
        session.add(User(id=user_b, phone_e164="+15555550199"))
        await session.flush()
        session.add(Task(user_id=user_a, title="Task for A", status="todo"))
        session.add(Task(user_id=user_b, title="Task for B", status="todo"))
        await session.commit()

    jwt_secret = "test-secret-key-for-mcp-concurrency-32bytes"
    settings = Settings(database_url="sqlite+aiosqlite:///:memory:", jwt_secret=jwt_secret)
    mcp_asgi = create_mcp_asgi_app(factory, settings)

    def make_jwt(uid):
        return jwt.encode(
            {
                "sub": str(uid),
                "jti": str(uuid4()),
                "typ": "mcp_oauth",
                "scopes": ["read", "write"],
                "aud": "https://localhost:8080/mcp/",
                "exp": datetime.now(UTC) + timedelta(minutes=10),
            },
            jwt_secret,
            algorithm="HS256",
        )

    token_a = make_jwt(user_a)
    token_b = make_jwt(user_b)

    app = FastAPI()
    app.mount("/mcp", mcp_asgi)

    async with mcp_asgi.lifespan():
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="https://localhost:8080",
        ) as client:
            # GET /mcp/ in stateless mode must return 405 instead of hanging open as SSE
            get_resp = await client.get(
                "/mcp/",
                headers={"Authorization": f"Bearer {token_a}", "Accept": "text/event-stream"},
            )
            assert get_resp.status_code == 405
            assert get_resp.headers.get("allow") == "POST"

            async def call_list_tasks(tok: str, idx: int):
                resp = await client.post(
                    "/mcp/",
                    headers={
                        "Authorization": f"Bearer {tok}",
                        "Accept": "application/json, text/event-stream",
                    },
                    json={
                        "jsonrpc": "2.0",
                        "id": idx,
                        "method": "tools/call",
                        "params": {"name": "daily_list_tasks", "arguments": {}},
                    },
                )
                assert resp.status_code == 200, resp.text
                payload = resp.json()
                assert "result" in payload, payload
                return payload["result"]

            # Fire 20 concurrent requests alternating between user A and user B
            results = await asyncio.gather(
                *[call_list_tasks(token_a if i % 2 == 0 else token_b, i) for i in range(20)]
            )
            for i, res in enumerate(results):
                text = json.dumps(res)
                if i % 2 == 0:
                    assert "Task for A" in text
                    assert "Task for B" not in text
                else:
                    assert "Task for B" in text
                    assert "Task for A" not in text
