"""AI Report Service — compiles all report data from DB and calls OpenRouter.

No external data calls from AI — all data is pre-fetched here in Python,
serialised into a context dict, embedded in the prompt, then sent to OpenRouter.
The AI returns a markdown report which is returned as-is to the caller.
"""

from __future__ import annotations

import json
import logging
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from apps.api.models import (
    Case,
    PurchaseOrder,
    ReconciliationRun,
    ReconciliationDiscrepancy,
    ReconciliationException,
    Document,
    Supplier,
)
from apps.api.services.cases_excel_service import load_doc_field_maps, resolve_case_po_info

logger = logging.getLogger(__name__)

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"

# Capable models tried in order
_MODELS = [
    "google/gemini-flash-1.5",
    "anthropic/claude-3-haiku",
    "openai/gpt-4o-mini",
    "particle-ai/particle-1:free",
    "openrouter/free",
]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _safe(val: Any) -> Any:
    """Make a value JSON-serialisable."""
    if isinstance(val, Decimal):
        return float(val)
    if isinstance(val, (datetime, date)):
        return val.isoformat()
    return val


def _ser(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {k: _ser(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_ser(i) for i in obj]
    return _safe(obj)


# ---------------------------------------------------------------------------
# Data collection — all from DB, zero external calls
# ---------------------------------------------------------------------------

def build_report_context(
    db: Session,
    date_from: Optional[date],
    date_to: Optional[date],
    report_type: str,
) -> Dict[str, Any]:
    """
    Queries the database and returns a fully-serialisable context dict.
    Every piece of data the AI will use comes from here.
    """

    # --- Cases ---
    case_q = select(Case).options(
        selectinload(Case.documents).selectinload(Document.supplier),
        selectinload(Case.documents).selectinload(Document.extracted_data),
        selectinload(Case.reconciliation_run),
    )
    if date_from:
        case_q = case_q.where(Case.created_at >= datetime(date_from.year, date_from.month, date_from.day, tzinfo=timezone.utc))
    if date_to:
        from datetime import timedelta
        end = datetime(date_to.year, date_to.month, date_to.day, tzinfo=timezone.utc) + timedelta(days=1)
        case_q = case_q.where(Case.created_at < end)
    cases = db.execute(case_q).scalars().all()

    cases_data: List[Dict] = []
    for c in cases:
        doc_types = {d.document_type for d in c.documents if d.document_type}
        required = {"PURCHASE_ORDER", "SUPPLIER_INVOICE", "DELIVERY_CHALLAN", "GOODS_RECEIPT_NOTE"}
        recon = c.reconciliation_run
        cases_data.append({
            "case_number": c.case_number,
            "name": c.name,
            "po_number": c.po_number,
            "status": c.status,
            "created_at": _safe(c.created_at),
            "updated_at": _safe(c.updated_at),
            "closed_at": _safe(c.closed_at),
            "close_mode": c.close_mode,
            "documents_uploaded": sorted(doc_types),
            "documents_missing": sorted(required - doc_types),
            "document_count": len(c.documents),
            "reconciliation": {
                "status": recon.status if recon else None,
                "discrepancy_count": len(recon.discrepancies) if recon else 0,
                "summary": recon.summary if recon else None,
            } if recon else None,
        })

    # --- Purchase Orders ---
    po_q = select(PurchaseOrder).options(selectinload(PurchaseOrder.supplier), selectinload(PurchaseOrder.items))
    if date_from:
        po_q = po_q.where(PurchaseOrder.created_at >= datetime(date_from.year, date_from.month, date_from.day, tzinfo=timezone.utc))
    if date_to:
        from datetime import timedelta
        end = datetime(date_to.year, date_to.month, date_to.day, tzinfo=timezone.utc) + timedelta(days=1)
        po_q = po_q.where(PurchaseOrder.created_at < end)
    pos = db.execute(po_q).scalars().all()

    pos_data: List[Dict] = []
    for po in pos:
        pos_data.append({
            "po_number": po.po_number,
            "supplier": po.supplier.name if po.supplier else None,
            "supplier_code": po.supplier.code if po.supplier else None,
            "total_amount": _safe(po.total_amount),
            "currency": po.currency,
            "status": po.status,
            "order_date": _safe(po.order_date),
            "approved_by": po.approved_by,
            "approved_at": _safe(po.approved_at),
            "created_by": po.created_by,
            "line_items": len(po.items),
        })

    # Include uploaded-PDF POs attached to Cases that don't have a PurchaseOrder table row
    seen_case_ids = {po.case_id for po in pos if po.case_id}
    seen_po_numbers = {po.po_number for po in pos if po.po_number}
    all_doc_ids = [d.id for c in cases for d in (c.documents or [])]
    verified_by_doc, extraction_by_doc = load_doc_field_maps(db, all_doc_ids)
    extra_pos: List[Dict[str, Any]] = []
    for c in cases:
        if c.id in seen_case_ids or (c.po_number and c.po_number in seen_po_numbers):
            continue
        has_po_doc = any((d.document_type or "").upper() == "PURCHASE_ORDER" for d in (c.documents or []))
        if not has_po_doc and not c.po_number:
            continue
        po_num, supp_name, po_amt, po_cur = resolve_case_po_info(
            c, {}, {}, verified_by_doc, extraction_by_doc
        )
        if not po_num and po_amt <= 0:
            continue
        if po_num:
            seen_po_numbers.add(po_num)
        entry = {
            "po_number": po_num or c.case_number,
            "supplier": supp_name or None,
            "supplier_code": None,
            "total_amount": po_amt,
            "currency": po_cur,
            "status": "UPLOADED_PDF",
            "order_date": None,
            "approved_by": None,
            "approved_at": None,
            "created_by": c.created_by,
            "line_items": 0,
        }
        pos_data.append(entry)
        extra_pos.append(entry)

    # --- Reconciliation Exceptions ---
    exc_q = select(ReconciliationException)
    exceptions_data: List[Dict] = []
    exceptions = db.execute(exc_q).scalars().all()
    for ex in exceptions:
        exceptions_data.append({
            "type": ex.exception_type,
            "severity": ex.severity,
            "status": ex.status,
            "financial_impact": _safe(ex.financial_impact),
            "currency": ex.currency,
            "po_reference": ex.po_reference,
            "supplier_name": ex.supplier_name,
            "created_at": _safe(ex.created_at),
            "resolved_at": _safe(ex.resolved_at),
            "description": ex.description,
        })

    # --- Supplier summary ---
    suppliers = db.execute(select(Supplier)).scalars().all()
    supplier_map: Dict[str, Dict] = {}
    for s in suppliers:
        supplier_map[s.name] = {"name": s.name, "code": s.code, "po_count": 0, "total_value": 0.0, "exception_count": 0}
    for po in pos:
        name = po.supplier.name if po.supplier else "Unknown"
        if name not in supplier_map:
            supplier_map[name] = {"name": name, "code": None, "po_count": 0, "total_value": 0.0, "exception_count": 0}
        supplier_map[name]["po_count"] += 1
        supplier_map[name]["total_value"] += float(po.total_amount or 0)
    for ep in extra_pos:
        name = ep.get("supplier") or "Unknown"
        if name not in supplier_map:
            supplier_map[name] = {"name": name, "code": None, "po_count": 0, "total_value": 0.0, "exception_count": 0}
        supplier_map[name]["po_count"] += 1
        supplier_map[name]["total_value"] += float(ep.get("total_amount") or 0)
    for ex in exceptions:
        name = ex.supplier_name or "Unknown"
        if name in supplier_map:
            supplier_map[name]["exception_count"] += 1

    # --- Aggregate metrics ---
    total_po_value = sum(float(p.total_amount or 0) for p in pos) + sum(float(ep.get("total_amount") or 0) for ep in extra_pos)
    open_exceptions = sum(1 for e in exceptions if e.status == "OPEN")
    resolved_exceptions = sum(1 for e in exceptions if e.status != "OPEN")
    matched_cases = sum(1 for c in cases if c.status == "MATCHED")
    exception_cases = sum(1 for c in cases if c.status == "EXCEPTION")
    open_cases = sum(1 for c in cases if c.status == "OPEN")
    closed_cases = sum(1 for c in cases if c.status == "CLOSED")

    return {
        "meta": {
            "report_type": report_type,
            "date_from": date_from.isoformat() if date_from else None,
            "date_to": date_to.isoformat() if date_to else None,
            "generated_at": datetime.now(timezone.utc).isoformat(),
        },
        "summary_metrics": {
            "total_cases": len(cases),
            "open_cases": open_cases,
            "matched_cases": matched_cases,
            "exception_cases": exception_cases,
            "closed_cases": closed_cases,
            "total_purchase_orders": len(pos_data),
            "total_po_value": total_po_value,
            "total_exceptions": len(exceptions),
            "open_exceptions": open_exceptions,
            "resolved_exceptions": resolved_exceptions,
        },
        "cases": cases_data,
        "purchase_orders": pos_data,
        "reconciliation_exceptions": exceptions_data,
        "supplier_summary": list(supplier_map.values()),
    }


# ---------------------------------------------------------------------------
# AI call — single function, no streaming, returns markdown string
# ---------------------------------------------------------------------------

def _build_prompt(context: Dict, report_type: str, custom_instructions: Optional[str]) -> str:
    type_guidance = {
        "monthly": (
            "Generate a comprehensive MONTHLY FINANCIAL REPORT. "
            "Include: executive summary, monthly KPI table, case status breakdown, "
            "PO approval performance, exception analysis by type and severity, "
            "supplier performance rankings, and actionable recommendations."
        ),
        "casewise": (
            "Generate a detailed CASE-WISE REPORT with a section per case. "
            "For each case include: case number, PO reference, status, documents uploaded vs missing, "
            "reconciliation outcome, discrepancy count, and next actions needed."
        ),
        "exception": (
            "Generate an EXCEPTION ANALYSIS REPORT. "
            "Focus on: open vs resolved exceptions, breakdown by type and severity, "
            "financial exposure (total amount at risk), exceptions by supplier, "
            "aging analysis, and resolution recommendations."
        ),
        "supplier": (
            "Generate a SUPPLIER PERFORMANCE REPORT. "
            "For each supplier: PO count, total value, exception count, compliance rate, "
            "and a performance rating. Include a ranked summary table."
        ),
    }.get(report_type, "Generate a comprehensive financial report.")

    context_json = json.dumps(_ser(context), indent=2)

    prompt = f"""You are a senior financial analyst for a procurement reconciliation system called Recorda.

Your task: {type_guidance}

Here is the complete, pre-fetched data from the database for the requested period:

<DATA_CONTEXT>
{context_json}
</DATA_CONTEXT>

Instructions:
- Use ONLY the data provided above. Do NOT invent or assume any numbers.
- Format the report in clean Markdown with headers (##, ###), tables (|col|col|), and bullet points.
- Start with a title: # [Report Type] Report — [date range]
- Include an executive summary section first.
- Use currency symbols matching each record's currency field: format PKR amounts as 'Rs.' or 'PKR' (e.g., Rs. 50,000.00), and USD amounts as '$'.
- If the dataset is empty (no cases, POs, or exceptions), say so clearly and explain what the report would show when data exists.
- End with a "## Recommendations" section with 3-5 actionable items.
{f"Additional instructions from user: {custom_instructions}" if custom_instructions else ""}

Output ONLY the markdown report. No preamble, no explanation outside the report.
"""
    return prompt


def generate_ai_report(
    db: Session,
    report_type: str,
    date_from: Optional[date],
    date_to: Optional[date],
    custom_instructions: Optional[str],
    api_key: str,
) -> Dict[str, Any]:
    """
    Main entry point.
    1. Collect all data from DB (no AI involvement).
    2. Build prompt with data embedded.
    3. Call OpenRouter — AI generates markdown from the data.
    4. Return {report_md, context_summary, generated_at}.
    """
    import httpx

    # Step 1: gather all data
    context = build_report_context(db, date_from, date_to, report_type)

    # Step 2: build prompt
    prompt = _build_prompt(context, report_type, custom_instructions)

    # Step 3: call AI
    report_md: Optional[str] = None
    last_error: str = ""

    for model in _MODELS:
        try:
            resp = httpx.post(
                OPENROUTER_URL,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                    "HTTP-Referer": "https://recorda.app",
                    "X-Title": "Recorda Finance Reports",
                },
                json={
                    "model": model,
                    "messages": [
                        {
                            "role": "system",
                            "content": "You are a financial analyst. Output only clean Markdown. No commentary outside the report.",
                        },
                        {"role": "user", "content": prompt},
                    ],
                    "temperature": 0.3,
                    "max_tokens": 4096,
                },
                timeout=90.0,
            )
            if resp.status_code == 200:
                data = resp.json()
                content = data.get("choices", [{}])[0].get("message", {}).get("content", "")
                if content and len(content) > 100:
                    report_md = content
                    logger.info("AI report generated with model %s (%d chars)", model, len(content))
                    break
                else:
                    last_error = f"Model {model} returned empty content"
                    logger.warning(last_error)
            else:
                last_error = f"Model {model} HTTP {resp.status_code}: {resp.text[:200]}"
                logger.warning(last_error)
        except Exception as exc:
            last_error = f"Model {model} error: {exc}"
            logger.warning(last_error)

    if not report_md:
        # Fallback: return a structured placeholder so the UI still works
        m = context["summary_metrics"]
        report_md = f"""# {report_type.capitalize()} Report — {date_from or "all time"} to {date_to or "today"}

> ⚠️ AI generation failed ({last_error}). Showing raw data summary instead.

## Summary Metrics

| Metric | Value |
|---|---|
| Total Cases | {m['total_cases']} |
| Open Cases | {m['open_cases']} |
| Matched Cases | {m['matched_cases']} |
| Exception Cases | {m['exception_cases']} |
| Total POs | {m['total_purchase_orders']} |
| Total PO Value | {m['total_po_value']:,.2f} |
| Open Exceptions | {m['open_exceptions']} |

## Recommendations
- Review AI configuration (OPENROUTER_API_KEY) to enable full report generation.
"""

    return {
        "report_md": report_md,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "context_summary": {
            "cases_analyzed": len(context["cases"]),
            "pos_analyzed": len(context["purchase_orders"]),
            "exceptions_analyzed": len(context["reconciliation_exceptions"]),
            "total_po_value": context["summary_metrics"]["total_po_value"],
            "date_from": context["meta"]["date_from"],
            "date_to": context["meta"]["date_to"],
        },
    }
