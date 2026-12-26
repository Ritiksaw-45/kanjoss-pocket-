"""add ml model artifacts

Revision ID: b41e9c2a7d31
Revises: 797cb2da8f90
Create Date: 2026-12-26 01:20:00.000000
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
import app.database.base


revision: str = 'b41e9c2a7d31'
down_revision: Union[str, None] = '797cb2da8f90'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'ml_model_artifacts',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('model_version', sa.String(length=40), nullable=False),
        sa.Column('training_hash', sa.String(length=64), nullable=False),
        sa.Column('sample_size', sa.Integer(), nullable=False),
        sa.Column('trained_at', sa.DateTime(), nullable=False),
        sa.Column('payload_json', sa.Text(), nullable=False),
        sa.Column('metrics_json', sa.Text(), nullable=False),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('user_id', name='uq_ml_model_user'),
    )
    op.create_index('ix_ml_model_artifacts_user_id', 'ml_model_artifacts', ['user_id'], unique=False)


def downgrade() -> None:
    op.drop_index('ix_ml_model_artifacts_user_id', table_name='ml_model_artifacts')
    op.drop_table('ml_model_artifacts')
