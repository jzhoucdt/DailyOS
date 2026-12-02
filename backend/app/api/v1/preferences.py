from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import dump_model, owned
from app.api.deps import get_current_user
from app.core.security import as_utc
from app.db.models import Attachment, SyncChangelog, User, UserPreference
from app.db.session import get_session
from app.services.sync_engine import acquire_user_sync_lock, commit_changes
from app.ws.hub import hub

router = APIRouter(tags=["profile"])


def profile_payload(user: User) -> dict[str, Any]:
    payload = {**dump_model(user), "deleted_at": None}
    if user.custom_theme_updated_at is not None:
        payload["custom_theme_updated_at"] = as_utc(user.custom_theme_updated_at).isoformat()
    return payload


async def commit_profile(db: AsyncSession, user: User) -> None:
    await db.flush()
    await db.refresh(user)
    change = SyncChangelog(
        user_id=user.id, entity_type="user_profile", entity_id=user.id,
        op="upsert", version=user.version, payload_json=profile_payload(user),
    )
    db.add(change)
    await commit_changes(db, [change])
    await hub.broadcast(user.id, "preferences_updated", {"profile": profile_payload(user)})


@router.get("/me")
async def get_me(user=Depends(get_current_user)):
    return profile_payload(user)


@router.patch("/me")
async def patch_me(data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    await acquire_user_sync_lock(db, user.id)
    await db.refresh(user)
    for key in ("nickname", "bio", "avatar_file_id"):
        if key in data:
            value = data[key]
            if key == "avatar_file_id" and value:
                try:
                    value = UUID(value)
                except (ValueError, TypeError, AttributeError):
                    raise HTTPException(422, "avatar_file_id must be a UUID") from None
                await owned(db, Attachment, user.id, value)
            setattr(user, key, value)
    user.version += 1
    await commit_profile(db, user)
    return await get_me(user)


@router.get("/preferences")
async def get_preferences(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    pref = await db.get(UserPreference, user.id)
    return {"prefs_json": pref.prefs_json if pref else {}, "version": pref.version if pref else 0}


@router.patch("/preferences")
async def patch_preferences(data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    await acquire_user_sync_lock(db, user.id)
    pref = await db.get(UserPreference, user.id)
    if pref is None:
        pref = UserPreference(user_id=user.id, prefs_json={}, version=0)
        db.add(pref)
    incoming = data.get("prefs_json", data)
    if not isinstance(incoming, dict):
        raise HTTPException(422, "prefs_json must be an object")
    pref.prefs_json = {**pref.prefs_json, **incoming}
    pref.version += 1
    await db.commit()
    await db.refresh(pref)
    await hub.broadcast(user.id, "preferences_updated", {"prefs_json": pref.prefs_json, "version": pref.version})
    return {"prefs_json": pref.prefs_json, "version": pref.version}
