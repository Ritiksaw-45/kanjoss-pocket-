"""Add wallet_accounts for the PRD tracked-balance account.

Revision ID: d4e5f6a7b8c9
Revises: c3f8b1a9d402
Create Date: 2026-12-26 16:00:00.000000
"""

from alembic import op
import sqlalchemy as sa

from app.database.base import Money

revision = "d4e5f6a7b8c9"
down_revision = "c3f8b1a9d402"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "wallet_accounts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("account_kind", sa.String(length=20), nullable=False, server_default="tracked"),
        sa.Column("opening_balance", Money(precision=14, scale=2), nullable=False, server_default="0.00"),
        sa.Column("currency", sa.String(length=3), nullable=False, server_default="INR"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_wallet_accounts_user_id", "wallet_accounts", ["user_id"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_wallet_accounts_user_id", table_name="wallet_accounts")
    op.drop_table("wallet_accounts")
