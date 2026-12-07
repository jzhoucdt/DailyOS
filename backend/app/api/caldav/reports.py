from datetime import UTC, datetime
from urllib.parse import unquote, urlsplit
from uuid import UUID
from xml.etree import ElementTree as ET

from fastapi import HTTPException, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Task, User
from app.services.sync_engine import acquire_user_sync_lock

from .resources import (
    COMPONENTS, ICAL_TYPE, ROOT, changed_hrefs, collection_href, home_href, latest_seq, live_tasks,
    overlaps, principal_href, representation, sync_token, task_href,
)
from .xml import C, CS, D, add_missing, add_response, dav_error, element, href_property, read_xml, xml_response

REPORTS = (C + "calendar-multiget", C + "calendar-query", D + "sync-collection")
DISPLAY_NAMES = {
    "root": "DailyOS CalDAV", "principals": "Principals", "calendars": "Calendars",
    "principal": "DailyOS", "home": "DailyOS Calendars", "events": "DailyOS Events", "tasks": "DailyOS Tasks",
}


def _item_properties(task: Task, requested: list[str] | None) -> dict[str, ET.Element]:
    props = {
        D + "resourcetype": element(D + "resourcetype"),
        D + "displayname": element(D + "displayname", task.title),
        D + "getcontenttype": element(D + "getcontenttype", ICAL_TYPE),
    }
    if requested is None or set(requested) & {D + "getetag", C + "calendar-data", D + "getcontentlength"}:
        body, etag = representation(task)
        props[D + "getetag"] = element(D + "getetag", etag)
        props[D + "getcontentlength"] = element(D + "getcontentlength", str(len(body)))
        if requested and C + "calendar-data" in requested:
            props[C + "calendar-data"] = element(C + "calendar-data", body.decode("utf-8"))
    return props


def _properties(
    user: User, kind: str, collection: str | None, seq: int, requested: list[str] | None, task: Task | None,
) -> dict[str, ET.Element]:
    principal = principal_href(user.id)
    props = {
        D + "current-user-principal": href_property(D + "current-user-principal", principal),
        D + "owner": href_property(D + "owner", principal),
    }
    privileges = [D + "read", D + "read-current-user-privilege-set"]
    if kind in {"item", "collection"}:
        privileges.extend([D + "write", D + "write-content", D + "bind", D + "unbind"])
    props[D + "current-user-privilege-set"] = element(
        D + "current-user-privilege-set", None, *(element(D + "privilege", None, element(p)) for p in privileges),
    )
    if task is not None:
        props.update(_item_properties(task, requested))
        return props

    types = [element(D + "collection")]
    props[D + "displayname"] = element(D + "displayname", DISPLAY_NAMES[collection or kind])
    if kind == "principal":
        types.append(element(D + "principal"))
        props[D + "principal-URL"] = href_property(D + "principal-URL", principal)
        if user.email:
            props[C + "calendar-user-address-set"] = href_property(C + "calendar-user-address-set", f"mailto:{user.email}")
    if kind in {"root", "principal"}:
        props[C + "calendar-home-set"] = href_property(C + "calendar-home-set", home_href(user.id))
    if collection is not None:
        types.append(element(C + "calendar"))
        props[C + "supported-calendar-component-set"] = element(
            C + "supported-calendar-component-set", None, element(C + "comp", name=COMPONENTS[collection]),
        )
        token = sync_token(user.id, collection, seq)
        props[CS + "getctag"] = element(CS + "getctag", str(seq))
        props[D + "sync-token"] = element(D + "sync-token", token)
        props[D + "supported-report-set"] = element(D + "supported-report-set", None, *(
            element(D + "supported-report", None, element(D + "report", None, element(tag))) for tag in REPORTS
        ))
    props[D + "resourcetype"] = element(D + "resourcetype", None, *types)
    return props


async def propfind(
    request: Request, db: AsyncSession, user: User, kind: str,
    collection: str | None = None, task: Task | None = None,
) -> Response:
    body = await read_xml(request)
    depth = request.headers.get("depth", "infinity")
    if depth == "infinity":
        return dav_error(D + "propfind-finite-depth")
    if depth not in {"0", "1"}:
        raise HTTPException(400, "Invalid PROPFIND Depth")
    requested = None
    propnames = False
    included = []
    if body is not None:
        selectors = [child for child in body if child.tag != D + "include"]
        if body.tag != D + "propfind" or len(selectors) != 1:
            raise HTTPException(400, "Expected a DAV propfind request")
        selector = selectors[0]
        if selector.tag == D + "prop":
            requested = [child.tag for child in selector]
        elif selector.tag == D + "propname":
            propnames = True
        elif selector.tag == D + "allprop":
            included = [prop.tag for props in body.findall(D + "include") for prop in props]
        else:
            raise HTTPException(400, "Unsupported PROPFIND property selector")

    user_id = user.id
    paths = {
        "root": ROOT, "principals": ROOT + "principals/", "calendars": ROOT + "calendars/",
        "principal": principal_href(user_id), "home": home_href(user_id),
    }
    href = task_href(task) if task is not None else collection_href(user_id, collection) if collection else paths[kind]
    children = {
        "root": ("principals", "calendars"), "principals": ("principal",), "calendars": ("home",),
    }
    seq = await latest_seq(db, user_id) if kind in {"home", "collection"} else 0
    resources = [(href, kind, collection, task)]
    if depth == "1":
        resources.extend((paths[child], child, None, None) for child in children.get(kind, ()))
        if kind == "home":
            resources.extend((collection_href(user_id, name), "collection", name, None) for name in COMPONENTS)
        elif kind == "collection":
            resources.extend((task_href(row), "item", collection, row) for row in await live_tasks(db, user_id, collection))
    root = ET.Element(D + "multistatus")
    for path, resource_kind, name, row in resources:
        selected = requested if requested is not None else included or None
        props = _properties(user, resource_kind, name, seq, selected, row)
        tags = [*props, *included] if requested is None else requested
        add_response(root, path, props, tags, propnames=propnames)
    return xml_response(root)


