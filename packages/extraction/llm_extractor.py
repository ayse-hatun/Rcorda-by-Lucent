"""LLM-powered document field extraction via OpenRouter.

Sends OCR text to a free LLM model on OpenRouter and asks it to extract
all procurement document fields as structured JSON.

This runs as a POST-PASS after the regex extractor:
  - Only called when needs_human_review=True OR any required field is None
  - Fills gaps the regex missed
  - Corrects clearly wrong values (e.g. grand_total=1 when subtotal=12625)
  - Understands diverse terminology: "Invoice TOTAL" = "grand_total",
    "Document No." = document number, "Linked PO" = po_reference, etc.

Models are tried in order from the live OpenRouter free-tier list; empty
or rate-limited responses fall through to the next model.

No API key skips silently and the regex result is used as-is.
"""

from __future__ import annotations

import json
import logging
import os
import re
import urllib.error
import urllib.request
from decimal import Decimal, InvalidOperation
from typing import Any, Dict, List, Optional

from packages.extraction.validation import (
    as_decimal,
    priced_items_valid,
    reconcile_and_complete_totals,
    supplier_is_valid,
)

logger = logging.getLogger(__name__)

OPENROUTER_BASE = "https://openrouter.ai/api/v1/chat/completions"

# Models tried in order. Prioritize fast, high-accuracy models with free/cheap tiers.
_MODELS = [
    "google/gemini-flash-1.5",
    "anthropic/claude-3-haiku",
    "openai/gpt-4o-mini",
    "meta-llama/llama-3.3-70b-instruct",
    "google/gemini-2.0-flash-001",
    "particle-ai/particle-1:free",
    "openrouter/free",
]

# Field schemas per document type - tells the LLM exactly what to extract
_SCHEMAS: Dict[str, Dict[str, str]] = {
    "PURCHASE_ORDER": {
        "po_number":     "The purchase order number / document number. Look for 'PO #', 'Document No.', 'Order No.', 'PO Number', or any alphanumeric ID like 'PO-1234'.",
        "supplier_name": "The supplier / vendor / seller company name.",
        "po_date":       "The order date / document date in ISO format YYYY-MM-DD.",
        "currency":      "Currency code: PKR (default in Pakistan), USD, GBP, EUR. If 'Rs.' or 'Rs' or 'PKR', output 'PKR'.",
        "subtotal":      "Subtotal / net amount / taxable amount as a number (no currency symbol).",
        "freight":       "Freight / shipping / delivery charge as a number. null if not shown.",
        "tax_amount":    "Tax / VAT / GST amount as a number. If 0% or not shown, return 0.",
        "grand_total":   "Grand total / order total / total amount / total due as a number. This is the final amount the buyer pays.",
    },
    "SUPPLIER_INVOICE": {
        "invoice_number": "The invoice number / document number. Look for 'Invoice No.', 'INV #', 'Document No.', 'Bill No.'.",
        "po_reference":   "The purchase order reference this invoice is for. Look for 'PO #', 'Your PO', 'Order No.', 'Linked PO', 'Against PO'.",
        "supplier_name":  "The supplier / seller / issuer company name (not the customer/buyer).",
        "invoice_date":   "The invoice date / document date / bill date in ISO format YYYY-MM-DD.",
        "due_date":       "Payment due date / pay by date in ISO format YYYY-MM-DD.",
        "currency":       "Currency code: PKR (default in Pakistan), USD, GBP, EUR. If 'Rs.' or 'Rs' or 'PKR', output 'PKR'.",
        "subtotal":       "Subtotal / net amount / taxable amount as a number.",
        "freight":        "Freight / shipping / delivery charge as a number. null if not shown.",
        "tax_amount":     "Tax / VAT / GST amount as a number. If 0%, return 0.",
        "grand_total":    "INVOICE TOTAL / grand total / amount due / total payable as a number. This is the final amount to pay after tax.",
    },
    "DELIVERY_CHALLAN": {
        "dc_number":     "The delivery challan number / document number / challan no.",
        "po_reference":  "The purchase order reference. Look for 'Against PO', 'PO Ref', 'Linked PO'.",
        "supplier_name": "The supplier / consignor / dispatcher company name.",
        "dispatch_date": "The dispatch date / challan date / document date in ISO format YYYY-MM-DD.",
        "currency":      "Currency code if mentioned, else null.",
    },
    "GOODS_RECEIPT_NOTE": {
        "grn_number":    "The GRN number / goods receipt number / document number.",
        "po_reference":  "The purchase order reference. Look for 'Against PO', 'PO Ref', 'Linked PO'.",
        "dc_reference":  "The delivery challan reference if present.",
        "supplier_name": "The supplier company name.",
        "receipt_date":  "The receipt date / received date / GRN date in ISO format YYYY-MM-DD.",
    },
}

