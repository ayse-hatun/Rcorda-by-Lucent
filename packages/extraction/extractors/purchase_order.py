"""Purchase Order structured data extractor - uses shared extraction helpers."""

from typing import Any, Dict, List

from packages.extraction.base import (
    BaseExtractor, ExtractionOutput, ExtractionWarning, FieldProvenance,
)
from packages.extraction.helpers import (
    page_lines,
    extract_doc_number, extract_supplier, extract_date,
    extract_currency, extract_amount, extract_line_items_table,
)
from packages.extraction.validation import validate_output


class PurchaseOrderExtractor(BaseExtractor):

    @property
    def document_type(self) -> str:
        return "PURCHASE_ORDER"

    def extract(self, pages: List[Dict[str, Any]]) -> ExtractionOutput:
        fields: Dict[str, Any] = {
            "po_number":     None,
            "supplier_name": None,
            "po_date":       None,
            "currency":      "USD",
            "subtotal":      None,
            "freight":       None,
            "tax_amount":    None,
            "grand_total":   None,
        }
        line_items = []
        provenance: Dict[str, Any] = {}
        warnings:   List[Dict[str, Any]] = []
        needs_review = False

        if not pages:
            warnings.append(ExtractionWarning(
                "document", "EMPTY_OCR_INPUT", "No OCR pages.").to_dict())
            return ExtractionOutput(self.document_type, self.extractor_version,
                                    fields, line_items, provenance, warnings, True)

        full = [(p.get("page_number", 1), p.get("raw_text") or "",
                 p.get("text_blocks") or []) for p in pages]
        byline = [(pn, page_lines(raw)) for pn, raw, _ in full]

        # ── 1. PO number ───────────────────────────────────────────────
        result = extract_doc_number(
            full, byline,
            same_line_patterns=[
                r"purchase\s+order\s*(?:no\.?|number|#)",
                r"p\.?o\.?\s*(?:no\.?|number|#)",
                r"po\s*[#:]",
                r"order\s+no\.?",
                r"order\s+number",
            ],
            label_patterns=[
                r"document\s*no\.?",
                r"po\s*no\.?",
                r"purchase\s+order\s*no\.?",
                r"order\s*number",
                r"po\s*number",
                r"number",
            ],
            fallback_standalone=(
                r"\b((?:PO|P\.O\.|HV|IW|VO|IS|QF|QR|ORD)[-\/][A-Za-z0-9][-A-Za-z0-9\-\/]{3,})\b"
            ),
        )
        if result:
            fields["po_number"] = result[0]
            provenance["po_number"] = FieldProvenance(
                "po_number", result[0], result[2], result[1], 0.92, result[3]).to_dict()
        else:
            warnings.append(ExtractionWarning(
                "po_number", "MISSING_IDENTIFIER",
                "Purchase order number could not be found.").to_dict())
            needs_review = True

        # ── 2. Supplier name ───────────────────────────────────────────
        sup = extract_supplier(full, byline)
        if sup:
            fields["supplier_name"] = sup[0]
            provenance["supplier_name"] = FieldProvenance(
                "supplier_name", sup[0], sup[2], sup[1], 0.85, sup[3]).to_dict()

        # ── 3. PO date ─────────────────────────────────────────────────
        d = extract_date(full, byline, [
            r"po\s+date", r"order\s+date", r"document\s+date",
            r"date\s+of\s+order", r"issued\s+date", r"\bdate\b",
        ])
        if d:
            fields["po_date"] = d[0]
            provenance["po_date"] = FieldProvenance(
                "po_date", d[0], d[2], d[1], 0.90, "REGEX").to_dict()

        # ── 4. Currency ────────────────────────────────────────────────
        curr = extract_currency(full)
        if curr:
            fields["currency"] = curr[0]
            provenance["currency"] = FieldProvenance(
                "currency", curr[0], curr[2], curr[1], 0.90, "REGEX").to_dict()
            if curr[3]:
                warnings.append(ExtractionWarning(
                    "currency", "UNSUPPORTED_CURRENCY", curr[3], curr[2]).to_dict())
                needs_review = True

        # ── 5. Totals ──────────────────────────────────────────────────
        sub = extract_amount(full, byline, [r"\bsubtotal\b", r"\bsub-total\b", r"\bnet\s+amount\b"])
        freight = extract_amount(full, byline, [
            r"\bfreight\b", r"\bshipping\b", r"\bdelivery\s+charge\b",
        ])
        tax = extract_amount(full, byline,
                             [r"\bvat\b", r"\bsales\s+tax\b", r"\btotal\s+tax\b",
                              r"\bgst\b", r"\btax\b(?!\s+invoice)"],
                             skip_if_vat_number=True)
        tot = (
            extract_amount(full, byline, [r"\border\s+total\b"])
            or extract_amount(full, byline, [r"\bgrand\s+total\b"])
            or extract_amount(full, byline, [r"\btotal\s+amount\b", r"\btotal\s+due\b"])
            or extract_amount(full, byline, [
                r"(?<![A-Za-z])total(?![A-Za-z])"
                r"(?!\s*(?:tax|vat|gst|discount|disc\.?|items?|qty|quantity))"
            ])
        )

        if sub:
            fields["subtotal"] = str(sub[0])
            provenance["subtotal"] = FieldProvenance(
                "subtotal", str(sub[0]), sub[2], sub[1], 0.90, "REGEX").to_dict()
        if freight:
            fields["freight"] = str(freight[0])
            provenance["freight"] = FieldProvenance(
                "freight", str(freight[0]), freight[2], freight[1], 0.88, "REGEX").to_dict()
        if tax:
            fields["tax_amount"] = str(tax[0])
            provenance["tax_amount"] = FieldProvenance(
                "tax_amount", str(tax[0]), tax[2], tax[1], 0.88, "REGEX").to_dict()
        if tot:
            fields["grand_total"] = str(tot[0])
            provenance["grand_total"] = FieldProvenance(
                "grand_total", str(tot[0]), tot[2], tot[1], 0.90, "REGEX").to_dict()

        # ── 6. Line items ────────────────────────────────────────────────────
        line_items = extract_line_items_table(full, ["quantity", "unit_price", "line_total"])

        warnings = validate_output(self.document_type, fields, line_items)
        return ExtractionOutput(self.document_type, self.extractor_version,
                                fields, line_items, provenance, warnings, bool(warnings))
