"""Persist account custom themes.

Revision ID: 0004
Revises: 0003
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    theme_document = postgresql.JSONB(none_as_null=True).with_variant(
        sa.JSON(none_as_null=True), "sqlite"
    )
    op.add_column("users", sa.Column("custom_theme", theme_document))
    op.add_column("users", sa.Column("custom_theme_updated_at", sa.DateTime(timezone=True)))


def downgrade() -> None:
    op.drop_column("users", "custom_theme_updated_at")
    op.drop_column("users", "custom_theme")
