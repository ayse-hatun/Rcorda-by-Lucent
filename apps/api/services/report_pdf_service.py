"""MS-Word-style PDF generator for Markdown AI financial reports using ReportLab."""

from __future__ import annotations

import html
import io
import re
from datetime import datetime
from typing import Optional

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT, TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.pdfgen import canvas
from reportlab.platypus import (
    HRFlowable,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

# Palette matching clean executive / MS Word financial documents
INK = colors.HexColor("#0F1421")
SLATE = colors.HexColor("#334155")
MUTED = colors.HexColor("#64748B")
ACCENT = colors.HexColor("#2948EB")
BORDER = colors.HexColor("#CBD5E1")
HEADER_BG = colors.HexColor("#EEF2F6")
ZEBRA_BG = colors.HexColor("#F8FAFC")
CALLOUT_BG = colors.HexColor("#F1F5F9")
CODE_BG = colors.HexColor("#F4F6F8")


class _NumberedCanvas(canvas.Canvas):
    """Canvas that adds running header and 'Page X of Y' footer to every page."""

    def __init__(self, *args, report_title: str = "Financial Report", generated_label: str = "", **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_page_states = []
        self._report_title = report_title
        self._generated_label = generated_label

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        total_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self._draw_chrome(total_pages)
            super().showPage()
        super().save()

    def _draw_chrome(self, total_pages: int):
        page_w, page_h = A4
        margin_x = 0.75 * inch

        self.saveState()
        # Running header
        self.setFont("Helvetica-Bold", 8)
        self.setFillColor(MUTED)
        self.drawString(margin_x, page_h - 0.52 * inch, "RECORDA")
        self.setFont("Helvetica", 8)
        self.drawRightString(page_w - margin_x, page_h - 0.52 * inch, self._report_title.upper())
        self.setStrokeColor(BORDER)
        self.setLineWidth(0.5)
        self.line(margin_x, page_h - 0.58 * inch, page_w - margin_x, page_h - 0.58 * inch)

        # Running footer
        self.line(margin_x, 0.58 * inch, page_w - margin_x, 0.58 * inch)
        self.setFont("Helvetica", 8)
        self.setFillColor(MUTED)
        footer_left = f"Generated {self._generated_label}" if self._generated_label else "Recorda Financial Report"
        self.drawString(margin_x, 0.42 * inch, footer_left)
        self.drawRightString(page_w - margin_x, 0.42 * inch, f"Page {self._pageNumber} of {total_pages}")
        self.restoreState()


def _inline_md_to_rl(text: str) -> str:
    """Convert inline markdown (**bold**, *italic*, `code`) into ReportLab XML."""
    escaped = html.escape(text, quote=False)
    # Code spans first so bold/italic inside backticks aren't touched
    escaped = re.sub(
        r"`([^`]+?)`",
        r'<font name="Courier" size="8.5" color="#1E293B">\1</font>',
        escaped,
    )
    # Bold **...**
    escaped = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", escaped)
    # Italic *...*
    escaped = re.sub(r"(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)", r"<i>\1</i>", escaped)
    return escaped


def _build_styles():
    base = getSampleStyleSheet()
    return {
        "h1": ParagraphStyle(
            "ReportH1",
            parent=base["Heading1"],
            fontName="Helvetica-Bold",
            fontSize=17,
            leading=22,
            textColor=INK,
            spaceBefore=4,
            spaceAfter=8,
            keepWithNext=True,
        ),
        "h2": ParagraphStyle(
            "ReportH2",
            parent=base["Heading2"],
            fontName="Helvetica-Bold",
            fontSize=12.5,
            leading=16,
            textColor=INK,
            spaceBefore=14,
            spaceAfter=6,
            keepWithNext=True,
        ),
        "h3": ParagraphStyle(
            "ReportH3",
            parent=base["Heading3"],
            fontName="Helvetica-Bold",
            fontSize=10.5,
            leading=14,
            textColor=SLATE,
            spaceBefore=10,
            spaceAfter=4,
            keepWithNext=True,
        ),
        "body": ParagraphStyle(
            "ReportBody",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=9.5,
            leading=14,
            textColor=SLATE,
            spaceBefore=0,
            spaceAfter=5,
            alignment=TA_LEFT,
        ),
        "bullet": ParagraphStyle(
            "ReportBullet",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=9.5,
            leading=14,
            textColor=SLATE,
            leftIndent=16,
            firstLineIndent=-10,
            spaceBefore=1,
            spaceAfter=3,
        ),
        "callout": ParagraphStyle(
            "ReportCallout",
            parent=base["Normal"],
            fontName="Helvetica-Oblique",
            fontSize=9.5,
            leading=13.5,
            textColor=INK,
        ),
        "code": ParagraphStyle(
            "ReportCode",
            parent=base["Code"],
            fontName="Courier",
            fontSize=8,
            leading=11,
            textColor=INK,
        ),
        "th": ParagraphStyle(
            "ReportTH",
            parent=base["Normal"],
            fontName="Helvetica-Bold",
            fontSize=8.5,
            leading=11,
            textColor=INK,
            alignment=TA_LEFT,
        ),
        "td": ParagraphStyle(
            "ReportTD",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=8.5,
            leading=11.5,
            textColor=SLATE,
            alignment=TA_LEFT,
        ),
        "td_num": ParagraphStyle(
            "ReportTDNum",
            parent=base["Normal"],
            fontName="Helvetica",
            fontSize=8.5,
            leading=11.5,
            textColor=INK,
            alignment=TA_RIGHT,
        ),
    }


def _is_numeric_cell(text: str) -> bool:
    s = text.strip()
    if not s or s in ("N/A", "-", "—"):
        return False
    return bool(re.match(r"^(Rs\.?|PKR|\$|USD)?\s*-?[\d,]+(\.\d+)?%?$", s, re.IGNORECASE))


def _compute_col_widths(rows: list[list[str]], avail_width: float) -> list[float]:
    if not rows:
        return []
    num_cols = max(len(r) for r in rows)
    if num_cols == 0:
        return []

    # Estimate natural weight per column from cell text lengths (capped)
    weights = [8.0] * num_cols
    for r_idx, row in enumerate(rows):
        for c_idx in range(num_cols):
            val = row[c_idx].strip() if c_idx < len(row) else ""
            # Header words shouldn't be squished below ~8 chars
            w = max(len(val), 8 if r_idx == 0 else 4)
            weights[c_idx] = max(weights[c_idx], min(w, 34))

    total_weight = sum(weights) or 1.0
    min_col = max(38.0, avail_width * 0.08)
    widths = [max(min_col, (w / total_weight) * avail_width) for w in weights]

    # Normalize to exact avail_width
    scale = avail_width / sum(widths)
    return [w * scale for w in widths]


def _flush_table(table_rows: list[list[str]], styles: dict, avail_width: float) -> Optional[Table]:
    if not table_rows:
        return None

    # Filter out markdown separator row (|---|---|)
    cleaned: list[list[str]] = []
    for idx, row in enumerate(table_rows):
        if idx == 1 and all(re.match(r"^:?-{2,}:?$", c.strip()) for c in row if c.strip() != ""):
            continue
        cleaned.append(row)

    if not cleaned:
        return None

    num_cols = max(len(r) for r in cleaned)
    normalized = [r + [""] * (num_cols - len(r)) for r in cleaned]
    col_widths = _compute_col_widths(normalized, avail_width)

    data = []
    for r_idx, row in enumerate(normalized):
        cells = []
        for cell in row:
            txt = cell.strip()
            if r_idx == 0:
                cells.append(Paragraph(_inline_md_to_rl(txt), styles["th"]))
            else:
                style = styles["td_num"] if _is_numeric_cell(txt) else styles["td"]
                cells.append(Paragraph(_inline_md_to_rl(txt), style))
        data.append(cells)

    table = Table(data, colWidths=col_widths, repeatRows=1)
    style_cmds = [
        ("BACKGROUND", (0, 0), (-1, 0), HEADER_BG),
        ("TEXTCOLOR", (0, 0), (-1, 0), INK),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("GRID", (0, 0), (-1, -1), 0.5, BORDER),
        ("LINEBELOW", (0, 0), (-1, 0), 1.0, SLATE),
    ]
    for r_idx in range(1, len(data)):
        if r_idx % 2 == 0:
            style_cmds.append(("BACKGROUND", (0, r_idx), (-1, r_idx), ZEBRA_BG))

    table.setStyle(TableStyle(style_cmds))
    return table


def generate_report_pdf(
    report_md: str,
    report_type: str = "monthly",
    generated_at: Optional[str] = None,
) -> bytes:
    """Render Markdown financial report into an MS-Word-style A4 PDF."""
    buffer = io.BytesIO()
    page_w, _ = A4
    margin_x = 0.75 * inch
    margin_top = 0.85 * inch
    margin_bottom = 0.8 * inch
    avail_width = page_w - 2 * margin_x

    report_labels = {
        "monthly": "Monthly Financial Report",
        "casewise": "Case-wise Reconciliation Report",
        "exception": "Exception & Risk Analysis Report",
        "supplier": "Supplier Performance Report",
    }
    report_title = report_labels.get(report_type.lower(), f"{report_type.title()} Report")

    generated_label = ""
    if generated_at:
        try:
            dt = datetime.fromisoformat(generated_at.replace("Z", "+00:00"))
            generated_label = dt.strftime("%d %b %Y, %H:%M")
        except Exception:
            generated_label = generated_at
    if not generated_label:
        generated_label = datetime.now().strftime("%d %b %Y, %H:%M")

    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        leftMargin=margin_x,
        rightMargin=margin_x,
        topMargin=margin_top,
        bottomMargin=margin_bottom,
        title=report_title,
        author="Recorda",
    )

    styles = _build_styles()
    story = []

    lines = report_md.splitlines()
    table_rows: list[list[str]] = []
    in_table = False
    in_code = False
    code_lines: list[str] = []

    def close_table():
        nonlocal table_rows, in_table
        if in_table and table_rows:
            tbl = _flush_table(table_rows, styles, avail_width)
            if tbl is not None:
                story.append(Spacer(1, 4))
                story.append(tbl)
                story.append(Spacer(1, 8))
        table_rows = []
        in_table = False

    for line in lines:
        stripped = line.strip()

        if stripped.startswith("```"):
            if in_code:
                code_text = "<br/>".join(html.escape(c) for c in code_lines) or " "
                box = Table(
                    [[Paragraph(code_text, styles["code"])]],
                    colWidths=[avail_width],
                )
                box.setStyle(
                    TableStyle([
                        ("BACKGROUND", (0, 0), (-1, -1), CODE_BG),
                        ("BOX", (0, 0), (-1, -1), 0.5, BORDER),
                        ("TOPPADDING", (0, 0), (-1, -1), 6),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                        ("LEFTPADDING", (0, 0), (-1, -1), 8),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                    ])
                )
                story.append(Spacer(1, 4))
                story.append(box)
                story.append(Spacer(1, 6))
                code_lines = []
                in_code = False
            else:
                close_table()
                in_code = True
            continue

        if in_code:
            code_lines.append(line)
            continue

        if stripped.startswith("|") and stripped.endswith("|"):
            in_table = True
            cells = stripped[1:-1].split("|")
            table_rows.append(cells)
            continue
        elif in_table:
            close_table()

        if stripped.startswith("# "):
            story.append(Paragraph(_inline_md_to_rl(stripped[2:].strip()), styles["h1"]))
            story.append(HRFlowable(width="100%", thickness=1.2, color=ACCENT, spaceAfter=10))
        elif stripped.startswith("## "):
            story.append(Paragraph(_inline_md_to_rl(stripped[3:].strip()), styles["h2"]))
            story.append(HRFlowable(width="100%", thickness=0.5, color=BORDER, spaceAfter=4))
        elif stripped.startswith("### "):
            story.append(Paragraph(_inline_md_to_rl(stripped[4:].strip()), styles["h3"]))
        elif stripped.startswith("> "):
            callout = Table(
                [[Paragraph(_inline_md_to_rl(stripped[2:].strip()), styles["callout"])]],
                colWidths=[avail_width],
            )
            callout.setStyle(
                TableStyle([
                    ("BACKGROUND", (0, 0), (-1, -1), CALLOUT_BG),
                    ("LINEBEFORE", (0, 0), (0, -1), 3, ACCENT),
                    ("TOPPADDING", (0, 0), (-1, -1), 6),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                    ("LEFTPADDING", (0, 0), (-1, -1), 10),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 8),
                ])
            )
            story.append(Spacer(1, 3))
            story.append(callout)
            story.append(Spacer(1, 6))
        elif stripped.startswith("- ") or stripped.startswith("* "):
            story.append(Paragraph(f"•&nbsp;&nbsp;{_inline_md_to_rl(stripped[2:].strip())}", styles["bullet"]))
        elif re.match(r"^\d+\.\s+", stripped):
            m = re.match(r"^(\d+\.)\s+(.*)$", stripped)
            if m:
                story.append(
                    Paragraph(f"<b>{m.group(1)}</b>&nbsp;{_inline_md_to_rl(m.group(2).strip())}", styles["bullet"])
                )
        elif stripped in ("---", "***"):
            story.append(HRFlowable(width="100%", thickness=0.5, color=BORDER, spaceBefore=6, spaceAfter=6))
        elif stripped == "":
            story.append(Spacer(1, 4))
        else:
            story.append(Paragraph(_inline_md_to_rl(stripped), styles["body"]))

    close_table()

    if not story:
        story.append(Paragraph("No report content.", styles["body"]))

    doc.build(
        story,
        canvasmaker=lambda *args, **kwargs: _NumberedCanvas(
            *args,
            report_title=report_title,
            generated_label=generated_label,
            **kwargs,
        ),
    )
    return buffer.getvalue()
