from typing import Any, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import dump_model
from app.api.v1.admin import require_admin
from app.db.models import AppRelease
from app.db.session import get_session

router = APIRouter(prefix="/releases", tags=["releases"])
PUBLIC_RELEASE_HOSTS = {
    "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com",
}


def _trusted_download_url(value: Any, allowed_hosts: list[str]) -> bool:
    if not isinstance(value, str) or any(
        char == "\\" or char.isspace() or ord(char) < 32 or ord(char) == 127 for char in value
    ):
        return False
    try:
        url = urlsplit(value)
        return (
            url.scheme == "https"
            and url.username is None
            and url.password is None
            and url.port in (None, 443)
            and url.hostname in PUBLIC_RELEASE_HOSTS
            and url.hostname in {host.strip().lower() for host in allowed_hosts}
        )
    except ValueError:
        return False


@router.get("/latest")
async def latest_release(platform: Literal["windows", "android"] = Query(...), db: AsyncSession = Depends(get_session)):
    release = await db.scalar(select(AppRelease).where(AppRelease.platform == platform).order_by(AppRelease.version_code.desc()))
    if release is None:
        raise HTTPException(404, "No release published")
    return dump_model(release)


@router.post("", status_code=201, dependencies=[Depends(require_admin)])
async def publish_release(data: dict[str, Any], request: Request, db: AsyncSession = Depends(get_session)):
    required = {"platform", "version_name", "version_code", "changelog", "download_url", "sha256", "signature"}
    missing = required - data.keys()
    if missing:
        raise HTTPException(422, f"Missing fields: {', '.join(sorted(missing))}")
    if data["platform"] not in ("windows", "android"):
        raise HTTPException(422, "Invalid platform")
    if not _trusted_download_url(data["download_url"], request.app.state.settings.release_download_hosts):
        raise HTTPException(422, "download_url must be an HTTPS URL on a trusted release host")
    release = AppRelease(**{key: data[key] for key in required | ({"is_mandatory"} if "is_mandatory" in data else set())})
    db.add(release)
    await db.commit()
    await db.refresh(release)
    return dump_model(release)
