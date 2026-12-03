"""Case-level review, reconciliation, closing, and audit workflow."""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal
from typing import Dict, List, Optional, Sequence

from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session, selectinload

from apps.api.models import (
    Case,
    CaseAuditEvent,
    CaseReviewClaim,
    Document,
    DocumentExtraction,
    DocumentVerification,
    OcrRun,
    ReconciliationDiscrepancy,
    ReconciliationRun,
    User,
)
from apps.api.schemas import (
    CaseAuditEventResponse,
    CaseDocumentDeleteResponse,
    CaseDocumentResponse,
    CasePermissionsResponse,
    CaseResponse,
    CaseReviewClaimResponse,
    DocumentResponse,
    ReconciliationRunResponse,
)
from apps.api.services.extraction_service import DocumentExtractionService
from apps.api.services.matching_service import (
    DocumentMatchingService,
    MatchingServiceError,
)
from apps.api.services.ocr_service import DocumentOcrService
from apps.api.services.reconciliation_exception_service import (
    ReconciliationExceptionService,
)
from apps.api.services.reconciliation_service import ReconciliationService
from apps.api.services.verification_service import DocumentVerificationService
from apps.api.storage import get_storage_service

DOCUMENT_TYPE_LABELS = {
    "PURCHASE_ORDER": "Purchase Order",
    "DELIVERY_CHALLAN": "Delivery Challan",
    "GOODS_RECEIPT_NOTE": "Goods Receipt Note",
    "SUPPLIER_INVOICE": "Supplier Invoice",
}
DOCUMENT_TYPE_ORDER = {
    "PURCHASE_ORDER": 0,
    "DELIVERY_CHALLAN": 1,
    "GOODS_RECEIPT_NOTE": 2,
    "SUPPLIER_INVOICE": 3,
}
MISSING_DOCUMENTS = {
    "PURCHASE_ORDER": ("MISSING_PO", "CRITICAL"),
    "DELIVERY_CHALLAN": ("MISSING_DC", "WARNING"),
    "GOODS_RECEIPT_NOTE": ("MISSING_GRN", "CRITICAL"),
    "SUPPLIER_INVOICE": ("MISSING_INVOICE", "CRITICAL"),
}
CLOSING_ROLES = {"ADMIN", "FINANCE"}
RECONCILIATION_ROLES = {"ADMIN", "FINANCE", "PO", "STORES"}
ACTIVE_CLAIM_STATUSES = ("PENDING", "APPROVED")


class CaseWorkflowError(Exception):
    """Base error for case workflow actions."""


class CaseNotFoundError(CaseWorkflowError):
    pass


class CaseDocumentNotFoundError(CaseWorkflowError):
    pass


class CasePermissionError(CaseWorkflowError):
    pass


class CaseStateError(CaseWorkflowError):
    pass


class ReviewClaimNotFoundError(CaseWorkflowError):
    pass


class ReviewClaimStateError(CaseWorkflowError):
    pass


@dataclass
class CaseActionOutcome:
    outcome: str
    message: str
    run: Optional[ReconciliationRun] = None
    review_documents: List[CaseDocumentResponse] = field(default_factory=list)


