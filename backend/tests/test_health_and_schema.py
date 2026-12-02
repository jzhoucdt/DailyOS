import pytest
from fastapi.testclient import TestClient
from sqlalchemy import inspect

from app.core.config import Settings
from app.db.models import Base
from app.db.session import create_db_engine
from app.main import create_app

SQLITE_TEST_URL = "sqlite+aiosqlite:///:memory:"


def test_health_routes_and_cors() -> None:
    origin = "https://app.example.test"
    settings = Settings(
        database_url=SQLITE_TEST_URL,
        jwt_secret="test-only-secret",
        cors_origins=[origin],
    )

    with TestClient(create_app(settings)) as client:
        for route, payload in (
            ("/api/v1/healthz", {"status": "ok", "version": "0.1.10"}),
            ("/healthz", {"status": "ok"}),
        ):
            response = client.get(route, headers={"Origin": origin})
            assert response.status_code == 200
            assert response.json() == payload
            assert response.headers["access-control-allow-origin"] == origin


@pytest.mark.asyncio
async def test_all_models_create_in_sqlite() -> None:
    engine = create_db_engine(SQLITE_TEST_URL)
    try:
        async with engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
            table_names = await connection.run_sync(
                lambda conn: inspect(conn).get_table_names()
            )
            avatar_keys = await connection.run_sync(
                lambda conn: inspect(conn).get_foreign_keys("users")
            )
            assert (
                await connection.exec_driver_sql("PRAGMA foreign_keys")
            ).scalar_one() == 1
    finally:
        await engine.dispose()

    assert len(avatar_keys) == 1
    assert avatar_keys[0]["constrained_columns"] == ["id", "avatar_file_id"]
    assert avatar_keys[0]["referred_table"] == "attachments"
    assert avatar_keys[0]["referred_columns"] == ["user_id", "id"]
    assert set(table_names) == {
        "app_releases",
        "attachments",
        "device_sessions",
        "focus_sessions",
        "habit_checkins",
        "habits",
        "mcp_oauth_grants",
        "mcp_tokens",
        "processed_mutations",
        "projects",
        "smart_filters",
        "sms_otp_codes",
        "subtasks",
        "sync_changelog",
        "tags",
        "task_comments",
        "tasks",
        "user_preferences",
        "users",
    }
