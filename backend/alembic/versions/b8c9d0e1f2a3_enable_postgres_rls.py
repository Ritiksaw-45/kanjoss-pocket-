"""Enable defense-in-depth PostgreSQL Row Level Security on user-scoped tables.

Revision ID: b8c9d0e1f2a3
Revises: a7b8c9d0e1f2

RLS is enforced for non-table-owner database roles (production should connect with a
dedicated `kanjoos_app` role that does not own the tables). The application sets
`app.current_user_id` per request transaction in `app.database.base.get_db`.
On SQLite this migration is a no-op; Python ownership checks always apply.
"""

from alembic import op

revision = "b8c9d0e1f2a3"
down_revision = "a7b8c9d0e1f2"
branch_labels = None
depends_on = None

UID = "NULLIF(current_setting('app.current_user_id', true), '')::int"

USER_ID_TABLES = [
    "wallet_accounts", "user_preferences", "transactions", "budgets", "budget_categories",
    "planned_payments", "savings_goals", "goal_contributions", "pocket_strength_history",
    "virtual_game_sessions", "virtual_portfolios", "virtual_game_history", "learning_progress",
    "quiz_attempts", "ai_conversations", "ai_messages", "notifications", "ml_model_artifacts",
    "payment_profiles", "payment_qr_tokens", "payment_ledger_entries",
    "game_accounts", "game_holdings", "game_trades", "game_watchlist",
    "game_portfolio_snapshots", "game_settings", "user_sessions", "recovery_codes",
    "mfa_enrollments",
]

NULLABLE_USER_ID_TABLES = ["categories", "audit_logs", "payment_audit_logs"]

PARTY_TABLES = {
    "payment_requests": ("requester_id", "receiver_id"),
    "payment_transactions": ("sender_id", "receiver_id"),
}


def _policy(table: str, expr: str) -> None:
    op.execute(
        f"CREATE POLICY rls_{table}_owner ON {table} "
        f"USING ({expr}) WITH CHECK ({expr})"
    )


def upgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return

    op.execute(f"CREATE POLICY rls_users_self ON users USING (id = {UID}) WITH CHECK (id = {UID})")
    op.execute("ALTER TABLE users ENABLE ROW LEVEL SECURITY")

    for table in USER_ID_TABLES:
        _policy(table, f"user_id = {UID}")
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")

    for table in NULLABLE_USER_ID_TABLES:
        _policy(table, f"user_id IS NULL OR user_id = {UID}")
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")

    for table, (first, second) in PARTY_TABLES.items():
        expr = f"{first} = {UID} OR {second} = {UID}"
        _policy(table, expr)
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    if op.get_bind().dialect.name != "postgresql":
        return

    for table in (
        ["users"] + USER_ID_TABLES + NULLABLE_USER_ID_TABLES + list(PARTY_TABLES)
    ):
        name = "rls_users_self" if table == "users" else f"rls_{table}_owner"
        op.execute(f"DROP POLICY IF EXISTS {name} ON {table}")
        op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")
