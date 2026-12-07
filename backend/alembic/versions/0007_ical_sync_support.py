"""Add calendar item identities and read-only subscription tokens.

Revision ID: 0007
Revises: 0006
"""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("tasks", sa.Column("ical_uid", sa.String(255), nullable=True))
    op.add_column("tasks", sa.Column("ical_component", sa.String(6), nullable=True))
    op.create_index("uq_tasks_user_id_ical_uid", "tasks", ["user_id", "ical_uid"], unique=True)

    op.create_table(
        "calendar_feed_tokens",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"]),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_index(
        "uq_calendar_feed_tokens_user_id_active",
        "calendar_feed_tokens",
        ["user_id"],
        unique=True,
        postgresql_where=sa.text("revoked_at IS NULL"),
        sqlite_where=sa.text("revoked_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_table("calendar_feed_tokens")
    op.drop_index("uq_tasks_user_id_ical_uid", table_name="tasks")
    # Native DROP COLUMN avoids rebuilding a table referenced by other entities.
    with op.batch_alter_table("tasks", recreate="never") as batch:
        batch.drop_column("ical_component")
        batch.drop_column("ical_uid")
