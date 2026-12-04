from __future__ import annotations

import hashlib
import hmac
import base64
import secrets
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import DeviceSession, McpToken, User
from app.db.session import get_session

bearer = HTTPBearer(auto_error=False)


def as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _secret(request: Request) -> str:
    return request.app.state.settings.jwt_secret.get_secret_value()


def decode_access_token(token: str, settings) -> dict[str, Any]:
    return jwt.decode(token, settings.jwt_secret.get_secret_value(), algorithms=["HS256"])


def create_access_token(request: Request, user_id: UUID, session_id: UUID) -> str:
    now = datetime.now(UTC)
    return jwt.encode(
        {"sub": str(user_id), "sid": str(session_id), "iat": now, "exp": now + timedelta(minutes=15)},
        _secret(request),
        algorithm="HS256",
    )


def refresh_token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def make_refresh_token(request: Request, old_token: str, session_id: UUID) -> str:
    secret = _secret(request).encode()
    raw = hmac.new(secret, f"refresh:{old_token}:{session_id}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    session: AsyncSession = Depends(get_session),
) -> User:
    unauthorized = HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired access token")
    if credentials is None:
        raise unauthorized
    try:
        claims = decode_access_token(credentials.credentials, request.app.state.settings)
        user_id, session_id = UUID(claims["sub"]), UUID(claims["sid"])
    except (jwt.PyJWTError, KeyError, ValueError, TypeError):
        raise unauthorized from None
    device = await session.get(DeviceSession, session_id)
    if device is None or device.user_id != user_id or device.revoked_at is not None or as_utc(device.expires_at) <= datetime.now(UTC):
        raise unauthorized
    user = await session.get(User, user_id)
    if user is None:
        raise unauthorized
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is disabled")
    device.last_active_at = datetime.now(UTC)
    request.state.current_session_id = device.id
    return user


def hash_otp(code: str) -> str:
    return hashlib.sha256(code.encode()).hexdigest()


def safe_hash_equals(expected: str, actual: str) -> bool:
    return hmac.compare_digest(expected, actual)


async def verify_pat(token: str, session: AsyncSession) -> McpToken | None:
    """Resolve a PAT by its public prefix and verify its full digest in constant time."""
    parts = token.split("_", 3)
    if (
        len(parts) != 4
        or parts[0:2] != ["dos", "pat"]
        or len(parts[2]) != 8
        or len(parts[3]) != 32
    ):
        return None
    candidates = await session.scalars(
        select(McpToken).where(McpToken.key_prefix == parts[2], McpToken.revoked_at.is_(None))
    )
    expected = hashlib.sha256(token.encode()).hexdigest()
    now = datetime.now(UTC)
    for row in candidates:
        if row.expires_at is not None and as_utc(row.expires_at) <= now:
            continue
        if hmac.compare_digest(row.token_hash, expected):
            row.last_used_at = now
            return row
    return None
