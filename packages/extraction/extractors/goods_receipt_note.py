"""Goods Receipt Note structured data extractor."""

from typing import Any, Dict, List

from packages.extraction.base import (
    BaseExtractor, ExtractionOutput, ExtractionWarning, FieldProvenance,
)
from packages.extraction.helpers import (
    page_lines,
    extract_doc_number, extract_po_reference, extract_supplier,
    extract_date, extract_line_items_table,
)
from packages.extraction.validation import validate_output


class GoodsReceiptNoteExtractor(BaseExtractor):

    @property
    def document_type(self) -> str:
        return "GOODS_RECEIPT_NOTE"

    def extract(self, pages: List[Dict[str, Any]]) -> ExtractionOutput:
        fields: Dict[str, Any] = {
            "grn_number":    None,
            "po_reference":  None,
            "dc_reference":  None,
            "supplier_name": None,
            "receipt_date":  None,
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

        # ── 1. GRN number ──────────────────────────────────────────────
        result = extract_doc_number(
            full, byline,
            same_line_patterns=[
                r"goods\s+receipt\s+(?:note\s+)?(?:no\.?|number|#)",
                r"receiving\s+report\s*(?:no\.?|number|#)",
                r"grn\s*(?:no\.?|number|#)",
            ],
            label_patterns=[
                r"document\s*no\.?", r"grn\s*no\.?",
                r"receipt\s*no\.?", r"number",
            ],
            fallback_standalone=r"\b(GRN[-\/][A-Za-z0-9][-A-Za-z0-9\-\/]{3,})\b",
        )
        if result:
            fields["grn_number"] = result[0]
            provenance["grn_number"] = FieldProvenance(
                "grn_number", result[0], result[2], result[1], 0.90, result[3]).to_dict()
        else:
            warnings.append(ExtractionWarning(
                "grn_number", "MISSING_IDENTIFIER",
                "GRN number could not be found.").to_dict())
            needs_review = True

        # ── 2. PO reference ────────────────────────────────────────────
        po = extract_po_reference(full, byline, exclude_id=fields.get("grn_number"))
        if po:
            fields["po_reference"] = po[0]
            provenance["po_reference"] = FieldProvenance(
                "po_reference", po[0], po[2], po[1], 0.85, po[3]).to_dict()

        # ── 3. DC reference ────────────────────────────────────────────
        dc = extract_doc_number(
            full, byline,
            same_line_patterns=[
                r"dc\s+ref(?:erence)?", r"challan\s+ref(?:erence)?",
                r"challan\s+(?:no\.?|number|#)?", r"dc\s*(?:no\.?|number|#)?",
            ],
            label_patterns=[r"dc\s*no\.?", r"challan\s*no\.?"],
            fallback_standalone=r"\b(DC[-\/][A-Za-z0-9][-A-Za-z0-9\-\/]{3,})\b",
        )
        if dc and dc[0] not in (fields.get("grn_number"), fields.get("po_reference")):
            fields["dc_reference"] = dc[0]
            provenance["dc_reference"] = FieldProvenance(
                "dc_reference", dc[0], dc[2], dc[1], 0.82, dc[3]).to_dict()

        # ── 4. Supplier name ───────────────────────────────────────────
        sup = extract_supplier(full, byline)
        if sup:
            fields["supplier_name"] = sup[0]
            provenance["supplier_name"] = FieldProvenance(
                "supplier_name", sup[0], sup[2], sup[1], 0.85, sup[3]).to_dict()

        # ── 5. Receipt date ────────────────────────────────────────────
        d = extract_date(full, byline, [
            r"receipt\s+date", r"received\s+date", r"grn\s+date",
            r"document\s+date", r"\bdate\b",
        ])
        if d:
            fields["receipt_date"] = d[0]
            provenance["receipt_date"] = FieldProvenance(
                "receipt_date", d[0], d[2], d[1], 0.90, "REGEX").to_dict()

        # ── 6. Line items ──────────────────────────────────────────────
        line_items = extract_line_items_table(
            full,
            ["ordered_quantity", "received_quantity", "rejected_quantity", "accepted_quantity"],
        )

        warnings = validate_output(self.document_type, fields, line_items)
        return ExtractionOutput(self.document_type, self.extractor_version,
                                fields, line_items, provenance, warnings, bool(warnings))
