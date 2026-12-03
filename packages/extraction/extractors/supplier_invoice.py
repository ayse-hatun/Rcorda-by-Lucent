"""Supplier Invoice structured data extractor - uses shared extraction helpers."""

from typing import Any, Dict, List

from packages.extraction.base import (
    BaseExtractor, ExtractionOutput, ExtractionWarning, FieldProvenance,
)
from packages.extraction.helpers import (
    clean, page_lines,
    extract_doc_number, extract_po_reference, extract_supplier,
    extract_date, extract_currency, extract_amount,
    extract_line_items_table,
)
from packages.extraction.validation import validate_output


class SupplierInvoiceExtractor(BaseExtractor):

    @property
    def document_type(self) -> str:
        return "SUPPLIER_INVOICE"

    def extract(self, pages: List[Dict[str, Any]]) -> ExtractionOutput:
        fields: Dict[str, Any] = {
            "invoice_number": None,
            "po_reference":   None,
            "supplier_name":  None,
            "invoice_date":   None,
            "due_date":       None,
            "currency":       "USD",
            "subtotal":       None,
            "freight":        None,
            "tax_amount":     None,
            "grand_total":    None,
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

        # ── 1. Invoice number ──────────────────────────────────────────
        result = extract_doc_number(
            full, byline,
            same_line_patterns=[
                r"tax\s+invoice\s*(?:no\.?|number|#)",
                r"commercial\s+invoice\s*(?:no\.?|number|#)",
                r"invoice\s*(?:no\.?|number|#)",
                r"inv\s*(?:no\.?|number|#)",
                r"invoice\s*:\s*",
            ],
            label_patterns=[
                r"document\s*no\.?",
                r"invoice\s*no\.?",
                r"invoice\s*number",
                r"number",          # bare "NUMBER" label common on these invoices
                r"inv\s*#",
            ],
            fallback_standalone=(
                r"\b(INV[-\/]?[A-Za-z0-9][-A-Za-z0-9]{3,}"
                r"|IW-\d{5,}|F\d{2}-\d{5,}|INV\d{4,})\b"
            ),
        )
        if result:
            fields["invoice_number"] = result[0]
            provenance["invoice_number"] = FieldProvenance(
                "invoice_number", result[0], result[2], result[1], 0.90, result[3]).to_dict()
        else:
            warnings.append(ExtractionWarning(
                "invoice_number", "MISSING_IDENTIFIER",
                "Invoice number could not be found.").to_dict())
            needs_review = True

        # ── 2. PO reference ────────────────────────────────────────────
        po_result = extract_po_reference(full, byline,
                                         exclude_id=fields.get("invoice_number"))
        if po_result:
            fields["po_reference"] = po_result[0]
            provenance["po_reference"] = FieldProvenance(
                "po_reference", po_result[0], po_result[2],
                po_result[1], 0.85, po_result[3]).to_dict()

        # ── 3. Supplier name ───────────────────────────────────────────
        sup = extract_supplier(full, byline)
        if sup:
            fields["supplier_name"] = sup[0]
            provenance["supplier_name"] = FieldProvenance(
                "supplier_name", sup[0], sup[2], sup[1], 0.85, sup[3]).to_dict()

        # ── 4. Invoice date ────────────────────────────────────────────
        # Try specific labels first, then bare "DATE" label
        inv_date = (
            extract_date(full, byline, [
                r"invoice\s+date", r"bill\s+date",
                r"document\s+date", r"inv\s+date",
            ])
            or extract_date(full, byline, [r"\bdate\b"])
        )
        if inv_date:
            fields["invoice_date"] = inv_date[0]
            provenance["invoice_date"] = FieldProvenance(
                "invoice_date", inv_date[0], inv_date[2],
                inv_date[1], 0.90, "REGEX_ANCHOR").to_dict()

        # ── 5. Due date ────────────────────────────────────────────────
        due = extract_date(full, byline, [
            r"due\s+date", r"payment\s+due", r"pay\s+by", r"due\b",
        ])
        if due:
            fields["due_date"] = due[0]
            provenance["due_date"] = FieldProvenance(
                "due_date", due[0], due[2], due[1], 0.85, "REGEX_ANCHOR").to_dict()

        # ── 6. Currency ────────────────────────────────────────────────
        curr = extract_currency(full)
        if curr:
            fields["currency"] = curr[0]
            provenance["currency"] = FieldProvenance(
                "currency", curr[0], curr[2], curr[1], 0.90, "REGEX").to_dict()
            if curr[3]:
                warnings.append(ExtractionWarning(
                    "currency", "UNSUPPORTED_CURRENCY", curr[3], curr[2]).to_dict())
                needs_review = True

        # ── 7. Totals ──────────────────────────────────────────────────
        # Try most specific labels first to avoid false matches
        sub = (
            extract_amount(full, byline, [r"\bsubtotal\b", r"\bsub-total\b"])
            or extract_amount(full, byline, [r"\bnet\s+amount\b", r"\btaxable\s+amount\b"])
        )
        freight = extract_amount(full, byline, [
            r"\bfreight\b", r"\bshipping\b", r"\bdelivery\s+charge\b",
        ])
        tax = extract_amount(full, byline,
                             [r"\bvat\b", r"\bsales\s+tax\b", r"\btotal\s+tax\b",
                              r"\bgst\b", r"\btax\b(?!\s+invoice)"],
                             skip_if_vat_number=True)
        # Grand total - try specific compound labels, then bare "Total"
        tot = (
            extract_amount(full, byline, [r"\binvoice\s+total\b"])
            or extract_amount(full, byline, [r"\border\s+total\b"])
            or extract_amount(full, byline, [r"\bgrand\s+total\b"])
            or extract_amount(full, byline, [r"\bamount\s+due\b", r"\btotal\s+due\b"])
            or extract_amount(full, byline, [r"\btotal\s+amount\b"])
            # bare "Total" - only as last resort, after subtotal is known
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

        # ── 8. Line items ──────────────────────────────────────────────
        line_items = extract_line_items_table(full, ["quantity", "unit_price", "line_total"])

        warnings = validate_output(self.document_type, fields, line_items)
        return ExtractionOutput(self.document_type, self.extractor_version,
                                fields, line_items, provenance, warnings, bool(warnings))
