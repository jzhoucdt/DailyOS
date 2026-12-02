"""Add password accounts and scope mutation IDs to each account."""

from alembic import op
import sqlalchemy as sa

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.alter_column("phone_e164", existing_type=sa.String(16), nullable=True)
        batch.add_column(sa.Column("username", sa.String(64), nullable=True))
        batch.add_column(sa.Column("email", sa.String(254), nullable=True))
        batch.add_column(sa.Column("password_hash", sa.String(255), nullable=True))
        batch.add_column(sa.Column("is_admin", sa.Boolean(), server_default=sa.false(), nullable=False))
        batch.create_unique_constraint(op.f("uq_users_username"), ["username"])
        batch.create_unique_constraint(op.f("uq_users_email"), ["email"])

    with op.batch_alter_table("processed_mutations") as batch:
        batch.drop_constraint(op.f("pk_processed_mutations"), type_="primary")
        batch.create_primary_key(op.f("pk_processed_mutations"), ["user_id", "client_mutation_id"])


def downgrade() -> None:
    with op.batch_alter_table("processed_mutations") as batch:
        batch.drop_constraint(op.f("pk_processed_mutations"), type_="primary")
        batch.create_primary_key(op.f("pk_processed_mutations"), ["client_mutation_id"])

    with op.batch_alter_table("users") as batch:
        batch.drop_constraint(op.f("uq_users_email"), type_="unique")
        batch.drop_constraint(op.f("uq_users_username"), type_="unique")
        batch.drop_column("is_admin")
        batch.drop_column("password_hash")
        batch.drop_column("email")
        batch.drop_column("username")
        batch.alter_column("phone_e164", existing_type=sa.String(16), nullable=False)
