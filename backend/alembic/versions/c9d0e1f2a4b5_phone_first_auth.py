"""Phone-first authentication: immutable UUIDs, verified contacts, challenges, recovery and audit.

Revision ID: c9d0e1f2a4b5
Revises: b8c9d0e1f2a3

Compatible with SQLite (dev) and PostgreSQL (prod). OTP codes are stored only as keyed
HMAC hashes; contact values are encrypted at rest and never written to logs.
"""

import uuid

from alembic import op
import sqlalchemy as sa

revision = "c9d0e1f2a4b5"
down_revision = "b8c9d0e1f2a3"
branch_labels = None
depends_on = None

UID = "NULLIF(current_setting('app.current_user_id', true), '')::int"


def upgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column("public_id", sa.String(36), nullable=True))
        batch.alter_column("email", existing_type=sa.String(255), nullable=True)
        batch.alter_column("password_hash", existing_type=sa.String(255), nullable=True)

    with op.batch_alter_table("user_sessions") as batch:
        batch.add_column(sa.Column("scope", sa.String(32), nullable=False, server_default="full"))
        batch.add_column(sa.Column("refresh_jti", sa.String(64), nullable=True))
        batch.add_column(sa.Column("refresh_used_at", sa.DateTime(), nullable=True))
        batch.add_column(sa.Column("access_expires_at", sa.DateTime(), nullable=True))
        batch.add_column(sa.Column("step_up_at", sa.DateTime(), nullable=True))
    op.create_index("ix_user_sessions_refresh_jti", "user_sessions", ["refresh_jti"], unique=True)

    # Backfill immutable UUIDs for pre-existing accounts (never derived from phone/email).
    users = op.get_bind().execute(sa.text("SELECT id FROM users")).fetchall()
    for (uid,) in users:
        op.get_bind().execute(
            sa.text("UPDATE users SET public_id = :pid WHERE id = :uid"),
            {"pid": str(uuid.uuid4()), "uid": uid},
        )
    op.create_index("ix_users_public_id", "users", ["public_id"], unique=True)

    op.create_table(
        "user_phone_numbers",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("phone_e164", sa.String(20), nullable=False),
        sa.Column("country_code", sa.String(8), nullable=False, server_default="+91"),
        sa.Column("is_verified", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("verified_at", sa.DateTime(), nullable=True),
        sa.Column("released_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_user_phone_numbers_user", "user_phone_numbers", ["user_id"])
    op.create_index(
        "uq_active_verified_phone", "user_phone_numbers", ["phone_e164"], unique=True,
        sqlite_where=sa.text("is_active = 1 AND is_verified = 1"),
        postgresql_where=sa.text("is_active AND is_verified"),
    )

    op.create_table(
        "user_email_addresses",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("email", sa.String(255), nullable=False),
        sa.Column("is_verified", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("verification_source", sa.String(24), nullable=False, server_default="challenge"),
        sa.Column("verified_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_user_email_addresses_user", "user_email_addresses", ["user_id"])
    op.create_index(
        "uq_active_verified_email", "user_email_addresses", ["email"], unique=True,
        sqlite_where=sa.text("is_active = 1 AND is_verified = 1"),
        postgresql_where=sa.text("is_active AND is_verified"),
    )

    op.create_table(
        "authentication_challenges",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("ref", sa.String(64), nullable=False),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("purpose", sa.String(32), nullable=False),
        sa.Column("channel", sa.String(12), nullable=False),
        sa.Column("target_hash", sa.String(64), nullable=False),
        sa.Column("target_ciphertext", sa.Text(), nullable=False),
        sa.Column("code_hash", sa.String(64), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("max_attempts", sa.Integer(), nullable=False, server_default="5"),
        sa.Column("client_tag", sa.String(64), nullable=True),
        sa.Column("provider", sa.String(32), nullable=True),
        sa.Column("provider_message_id", sa.String(120), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("last_sent_at", sa.DateTime(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("consumed_at", sa.DateTime(), nullable=True),
    )
    op.create_index("ix_authentication_challenges_ref", "authentication_challenges", ["ref"], unique=True)
    op.create_index("ix_auth_challenges_target_hash", "authentication_challenges", ["target_hash", "purpose"])
    op.create_index("ix_auth_challenges_expires", "authentication_challenges", ["expires_at", "consumed_at"])

    op.create_table(
        "account_recovery_requests",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("ref", sa.String(64), nullable=False),
        sa.Column("channel", sa.String(24), nullable=False, server_default="verified_email"),
        sa.Column("status", sa.String(24), nullable=False, server_default="pending"),
        sa.Column("risk_score", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("challenge_ref", sa.String(64), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("resolved_at", sa.DateTime(), nullable=True),
    )
    op.create_index("ix_account_recovery_requests_ref", "account_recovery_requests", ["ref"], unique=True)

    op.create_table(
        "phone_change_requests",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("old_phone_hash", sa.String(64), nullable=True),
        sa.Column("new_phone_hash", sa.String(64), nullable=False),
        sa.Column("challenge_ref", sa.String(64), nullable=False),
        sa.Column("status", sa.String(24), nullable=False, server_default="pending"),
        sa.Column("risk_score", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("waiting_until", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("completed_at", sa.DateTime(), nullable=True),
    )
    op.create_index("ix_phone_change_requests_user_id", "phone_change_requests", ["user_id"])

    op.create_table(
        "authentication_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("event_type", sa.String(48), nullable=False),
        sa.Column("outcome", sa.String(16), nullable=False, server_default="success"),
        sa.Column("channel", sa.String(24), nullable=True),
        sa.Column("client_tag", sa.String(64), nullable=True),
        sa.Column("risk_score", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("details_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_auth_events_user_created", "authentication_events", ["user_id", "created_at"])

    op.create_table(
        "security_alerts",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("alert_type", sa.String(48), nullable=False),
        sa.Column("severity", sa.String(16), nullable=False, server_default="info"),
        sa.Column("message", sa.String(300), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_security_alerts_user_id", "security_alerts", ["user_id"])

    op.create_table(
        "security_audit_logs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("action", sa.String(64), nullable=False),
        sa.Column("outcome", sa.String(16), nullable=False, server_default="success"),
        sa.Column("client_tag", sa.String(64), nullable=True),
        sa.Column("details_json", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_security_audit_user_created", "security_audit_logs", ["user_id", "created_at"])

    # PostgreSQL RLS on new user-scoped tables (defense in depth for non-owner app roles).
    # authentication_challenges is intentionally excluded: pre-auth verification by hashed ref
    # requires lookup before a user id exists, and it stores no plaintext OTP or contact values.
    if op.get_bind().dialect.name == "postgresql":
        for table in (
            "user_phone_numbers", "user_email_addresses", "account_recovery_requests",
            "phone_change_requests", "authentication_events", "security_alerts", "security_audit_logs",
        ):
            expr = f"user_id = {UID}"
            op.execute(f"CREATE POLICY rls_{table}_owner ON {table} USING ({expr}) WITH CHECK ({expr})")
            op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")

    # Legacy email addresses were never OTP-verified: backfill as unverified (not recovery-eligible).
    op.execute(
        "INSERT INTO user_email_addresses "
        "(user_id, email, is_verified, is_active, verification_source, created_at, updated_at) "
        "SELECT id, lower(email), 0, 1, 'legacy_unverified', "
        "COALESCE(created_at, CURRENT_TIMESTAMP), COALESCE(updated_at, CURRENT_TIMESTAMP) "
        "FROM users WHERE email IS NOT NULL AND NOT EXISTS ("
        "SELECT 1 FROM user_email_addresses e WHERE e.user_id = users.id AND e.email = lower(users.email))"
    )


def downgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        for table in (
            "user_phone_numbers", "user_email_addresses", "account_recovery_requests",
            "phone_change_requests", "authentication_events", "security_alerts", "security_audit_logs",
        ):
            op.execute(f"DROP POLICY IF EXISTS rls_{table}_owner ON {table}")
            op.execute(f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY")
    for table in (
        "security_audit_logs", "security_alerts", "authentication_events", "phone_change_requests",
        "account_recovery_requests", "authentication_challenges", "user_email_addresses", "user_phone_numbers",
    ):
        op.drop_table(table)
    op.drop_index("ix_user_sessions_refresh_jti", "user_sessions")
    with op.batch_alter_table("user_sessions") as batch:
        for col in ("step_up_at", "access_expires_at", "refresh_used_at", "refresh_jti", "scope"):
            batch.drop_column(col)
    op.drop_index("ix_users_public_id", "users")
    with op.batch_alter_table("users") as batch:
        batch.drop_column("public_id")
