from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import create_row, dump_model, owned, update_row
from app.api.deps import get_current_user
from app.db.models import Tag
from app.db.session import get_session
from app.services.sync_engine import commit_entity

router = APIRouter(prefix="/tags", tags=["tags"])


@router.get("")
async def list_tags(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    rows = (await db.scalars(select(Tag).where(Tag.user_id == user.id, Tag.deleted_at.is_(None)).order_by(Tag.sort_order, Tag.name))).all()
    return [dump_model(row) for row in rows]


@router.post("", status_code=201)
async def create_tag(data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    return dump_model(await create_row(db, Tag, user.id, data))


@router.get("/{tag_id}")
async def get_tag(tag_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    return dump_model(await owned(db, Tag, user.id, tag_id))


@router.patch("/{tag_id}")
async def patch_tag(tag_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, Tag, user.id, tag_id, for_write=True)
    update_row(row, data)
    await commit_entity(db, row)
    return dump_model(row)


@router.delete("/{tag_id}", status_code=204)
async def delete_tag(tag_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, Tag, user.id, tag_id, for_write=True)
    row.deleted_at = datetime.now(UTC)
    row.version += 1
    await commit_entity(db, row, "delete")