_LINE_ITEM_SCHEMA = {
    "PURCHASE_ORDER": "item_code (optional), item_description, quantity (number), unit_of_measure, unit_price (number), line_total (number)",
    "SUPPLIER_INVOICE": "item_code (optional), item_description, quantity (number), unit_of_measure, unit_price (number), line_total (number)",
    "DELIVERY_CHALLAN": "item_code (optional), item_description, dispatched_quantity (number), unit_of_measure",
    "GOODS_RECEIPT_NOTE": "item_code (optional), item_description, ordered_quantity (number), received_quantity (number), rejected_quantity (number), accepted_quantity (number), unit_of_measure",
}


def _build_prompt(
    doc_type: str,
    ocr_text: str,
    current_fields: Optional[Dict[str, Any]] = None,
    current_line_items: Optional[List[Dict[str, Any]]] = None,
) -> str:
    schema = _SCHEMAS.get(doc_type, {})
    line_schema = _LINE_ITEM_SCHEMA.get(doc_type, "")

    field_lines = "\n".join(
        f'  "{k}": <{v}>'
        for k, v in schema.items()
    )
    current = json.dumps(
        {
            "fields": current_fields or {},
            "line_items": (current_line_items or [])[:50],
        },
        default=str,
    )

    return f"""Verify and correct the extraction for this {doc_type.replace("_", " ").title()} document.
Return ONLY valid JSON, no explanation.

DOCUMENT TEXT:
---
{ocr_text[:12000]}
---

CURRENT EXTRACTION TO VERIFY:
---
{current}
---

Return this JSON structure exactly:
{{
{field_lines},
  "line_items": [{line_schema}]
}}

Rules:
- Correct any current value that is missing, wrong, or belongs to the buyer/address block.
- Keep current values that are already correct.
- Dates: ISO format YYYY-MM-DD or null.
- Amounts: plain numbers only (no $, £, commas). null if not found.
- grand_total = subtotal + freight + tax when all are shown; otherwise the final amount paid.
- tax_amount: use the tax amount, never the tax rate or a VAT registration number. Return 0 if explicitly "0%".
- po_reference: the PO/order number this document references. Must contain digits. null if none.
- line_items: every product row. For each item extract all numeric fields you can see.
- Return null for any field not found - do not guess."""


def _call_openrouter(api_key: str, prompt: str) -> Optional[str]:
    """Call OpenRouter API and return the model's text response."""
    for model in _MODELS:
        payload = json.dumps({
            "model": model,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0,
            "max_tokens": 3000,
        }).encode("utf-8")

        req = urllib.request.Request(
            OPENROUTER_BASE,
            data=payload,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "HTTP-Referer": "https://recorda.app",
                "X-Title": "Recorda Document Extraction",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=75) as resp:
                body = json.loads(resp.read())
                message = body["choices"][0]["message"]
                content = message.get("content")
                if isinstance(content, list):
                    content = "".join(
                        part.get("text", "") for part in content
                        if isinstance(part, dict)
                    )
                if content and str(content).strip():
                    return str(content)
                logger.warning(
                    "OpenRouter model %s returned empty content (finish=%s)",
                    model, body["choices"][0].get("finish_reason"),
                )
                continue
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="ignore")
            logger.warning("OpenRouter model %s failed (HTTP %s): %s", model, e.code, err_body[:200])
            if e.code in (429, 503):
                continue  # try next model
        except Exception as exc:
            logger.warning("OpenRouter model %s error: %s", model, exc)
            continue

    return None


