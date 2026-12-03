"""add cases table and case_id to documents

Revision ID: 002_add_cases
Revises: bc94e2f1cc44
Create Date: 2026-11-17
"""

from alembic import op
import sqlalchemy as sa

revision = '002_add_cases'
down_revision = 'bc94e2f1cc44'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'cases',
        sa.Column('id', sa.Uuid(as_uuid=True), nullable=False),
        sa.Column('case_number', sa.String(32), nullable=False),
        sa.Column('name', sa.String(255), nullable=False),
        sa.Column('po_number', sa.String(128), nullable=True),
        sa.Column('status', sa.String(32), nullable=False, server_default='OPEN'),
        sa.Column('created_by', sa.String(128), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()')),
        sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()')),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('case_number', name='uq_cases_case_number'),
    )
    op.create_index('ix_cases_case_number', 'cases', ['case_number'])
    op.create_index('ix_cases_status', 'cases', ['status'])
    op.create_index('ix_cases_po_number', 'cases', ['po_number'])

    op.add_column('documents', sa.Column('case_id', sa.Uuid(as_uuid=True), nullable=True))
    op.create_foreign_key('fk_documents_case_id', 'documents', 'cases', ['case_id'], ['id'], ondelete='SET NULL')
    op.create_index('ix_documents_case_id', 'documents', ['case_id'])


def downgrade() -> None:
    op.drop_index('ix_documents_case_id', table_name='documents')
    op.drop_constraint('fk_documents_case_id', 'documents', type_='foreignkey')
    op.drop_column('documents', 'case_id')
    op.drop_table('cases')