class CaseWorkflowService:
    def __init__(self, db: Session):
        self.db = db

    # ------------------------------------------------------------------
    # Reads
    # ------------------------------------------------------------------
    def get_case(self, case_id, user: User) -> CaseResponse:
        case = self._get_case(case_id)
        return self._build_case_response(case, user, include_history=True)

    def list_cases(self, user: User, status_filter: Optional[str] = None) -> List[CaseResponse]:
        query = select(Case).order_by(desc(Case.created_at))
        if status_filter:
            query = query.where(Case.status == status_filter.upper())
        cases = list(self.db.execute(query).scalars().all())
        if not cases:
            return []

        case_ids = [case.id for case in cases]
        docs = list(
            self.db.execute(
                select(Document).where(Document.case_id.in_(case_ids))
            ).scalars().all()
        )
        docs_by_case: Dict = {}
        for doc in docs:
            docs_by_case.setdefault(doc.case_id, []).append(doc)

        doc_ids = [doc.id for doc in docs]
        verification_map = self._verification_map(doc_ids)
        extraction_map = self._extraction_map(doc_ids)
        claims_by_case = self._claims_by_case(case_ids)

        run_ids = [
            case.reconciliation_run_id
            for case in cases
            if case.reconciliation_run_id is not None
        ]
        runs_by_id: Dict = {}
        if run_ids:
            runs = self.db.execute(
                select(ReconciliationRun)
                .options(selectinload(ReconciliationRun.discrepancies))
                .where(ReconciliationRun.id.in_(run_ids))
            ).scalars().all()
            runs_by_id = {run.id: run for run in runs}

        return [
            self._build_case_response(
                case,
                user,
                docs=docs_by_case.get(case.id, []),
                verification_map=verification_map,
                extraction_map=extraction_map,
                claims=claims_by_case.get(case.id, []),
                latest_run=runs_by_id.get(case.reconciliation_run_id),
                include_history=False,
            )
            for case in cases
        ]

    def create_case(self, name: str, user: User) -> CaseResponse:
        case = Case(
            case_number=self._next_case_number(),
            name=name.strip(),
            status="OPEN",
            created_by=user.email,
        )
        self.db.add(case)
        self.db.flush()
        self._audit(case, user, "CASE_OPENED")
        self.db.commit()
        self.db.refresh(case)
        return self._build_case_response(case, user, include_history=True)

    def set_po_number(self, case_id, po_number: str, user: User) -> CaseResponse:
        case = self._get_case(case_id)
        if case.status == "CLOSED":
            raise CaseStateError("Closed cases cannot be modified.")
        case.po_number = po_number.strip()
        self.db.commit()
        self.db.refresh(case)
        return self._build_case_response(case, user, include_history=True)

    def list_pending_claims(self, user: User) -> List[CaseReviewClaimResponse]:
        if user.role != "ADMIN":
            raise CasePermissionError("Only administrators can view the review queue.")
        claims = list(
            self.db.execute(
                select(CaseReviewClaim)
                .options(
                    selectinload(CaseReviewClaim.case),
                    selectinload(CaseReviewClaim.document),
                )
                .where(CaseReviewClaim.status == "PENDING")
                .order_by(CaseReviewClaim.created_at.asc())
            ).scalars().all()
        )
        return [self._serialize_claim(claim, user) for claim in claims]

    # ------------------------------------------------------------------
    # Reconciliation and reprocessing
    # ------------------------------------------------------------------
    def reconcile_case(self, case_id, user: User) -> CaseActionOutcome:
        self._require_reconciliation_role(user)
        case = self._get_case(case_id, lock=True)
        self._validate_case_action(case)
        docs = self._case_documents(case.id)
        if not docs:
            raise CaseStateError("Upload at least one document before reconciling.")

        verification_map = self._verification_map([doc.id for doc in docs])
        unapproved = [
            doc
            for doc in docs
            if not self._is_approved(verification_map.get(doc.id))
        ]
        if unapproved:
            return CaseActionOutcome(
                outcome="NEEDS_REVIEW",
                message=(
                    "Every uploaded document must be reviewed and approved before "
                    "reconciliation can run."
                ),
                review_documents=self._serialize_documents(unapproved),
            )

        return self._execute_reconciliation(case, docs, user, verification_map)

    def review_again(self, case_id, user: User) -> CaseActionOutcome:
        self._require_reconciliation_role(user)
        case = self._get_case(case_id, lock=True)
        self._validate_case_action(case)
        docs = self._case_documents(case.id)
        if not docs:
            raise CaseStateError("Upload at least one document before reprocessing.")

        verification_map = self._verification_map([doc.id for doc in docs])
        unapproved = [
            doc
            for doc in docs
            if not self._is_approved(verification_map.get(doc.id))
        ]
        if not unapproved:
            return self._execute_reconciliation(case, docs, user, verification_map)

        for doc in unapproved:
            self._reprocess_document(doc, user)

        self._audit(
            case,
            user,
            "REVIEW_AGAIN",
            details={
                "document_ids": [str(doc.id) for doc in unapproved],
                "document_count": len(unapproved),
            },
        )
        self.db.commit()

        return CaseActionOutcome(
            outcome="NEEDS_REVIEW",
            message=(
                "Documents were reprocessed. Review and approve the new extraction "
                "results, then run Reconcile."
            ),
            review_documents=self._serialize_documents(unapproved),
        )

    def _execute_reconciliation(
        self,
        case: Case,
        docs: Sequence[Document],
        user: User,
        verification_map: Optional[Dict] = None,
    ) -> CaseActionOutcome:
        verification_map = verification_map or self._verification_map(
            [doc.id for doc in docs]
        )
        approved = [
            doc for doc in docs if self._is_approved(verification_map.get(doc.id))
        ]
        matching = DocumentMatchingService(self.db)
        matching_errors: Dict = {}
        for doc in sorted(
            approved,
            key=lambda item: (
                DOCUMENT_TYPE_ORDER.get(item.document_type.upper(), 99),
                item.created_at,
            ),
        ):
            try:
                matching.match_document(doc.id, actor=user.email)
            except MatchingServiceError as exc:
                matching_errors[doc.id] = str(exc)

        primary_po = next(
            (doc for doc in approved if doc.document_type.upper() == "PURCHASE_ORDER"),
            None,
        )
        root = primary_po or approved[0]
        run = ReconciliationService(self.db).reconcile_transaction(
            root.id, actor=user.email
        )

        present_types = {doc.document_type.upper() for doc in approved}
        existing_types = {item.discrepancy_type for item in run.discrepancies}
        new_findings: List[ReconciliationDiscrepancy] = []

        for doc_type, (code, severity) in MISSING_DOCUMENTS.items():
            if doc_type in present_types or code in existing_types:
                continue
            label = DOCUMENT_TYPE_LABELS[doc_type]
            new_findings.append(
                ReconciliationDiscrepancy(
                    discrepancy_type=code,
                    severity=severity,
                    currency="PKR",
                    amount_at_risk=Decimal("0.0000"),
                    explanation=f"{label} is missing from this case.",
                    source_evidence={
                        "case_id": str(case.id),
                        "missing_document_type": doc_type,
                        "document_type_label": label,
                    },
                )
            )

        reconciled_ids = set(run.reconciled_document_ids or [])
        for doc in approved:
            if str(doc.id) in reconciled_ids or doc.id in matching_errors:
                continue
            new_findings.append(
                ReconciliationDiscrepancy(
                    discrepancy_type="DOCUMENT_NOT_LINKED",
                    severity="CRITICAL",
                    currency="PKR",
                    amount_at_risk=Decimal("0.0000"),
                    explanation=(
                        f"{DOCUMENT_TYPE_LABELS.get(doc.document_type.upper(), doc.document_type)} "
                        "could not be linked to the transaction chain."
                    ),
                    source_evidence={
                        "case_id": str(case.id),
                        "document_id": str(doc.id),
                        "document_type": doc.document_type,
                    },
                )
            )

        for doc_id, error in matching_errors.items():
            doc = next((item for item in approved if item.id == doc_id), None)
            new_findings.append(
                ReconciliationDiscrepancy(
                    discrepancy_type="MATCHING_ERROR",
                    severity="CRITICAL",
                    currency="PKR",
                    amount_at_risk=Decimal("0.0000"),
                    explanation=f"Automatic matching failed: {error}",
                    source_evidence={
                        "case_id": str(case.id),
                        "document_id": str(doc_id),
                        "document_type": doc.document_type if doc else None,
                    },
                )
            )

        if new_findings:
            run.discrepancies.extend(new_findings)
        self._refresh_run_status(run, present_types)
        run.updated_at = datetime.now(timezone.utc)

        case.status = "MATCHED" if run.status == "PASS" else "EXCEPTION"
        case.reconciliation_run_id = run.id
        self._audit(
            case,
            user,
            "RECONCILIATION_RUN",
            details={
                "run_id": str(run.id),
                "run_status": run.status,
                "discrepancy_count": len(run.discrepancies),
                "missing_document_types": [
                    doc_type
                    for doc_type in MISSING_DOCUMENTS
                    if doc_type not in present_types
                ],
            },
        )
        self.db.commit()
        self.db.refresh(run)

        try:
            ReconciliationExceptionService(self.db).create_from_reconciliation_run(
                run.id, actor=user.email
            )
        except Exception:
            self.db.rollback()

        if run.status == "PASS":
            message = "Reconciliation passed. This case is ready to close."
        else:
            message = (
                f"Reconciliation completed with {len(run.discrepancies)} finding(s). "
                "Review the discrepancies or close the case as-is."
            )
        return CaseActionOutcome(outcome="RECONCILED", message=message, run=run)

    def _reprocess_document(self, doc: Document, user: User) -> None:
        try:
            completed_ocr = self.db.execute(
                select(OcrRun)
                .where(
                    OcrRun.document_id == doc.id,
                    OcrRun.status == "COMPLETED",
                )
                .order_by(desc(OcrRun.run_number))
            ).scalars().first()
            if completed_ocr is None:
                DocumentOcrService(self.db, get_storage_service()).run_ocr(doc.id)

            extraction = DocumentExtractionService(self.db).extract_document(
                document_id=doc.id
            )

            verification_service = DocumentVerificationService(self.db)
            verification = verification_service.get_or_create_verification(doc.id)
            verification.extraction_id = extraction.id
            verification.verified_fields = deepcopy(extraction.fields or {})
            verification.verified_line_items = deepcopy(extraction.line_items or [])
            verification.status = "PENDING_REVIEW"
            verification.assigned_reviewer_id = None
            verification.rejection_reason = None
            verification.notes = f"Reprocessed by {user.email}"
            verification.version += 1
            doc.status = "INGESTED"
            self.db.commit()
        except Exception as exc:
            self.db.rollback()
            label = DOCUMENT_TYPE_LABELS.get(
                doc.document_type.upper(), doc.document_type
            )
            raise CaseStateError(f"Could not reprocess {label}: {exc}") from exc

    def _refresh_run_status(
        self, run: ReconciliationRun, present_types: set
    ) -> None:
        discrepancies = list(run.discrepancies)
        critical = sum(1 for item in discrepancies if item.severity == "CRITICAL")
        warning = sum(1 for item in discrepancies if item.severity == "WARNING")
        info = sum(1 for item in discrepancies if item.severity == "INFO")

        if critical:
            run.status = "FAIL"
        elif warning:
            run.status = "WARNING"
        elif "PURCHASE_ORDER" not in present_types:
            run.status = "INCOMPLETE"
        else:
            run.status = "PASS"

        breakdown: Dict[str, int] = {}
        for item in discrepancies:
            breakdown[item.discrepancy_type] = (
                breakdown.get(item.discrepancy_type, 0) + 1
            )
        summary = dict(run.summary or {})
        summary.update(
            {
                "discrepancy_count": len(discrepancies),
                "critical_count": critical,
                "warning_count": warning,
                "info_count": info,
                "status_breakdown": breakdown,
                "total_amount_at_risk": str(
                    sum(
                        (item.amount_at_risk or Decimal("0.0000"))
                        for item in discrepancies
                    )
                ),
            }
        )
        run.summary = summary

    # ------------------------------------------------------------------
    # Closing
    # ------------------------------------------------------------------
    def close_case(self, case_id, user: User, reason: Optional[str]) -> Case:
        case = self._get_case(case_id, lock=True)
        self._require_closing_role(user)
        if case.status == "CLOSED":
            raise CaseStateError("This case is already closed.")
        if case.status != "MATCHED":
            raise CaseStateError(
                "Only matched cases can be closed normally. Use Close As It Is "
                "to accept outstanding exceptions."
            )
        case.status = "CLOSED"
        case.closed_at = datetime.now(timezone.utc)
        case.closed_by = user.email
        case.close_reason = (reason or "").strip() or None
        case.close_mode = "MATCHED"
        self._audit(
            case,
            user,
            "CASE_CLOSED",
            details={"close_mode": "MATCHED", "reason": case.close_reason},
        )
        self.db.commit()
        self.db.refresh(case)
        return case

    def close_case_as_is(self, case_id, user: User, reason: Optional[str]) -> Case:
        case = self._get_case(case_id, lock=True)
        self._require_closing_role(user)
        if case.status == "CLOSED":
            raise CaseStateError("This case is already closed.")
        if case.status != "EXCEPTION":
            raise CaseStateError(
                "Close As It Is is only available for cases with reconciliation exceptions."
            )
        cleaned_reason = (reason or "").strip()
        if not cleaned_reason:
            raise CaseStateError("A reason is required to close a case with exceptions.")

        case.status = "CLOSED"
        case.closed_at = datetime.now(timezone.utc)
        case.closed_by = user.email
        case.close_reason = cleaned_reason
        case.close_mode = "EXCEPTIONS_ACCEPTED"
        self._audit(
            case,
            user,
            "CASE_CLOSED_AS_IS",
            details={
                "close_mode": "EXCEPTIONS_ACCEPTED",
                "reason": cleaned_reason,
                "run_id": str(case.reconciliation_run_id)
                if case.reconciliation_run_id
                else None,
            },
        )
        self.db.commit()
        self.db.refresh(case)
        return case

    # ------------------------------------------------------------------
    # Review claims and document deletion
    # ------------------------------------------------------------------
    def request_review_claim(self, case_id, document_id, reason: str, user: User) -> CaseReviewClaimResponse:
        case = self._get_case(case_id, lock=True)
        self._validate_case_action(case)
        if user.role == "ADMIN":
            raise CaseStateError(
                "Administrators can delete a document directly without a review claim."
            )
        doc = self._get_case_document(case_id, document_id)
        cleaned_reason = reason.strip()
        if len(cleaned_reason) < 5:
            raise CaseStateError("Explain why this document must be replaced.")

        active = self._active_claim(case_id)
        if active is not None:
            raise CaseStateError("This case already has an active review claim.")

        claim = CaseReviewClaim(
            case_id=case.id,
            document_id=doc.id,
            reason=cleaned_reason,
            status="PENDING",
            requested_by_email=user.email,
            requested_by_name=user.full_name or user.email,
            requested_by_role=user.role,
        )
        self.db.add(claim)
        self.db.flush()
        self._audit(
            case,
            user,
            "REVIEW_CLAIM_REQUESTED",
            document_id=doc.id,
            details={
                "claim_id": str(claim.id),
                "document_id": str(doc.id),
                "document_type": doc.document_type,
                "reason": cleaned_reason,
            },
        )
        self.db.commit()
        self.db.refresh(claim)
        return self._serialize_claim(claim, user)

    def decide_review_claim(self, claim_id, decision: str, note: Optional[str], user: User) -> CaseReviewClaimResponse:
        if user.role != "ADMIN":
            raise CasePermissionError("Only administrators can decide review claims.")
        claim = self.db.get(CaseReviewClaim, claim_id)
        if claim is None:
            raise ReviewClaimNotFoundError("Review claim not found.")
        if claim.status != "PENDING":
            raise ReviewClaimStateError(
                f"This review claim is already {claim.status.lower()}."
            )
        if decision not in ("APPROVED", "REJECTED"):
            raise ReviewClaimStateError("Invalid review claim decision.")

        claim.status = decision
        claim.reviewed_by_email = user.email
        claim.reviewed_at = datetime.now(timezone.utc)
        claim.review_note = (note or "").strip() or None
        self._audit(
            claim.case,
            user,
            f"REVIEW_CLAIM_{decision}",
            document_id=claim.document_id,
            details={
                "claim_id": str(claim.id),
                "decision": decision,
                "review_note": claim.review_note,
            },
        )
        self.db.commit()
        self.db.refresh(claim)
        return self._serialize_claim(claim, user)

    def delete_case_document(self, case_id, document_id, user: User) -> CaseDocumentDeleteResponse:
        existing = self._get_case(case_id)
        if existing.status == "CLOSED":
            raise CaseStateError("Closed cases cannot be modified.")
        case = self._get_case(case_id, lock=True)
        doc = self._get_case_document(case_id, document_id)

        claim: Optional[CaseReviewClaim] = None
        superseded_claims: List[CaseReviewClaim] = []
        if user.role == "ADMIN":
            superseded_claims = list(
                self.db.execute(
                    select(CaseReviewClaim).where(
                        CaseReviewClaim.document_id == doc.id,
                        CaseReviewClaim.status.in_(ACTIVE_CLAIM_STATUSES),
                    )
                ).scalars().all()
            )
        else:
            claim = self.db.execute(
                select(CaseReviewClaim)
                .where(
                    CaseReviewClaim.case_id == case.id,
                    CaseReviewClaim.document_id == doc.id,
                    CaseReviewClaim.status == "APPROVED",
                    CaseReviewClaim.requested_by_email == user.email,
                )
                .order_by(desc(CaseReviewClaim.created_at))
            ).scalars().first()
            if claim is None:
                raise CasePermissionError(
                    "An administrator must approve a review claim before you can "
                    "delete this document."
                )

        now = datetime.now(timezone.utc)
        consumed_claim_id = None
        if claim is not None:
            claim.status = "USED"
            claim.consumed_at = now
            consumed_claim_id = claim.id
        for superseded in superseded_claims:
            if superseded.status == "PENDING":
                superseded.status = "REJECTED"
                superseded.reviewed_by_email = user.email
                superseded.reviewed_at = now
                superseded.review_note = "Document removed by an administrator."
            elif superseded.status == "APPROVED":
                superseded.status = "USED"
                superseded.consumed_at = now

        doc_details = {
            "document_id": str(doc.id),
            "document_type": doc.document_type,
            "document_number": doc.document_number,
            "file_name": doc.file_name,
            "claim_id": str(claim.id) if claim is not None else None,
        }
        self._audit(
            case,
            user,
            "DOCUMENT_DELETED",
            document_id=doc.id,
            details=doc_details,
        )
        case.status = "OPEN"
        case.reconciliation_run_id = None
        case.closed_at = None
        case.closed_by = None
        case.close_reason = None
        case.close_mode = None

        self.db.delete(doc)
        self.db.commit()

        return CaseDocumentDeleteResponse(
            document_id=document_id,
            case_id=case_id,
            case_status=case.status,
            consumed_claim_id=consumed_claim_id,
        )

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------
    def _get_case(self, case_id, lock: bool = False) -> Case:
        query = select(Case).where(Case.id == case_id)
        if lock:
            query = query.with_for_update()
        case = self.db.execute(query).scalar_one_or_none()
        if case is None:
            raise CaseNotFoundError(f"Case '{case_id}' not found.")
        return case

    def _get_case_document(self, case_id, document_id) -> Document:
        doc = self.db.execute(
            select(Document).where(
                Document.id == document_id, Document.case_id == case_id
            )
        ).scalar_one_or_none()
        if doc is None:
            raise CaseDocumentNotFoundError("Document not found in this case.")
        return doc

    def _case_documents(self, case_id) -> List[Document]:
        return list(
            self.db.execute(
                select(Document)
                .where(Document.case_id == case_id)
                .order_by(Document.created_at.asc())
            ).scalars().all()
        )

    def _validate_case_action(self, case: Case) -> None:
        if case.status == "CLOSED":
            raise CaseStateError("Closed cases cannot be modified or reconciled.")

    def _require_closing_role(self, user: User) -> None:
        if user.role not in CLOSING_ROLES:
            raise CasePermissionError(
                "Only ADMIN or FINANCE users can close a case."
            )

    def _require_reconciliation_role(self, user: User) -> None:
        if user.role not in RECONCILIATION_ROLES:
            raise CasePermissionError(
                "Only active procurement users can run matching or reconciliation."
            )

    def _active_claim(self, case_id) -> Optional[CaseReviewClaim]:
        return self.db.execute(
            select(CaseReviewClaim)
            .where(
                CaseReviewClaim.case_id == case_id,
                CaseReviewClaim.status.in_(ACTIVE_CLAIM_STATUSES),
                CaseReviewClaim.document_id.is_not(None),
            )
            .order_by(desc(CaseReviewClaim.created_at))
        ).scalars().first()

    def _is_approved(self, verification: Optional[DocumentVerification]) -> bool:
        return verification is not None and verification.status == "APPROVED"

    def _verification_map(self, doc_ids: Sequence) -> Dict:
        if not doc_ids:
            return {}
        rows = self.db.execute(
            select(DocumentVerification)
            .where(DocumentVerification.document_id.in_(doc_ids))
            .order_by(desc(DocumentVerification.created_at))
        ).scalars().all()
        result: Dict = {}
        for row in rows:
            result.setdefault(row.document_id, row)
        return result

    def _extraction_map(self, doc_ids: Sequence) -> Dict:
        if not doc_ids:
            return {}
        rows = self.db.execute(
            select(DocumentExtraction)
            .where(DocumentExtraction.document_id.in_(doc_ids))
            .order_by(desc(DocumentExtraction.run_number))
        ).scalars().all()
        result: Dict = {}
        for row in rows:
            result.setdefault(row.document_id, row)
        return result

    def _claims_by_case(self, case_ids: Sequence) -> Dict:
        if not case_ids:
            return {}
        rows = self.db.execute(
            select(CaseReviewClaim)
            .options(
                selectinload(CaseReviewClaim.case),
                selectinload(CaseReviewClaim.document),
            )
            .where(CaseReviewClaim.case_id.in_(case_ids))
            .order_by(desc(CaseReviewClaim.created_at))
        ).scalars().all()
        result: Dict = {}
        for row in rows:
            result.setdefault(row.case_id, []).append(row)
        return result

    def _audit(
        self,
        case: Case,
        actor: User,
        action: str,
        document_id=None,
        details: Optional[Dict] = None,
    ) -> CaseAuditEvent:
        event = CaseAuditEvent(
            case_id=case.id,
            document_id=document_id,
            action=action,
            actor_email=actor.email,
            actor_name=actor.full_name or actor.email,
            actor_role=actor.role,
            details=details,
        )
        self.db.add(event)
        return event

    def _next_case_number(self) -> str:
        count = self.db.execute(select(func.count()).select_from(Case)).scalar() or 0
        return f"CASE-{(count + 1):04d}"

    def _serialize_documents(self, docs: Sequence[Document]) -> List[CaseDocumentResponse]:
        doc_ids = [doc.id for doc in docs]
        verification_map = self._verification_map(doc_ids)
        extraction_map = self._extraction_map(doc_ids)
        return [
            self._serialize_document(
                doc,
                verification_map.get(doc.id),
                extraction_map.get(doc.id),
            )
            for doc in docs
        ]

    def _serialize_document(
        self,
        doc: Document,
        verification: Optional[DocumentVerification],
        extraction: Optional[DocumentExtraction],
    ) -> CaseDocumentResponse:
        base = DocumentResponse.model_validate(doc)
        fields = None
        line_items = None
        if verification is not None and verification.verified_fields:
            fields = verification.verified_fields
            line_items = verification.verified_line_items
        elif extraction is not None:
            fields = extraction.fields
            line_items = extraction.line_items
        return CaseDocumentResponse(
            **base.model_dump(),
            verification_status=verification.status if verification else None,
            extraction_id=extraction.id if extraction else None,
            extraction_status=extraction.status if extraction else None,
            has_extraction=extraction is not None,
            can_review=not self._is_approved(verification),
            fields=fields,
            line_items=line_items,
        )

    def _serialize_claim(self, claim: CaseReviewClaim, user: Optional[User] = None) -> CaseReviewClaimResponse:
        case = claim.case
        doc = claim.document
        return CaseReviewClaimResponse(
            id=claim.id,
            case_id=claim.case_id,
            case_number=case.case_number if case else None,
            case_name=case.name if case else None,
            case_status=case.status if case else None,
            document_id=claim.document_id,
            document_type=doc.document_type if doc else None,
            document_number=doc.document_number if doc else None,
            reason=claim.reason,
            status=claim.status,
            requested_by_email=claim.requested_by_email,
            requested_by_name=claim.requested_by_name,
            requested_by_role=claim.requested_by_role,
            reviewed_by_email=claim.reviewed_by_email,
            reviewed_at=claim.reviewed_at,
            review_note=claim.review_note,
            consumed_at=claim.consumed_at,
            created_at=claim.created_at,
            can_decide=bool(user and user.role == "ADMIN" and claim.status == "PENDING"),
        )

    def _build_case_response(
        self,
        case: Case,
        user: User,
        docs: Optional[Sequence[Document]] = None,
        verification_map: Optional[Dict] = None,
        extraction_map: Optional[Dict] = None,
        claims: Optional[Sequence[CaseReviewClaim]] = None,
        latest_run: Optional[ReconciliationRun] = None,
        include_history: bool = False,
    ) -> CaseResponse:
        docs = list(docs) if docs is not None else self._case_documents(case.id)
        doc_ids = [doc.id for doc in docs]
        verification_map = (
            verification_map
            if verification_map is not None
            else self._verification_map(doc_ids)
        )
        extraction_map = (
            extraction_map
            if extraction_map is not None
            else self._extraction_map(doc_ids)
        )
        claims = list(
            claims
            if claims is not None
            else self._claims_by_case([case.id]).get(case.id, [])
        )

        sorted_docs = sorted(
            docs,
            key=lambda item: (
                DOCUMENT_TYPE_ORDER.get(item.document_type.upper(), 99),
                item.created_at,
            ),
        )
        doc_responses = [
            self._serialize_document(
                doc,
                verification_map.get(doc.id),
                extraction_map.get(doc.id),
            )
            for doc in sorted_docs
        ]

        active_claim = next(
            (
                claim
                for claim in claims
                if claim.status in ACTIVE_CLAIM_STATUSES
                and claim.document_id is not None
            ),
            None,
        )
        deletable: List = []
        if case.status != "CLOSED":
            if user.role == "ADMIN":
                deletable = [doc.id for doc in docs]
            elif (
                active_claim is not None
                and active_claim.status == "APPROVED"
                and active_claim.requested_by_email == user.email
            ):
                deletable = [active_claim.document_id]

        permissions = CasePermissionsResponse(
            can_reconcile=(
                user.role in RECONCILIATION_ROLES
                and case.status != "CLOSED"
                and bool(docs)
            ),
            can_review_again=(
                user.role in RECONCILIATION_ROLES
                and case.status != "CLOSED"
                and bool(docs)
            ),
            can_close_case=user.role in CLOSING_ROLES and case.status == "MATCHED",
            can_close_as_is=user.role in CLOSING_ROLES and case.status == "EXCEPTION",
            can_request_review=(
                user.role != "ADMIN"
                and case.status != "CLOSED"
                and active_claim is None
                and bool(docs)
            ),
            can_decide_review_claim=user.role == "ADMIN",
            deletable_document_ids=deletable,
        )

        if latest_run is None and case.reconciliation_run_id is not None:
            latest_run = self.db.get(ReconciliationRun, case.reconciliation_run_id)
        latest_run_response = (
            ReconciliationRunResponse.model_validate(latest_run)
            if latest_run is not None
            else None
        )

        claim_responses = [self._serialize_claim(claim, user) for claim in claims]
        audit_responses = []
        if include_history:
            events = self.db.execute(
                select(CaseAuditEvent)
                .where(CaseAuditEvent.case_id == case.id)
                .order_by(desc(CaseAuditEvent.created_at))
            ).scalars().all()
            audit_responses = [
                CaseAuditEventResponse.model_validate(event) for event in events
            ]

        return CaseResponse(
            id=case.id,
            case_number=case.case_number,
            name=case.name,
            po_number=case.po_number,
            status=case.status,
            created_by=case.created_by,
            created_at=case.created_at,
            updated_at=case.updated_at,
            closed_at=case.closed_at,
            closed_by=case.closed_by,
            close_reason=case.close_reason,
            close_mode=case.close_mode,
            documents=doc_responses,
            latest_reconciliation=latest_run_response,
            latest_claim=claim_responses[0] if claim_responses else None,
            active_claim=(
                self._serialize_claim(active_claim, user)
                if active_claim is not None
                else None
            ),
            claims=claim_responses if include_history else [],
            audit_events=audit_responses,
            permissions=permissions,
        )
