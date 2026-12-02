"""DailyOS account administration."""

import argparse
import asyncio
from getpass import getpass

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.config import DatabaseSettings
from app.db.session import create_db_engine
from app.services.accounts import create_account


async def _create_user(args: argparse.Namespace, password: str) -> None:
    engine = create_db_engine(DatabaseSettings().database_url)
    try:
        async with async_sessionmaker(engine, expire_on_commit=False).begin() as session:
            user = await create_account(
                session, username=args.username, email=args.email, password=password,
                is_admin=args.admin, phone=args.phone,
            )
        print(f"Created DailyOS user {user.id}")
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    commands = parser.add_subparsers(required=True)
    user = commands.add_parser("create-user", help="Create a DailyOS account")
    user.add_argument("--username")
    user.add_argument("--email")
    user.add_argument("--password", help="Prompt without echo when omitted")
    user.add_argument("--admin", action="store_true")
    user.add_argument("--phone", help="Optional E.164 number for SMS login")
    args = parser.parse_args()
    if not (args.username or args.email):
        user.error("provide --username or --email")
    try:
        asyncio.run(_create_user(args, args.password if args.password is not None else getpass("Password: ")))
    except ValueError as error:
        user.error(str(error))
    except IntegrityError:
        user.error("a user with that username, email or phone already exists")


if __name__ == "__main__":
    main()
