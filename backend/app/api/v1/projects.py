from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import create_row, dump_model, owned, update_row
from app.api.deps import get_current_user
from app.db.models import Project, SmartFilter
from app.db.session import get_session
from app.services.sync_engine import commit_entity

router = APIRouter(tags=["projects"])


@router.get("/projects")
async def list_projects(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    rows = (await db.scalars(select(Project).where(Project.user_id == user.id, Project.deleted_at.is_(None)).order_by(Project.sort_order, Project.name))).all()
    return [dump_model(row) for row in rows]


@router.post("/projects", status_code=201)
async def create_project(data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    return dump_model(await create_row(db, Project, user.id, data))


@router.get("/projects/{project_id}")
async def get_project(project_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    return dump_model(await owned(db, Project, user.id, project_id))


@router.patch("/projects/{project_id}")
async def patch_project(project_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, Project, user.id, project_id, for_write=True)
    update_row(row, data)
    await commit_entity(db, row)
    return dump_model(row)


@router.delete("/projects/{project_id}", status_code=204)
async def delete_project(project_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, Project, user.id, project_id, for_write=True)
    row.deleted_at = datetime.now(UTC)
    row.version += 1
    await commit_entity(db, row, "delete")


@router.get("/smart-filters")
async def list_smart_filters(user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    rows = (await db.scalars(select(SmartFilter).where(SmartFilter.user_id == user.id, SmartFilter.deleted_at.is_(None)).order_by(SmartFilter.sort_order))).all()
    return [dump_model(row) for row in rows]


@router.post("/smart-filters", status_code=201)
async def create_smart_filter(data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    if "query_json" not in data:
        raise HTTPException(422, "query_json is required")
    return dump_model(await create_row(db, SmartFilter, user.id, data))


@router.get("/smart-filters/{filter_id}")
async def get_smart_filter(filter_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    return dump_model(await owned(db, SmartFilter, user.id, filter_id))


@router.patch("/smart-filters/{filter_id}")
async def patch_smart_filter(filter_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, SmartFilter, user.id, filter_id, for_write=True)
    update_row(row, data)
    await commit_entity(db, row)
    return dump_model(row)


@router.delete("/smart-filters/{filter_id}", status_code=204)
async def delete_smart_filter(filter_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    row = await owned(db, SmartFilter, user.id, filter_id, for_write=True)
    row.deleted_at = datetime.now(UTC)
    row.version += 1
    await commit_entity(db, row, "delete")
