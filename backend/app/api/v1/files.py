import hashlib
import re
import shutil
from contextlib import suppress
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.api.v1.preferences import commit_profile
from app.core.config import Settings
from app.db.models import Attachment, Task, User
from app.db.session import get_session
from app.services.sync_engine import acquire_user_sync_lock, commit_entity

router = APIRouter(prefix="/files", tags=["files"])
_SAFE_FILENAME = re.compile(r"[^A-Za-z0-9._-]+")
_CHUNK_SIZE = 1024 * 1024


def _safe_storage_path(root: Path, relative: str) -> Path:
    resolved_root = root.resolve()
    resolved_path = (resolved_root / relative).resolve()
    if resolved_root not in resolved_path.parents:
        raise HTTPException(status_code=404, detail="File not found")
    return resolved_path


async def _chunks(file: UploadFile):
    while chunk := await file.read(_CHUNK_SIZE):
        yield chunk


def _copy_local(file: UploadFile, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("xb") as output:
        shutil.copyfileobj(file.file, output, _CHUNK_SIZE)


async def _remove_file(settings: Settings, relative: str) -> None:
    await run_in_threadpool(_safe_storage_path(settings.files_root, relative).unlink, missing_ok=True)


async def _save_upload(request: Request, file: UploadFile, user: User, session: AsyncSession, task_id: UUID | None):
    if task_id is not None:
        task = await session.scalar(
            select(Task.id).where(
                Task.id == task_id,
                Task.user_id == user.id,
                Task.deleted_at.is_(None),
            )
        )
        if task is None:
            raise HTTPException(status_code=404, detail="Task not found")
    digest = hashlib.sha256()
    size = 0
    async for chunk in _chunks(file):
        digest.update(chunk)
        size += len(chunk)
    await file.seek(0)
    original = Path(file.filename or "upload").name
    safe_name = _SAFE_FILENAME.sub("_", original).strip("._")[:180] or "upload"
    relative = f"{user.id}/{uuid4().hex}_{safe_name}"
    settings: Settings = request.app.state.settings
    try:
        await run_in_threadpool(_copy_local, file, _safe_storage_path(settings.files_root, relative))
    except OSError:
        with suppress(OSError):
            await _remove_file(settings, relative)
        raise HTTPException(502, "File storage unavailable") from None
    attachment = Attachment(
        user_id=user.id,
        task_id=task_id,
        filename=original,
        mime_type=file.content_type or "application/octet-stream",
        size_bytes=size,
        sha256=digest.hexdigest(),
        storage_path=relative,
    )
    return attachment


def _attachment_json(attachment: Attachment) -> dict:
    return {
        "id": str(attachment.id),
        "filename": attachment.filename,
        "mime_type": attachment.mime_type,
        "size_bytes": attachment.size_bytes,
        "sha256": attachment.sha256,
    }


@router.post("/upload")
async def upload_file(
    request: Request,
    file: UploadFile = File(...),
    task_id: UUID | None = Form(None),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    attachment = await _save_upload(request, file, user, session, task_id)
    try:
        await acquire_user_sync_lock(session, user.id)
        session.add(attachment)
        await commit_entity(session, attachment)
    except Exception:
        with suppress(OSError):
            await _remove_file(request.app.state.settings, attachment.storage_path)
        raise
    return _attachment_json(attachment)


@router.get("/{file_id}")
async def download_file(
    file_id: UUID,
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    attachment = await session.scalar(
        select(Attachment).where(Attachment.id == file_id, Attachment.user_id == user.id, Attachment.deleted_at.is_(None))
    )
    if attachment is None:
        raise HTTPException(status_code=404, detail="File not found")
    settings: Settings = request.app.state.settings
    path = _safe_storage_path(settings.files_root, attachment.storage_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(path, media_type=attachment.mime_type, filename=attachment.filename, headers={"Cache-Control": "private, no-cache"})


avatar_router = APIRouter(prefix="/me", tags=["profile"])


@avatar_router.post("/avatar")
async def upload_avatar(
    request: Request,
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    attachment = await _save_upload(request, file, user, session, None)
    try:
        await acquire_user_sync_lock(session, user.id)
        await session.refresh(user)
        session.add(attachment)
        await session.flush()
        user.avatar_file_id = attachment.id
        user.version += 1
        await commit_profile(session, user)
    except Exception:
        with suppress(OSError):
            await _remove_file(request.app.state.settings, attachment.storage_path)
        raise
    return {"avatar_file_id": str(attachment.id)}
