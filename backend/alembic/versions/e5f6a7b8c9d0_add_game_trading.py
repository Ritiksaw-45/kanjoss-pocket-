"""Add virtual stock trading game tables.

Revision ID: e5f6a7b8c9d0
Revises: d4e5f6a7b8c9
Create Date: 2026-12-26 17:00:00.000000
"""

from alembic import op
import sqlalchemy as sa

from app.database.base import Money

revision = "e5f6a7b8c9d0"
down_revision = "d4e5f6a7b8c9"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "game_accounts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("cash", Money(precision=14, scale=2), nullable=False, server_default="0.00"),
        sa.Column("starting_balance", Money(precision=14, scale=2), nullable=False, server_default="0.00"),
        sa.Column("remaining_money_at_init", Money(precision=14, scale=2), nullable=False, server_default="0.00"),
        sa.Column("expense_plan_version", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("game_initialized", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("initialized_at", sa.DateTime(), nullable=True),
        sa.Column("last_plan_check", sa.DateTime(), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default="true"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_game_accounts_user_id", "game_accounts", ["user_id"], unique=True)

    op.create_table(
        "game_holdings",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("symbol", sa.String(length=20), nullable=False, index=True),
        sa.Column("quantity", Money(precision=14, scale=2), nullable=False),
        sa.Column("avg_price", Money(precision=14, scale=2), nullable=False),
        sa.Column("current_price", Money(precision=14, scale=2), nullable=False),
        sa.Column("invested", Money(precision=14, scale=2), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_game_holdings_user_symbol", "game_holdings", ["user_id", "symbol"], unique=True)

    op.create_table(
        "game_trades",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("reference", sa.String(length=40), nullable=False, unique=True, index=True),
        sa.Column("symbol", sa.String(length=20), nullable=False, index=True),
        sa.Column("action", sa.String(length=8), nullable=False),
        sa.Column("quantity", Money(precision=14, scale=2), nullable=False),
        sa.Column("price", Money(precision=14, scale=2), nullable=False),
        sa.Column("total", Money(precision=14, scale=2), nullable=False),
        sa.Column("idempotency_key", sa.String(length=120), nullable=True, unique=True, index=True),
        sa.Column("executed_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_game_trades_user_created", "game_trades", ["user_id", "executed_at"])

    op.create_table(
        "game_watchlist",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("symbol", sa.String(length=20), nullable=False, index=True),
        sa.Column("added_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_game_watchlist_user_symbol", "game_watchlist", ["user_id", "symbol"], unique=True)

    op.create_table(
        "game_portfolio_snapshots",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("snapshot_date", sa.Date(), nullable=False, index=True),
        sa.Column("total_value", Money(precision=14, scale=2), nullable=False),
        sa.Column("cash", Money(precision=14, scale=2), nullable=False),
        sa.Column("invested", Money(precision=14, scale=2), nullable=False),
        sa.Column("unrealized_pnl", Money(precision=14, scale=2), nullable=False),
        sa.Column("realized_pnl", Money(precision=14, scale=2), nullable=False),
    )
    op.create_index("ix_game_snapshots_user_date", "game_portfolio_snapshots", ["user_id", "snapshot_date"], unique=True)

    op.create_table(
        "game_settings",
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("expense_plan_version", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_plan_version_seen", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("game_initialized", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("game_balance_initialized_from", Money(precision=14, scale=2), nullable=False, server_default="0.00"),
        sa.Column("last_reset_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    op.drop_index("ix_game_snapshots_user_date", table_name="game_portfolio_snapshots")
    op.drop_table("game_portfolio_snapshots")
    op.drop_index("ix_game_watchlist_user_symbol", table_name="game_watchlist")
    op.drop_table("game_watchlist")
    op.drop_index("ix_game_trades_user_created", table_name="game_trades")
    op.drop_table("game_trades")
    op.drop_index("ix_game_holdings_user_symbol", table_name="game_holdings")
    op.drop_table("game_holdings")
    op.drop_index("ix_game_accounts_user_id", table_name="game_accounts")
    op.drop_table("game_accounts")
    op.drop_table("game_settings")
