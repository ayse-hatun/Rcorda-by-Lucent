"""Corporate Excel (.xlsx) export service for Recorda Reconciliation Cases.

Generates a formatted multi-sheet Excel workbook suitable for corporate finance
record-keeping, monthly audits, and archival without manual spreadsheet entry.
"""

from __future__ import annotations

import io
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional, Set

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from apps.api.models import (
    Case,
    Document,
    DocumentExtraction,
    DocumentVerification,
    PurchaseOrder,
    ReconciliationException,
    ReconciliationRun,
)

# Corporate palette (slate/navy header, subtle zebra rows, semantic status fills)
_NAVY_FILL = PatternFill("solid", fgColor="1E3A5F")
_SUBHEADER_FILL = PatternFill("solid", fgColor="EEF2F7")
_ZEBRA_FILL = PatternFill("solid", fgColor="F8FAFC")
_TOTAL_FILL = PatternFill("solid", fgColor="E2E8F0")

_STATUS_FILLS = {
    "MATCHED": PatternFill("solid", fgColor="DCFCE7"),
    "CLOSED": PatternFill("solid", fgColor="DCFCE7"),
    "PASS": PatternFill("solid", fgColor="DCFCE7"),
    "RESOLVED": PatternFill("solid", fgColor="DCFCE7"),
    "EXCEPTION": PatternFill("solid", fgColor="FEE2E2"),
    "FAIL": PatternFill("solid", fgColor="FEE2E2"),
    "CRITICAL": PatternFill("solid", fgColor="FEE2E2"),
    "OPEN": PatternFill("solid", fgColor="DBEAFE"),
    "WARNING": PatternFill("solid", fgColor="FEF3C7"),
}

_TITLE_FONT = Font(name="Calibri", size=15, bold=True, color="1E3A5F")
_SUBTITLE_FONT = Font(name="Calibri", size=10, italic=True, color="475569")
_HEADER_FONT = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
_BODY_FONT = Font(name="Calibri", size=10, color="0F172A")
_BOLD_FONT = Font(name="Calibri", size=10, bold=True, color="0F172A")

_THIN_BORDER = Border(
    left=Side(style="thin", color="CBD5E1"),
    right=Side(style="thin", color="CBD5E1"),
    top=Side(style="thin", color="CBD5E1"),
    bottom=Side(style="thin", color="CBD5E1"),
)

_REQUIRED_DOCS = ("PURCHASE_ORDER", "DELIVERY_CHALLAN", "GOODS_RECEIPT_NOTE", "SUPPLIER_INVOICE")
_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _safe_text(val: Any) -> str:
    """Sanitize string values against Excel formula injection."""
    if val is None:
        return ""
    s = str(val).strip()
    if s and s[0] in _FORMULA_PREFIXES:
        return "'" + s
    return s


def _num(val: Any) -> float:
    if val is None:
        return 0.0
    if isinstance(val, Decimal):
        return float(val)
    if isinstance(val, str):
        cleaned = val.replace(",", "").strip()
        for prefix in ("PKR", "USD", "RS.", "RS", "$"):
            if cleaned.upper().startswith(prefix):
                cleaned = cleaned[len(prefix):].strip()
        try:
            return float(cleaned)
        except (TypeError, ValueError):
            return 0.0
    try:
        return float(val)
    except (TypeError, ValueError):
        return 0.0


