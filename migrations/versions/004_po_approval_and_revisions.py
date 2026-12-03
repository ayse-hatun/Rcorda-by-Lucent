"""add purchase order approval workflow, revisions, and review audit trail

Revision ID: 004_po_approval_and_revisions
Revises: 003_case_workflow
Create Date: 2026-11-23
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "004_po_approval_and_revisions"
down_revision = "003_case_workflow"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. Add approval and revision fields to purchase_orders
    op.add_column(
        "purchase_orders",
        sa.Column("revision_number", sa.Integer(), nullable=False, server_default="1"),
    )
    op.add_column(
        "purchase_orders",
        sa.Column("created_by", sa.String(128), nullable=True),
    )
    op.add_column(
        "purchase_orders",
        sa.Column("case_id", sa.Uuid(as_uuid=True), nullable=True),
    )
    op.add_column(
        "purchase_orders",
        sa.Column("rejection_reason", sa.Text(), nullable=True),
    )
    op.add_column(
        "purchase_orders",
        sa.Column("approved_by", sa.String(128), nullable=True),
    )
    op.add_column(
        "purchase_orders",
        sa.Column("approved_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_foreign_key(
        "fk_purchase_orders_case_id",
        "purchase_orders",
        "cases",
        ["case_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_purchase_orders_case_id", "purchase_orders", ["case_id"]
    )

    # 2. Create purchase_order_reviews audit table
    op.create_table(
        "purchase_order_reviews",
        sa.Column(
            "id",
            sa.Uuid(as_uuid=True),
            primary_key=True,
            server_default=sa.text("gen_random_uuid()"),
        ),
        sa.Column(
            "purchase_order_id",
            sa.Uuid(as_uuid=True),
            sa.ForeignKey("purchase_orders.id", ondelete="CASCADE"),
            nullable=False,
            index=True,
        ),
        sa.Column(
            "revision_number",
            sa.Integer(),
            nullable=False,
            server_default="1",
        ),
        sa.Column(
            "action",
            sa.String(32),
            nullable=False,
        ),
        sa.Column(
            "actor_email",
            sa.String(255),
            nullable=False,
        ),
        sa.Column(
            "actor_name",
            sa.String(255),
            nullable=True,
        ),
        sa.Column(
            "actor_role",
            sa.String(32),
            nullable=False,
        ),
        sa.Column(
            "notes",
            sa.Text(),
            nullable=True,
        ),
        sa.Column(
            "snapshot_data",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )
    op.create_index(
        "ix_purchase_order_reviews_po_rev",
        "purchase_order_reviews",
        ["purchase_order_id", "revision_number"],
    )


def downgrade() -> None:
    op.drop_index("ix_purchase_order_reviews_po_rev", table_name="purchase_order_reviews")
    op.drop_table("purchase_order_reviews")
    op.drop_constraint("fk_purchase_orders_case_id", "purchase_orders", type_="foreignkey")
    op.drop_index("ix_purchase_orders_case_id", table_name="purchase_orders")
    op.drop_column("purchase_orders", "approved_at")
    op.drop_column("purchase_orders", "approved_by")
    op.drop_column("purchase_orders", "rejection_reason")
    op.drop_column("purchase_orders", "case_id")
    op.drop_column("purchase_orders", "created_by")
    op.drop_column("purchase_orders", "revision_number")
