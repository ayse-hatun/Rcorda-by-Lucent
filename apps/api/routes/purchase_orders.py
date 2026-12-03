import hashlib
from datetime import datetime, timezone
from decimal import Decimal
from typing import List, Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from apps.api.auth.deps import get_current_user, get_current_user_optional, require_roles
from apps.api.auth.roles import AuthRole
from apps.api.database import get_db
from apps.api.models import (
    Case,
    CaseAuditEvent,
    Document,
    DocumentExtraction,
    ExtractedDocumentData,
    PurchaseOrder,
    PurchaseOrderItem,
    PurchaseOrderReview,
    Supplier,
    User,
)
from apps.api.schemas import (
    PurchaseOrderCreate,
    PurchaseOrderItemResponse,
    PurchaseOrderRejectRequest,
    PurchaseOrderResponse,
    PurchaseOrderResubmitRequest,
    PurchaseOrderReviewResponse,
    PurchaseOrderUpdate,
)
from apps.api.services.po_generator_service import generate_po_pdf
from apps.api.storage import StorageBackend, get_storage_service

router = APIRouter()


class PurchaseOrderApproveRequest(BaseModel):
    notes: Optional[str] = Field(None, max_length=500, description="Optional approval remarks")


@router.post(
    "",
    response_model=PurchaseOrderResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create and submit a new Purchase Order for Finance approval (Procurement)",
)
def create_purchase_order(
    payload: PurchaseOrderCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Procurement creates a new Purchase Order with multiple line items.
    Initial status is set to SUBMITTED for Finance review.
    Does NOT generate a case until approved by Finance.
    """
    if current_user.role not in (AuthRole.PO.value, AuthRole.ADMIN.value):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Procurement (PO) or ADMIN can create Purchase Orders.",
        )

    # 1. Check duplicate PO number
    existing_po = db.execute(
        select(PurchaseOrder).where(PurchaseOrder.po_number == payload.po_number)
    ).scalar_one_or_none()
    if existing_po:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Purchase order with number '{payload.po_number}' already exists",
        )

    # 2. Check supplier exists if supplier_id is provided
    if payload.supplier_id is not None:
        supplier = db.execute(
            select(Supplier).where(Supplier.id == payload.supplier_id)
        ).scalar_one_or_none()
        if not supplier:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Supplier with ID '{payload.supplier_id}' does not exist",
            )

    # 3. Process line items and calculate Decimal totals
    po_items: List[PurchaseOrderItem] = []
    items_snapshot: List[dict] = []
    calculated_total = Decimal("0.0000")

    for item_in in payload.items:
        line_total = (
            item_in.total_price
            if item_in.total_price is not None
            else (item_in.ordered_quantity * item_in.unit_price)
        )
        calculated_total += line_total
        po_item_id = item_in.po_item_id or f"{payload.po_number}-{item_in.line_item_id}"

        po_item = PurchaseOrderItem(
            po_item_id=po_item_id,
            line_item_id=item_in.line_item_id,
            item_code=item_in.item_code,
            description=item_in.description,
            ordered_quantity=item_in.ordered_quantity,
            unit=item_in.unit,
            unit_price=item_in.unit_price,
            total_price=line_total,
        )
        po_items.append(po_item)
        items_snapshot.append(
            {
                "line_item_id": item_in.line_item_id,
                "item_code": item_in.item_code,
                "description": item_in.description,
                "ordered_quantity": str(item_in.ordered_quantity),
                "unit": item_in.unit,
                "unit_price": str(item_in.unit_price),
                "total_price": str(line_total),
            }
        )

    # 4. Construct Purchase Order in SUBMITTED state
    po = PurchaseOrder(
        po_number=payload.po_number,
        supplier_id=payload.supplier_id,
        order_date=payload.order_date,
        total_amount=calculated_total,
        currency=payload.currency or "PKR",
        status="SUBMITTED",
        revision_number=1,
        created_by=current_user.email,
        items=po_items,
    )

    try:
        db.add(po)
        db.flush()

        # Record audit trail
        review = PurchaseOrderReview(
            purchase_order_id=po.id,
            revision_number=1,
            action="SUBMITTED",
            actor_email=current_user.email,
            actor_name=current_user.full_name or current_user.email,
            actor_role=current_user.role,
            notes="Initial submission for Finance approval",
            snapshot_data={
                "po_number": po.po_number,
                "supplier_id": str(po.supplier_id) if po.supplier_id else None,
                "order_date": po.order_date.isoformat() if po.order_date else None,
                "total_amount": str(po.total_amount),
                "currency": po.currency,
                "items": items_snapshot,
            },
        )
        db.add(review)
        db.commit()

        saved_po = db.execute(
            select(PurchaseOrder)
            .options(
                selectinload(PurchaseOrder.supplier),
                selectinload(PurchaseOrder.items),
                selectinload(PurchaseOrder.reviews),
            )
            .where(PurchaseOrder.id == po.id)
        ).scalar_one()
        return saved_po
    except IntegrityError as e:
        db.rollback()
        if "po_number" in str(e).lower():
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Purchase order with number '{payload.po_number}' already exists",
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Database integrity constraint violation",
        )


@router.post(
    "/{po_id}/approve",
    response_model=PurchaseOrderResponse,
    status_code=status.HTTP_200_OK,
    summary="Finance approves Purchase Order and triggers automatic Case creation",
)
def approve_purchase_order(
    po_id: uuid.UUID,
    payload: Optional[PurchaseOrderApproveRequest] = None,
    db: Session = Depends(get_db),
    storage: StorageBackend = Depends(get_storage_service),
    current_user: User = Depends(get_current_user),
):
    """
    Finance approves a submitted PO.
    Enforces Rule 3: Only Finance-approved POs generate reconciliation cases.
    Upon approval:
    1. Updates PO status to APPROVED.
    2. Auto-creates the reconciliation Case.
    3. Generates the official vector PO PDF.
    4. Saves PDF as a Document linked to the Case.
    5. Seeds verified extraction line items for 100% precision.
    6. Logs audit trail.
    """
    if current_user.role not in (AuthRole.FINANCE.value, AuthRole.ADMIN.value):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Finance or ADMIN can approve Purchase Orders.",
        )

    po = db.execute(
        select(PurchaseOrder)
        .options(
            selectinload(PurchaseOrder.supplier),
            selectinload(PurchaseOrder.items),
            selectinload(PurchaseOrder.reviews),
        )
        .where(PurchaseOrder.id == po_id)
    ).scalar_one_or_none()

    if not po:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Purchase order '{po_id}' not found",
        )

    if po.status != "SUBMITTED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot approve PO in status '{po.status}'. Must be 'SUBMITTED'.",
        )

    now = datetime.now(timezone.utc)
    po.status = "APPROVED"
    po.approved_by = current_user.email
    po.approved_at = now
    po.rejection_reason = None

    supplier_name = po.supplier.name if po.supplier else "Standard Vendor"

    # 1. Create Case
    case_count = db.execute(select(func.count()).select_from(Case)).scalar() or 0
    case_number = f"CASE-{(case_count + 1):04d}"
    case_name = f"{po.po_number} - {supplier_name}"

    case = Case(
        case_number=case_number,
        name=case_name,
        po_number=po.po_number,
        status="OPEN",
        created_by=current_user.email,
    )
    db.add(case)
    db.flush()

    po.case_id = case.id

    # 2. Render vector PDF
    items_list = [
        {
            "line_item_id": item.line_item_id,
            "item_code": item.item_code,
            "description": item.description,
            "ordered_quantity": item.ordered_quantity,
            "unit": item.unit,
            "unit_price": item.unit_price,
            "total_price": item.total_price,
        }
        for item in po.items
    ]

    pdf_bytes = generate_po_pdf(
        po_number=po.po_number,
        supplier_name=supplier_name,
        order_date=po.order_date,
        currency=po.currency,
        total_amount=po.total_amount,
        items=items_list,
        approved_by=current_user.email,
        approved_at=now,
    )

    doc_id = uuid.uuid4()
    storage_key = f"documents/purchase_order/{doc_id}.pdf"
    sha256 = hashlib.sha256(pdf_bytes).hexdigest()

    # Store file
    storage.put_object(storage_key, pdf_bytes, content_type="application/pdf")

    # 3. Create Document linked to Case
    doc = Document(
        id=doc_id,
        document_type="PURCHASE_ORDER",
        document_number=po.po_number,
        po_reference=po.po_number,
        purchase_order_id=po.id,
        supplier_id=po.supplier_id,
        case_id=case.id,
        status="APPROVED",
        file_name=f"{po.po_number}.pdf",
        s3_key=storage_key,
        mime_type="application/pdf",
        file_size=len(pdf_bytes),
        sha256=sha256,
    )
    db.add(doc)
    db.flush()

    # 4. Seed 100% verified structured extraction data
    extraction_fields = {
        "po_number": po.po_number,
        "supplier_name": supplier_name,
        "currency": po.currency,
        "grand_total": str(po.total_amount),
        "order_date": po.order_date.isoformat() if po.order_date else None,
    }
    extraction_lines = [
        {
            "line_item_id": it.line_item_id,
            "item_code": it.item_code,
            "description": it.description,
            "quantity": str(it.ordered_quantity),
            "unit": it.unit,
            "unit_price": str(it.unit_price),
            "total_price": str(it.total_price),
        }
        for it in po.items
    ]

    doc_extraction = DocumentExtraction(
        document_id=doc.id,
        run_number=1,
        document_type="PURCHASE_ORDER",
        extractor_version="recorda-po-generator/1.0",
        status="COMPLETED",
        fields=extraction_fields,
        line_items=extraction_lines,
        needs_human_review=False,
    )
    db.add(doc_extraction)

    extracted_record = ExtractedDocumentData(
        document_id=doc.id,
        fields=extraction_fields,
        line_items=extraction_lines,
        confidence_score=1.0,
        model_version="recorda-po-generator/1.0",
    )
    db.add(extracted_record)

    # 5. Audit Events
    notes = payload.notes if payload and payload.notes else "Approved by Finance"
    review = PurchaseOrderReview(
        purchase_order_id=po.id,
        revision_number=po.revision_number,
        action="APPROVED",
        actor_email=current_user.email,
        actor_name=current_user.full_name or current_user.email,
        actor_role=current_user.role,
        notes=notes,
        snapshot_data={
            "case_id": str(case.id),
            "case_number": case.case_number,
            "document_id": str(doc.id),
            "total_amount": str(po.total_amount),
        },
    )
    db.add(review)

    db.add(
        CaseAuditEvent(
            case_id=case.id,
            document_id=doc.id,
            action="PO_APPROVED_AND_LINKED",
            actor_email=current_user.email,
            actor_name=current_user.full_name or current_user.email,
            actor_role=current_user.role,
            details={
                "po_number": po.po_number,
                "document_id": str(doc.id),
                "supplier_name": supplier_name,
                "total_amount": str(po.total_amount),
            },
        )
    )

    db.commit()

    # Re-fetch with all relationships to avoid lazy-load errors in response serialisation
    refreshed_po = db.execute(
        select(PurchaseOrder)
        .options(
            selectinload(PurchaseOrder.supplier),
            selectinload(PurchaseOrder.items),
            selectinload(PurchaseOrder.reviews),
        )
        .where(PurchaseOrder.id == po.id)
    ).scalar_one()
    return refreshed_po


@router.post(
    "/{po_id}/reject",
    response_model=PurchaseOrderResponse,
    status_code=status.HTTP_200_OK,
    summary="Finance rejects Purchase Order with mandatory reason",
)
def reject_purchase_order(
    po_id: uuid.UUID,
    payload: PurchaseOrderRejectRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Finance rejects a submitted PO with feedback.
    PO transitions to REJECTED, enabling Procurement to correct and resubmit.
    """
    if current_user.role not in (AuthRole.FINANCE.value, AuthRole.ADMIN.value):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Finance or ADMIN can reject Purchase Orders.",
        )

    po = db.execute(
        select(PurchaseOrder)
        .options(
            selectinload(PurchaseOrder.supplier),
            selectinload(PurchaseOrder.items),
            selectinload(PurchaseOrder.reviews),
        )
        .where(PurchaseOrder.id == po_id)
    ).scalar_one_or_none()

    if not po:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Purchase order '{po_id}' not found",
        )

    if po.status != "SUBMITTED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot reject PO in status '{po.status}'. Must be 'SUBMITTED'.",
        )

    po.status = "REJECTED"
    po.rejection_reason = payload.reason

    review = PurchaseOrderReview(
        purchase_order_id=po.id,
        revision_number=po.revision_number,
        action="REJECTED",
        actor_email=current_user.email,
        actor_name=current_user.full_name or current_user.email,
        actor_role=current_user.role,
        notes=payload.reason,
    )
    db.add(review)

    db.commit()

    # Re-fetch with all relationships to avoid lazy-load errors in response serialisation
    refreshed_po = db.execute(
        select(PurchaseOrder)
        .options(
            selectinload(PurchaseOrder.supplier),
            selectinload(PurchaseOrder.items),
            selectinload(PurchaseOrder.reviews),
        )
        .where(PurchaseOrder.id == po.id)
    ).scalar_one()
    return refreshed_po


