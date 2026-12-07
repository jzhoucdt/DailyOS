import hashlib
import re
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.auth import _consume_invite, _needs_setup, _new_login_session, _request_ip
from app.core.config import Settings
from app.db.models import OIDCExchangeCode, User, UserIdentity
from app.db.session import get_session
from app.services.accounts import _hash_password, seed_projects

from app.services.oidc_service import (
    OIDC_STATE_COOKIE,
    OIDC_STATE_TTL,
    OIDCError,
    begin_oidc_login,
    exchange_oidc_token,
    normalize_issuer,
    read_oidc_state,
)

router = APIRouter(prefix="/auth", tags=["auth"])
CALLBACK_PATH = "/api/v1/auth/oidc/callback"
EXCHANGE_PATH = "/api/v1/auth/oidc/exchange"
EXCHANGE_COOKIE = "dailyos_oidc_exchange"
EXCHANGE_TTL = 60
NO_STORE = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}


class OIDCExchangeRequest(BaseModel):
    code: str = Field(min_length=1, max_length=128)
    device_name: str = "DailyOS"
    platform: str = Field(default="unknown", max_length=32)
    client_id: str | None = Field(default=None, max_length=128)


def _enabled(settings: Settings) -> bool:
    return bool(normalize_issuer(settings.oidc_issuer_url) and settings.oidc_client_id.strip())


def _cookie_options(request: Request, path: str) -> dict:
    return {"path": path, "httponly": True, "samesite": "lax", "secure": request.url.scheme == "https"}


def _exchange_hash(code: str, browser_secret: str) -> str:
    return hashlib.sha256(f"{code}.{browser_secret}".encode()).hexdigest()


async def _new_oidc_user(
    db: AsyncSession, settings: Settings, email: str | None, invite: str | None,
) -> User:
    if settings.signup_mode == "closed":
        raise OIDCError("signup_closed")
    if settings.auth_mode == "password" and await _needs_setup(db):
        raise OIDCError("setup_required")
    invite_id = None
    if settings.signup_mode == "invite":
        code = (invite or "").strip().upper()
        if not code:
            raise OIDCError("invite_required")
        try:
            invite_id = await _consume_invite(db, code)
        except HTTPException as exc:
            raise OIDCError("invite_invalid") from exc

    password_hash = await run_in_threadpool(_hash_password, secrets.token_urlsafe(32))
    user = User(email=email, password_hash=password_hash, invited_by_code_id=invite_id)
    db.add(user)
    await db.flush()
    await seed_projects(db, user)
    return user


async def _resolve_user(
    db: AsyncSession, settings: Settings, claims: dict[str, Any], invite: str | None,
) -> User:
    provider = normalize_issuer(settings.oidc_issuer_url)
    subject = claims["sub"]
    user = await db.scalar(
        select(User).join(UserIdentity, UserIdentity.user_id == User.id).where(
            UserIdentity.provider == provider, UserIdentity.subject == subject,
        ),
    )
    if user is None:
        raw_email = claims.get("email")
        email = raw_email.strip() if isinstance(raw_email, str) else ""
        email = email if 0 < len(email) <= 255 else None
        account_email = email.lower() if email and claims.get("email_verified") is True else None
        if account_email and (
            len(account_email) <= 254 and re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", account_email)
        ):
            user = await db.scalar(select(User).where(User.email == account_email))
        else:
            account_email = None
        if user is None:
            user = await _new_oidc_user(db, settings, account_email, invite)
        db.add(UserIdentity(user_id=user.id, provider=provider, subject=subject, email=email))
    if not user.is_active:
        raise OIDCError("account_disabled")
    return user


