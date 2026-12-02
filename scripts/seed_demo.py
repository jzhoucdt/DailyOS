"""Populate a throwaway DailyOS database with a bilingual demo workspace."""

import argparse
import asyncio
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import DatabaseSettings
from app.db.models import FocusSession, Habit, HabitCheckin, Project, SyncEntity, Tag, Task, User
from app.db.session import create_db_engine
from app.services.accounts import create_account
from app.services.sync_engine import habit_checkin_id, record_change

DEMO_EMAIL = "demo@dailyos.local"
DEMO_PASSWORD = "DailyOSDemo123!"


async def add_rows(session: AsyncSession, entity_type: str, rows: list[SyncEntity]) -> None:
    session.add_all(rows)
    await session.flush()
    for row in rows:
        record_change(session, entity_type, row)


async def populate_workspace(session: AsyncSession, user: User, zone: ZoneInfo) -> None:
    today = datetime.now(zone).date()

    def at(day_offset: int, hour: int, minute: int = 0) -> datetime:
        return datetime.combine(today + timedelta(days=day_offset), time(hour, minute), zone)

    garden = Project(user_id=user.id, name="Community Garden · 社区花园", color_hex="#5F806A")
    library = Project(user_id=user.id, name="Reading Corner · 阅读角", color_hex="#5879A1", sort_order=1)
    studio = Project(user_id=user.id, name="Creative Studio · 创作室", color_hex="#B57756", sort_order=2)
    await add_rows(session, "project", [garden, library, studio])

    planning = Tag(user_id=user.id, name="Planning", color_hex="#5879A1")
    outdoors = Tag(user_id=user.id, name="户外", color_hex="#5F806A", sort_order=1)
    research = Tag(user_id=user.id, name="资料整理", color_hex="#B57756", sort_order=2)
    await add_rows(session, "tag", [planning, outdoors, research])

    task_samples = [
        (garden, "Sketch the planting beds", "Leave a wide path beside the herb beds.", -3, 9, 60, 2, [outdoors], True),
        (library, "整理交换书单", "按主题归类，给每本书写一句推荐语。", -1, 14, 45, 1, [research], True),
        (garden, "Review the spring planting plan", "Check shade, spacing, and the watering schedule.", 0, 9, 60, 3, [planning, outdoors], False),
        (studio, "给活动海报配色", "为印刷版和手机预览各做一套配色。", 0, 14, 90, 2, [planning], False),
        (library, "Draft the book swap announcement", "Include a short guide for first-time visitors.", 1, 11, 45, 2, [planning], False),
        (garden, "核对种子和工具清单", "标记可以借用的工具和需要补充的种子。", 2, 10, 30, 1, [outdoors], False),
        (studio, "Photograph the finished display", "Capture a wide shot and three details.", 3, 15, 45, 0, [], False),
        (library, "收集下期主题建议", "把建议放进下周的选题清单。", 5, 16, 30, 0, [research], False),
    ]
    tasks = []
    for position, sample in enumerate(task_samples):
        project, title, content, offset, hour, minutes, priority, tags, completed = sample
        start = at(offset, hour)
        end = start + timedelta(minutes=minutes)
        tasks.append(Task(
            user_id=user.id, project_id=project.id, title=title, content=content,
            priority=priority, sort_order=position, start_at=start, end_at=end, due_at=end,
            timezone=zone.key, tag_ids_json=[str(tag.id) for tag in tags],
            status="completed" if completed else "todo", completed_at=end if completed else None,
        ))
    await add_rows(session, "task", tasks)

    habit_samples = [
        ("Read 20 minutes · 阅读 20 分钟", "#5879A1", "晚上", (0, -1, -2, -3, -5, -6)),
        ("Stretch break · 拉伸休息", "#B57756", "下午", (-1, -2, -4, -5, -6)),
        ("Morning walk · 晨间散步", "#5F806A", "上午", (0, -1, -3, -4, -6)),
    ]
    habits = [
        Habit(
            user_id=user.id, name=name, color_hex=color, sort_order=position,
            frequency_json={"type": "daily", "schedule": "daily", "section": section, "showInToday": True},
        )
        for position, (name, color, section, _) in enumerate(habit_samples)
    ]
    await add_rows(session, "habit", habits)

    checkins = []
    for habit, (_, _, _, offsets) in zip(habits, habit_samples, strict=True):
        for offset in sorted(offsets):
            day = today + timedelta(days=offset)
            checkins.append(HabitCheckin(
                id=habit_checkin_id(habit.id, day), user_id=user.id, habit_id=habit.id,
                checkin_date=day, timezone=zone.key, count=1,
            ))
    await add_rows(session, "habit_checkin", checkins)

    focus_samples = [
        (tasks[0], at(-5, 10), "pomodoro", 25, "Measured the garden layout."),
        (tasks[3], at(-4, 13), "stopwatch", 35, "试了两组配色。"),
        (tasks[0], at(-3, 9), "pomodoro", 25, "Drew the paths and herb beds."),
        (tasks[2], at(-2, 10), "pomodoro", 25, "Compared planting guides."),
        (tasks[1], at(-1, 14), "pomodoro", 25, "按类别整理交换书目。"),
        (tasks[1], at(-1, 14, 30), "stopwatch", 12, "写完推荐语。"),
    ]
    await add_rows(session, "focus_session", [
        FocusSession(
            user_id=user.id, task_id=task.id, mode=mode, status="completed",
            planned_minutes=minutes if mode == "pomodoro" else None, actual_seconds=minutes * 60,
            note=note, started_at=start, ended_at=start + timedelta(minutes=minutes),
        )
        for task, start, mode, minutes, note in focus_samples
    ])


async def seed_demo(zone: ZoneInfo) -> bool:
    engine = create_db_engine(DatabaseSettings().database_url)
    try:
        async with async_sessionmaker(engine, expire_on_commit=False).begin() as session:
            if await session.scalar(select(User.id).where(User.email == DEMO_EMAIL)) is not None:
                return False
            user = await create_account(
                session, username=None, email=DEMO_EMAIL, password=DEMO_PASSWORD,
                with_default_projects=False,
            )
            user.nickname = "DailyOS Demo"
            await populate_workspace(session, user, zone)
        return True
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--timezone", default="UTC", help="IANA time zone for demo dates (default: UTC)")
    args = parser.parse_args()
    try:
        zone = ZoneInfo(args.timezone)
    except (ValueError, ZoneInfoNotFoundError):
        parser.error(f"unknown time zone: {args.timezone}")
    if asyncio.run(seed_demo(zone)):
        print(f"Seeded demo workspace for {DEMO_EMAIL} ({zone.key}).")
    else:
        print(f"An account for {DEMO_EMAIL} already exists. No demo data was written.")


if __name__ == "__main__":
    main()
