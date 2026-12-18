import asyncio
from base64 import b64decode
from binascii import Error as Base64Error
from dataclasses import asdict
from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import verify_pat
from app.db.models import Task, User
from app.db.session import get_session
from app.services.ical_service import parse_vcalendar
from app.services.sync_engine import acquire_user_sync_lock, commit_entity

from .reports import propfind, report
from .resources import (
    COMPONENTS, ICAL_TYPE, ROOT, find_item, item_href, native_id, representation, task_href, valid_name,
)
from .xml import C, dav_error, limited_body

router = APIRouter(include_in_schema=False)
DISCOVERY_METHODS = ["GET", "HEAD", "OPTIONS", "PROPFIND"]
SET_METHODS = ["OPTIONS", "PROPFIND"]
COLLECTION_METHODS = [*SET_METHODS, "REPORT"]
ITEM_METHODS = [*SET_METHODS, "GET", "HEAD", "PUT", "DELETE"]
DAV_HEADERS = {
    "DAV": "1, 2, 3, calendar-access",
    "Allow": "OPTIONS, PROPFIND, REPORT, GET, HEAD, PUT, DELETE",
}
MAX_ICS_BYTES = 5 * 1024 * 1024
READ_METHODS = {"GET", "HEAD", "OPTIONS", "PROPFIND", "REPORT"}
CALENDAR_SCOPES = {
    "dailyos:read", "dailyos:write", "dailyos:*", "daily:read", "daily:write", "daily:*",
    "calendar:read", "calendar:write", "calendar:*", "read", "write", "*",
}


@router.api_route("/.well-known/caldav", methods=DISCOVERY_METHODS)
async def discover() -> Response:
    return RedirectResponse(ROOT, status_code=301)


async def authenticate(request: Request, db: AsyncSession = Depends(get_session)) -> User:
    unauthorized = HTTPException(
        401, "Valid CalDAV credentials are required",
        headers={"WWW-Authenticate": 'Basic realm="DailyOS CalDAV"'},
    )
    scheme, _, value = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "basic":
        raise unauthorized
    try:
        username, separator, token = b64decode(value, validate=True).decode("utf-8").partition(":")
    except (Base64Error, UnicodeError, ValueError) as exc:
        raise unauthorized from exc
    if not separator or not username:
        raise unauthorized

    with db.no_autoflush:
        pat = await verify_pat(token, db)
        user = await db.get(User, pat.user_id) if pat is not None else None
    if user is None:
        raise unauthorized
    # The shared verifier records usage for MCP callers. DAV discovery is read-only.
    db.expunge(pat)
    names = [getattr(user, field, None) for field in ("email", "username")]
    phones = (getattr(user, "phone_e164", None), getattr(user, "phone", None))
    if not (
        username.lower() == str(user.id)
        or username in phones
        or any(name and username.casefold() == name.casefold() for name in names)
    ):
        raise unauthorized
    scopes = set(pat.scopes_json or [])
    action = "read" if request.method in READ_METHODS else "write"
    required_scopes = {"dailyos:write", "dailyos:*", "daily:write", "daily:*", "calendar:write", "calendar:*", "write", "*"}
    if action == "read":
        required_scopes |= {"dailyos:read", "dailyos:write", "dailyos:*", "daily:read", "daily:write", "daily:*", "calendar:read", "calendar:write", "calendar:*", "read", "write", "*"}
    if not scopes.intersection(CALENDAR_SCOPES).intersection(required_scopes):
        raise HTTPException(403, "CalDAV requires a calendar or DailyOS PAT scope")
    return user


def check_owner(user: User, user_id: UUID) -> None:
    if user.id != user_id:
        raise HTTPException(403, "CalDAV collections are private to their owner")


def options() -> Response:
    return Response(headers=DAV_HEADERS)


@router.api_route("/caldav/", methods=SET_METHODS)
async def root(request: Request, user: User = Depends(authenticate), db: AsyncSession = Depends(get_session)):
    if request.method == "OPTIONS":
        return options()
    return await propfind(request, db, user, "root")


@router.api_route("/caldav/principals/", methods=SET_METHODS)
@router.api_route("/caldav/calendars/", methods=SET_METHODS)
async def directory(request: Request, user: User = Depends(authenticate), db: AsyncSession = Depends(get_session)):
    if request.method == "OPTIONS":
        return options()
    kind = "principals" if request.url.path.endswith("/principals/") else "calendars"
    return await propfind(request, db, user, kind)


