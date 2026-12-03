"""Administrator review queue for case document replacement claims."""

import uuid
from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from apps.api.auth.deps import get_current_user
from apps.api.database import get_db
from apps.api.models import User
from apps.api.schemas import (
    CaseReviewClaimDecisionRequest,
    CaseReviewClaimResponse,
)
from apps.api.services.case_workflow_service import (
    CaseNotFoundError,
    CasePermissionError,
    CaseWorkflowError,
    CaseWorkflowService,
    ReviewClaimNotFoundError,
    ReviewClaimStateError,
)

router = APIRouter()


def get_case_service(db: Session = Depends(get_db)) -> CaseWorkflowService:
    return CaseWorkflowService(db)


def _http_error(exc: CaseWorkflowError) -> HTTPException:
    if isinstance(exc, (CaseNotFoundError, ReviewClaimNotFoundError)):
        code = status.HTTP_404_NOT_FOUND
    elif isinstance(exc, CasePermissionError):
        code = status.HTTP_403_FORBIDDEN
    elif isinstance(exc, ReviewClaimStateError):
        code = status.HTTP_409_CONFLICT
    else:
        code = status.HTTP_400_BAD_REQUEST
    return HTTPException(status_code=code, detail=str(exc))


@router.get(
    "/pending",
    response_model=List[CaseReviewClaimResponse],
    summary="List pending case review claims",
)
def list_pending_claims(
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> List[CaseReviewClaimResponse]:
    try:
        return service.list_pending_claims(user)
    except CaseWorkflowError as exc:
        raise _http_error(exc) from exc


@router.post(
    "/{claim_id}/decision",
    response_model=CaseReviewClaimResponse,
    summary="Approve or reject a case review claim",
)
def decide_review_claim(
    claim_id: uuid.UUID,
    payload: CaseReviewClaimDecisionRequest,
    user: User = Depends(get_current_user),
    service: CaseWorkflowService = Depends(get_case_service),
) -> CaseReviewClaimResponse:
    try:
        return service.decide_review_claim(
            claim_id, payload.decision, payload.review_note, user
        )
    except CaseWorkflowError as exc:
        raise _http_error(exc) from exc
