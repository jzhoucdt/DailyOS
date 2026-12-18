from datetime import time

import pytest

from app.db.models import UserPreference
from app.mcp_server.tools.daily import _resolve_active_hours, _resolve_timezone
from test_mcp_daily import daily_mcp as daily_mcp
from test_sync_and_auth import _client, _login


PREFERENCES = {"timezone": "America/New_York", "active_hours_start": "09:15", "active_hours_end": "17:45"}
INVALID_PATCHES = [
    ({"timezone": "Not/AZone"}, "IANA"),
    ({"timezone": "../UTC"}, "IANA"),
    ({"timezone": ""}, "IANA"),
    ({"timezone": None}, "IANA"),
    ({"active_hours_start": "9:00"}, "HH:MM"),
    ({"active_hours_start": "09:60"}, "HH:MM"),
    ({"active_hours_end": "24:00"}, "HH:MM"),
    ({"active_hours_end": "19:00:00"}, "HH:MM"),
    ({"active_hours_end": 18}, "HH:MM"),
    ({"active_hours_end": None}, "HH:MM"),
    ({"active_hours_start": "17:45"}, "before"),
    ({"active_hours_end": "09:00"}, "before"),
    ({"active_hours_start": "18:00", "active_hours_end": "10:00"}, "before"),
]


def test_preferences_patch_validates_against_defaults_and_existing_values(tmp_path):
    endpoint = "/api/v1/preferences"
    with _client(tmp_path) as client:
        _, headers = _login(client)
        for patch in ({"active_hours_start": "22:00"}, {"active_hours_end": "07:59"}):
            assert client.patch(endpoint, headers=headers, json=patch).status_code == 422
        response = client.patch(endpoint, headers=headers, json={"prefs_json": {"theme": "dark", **PREFERENCES}})
        assert response.status_code == 200
        assert response.json() == {"prefs_json": {"theme": "dark", **PREFERENCES}, "version": 1}
        for patch, message in INVALID_PATCHES:
            rejected = client.patch(endpoint, headers=headers, json={"theme": "light", **patch})
            assert rejected.status_code == 422, patch
            assert message in rejected.json()["detail"]
        assert client.get(endpoint, headers=headers).json() == response.json()
        changed = client.patch(endpoint, headers=headers, json={"active_hours_end": "23:59"})
        assert changed.json() == {"prefs_json": {"theme": "dark", **PREFERENCES, "active_hours_end": "23:59"}, "version": 2}


@pytest.mark.asyncio
async def test_view_preferences_read_and_write_top_level_time_settings(daily_mcp):
    call, factory, user_id = daily_mcp
    async with factory.begin() as session:
        session.add(UserPreference(user_id=user_id, version=1, prefs_json={"theme": "dark", **PREFERENCES}))
    assert await call("daily_get_view_preferences") == PREFERENCES
    for patch, message in INVALID_PATCHES:
        await call("daily_update_view_preferences", preferences={"weekStart": 0, **patch}, expect_error=message)
    assert await call("daily_get_view_preferences") == PREFERENCES
    patch = {"timezone": "Europe/Paris", "active_hours_start": "00:00", "weekStart": 1, "groupBy": "tag"}
    expected = {**PREFERENCES, **patch}
    assert await call("daily_update_view_preferences", preferences=patch) == expected
    assert await call("daily_get_view_preferences") == expected
    async with factory() as session:
        row = await session.get(UserPreference, user_id)
        assert row.version == 2
        assert row.prefs_json == {
            "theme": "dark", "weekStart": 1, "view": {"weekStart": 1, "groupBy": "tag"},
            "timezone": "Europe/Paris", "active_hours_start": "00:00", "active_hours_end": "17:45",
        }


@pytest.mark.asyncio
async def test_time_resolution_priority(daily_mcp):
    call, factory, user_id = daily_mcp
    async with factory() as session:
        assert (await _resolve_timezone(session, user_id, None)).key == "Asia/Shanghai"
        assert await _resolve_active_hours(session, user_id, None, None) == (time(8), time(22))
    await call("daily_update_view_preferences", preferences={"active_hours_start": "22:00"}, expect_error="before")
    await call("daily_update_view_preferences", preferences=PREFERENCES)
    async with factory() as session:
        assert (await _resolve_timezone(session, user_id, None)).key == "America/New_York"
        assert (await _resolve_timezone(session, user_id, "UTC")).key == "UTC"
        assert await _resolve_active_hours(session, user_id, "08:30", None) == (time(8, 30), time(17, 45))
        assert await _resolve_active_hours(session, user_id, None, "20:00") == (time(9, 15), time(20))


