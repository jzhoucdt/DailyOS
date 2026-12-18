from __future__ import annotations

import hashlib
import secrets
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID, uuid4

import jwt
import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import AwareDatetime, BaseModel, Field
from sqlalchemy import func, select, text, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import APP_VERSION
from app.api.deps import get_current_user
from app.api.v1.announcements import AnnouncementResponse, get_active_announcements
from app.core.config import SignupMode
from app.core.security import (
    as_utc,
    create_access_token,
    hash_otp,
    make_refresh_token,
    refresh_token_hash,
    safe_hash_equals,
)
from app.db.models import DeviceSession, InviteCode, McpToken, SmsOtpCode, User
from app.db.session import get_session

from app.services.accounts import authenticate_password, create_account, seed_projects
from app.services.password_login import verify_login_password
from app.services.sync_engine import acquire_user_sync_lock
from app.ws.hub import hub


router = APIRouter(prefix="/auth", tags=["auth"])
GENERIC_OTP_RESPONSE = {"message": "If this phone is eligible, a verification code has been sent."}


class SmsSendRequest(BaseModel):
    phone: str
    template_code: str | None = None
    captcha_verify_param: str | None = None


PhoneRequest = SmsSendRequest


class VerifyRequest(BaseModel):
    phone: str
    code: str
    device_name: str = "DailyOS"
    platform: str = "unknown"
    client_id: str | None = Field(default=None, max_length=128)


class RefreshRequest(BaseModel):
    refresh_token: str


class PasswordLoginRequest(BaseModel):
    identifier: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=1024)
    device_name: str = "DailyOS"
    platform: str = "unknown"
    client_id: str | None = Field(default=None, max_length=128)


class SetupRequest(BaseModel):
    username: str | None = None
    email: str | None = None
    password: str = Field(min_length=8, max_length=1024)
    device_name: str = "DailyOS"
    platform: str = "unknown"
    client_id: str | None = Field(default=None, max_length=128)


class SignupRequest(SetupRequest):
    captcha_verify_param: str | None = None
    invite_code: str | None = None


class AuthUserResponse(BaseModel):
    id: UUID
    phone: str | None
    nickname: str | None
    username: str | None
    email: str | None
    is_admin: bool
    is_active: bool

    @classmethod
    def from_user(cls, user: User) -> AuthUserResponse:
        return cls(
            id=user.id,
            phone=user.phone_e164,
            nickname=user.nickname,
            username=user.username,
            email=user.email,
            is_admin=user.is_admin,
            is_active=user.is_active,
        )


class AuthConfigResponse(BaseModel):
    auth_mode: Literal["password", "sms"]
    allow_signup: bool
    provider: Literal["none", "aliyun", "turnstile"]
    enabled: bool
    prefix: str
    scene_id: str
    region: str
    site_key: str
    version: str
    signup_mode: SignupMode
    announcements: list[AnnouncementResponse]
    needs_setup: bool


ThemeKey = Literal[
    "accent", "canvas", "sidebar", "surface", "text", "border",
    "priorityHigh", "priorityMedium", "priorityLow", "priorityNone",
]
ThemeColor = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]


class CustomTheme(BaseModel):
    version: Literal[1] = 1
    light: dict[ThemeKey, ThemeColor]
    dark: dict[ThemeKey, ThemeColor]


class ThemeResponse(BaseModel):
    custom_theme: CustomTheme | None
    updated_at: AwareDatetime | None


class ThemeUpdate(ThemeResponse):
    updated_at: AwareDatetime


class PatCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    scopes: list[str] = ["read"]
    expires_at: datetime | None = None


def _normalize_phone(phone: str) -> str:
    value = phone.strip().replace(" ", "").replace("-", "")
    if not value.startswith("+") or not (value[1:].isascii() and value[1:].isdigit()) or not 8 <= len(value) <= 16:
        raise HTTPException(status_code=422, detail="Phone must be in E.164 format")
    return value


def _request_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


