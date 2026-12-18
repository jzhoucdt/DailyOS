from collections import defaultdict
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.api.v1.preferences import profile_payload, resolve_avatar_url
from app.db.models import SyncChangelog, SyncEntity, Tag, User
from app.db.session import get_session
from app.services.sync_engine import (
    ENTITY_MODELS,
    acquire_user_sync_lock,
    apply_mutation,
    is_valid_required_text,
    serialize_change,
    serialize_entity,
)
from app.ws.hub import hub

router = APIRouter(prefix="/sync", tags=["sync"])


class Mutation(BaseModel):
    client_mutation_id: UUID
    entity_type: str
    entity_id: UUID
    op: str
    base_version: int | None = None
    payload: dict = Field(default_factory=dict)


class PushRequest(BaseModel):
    mutations: list[Mutation] = Field(default_factory=list)


@router.post("/push")
async def push_changes(
    body: PushRequest,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    results = []
    try:
        await acquire_user_sync_lock(session, user.id)
        starting_seq = await session.scalar(
            select(func.max(SyncChangelog.seq)).where(SyncChangelog.user_id == user.id)
        ) or 0
        tag_id_remap: dict[UUID, UUID] = {}
        batch_created_ids: defaultdict[type[SyncEntity], set[UUID]] = defaultdict(set)
        for mutation in body.mutations:
            if mutation.entity_type.lower() not in {"tag", "tags"} or mutation.op != "upsert":
                continue
            name = mutation.payload.get("name")
            if not is_valid_required_text(name):
                continue
            incoming_id = mutation.entity_id
            incoming_tag = await session.scalar(
                select(Tag.id).where(Tag.id == incoming_id, Tag.user_id == user.id)
            )
            if incoming_tag is None:
                canonical_id = await session.scalar(
                    select(Tag.id).where(
                        Tag.user_id == user.id,
                        Tag.name == name,
                        Tag.deleted_at.is_(None),
                    )
                )
                if canonical_id is not None:
                    tag_id_remap[incoming_id] = canonical_id
        for mutation in body.mutations:
            entity_model = ENTITY_MODELS.get(mutation.entity_type.lower())
            result = await apply_mutation(
                session,
                user.id,
                mutation.model_dump(mode="json"),
                tag_id_remap=tag_id_remap,
                batch_created_ids=batch_created_ids[entity_model] if entity_model is not None else None,
            )
            if mutation.op == "delete" and result.get("status") == "applied":
                entity = result.get("entity")
                if isinstance(entity, dict) and isinstance(entity.get("deleted_at"), str):
                    result["deleted_at"] = entity["deleted_at"]
            results.append(result)
        applied = [result for result in results if result.get("status") == "applied"]
        latest_seq = await session.scalar(
            select(func.max(SyncChangelog.seq)).where(SyncChangelog.user_id == user.id)
        ) if applied else None
        pushed_seqs = [result["seq"] for result in applied if isinstance(result.get("seq"), int)]
        if applied:
            changes = list((await session.scalars(
                select(SyncChangelog)
                .where(
                    SyncChangelog.user_id == user.id,
                    (SyncChangelog.seq > starting_seq) | SyncChangelog.seq.in_(pushed_seqs),
                )
                .order_by(SyncChangelog.seq)
            )).all())
        else:
            changes = []
        await session.commit()
    except Exception:
        await session.rollback()
        raise
    if applied:
        await hub.broadcast(user.id, "sync_available", {
            "latest_seq": latest_seq,
            "changes": [serialize_change(change) for change in changes],
        })
    focus = next((
        result["entity"]
        for mutation, result in reversed(list(zip(body.mutations, results)))
        if mutation.entity_type.lower() in {"focus_session", "focus_sessions"} and result.get("status") == "applied"
    ), None)
    if focus:
        await hub.broadcast(user.id, "focus_state_changed", focus)
    return {"results": results}


@router.get("/pull")
async def pull_changes(
    request: Request,
    since_seq: int = Query(0, ge=0),
    limit: int = Query(200, ge=1, le=1000),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    floor = int(getattr(request.app.state, "sync_compaction_floor", 0))
    if since_seq < floor:
        return JSONResponse(status_code=410, content={"detail": "resync_required", "compaction_floor": floor})
    changes = list(
        (
            await session.scalars(
                select(SyncChangelog)
                .where(SyncChangelog.user_id == user.id, SyncChangelog.seq > since_seq)
                .order_by(SyncChangelog.seq)
                .limit(limit + 1)
            )
        ).all()
    )
    has_more = len(changes) > limit
    changes = changes[:limit]
    latest_seq = changes[-1].seq if changes else since_seq
    return {
        "changes": [
            serialize_change(change) for change in changes
        ],
        "latest_seq": latest_seq,
        "has_more": has_more,
    }


@router.get("/snapshot")
async def get_snapshot(
    request: Request,
    user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
):
    latest_seq = await session.scalar(
        select(func.max(SyncChangelog.seq)).where(SyncChangelog.user_id == user.id)
    )
    avatar_url = await resolve_avatar_url(session, user, getattr(request.app.state, "settings", None))
    entities = {"user_profile": [profile_payload(user, avatar_url)]}
    for name, model in ENTITY_MODELS.items():
        if name.endswith("s"):
            continue
        rows = await session.scalars(
            select(model).where(model.user_id == user.id, model.deleted_at.is_(None))
        )
        entities[name] = [serialize_entity(row) for row in rows.all()]
    return {"entities": entities, "latest_seq": latest_seq or 0}