def _range(body: ET.Element, collection: str) -> tuple[bool, tuple[datetime, datetime] | None]:
    filter_node = body.find(C + "filter")
    if filter_node is None:
        return True, None
    if len(filter_node) != 1 or filter_node[0].tag != C + "comp-filter" or filter_node[0].get("name") != "VCALENDAR":
        raise ValueError("Expected a VCALENDAR component filter")
    calendar_filter = filter_node[0]
    if len(calendar_filter) == 0:
        return True, None
    if len(calendar_filter) != 1 or calendar_filter[0].tag != C + "comp-filter":
        raise ValueError("Expected a VEVENT or VTODO component filter")
    component = calendar_filter[0]
    if component.get("name") != COMPONENTS[collection]:
        return False, None
    if len(component) == 0:
        return True, None
    if len(component) != 1 or component[0].tag != C + "time-range":
        raise ValueError("Unsupported component filter")

    start, end = component[0].get("start"), component[0].get("end")
    if not start and not end:
        raise ValueError("Time range requires start or end")
    lower = datetime.strptime(start, "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC) if start else datetime.min.replace(tzinfo=UTC)
    upper = datetime.strptime(end, "%Y%m%dT%H%M%SZ").replace(tzinfo=UTC) if end else datetime.max.replace(tzinfo=UTC)
    if lower >= upper:
        raise ValueError("Invalid time range")
    return True, (lower, upper)


def _report_item(root: ET.Element, href: str, task: Task | None, requested: list[str]) -> None:
    if task is None:
        add_missing(root, href)
    else:
        add_response(root, href, _item_properties(task, requested), requested)


async def _sync_report(
    db: AsyncSession, user_id: UUID, collection: str, body: ET.Element, requested: list[str],
) -> Response:
    if body.findtext(D + "sync-level", "1").strip() != "1":
        return dav_error(D + "sync-traversal-supported")
    raw_token = body.findtext(D + "sync-token", "").strip()
    if body.find(D + "sync-token") is None:
        raise HTTPException(400, "sync-collection requires a sync-token element")

    await acquire_user_sync_lock(db, user_id)
    latest = await latest_seq(db, user_id)
    since = None
    if raw_token:
        prefix = sync_token(user_id, collection, 0).removesuffix("0")
        suffix = raw_token.removeprefix(prefix)
        if not raw_token.startswith(prefix) or not (suffix.isascii() and suffix.isdecimal() and len(suffix) <= 19):
            return dav_error(D + "valid-sync-token")
        since = int(suffix)
        if since > latest:
            return dav_error(D + "valid-sync-token")

    tasks = {task_href(task): task for task in await live_tasks(db, user_id, collection)}
    paths = tasks.keys() if since is None else await changed_hrefs(db, user_id, since, latest)
    prefix = collection_href(user_id, collection)
    root = ET.Element(D + "multistatus")
    for href in sorted(paths):
        if href.startswith(prefix):
            _report_item(root, href, tasks.get(href), requested)
    ET.SubElement(root, D + "sync-token").text = sync_token(user_id, collection, latest)
    return xml_response(root)


async def report(request: Request, db: AsyncSession, user_id: UUID, collection: str) -> Response:
    body = await read_xml(request)
    if body is None:
        raise HTTPException(400, "Missing CalDAV REPORT body")
    if body.tag not in REPORTS:
        return dav_error(D + "supported-report")
    props = body.find(D + "prop")
    requested = [prop.tag for prop in props] if props is not None else [D + "getetag", C + "calendar-data"]
    if body.tag == D + "sync-collection":
        if props is None:
            requested = [D + "getetag"]
        return await _sync_report(db, user_id, collection, body, requested)

    root = ET.Element(D + "multistatus")
    if body.tag == C + "calendar-query":
        try:
            matches_collection, bounds = _range(body, collection)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if matches_collection:
            for task in await live_tasks(db, user_id, collection):
                if bounds is None or overlaps(task, *bounds, collection):
                    _report_item(root, task_href(task), task, requested)
    else:
        tasks = {unquote(task_href(task)): task for task in await live_tasks(db, user_id, collection)}
        for href in body.findall(D + "href"):
            raw = (href.text or "").strip()
            try:
                parsed = urlsplit(raw)
            except ValueError:
                add_missing(root, raw)
                continue
            # Resolve only hrefs inside the collection served by this REPORT.
            same_origin = not parsed.scheme and not parsed.netloc or (
                parsed.scheme == request.url.scheme and parsed.netloc.lower() == request.url.netloc.lower()
            )
            task = tasks.get(unquote(parsed.path)) if same_origin and not parsed.query and not parsed.fragment else None
            _report_item(root, task_href(task) if task is not None else raw, task, requested)
    return xml_response(root)