def load_doc_field_maps(
    db: Session, doc_ids: List[Any]
) -> tuple[Dict[Any, Dict[str, Any]], Dict[Any, Dict[str, Any]]]:
    """Batch-load latest DocumentVerification.verified_fields and DocumentExtraction.fields."""
    verified_by_doc: Dict[Any, Dict[str, Any]] = {}
    extraction_by_doc: Dict[Any, Dict[str, Any]] = {}
    if not doc_ids:
        return verified_by_doc, extraction_by_doc

    verifs = list(
        db.execute(
            select(DocumentVerification)
            .where(DocumentVerification.document_id.in_(doc_ids))
            .order_by(DocumentVerification.updated_at.asc())
        )
        .scalars()
        .all()
    )
    for v in verifs:
        if isinstance(v.verified_fields, dict):
            verified_by_doc[v.document_id] = v.verified_fields

    exts = list(
        db.execute(
            select(DocumentExtraction)
            .where(DocumentExtraction.document_id.in_(doc_ids))
            .order_by(DocumentExtraction.run_number.asc())
        )
        .scalars()
        .all()
    )
    for ex_row in exts:
        if isinstance(ex_row.fields, dict):
            extraction_by_doc[ex_row.document_id] = ex_row.fields

    return verified_by_doc, extraction_by_doc


def resolve_case_po_info(
    case: Case,
    po_by_case: Dict[Any, PurchaseOrder],
    po_by_number: Dict[str, PurchaseOrder],
    verified_by_doc: Dict[Any, Dict[str, Any]],
    extraction_by_doc: Dict[Any, Dict[str, Any]],
) -> tuple[str, str, float, str]:
    """Resolve (po_number, supplier_name, po_amount, currency) from PurchaseOrder or verified/extracted docs."""
    po = po_by_case.get(case.id) or (po_by_number.get(case.po_number) if case.po_number else None)
    po_number = (po.po_number if po else None) or case.po_number or ""
    supplier_name = po.supplier.name if (po and po.supplier) else ""
    po_amount = _num(po.total_amount) if po else 0.0
    currency = (po.currency if po and po.currency else "")

    docs = sorted(
        case.documents or [],
        key=lambda d: 0 if (d.document_type or "").upper() == "PURCHASE_ORDER" else 1 if (d.document_type or "").upper() == "SUPPLIER_INVOICE" else 2,
    )
    for d in docs:
        dtype = (d.document_type or "").upper()
        if dtype not in ("PURCHASE_ORDER", "SUPPLIER_INVOICE"):
            continue
        vf = verified_by_doc.get(d.id) or {}
        ef = extraction_by_doc.get(d.id) or {}
        edf = (d.extracted_data.fields if d.extracted_data and isinstance(d.extracted_data.fields, dict) else {})

        if not po_number:
            po_number = str(
                vf.get("po_number")
                or ef.get("po_number")
                or edf.get("po_number")
                or d.po_reference
                or (d.document_number if dtype == "PURCHASE_ORDER" else "")
                or ""
            ).strip()

        if not supplier_name:
            supplier_name = str(
                vf.get("supplier_name")
                or ef.get("supplier_name")
                or edf.get("supplier_name")
                or (d.supplier.name if d.supplier else "")
                or ""
            ).strip()

        if po_amount <= 0 and dtype == "PURCHASE_ORDER":
            for fields in (vf, ef, edf):
                raw_amt = fields.get("grand_total") or fields.get("total_amount") or fields.get("total")
                amt = _num(raw_amt)
                if amt > 0:
                    po_amount = amt
                    break

        if not currency:
            cur = vf.get("currency") or ef.get("currency") or edf.get("currency")
            if cur:
                currency = str(cur).strip().upper()

    # Final fallback for PO amount from Supplier Invoice if PO doc had no total
    if po_amount <= 0:
        for d in docs:
            if (d.document_type or "").upper() != "SUPPLIER_INVOICE":
                continue
            vf = verified_by_doc.get(d.id) or {}
            ef = extraction_by_doc.get(d.id) or {}
            edf = (d.extracted_data.fields if d.extracted_data and isinstance(d.extracted_data.fields, dict) else {})
            for fields in (vf, ef, edf):
                raw_amt = fields.get("grand_total") or fields.get("total_amount") or fields.get("total")
                amt = _num(raw_amt)
                if amt > 0:
                    po_amount = amt
                    break
            if po_amount > 0:
                break

    return po_number, supplier_name, po_amount, currency or "PKR"