async def _get_or_create_user(session: AsyncSession, phone: str, *, allow_create: bool) -> User:
    user = await session.scalar(select(User).where(User.phone_e164 == phone))
    if user is not None:
        return user
    if not allow_create:
        raise HTTPException(400, "Invalid verification code")

    insert = postgres_insert if session.get_bind().dialect.name == "postgresql" else sqlite_insert
    user = await session.scalar(
        insert(User).values(phone_e164=phone).on_conflict_do_nothing(
            index_elements=[User.phone_e164]
        ).returning(User)
    )
    if user is None:
        return (await session.scalars(select(User).where(User.phone_e164 == phone))).one()

    await seed_projects(session, user)
    return user


async def _new_login_session(
    request: Request,
    session: AsyncSession,
    user: User,
    device_name: str,
    platform: str,
    ip: str | None,
    client_id: str | None,
) -> dict:
    await acquire_user_sync_lock(session, user.id)
    await session.refresh(user, ["is_active"])
    if not user.is_active:
        raise HTTPException(403, "Account is disabled")
    now = datetime.now(UTC)
    revoked_ids: list[UUID] = []
    if client_id is not None:
        revoked_ids = (await session.scalars(update(DeviceSession).where(
            DeviceSession.user_id == user.id,
            DeviceSession.client_id == client_id,
            DeviceSession.revoked_at.is_(None),
            DeviceSession.expires_at > now,
        ).values(revoked_at=now).returning(DeviceSession.id))).all()

    refresh = secrets.token_urlsafe(48)
    device = DeviceSession(
        user_id=user.id,
        client_id=client_id,
        device_name=device_name,
        platform=platform,
        refresh_token_hash=refresh_token_hash(refresh),
        family_id=uuid4(),
        used_at=None,
        rotated_to_id=None,
        expires_at=now + timedelta(days=30),
        revoked_at=None,
        last_active_at=now,
        last_ip=ip,
    )
    session.add(device)
    await session.commit()
    await hub.close_sessions(user.id, revoked_ids)
    return {
        "access_token": create_access_token(request, user.id, device.id),
        "refresh_token": refresh,
        "token_type": "bearer",
        "expires_in": 900,
        "session_id": str(device.id),
        "user": AuthUserResponse.from_user(user),
    }


async def _revoke_session_family(session: AsyncSession, user_id: UUID, family_id: UUID) -> None:
    revoked_ids = (await session.scalars(
        update(DeviceSession)
        .where(DeviceSession.user_id == user_id, DeviceSession.family_id == family_id)
        .values(revoked_at=datetime.now(UTC))
        .returning(DeviceSession.id)
    )).all()
    await session.commit()
    await hub.close_sessions(user_id, revoked_ids)


async def _needs_setup(session: AsyncSession) -> bool:
    return not await session.scalar(select(select(User.id).exists()))


async def _require_initial_setup(session: AsyncSession = Depends(get_session)) -> None:
    async with session.begin():
        if not await _needs_setup(session):
            raise HTTPException(403, "Initial setup already completed")


@router.get("/config")
async def auth_config(request: Request, session: AsyncSession = Depends(get_session)) -> AuthConfigResponse:
    return AuthConfigResponse(
        **await captcha_config(request),
        version=APP_VERSION,
        signup_mode=request.app.state.settings.signup_mode,
        announcements=await get_active_announcements(session),
        needs_setup=await _needs_setup(session),
    )


@router.get("/me")
async def auth_me(user: User = Depends(get_current_user)) -> AuthUserResponse:
    return AuthUserResponse.from_user(user)


@router.get("/captcha/config", include_in_schema=False)
async def captcha_config(request: Request) -> dict:
    settings = request.app.state.settings
    return {
        "auth_mode": settings.auth_mode,
        "allow_signup": settings.signup_mode == "open",
        "provider": settings.captcha_provider,
        "enabled": settings.captcha_provider != "none",
        "prefix": settings.aliyun_captcha_prefix,
        "scene_id": settings.aliyun_captcha_scene_id,
        "region": settings.aliyun_captcha_region,
        "site_key": settings.turnstile_site_key,
    }


