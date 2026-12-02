from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any

from chinese_calendar import get_holiday_detail, is_holiday, is_workday
from lunar_python import LunarMonth, LunarYear, Solar


EBBINGHAUS_INTERVALS = (1, 2, 4, 7, 15, 30)


def _is_workday(day: date) -> bool:
    try:
        return is_workday(day)
    except NotImplementedError:
        return day.weekday() < 5


def _is_holiday(day: date) -> bool:
    try:
        return is_holiday(day)
    except NotImplementedError:
        return day.weekday() >= 5


def date_metadata(day: date) -> dict[str, Any]:
    lunar = Solar.fromYmd(day.year, day.month, day.day).getLunar()
    try:
        holiday, name = get_holiday_detail(day)
    except NotImplementedError:
        holiday, name = False, None
    workday = _is_workday(day)
    return {
        "date": day.isoformat(),
        "lunar": f"{lunar.getMonthInChinese()}月{lunar.getDayInChinese()}",
        "lunar_year": lunar.getYearInChinese(),
        "holiday": name if holiday else None,
        "workday": workday,
        "workday_mark": "班" if workday and day.weekday() >= 5 else ("休" if holiday and name else None),
    }


def _next_lunar_occurrence(
    rule: dict[str, Any], current_dt: datetime, freq: str, interval: int, until_day: date | None,
) -> datetime | None:
    anchor = Solar.fromYmd(current_dt.year, current_dt.month, current_dt.day).getLunar()
    lunar_day = int(rule.get("lunar_day", rule.get("bymonthday", anchor.getDay())))
    if not 1 <= lunar_day <= 30:
        return None

    last_day = until_day or date.max
    max_year = last_day.year
    if freq in {"monthly", "month"}:
        month = LunarMonth.fromYm(anchor.getYear(), anchor.getMonth())
        # A lunar year has at most 13 months, including a possible leap month.
        while interval <= (max_year - month.getYear() + 1) * 13:
            month = month.next(interval)
            if month.getYear() > max_year:
                return None
            if lunar_day <= month.getDayCount():
                break
        else:
            return None
    else:
        # Default to the regular month. A negative lunar_month selects the leap month.
        lunar_month = int(rule.get("lunar_month", abs(anchor.getMonth())))
        if not 1 <= abs(lunar_month) <= 12:
            return None
        for year in range(anchor.getYear() + interval, max_year + 1, interval):
            month = LunarYear.fromYear(year).getMonth(lunar_month)
            if month is not None and lunar_day <= month.getDayCount():
                break
        else:
            return None

    solar = Solar.fromJulianDay(month.getFirstJulianDay() + lunar_day - 1)
    if solar.getYear() > max_year:
        return None
    next_day = date(solar.getYear(), solar.getMonth(), solar.getDay())
    if next_day > last_day:
        return None
    return datetime.combine(next_day, current_dt.timetz())


def next_occurrence(rrule_json: dict[str, Any] | None, current_dt: datetime) -> datetime | None:
    """Return the next supported recurrence occurrence after current_dt.

    Workday and holiday rules use weekdays and weekends outside the years
    covered by the published Chinese holiday data.
    """
    if not rrule_json:
        return None
    rule = rrule_json
    freq = str(rule.get("freq", "")).lower()
    until = rule.get("until")
    until_day = date.fromisoformat(until[:10]) if isinstance(until, str) else None
    if freq == "ebbinghaus":
        step = rule.get("ebbinghaus_step", 0)
        if type(step) is not int or not 0 <= step < len(EBBINGHAUS_INTERVALS):
            return None
        candidate = current_dt + timedelta(days=EBBINGHAUS_INTERVALS[step])
        return candidate if until_day is None or candidate.date() <= until_day else None

    interval = max(1, int(rule.get("interval", 1)))
    if str(rule.get("calendar", "")).lower() == "lunar" and freq in {"monthly", "month", "yearly", "year"}:
        return _next_lunar_occurrence(rule, current_dt, freq, interval, until_day)

    candidate = current_dt
    legal_workday = bool(rule.get("workday")) or freq in {"workday", "legal_workday"}
    for _ in range(366 * 8):
        candidate += timedelta(days=1)
        day = candidate.date()
        if until_day and day > until_day:
            return None
        elapsed = (day - current_dt.date()).days
        if legal_workday and not _is_workday(day):
            continue
        if rule.get("lunar"):
            lunar = Solar.fromYmd(day.year, day.month, day.day).getLunar()
            month_day = int(rule.get("lunar_day", 1))
            if lunar.getDay() != month_day:
                continue
            if rule.get("lunar_month") and lunar.getMonth() != int(rule["lunar_month"]):
                continue
            return candidate
        if freq in {"daily", "day"} and elapsed % interval == 0:
            return candidate
        if freq in {"weekly", "week"}:
            weekdays = rule.get("byweekday", [current_dt.weekday()])
            if elapsed // 7 % interval == 0 and day.weekday() in weekdays:
                return candidate
        if freq in {"monthly", "month"}:
            months = (day.year - current_dt.year) * 12 + day.month - current_dt.month
            if months > 0 and months % interval == 0 and day.day == int(rule.get("bymonthday", current_dt.day)):
                return candidate
        if freq in {"yearly", "year"} and day.month == current_dt.month and day.day == current_dt.day and (day.year - current_dt.year) % interval == 0:
            return candidate
        if freq in {"workday", "legal_workday"} and elapsed >= interval:
            return candidate
        if freq == "holiday" and elapsed >= interval and _is_holiday(day):
            return candidate
    return None
