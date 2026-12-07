"""Translate iCalendar components to and from the DailyOS task model."""

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone, tzinfo
from functools import lru_cache
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from icalendar import Calendar, Event, Timezone, Todo
from icalendar.prop import vRecur

from app.db.models import Task

_UTC = timezone.utc
_DAY = timedelta(days=1)
_WEEKDAYS = ("MO", "TU", "WE", "TH", "FR", "SA", "SU")
_SINGLE_RULE_PARTS = {"freq", "interval", "count", "until", "wkst", "rscale", "skip"}
_RULE_PARTS = _SINGLE_RULE_PARTS | {
    "bysecond", "byminute", "byhour", "byday", "bymonthday", "byyearday",
    "byweekno", "bymonth", "bysetpos",
}
_DATE_ERRORS = {"DTSTART", "DTEND", "DUE", "DURATION", "COMPLETED", "RECURRENCE-ID"}
_DAILYOS_DUE = "X-DAILYOS-DUE"
_DAILYOS_END = "X-DAILYOS-END"
_DAILYOS_STATUS = "X-DAILYOS-STATUS"
_DAILYOS_COMPLETED = "X-DAILYOS-COMPLETED-AT"


@dataclass(frozen=True, slots=True)
class IcalItem:
    ical_uid: str
    ical_component: str
    title: str
    content: str | None
    priority: int
    status: str
    is_all_day: bool
    start_at: datetime | None
    end_at: datetime | None
    due_at: datetime | None
    timezone: str | None
    rrule_json: dict[str, Any] | None
    completed_at: datetime | None


@dataclass(slots=True)
class IcalParseResult:
    items: list[IcalItem] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    skipped: int = 0


def _zone(name: str | None) -> ZoneInfo | None:
    if name:
        try:
            return ZoneInfo(name.strip("/"))
        except (ZoneInfoNotFoundError, ValueError):
            pass
    return None


def _utc_datetime(value: date, default_zone: tzinfo = _UTC) -> datetime:
    if not isinstance(value, datetime):
        return datetime.combine(value, time.min, _UTC)
    return value.replace(tzinfo=value.tzinfo or default_zone).astimezone(_UTC)


def _date_only(value: date | None) -> bool:
    return isinstance(value, date) and not isinstance(value, datetime)


def _value(component: Event | Todo, key: str) -> Any:
    value = component.get(key)
    if isinstance(value, list):
        raise ValueError(f"Multiple {key} properties")
    return value


def _temporal(
    component: Event | Todo,
    key: str,
    floating_zone: tzinfo,
    local_zones: dict[str, Timezone],
) -> date | None:
    prop = _value(component, key)
    if prop is None:
        return None
    value = prop.dt
    if not isinstance(value, date):
        raise ValueError(f"Invalid {key}")
    if not isinstance(value, datetime):
        return value
    tzid = prop.params.get("TZID")
    if isinstance(tzid, str):
        if known_zone := _zone(tzid):
            return value.replace(tzinfo=known_zone)
        if definition := local_zones.get(tzid):
            # Resolve custom definitions from this calendar instead of the parser's global cache.
            return value.replace(tzinfo=definition.to_tz(lookup_tzid=False))
        raise ValueError(f"Unknown timezone {tzid!r}")
    return value if value.tzinfo is not None else value.replace(tzinfo=floating_zone)


def _local_extension(component: Event | Todo, key: str) -> date | None:
    value = _value(component, key)
    if value is None:
        return None
    value = str(value)
    return date.fromisoformat(value) if len(value) == 10 else datetime.fromisoformat(value)


def _rule_item(value: Any) -> str | int:
    if isinstance(value, datetime):
        return _utc_datetime(value).isoformat()
    if isinstance(value, date):
        return value.isoformat()
    return int(value) if isinstance(value, int) else str(value)


def _import_rule(component: Event | Todo) -> dict[str, Any] | None:
    rule = _value(component, "RRULE")
    if rule is None:
        return None
    if not rule.get("FREQ"):
        raise ValueError("RRULE is missing FREQ")
    result: dict[str, Any] = {}
    for key, values in rule.items():
        name = key.lower()
        if name not in _RULE_PARTS or not values:
            continue
        items = [_rule_item(value) for value in values]
        result[name] = items[0] if name in _SINGLE_RULE_PARTS or (name == "bymonthday" and len(items) == 1) else items
    result["freq"] = str(result["freq"]).lower()
    weekdays = [_WEEKDAYS.index(day) for day in result.get("byday", []) if day in _WEEKDAYS]
    if weekdays:
        result["byweekday"] = weekdays
    return result


