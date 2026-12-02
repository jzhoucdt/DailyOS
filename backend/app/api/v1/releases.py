from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import dump_model
from app.api.deps import get_current_user
from app.db.models import AppRelease, User
from app.db.session import get_session

router = APIRouter(prefix="/releases", tags=["releases"])


@router.get("/latest")
async def latest_release(platform: Literal["windows", "android"] = Query(...), db: AsyncSession = Depends(get_session)):
    release = await db.scalar(select(AppRelease).where(AppRelease.platform == platform).order_by(AppRelease.version_code.desc()))
    if release is None:
        raise HTTPException(404, "No release published")
    return dump_model(release)


@router.post("", status_code=201)
async def publish_release(data: dict[str, Any], user: User = Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    if not user.is_admin:
        raise HTTPException(403, "Administrator access required")
    required = {"platform", "version_name", "version_code", "changelog", "download_url", "sha256", "signature"}
    missing = required - data.keys()
    if missing:
        raise HTTPException(422, f"Missing fields: {', '.join(sorted(missing))}")
    if data["platform"] not in ("windows", "android"):
        raise HTTPException(422, "Invalid platform")
    release = AppRelease(**{key: data[key] for key in required | ({"is_mandatory"} if "is_mandatory" in data else set())})
    db.add(release)
    await db.commit()
    await db.refresh(release)
    return dump_model(release)
