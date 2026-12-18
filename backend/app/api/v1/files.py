import hashlib
import re
import shutil
from contextlib import suppress
from io import BytesIO
from pathlib import Path
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, RedirectResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.datastructures import Headers, UploadFile as MultipartUploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from app.api.deps import get_current_user
from app.api.v1.preferences import avatar_storage_path, commit_profile
from app.core.config import Settings
from app.db.models import Attachment, Task, User
from app.db.session import get_session
from app.services.avatar_image import AVATAR_MAX_BYTES, sanitize_avatar
from app.services.avatar_oss import (
    AVATAR_EXTENSIONS,
    avatar_cdn_url,
    avatar_disposition,
    avatar_object_key,
    delete_avatar_object,
    upload_avatar_object,
)
from app.services.sync_engine import acquire_user_sync_lock, commit_entity

router = APIRouter(prefix="/files", tags=["files"])
_SAFE_FILENAME = re.compile(r"[^A-Za-z0-9._-]+")
_CHUNK_SIZE = 1024 * 1024
_AVATAR_BODY_MAX_BYTES = AVATAR_MAX_BYTES + 64 * 1024
_AVATAR_TOO_LARGE = "Avatar exceeds the 5 MiB size limit"


class _AvatarTooLarge(MultiPartException):
    def __init__(self) -> None:
        super().__init__(_AVATAR_TOO_LARGE)


class _AvatarMultipartParser(MultiPartParser):
    _file_bytes = 0

    def on_part_data(self, data: bytes, start: int, end: int) -> None:
        self._file_bytes += end - start
        if self._file_bytes > AVATAR_MAX_BYTES:
            raise _AvatarTooLarge()
        super().on_part_data(data, start, end)


async def _avatar_body(request: Request):
    bytes_read = 0
    async for chunk in request.stream():
        bytes_read += len(chunk)
        if bytes_read > _AVATAR_BODY_MAX_BYTES:
            raise _AvatarTooLarge()
        yield chunk


async def _read_avatar(request: Request) -> UploadFile:
    try:
        length = int(request.headers.get("content-length", "0"))
    except ValueError:
        raise HTTPException(400, "Invalid Content-Length") from None
    if length > _AVATAR_BODY_MAX_BYTES:
        raise HTTPException(413, _AVATAR_TOO_LARGE)
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type != "multipart/form-data":
        raise HTTPException(415, "Avatar upload requires multipart/form-data")
    try:
        form = await _AvatarMultipartParser(request.headers, _avatar_body(request), max_files=1, max_fields=0).parse()
    except _AvatarTooLarge:
        raise HTTPException(413, _AVATAR_TOO_LARGE) from None
    except MultiPartException:
        raise HTTPException(400, "Invalid avatar form") from None
    try:
        file = form.get("file")
        if not isinstance(file, MultipartUploadFile):
            raise HTTPException(422, "Avatar file is required")
        data = await file.read(AVATAR_MAX_BYTES)
    finally:
        await form.close()
    clean, mime_type = await run_in_threadpool(sanitize_avatar, data)
    return UploadFile(
        BytesIO(clean), size=len(clean), filename=f"avatar.{AVATAR_EXTENSIONS[mime_type]}",
        headers=Headers({"Content-Type": mime_type}),
    )


def _local_avatar_path(user_id: UUID, file_id: UUID, extension: str) -> str:
    return f"{user_id}/avatar-{file_id.hex}.{extension}"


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


async def _save_upload(
    request: Request, file: UploadFile, user: User, session: AsyncSession, task_id: UUID | None,
    *, avatar: bool = False,
):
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
    settings: Settings = request.app.state.settings
    # Keep accounting and persistence in the same per-user write transaction.
    await acquire_user_sync_lock(session, user.id)
    content_type = file.content_type or "application/octet-stream"
    file_id = uuid4()
    if avatar and settings.avatar_oss_enabled:
        object_key = avatar_object_key(settings, user.id, file_id, content_type)
        try:
            await upload_avatar_object(settings, object_key, _chunks(file), content_type, size)
        except (httpx.HTTPError, OSError):
            raise HTTPException(502, "File storage unavailable") from None
        return Attachment(
            id=file_id, user_id=user.id, task_id=None, filename=original, mime_type=content_type,
            size_bytes=size, sha256=digest.hexdigest(), storage_path=f"oss:{object_key}",
        )
    if avatar:
        relative = _local_avatar_path(user.id, file_id, AVATAR_EXTENSIONS[content_type])
    else:
        safe_name = _SAFE_FILENAME.sub("_", original).strip("._")[:180] or "upload"
        relative = f"{user.id}/{uuid4().hex}_{safe_name}"
    try:
        await run_in_threadpool(_copy_local, file, _safe_storage_path(settings.files_root, relative))
    except OSError:
        with suppress(OSError):
            await _remove_file(settings, relative)
        raise HTTPException(502, "File storage unavailable") from None
    attachment = Attachment(
        id=file_id,
        user_id=user.id,
        task_id=task_id,
        filename=original,
        mime_type=content_type,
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
    if attachment.storage_path.startswith("oss:"):
        url = avatar_cdn_url(settings, attachment.storage_path)
        if url is None:
            raise HTTPException(502, "Avatar CDN unavailable")
        return RedirectResponse(
            url, status_code=302, headers={"Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff"},
        )
    headers = {"Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff"}
    extension = AVATAR_EXTENSIONS.get(attachment.mime_type)
    if extension and attachment.storage_path == _local_avatar_path(user.id, file_id, extension):
        headers["Content-Disposition"] = avatar_disposition(attachment.mime_type)
    path = _safe_storage_path(settings.files_root, attachment.storage_path)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(
        path, media_type=attachment.mime_type,
        filename=None if "Content-Disposition" in headers else attachment.filename,
        headers=headers,
    )


avatar_router = APIRouter(prefix="/me", tags=["profile"])


@avatar_router.post(
    "/avatar",
    openapi_extra={"requestBody": {"required": True, "content": {"multipart/form-data": {"schema": {
        "type": "object", "required": ["file"], "properties": {"file": {"type": "string", "format": "binary"}},
    }}}}},
)
async def upload_avatar(
    request: Request,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    settings: Settings = request.app.state.settings
    use_oss = settings.avatar_oss_enabled
    file = await _read_avatar(request)
    try:
        attachment = await _save_upload(request, file, user, session, None, avatar=True)
    finally:
        await file.close()
    path = attachment.storage_path
    avatar_url = avatar_cdn_url(settings, path)
    try:
        await acquire_user_sync_lock(session, user.id)
        await session.refresh(user)
        old_path = await avatar_storage_path(session, user) if use_oss else None
        session.add(attachment)
        await session.flush()
        user.avatar_file_id = attachment.id
        user.version += 1
        await commit_profile(session, user, avatar_url=avatar_url)
    except Exception:
        if use_oss:
            if session.in_transaction() or attachment not in session:
                with suppress(Exception):
                    await delete_avatar_object(settings, path.removeprefix("oss:"))
        else:
            with suppress(httpx.HTTPError, OSError):
                await _remove_file(settings, path)
        raise
    if old_path and old_path.startswith("oss:") and old_path != path:
        with suppress(Exception):
            await delete_avatar_object(settings, old_path.removeprefix("oss:"))
    result = {"avatar_file_id": str(attachment.id)}
    if avatar_url is not None:
        result["avatar_url"] = avatar_url
    return result