def _parse_item(
    component: Event | Todo,
    uid: str,
    floating_zone: tzinfo,
    local_zones: dict[str, Timezone],
) -> IcalItem:
    is_event = component.name == "VEVENT"
    start = _temporal(component, "DTSTART", floating_zone, local_zones)
    end = _temporal(component, "DTEND", floating_zone, local_zones) if is_event else _local_extension(component, _DAILYOS_END)
    due = _local_extension(component, _DAILYOS_DUE) if is_event else _temporal(component, "DUE", floating_zone, local_zones)
    if is_event and start is None:
        raise ValueError("VEVENT requires DTSTART")

    anchor = start if start is not None else due
    all_day = _date_only(anchor)
    duration_prop = _value(component, "DURATION")
    if duration_prop is not None:
        duration = duration_prop.dt
        if start is None or not isinstance(duration, timedelta) or duration <= timedelta(0):
            raise ValueError("DURATION requires DTSTART and a positive duration")
        if (end if is_event else due) is not None or (all_day and duration.seconds):
            raise ValueError("DURATION conflicts with the component's dates")
        if is_event:
            end = start + duration
        else:
            due = start + duration

    for value in (start, end, due):
        if value is not None and _date_only(value) != all_day:
            raise ValueError("Inconsistent DATE and DATE-TIME values")

    if is_event and all_day:
        # DailyOS stores the last day of a range; RFC 5545 DTEND is the next day.
        if end is not None and end <= start:
            raise ValueError("DTEND must follow DTSTART")
        end = end - _DAY if end is not None else start
    if is_event and end is not None and _utc_datetime(end) < _utc_datetime(start):
        raise ValueError("DTEND must follow DTSTART")

    status_value = str(_value(component, "STATUS") or "").upper()
    completed = _temporal(component, "COMPLETED", _UTC, local_zones)
    if completed is None and is_event:
        completed = _local_extension(component, _DAILYOS_COMPLETED)
    if status_value == "CANCELLED":
        status, completed = "abandoned", None
    elif status_value == "COMPLETED" or completed is not None or _value(component, _DAILYOS_STATUS) == "COMPLETED":
        status = "completed"
    else:
        status = "todo"

    priority = int(_value(component, "PRIORITY") or 0)
    tier = 3 if 1 <= priority <= 4 else 2 if priority == 5 else 1 if 6 <= priority <= 9 else 0
    zone_key = getattr(anchor.tzinfo, "key", None) if isinstance(anchor, datetime) else None
    title = str(_value(component, "SUMMARY") or "Untitled").replace("\x00", "")
    description = _value(component, "DESCRIPTION")
    return IcalItem(
        ical_uid=uid,
        ical_component=component.name,
        title=title or "Untitled",
        content=str(description).replace("\x00", "") if description is not None else None,
        priority=tier,
        status=status,
        is_all_day=all_day,
        start_at=_utc_datetime(start) if start is not None else None,
        end_at=_utc_datetime(end) if end is not None else None,
        due_at=_utc_datetime(due) if due is not None else None,
        timezone=zone_key if zone_key and len(zone_key) <= 64 and _zone(zone_key) else "UTC" if anchor is not None else None,
        rrule_json=_import_rule(component),
        completed_at=_utc_datetime(completed) if completed is not None else None,
    )


def parse_vcalendar(ics_bytes: bytes) -> IcalParseResult:
    """Read VEVENT and VTODO items. Floating times default to UTC."""
    try:
        calendar = Calendar.from_ical(ics_bytes.removeprefix(b"\xef\xbb\xbf"))
    except (AttributeError, IndexError, KeyError, OverflowError, TypeError, ValueError) as exc:
        raise ValueError("Invalid iCalendar file") from exc
    if not isinstance(calendar, Calendar):
        raise ValueError("Expected a VCALENDAR component")

    result = IcalParseResult()
    calendar_zone = calendar.get("X-WR-TIMEZONE")
    floating_zone = _zone(str(calendar_zone)) if calendar_zone else None
    if calendar_zone and not floating_zone:
        result.warnings.append("Unknown X-WR-TIMEZONE. Floating times use UTC.")
    local_zones = {str(zone.get("TZID")): zone for zone in calendar.subcomponents if isinstance(zone, Timezone)}
    seen: set[str] = set()
    for position, component in enumerate(calendar.subcomponents, 1):
        if not isinstance(component, (Event, Todo)):
            continue
        label = f"{component.name} #{position}"
        try:
            uid = str(_value(component, "UID") or "")
            if not uid.strip() or len(uid) > 255 or any(ord(char) < 32 for char in uid):
                raise ValueError("UID is missing or invalid")
            if "RECURRENCE-ID" in component:
                raise ValueError("Recurring instance overrides are unsupported")
            if uid in seen:
                raise ValueError("Duplicate UID")
            for prop, _ in component.errors:
                if prop in _DATE_ERRORS:
                    raise ValueError(f"Invalid {prop}")
                result.warnings.append(f"{label}: Ignored invalid {prop or 'property'}")
            result.items.append(_parse_item(component, uid, floating_zone or _UTC, local_zones))
            seen.add(uid)
            if "RDATE" in component or "EXDATE" in component:
                result.warnings.append(f"{label}: Additional recurrence dates and exclusions are unsupported")
        except (AttributeError, IndexError, KeyError, OverflowError, TypeError, ValueError) as exc:
            result.skipped += 1
            result.warnings.append(f"{label}: {exc}")
    return result


