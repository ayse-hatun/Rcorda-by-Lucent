"""Delivery Challan structured data extractor."""

from typing import Any, Dict, List

from packages.extraction.base import (
    BaseExtractor, ExtractionOutput, ExtractionWarning, FieldProvenance,
)
from packages.extraction.helpers import (
    page_lines,
    extract_doc_number, extract_po_reference, extract_supplier,
    extract_date, extract_currency, extract_line_items_table,
)
from packages.extraction.validation import validate_output


class DeliveryChallanExtractor(BaseExtractor):

    @property
    def document_type(self) -> str:
        return "DELIVERY_CHALLAN"

    def extract(self, pages: List[Dict[str, Any]]) -> ExtractionOutput:
        fields: Dict[str, Any] = {
            "dc_number":     None,
            "po_reference":  None,
            "supplier_name": None,
            "dispatch_date": None,
            "currency":      None,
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

        # ── 1. DC number ───────────────────────────────────────────────
        result = extract_doc_number(
            full, byline,
            same_line_patterns=[
                r"delivery\s+challan\s*(?:no\.?|number|#)",
                r"challan\s*(?:no\.?|number|#)",
                r"dc\s*(?:no\.?|number|#)",
                r"dispatch\s+note\s*(?:no\.?|number|#)",
            ],
            label_patterns=[
                r"document\s*no\.?", r"challan\s*no\.?",
                r"dc\s*no\.?", r"number",
            ],
            fallback_standalone=r"\b(DC[-\/][A-Za-z0-9][-A-Za-z0-9\-\/]{3,})\b",
        )
        if result:
            fields["dc_number"] = result[0]
            provenance["dc_number"] = FieldProvenance(
                "dc_number", result[0], result[2], result[1], 0.90, result[3]).to_dict()
        else:
            warnings.append(ExtractionWarning(
                "dc_number", "MISSING_IDENTIFIER",
                "Delivery challan number could not be found.").to_dict())
            needs_review = True

        # ── 2. PO reference ────────────────────────────────────────────
        po = extract_po_reference(full, byline, exclude_id=fields.get("dc_number"))
        if po:
            fields["po_reference"] = po[0]
            provenance["po_reference"] = FieldProvenance(
                "po_reference", po[0], po[2], po[1], 0.85, po[3]).to_dict()

        # ── 3. Supplier name ───────────────────────────────────────────
        sup = extract_supplier(full, byline)
        if sup:
            fields["supplier_name"] = sup[0]
            provenance["supplier_name"] = FieldProvenance(
                "supplier_name", sup[0], sup[2], sup[1], 0.85, sup[3]).to_dict()

        # ── 4. Dispatch date ───────────────────────────────────────────
        d = extract_date(full, byline, [
            r"dispatch\s+date", r"challan\s+date",
            r"document\s+date", r"\bdate\b",
        ])
        if d:
            fields["dispatch_date"] = d[0]
            provenance["dispatch_date"] = FieldProvenance(
                "dispatch_date", d[0], d[2], d[1], 0.90, "REGEX").to_dict()

        # ── 5. Currency (optional) ─────────────────────────────────────
        curr = extract_currency(full)
        if curr:
            fields["currency"] = curr[0]
            if curr[3]:
                warnings.append(ExtractionWarning(
                    "currency", "UNSUPPORTED_CURRENCY", curr[3]).to_dict())

        # ── 6. Line items ──────────────────────────────────────────────
        line_items = extract_line_items_table(full, ["dispatched_quantity"])

        warnings = validate_output(self.document_type, fields, line_items)
        return ExtractionOutput(self.document_type, self.extractor_version,
                                fields, line_items, provenance, warnings, bool(warnings))