@router.api_route("/caldav/principals/{user_id}/", methods=SET_METHODS)
@router.api_route("/caldav/calendars/{user_id}/", methods=SET_METHODS)
async def account_directory(
    request: Request, user_id: UUID, user: User = Depends(authenticate), db: AsyncSession = Depends(get_session),
):
    check_owner(user, user_id)
    if request.method == "OPTIONS":
        return options()
    kind = "principal" if "/principals/" in request.url.path else "home"
    return await propfind(request, db, user, kind)


@router.api_route("/caldav/calendars/{user_id}/{collection}/", methods=COLLECTION_METHODS)
async def calendar_collection(
    request: Request, user_id: UUID, collection: str,
    user: User = Depends(authenticate), db: AsyncSession = Depends(get_session),
):
    check_owner(user, user_id)
    if collection not in COMPONENTS:
        raise HTTPException(404)
    if request.method == "OPTIONS":
        return options()
    if request.method == "REPORT":
        return await report(request, db, user.id, collection)
    return await propfind(request, db, user, "collection", collection)


def preconditions(request: Request, etag: str | None) -> None:
    if value := request.headers.get("if-match"):
        tags = {tag.strip() for tag in value.split(",")}
        if etag is None or (etag not in tags and "*" not in tags):
            raise HTTPException(412)
    if value := request.headers.get("if-none-match"):
        tags = {tag.strip().removeprefix("W/") for tag in value.split(",")}
        if etag is not None and (etag in tags or "*" in tags):
            raise HTTPException(412)


async def put_item(
    body: bytes, db: AsyncSession, user_id: UUID, collection: str, name: str,
    task: Task | None, exists: bool,
) -> Response:
    try:
        parsed = await asyncio.to_thread(parse_vcalendar, body)
    except ValueError:
        return dav_error(C + "valid-calendar-data")
    if parsed.skipped or len(parsed.items) != 1:
        return dav_error(C + "valid-calendar-object-resource")
    item = parsed.items[0]
    if item.ical_component != COMPONENTS[collection]:
        return dav_error(C + "supported-calendar-component")

    uid = item.ical_uid
    uid_filter = Task.ical_uid == uid
    if (generated := native_id(uid)) is not None:
        uid_filter = or_(uid_filter, (Task.id == generated) & Task.ical_uid.is_(None))
    uid_owner = await db.scalar(select(Task).where(Task.user_id == user_id, uid_filter))
    if uid_owner is not None and uid_owner is not task and (exists or uid_owner.deleted_at is None):
        return dav_error(C + "no-uid-conflict", href=task_href(uid_owner))
    if exists and (task.ical_uid or f"{task.id}@dailyos") != uid:
        return dav_error(C + "no-uid-conflict", href=task_href(task))
    if not exists:
        task = uid_owner

    values = asdict(item)
    if task is None:
        task = Task(user_id=user_id, caldav_resource_name=name, **values)
        db.add(task)
    else:
        for field, value in values.items():
            setattr(task, field, value)
        task.caldav_resource_name = name
        task.deleted_at = None
        task.version += 1
        task.updated_at = datetime.now(UTC)

    await commit_entity(db, task, include_inline_changes=True)
    _, etag = representation(task)
    headers = {"ETag": etag}
    if not exists:
        headers["Location"] = item_href(user_id, collection, name)
    return Response(status_code=204 if exists else 201, headers=headers)


@router.api_route("/caldav/calendars/{user_id}/{collection}/{filename}.ics", methods=ITEM_METHODS)
async def calendar_item(
    request: Request, user_id: UUID, collection: str, filename: str,
    user: User = Depends(authenticate), db: AsyncSession = Depends(get_session),
):
    check_owner(user, user_id)
    if collection not in COMPONENTS or not valid_name(filename):
        raise HTTPException(404)
    method = request.method
    if method == "OPTIONS":
        return options()
    upload = await limited_body(request, MAX_ICS_BYTES) if method == "PUT" else b""
    if method in {"PUT", "DELETE"}:
        await acquire_user_sync_lock(db, user_id)
    task = await find_item(db, user_id, collection, filename)
    exists = task is not None and task.deleted_at is None
    body, etag = representation(task) if exists and method != "PROPFIND" else (b"", None)
    if method in {"PUT", "DELETE"}:
        preconditions(request, etag)
    if method == "PUT":
        return await put_item(upload, db, user_id, collection, filename, task, exists)
    if not exists:
        raise HTTPException(404)
    if method == "DELETE":
        task.deleted_at = datetime.now(UTC)
        task.version += 1
        await commit_entity(db, task, "delete", include_inline_changes=True)
        return Response(status_code=204)
    if method == "PROPFIND":
        return await propfind(request, db, user, "item", collection, task)
    return Response(
        content=body if method == "GET" else b"",
        media_type=ICAL_TYPE,
        headers={"ETag": etag, "Content-Length": str(len(body))},
    )
