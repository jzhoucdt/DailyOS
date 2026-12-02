from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from app.services.lunar_holiday import next_occurrence


@pytest.mark.parametrize("step,days", enumerate((1, 2, 4, 7, 15, 30)))
def test_ebbinghaus_intervals(step, days):
    start = datetime(2025, 3, 8, 9, 15, tzinfo=ZoneInfo("America/New_York"))

    result = next_occurrence({"freq": "ebbinghaus", "ebbinghaus_step": step}, start)

    assert result == start + timedelta(days=days)
    assert result.tzinfo is start.tzinfo


@pytest.mark.parametrize("step", [-1, 6, None, True, 1.5])
def test_ebbinghaus_terminal_or_invalid_step(step):
    assert next_occurrence({"freq": "ebbinghaus", "ebbinghaus_step": step}, datetime(2025, 1, 1)) is None


@pytest.mark.parametrize(("freq", "start", "expected"), [
    ("workday", "2025-09-27", "2025-09-28"),  # Sunday make-up workday
    ("workday", "2025-09-30", "2025-10-09"),  # Skip the National Day break
    ("holiday", "2025-09-27", "2025-10-01"),  # Skip the make-up workday
    ("holiday", "2025-11-07", "2025-11-08"),  # Ordinary Saturday rest day
])
def test_legal_workday_and_holiday(freq, start, expected):
    assert next_occurrence({"freq": freq}, local_datetime(start)) == local_datetime(expected)


@pytest.mark.parametrize(("rule", "start", "expected"), [
    ({"freq": "monthly", "calendar": "lunar"}, "2025-01-29", "2025-02-28"),
    ({"freq": "yearly", "calendar": "lunar"}, "2025-01-29", "2026-02-17"),
    ({"freq": "yearly", "calendar": "lunar", "interval": 10}, "2025-01-29", "2035-02-08"),
    ({"freq": "yearly", "calendar": "lunar", "lunar_month": -6}, "2025-07-25", "2036-07-23"),
    ({"freq": "monthly", "calendar": "lunar", "interval": 2}, "2025-06-25", "2025-08-23"),
    ({"freq": "monthly", "calendar": "lunar"}, "2025-06-25", "2025-07-25"),  # Leap sixth month
    ({"freq": "monthly", "calendar": "lunar"}, "2025-07-24", "2025-09-21"),  # Skip 29-day months
    ({"freq": "monthly", "lunar": True, "lunar_day": 1}, "2025-01-30", "2025-02-28"),
])
def test_lunar_monthly_and_yearly(rule, start, expected):
    assert next_occurrence(rule, local_datetime(start)) == local_datetime(expected)


@pytest.mark.parametrize(("rule", "start", "until"), [
    ({"freq": "ebbinghaus"}, "2025-01-01", "2025-01-01"),
    ({"freq": "holiday"}, "2025-09-27", "2025-09-30"),
    ({"freq": "yearly", "calendar": "lunar"}, "2025-01-29", "2026-02-16"),
])
def test_recurrence_respects_end_date(rule, start, until):
    assert next_occurrence({**rule, "until": until}, local_datetime(start)) is None


def local_datetime(day: str) -> datetime:
    return datetime.fromisoformat(f"{day}T09:15:00+08:00")