@pytest.mark.asyncio
async def test_focus_and_summary_use_local_date_boundaries(daily_mcp):
    call, _, _ = daily_mcp
    await call(
        "daily_log_focus", started_at="2020-01-06T16:00:00Z", ended_at="2020-01-06T16:01:00Z", actual_seconds=60,
    )
    dates = {"start_date": "2020-01-07", "end_date": "2020-01-07"}
    assert (await call("daily_get_focus_stats", **dates))["total_seconds"] == 60
    await call("daily_update_view_preferences", preferences=PREFERENCES)
    for tool, seconds in [
        ("daily_get_focus_stats", lambda result: result["total_seconds"]),
        ("daily_get_execution_summary", lambda result: result["focus"]["total_seconds"]),
        ("daily_analyze_schedule", lambda result: result["focus_seconds"]),
    ]:
        local = await call(tool, **dates)
        override = await call(tool, timezone="Asia/Shanghai", **dates)
        assert seconds(local) == 0
        assert seconds(override) == 60
        await call(tool, timezone="invalid", expect_error="IANA")


@pytest.mark.asyncio
async def test_task_views_and_habit_checkins_use_preferred_timezone(daily_mcp):
    call, _, _ = daily_mcp
    await call("daily_update_view_preferences", preferences=PREFERENCES)
    await call("daily_create_task", title="Sunday in New York", due_at="2020-01-06T03:00:00Z")
    for tool, params in [
        ("daily_list_tasks", {}), ("daily_get_overdue", {}),
        ("daily_get_today", {"day": "2020-01-05"}), ("daily_get_week_view", {"week_start": "2019-12-30"}),
    ]:
        result = await call(tool, **params)
        assert [task["due_at"] for task in result["tasks"]] == ["2020-01-05T22:00:00-05:00"]
        utc = await call(tool, timezone="UTC", **params)
        assert [task["due_at"] for task in utc["tasks"]] == ([] if params else ["2020-01-06T03:00:00+00:00"])
    habit = await call("daily_create_habit", name="Read", frequency={"type": "daily"})
    args = {"habit_id": habit["id"], "checkin_date": "2020-01-05"}
    assert (await call("daily_checkin_habit", **args))["timezone"] == "America/New_York"
    assert (await call("daily_checkin_habit", timezone="UTC", **args))["timezone"] == "UTC"


@pytest.mark.asyncio
async def test_schedule_active_hours_clip_tasks_and_allow_one_sided_overrides(daily_mcp):
    call, _, _ = daily_mcp
    day = "2020-01-07"

    async def windows(**params):
        result = await call("daily_analyze_schedule", start_date=day, end_date=day, **params)
        return result["free_windows"][0]["windows"]

    assert await windows() == [{"start": f"{day}T08:00:00+08:00", "end": f"{day}T22:00:00+08:00", "minutes": 840}]
    await call("daily_update_view_preferences", preferences=PREFERENCES)
    await call("daily_create_task", title="Early", start_at=f"{day}T13:00:00Z", end_at=f"{day}T15:00:00Z")
    assert await windows() == [{"start": f"{day}T10:00:00-05:00", "end": f"{day}T17:45:00-05:00", "minutes": 465}]
    assert await windows(active_hours_start="11:00") == [
        {"start": f"{day}T11:00:00-05:00", "end": f"{day}T17:45:00-05:00", "minutes": 405},
    ]
    assert await windows(active_hours_end="09:45") == []
    assert await windows(timezone="UTC", active_hours_start="18:00", active_hours_end="19:30") == [
        {"start": f"{day}T18:00:00+00:00", "end": f"{day}T19:30:00+00:00", "minutes": 90},
    ]
    await call("daily_analyze_schedule", active_hours_start="18:00", expect_error="before")
    await call("daily_analyze_schedule", active_hours_end="8:30", expect_error="HH:MM")
    assert await call("daily_get_view_preferences") == PREFERENCES


@pytest.mark.asyncio
@pytest.mark.parametrize(("day", "minutes"), [("2020-03-08", 120), ("2020-11-01", 240)])
async def test_active_hours_measure_elapsed_time_across_dst(daily_mcp, day, minutes):
    call, _, _ = daily_mcp
    result = await call(
        "daily_analyze_schedule", start_date=day, end_date=day, timezone="America/New_York",
        active_hours_start="00:30", active_hours_end="03:30",
    )
    assert result["free_windows"][0]["windows"][0]["minutes"] == minutes
