"""Reusable OCR -> extraction pipeline for uploaded documents."""

from __future__ import annotations

import logging
import uuid
from typing import Optional

from sqlalchemy import select

from apps.api.cache import invalidate_prefix
from apps.api.database import get_session_factory
from apps.api.models import Case, Document, DocumentExtraction
from apps.api.services.extraction_service import DocumentExtractionService
from apps.api.services.ocr_service import DocumentOcrService
from apps.api.storage import get_storage_service

logger = logging.getLogger(__name__)


def process_document(
    document_id: uuid.UUID,
    session_factory: Optional[object] = None,
) -> bool:
    """Run OCR and extraction for a document in an isolated DB session.

    Failures are logged and contained so a background worker never dies because
    of a single bad document. Returns True when OCR and extraction completed.
    """
    factory = session_factory or get_session_factory()
    session = factory()
    success = False
    try:
        storage = get_storage_service()
        ocr_service = DocumentOcrService(session, storage)
        ocr_service.run_ocr(document_id)
        logger.info("Auto-OCR completed for document %s", document_id)

        try:
            extraction_service = DocumentExtractionService(session)
            extraction_service.extract_document(document_id=document_id)
            success = True
            logger.info("Auto-extraction completed for document %s", document_id)
        except Exception as exc:
            logger.warning(
                "Auto-extraction failed for document %s: %s", document_id, exc
            )

        try:
            extraction = session.execute(
                select(DocumentExtraction)
                .where(
                    DocumentExtraction.document_id == document_id,
                    DocumentExtraction.status.in_(["COMPLETED", "REVIEW_REQUIRED"]),
                )
                .order_by(DocumentExtraction.run_number.desc())
            ).scalars().first()
            if extraction and extraction.fields:
                po_number = extraction.fields.get(
                    "po_number"
                ) or extraction.fields.get("po_no")
                document = session.query(Document).filter(
                    Document.id == document_id
                ).first()
                if po_number and document and document.case_id:
                    case = session.query(Case).filter(
                        Case.id == document.case_id
                    ).first()
                    if case and not case.po_number:
                        case.po_number = str(po_number)
                        document.document_number = str(po_number)
                        session.commit()
                        logger.info(
                            "Case %s po_number set to %s", document.case_id, po_number
                        )
        except Exception as exc:
            session.rollback()
            logger.warning("Case po_number update failed: %s", exc)

    except Exception as exc:
        session.rollback()
        logger.error("Auto-processing failed for document %s: %s", document_id, exc)
    finally:
        invalidate_prefix("dashboard:")
        invalidate_prefix("documents:")
        session.close()

    return success