async def _check_captcha(request: Request, token: str | None) -> None:
    settings = request.app.state.settings
    if settings.captcha_provider == "none":
        return
    if not token:
        raise HTTPException(400, "CAPTCHA verification is required")
    try:
        if settings.captcha_provider == "aliyun":
            from app.services.aliyun_captcha import AliyunCaptchaClient
            verified, _ = await AliyunCaptchaClient(settings).verify(token)
        else:
            async with httpx.AsyncClient(timeout=10) as client:
                response = await client.post(
                    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
                    data={"secret": settings.turnstile_secret_key.get_secret_value(), "response": token},
                )
                response.raise_for_status()
                verified = response.json().get("success") is True
    except Exception:
        raise HTTPException(502, "CAPTCHA provider unavailable") from None
    if not verified:
        raise HTTPException(403, "CAPTCHA verification failed")


async def _sms_allowed(session: AsyncSession, settings, phone: str) -> bool:
    return settings.signup_mode == "open" or await session.scalar(select(User.id).where(User.phone_e164 == phone)) is not None


@router.post("/sms/send")
@router.post("/request-code")
@router.post("/send-code", include_in_schema=False)
async def request_code(
    payload: SmsSendRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> dict:
    settings = request.app.state.settings
    if settings.auth_mode != "sms":
        raise HTTPException(404, "SMS login is disabled")
    await _check_captcha(request, payload.captcha_verify_param)
    phone = _normalize_phone(payload.phone)
    if not await _sms_allowed(session, settings, phone):
        return GENERIC_OTP_RESPONSE.copy()
    if payload.template_code and payload.template_code != settings.aliyun_sms_template_code:
        raise HTTPException(422, "Unsupported SMS template")
    from app.services.aliyun_sms import AliyunSmsClient

    now = datetime.now(UTC)
    recent = await session.scalar(
        select(SmsOtpCode).where(SmsOtpCode.phone_e164 == phone).order_by(SmsOtpCode.created_at.desc()).limit(1)
    )
    if recent and as_utc(recent.created_at) > now - timedelta(seconds=60):
        raise HTTPException(status_code=429, detail="Please wait before requesting another code")
    daily_count = await session.scalar(
        select(func.count()).select_from(SmsOtpCode).where(
            SmsOtpCode.phone_e164 == phone,
            SmsOtpCode.created_at >= now - timedelta(days=1),
        )
    )
    if daily_count >= 10:
        raise HTTPException(status_code=429, detail="Daily SMS limit reached")
    code = f"{secrets.randbelow(1_000_000):06d}"
    otp = SmsOtpCode(
        phone_e164=phone,
        code_hash=hash_otp(code),
        attempts=0,
        max_attempts=5,
        expires_at=now + timedelta(minutes=5),
        consumed_at=None,
        request_ip=_request_ip(request),
    )
    session.add(otp)
    await session.flush()
    try:
        result = await AliyunSmsClient(settings).send_sms_verify_code(phone, code, payload.template_code)
        if result.get("Code") not in ("OK", "Success", None):
            raise RuntimeError("SMS provider rejected request")
    except Exception:
        await session.rollback()
        raise HTTPException(status_code=502, detail="SMS delivery failed") from None
    await session.commit()
    return GENERIC_OTP_RESPONSE.copy()


@router.post("/verify-code")
async def verify_code(
    payload: VerifyRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> dict:
    settings = request.app.state.settings
    if settings.auth_mode != "sms":
        raise HTTPException(404, "SMS login is disabled")
    phone = _normalize_phone(payload.phone)
    if not await _sms_allowed(session, settings, phone):
        raise HTTPException(status_code=400, detail="Invalid verification code")
    now = datetime.now(UTC)
    otp = await session.scalar(
        select(SmsOtpCode).where(
            SmsOtpCode.phone_e164 == phone,
            SmsOtpCode.consumed_at.is_(None),
        ).order_by(SmsOtpCode.created_at.desc()).limit(1).with_for_update()
    )
    if otp is None or as_utc(otp.expires_at) <= now or otp.attempts >= otp.max_attempts:
        raise HTTPException(status_code=400, detail="Invalid or expired verification code")
    if not safe_hash_equals(otp.code_hash, hash_otp(payload.code)):
        await session.execute(
            update(SmsOtpCode)
            .where(
                SmsOtpCode.id == otp.id,
                SmsOtpCode.consumed_at.is_(None),
                SmsOtpCode.attempts < SmsOtpCode.max_attempts,
            )
            .values(attempts=SmsOtpCode.attempts + 1)
            .execution_options(synchronize_session=False)
        )
        await session.commit()
        raise HTTPException(status_code=400, detail="Invalid or expired verification code")
    # Consume in the same transaction as user/session creation so concurrent replays cannot both log in.
    consume_result = await session.execute(
        update(SmsOtpCode)
        .where(
            SmsOtpCode.id == otp.id,
            SmsOtpCode.consumed_at.is_(None),
            SmsOtpCode.expires_at > now,
            SmsOtpCode.attempts < SmsOtpCode.max_attempts,
            SmsOtpCode.code_hash == hash_otp(payload.code),
        )
        .values(consumed_at=now)
        .execution_options(synchronize_session=False)
    )
    if consume_result.rowcount != 1:
        await session.rollback()
        raise HTTPException(status_code=400, detail="Invalid or expired verification code")
    user = await _get_or_create_user(session, phone, allow_create=settings.signup_mode == "open")
    # `_new_login_session` commits OTP consumption and session together.
    return await _new_login_session(
        request, session, user, payload.device_name, payload.platform, _request_ip(request), payload.client_id,
    )


@router.post("/login")
async def password_login(
    payload: PasswordLoginRequest, request: Request, session: AsyncSession = Depends(get_session),
) -> dict:
    if request.app.state.settings.auth_mode != "password":
        raise HTTPException(404, "Password login is disabled")
    user = await verify_login_password(
        request,
        payload.identifier,
        lambda: authenticate_password(session, payload.identifier, payload.password),
    )
    if user is None:
        raise HTTPException(401, "Invalid username, email or password")
    return await _new_login_session(
        request, session, user, payload.device_name, payload.platform, _request_ip(request), payload.client_id,
    )


@router.post("/setup", dependencies=[Depends(_require_initial_setup)])
async def setup(
    payload: SetupRequest, request: Request, session: AsyncSession = Depends(get_session),
) -> dict:
    # Serialize the empty-table check with other setups and all user inserts, including the CLI.
    if session.get_bind().dialect.name == "sqlite":
        await session.execute(text("BEGIN IMMEDIATE"))
    else:
        await session.execute(text("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE"))
    if not await _needs_setup(session):
        raise HTTPException(403, "Initial setup already completed")

    try:
        user = await create_account(
            session, username=payload.username, email=payload.email, password=payload.password, is_admin=True,
        )
    except ValueError as error:
        raise HTTPException(422, str(error)) from None

    # Commit the account, its default projects and the login session together.
    return await _new_login_session(
        request, session, user, payload.device_name, payload.platform, _request_ip(request), payload.client_id,
    )


async def _consume_invite(session: AsyncSession, code: str) -> UUID:
    now = datetime.now(UTC)
    result = await session.execute(
        update(InviteCode)
        .where(
            InviteCode.code == code,
            InviteCode.revoked_at.is_(None),
            (InviteCode.expires_at.is_(None)) | (InviteCode.expires_at > now),
            InviteCode.used_count < InviteCode.max_uses,
        )
        .values(used_count=InviteCode.used_count + 1)
        .execution_options(synchronize_session=False)
    )
    invite = await session.scalar(select(InviteCode).where(InviteCode.code == code))
    if result.rowcount == 1 and invite is not None:
        return invite.id
    if invite is None:
        raise HTTPException(400, "Invalid invite code")
    if invite.revoked_at is not None:
        raise HTTPException(400, "Invite code has been revoked")
    if invite.expires_at is not None and as_utc(invite.expires_at) <= now:
        raise HTTPException(400, "Invite code has expired")
    if invite.used_count >= invite.max_uses:
        raise HTTPException(400, "Invite code is exhausted")
    raise HTTPException(400, "Invalid invite code")


@router.post("/register", status_code=201)
@router.post("/signup", status_code=201)
async def signup(
    payload: SignupRequest, request: Request, session: AsyncSession = Depends(get_session),
) -> AuthUserResponse:
    settings = request.app.state.settings
    if settings.auth_mode != "password" or settings.signup_mode == "closed":
        raise HTTPException(403, "Account signup is disabled")
    code = (payload.invite_code or "").strip().upper()
    if settings.signup_mode == "invite" and not code:
        raise HTTPException(400, "An invite code is required")
    await _check_captcha(request, payload.captcha_verify_param)
    try:
        async with session.begin():
            invite_id = await _consume_invite(session, code) if settings.signup_mode == "invite" else None
            user = await create_account(
                session, username=payload.username, email=payload.email, password=payload.password,
            )
            user.invited_by_code_id = invite_id
            response = AuthUserResponse.from_user(user)
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    except IntegrityError:
        raise HTTPException(409, "That username or email is already in use") from None
    return response


@router.get("/theme")
async def get_theme(user: User = Depends(get_current_user)) -> ThemeResponse:
    timestamp = user.custom_theme_updated_at
    return ThemeResponse(custom_theme=user.custom_theme, updated_at=as_utc(timestamp) if timestamp else None)


@router.put("/theme")
async def put_theme(
    payload: ThemeUpdate,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> ThemeResponse:
    incoming = as_utc(payload.updated_at)
    await acquire_user_sync_lock(session, user.id)
    # Compare in the write so concurrent devices cannot overwrite a newer theme.
    await session.execute(
        update(User.__table__)
        .where(
            User.id == user.id,
            (User.custom_theme_updated_at.is_(None)) | (User.custom_theme_updated_at < incoming),
        )
        .values(
            custom_theme=payload.custom_theme.model_dump() if payload.custom_theme else None,
            custom_theme_updated_at=incoming,
            updated_at=User.updated_at,
        )
    )
    await session.refresh(user, ["custom_theme", "custom_theme_updated_at"])
    await session.commit()
    return await get_theme(user)


@router.post("/refresh")
async def refresh(
    payload: RefreshRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> dict:
    now = datetime.now(UTC)
    token_filter = DeviceSession.refresh_token_hash == refresh_token_hash(payload.refresh_token)
    user_id = await session.scalar(select(DeviceSession.user_id).where(token_filter))
    if user_id is None:
        raise HTTPException(status_code=401, detail="Invalid refresh token")
    await acquire_user_sync_lock(session, user_id)
    device = await session.scalar(select(DeviceSession).where(token_filter).with_for_update())
    if device is None or device.revoked_at is not None or as_utc(device.expires_at) <= now:
        raise HTTPException(status_code=401, detail="Invalid refresh token")
    if not await session.scalar(select(User.is_active).where(User.id == user_id)):
        raise HTTPException(403, "Account is disabled")
    if device.used_at is not None:
        if device.rotated_to_id and now - as_utc(device.used_at) <= timedelta(seconds=10):
            successor = await session.get(DeviceSession, device.rotated_to_id)
            if successor is not None and successor.revoked_at is None:
                user_id = device.user_id
                successor_id = successor.id
                same_token = make_refresh_token(request, payload.refresh_token, successor_id)
                await session.rollback()
                return {
                    "access_token": create_access_token(request, user_id, successor_id),
                    "refresh_token": same_token,
                    "token_type": "bearer",
                    "expires_in": 900,
                    "session_id": str(successor_id),
                }
        await _revoke_session_family(session, device.user_id, device.family_id)
        raise HTTPException(status_code=401, detail="Refresh token reuse detected")
    successor_id = uuid4()
    next_token = make_refresh_token(request, payload.refresh_token, successor_id)
    successor = DeviceSession(
        id=successor_id,
        user_id=device.user_id,
        client_id=device.client_id,
        device_name=device.device_name,
        platform=device.platform,
        refresh_token_hash=refresh_token_hash(next_token),
        family_id=device.family_id,
        used_at=None,
        rotated_to_id=None,
        expires_at=now + timedelta(days=30),
        revoked_at=None,
        last_active_at=now,
        last_ip=_request_ip(request),
    )
    session.add(successor)
    await session.flush()
    device.used_at = now
    device.rotated_to_id = successor_id
    await session.commit()
    return {
        "access_token": create_access_token(request, device.user_id, successor_id),
        "refresh_token": next_token,
        "token_type": "bearer",
        "expires_in": 900,
        "session_id": str(successor_id),
    }


@router.get("/sessions")
async def list_sessions(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[dict]:
    devices = (await session.scalars(select(DeviceSession).where(
        DeviceSession.user_id == user.id, DeviceSession.revoked_at.is_(None),
        DeviceSession.used_at.is_(None), DeviceSession.expires_at > datetime.now(UTC),
    ).order_by(DeviceSession.last_active_at.desc()))).all()
    return [{"id": str(item.id), "device_name": item.device_name, "platform": item.platform, "created_at": item.created_at, "last_active_at": item.last_active_at, "last_ip": item.last_ip, "expires_at": item.expires_at} for item in devices]


@router.post("/sessions/revoke-others")
async def revoke_other_sessions(
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict[str, int]:
    await acquire_user_sync_lock(session, user.id)
    now = datetime.now(UTC)
    current_family_id = await session.scalar(select(DeviceSession.family_id).where(
        DeviceSession.id == request.state.current_session_id,
        DeviceSession.user_id == user.id,
        DeviceSession.revoked_at.is_(None),
        DeviceSession.expires_at > now,
    ))
    if current_family_id is None:
        raise HTTPException(status_code=401, detail="Invalid or expired access token")

    # Access tokens can still reference a rotated row. Preserve this device's
    # successor and revoke usable predecessors of other devices as well.
    revoked = (await session.execute(update(DeviceSession).where(
        DeviceSession.user_id == user.id,
        DeviceSession.family_id != current_family_id,
        DeviceSession.revoked_at.is_(None),
        DeviceSession.expires_at > now,
    ).values(revoked_at=now).returning(DeviceSession.id, DeviceSession.used_at))).all()
    revoked_count = sum(used_at is None for _, used_at in revoked)
    await session.commit()
    await hub.close_sessions(user.id, [session_id for session_id, _ in revoked])
    return {"revoked_count": revoked_count}


@router.delete("/sessions/{session_id}", status_code=204)
async def kick_session(
    session_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> Response:
    await acquire_user_sync_lock(session, user.id)
    device = await session.scalar(select(DeviceSession).where(DeviceSession.id == session_id, DeviceSession.user_id == user.id))
    if device is None:
        raise HTTPException(status_code=404, detail="Session not found")
    await _revoke_session_family(session, user.id, device.family_id)
    return Response(status_code=204)


@router.get("/pats")
async def list_pats(user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)) -> list[dict]:
    rows = (await session.scalars(select(McpToken).where(McpToken.user_id == user.id, McpToken.revoked_at.is_(None)).order_by(McpToken.created_at.desc()))).all()
    return [{"id": str(item.id), "key_prefix": item.key_prefix, "name": item.name, "scopes": item.scopes_json, "created_at": item.created_at, "expires_at": item.expires_at, "revoked_at": item.revoked_at, "last_used_at": item.last_used_at} for item in rows]


@router.post("/pats", status_code=201)
async def create_pat(payload: PatCreateRequest, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)) -> dict:
    scopes = sorted(set(payload.scopes))
    if not scopes or not set(scopes) <= {"read", "write"}:
        raise HTTPException(status_code=422, detail="Scopes may contain read and write only")
    prefix = secrets.token_hex(4)
    token = f"dos_pat_{prefix}_{secrets.token_urlsafe(24)}"
    row = McpToken(user_id=user.id, key_prefix=prefix, token_hash=hashlib.sha256(token.encode()).hexdigest(), name=payload.name, scopes_json=scopes, expires_at=payload.expires_at, revoked_at=None, last_used_at=None, last_ip=None)
    session.add(row)
    await session.commit()
    return {"id": str(row.id), "token": token, "key_prefix": prefix, "name": row.name, "scopes": scopes, "created_at": row.created_at, "expires_at": row.expires_at}


@router.delete("/pats/{pat_id}", status_code=204)
async def delete_pat(pat_id: UUID, user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)) -> Response:
    row = await session.scalar(select(McpToken).where(McpToken.id == pat_id, McpToken.user_id == user.id))
    if row is None:
        raise HTTPException(status_code=404, detail="PAT not found")
    row.revoked_at = datetime.now(UTC)
    await session.commit()
    return Response(status_code=204)
