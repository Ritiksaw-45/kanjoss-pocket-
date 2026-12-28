"""Invest & Learn portfolio plan-awareness, trade history, watchlist, snapshots and reset audit.

Revision ID: d0e1f2a3b4c5
Revises: c9d0e1f2a4b5

Compatible with SQLite (dev) and PostgreSQL (prod). Enables RLS on the new
user-scoped tables following the b8c9d0e1f2a3 defense-in-depth pattern.
"""

from alembic import op
import sqlalchemy as sa

from app.database.base import Money

revision = "d0e1f2a3b4c5"
down_revision = "c9d0e1f2a4b5"
branch_labels = None
depends_on = None

UID = "NULLIF(current_setting('app.current_user_id', true), '')::int"

NEW_TABLES = [
    "virtual_trades",
    "virtual_watchlist",
    "virtual_portfolio_snapshots",
    "virtual_game_reset_logs",
]


def _enable_rls() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    for table in NEW_TABLES:
        expr = f"user_id = {UID}"
        op.execute(
            f"CREATE POLICY rls_{table}_owner ON {table} USING ({expr}) WITH CHECK ({expr})"
        )
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def _disable_rls() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return
    for table in NEW_TABLES:
        op.execute(f"DROP POLICY IF EXISTS rls_{table}_owner ON {table}")
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")


def upgrade() -> None:
    with op.batch_alter_table("virtual_portfolios") as batch:
        batch.add_column(sa.Column("realized_pnl", Money(precision=14, scale=2), nullable=False, server_default="0.00"))
        batch.add_column(sa.Column("initialized_from_plan_amount", Money(precision=14, scale=2), nullable=False, server_default="10000.00"))
        batch.add_column(sa.Column("acknowledged_plan_amount", Money(precision=14, scale=2), nullable=False, server_default="10000.00"))
        batch.add_column(sa.Column("acknowledged_plan_version", sa.Integer(), nullable=False, server_default="1"))
        batch.add_column(sa.Column("reset_count", sa.Integer(), nullable=False, server_default="0"))
        batch.add_column(sa.Column("initialized_at", sa.DateTime(), nullable=False, server_default=sa.func.current_timestamp()))

    op.create_table(
        "virtual_trades",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("symbol", sa.String(length=20), nullable=False, index=True),
        sa.Column("action", sa.String(length=8), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("price", Money(precision=14, scale=2), nullable=False),
        sa.Column("total_amount", Money(precision=14, scale=2), nullable=False),
        sa.Column("realized_pnl", Money(precision=14, scale=2), nullable=True),
        sa.Column("price_source", sa.String(length=120), nullable=False, server_default="delayed"),
        sa.Column("is_delayed", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("idempotency_key", sa.String(length=120), nullable=True, unique=True, index=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_virtual_trades_user_created", "virtual_trades", ["user_id", "created_at"])

    op.create_table(
        "virtual_watchlist",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("symbol", sa.String(length=20), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("user_id", "symbol", name="uq_virtual_watchlist_user_symbol"),
    )

    op.create_table(
        "virtual_portfolio_snapshots",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("recorded_at", sa.Date(), nullable=False),
        sa.Column("total_value", Money(precision=14, scale=2), nullable=False),
        sa.Column("cash", Money(precision=14, scale=2), nullable=False),
        sa.Column("invested_value", Money(precision=14, scale=2), nullable=False),
        sa.Column("unrealized_pnl", Money(precision=14, scale=2), nullable=False, server_default="0.00"),
        sa.Column("realized_pnl", Money(precision=14, scale=2), nullable=False, server_default="0.00"),
        sa.UniqueConstraint("user_id", "recorded_at", name="uq_virtual_snapshot_user_date"),
    )

    op.create_table(
        "virtual_game_reset_logs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("previous_balance", Money(precision=14, scale=2), nullable=False),
        sa.Column("previous_cash", Money(precision=14, scale=2), nullable=False),
        sa.Column("new_balance", Money(precision=14, scale=2), nullable=False),
        sa.Column("reason", sa.String(length=120), nullable=False, server_default="user_reset"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )

    _enable_rls()


def downgrade() -> None:
    _disable_rls()

    op.drop_table("virtual_game_reset_logs")
    op.drop_table("virtual_portfolio_snapshots")
    op.drop_table("virtual_watchlist")
    op.drop_index("ix_virtual_trades_user_created", table_name="virtual_trades")
    op.drop_table("virtual_trades")

    with op.batch_alter_table("virtual_portfolios") as batch:
        batch.drop_column("initialized_at")
        batch.drop_column("reset_count")
        batch.drop_column("acknowledged_plan_version")
        batch.drop_column("acknowledged_plan_amount")
        batch.drop_column("initialized_from_plan_amount")
        batch.drop_column("realized_pnl")
