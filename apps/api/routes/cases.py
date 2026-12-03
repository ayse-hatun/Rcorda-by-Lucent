"""Case management and case-level review workflow endpoints."""

import uuid
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from apps.api.auth.deps import get_current_user
from apps.api.cache import get_cache, set_cache, invalidate_prefix
from apps.api.database import get_db
from apps.api.models import User
from apps.api.schemas import (
    CaseActionResponse,
    CaseCloseRequest,
    CaseDocumentDeleteResponse,
    CaseResponse,
    CaseReviewClaimCreateRequest,
    CaseReviewClaimResponse,
)
from apps.api.services.case_workflow_service import (
    CaseDocumentNotFoundError,
    CaseNotFoundError,
    CasePermissionError,
    CaseStateError,
    CaseWorkflowError,
    CaseWorkflowService,
    ReviewClaimNotFoundError,
    ReviewClaimStateError,
)

router = APIRouter()


class CaseCreate(BaseModel):
    name: str = Field(
        ...,
        min_length=1,
        max_length=255,
        description="A short description like 'Steel order Oct 2026'",
    )


def get_case_service(db: Session = Depends(get_db)) -> CaseWorkflowService:
    return CaseWorkflowService(db)


def _http_error(exc: CaseWorkflowError) -> HTTPException:
    if isinstance(exc, (CaseNotFoundError, CaseDocumentNotFoundError, ReviewClaimNotFoundError)):
        code = status.HTTP_404_NOT_FOUND
    elif isinstance(exc, CasePermissionError):
        code = status.HTTP_403_FORBIDDEN
    elif isinstance(exc, (CaseStateError, ReviewClaimStateError)):
        code = status.HTTP_409_CONFLICT
    else:
        code = status.HTTP_400_BAD_REQUEST
    return HTTPException(status_code=code, detail=str(exc))


@router.post(
    "",
    response_model=CaseResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new reconciliation case (PO dept only)",
)
def create_case(
    payload: CaseCreate,
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> CaseResponse:
    if not user.is_active or user.role not in ("PO", "STORES", "FINANCE", "ADMIN"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only active procurement users can open a case.",
        )
    return service.create_case(payload.name, user)


@router.get("", response_model=List[CaseResponse], summary="List all cases")
def list_cases(
    status_filter: Optional[str] = Query(None, alias="status"),
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> List[CaseResponse]:
    cache_key = f"cases:list:{user.role}:{status_filter or 'ALL'}"
    hit = get_cache(cache_key)
    if hit is not None:
        return hit

    result = service.list_cases(user, status_filter)
    serialised = [CaseResponse.model_validate(c).model_dump(mode="json") for c in result]
    set_cache(cache_key, serialised, ttl=15)
    return result


@router.get("/{case_id}", response_model=CaseResponse, summary="Get a single case")
def get_case(
    case_id: uuid.UUID,
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> CaseResponse:
    try:
        return service.get_case(case_id, user)
    except CaseWorkflowError as exc:
        raise _http_error(exc) from exc


@router.patch(
    "/{case_id}/po-number",
    response_model=CaseResponse,
    summary="Set/update the PO number for a case",
)
def set_case_po_number(
    case_id: uuid.UUID,
    po_number: str = Query(..., min_length=1),
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> CaseResponse:
    try:
        return service.set_po_number(case_id, po_number, user)
    except CaseWorkflowError as exc:
        raise _http_error(exc) from exc


@router.post(
    "/{case_id}/reconcile",
    response_model=CaseActionResponse,
    summary="Reconcile every approved document in a case",
)
def reconcile_case(
    case_id: uuid.UUID,
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> CaseActionResponse:
    try:
        outcome = service.reconcile_case(case_id, user)
        invalidate_prefix("cases:")
        invalidate_prefix("dashboard:")
        invalidate_prefix("exceptions:")
    except CaseWorkflowError as exc:
        raise _http_error(exc) from exc
    return CaseActionResponse(
        outcome=outcome.outcome,
        message=outcome.message,
        run_id=outcome.run.id if outcome.run else None,
        run_status=outcome.run.status if outcome.run else None,
        review_documents=outcome.review_documents,
    )


@router.post(
    "/{case_id}/review-again",
    response_model=CaseActionResponse,
    summary="Reprocess unapproved documents and rerun reconciliation",
)
def review_again(
    case_id: uuid.UUID,
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> CaseActionResponse:
    try:
        outcome = service.review_again(case_id, user)
    except CaseWorkflowError as exc:
        raise _http_error(exc) from exc
    return CaseActionResponse(
        outcome=outcome.outcome,
        message=outcome.message,
        run_id=outcome.run.id if outcome.run else None,
        run_status=outcome.run.status if outcome.run else None,
        review_documents=outcome.review_documents,
    )


@router.post(
    "/{case_id}/close",
    response_model=CaseResponse,
    summary="Close a fully matched case",
)
def close_case(
    case_id: uuid.UUID,
    payload: Optional[CaseCloseRequest] = None,
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> CaseResponse:
    try:
        service.close_case(case_id, user, payload.reason if payload else None)
        invalidate_prefix("cases:")
        invalidate_prefix("dashboard:")
        return service.get_case(case_id, user)
    except CaseWorkflowError as exc:
        raise _http_error(exc) from exc


@router.post(
    "/{case_id}/close-as-is",
    response_model=CaseResponse,
    summary="Close an exception case after accepting its exceptions",
)
def close_case_as_is(
    case_id: uuid.UUID,
    payload: CaseCloseRequest,
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> CaseResponse:
    try:
        service.close_case_as_is(case_id, user, payload.reason)
        return service.get_case(case_id, user)
    except CaseWorkflowError as exc:
        raise _http_error(exc) from exc


@router.get(
    "/{case_id}/review-claims",
    response_model=List[CaseReviewClaimResponse],
    summary="List review claims for a case",
)
def list_review_claims(
    case_id: uuid.UUID,
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> List[CaseReviewClaimResponse]:
    try:
        return service.get_case(case_id, user).claims
    except CaseWorkflowError as exc:
        raise _http_error(exc) from exc


@router.post(
    "/{case_id}/review-claims",
    response_model=CaseReviewClaimResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Request admin review before replacing a case document",
)
def request_review_claim(
    case_id: uuid.UUID,
    payload: CaseReviewClaimCreateRequest,
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> CaseReviewClaimResponse:
    try:
        return service.request_review_claim(
            case_id, payload.document_id, payload.reason, user
        )
    except CaseWorkflowError as exc:
        raise _http_error(exc) from exc


@router.delete(
    "/{case_id}/documents/{document_id}",
    response_model=CaseDocumentDeleteResponse,
    summary="Delete a case document after admin approval",
)
def delete_case_document(
    case_id: uuid.UUID,
    document_id: uuid.UUID,
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> CaseDocumentDeleteResponse:
    try:
        return service.delete_case_document(case_id, document_id, user)
    except CaseWorkflowError as exc:
        raise _http_error(exc) from exc
