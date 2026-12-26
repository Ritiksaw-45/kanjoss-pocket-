"""Store realized P&L on each simulated sell trade.

Revision ID: f6a7b8c9d0e1
Revises: e5f6a7b8c9d0
Create Date: 2026-12-26 18:00:00.000000
"""

from alembic import op
import sqlalchemy as sa

from app.database.base import Money

revision = "f6a7b8c9d0e1"
down_revision = "e5f6a7b8c9d0"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "game_trades",
        sa.Column("realized_pnl", Money(precision=14, scale=2), nullable=False, server_default="0.00"),
    )


def downgrade() -> None:
    op.drop_column("game_trades", "realized_pnl")
