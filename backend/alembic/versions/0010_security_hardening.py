"""Enforce non-negative attachment sizes."""

from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("attachments") as batch:
            batch.create_check_constraint("ck_attachments_size_bytes_non_negative", "size_bytes >= 0")
    else:
        op.create_check_constraint(
            "ck_attachments_size_bytes_non_negative", "attachments", "size_bytes >= 0"
        )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "sqlite":
        with op.batch_alter_table("attachments") as batch:
            batch.drop_constraint("ck_attachments_size_bytes_non_negative", type_="check")
    else:
        op.drop_constraint("ck_attachments_size_bytes_non_negative", "attachments", type_="check")
