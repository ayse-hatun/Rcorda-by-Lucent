"""Document structured data extraction domain service.

Orchestrates structured data extraction from OCR results, persists extraction runs
in PostgreSQL, enforces validation and field provenance, and manages versioning.
"""

from copy import deepcopy
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
import uuid

from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from apps.api.models import (
    Document,
    DocumentClassification,
    DocumentExtraction,
    DocumentVerification,
    ExtractedDocumentData,
    OcrRun,
    VerificationCorrection,
)
from apps.api.services.ocr_service import DocumentNotFoundError
from packages.extraction import (
    DeliveryChallanExtractor,
    GoodsReceiptNoteExtractor,
    PurchaseOrderExtractor,
    SupplierInvoiceExtractor,
)
from packages.extraction.base import BaseExtractor, ExtractionOutput
from packages.extraction.validation import as_decimal, reconcile_and_complete_totals, validate_output


class DocumentExtractionServiceError(Exception):
    """Base exception for extraction service."""
    pass


class ExtractionNotFoundError(DocumentExtractionServiceError):
    """Raised when the requested extraction record is not found."""
    pass


class OcrRunMissingError(DocumentExtractionServiceError):
    """Raised when no completed OCR run is available for extraction."""
    pass


class UnknownDocumentTypeError(DocumentExtractionServiceError):
    """Raised when document type is unknown or invalid and cannot be resolved."""
    pass


VALID_DOCUMENT_TYPES = {
    "PURCHASE_ORDER",
    "DELIVERY_CHALLAN",
    "GOODS_RECEIPT_NOTE",
    "SUPPLIER_INVOICE",
}


