"""add case workflow state, review claims, and audit events

Revision ID: 003_case_workflow
Revises: 002_add_cases
Create Date: 2026-11-18
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "003_case_workflow"
down_revision = "002_add_cases"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "cases",
        sa.Column("reconciliation_run_id", sa.Uuid(as_uuid=True), nullable=True),
    )
    op.add_column(
        "cases", sa.Column("closed_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.add_column("cases", sa.Column("closed_by", sa.String(255), nullable=True))
    op.add_column("cases", sa.Column("close_reason", sa.Text(), nullable=True))
    op.add_column("cases", sa.Column("close_mode", sa.String(32), nullable=True))
    op.create_foreign_key(
        "fk_cases_reconciliation_run_id",
        "cases",
        "reconciliation_runs",
        ["reconciliation_run_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_cases_reconciliation_run_id", "cases", ["reconciliation_run_id"]
    )

    op.execute("UPDATE cases SET status = 'MATCHED' WHERE status = 'RECONCILED'")

    op.create_table(
        "case_review_claims",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("case_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("document_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column(
            "status", sa.String(32), nullable=False, server_default="PENDING"
        ),
        sa.Column("requested_by_email", sa.String(255), nullable=False),
        sa.Column("requested_by_name", sa.String(255), nullable=False),
        sa.Column("requested_by_role", sa.String(16), nullable=False),
        sa.Column("reviewed_by_email", sa.String(255), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("review_note", sa.Text(), nullable=True),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["case_id"], ["cases.id"], name="fk_case_review_claims_case_id", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["document_id"],
            ["documents.id"],
            name="fk_case_review_claims_document_id",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_case_review_claims_case_id", "case_review_claims", ["case_id"]
    )
    op.create_index(
        "ix_case_review_claims_document_id", "case_review_claims", ["document_id"]
    )
    op.create_index(
        "ix_case_review_claims_status", "case_review_claims", ["status"]
    )
    op.create_index(
        "ix_case_review_claims_created_at", "case_review_claims", ["created_at"]
    )

    op.create_table(
        "case_audit_events",
        sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("case_id", sa.Uuid(as_uuid=True), nullable=False),
        sa.Column("document_id", sa.Uuid(as_uuid=True), nullable=True),
        sa.Column("action", sa.String(64), nullable=False),
        sa.Column("actor_email", sa.String(255), nullable=False),
        sa.Column("actor_name", sa.String(255), nullable=False),
        sa.Column("actor_role", sa.String(16), nullable=False),
        sa.Column("details", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["case_id"], ["cases.id"], name="fk_case_audit_events_case_id", ondelete="CASCADE"
        ),
        sa.ForeignKeyConstraint(
            ["document_id"],
            ["documents.id"],
            name="fk_case_audit_events_document_id",
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_case_audit_events_case_id", "case_audit_events", ["case_id"])
    op.create_index(
        "ix_case_audit_events_document_id", "case_audit_events", ["document_id"]
    )
    op.create_index("ix_case_audit_events_action", "case_audit_events", ["action"])
    op.create_index(
        "ix_case_audit_events_created_at", "case_audit_events", ["created_at"]
    )


def downgrade() -> None:
    op.drop_table("case_audit_events")
    op.drop_table("case_review_claims")
    op.drop_index("ix_cases_reconciliation_run_id", table_name="cases")
    op.drop_constraint("fk_cases_reconciliation_run_id", "cases", type_="foreignkey")
    op.drop_column("cases", "close_mode")
    op.drop_column("cases", "close_reason")
    op.drop_column("cases", "closed_by")
    op.drop_column("cases", "closed_at")
    op.drop_column("cases", "reconciliation_run_id")
