"""add qr payments

Revision ID: c3f8b1a9d402
Revises: b41e9c2a7d31
Create Date: 2026-12-26 02:00:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import app.database.base

revision: str = 'c3f8b1a9d402'
down_revision: Union[str, None] = 'b41e9c2a7d31'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'payment_profiles',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('virtual_balance', app.database.base.Money(precision=14, scale=2), nullable=False),
        sa.Column('is_simulated', sa.Boolean(), nullable=False),
        sa.Column('verified_phone', sa.String(length=32), nullable=True),
        sa.Column('updated_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_payment_profiles_user_id', 'payment_profiles', ['user_id'], unique=True)
    op.create_index('ix_payment_profiles_verified_phone', 'payment_profiles', ['verified_phone'], unique=False)

    op.create_table(
        'payment_qr_tokens',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('token', sa.String(length=64), nullable=False),
        sa.Column('version', sa.String(length=8), nullable=False),
        sa.Column('expires_at', sa.DateTime(), nullable=False),
        sa.Column('revoked_at', sa.DateTime(), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_qr_tokens_user_active', 'payment_qr_tokens', ['user_id', 'revoked_at'], unique=False)
    op.create_index('ix_payment_qr_tokens_user_id', 'payment_qr_tokens', ['user_id'], unique=False)
    op.create_index('ix_payment_qr_tokens_token', 'payment_qr_tokens', ['token'], unique=True)

    op.create_table(
        'payment_requests',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('requester_id', sa.Integer(), nullable=False),
        sa.Column('receiver_id', sa.Integer(), nullable=False),
        sa.Column('amount', app.database.base.Money(precision=14, scale=2), nullable=False),
        sa.Column('description', sa.String(length=255), nullable=True),
        sa.Column('status', sa.String(length=16), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('responded_at', sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(['receiver_id'], ['users.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['requester_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_payment_requests_receiver_status', 'payment_requests', ['receiver_id', 'status'], unique=False)
    op.create_index('ix_payment_requests_requester_id', 'payment_requests', ['requester_id'], unique=False)
    op.create_index('ix_payment_requests_receiver_id', 'payment_requests', ['receiver_id'], unique=False)

    op.create_table(
        'payment_transactions',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('reference', sa.String(length=40), nullable=False),
        sa.Column('sender_id', sa.Integer(), nullable=False),
        sa.Column('receiver_id', sa.Integer(), nullable=False),
        sa.Column('amount', app.database.base.Money(precision=14, scale=2), nullable=False),
        sa.Column('description', sa.String(length=255), nullable=True),
        sa.Column('status', sa.String(length=16), nullable=False),
        sa.Column('mode', sa.String(length=16), nullable=False),
        sa.Column('idempotency_key', sa.String(length=120), nullable=True),
        sa.Column('qr_token_id', sa.Integer(), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['qr_token_id'], ['payment_qr_tokens.id'], ondelete='SET NULL'),
        sa.ForeignKeyConstraint(['receiver_id'], ['users.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['sender_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_payment_transactions_sender_created', 'payment_transactions', ['sender_id', 'created_at'], unique=False)
    op.create_index('ix_payment_transactions_receiver_created', 'payment_transactions', ['receiver_id', 'created_at'], unique=False)
    op.create_index('ix_payment_transactions_reference', 'payment_transactions', ['reference'], unique=True)
    op.create_index('ix_payment_transactions_sender_id', 'payment_transactions', ['sender_id'], unique=False)
    op.create_index('ix_payment_transactions_receiver_id', 'payment_transactions', ['receiver_id'], unique=False)
    op.create_index('ix_payment_transactions_idempotency_key', 'payment_transactions', ['idempotency_key'], unique=True)

    op.create_table(
        'payment_ledger_entries',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('payment_transaction_id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('direction', sa.String(length=8), nullable=False),
        sa.Column('amount', app.database.base.Money(precision=14, scale=2), nullable=False),
        sa.Column('balance_after', app.database.base.Money(precision=14, scale=2), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['payment_transaction_id'], ['payment_transactions.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('payment_transaction_id', 'user_id', name='uq_payment_ledger_tx_user'),
    )
    op.create_index('ix_payment_ledger_entries_payment_transaction_id', 'payment_ledger_entries', ['payment_transaction_id'], unique=False)
    op.create_index('ix_payment_ledger_entries_user_id', 'payment_ledger_entries', ['user_id'], unique=False)

    op.create_table(
        'payment_provider_events',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('provider', sa.String(length=40), nullable=False),
        sa.Column('event_id', sa.String(length=120), nullable=False),
        sa.Column('payload_json', sa.Text(), nullable=False),
        sa.Column('signature_valid', sa.Boolean(), nullable=False),
        sa.Column('status', sa.String(length=32), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_payment_provider_events_event_id', 'payment_provider_events', ['event_id'], unique=True)

    op.create_table(
        'payment_audit_logs',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=True),
        sa.Column('action', sa.String(length=80), nullable=False),
        sa.Column('details_json', sa.Text(), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_payment_audit_logs_user_id', 'payment_audit_logs', ['user_id'], unique=False)


def downgrade() -> None:
    op.drop_index('ix_payment_audit_logs_user_id', table_name='payment_audit_logs')
    op.drop_table('payment_audit_logs')
    op.drop_index('ix_payment_provider_events_event_id', table_name='payment_provider_events')
    op.drop_table('payment_provider_events')
    op.drop_index('ix_payment_ledger_entries_user_id', table_name='payment_ledger_entries')
    op.drop_index('ix_payment_ledger_entries_payment_transaction_id', table_name='payment_ledger_entries')
    op.drop_table('payment_ledger_entries')
    op.drop_index('ix_payment_transactions_idempotency_key', table_name='payment_transactions')
    op.drop_index('ix_payment_transactions_receiver_id', table_name='payment_transactions')
    op.drop_index('ix_payment_transactions_sender_id', table_name='payment_transactions')
    op.drop_index('ix_payment_transactions_reference', table_name='payment_transactions')
    op.drop_index('ix_payment_transactions_receiver_created', table_name='payment_transactions')
    op.drop_index('ix_payment_transactions_sender_created', table_name='payment_transactions')
    op.drop_table('payment_transactions')
    op.drop_index('ix_payment_requests_receiver_id', table_name='payment_requests')
    op.drop_index('ix_payment_requests_requester_id', table_name='payment_requests')
    op.drop_index('ix_payment_requests_receiver_status', table_name='payment_requests')
    op.drop_table('payment_requests')
    op.drop_index('ix_payment_qr_tokens_token', table_name='payment_qr_tokens')
    op.drop_index('ix_payment_qr_tokens_user_id', table_name='payment_qr_tokens')
    op.drop_index('ix_qr_tokens_user_active', table_name='payment_qr_tokens')
    op.drop_table('payment_qr_tokens')
    op.drop_index('ix_payment_profiles_verified_phone', table_name='payment_profiles')
    op.drop_index('ix_payment_profiles_user_id', table_name='payment_profiles')
    op.drop_table('payment_profiles')
