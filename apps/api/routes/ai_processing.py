"""AI Processing routes — batch PDF ingestion via the Recorda AI engine.

Endpoints
---------
POST /v1/ai/process
    Upload one or more PDF files for end-to-end processing:
    OCR → classify → extract → match → reconcile.
    Returns transactions, extracted documents, and review queues.

POST /v1/ai/reconcile
    Re-reconcile an already-extracted document set after human corrections
    (no PDFs required).
"""

from __future__ import annotations

import json
import logging
from datetime import date
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from sqlalchemy.orm import Session

from apps.api.auth.deps import require_roles
from apps.api.auth.roles import AuthRole
from apps.api.database import get_db
from apps.api.services.ai_processing_service import (
    AiEngineUnavailableError,
    AiProcessingService,
)

logger = logging.getLogger(__name__)
router = APIRouter()


# ---------------------------------------------------------------------------
# POST /v1/ai/process
# ---------------------------------------------------------------------------

@router.post(
    "/process",
    summary="Batch PDF processing — OCR, classify, extract, match, reconcile",
    response_model=None,
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(require_roles(AuthRole.PO))],
)
async def process_documents(
    files: List[UploadFile] = File(..., description="One or more PDF files to process"),
    suppliers: str = Form(
        default="[]",
        description=(
            "JSON array of supplier names exactly as they appear on documents.  "
            "When omitted, the full supplier list from the database is used."
        ),
    ),
    buyers: str = Form(
        default="[]",
        description=(
            "JSON array of buyer / company names exactly as they appear on documents.  "
            "When omitted the system derives names from existing purchase orders."
        ),
    ),
    as_of: Optional[str] = Form(
        default=None,
        description="ISO-8601 date (YYYY-MM-DD) used as the 'today' anchor for OVERDUE checks.",
    ),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """
    Upload PDF procurement documents (PO, DC, GRN, Invoices) for automated:

    1. **OCR** — digital extraction or RapidOCR for scanned pages  
    2. **Classification** — TF-IDF + Logistic Regression classifier  
    3. **Field extraction** — deterministic rule-based parser  
    4. **Matching** — links DC/GRN/Invoice back to their PO  
    5. **Reconciliation** — 2/3/4-way quantity and price checks  

    **Response keys**

    | Key | Description |
    |-----|-------------|
    | `transactions` | One entry per PO: exceptions, line quantities, `needs_human_verification` |
    | `documents` | Every extracted document for the verification screen |
    | `unlinked_documents` | Documents that could not be matched to a PO |
    | `uncertain_type` | Documents where the classifier confidence was too low |
    | `unreadable` | PDFs that could not be opened |
    | `ignored` | Documents classified as OTHER / CREDIT_NOTE |
    | `batch_has_unresolved_documents` | `true` when any review-queue item exists |
    | `processed_at` | UTC timestamp |

    **Frontend tip:** Show *"Invoice received before goods"* when `MISSING_GRN`
    appears in a transaction's `exceptions` and `documents.INVOICE` is not empty.
    """
    # Parse JSON form fields
    try:
        supplier_list: List[str] = json.loads(suppliers)
        if not isinstance(supplier_list, list):
            raise ValueError("suppliers must be a JSON array")
    except (json.JSONDecodeError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid 'suppliers' field: {exc}",
        ) from exc

    try:
        buyer_list: List[str] = json.loads(buyers)
        if not isinstance(buyer_list, list):
            raise ValueError("buyers must be a JSON array")
    except (json.JSONDecodeError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid 'buyers' field: {exc}",
        ) from exc

    parsed_as_of: Optional[date] = None
    if as_of:
        try:
            parsed_as_of = date.fromisoformat(as_of)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Invalid 'as_of' date '{as_of}': expected YYYY-MM-DD.",
            ) from exc

    if not files:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="At least one file must be uploaded.",
        )

    # Read all uploaded file bytes up front (UploadFile is async)
    file_data: List[tuple] = []
    for upload in files:
        raw = await upload.read()
        if not raw:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"File '{upload.filename}' is empty.",
            )
        file_data.append((upload.filename or "document.pdf", raw))

    service = AiProcessingService(db)
    try:
        result = service.process_uploaded_files(
            file_data=file_data,
            supplier_names=supplier_list if supplier_list else None,
            buyer_names=buyer_list if buyer_list else None,
            as_of=parsed_as_of,
        )
    except AiEngineUnavailableError as exc:
        logger.error("AI engine unavailable: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("AI processing failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"AI processing error: {exc}",
        ) from exc

    return result


# ---------------------------------------------------------------------------
# POST /v1/ai/reconcile
# ---------------------------------------------------------------------------

@router.post(
    "/reconcile",
    summary="Re-reconcile after human corrections (no PDFs needed)",
    response_model=None,
    status_code=status.HTTP_200_OK,
    dependencies=[Depends(require_roles(AuthRole.PO, AuthRole.FINANCE))],
)
async def reconcile_after_correction(
    payload: Dict[str, Any],
    as_of: Optional[str] = None,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """
    Re-run reconciliation on a previously processed document set after a
    human operator has corrected field values.

    **Request body**

    Pass the `documents` array from a prior `/v1/ai/process` response with:
    - corrected field values applied, and
    - `review_reasons` cleared for documents the operator has verified.

    ```json
    {
      "documents": [ ... ]
    }
    ```

    **Query parameter**

    | Param | Description |
    |-------|-------------|
    | `as_of` | ISO-8601 date anchor for OVERDUE checks (defaults to today) |
    """
    documents = payload.get("documents")
    if not documents or not isinstance(documents, list):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Request body must contain a 'documents' array.",
        )

    parsed_as_of: Optional[date] = None
    if as_of:
        try:
            parsed_as_of = date.fromisoformat(as_of)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Invalid 'as_of' date '{as_of}': expected YYYY-MM-DD.",
            ) from exc

    service = AiProcessingService(db)
    try:
        result = service.rereconcile_after_correction(
            documents=documents,
            as_of=parsed_as_of,
        )
    except AiEngineUnavailableError as exc:
        logger.error("AI engine unavailable: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Re-reconciliation failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Reconciliation error: {exc}",
        ) from exc

    return result