def _parse_llm_json(text: str) -> Optional[Dict[str, Any]]:
    """Extract JSON from LLM response - handles markdown fences and truncation."""
    if not text:
        return None
    # Strip markdown fences
    text = re.sub(r"```(?:json)?\s*", "", text).strip()
    text = text.rstrip("`").strip()
    # Find the first { 
    start = text.find("{")
    if start == -1:
        return None
    # Try full parse first
    end = text.rfind("}")
    if end != -1:
        try:
            return json.loads(text[start:end + 1])
        except json.JSONDecodeError:
            pass
    # Truncated JSON - extract individual fields with regex fallback
    partial = text[start:]
    result: Dict[str, Any] = {}
    # Extract string fields: "key": "value"
    for m in re.finditer(r'"(\w+)"\s*:\s*"([^"]*)"', partial):
        result[m.group(1)] = m.group(2)
    # Extract numeric fields: "key": 1234.56
    for m in re.finditer(r'"(\w+)"\s*:\s*(-?[\d]+(?:\.\d+)?)\b', partial):
        if m.group(1) not in result:
            try:
                result[m.group(1)] = float(m.group(2))
            except ValueError:
                pass
    # Extract null fields: "key": null
    for m in re.finditer(r'"(\w+)"\s*:\s*null\b', partial):
        if m.group(1) not in result:
            result[m.group(1)] = None
    if result:
        logger.info("Partial JSON extracted %d fields from truncated LLM response", len(result))
        return result
    logger.warning("Could not parse LLM JSON response: %s", text[:200])
    return None


def _safe_decimal(val: Any) -> Optional[str]:
    """Convert LLM-returned value to a clean decimal string."""
    if val is None:
        return None
    s = str(val).replace(",", "").replace("$", "").replace("£", "").replace("€", "").strip()
    try:
        d = Decimal(s)
        if d < 0:
            return None
        return str(d)
    except InvalidOperation:
        return None


def _safe_date(val: Any) -> Optional[str]:
    """Validate that a date string is YYYY-MM-DD."""
    if not val:
        return None
    s = str(val).strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}$", s):
        return s
    # Try to normalize from other formats
    from packages.extraction.normalizers import parse_date_value
    parsed, _ = parse_date_value(s)
    return str(parsed) if parsed else None


def _is_vat_number(val: Any) -> bool:
    """True if the value looks like a VAT registration number, not an amount."""
    if val is None:
        return False
    s = str(val).replace(",", "").strip()
    # 7+ digit integer with no decimal
    return bool(re.match(r"^\d{7,}$", s))


def _clean_llm_items(
    llm_items: Any, doc_type: str
) -> List[Dict[str, Any]]:
    if not isinstance(llm_items, list):
        return []
    cleaned_items: List[Dict[str, Any]] = []
    for item in llm_items:
        if not isinstance(item, dict):
            continue
        description = re.sub(r"\s+\d{1,3}$", "", str(item.get("item_description") or "").strip())
        if not description:
            continue
        cleaned: Dict[str, Any] = {
            "item_code": str(item.get("item_code")).strip() if item.get("item_code") else None,
            "item_description": description[:300],
            "unit_of_measure": str(item.get("unit_of_measure") or "each").strip().lower(),
            "page_number": 1,
        }

        if doc_type in ("PURCHASE_ORDER", "SUPPLIER_INVOICE"):
            quantity = _safe_decimal(item.get("quantity")) or _safe_decimal(item.get("qty"))
            price = _safe_decimal(item.get("unit_price")) or _safe_decimal(item.get("price"))
            total = _safe_decimal(item.get("line_total")) or _safe_decimal(item.get("total"))
            if total is None and quantity is not None and price is not None:
                total = str(Decimal(quantity) * Decimal(price))
            if price is None and quantity and total:
                quantity_dec = Decimal(quantity)
                if quantity_dec != 0:
                    price = str(Decimal(total) / quantity_dec)
            cleaned.update({
                "quantity": quantity,
                "unit_price": price,
                "line_total": total,
            })
        elif doc_type == "DELIVERY_CHALLAN":
            cleaned["dispatched_quantity"] = (
                _safe_decimal(item.get("dispatched_quantity"))
                or _safe_decimal(item.get("quantity"))
            )
        elif doc_type == "GOODS_RECEIPT_NOTE":
            received = _safe_decimal(item.get("received_quantity"))
            rejected = _safe_decimal(item.get("rejected_quantity"))
            accepted = _safe_decimal(item.get("accepted_quantity"))
            if accepted is None and received is not None:
                accepted = str(Decimal(received) - Decimal(rejected or "0"))
            cleaned.update({
                "ordered_quantity": _safe_decimal(item.get("ordered_quantity")),
                "received_quantity": received,
                "rejected_quantity": rejected if rejected is not None else "0",
                "accepted_quantity": accepted,
            })

        cleaned_items.append(cleaned)
    return cleaned_items


