"""FastAPI route for AI-powered report generation.

POST /v1/ai-reports/generate — Finance and Admin only.

Data flow:
  1. Backend collects all data from DB in Python (zero AI data calls).
  2. Data is serialised into a context dict and embedded in a prompt.
  3. OpenRouter AI generates a markdown report from the data.
  4. Editable markdown string is returned to the frontend.
"""

from __future__ import annotations

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from apps.api.auth.deps import get_current_user, require_roles
from apps.api.auth.roles import AuthRole
from apps.api.config import load_settings
from apps.api.database import get_db
from apps.api.models import User
from apps.api.services.ai_report_service import generate_ai_report
from apps.api.services.cases_excel_service import generate_cases_excel
from apps.api.services.report_pdf_service import generate_report_pdf

router = APIRouter()

ALLOWED_ROLES = [AuthRole.FINANCE, AuthRole.ADMIN]


class ReportRequest(BaseModel):
    report_type: str = Field(
        "monthly",
        description="One of: monthly, casewise, exception, supplier",
    )
    date_from: Optional[date] = Field(None, description="Start of date range (inclusive)")
    date_to: Optional[date] = Field(None, description="End of date range (inclusive)")
    custom_instructions: Optional[str] = Field(
        None,
        max_length=1000,
        description="Optional natural-language instructions to tailor the report",
    )


class ReportResponse(BaseModel):
    report_md: str
    generated_at: str
    context_summary: dict


@router.post(
    "/generate",
    response_model=ReportResponse,
    summary="Generate an AI financial report from pre-fetched database data",
)
def generate_report(
    body: ReportRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Role check: Finance + Admin only
    require_roles(*ALLOWED_ROLES)(current_user)

    settings = load_settings()
    api_key = settings.openrouter_api_key
    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="OPENROUTER_API_KEY is not configured. Cannot generate AI reports.",
        )

    valid_types = {"monthly", "casewise", "exception", "supplier"}
    if body.report_type not in valid_types:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid report_type. Must be one of: {', '.join(sorted(valid_types))}",
        )

    result = generate_ai_report(
        db=db,
        report_type=body.report_type,
        date_from=body.date_from,
        date_to=body.date_to,
        custom_instructions=body.custom_instructions,
        api_key=api_key,
    )

    return ReportResponse(**result)


class ExportPdfRequest(BaseModel):
    report_md: str = Field(..., min_length=1)
    report_type: str = Field("monthly")
    generated_at: Optional[str] = Field(None)


@router.post(
    "/export-pdf",
    summary="Render an AI report markdown document as an MS-Word-style A4 PDF",
)
def export_report_pdf(
    body: ExportPdfRequest,
    current_user: User = Depends(get_current_user),
):
    require_roles(*ALLOWED_ROLES)(current_user)

    pdf_bytes = generate_report_pdf(
        report_md=body.report_md,
        report_type=body.report_type,
        generated_at=body.generated_at,
    )
    safe_type = "".join(c for c in body.report_type.lower() if c.isalnum() or c in ("-", "_")) or "report"
    filename = f"recorda-{safe_type}-report.pdf"
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


class ExportCasesExcelRequest(BaseModel):
    date_from: Optional[date] = Field(None, description="Start of date range (inclusive)")
    date_to: Optional[date] = Field(None, description="End of date range (inclusive)")
    status_filter: str = Field("all", description="all | success | matched | closed | exception | open")


@router.post(
    "/export-excel",
    summary="Export reconciliation cases register as a corporate .xlsx Excel workbook",
)
def export_cases_excel(
    body: ExportCasesExcelRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_roles(*ALLOWED_ROLES)(current_user)

    xlsx_bytes = generate_cases_excel(
        db=db,
        date_from=body.date_from,
        date_to=body.date_to,
        status_filter=body.status_filter,
        generated_by=current_user.email,
    )
    period_tag = (
        f"{body.date_from.strftime('%Y-%m')}"
        if body.date_from
        else "all-time"
    )
    safe_status = "".join(c for c in body.status_filter.lower() if c.isalnum()) or "all"
    filename = f"recorda-cases-{period_tag}-{safe_status}.xlsx"
    return Response(
        content=xlsx_bytes,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
