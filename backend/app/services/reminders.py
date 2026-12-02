"""Task reminder anchors and default minute offsets."""

from __future__ import annotations

from datetime import datetime

DEFAULT_REMINDER_OFFSETS: tuple[int, ...] = (0, 5)


def reminder_anchor(start_at: datetime | None, due_at: datetime | None) -> datetime | None:
    """Use the start when present and otherwise use the due time, including for all-day tasks."""
    return start_at or due_at


def default_reminder_offsets(start_at: datetime | None, due_at: datetime | None) -> list[int]:
    """Default to on-time and five minutes early when the task has an anchor."""
    return list(DEFAULT_REMINDER_OFFSETS) if reminder_anchor(start_at, due_at) is not None else []