def _valid_string_field(key: str, value: Any) -> bool:
    text = str(value or "").strip()
    if key == "supplier_name":
        return supplier_is_valid(text)
    if key == "currency":
        return bool(re.fullmatch(r"[A-Za-z]{3}", text))
    if key.endswith("_date"):
        return bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", text))
    if key.endswith("_number") or key.endswith("_reference") or key == "po_number":
        return len(text) >= 4 and bool(re.search(r"\d", text))
    return bool(text)


def merge_llm_into_output(
    existing_fields: Dict[str, Any],
    existing_line_items: List[Dict[str, Any]],
    llm_data: Dict[str, Any],
    doc_type: str,
) -> tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """Merge LLM data over invalid/missing regex values, keeping valid ones."""
    fields = dict(existing_fields)
    field_keys = list(_SCHEMAS.get(doc_type, {}).keys())
    amount_fields = {
        "subtotal", "freight", "tax_amount", "grand_total",
        "total_amount", "net_amount",
    }

    # Step 1: Merge line items first so line totals can inform amount reconciliation
    line_items = existing_line_items
    cleaned_items = _clean_llm_items(llm_data.get("line_items"), doc_type)
    if not line_items:
        line_items = cleaned_items
    elif doc_type in ("PURCHASE_ORDER", "SUPPLIER_INVOICE"):
        if not priced_items_valid(line_items) and priced_items_valid(cleaned_items):
            line_items = cleaned_items
            logger.info("LLM replaced %d invalid line items", len(existing_line_items))
        elif len(cleaned_items) > len(line_items) and priced_items_valid(cleaned_items):
            line_items = cleaned_items
            logger.info("LLM provided richer line items: %d > %d", len(cleaned_items), len(existing_line_items))

    # Compute sum of line items
    items_sum = None
    if line_items:
        valid_totals = [as_decimal(it.get("line_total")) for it in line_items if as_decimal(it.get("line_total")) is not None]
        if valid_totals:
            items_sum = sum(valid_totals, Decimal("0"))

    # Step 2: Merge fields
    for key in field_keys:
        llm_val = llm_data.get(key)
        current = fields.get(key)

        if key in amount_fields:
            llm_clean = _safe_decimal(llm_val)
            current_clean = _safe_decimal(current)
            if current_clean is None:
                if llm_clean is not None:
                    fields[key] = llm_clean
                    logger.info("LLM filled %s = %s", key, llm_clean)
                continue
            if llm_clean is None:
                continue

            current_dec = Decimal(current_clean)
            llm_dec = Decimal(llm_clean)

            if key == "tax_amount":
                if _is_vat_number(current) or current_dec > 999999:
                    fields[key] = llm_clean
                    logger.info("LLM replaced VAT-number tax_amount %s with %s", current, llm_clean)
                elif current_dec < 0:
                    fields[key] = llm_clean
                elif abs(current_dec - llm_dec) > Decimal("0.50"):
                    # If LLM tax makes subtotal + tax = grand_total, prefer it
                    sub = as_decimal(fields.get("subtotal"))
                    grand = as_decimal(fields.get("grand_total"))
                    if sub and grand and abs((sub + llm_dec) - grand) <= Decimal("0.50"):
                        fields[key] = llm_clean
                        logger.info("LLM corrected tax_amount to %s (matches grand total equation)", llm_clean)

            elif key == "subtotal":
                if current_dec <= 0:
                    fields[key] = llm_clean
                elif items_sum is not None and abs(llm_dec - items_sum) <= Decimal("0.05") and abs(current_dec - items_sum) > Decimal("0.50"):
                    fields[key] = llm_clean
                    logger.info("LLM corrected subtotal from %s to %s (matches sum of line items)", current_clean, llm_clean)

            elif key == "grand_total":
                sub = as_decimal(fields.get("subtotal")) or items_sum
                tax = as_decimal(fields.get("tax_amount")) or Decimal("0")
                freight = as_decimal(fields.get("freight")) or Decimal("0")
                expected = sub + tax + freight if sub is not None else None

                if current_dec <= Decimal("1") and llm_dec > Decimal("1"):
                    fields[key] = llm_clean
                    logger.info("LLM replaced bogus grand_total %s with %s", current_clean, llm_clean)
                elif expected is not None and abs(current_dec - expected) > Decimal("0.50"):
                    if abs(llm_dec - expected) <= Decimal("0.50"):
                        fields[key] = llm_clean
                        logger.info("LLM corrected grand_total from %s to %s", current_clean, llm_clean)
                    elif llm_dec > current_dec:
                        fields[key] = llm_clean
                elif items_sum is not None and abs(llm_dec - items_sum) <= Decimal("0.05") and abs(current_dec - items_sum) > Decimal("1.00"):
                    fields[key] = llm_clean
                    logger.info("LLM grand_total %s matches items sum %s", llm_clean, items_sum)
                elif current_dec < 0:
                    fields[key] = llm_clean

        elif key.endswith("_date"):
            llm_clean = _safe_date(llm_val)
            if llm_clean and (not current or not _valid_string_field(key, current)):
                fields[key] = llm_clean
                logger.info("LLM set %s = %s", key, llm_clean)

        elif key == "supplier_name":
            llm_text = str(llm_val).strip() if llm_val is not None else ""
            if llm_text and supplier_is_valid(llm_text):
                if not current or not supplier_is_valid(current):
                    fields[key] = llm_text
                    logger.info("LLM set supplier_name = %s", llm_text)

        else:
            llm_text = str(llm_val).strip() if llm_val is not None else ""
            if llm_text and (not current or not _valid_string_field(key, current)):
                if not _valid_string_field(key, llm_text):
                    continue
                fields[key] = llm_text
                logger.info("LLM set %s = %s", key, llm_text)

    # Step 3: Run mathematical self-reconciliation across all totals and lines
    reconcile_and_complete_totals(fields, line_items, doc_type)

    return fields, line_items


