import secrets
from datetime import UTC, datetime
from typing import Annotated, Literal, NotRequired, TypedDict
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    Field,
    StringConstraints,
    field_validator,
)
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.dialects.postgresql import insert as postgres_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.api.v1.announcements import AnnouncementLevel, AnnouncementResponse, UtcTimestamp
from app.core.security import as_utc
from app.db.models import InviteCode, SystemAnnouncement, User
from app.db.session import get_session
from app.services.sync_engine import acquire_user_sync_lock

INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
InviteStatus = Literal["active", "exhausted", "expired", "revoked"]
UtcInput = Annotated[AwareDatetime, AfterValidator(as_utc)]
AnnouncementTitle = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
]
AnnouncementMessage = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


def _check_admin(user: User) -> None:
    if user.is_active is not True or user.is_admin is not True:
        raise HTTPException(403, "Administrator access required")


async def require_admin(current_user: User = Depends(get_current_user)) -> User:
    _check_admin(current_user)
    return current_user


router = APIRouter(prefix="/admin", tags=["admin"], dependencies=[Depends(require_admin)])
AdminUser = Annotated[User, Depends(require_admin)]
DbSession = Annotated[AsyncSession, Depends(get_session)]


class InviteCreate(BaseModel):
    note: str | None = None
    max_uses: int = Field(default=1, ge=1, le=2_147_483_647)
    expires_at: UtcInput | None = None
    code: str | None = None

    @field_validator("code")
    @classmethod
    def normalize_code(cls, value: str | None) -> str | None:
        if value is None:
            return None
        code = value.strip().upper()
        if not 1 <= len(code) <= 64:
            raise ValueError("Invite code must be 1 to 64 characters")
        return code


class InviteResponse(BaseModel):
    id: UUID
    code: str
    note: str | None
    max_uses: int
    used_count: int
    expires_at: UtcTimestamp | None
    revoked_at: UtcTimestamp | None
    created_by: UUID | None
    created_by_username: str | None
    created_at: UtcTimestamp
    status: InviteStatus


class UserUpdate(TypedDict):
    is_admin: NotRequired[bool]
    is_active: NotRequired[bool]


class AdminUserResponse(BaseModel):
    id: UUID
    username: str | None
    email: str | None
    is_admin: bool
    is_active: bool
    created_at: UtcTimestamp
    invited_by_code_id: UUID | None
    invited_by_code: str | None


class AnnouncementCreate(BaseModel):
    title: AnnouncementTitle
    message: AnnouncementMessage
    level: AnnouncementLevel = "info"
    starts_at: UtcInput | None = None
    ends_at: UtcInput | None = None
    is_active: bool = True
    dismissible: bool = True


class AnnouncementUpdate(TypedDict):
    title: NotRequired[AnnouncementTitle]
    message: NotRequired[AnnouncementMessage]
    level: NotRequired[AnnouncementLevel]
    starts_at: NotRequired[UtcInput | None]
    ends_at: NotRequired[UtcInput | None]
    is_active: NotRequired[bool]
    dismissible: NotRequired[bool]


def _invite_response(invite: InviteCode, creator: str | None, now: datetime) -> InviteResponse:
    invite_status: InviteStatus = "active"
    if invite.revoked_at is not None:
        invite_status = "revoked"
    elif invite.expires_at is not None and as_utc(invite.expires_at) <= now:
        invite_status = "expired"
    elif invite.used_count >= invite.max_uses:
        invite_status = "exhausted"
    return InviteResponse(
        id=invite.id,
        code=invite.code,
        note=invite.note,
        max_uses=invite.max_uses,
        used_count=invite.used_count,
        expires_at=invite.expires_at,
        revoked_at=invite.revoked_at,
        created_by=invite.created_by,
        created_by_username=creator,
        created_at=invite.created_at,
        status=invite_status,
    )


def _generate_invite_code() -> str:
    first = "".join(secrets.choice(INVITE_ALPHABET) for _ in range(4))
    second = "".join(secrets.choice(INVITE_ALPHABET) for _ in range(4))
    return f"DAILY-{first}-{second}"


@router.get("/invites")
async def list_invites(db: DbSession) -> list[InviteResponse]:
    rows = await db.execute(
        select(InviteCode, User.username)
        .outerjoin(User, InviteCode.created_by == User.id)
        .order_by(InviteCode.created_at.desc(), InviteCode.id.desc())
    )
    now = datetime.now(UTC)
    return [_invite_response(invite, creator, now) for invite, creator in rows]


@router.post("/invites", status_code=status.HTTP_201_CREATED)
async def create_invite(payload: InviteCreate, current_user: AdminUser, db: DbSession) -> InviteResponse:
    insert = postgres_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
    for _ in range(5):
        invite = await db.scalar(
            insert(InviteCode)
            .values(
                code=payload.code or _generate_invite_code(),
                note=payload.note,
                max_uses=payload.max_uses,
                expires_at=payload.expires_at,
                created_by=current_user.id,
            )
            .on_conflict_do_nothing(index_elements=[InviteCode.code])
            .returning(InviteCode)
        )
        if invite is not None:
            await db.commit()
            return _invite_response(invite, current_user.username, datetime.now(UTC))
        if payload.code is not None:
            raise HTTPException(409, "Invite code already exists")
    raise HTTPException(503, "Unable to generate a unique invite code")


