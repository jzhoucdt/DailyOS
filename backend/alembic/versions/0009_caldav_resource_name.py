"""Persist CalDAV resource filenames independently of iCalendar UIDs."""

import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("tasks", sa.Column("caldav_resource_name", sa.String(255), nullable=True))


def downgrade() -> None:
    op.drop_column("tasks", "caldav_resource_name")