@router.put(
    "/{po_id}/resubmit",
    response_model=PurchaseOrderResponse,
    status_code=status.HTTP_200_OK,
    summary="Procurement corrects a rejected PO and resubmits (Rule 4 & 5)",
)
def resubmit_purchase_order(
    po_id: uuid.UUID,
    payload: PurchaseOrderResubmitRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Procurement corrects a rejected PO and resubmits it for Finance approval.
    Increments revision_number, updates line items, and clears rejection reason.
    Records an immutable audit snapshot in purchase_order_reviews.
    """
    if current_user.role not in (AuthRole.PO.value, AuthRole.ADMIN.value):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Procurement (PO) or ADMIN can resubmit Purchase Orders.",
        )

    po = db.execute(
        select(PurchaseOrder)
        .options(
            selectinload(PurchaseOrder.supplier),
            selectinload(PurchaseOrder.items),
            selectinload(PurchaseOrder.reviews),
        )
        .where(PurchaseOrder.id == po_id)
    ).scalar_one_or_none()

    if not po:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Purchase order '{po_id}' not found",
        )

    if po.status != "REJECTED":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Only REJECTED purchase orders can be resubmitted. Current status: '{po.status}'.",
        )

    # 1. Update supplier and dates if provided
    if payload.supplier_id is not None:
        supplier = db.execute(
            select(Supplier).where(Supplier.id == payload.supplier_id)
        ).scalar_one_or_none()
        if not supplier:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Supplier with ID '{payload.supplier_id}' does not exist",
            )
        po.supplier_id = payload.supplier_id

    if payload.order_date is not None:
        po.order_date = payload.order_date
    if payload.currency is not None:
        po.currency = payload.currency

    # 2. Replace line items and calculate new total
    po.items.clear()
    calculated_total = Decimal("0.0000")
    items_snapshot: List[dict] = []

    for item_in in payload.items:
        line_total = (
            item_in.total_price
            if item_in.total_price is not None
            else (item_in.ordered_quantity * item_in.unit_price)
        )
        calculated_total += line_total
        po_item_id = item_in.po_item_id or f"{po.po_number}-{item_in.line_item_id}"

        new_item = PurchaseOrderItem(
            po_item_id=po_item_id,
            line_item_id=item_in.line_item_id,
            item_code=item_in.item_code,
            description=item_in.description,
            ordered_quantity=item_in.ordered_quantity,
            unit=item_in.unit,
            unit_price=item_in.unit_price,
            total_price=line_total,
        )
        po.items.append(new_item)
        items_snapshot.append(
            {
                "line_item_id": item_in.line_item_id,
                "item_code": item_in.item_code,
                "description": item_in.description,
                "ordered_quantity": str(item_in.ordered_quantity),
                "unit": item_in.unit,
                "unit_price": str(item_in.unit_price),
                "total_price": str(line_total),
            }
        )

    po.total_amount = calculated_total
    po.revision_number += 1
    po.status = "SUBMITTED"
    po.rejection_reason = None

    # 3. Record revision audit trail
    notes = payload.notes or f"Resubmitted revision #{po.revision_number} following corrections"
    review = PurchaseOrderReview(
        purchase_order_id=po.id,
        revision_number=po.revision_number,
        action="RESUBMITTED",
        actor_email=current_user.email,
        actor_name=current_user.full_name or current_user.email,
        actor_role=current_user.role,
        notes=notes,
        snapshot_data={
            "po_number": po.po_number,
            "revision_number": po.revision_number,
            "supplier_id": str(po.supplier_id) if po.supplier_id else None,
            "order_date": po.order_date.isoformat() if po.order_date else None,
            "total_amount": str(po.total_amount),
            "currency": po.currency,
            "items": items_snapshot,
        },
    )
    db.add(review)

    db.commit()

    # Re-fetch with all relationships to avoid lazy-load errors in response serialisation
    refreshed_po = db.execute(
        select(PurchaseOrder)
        .options(
            selectinload(PurchaseOrder.supplier),
            selectinload(PurchaseOrder.items),
            selectinload(PurchaseOrder.reviews),
        )
        .where(PurchaseOrder.id == po.id)
    ).scalar_one()
    return refreshed_po


@router.get(
    "/{po_id}/audit-trail",
    response_model=List[PurchaseOrderReviewResponse],
    status_code=status.HTTP_200_OK,
    summary="Get full revision history and Finance decision audit trail for a PO",
)
def get_purchase_order_audit_trail(
    po_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    """Retrieve all historical revisions, decisions, reviewer notes, and timestamps."""
    if current_user is not None and current_user.role == AuthRole.STORES.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Stores role cannot access Purchase Order audit trails.",
        )
    reviews = db.execute(
        select(PurchaseOrderReview)
        .where(PurchaseOrderReview.purchase_order_id == po_id)
        .order_by(PurchaseOrderReview.created_at.asc())
    ).scalars().all()

    return reviews


@router.get(
    "",
    response_model=List[PurchaseOrderResponse],
    status_code=status.HTTP_200_OK,
    summary="List Purchase Orders with pagination and filters",
)
def list_purchase_orders(
    limit: int = Query(50, ge=1, le=100, description="Page limit"),
    offset: int = Query(0, ge=0, description="Page offset"),
    status: Optional[str] = Query(None, description="Filter by status (SUBMITTED, APPROVED, REJECTED)"),
    supplier_id: Optional[uuid.UUID] = Query(None, description="Filter by supplier ID"),
    search: Optional[str] = Query(None, description="Search by PO number"),
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    """List purchase orders with pagination, status/supplier filtering, and PO number search."""
    if current_user is not None and current_user.role == AuthRole.STORES.value:
        return []

    stmt = (
        select(PurchaseOrder)
        .options(
            selectinload(PurchaseOrder.supplier),
            selectinload(PurchaseOrder.items),
            selectinload(PurchaseOrder.reviews),
        )
        .order_by(PurchaseOrder.created_at.desc())
    )

    if status:
        stmt = stmt.where(PurchaseOrder.status == status.strip().upper())
    if supplier_id:
        stmt = stmt.where(PurchaseOrder.supplier_id == supplier_id)
    if search:
        search_term = f"%{search.strip()}%"
        stmt = stmt.where(PurchaseOrder.po_number.ilike(search_term))

    stmt = stmt.offset(offset).limit(limit)
    results = db.execute(stmt).scalars().all()
    return results


@router.get(
    "/{po_id}",
    response_model=PurchaseOrderResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Purchase Order by ID with items and supplier",
)
def get_purchase_order(
    po_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: Optional[User] = Depends(get_current_user_optional),
):
    """Retrieve a single Purchase Order with its line items and supplier details."""
    if current_user is not None and current_user.role == AuthRole.STORES.value:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Stores role cannot access Purchase Orders.",
        )
    po = db.execute(
        select(PurchaseOrder)
        .options(
            selectinload(PurchaseOrder.supplier),
            selectinload(PurchaseOrder.items),
            selectinload(PurchaseOrder.reviews),
        )
        .where(PurchaseOrder.id == po_id)
    ).scalar_one_or_none()

    if not po:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Purchase order with ID '{po_id}' not found",
        )

    return po


@router.get(
    "/{po_id}/items",
    response_model=List[PurchaseOrderItemResponse],
    status_code=status.HTTP_200_OK,
    summary="Get line items for a Purchase Order",
)
def get_purchase_order_items(po_id: uuid.UUID, db: Session = Depends(get_db)):
    """Retrieve all line items for a specific Purchase Order."""
    po_exists = db.execute(
        select(PurchaseOrder.id).where(PurchaseOrder.id == po_id)
    ).scalar_one_or_none()

    if not po_exists:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Purchase order with ID '{po_id}' not found",
        )

    items = db.execute(
        select(PurchaseOrderItem)
        .where(PurchaseOrderItem.purchase_order_id == po_id)
        .order_by(PurchaseOrderItem.line_item_id.asc())
    ).scalars().all()

    return items
