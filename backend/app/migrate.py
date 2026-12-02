"""Wait for the database, then apply migrations exactly once per deployment."""

import asyncio

from alembic import command
from alembic.config import Config
from sqlalchemy.exc import OperationalError

from app.core.config import DatabaseSettings
from app.db.session import create_db_engine


async def wait_for_database() -> None:
    engine = create_db_engine(DatabaseSettings().database_url)
    try:
        for attempt in range(30):
            try:
                async with engine.connect() as connection:
                    await connection.exec_driver_sql("SELECT 1")
                return
            except (OSError, OperationalError):
                if attempt == 29:
                    raise
                await asyncio.sleep(2)
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(wait_for_database())
    command.upgrade(Config("alembic.ini"), "head")