@router.post("/invites/{invite_id}/revoke")
async def revoke_invite(invite_id: UUID, db: DbSession) -> InviteResponse:
    now = datetime.now(UTC)
    invite = await db.scalar(
        update(InviteCode)
        .where(InviteCode.id == invite_id)
        .values(revoked_at=func.coalesce(InviteCode.revoked_at, now))
        .returning(InviteCode)
    )
    if invite is None:
        raise HTTPException(404, "Invite code not found")
    creator = await db.scalar(select(User.username).where(User.id == invite.created_by))
    await db.commit()
    return _invite_response(invite, creator, now)


def _user_response(user: User, invite_code: str | None) -> AdminUserResponse:
    return AdminUserResponse(
        id=user.id,
        username=user.username,
        email=user.email,
        is_admin=user.is_admin,
        is_active=user.is_active,
        created_at=user.created_at,
        invited_by_code_id=user.invited_by_code_id,
        invited_by_code=invite_code,
    )


def _users_with_invites():
    return select(User, InviteCode.code).outerjoin(InviteCode, User.invited_by_code_id == InviteCode.id)


@router.get("/users")
async def list_users(db: DbSession) -> list[AdminUserResponse]:
    rows = await db.execute(_users_with_invites().order_by(User.created_at.desc(), User.id.desc()))
    return [_user_response(user, invite_code) for user, invite_code in rows]


@router.patch("/users/{user_id}")
async def update_user(
    user_id: UUID, payload: UserUpdate, current_user: AdminUser, db: DbSession,
) -> AdminUserResponse:
    if user_id == current_user.id and payload.get("is_active") is False:
        raise HTTPException(400, "Cannot disable your own account")

    # Permission changes must share one lock because they can target different users.
    if db.get_bind().dialect.name == "postgresql":
        await db.execute(text("SELECT pg_advisory_xact_lock(hashtext('dailyos-admin-users'), 0)"))
    else:
        await acquire_user_sync_lock(db, current_user.id)
    await db.refresh(current_user)
    _check_admin(current_user)

    row = (await db.execute(_users_with_invites().where(User.id == user_id))).one_or_none()
    if row is None:
        raise HTTPException(404, "User not found")
    user, invite_code = row
    removes_admin = payload.get("is_admin") is False or payload.get("is_active") is False
    if user.is_admin and user.is_active and removes_admin:
        other_admin = await db.scalar(
            select(User.id)
            .where(User.id != user_id, User.is_admin.is_(True), User.is_active.is_(True))
            .limit(1)
        )
        if other_admin is None:
            raise HTTPException(400, "Cannot remove or disable the last active administrator")

    for key, value in payload.items():
        setattr(user, key, value)
    await db.commit()
    return _user_response(user, invite_code)


def _check_announcement_window(starts_at: datetime | None, ends_at: datetime | None) -> None:
    if starts_at is not None and ends_at is not None and as_utc(ends_at) <= as_utc(starts_at):
        raise HTTPException(422, "ends_at must be after starts_at")


@router.get("/announcements")
async def list_announcements(db: DbSession) -> list[AnnouncementResponse]:
    announcements = await db.scalars(
        select(SystemAnnouncement)
        .order_by(SystemAnnouncement.created_at.desc(), SystemAnnouncement.id.desc())
    )
    return [AnnouncementResponse.model_validate(announcement) for announcement in announcements]


@router.post("/announcements", status_code=status.HTTP_201_CREATED)
async def create_announcement(
    payload: AnnouncementCreate, current_user: AdminUser, db: DbSession,
) -> AnnouncementResponse:
    _check_announcement_window(payload.starts_at, payload.ends_at)
    announcement = SystemAnnouncement(created_by=current_user.id, **payload.model_dump())
    db.add(announcement)
    await db.commit()
    return AnnouncementResponse.model_validate(announcement)


@router.patch("/announcements/{announcement_id}")
async def update_announcement(
    announcement_id: UUID, payload: AnnouncementUpdate, current_user: AdminUser, db: DbSession,
) -> AnnouncementResponse:
    if db.get_bind().dialect.name == "sqlite":
        await acquire_user_sync_lock(db, current_user.id)
    announcement = await db.scalar(
        select(SystemAnnouncement).where(SystemAnnouncement.id == announcement_id).with_for_update()
    )
    if announcement is None:
        raise HTTPException(404, "Announcement not found")
    _check_announcement_window(
        payload.get("starts_at", announcement.starts_at), payload.get("ends_at", announcement.ends_at)
    )
    for key, value in payload.items():
        setattr(announcement, key, value)
    await db.commit()
    return AnnouncementResponse.model_validate(announcement)


@router.delete("/announcements/{announcement_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_announcement(announcement_id: UUID, db: DbSession) -> Response:
    deleted_id = await db.scalar(
        delete(SystemAnnouncement)
        .where(SystemAnnouncement.id == announcement_id)
        .returning(SystemAnnouncement.id)
    )
    if deleted_id is None:
        raise HTTPException(404, "Announcement not found")
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