def _fmt_dt(val: Optional[datetime]) -> str:
    if val is None:
        return ""
    if val.tzinfo is not None:
        val = val.astimezone(timezone.utc)
    return val.strftime("%Y-%m-%d %H:%M")


def _auto_fit_columns(ws, min_width: int = 10, max_width: int = 44) -> None:
    for col_idx in range(1, ws.max_column + 1):
        col_letter = get_column_letter(col_idx)
        longest = min_width
        for row in ws.iter_rows(min_col=col_idx, max_col=col_idx, values_only=True):
            cell_val = row[0]
            if cell_val is not None:
                text = str(cell_val)
                if text.startswith("="):
                    continue
                longest = max(longest, min(len(text) + 3, max_width))
        ws.column_dimensions[col_letter].width = longest


def generate_cases_excel(
    db: Session,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    status_filter: str = "all",
    generated_by: str = "finance@recorda.local",
) -> bytes:
    """Build a multi-sheet corporate .xlsx workbook of cases, POs, and exceptions."""
    case_q = (
        select(Case)
        .options(
            selectinload(Case.documents).selectinload(Document.supplier),
            selectinload(Case.documents).selectinload(Document.extracted_data),
            selectinload(Case.reconciliation_run).selectinload(ReconciliationRun.discrepancies),
        )
        .order_by(Case.created_at.desc())
    )
    if date_from:
        case_q = case_q.where(
            Case.created_at >= datetime(date_from.year, date_from.month, date_from.day, tzinfo=timezone.utc)
        )
    if date_to:
        end_dt = datetime(date_to.year, date_to.month, date_to.day, tzinfo=timezone.utc) + timedelta(days=1)
        case_q = case_q.where(Case.created_at < end_dt)

    all_cases = list(db.execute(case_q).scalars().all())

    norm_filter = (status_filter or "all").strip().lower()
    if norm_filter == "success":
        cases = [c for c in all_cases if c.status in ("MATCHED", "CLOSED")]
    elif norm_filter in ("open", "exception", "matched", "closed"):
        cases = [c for c in all_cases if c.status == norm_filter.upper()]
    else:
        cases = all_cases

    # Map POs by case_id and po_number for supplier & financial amount lookup (filtered to exported cases)
    case_ids = [c.id for c in cases]
    case_po_numbers = [c.po_number for c in cases if c.po_number]
    po_filters = []
    if case_ids:
        po_filters.append(PurchaseOrder.case_id.in_(case_ids))
    if case_po_numbers:
        po_filters.append(PurchaseOrder.po_number.in_(case_po_numbers))

    pos = (
        list(
            db.execute(
                select(PurchaseOrder)
                .options(selectinload(PurchaseOrder.supplier))
                .where(or_(*po_filters))
            )
            .scalars()
            .all()
        )
        if po_filters
        else []
    )
    po_by_case: Dict[Any, PurchaseOrder] = {po.case_id: po for po in pos if po.case_id}
    po_by_number: Dict[str, PurchaseOrder] = {po.po_number: po for po in pos if po.po_number}

    # Map verified_fields and extracted_fields by document_id for uploaded-PDF POs
    all_doc_ids = [d.id for c in cases for d in (c.documents or [])]
    verified_by_doc, extraction_by_doc = load_doc_field_maps(db, all_doc_ids)

    # Map exceptions by reconciliation_run_id
    run_ids: Set[Any] = {c.reconciliation_run_id for c in cases if c.reconciliation_run_id}
    exceptions_by_run: Dict[Any, List[ReconciliationException]] = {}
    filtered_exceptions: List[tuple[str, ReconciliationException]] = []
    if run_ids:
        excs = list(
            db.execute(
                select(ReconciliationException)
                .where(ReconciliationException.reconciliation_run_id.in_(run_ids))
                .order_by(ReconciliationException.created_at.desc())
            )
            .scalars()
            .all()
        )
        run_to_case = {c.reconciliation_run_id: c.case_number for c in cases if c.reconciliation_run_id}
        for ex in excs:
            exceptions_by_run.setdefault(ex.reconciliation_run_id, []).append(ex)
            filtered_exceptions.append((run_to_case.get(ex.reconciliation_run_id, ""), ex))

    wb = Workbook()

    # ------------------------------------------------------------------
    # Sheet 1: Executive Summary
    # ------------------------------------------------------------------
    ws_sum = wb.active
    ws_sum.title = "Executive Summary"
    ws_sum.views.sheetView[0].showGridLines = True

    period_label = (
        f"{date_from.isoformat()} to {date_to.isoformat()}"
        if date_from and date_to
        else f"From {date_from.isoformat()}"
        if date_from
        else f"Through {date_to.isoformat()}"
        if date_to
        else "All Time"
    )
    filter_label = {
        "all": "All Cases",
        "success": "Success Only (Matched & Closed)",
        "matched": "Matched Only",
        "closed": "Closed Only",
        "exception": "Exceptions Only",
        "open": "Open Only",
    }.get(norm_filter, norm_filter.upper())

    ws_sum["A1"] = "RECORDA — CORPORATE CASE RECONCILIATION REGISTER"
    ws_sum["A1"].font = _TITLE_FONT
    ws_sum["A2"] = f"Period: {period_label}  |  Filter: {filter_label}  |  Generated: {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}  |  By: {_safe_text(generated_by)}"
    ws_sum["A2"].font = _SUBTITLE_FONT

    total_po_value = 0.0
    for c in cases:
        _, _, case_po_amt, _ = resolve_case_po_info(
            c, po_by_case, po_by_number, verified_by_doc, extraction_by_doc
        )
        total_po_value += case_po_amt

    matched_count = sum(1 for c in cases if c.status == "MATCHED")
    closed_count = sum(1 for c in cases if c.status == "CLOSED")
    open_count = sum(1 for c in cases if c.status == "OPEN")
    exc_count = sum(1 for c in cases if c.status == "EXCEPTION")
    open_exc_items = [ex for _, ex in filtered_exceptions if ex.status == "OPEN"]
    open_risk_total = sum(_num(ex.financial_impact) for ex in open_exc_items)

    kpi_rows = [
        ("Total Cases Exported", len(cases), "#,##0"),
        ("Successful Cases (Matched + Closed)", matched_count + closed_count, "#,##0"),
        ("  — Matched Cases", matched_count, "#,##0"),
        ("  — Closed Cases", closed_count, "#,##0"),
        ("Exception Cases", exc_count, "#,##0"),
        ("Open / In-Progress Cases", open_count, "#,##0"),
        ("Total PO Value (PKR)", total_po_value, "#,##0.00"),
        ("Open Exceptions Count", len(open_exc_items), "#,##0"),
        ("Open Financial Exposure (PKR)", open_risk_total, "#,##0.00"),
    ]

    ws_sum.cell(row=4, column=1, value="Metric").font = _HEADER_FONT
    ws_sum.cell(row=4, column=1).fill = _NAVY_FILL
    ws_sum.cell(row=4, column=1).border = _THIN_BORDER
    ws_sum.cell(row=4, column=2, value="Value").font = _HEADER_FONT
    ws_sum.cell(row=4, column=2).fill = _NAVY_FILL
    ws_sum.cell(row=4, column=2).border = _THIN_BORDER
    ws_sum.cell(row=4, column=2).alignment = Alignment(horizontal="right")

    for idx, (label, val, num_fmt) in enumerate(kpi_rows, start=5):
        c1 = ws_sum.cell(row=idx, column=1, value=label)
        c2 = ws_sum.cell(row=idx, column=2, value=val)
        c1.font = _BOLD_FONT if not label.startswith("  ") else _BODY_FONT
        c2.font = _BOLD_FONT
        c2.number_format = num_fmt
        c2.alignment = Alignment(horizontal="right")
        c1.border = _THIN_BORDER
        c2.border = _THIN_BORDER
        if idx % 2 == 1:
            c1.fill = _ZEBRA_FILL
            c2.fill = _ZEBRA_FILL

    ws_sum.column_dimensions["A"].width = 40
    ws_sum.column_dimensions["B"].width = 22

    # ------------------------------------------------------------------
    # Sheet 2: Cases Register (Main corporate sheet)
    # ------------------------------------------------------------------
    ws_cases = wb.create_sheet("Cases Register")
    ws_cases.freeze_panes = "A2"

    case_headers = [
        "Case Number",
        "Case Name",
        "PO Number",
        "Supplier",
        "Case Status",
        "PO Amount",
        "Currency",
        "Created At (UTC)",
        "Updated At (UTC)",
        "Closed At (UTC)",
        "Close Mode",
        "Closed By",
        "Close Reason",
        "Docs Uploaded",
        "PO Doc",
        "DC Doc",
        "GRN Doc",
        "Invoice Doc",
        "Missing Docs",
        "Recon Status",
        "Discrepancies",
        "Open Exceptions",
        "Created By",
    ]

    for col_idx, h in enumerate(case_headers, start=1):
        cell = ws_cases.cell(row=1, column=col_idx, value=h)
        cell.font = _HEADER_FONT
        cell.fill = _NAVY_FILL
        cell.border = _THIN_BORDER
        cell.alignment = Alignment(horizontal="center" if col_idx in (5, 6, 7, 14, 15, 16, 17, 18, 20, 21, 22) else "left", vertical="center")
    ws_cases.row_dimensions[1].height = 24

    for row_idx, c in enumerate(cases, start=2):
        resolved_po_number, supplier_name, po_amount, currency = resolve_case_po_info(
            c, po_by_case, po_by_number, verified_by_doc, extraction_by_doc
        )

        doc_types = {d.document_type.upper() for d in c.documents if d.document_type}
        missing = [dt for dt in _REQUIRED_DOCS if dt not in doc_types]
        recon = c.reconciliation_run
        run_excs = exceptions_by_run.get(c.reconciliation_run_id, [])
        open_exc_cnt = sum(1 for e in run_excs if e.status == "OPEN")
        disc_cnt = len(recon.discrepancies) if recon and recon.discrepancies is not None else 0

        row_values = [
            _safe_text(c.case_number),
            _safe_text(c.name),
            _safe_text(resolved_po_number),
            _safe_text(supplier_name),
            _safe_text(c.status),
            po_amount,
            _safe_text(currency),
            _fmt_dt(c.created_at),
            _fmt_dt(c.updated_at),
            _fmt_dt(c.closed_at),
            _safe_text(c.close_mode or ""),
            _safe_text(c.closed_by or ""),
            _safe_text(c.close_reason or ""),
            len(c.documents),
            "Yes" if "PURCHASE_ORDER" in doc_types else "No",
            "Yes" if "DELIVERY_CHALLAN" in doc_types else "No",
            "Yes" if "GOODS_RECEIPT_NOTE" in doc_types else "No",
            "Yes" if "SUPPLIER_INVOICE" in doc_types else "No",
            ", ".join(missing) if missing else "None",
            _safe_text(recon.status if recon else "NOT_RUN"),
            disc_cnt,
            open_exc_cnt,
            _safe_text(c.created_by),
        ]

        is_zebra = row_idx % 2 == 1
        for col_idx, val in enumerate(row_values, start=1):
            cell = ws_cases.cell(row=row_idx, column=col_idx, value=val)
            cell.font = _BODY_FONT
            cell.border = _THIN_BORDER
            if is_zebra:
                cell.fill = _ZEBRA_FILL

            if col_idx == 6:  # PO Amount
                cell.number_format = "#,##0.00"
                cell.alignment = Alignment(horizontal="right")
            elif col_idx in (14, 21, 22):
                cell.number_format = "#,##0"
                cell.alignment = Alignment(horizontal="right")
            elif col_idx in (5, 7, 15, 16, 17, 18, 20):
                cell.alignment = Alignment(horizontal="center")

            if col_idx == 5 and c.status in _STATUS_FILLS:
                cell.fill = _STATUS_FILLS[c.status]
                cell.font = _BOLD_FONT
            if col_idx == 20 and recon and recon.status in _STATUS_FILLS:
                cell.fill = _STATUS_FILLS[recon.status]

    if cases:
        last_data_row = len(cases) + 1
        total_row = last_data_row + 1
        ws_cases.cell(row=total_row, column=1, value="TOTAL").font = _BOLD_FONT
        for col_idx in range(1, len(case_headers) + 1):
            tcell = ws_cases.cell(row=total_row, column=col_idx)
            tcell.fill = _TOTAL_FILL
            tcell.border = _THIN_BORDER
            tcell.font = _BOLD_FONT
        amt_cell = ws_cases.cell(row=total_row, column=6, value=f"=SUM(F2:F{last_data_row})")
        amt_cell.number_format = "#,##0.00"
        amt_cell.alignment = Alignment(horizontal="right")
        for sum_col, col_ltr in ((14, "N"), (21, "U"), (22, "V")):
            sc = ws_cases.cell(row=total_row, column=sum_col, value=f"=SUM({col_ltr}2:{col_ltr}{last_data_row})")
            sc.number_format = "#,##0"
            sc.alignment = Alignment(horizontal="right")

    ws_cases.auto_filter.ref = f"A1:{get_column_letter(len(case_headers))}{max(len(cases) + 1, 1)}"
    _auto_fit_columns(ws_cases)

    # ------------------------------------------------------------------
    # Sheet 3: Exceptions Detail
    # ------------------------------------------------------------------
    ws_exc = wb.create_sheet("Exceptions Detail")
    ws_exc.freeze_panes = "A2"

    exc_headers = [
        "Case Number",
        "PO Reference",
        "Supplier",
        "Exception Type",
        "Severity",
        "Status",
        "Financial Impact",
        "Currency",
        "Item Code",
        "Description",
        "Created At (UTC)",
        "Resolved By",
        "Resolved At (UTC)",
        "Resolution Notes",
    ]
    for col_idx, h in enumerate(exc_headers, start=1):
        cell = ws_exc.cell(row=1, column=col_idx, value=h)
        cell.font = _HEADER_FONT
        cell.fill = _NAVY_FILL
        cell.border = _THIN_BORDER
    ws_exc.row_dimensions[1].height = 24

    for row_idx, (case_num, ex) in enumerate(filtered_exceptions, start=2):
        vals = [
            _safe_text(case_num),
            _safe_text(ex.po_reference or ""),
            _safe_text(ex.supplier_name or ""),
            _safe_text(ex.exception_type),
            _safe_text(ex.severity),
            _safe_text(ex.status),
            _num(ex.financial_impact),
            _safe_text(ex.currency),
            _safe_text(ex.item_code or ""),
            _safe_text(ex.description),
            _fmt_dt(ex.created_at),
            _safe_text(ex.resolved_by or ""),
            _fmt_dt(ex.resolved_at),
            _safe_text(ex.resolution_notes or ""),
        ]
        for col_idx, val in enumerate(vals, start=1):
            cell = ws_exc.cell(row=row_idx, column=col_idx, value=val)
            cell.font = _BODY_FONT
            cell.border = _THIN_BORDER
            if row_idx % 2 == 1:
                cell.fill = _ZEBRA_FILL
            if col_idx == 7:
                cell.number_format = "#,##0.00"
                cell.alignment = Alignment(horizontal="right")
            if col_idx in (5, 6) and val in _STATUS_FILLS:
                cell.fill = _STATUS_FILLS[val]
                cell.font = _BOLD_FONT

    ws_exc.auto_filter.ref = f"A1:{get_column_letter(len(exc_headers))}{max(len(filtered_exceptions) + 1, 1)}"
    _auto_fit_columns(ws_exc)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
