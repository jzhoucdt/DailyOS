from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import AfterValidator, BaseModel, ConfigDict
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import as_utc
from app.db.models import SystemAnnouncement
from app.db.session import get_session

router = APIRouter(prefix="/announcements", tags=["announcements"])

AnnouncementLevel = Literal["info", "warning", "maintenance"]
UtcTimestamp = Annotated[datetime, AfterValidator(as_utc)]


class AnnouncementResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    message: str
    level: AnnouncementLevel
    starts_at: UtcTimestamp | None
    ends_at: UtcTimestamp | None
    is_active: bool
    dismissible: bool
    created_by: UUID | None
    created_at: UtcTimestamp


async def get_active_announcements(db: AsyncSession) -> list[AnnouncementResponse]:
    now = datetime.now(UTC)
    announcements = await db.scalars(
        select(SystemAnnouncement)
        .where(
            SystemAnnouncement.is_active.is_(True),
            or_(SystemAnnouncement.starts_at.is_(None), SystemAnnouncement.starts_at <= now),
            or_(SystemAnnouncement.ends_at.is_(None), SystemAnnouncement.ends_at > now),
        )
        .order_by(SystemAnnouncement.created_at.desc(), SystemAnnouncement.id.desc())
    )
    return [AnnouncementResponse.model_validate(announcement) for announcement in announcements]


@router.get("/active")
async def active_announcements(
    db: AsyncSession = Depends(get_session),
) -> list[AnnouncementResponse]:
    return await get_active_announcements(db)