class DocumentExtractionService:
    """Domain service managing document structured data extraction lifecycles."""

    def __init__(self, db: Session):
        self.db = db
        self._extractors: Dict[str, BaseExtractor] = {
            "PURCHASE_ORDER": PurchaseOrderExtractor(),
            "DELIVERY_CHALLAN": DeliveryChallanExtractor(),
            "GOODS_RECEIPT_NOTE": GoodsReceiptNoteExtractor(),
            "SUPPLIER_INVOICE": SupplierInvoiceExtractor(),
        }

    def extract_document(
        self,
        document_id: uuid.UUID,
        ocr_run_id: Optional[uuid.UUID] = None,
        document_type_override: Optional[str] = None,
    ) -> DocumentExtraction:
        """Extract structured fields from OCR pages of a document."""
        # 1. Retrieve Document
        doc = self.db.execute(
            select(Document).where(Document.id == document_id)
        ).scalar_one_or_none()
        if not doc:
            raise DocumentNotFoundError(f"Document '{document_id}' not found.")

        # 2. Retrieve OCR Run
        if ocr_run_id:
            ocr_run = self.db.execute(
                select(OcrRun).where(
                    OcrRun.id == ocr_run_id, OcrRun.document_id == document_id
                )
            ).scalar_one_or_none()
            if not ocr_run:
                raise OcrRunMissingError(
                    f"Specified OCR run '{ocr_run_id}' not found for document '{document_id}'."
                )
        else:
            ocr_run = self.db.execute(
                select(OcrRun)
                .where(OcrRun.document_id == document_id, OcrRun.status == "COMPLETED")
                .order_by(desc(OcrRun.run_number))
            ).scalars().first()

            if not ocr_run:
                # No OCR run yet - run it automatically now
                import logging as _log
                _log.getLogger(__name__).info(
                    "No OCR run for document %s - running OCR automatically.", document_id
                )
                try:
                    from apps.api.services.ocr_service import DocumentOcrService
                    from apps.api.storage import get_storage_service, FileNotFoundInStorageError
                    _storage = get_storage_service()
                    _ocr_svc = DocumentOcrService(self.db, _storage)
                    ocr_run = _ocr_svc.run_ocr(document_id)
                except FileNotFoundInStorageError as _fe:
                    raise OcrRunMissingError(
                        f"No completed OCR run found. Document '{document_id}' has no stored file. "
                        "The source PDF may have been deleted. Re-upload the document."
                    ) from _fe
                except Exception as _ocr_exc:
                    raise OcrRunMissingError(
                        f"No OCR run found for document '{document_id}' and auto-OCR failed: {_ocr_exc}. "
                        "Run OCR manually first."
                    ) from _ocr_exc

        # 3. Resolve Document Type
        target_type = None
        if document_type_override:
            cleaned_override = document_type_override.strip().upper()
            if cleaned_override not in VALID_DOCUMENT_TYPES:
                raise UnknownDocumentTypeError(
                    f"Unsupported document type override '{document_type_override}'. "
                    f"Supported types: {', '.join(sorted(VALID_DOCUMENT_TYPES))}"
                )
            target_type = cleaned_override
        elif doc.document_type and doc.document_type.upper() in VALID_DOCUMENT_TYPES:
            target_type = doc.document_type.upper()
        else:
            # Check latest confirmed or predicted classification
            latest_class = self.db.execute(
                select(DocumentClassification)
                .where(DocumentClassification.document_id == document_id)
                .order_by(desc(DocumentClassification.run_number))
            ).scalars().first()
            if latest_class:
                candidate = latest_class.actual_type or latest_class.predicted_type
                if candidate and candidate.upper() in VALID_DOCUMENT_TYPES:
                    target_type = candidate.upper()

        if not target_type or target_type not in VALID_DOCUMENT_TYPES:
            raise UnknownDocumentTypeError(
                f"Document type for '{document_id}' is unknown or unsupported. "
                "Specify a document_type override to proceed with extraction."
            )

        # 4. Select Extractor
        extractor = self._extractors[target_type]

        # 5. Prepare OCR Page Payloads
        # Use page raw_text when available; fall back to the run's full_text
        # on page 1 when pages weren't stored (e.g. older OCR runs).
        # If the OCR text is completely empty, re-run OCR automatically.
        ocr_full_text = ocr_run.full_text or ""
        pages_have_text = any((p.raw_text or "").strip() for p in ocr_run.pages) if ocr_run.pages else False

        if not ocr_full_text.strip() and not pages_have_text:
            # Empty OCR - re-run it now before extracting
            import logging as _log
            _log.getLogger(__name__).warning(
                "OCR run %s for document %s has empty text - re-running OCR.",
                ocr_run.id, document_id
            )
            try:
                from apps.api.services.ocr_service import DocumentOcrService
                from apps.api.storage import get_storage_service
                _storage = get_storage_service()
                _ocr_svc = DocumentOcrService(self.db, _storage)
                ocr_run = _ocr_svc.run_ocr(document_id)
                ocr_full_text = ocr_run.full_text or ""
            except Exception as _ocr_exc:
                _log.getLogger(__name__).error(
                    "OCR re-run failed for document %s: %s", document_id, _ocr_exc
                )

        if ocr_run.pages:
            pages_payload = [
                {
                    "page_number": p.page_number,
                    "raw_text": p.raw_text or "",
                    "text_blocks": p.text_blocks,
                    "confidence_score": p.confidence_score,
                }
                for p in ocr_run.pages
            ]
            # If page-level text is empty but full_text has content, use full_text on page 1
            if not any(p.get("raw_text", "").strip() for p in pages_payload) and ocr_full_text.strip():
                pages_payload = [{"page_number": 1, "raw_text": ocr_full_text,
                                   "text_blocks": None, "confidence_score": ocr_run.confidence_score}]
        else:
            pages_payload = [
                {
                    "page_number": 1,
                    "raw_text": ocr_full_text,
                    "text_blocks": None,
                    "confidence_score": ocr_run.confidence_score,
                }
            ]

        # 6. Execute Extraction
        output: ExtractionOutput = extractor.extract(pages_payload)

        # 6a. Enforce mathematical integrity across line items and totals
        reconcile_and_complete_totals(output.fields, output.line_items, target_type)
        output.warnings = validate_output(target_type, output.fields, output.line_items)
        output.needs_human_review = bool(output.warnings)

        # 6b. LLM post-pass - fills gaps and corrects wrong values when the
        # regex extractor flagged for review or any required field is None/suspicious.
        # Skipped silently when OPENROUTER_API_KEY is not configured.
        _required_fields = {
            "PURCHASE_ORDER":     {"po_number", "supplier_name", "grand_total"},
            "SUPPLIER_INVOICE":   {"invoice_number", "grand_total"},
            "DELIVERY_CHALLAN":   {"dc_number"},
            "GOODS_RECEIPT_NOTE": {"grn_number"},
        }
        _missing = any(
            not output.fields.get(f)
            for f in _required_fields.get(target_type, set())
        )
        _gt = as_decimal(output.fields.get("grand_total"))
        _is_suspicious_total = target_type in ("PURCHASE_ORDER", "SUPPLIER_INVOICE") and (
            _gt is None or _gt <= 1
        )
        # Always call LLM when key is set and anything is missing, suspicious, or flagged
        _should_llm = _missing or _is_suspicious_total or not output.line_items or output.needs_human_review

        if _should_llm:
            try:
                from packages.extraction.llm_extractor import llm_extract
                from apps.api.config import load_settings
                _api_key = load_settings().openrouter_api_key
                # Use the OCR full_text directly - more reliable than joining page payloads
                full_text = ocr_full_text or "\n\n".join(
                    p.get("raw_text", "") for p in pages_payload if p.get("raw_text")
                )
                merged_fields, merged_items, used = llm_extract(
                    doc_type=target_type,
                    ocr_text=full_text,
                    existing_fields=output.fields,
                    existing_line_items=output.line_items,
                    api_key=_api_key,
                )
                if used:
                    reconcile_and_complete_totals(merged_fields, merged_items, target_type)
                    output.fields = merged_fields
                    output.line_items = merged_items
                    output.warnings = validate_output(
                        target_type, output.fields, output.line_items
                    )
                    output.needs_human_review = bool(output.warnings)
            except Exception as _llm_exc:
                import logging as _log
                _log.getLogger(__name__).warning("LLM extraction failed (non-fatal): %s", _llm_exc)

        # 7. Compute next run_number for versioning
        latest_ext = self.db.execute(
            select(DocumentExtraction)
            .where(DocumentExtraction.document_id == document_id)
            .order_by(desc(DocumentExtraction.run_number))
        ).scalars().first()
        next_run_number = (latest_ext.run_number + 1) if latest_ext else 1

        # 8. Persist DocumentExtraction
        status_val = "REVIEW_REQUIRED" if output.needs_human_review else "COMPLETED"
        extraction_record = DocumentExtraction(
            document_id=document_id,
            ocr_run_id=ocr_run.id,
            run_number=next_run_number,
            document_type=target_type,
            extractor_version=output.extractor_version,
            status=status_val,
            fields=output.fields,
            line_items=output.line_items,
            field_provenance=output.provenance,
            validation_warnings=output.warnings,
            needs_human_review=output.needs_human_review,
        )
        self.db.add(extraction_record)
        # Flush so extraction_record.id is assigned in the database before it
        # is used as a foreign key below (prevents NOT NULL violation on
        # document_verifications.extraction_id when refreshing an active session).
        self.db.flush()

        # 9. Also update/populate ExtractedDocumentData for backwards compatibility
        if not doc.extracted_data:
            legacy_data = ExtractedDocumentData(
                document_id=document_id,
                raw_text=ocr_run.full_text,
                fields=output.fields,
                line_items=output.line_items,
                confidence_score=0.90 if not output.needs_human_review else 0.65,
                model_version=output.extractor_version,
            )
            self.db.add(legacy_data)
        else:
            doc.extracted_data.raw_text = ocr_run.full_text
            doc.extracted_data.fields = output.fields
            doc.extracted_data.line_items = output.line_items
            doc.extracted_data.model_version = output.extractor_version

        # Update document_number or po_reference if newly extracted and empty
        if not doc.document_number:
            for id_field in ("po_number", "dc_number", "grn_number", "invoice_number"):
                if output.fields.get(id_field):
                    doc.document_number = output.fields[id_field]
                    break
        if not doc.po_reference and output.fields.get("po_reference"):
            doc.po_reference = output.fields["po_reference"]

        # 10. Refresh an un-edited active verification session so the review
        # workspace reflects the latest extraction instead of a stale clone.
        # Sessions the reviewer already corrected are left untouched.
        active_verification = self.db.execute(
            select(DocumentVerification)
            .where(
                DocumentVerification.document_id == document_id,
                DocumentVerification.status.in_(["PENDING_REVIEW", "IN_REVIEW"]),
            )
            .order_by(desc(DocumentVerification.created_at))
        ).scalars().first()
        if active_verification:
            has_corrections = self.db.execute(
                select(VerificationCorrection.id)
                .where(VerificationCorrection.verification_id == active_verification.id)
                .limit(1)
            ).scalar_one_or_none()
            if has_corrections is None:
                active_verification.extraction_id = extraction_record.id
                active_verification.verified_fields = deepcopy(output.fields)
                active_verification.verified_line_items = deepcopy(output.line_items)
                active_verification.version = (active_verification.version or 1) + 1

        self.db.commit()
        self.db.refresh(extraction_record)
        return extraction_record

    def list_extractions(self, document_id: uuid.UUID) -> List[DocumentExtraction]:
        """List all historical extractions for a document ordered by run_number."""
        doc = self.db.execute(
            select(Document).where(Document.id == document_id)
        ).scalar_one_or_none()
        if not doc:
            raise DocumentNotFoundError(f"Document '{document_id}' not found.")

        return list(
            self.db.execute(
                select(DocumentExtraction)
                .where(DocumentExtraction.document_id == document_id)
                .order_by(DocumentExtraction.run_number.asc())
            ).scalars().all()
        )

    def get_extraction(
        self, document_id: uuid.UUID, extraction_id: uuid.UUID
    ) -> Optional[DocumentExtraction]:
        """Retrieve a specific extraction record."""
        return self.db.execute(
            select(DocumentExtraction).where(
                DocumentExtraction.id == extraction_id,
                DocumentExtraction.document_id == document_id,
            )
        ).scalar_one_or_none()
