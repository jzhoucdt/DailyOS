"""Add invite codes, account activation and system announcements.

Revision ID: 0006
Revises: 0005
"""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None

INVITED_BY_FK = "fk_users_invited_by_code_id_invite_codes"


def upgrade() -> None:
    op.create_table(
        "invite_codes",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("code", sa.String(64), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("max_uses", sa.Integer(), server_default=sa.text("1"), nullable=False),
        sa.Column("used_count", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("max_uses >= 1", name=op.f("ck_invite_codes_max_uses")),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_invite_codes_created_by_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_invite_codes")),
    )
    op.create_index(op.f("ix_invite_codes_code"), "invite_codes", ["code"], unique=True)

    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column("invited_by_code_id", sa.Uuid(), nullable=True))
        batch.add_column(
            sa.Column("is_active", sa.Boolean(), server_default=sa.true(), nullable=False)
        )
        batch.create_foreign_key(
            op.f(INVITED_BY_FK),
            "invite_codes",
            ["invited_by_code_id"],
            ["id"],
            ondelete="SET NULL",
        )

    op.create_table(
        "system_announcements",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("level", sa.String(16), server_default=sa.text("'info'"), nullable=False),
        sa.Column("starts_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("ends_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("is_active", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("dismissible", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("created_by", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint("length(trim(title)) > 0", name=op.f("ck_system_announcements_title")),
        sa.CheckConstraint(
            "length(trim(message)) > 0", name=op.f("ck_system_announcements_message")
        ),
        sa.CheckConstraint(
            "level IN ('info', 'warning', 'maintenance')",
            name=op.f("ck_system_announcements_level"),
        ),
        sa.CheckConstraint(
            "starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at",
            name=op.f("ck_system_announcements_time_window"),
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_system_announcements_created_by_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_system_announcements")),
    )


def downgrade() -> None:
    op.drop_table("system_announcements")
    with op.batch_alter_table("users") as batch:
        batch.drop_constraint(op.f(INVITED_BY_FK), type_="foreignkey")
        batch.drop_column("is_active")
        batch.drop_column("invited_by_code_id")
    op.drop_table("invite_codes")
