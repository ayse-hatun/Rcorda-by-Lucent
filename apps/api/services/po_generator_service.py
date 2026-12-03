"""Vector PDF generation service for Purchase Orders using ReportLab."""

from __future__ import annotations

import io
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Dict, List, Optional

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import (
    HRFlowable,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)


def generate_po_pdf(
    po_number: str,
    supplier_name: str,
    order_date: Optional[date],
    currency: str,
    total_amount: Decimal,
    items: List[Dict[str, Any]],
    company_name: str = "Recorda Global Logistics Ltd.",
    company_address: str = "100 Industrial Parkway, Suite 400, Chicago, IL 60601",
    approved_by: Optional[str] = None,
    approved_at: Optional[datetime] = None,
) -> bytes:
    """Generate a clean, professional vector PDF for a Purchase Order."""
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=letter,
        rightMargin=36,
        leftMargin=36,
        topMargin=36,
        bottomMargin=36,
    )

    styles = getSampleStyleSheet()

    # Custom styles
    title_style = ParagraphStyle(
        "POTitle",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=20,
        leading=24,
        textColor=colors.HexColor("#0f172a"),
    )
    subtitle_style = ParagraphStyle(
        "POSubTitle",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9,
        leading=12,
        textColor=colors.HexColor("#64748b"),
    )
    h2_style = ParagraphStyle(
        "POH2",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=11,
        leading=14,
        textColor=colors.HexColor("#1e293b"),
    )
    normal_style = ParagraphStyle(
        "PONormal",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9,
        leading=12,
        textColor=colors.HexColor("#334155"),
    )
    table_cell = ParagraphStyle(
        "TableCell",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor("#1e293b"),
    )
    table_cell_bold = ParagraphStyle(
        "TableCellBold",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor("#0f172a"),
    )
    table_header = ParagraphStyle(
        "TableHeader",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=8.5,
        leading=11,
        textColor=colors.HexColor("#475569"),
    )

    story = []

    # 1. Header: Organization Info & Document Title
    header_data = [
        [
            Paragraph(f"<b>{company_name}</b><br/>{company_address}", subtitle_style),
            Paragraph("<b>PURCHASE ORDER</b>", title_style),
        ]
    ]
    header_table = Table(header_data, colWidths=[340, 200])
    header_table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("ALIGN", (1, 0), (1, 0), "RIGHT"),
            ]
        )
    )
    story.append(header_table)
    story.append(Spacer(1, 14))

    # Divider line
    story.append(
        HRFlowable(
            width="100%",
            thickness=1.5,
            color=colors.HexColor("#0284c7"),
            spaceBefore=0,
            spaceAfter=14,
        )
    )

    # 2. Metadata Block: PO Details & Vendor Details
    date_str = order_date.strftime("%Y-%m-%d") if order_date else datetime.now().strftime("%Y-%m-%d")
    approved_str = approved_at.strftime("%Y-%m-%d %H:%M") if approved_at else "Finance Approved"

    vendor_info = (
        f"<b>VENDOR / SUPPLIER:</b><br/>"
        f"<b>{supplier_name}</b><br/>"
        f"Authorized Procurement Partner"
    )

    order_info = (
        f"<b>PO Number:</b> {po_number}<br/>"
        f"<b>Order Date:</b> {date_str}<br/>"
        f"<b>Status:</b> APPROVED<br/>"
        f"<b>Approval:</b> {approved_str} ({approved_by or 'Finance'})"
    )

    meta_data = [
        [
            Paragraph(vendor_info, normal_style),
            Paragraph(order_info, normal_style),
        ]
    ]
    meta_table = Table(meta_data, colWidths=[300, 240])
    meta_table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f8fafc")),
                ("PADDING", (0, 0), (-1, -1), 8),
                ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
            ]
        )
    )
    story.append(meta_table)
    story.append(Spacer(1, 16))

    # 3. Line Items Table
    table_data = [
        [
            Paragraph("Item #", table_header),
            Paragraph("Code", table_header),
            Paragraph("Description", table_header),
            Paragraph("Qty", table_header),
            Paragraph("Unit", table_header),
            Paragraph(f"Unit Price ({currency})", table_header),
            Paragraph(f"Total ({currency})", table_header),
        ]
    ]

    for idx, item in enumerate(items, start=1):
        line_no = str(item.get("line_item_id") or idx)
        code = str(item.get("item_code") or "-")
        desc_text = str(item.get("description") or "Item")
        qty = Decimal(str(item.get("ordered_quantity", 0)))
        unit = str(item.get("unit") or "pcs")
        price = Decimal(str(item.get("unit_price", 0)))
        line_total = Decimal(str(item.get("total_price", qty * price)))

        table_data.append(
            [
                Paragraph(line_no, table_cell),
                Paragraph(code, table_cell),
                Paragraph(desc_text, table_cell),
                Paragraph(f"{qty:,.2f}", table_cell),
                Paragraph(unit, table_cell),
                Paragraph(f"{price:,.2f}", table_cell),
                Paragraph(f"{line_total:,.2f}", table_cell_bold),
            ]
        )

    # Table columns sizing (sums to ~540 points for letter with margins)
    item_table = Table(table_data, colWidths=[40, 55, 205, 50, 45, 75, 70])
    item_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f1f5f9")),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 6),
                ("ALIGN", (3, 0), (-1, -1), "RIGHT"),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#e2e8f0")),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
            ]
        )
    )
    story.append(item_table)
    story.append(Spacer(1, 14))

    # 4. Totals Block
    totals_data = [
        [
            Paragraph("<b>Total Amount:</b>", table_cell_bold),
            Paragraph(f"<b>{currency} {total_amount:,.2f}</b>", title_style),
        ]
    ]
    totals_table = Table(totals_data, colWidths=[380, 160])
    totals_table.setStyle(
        TableStyle(
            [
                ("ALIGN", (0, 0), (-1, -1), "RIGHT"),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("PADDING", (0, 0), (-1, -1), 8),
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f0fdf4")),
                ("BOX", (0, 0), (-1, -1), 1, colors.HexColor("#86efac")),
            ]
        )
    )
    story.append(totals_table)
    story.append(Spacer(1, 20))

    # 5. Terms & Authorization Footer
    footer_text = (
        "<b>Terms & Conditions:</b><br/>"
        "1. Goods must strictly match descriptions, specifications, and approved delivery schedules.<br/>"
        "2. Please reference this Purchase Order number on all Delivery Challans, GRNs, and Invoices.<br/>"
        "3. Three-way reconciliation is required for automated invoice payment clearance."
    )
    story.append(Paragraph(footer_text, subtitle_style))
    story.append(Spacer(1, 14))

    doc.build(story)
    return buffer.getvalue()
