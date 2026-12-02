"""Account creation and password verification shared by API and MCP OAuth."""

import hashlib
import hmac
import re
import secrets

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Project, User
from app.services.sync_engine import record_change

ITERATIONS = 600_000
DUMMY_HASH = f"pbkdf2_sha256${ITERATIONS}${'0' * 32}${'0' * 64}"
DEFAULT_PROJECT_NAMES = ("课程", "自主学习", "科研", "家教·工作", "生活", "复盘")


def _derive(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), ITERATIONS).hex()


def _hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    return f"pbkdf2_sha256${ITERATIONS}${salt}${_derive(password, salt)}"


def _verify(password: str, encoded: str) -> bool:
    algorithm, iterations, salt, expected = encoded.split("$")
    if algorithm != "pbkdf2_sha256" or iterations != str(ITERATIONS):
        return False
    return hmac.compare_digest(_derive(password, salt), expected)


async def authenticate_password(session: AsyncSession, identifier: str, password: str) -> User | None:
    identifier = identifier.strip().lower()
    if not identifier or len(identifier) > 254 or not password or len(password) > 1024:
        return None
    field = User.email if "@" in identifier else User.username
    user = await session.scalar(select(User).where(field == identifier))
    encoded = (user.password_hash if user else None) or DUMMY_HASH
    valid = await run_in_threadpool(_verify, password, encoded)
    return user if valid and user and user.password_hash else None


async def seed_projects(session: AsyncSession, user: User) -> None:
    projects = [
        Project(user_id=user.id, name=name, sort_order=position)
        for position, name in enumerate(DEFAULT_PROJECT_NAMES)
    ]
    session.add_all(projects)
    await session.flush()
    for project in projects:
        record_change(session, "project", project)


async def create_account(
    session: AsyncSession, *, username: str | None, email: str | None,
    password: str, is_admin: bool = False, phone: str | None = None,
    with_default_projects: bool = True,
) -> User:
    username = username.strip().lower() if username is not None else None
    email = email.strip().lower() if email is not None else None
    if username is None and email is None:
        raise ValueError("Provide a username or email")
    if username is not None and not re.fullmatch(r"[a-z0-9_.-]{1,64}", username):
        raise ValueError("Username must be 1–64 letters, numbers, dots, underscores or hyphens")
    if email is not None and (len(email) > 254 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email)):
        raise ValueError("Invalid email address")
    if not 8 <= len(password) <= 1024:
        raise ValueError("Password must be 8–1024 characters")
    if phone is not None and not re.fullmatch(r"\+[1-9][0-9]{6,14}", phone):
        raise ValueError("Phone must be in E.164 format")
    user = User(
        username=username, email=email, nickname=username,
        password_hash=await run_in_threadpool(_hash_password, password),
        phone_e164=phone, is_admin=is_admin,
    )
    session.add(user)
    await session.flush()
    if with_default_projects:
        await seed_projects(session, user)
    return user
