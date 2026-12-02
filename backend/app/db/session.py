from collections.abc import AsyncIterator

from fastapi import Request
from sqlalchemy import event
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, create_async_engine


def normalize_database_url(database_url: str) -> URL:
    try:
        url = make_url(database_url)
    except (ArgumentError, ValueError):
        raise ValueError("DATABASE_URL is not a valid SQLAlchemy URL") from None

    backend = url.get_backend_name()
    if backend in {"postgres", "postgresql"}:
        return url.set(drivername="postgresql+asyncpg")
    if backend == "sqlite":
        return url.set(drivername="sqlite+aiosqlite")
    raise ValueError("DATABASE_URL must use PostgreSQL or SQLite")


def create_db_engine(database_url: str, *, sqlite_foreign_keys: bool = True) -> AsyncEngine:
    url = normalize_database_url(database_url)
    if url.get_backend_name() == "sqlite":
        engine = create_async_engine(url)

        @event.listens_for(engine.sync_engine, "connect")
        def enable_foreign_keys(dbapi_connection, _connection_record) -> None:
            cursor = dbapi_connection.cursor()
            try:
                cursor.execute(f"PRAGMA foreign_keys={int(sqlite_foreign_keys)}")
            finally:
                cursor.close()

        return engine

    return create_async_engine(
        url,
        pool_size=15,
        max_overflow=15,
        pool_timeout=15,
        pool_pre_ping=True,
        pool_recycle=1800,
        connect_args={
            "server_settings": {
                "tcp_keepalives_idle": "60",
                "tcp_keepalives_interval": "15",
                "tcp_keepalives_count": "4",
                "statement_timeout": "15000",
            },
        },
    )


async def get_session(request: Request) -> AsyncIterator[AsyncSession]:
    async with request.app.state.session_factory() as session:
        yield session
