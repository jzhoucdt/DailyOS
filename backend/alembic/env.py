import asyncio
from logging.config import fileConfig
from pathlib import Path

from alembic import context
from sqlalchemy.engine import Connection

from app.core.config import DatabaseSettings
from app.db.models import Base
from app.db.session import create_db_engine, normalize_database_url

config = context.config
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

target_metadata = Base.metadata
env_file = Path(config.config_file_name or "alembic.ini").resolve().with_name(".env")
database_url = DatabaseSettings(_env_file=env_file).database_url


def run_migrations_offline() -> None:
    context.configure(
        url=normalize_database_url(database_url),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )
    with context.begin_transaction():
        context.run_migrations()


def run_migrations(connection: Connection) -> None:
    context.configure(
        connection=connection,
        target_metadata=target_metadata,
        compare_server_default=True,
    )
    with context.begin_transaction():
        context.run_migrations()


async def run_migrations_online() -> None:
    # SQLite batch migrations rebuild tables referenced by other tables.
    engine = create_db_engine(database_url, sqlite_foreign_keys=False)
    try:
        async with engine.connect() as connection:
            await connection.run_sync(run_migrations)
            if engine.dialect.name == "sqlite":
                violations = await connection.exec_driver_sql("PRAGMA foreign_key_check")
                if violations.first() is not None:
                    raise RuntimeError("Migration left invalid foreign keys")
    finally:
        await engine.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    asyncio.run(run_migrations_online())
