"""MCP OAuth refresh-token grant rotation

Revision ID: 0002
Revises: 0001
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

JSON_DOCUMENT = postgresql.JSONB(none_as_null=True).with_variant(
    sa.JSON(none_as_null=True), "sqlite"
)


def upgrade() -> None:
    op.create_table(
        "mcp_oauth_grants",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("refresh_jti", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("client_id", sa.Text(), nullable=False),
        sa.Column(
            "scopes_json", JSON_DOCUMENT, server_default=sa.text("'[]'"), nullable=False
        ),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("rotated_to_jti", sa.String(length=64), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_mcp_oauth_grants_user_id_users")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_mcp_oauth_grants")),
        sa.UniqueConstraint("refresh_jti", name=op.f("uq_mcp_oauth_grants_refresh_jti")),
    )
    op.create_index(
        "ix_mcp_oauth_grants_user_id", "mcp_oauth_grants", ["user_id"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_mcp_oauth_grants_user_id", table_name="mcp_oauth_grants")
    op.drop_table("mcp_oauth_grants")
