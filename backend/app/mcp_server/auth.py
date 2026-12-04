"""Personal access token authentication for the MCP endpoint."""

from __future__ import annotations

import hashlib
import hmac
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import McpToken, User

TOKEN_PATTERN = re.compile(r"^dos_pat_([A-Za-z0-9]{1,32})_([A-Za-z0-9_-]+)$")


@dataclass(frozen=True)
class McpPrincipal:
    user_id: UUID
    token_id: UUID
    scopes: frozenset[str]


class AuthenticationError(Exception):
    """Raised when the supplied personal access token is unusable."""


class AccountDisabledError(AuthenticationError):
    """Raised when a credential belongs to a disabled account."""


class ScopeError(Exception):
    """Raised when a token does not grant the required operation."""


async def authenticate_token(
    session: AsyncSession,
    authorization: str | None,
    client_ip: str | None = None,
) -> McpPrincipal:
    parts = (authorization or "").split()
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise AuthenticationError("Missing bearer token")
    token = parts[1]
    match = TOKEN_PATTERN.fullmatch(token)
    if match is None:
        raise AuthenticationError("Invalid token")

    prefix = match.group(1)
    result = await session.execute(select(McpToken).where(McpToken.key_prefix == prefix))
    candidates = result.scalars().all()
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    now = datetime.now(UTC)
    found = next(
        (
            candidate
            for candidate in candidates
            if hmac.compare_digest(candidate.token_hash, token_hash)
        ),
        None,
    )
    if found is None or found.revoked_at is not None:
        raise AuthenticationError("Invalid token")
    if found.expires_at is not None:
        expires_at = found.expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=UTC)
        if expires_at <= now:
            raise AuthenticationError("Expired token")

    if not await session.scalar(select(User.is_active).where(User.id == found.user_id)):
        raise AccountDisabledError("Account is disabled")
    principal = McpPrincipal(found.user_id, found.id, frozenset(found.scopes_json or []))
    last_used = found.last_used_at
    if last_used is not None and last_used.tzinfo is None:
        last_used = last_used.replace(tzinfo=UTC)
    if last_used is None or (now - last_used).total_seconds() >= 60 or found.last_ip != client_ip:
        found.last_used_at = now
        found.last_ip = client_ip
        await session.commit()
    return principal


def require_scope(principal: McpPrincipal, scope: str) -> None:
    if scope not in principal.scopes and "admin" not in principal.scopes:
        raise ScopeError(f"Token requires the {scope!r} scope")