def _export_rule(rule: dict[str, Any] | None, all_day: bool, zone: tzinfo) -> vRecur | None:
    if not isinstance(rule, dict) or rule.get("lunar") or rule.get("calendar") == "lunar":
        return None
    freq = str(rule.get("freq", "")).upper()
    freq = {"DAY": "DAILY", "WEEK": "WEEKLY", "MONTH": "MONTHLY", "YEAR": "YEARLY"}.get(freq, freq)
    if freq not in vRecur.frequencies:
        return None
    parts = {key.upper(): value for key, value in rule.items() if key in _RULE_PARTS and value is not None}
    parts["FREQ"] = freq
    if "BYDAY" not in parts and isinstance(rule.get("byweekday"), list):
        days = [_WEEKDAYS[day] for day in rule["byweekday"] if type(day) is int and 0 <= day < len(_WEEKDAYS)]
        if days:
            parts["BYDAY"] = days
    try:
        if until := parts.get("UNTIL"):
            if all_day:
                parts["UNTIL"] = date.fromisoformat(until[:10])
            elif len(until) == 10:
                parts["UNTIL"] = _utc_datetime(datetime.combine(date.fromisoformat(until), time(23, 59, 59)), zone)
            else:
                parts["UNTIL"] = _utc_datetime(datetime.fromisoformat(until), zone)
        # Validate native task recurrence data before serializing the calendar.
        return vRecur.from_ical(vRecur(parts).to_ical().decode("utf-8"))
    except (AttributeError, IndexError, OverflowError, TypeError, ValueError):
        return None


@lru_cache(maxsize=64)
def _export_timezone(tzid: str) -> Timezone:
    return Timezone.from_tzid(tzid)


def _task_component(task: Task, timezones: set[str]) -> Event | Todo:
    is_event = task.start_at is not None and (
        task.ical_component == "VEVENT" or task.ical_component is None
    )
    component = Event() if is_event else Todo()
    component.add("UID", task.ical_uid or f"{task.id}@dailyos")
    stamp = task.updated_at or task.created_at or datetime.now(_UTC)
    component.add("DTSTAMP", _utc_datetime(stamp))
    component.add("SUMMARY", task.title)
    if task.content is not None:
        component.add("DESCRIPTION", task.content)
    component.add("PRIORITY", {0: 0, 1: 9, 2: 5, 3: 1}.get(task.priority, 0))

    zone = _zone(task.timezone) or _UTC
    rule = _export_rule(task.rrule_json, task.is_all_day, zone)
    if rule is not None:
        component.add("RRULE", rule)
    timed_zone = _UTC
    if not task.is_all_day and isinstance(zone, ZoneInfo) and zone.key not in {"UTC", "Etc/UTC"}:
        # Retain the originating timezone, including wall-clock recurrence across offset changes.
        timed_zone = zone
        timezones.add(zone.key)

    def calendar_date(value: datetime) -> date:
        utc_value = _utc_datetime(value)
        return utc_value.astimezone(zone).date() if task.is_all_day else utc_value.astimezone(timed_zone)

    if task.start_at is not None:
        component.add("DTSTART", calendar_date(task.start_at))
    if is_event:
        if task.end_at is not None:
            end = calendar_date(task.end_at)
            component.add("DTEND", end + _DAY if task.is_all_day else end)
        if task.due_at is not None:
            component.add(_DAILYOS_DUE, calendar_date(task.due_at).isoformat())
        if task.status == "abandoned":
            component.add("STATUS", "CANCELLED")
        elif task.status == "completed":
            component.add(_DAILYOS_STATUS, "COMPLETED")
            if task.completed_at is not None:
                component.add(_DAILYOS_COMPLETED, _utc_datetime(task.completed_at).isoformat())
    else:
        if task.due_at is not None:
            component.add("DUE", calendar_date(task.due_at))
        if task.end_at is not None:
            component.add(_DAILYOS_END, calendar_date(task.end_at).isoformat())
        component.add("STATUS", {"completed": "COMPLETED", "abandoned": "CANCELLED"}.get(task.status, "NEEDS-ACTION"))
        if task.status == "completed" and task.completed_at is not None:
            component.add("COMPLETED", _utc_datetime(task.completed_at))
    return component


def tasks_to_vcalendar(tasks: Iterable[Task], calendar_name: str = "DailyOS") -> bytes:
    """Serialize tasks into a single UTF-8 iCalendar document."""
    calendar = Calendar()
    calendar.add("PRODID", "-//DailyOS//Calendar Sync//EN")
    calendar.add("VERSION", "2.0")
    calendar.add("CALSCALE", "GREGORIAN")
    calendar.add("NAME", calendar_name)
    calendar.add("X-WR-CALNAME", calendar_name)
    timezones: set[str] = set()
    components = [_task_component(task, timezones) for task in tasks]
    for tzid in sorted(timezones):
        calendar.add_component(_export_timezone(tzid))
    for component in components:
        calendar.add_component(component)
    return calendar.to_ical()


def task_to_vcalendar(task: Task, calendar_name: str = "DailyOS") -> bytes:
    return tasks_to_vcalendar((task,), calendar_name)