def llm_extract(
    doc_type: str,
    ocr_text: str,
    existing_fields: Dict[str, Any],
    existing_line_items: List[Dict[str, Any]],
    api_key: Optional[str] = None,
) -> tuple[Dict[str, Any], List[Dict[str, Any]], bool]:
    """Run LLM extraction and merge results.

    Returns (merged_fields, merged_line_items, llm_was_used).
    """
    # Resolve API key
    key = api_key or os.getenv("OPENROUTER_API_KEY", "").strip()
    if not key:
        logger.debug("OPENROUTER_API_KEY not set - skipping LLM extraction")
        return existing_fields, existing_line_items, False

    if not ocr_text or not ocr_text.strip():
        return existing_fields, existing_line_items, False

    prompt = _build_prompt(
        doc_type,
        ocr_text,
        existing_fields,
        existing_line_items,
    )

    logger.info("Calling OpenRouter LLM for %s extraction", doc_type)
    raw_response = _call_openrouter(key, prompt)

    if not raw_response:
        logger.warning("OpenRouter returned no response - using regex result")
        return existing_fields, existing_line_items, False

    llm_data = _parse_llm_json(raw_response)
    if not llm_data:
        logger.warning("Could not parse LLM JSON response - using regex result")
        return existing_fields, existing_line_items, False

    merged_fields, merged_items = merge_llm_into_output(
        existing_fields, existing_line_items, llm_data, doc_type
    )

    return merged_fields, merged_items, True
