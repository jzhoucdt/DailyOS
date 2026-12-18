import re
from datetime import time
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DEFAULT_TIMEZONE = "Asia/Shanghai"
TIME_PREFERENCE_KEYS = frozenset({"timezone", "active_hours_start", "active_hours_end"})


def time_zone(name: str) -> ZoneInfo:
    try:
        if isinstance(name, str) and re.fullmatch(r"[A-Za-z0-9_+./-]+", name):
            return ZoneInfo(name)
    except (ValueError, ZoneInfoNotFoundError, OSError):
        pass
    raise ValueError("timezone must be a valid IANA time zone")


def _clock_time(key: str, value: str) -> time:
    if not isinstance(value, str) or not re.fullmatch(r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", value):
        raise ValueError(f"{key} must be a 24-hour time in HH:MM format")
    return time.fromisoformat(value)


def active_hours(prefs: dict[str, Any]) -> tuple[time, time]:
    start = _clock_time("active_hours_start", prefs.get("active_hours_start", "08:00"))
    end = _clock_time("active_hours_end", prefs.get("active_hours_end", "22:00"))
    if start >= end:
        raise ValueError("active_hours_start must be before active_hours_end")
    return start, end


def validate_time_preferences(current: dict[str, Any], incoming: dict[str, Any]) -> None:
    if "timezone" in incoming:
        time_zone(incoming["timezone"])
    if "active_hours_start" in incoming or "active_hours_end" in incoming:
        active_hours({**current, **incoming})