async def _issue_exchange(
    db: AsyncSession, settings: Settings, claims: dict[str, Any], invite: str | None,
) -> tuple[str, str]:
    code, browser_secret = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
    for attempt in range(2):
        try:
            async with db.begin():
                if db.get_bind().dialect.name == "sqlite":
                    await db.execute(text("BEGIN IMMEDIATE"))
                user = await _resolve_user(db, settings, claims, invite)
                now = datetime.now(UTC)
                await db.execute(delete(OIDCExchangeCode).where(OIDCExchangeCode.expires_at <= now))
                db.add(OIDCExchangeCode(
                    code_hash=_exchange_hash(code, browser_secret),
                    user_id=user.id,
                    expires_at=now + timedelta(seconds=EXCHANGE_TTL),
                ))
            return code, browser_secret
        except IntegrityError as exc:
            # A concurrent callback can create the same identity or verified email.
            if attempt:
                raise OIDCError("login_failed") from exc
    raise AssertionError("Unreachable")


@router.get("/providers")
async def providers(request: Request, response: Response) -> dict:
    settings = request.app.state.settings
    response.headers["Cache-Control"] = "no-store"
    return {"oidc": {"enabled": _enabled(settings), "display_name": settings.oidc_display_name}}


@router.get("/oidc/login")
async def login(request: Request, invite: Annotated[str | None, Query(max_length=64)] = None) -> RedirectResponse:
    settings = request.app.state.settings
    if not _enabled(settings):
        raise HTTPException(404, "OIDC is disabled")
    redirect_uri = settings.oidc_redirect_uri.strip() or f"{request.url.scheme}://{request.url.netloc}{CALLBACK_PATH}"
    try:
        url, cookie = await begin_oidc_login(settings, redirect_uri, invite)
    except OIDCError as exc:
        return RedirectResponse(f"/?{urlencode({'oidc_error': exc.code})}", status_code=302, headers=NO_STORE)
    response = RedirectResponse(url, status_code=302, headers=NO_STORE)
    response.set_cookie(
        OIDC_STATE_COOKIE, cookie, max_age=OIDC_STATE_TTL, **_cookie_options(request, CALLBACK_PATH),
    )
    return response


@router.get("/oidc/callback")
async def callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: AsyncSession = Depends(get_session),
) -> RedirectResponse:
    settings = request.app.state.settings
    browser_secret = None
    try:
        if not _enabled(settings):
            raise OIDCError("login_failed")
        saved_state = read_oidc_state(settings, request.cookies.get(OIDC_STATE_COOKIE), state)
        if error or not code:
            raise OIDCError("login_failed")
        claims = await exchange_oidc_token(settings, code, saved_state)
        exchange_code, browser_secret = await _issue_exchange(db, settings, claims, saved_state.invite_code)
        query = {"oidc_code": exchange_code}
    except OIDCError as exc:
        query = {"oidc_error": exc.code}

    response = RedirectResponse(f"/?{urlencode(query)}", status_code=302, headers=NO_STORE)
    response.delete_cookie(OIDC_STATE_COOKIE, **_cookie_options(request, CALLBACK_PATH))
    if browser_secret:
        response.set_cookie(
            EXCHANGE_COOKIE, browser_secret, max_age=EXCHANGE_TTL, **_cookie_options(request, EXCHANGE_PATH),
        )
    return response


@router.post("/oidc/exchange")
async def exchange(
    payload: OIDCExchangeRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_session),
) -> dict:
    if not _enabled(request.app.state.settings):
        raise HTTPException(404, "OIDC is disabled")
    cookie = request.cookies.get(EXCHANGE_COOKIE)
    if not cookie:
        raise HTTPException(401, "Invalid or expired OIDC exchange code")
    user_id = await db.scalar(
        delete(OIDCExchangeCode).where(
            OIDCExchangeCode.code_hash == _exchange_hash(payload.code, cookie),
            OIDCExchangeCode.expires_at > datetime.now(UTC),
        ).returning(OIDCExchangeCode.user_id),
    )
    if user_id is None:
        raise HTTPException(401, "Invalid or expired OIDC exchange code")
    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(401, "Invalid or expired OIDC exchange code")
    result = await _new_login_session(
        request, db, user, payload.device_name, payload.platform, _request_ip(request), payload.client_id,
    )
    response.headers.update(NO_STORE)
    response.delete_cookie(EXCHANGE_COOKIE, **_cookie_options(request, EXCHANGE_PATH))
    return result
