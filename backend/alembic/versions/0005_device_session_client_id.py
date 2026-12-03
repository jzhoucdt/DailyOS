"""Track the client installation associated with a device session.

Revision ID: 0005
Revises: 0004
"""

from alembic import op
import sqlalchemy as sa

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None

INDEX_NAME = "ix_device_sessions_user_id_client_id"


def upgrade() -> None:
    op.add_column("device_sessions", sa.Column("client_id", sa.String(length=128), nullable=True))
    op.create_index(INDEX_NAME, "device_sessions", ["user_id", "client_id"])


def downgrade() -> None:
    op.drop_index(INDEX_NAME, table_name="device_sessions")
    op.drop_column("device_sessions", "client_id")
