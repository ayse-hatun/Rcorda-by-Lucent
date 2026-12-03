"""Shared quality checks for deterministic extraction and LLM re-checks."""

from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation
from typing import Any, Dict, List, Optional

PRICED_TYPES = {"PURCHASE_ORDER", "SUPPLIER_INVOICE"}
PRIMARY_IDS = {
    "PURCHASE_ORDER": "po_number",
    "SUPPLIER_INVOICE": "invoice_number",
    "DELIVERY_CHALLAN": "dc_number",
    "GOODS_RECEIPT_NOTE": "grn_number",
}
REQUIRED_FIELDS = {
    "PURCHASE_ORDER": ("po_number", "supplier_name", "grand_total"),
    "SUPPLIER_INVOICE": ("invoice_number", "supplier_name", "grand_total"),
    "DELIVERY_CHALLAN": ("dc_number",),
    "GOODS_RECEIPT_NOTE": ("grn_number",),
}
BLOCKING_ITEM_CODES = {
    "MISSING_LINE_ITEM_VALUES",
    "INCONSISTENT_LINE_TOTAL",
    "INVALID_LINE_ITEM",
    "INVALID_LINE_ITEM_DESCRIPTION",
}
BUYER_MARKER = re.compile(r"\b(?:deliver|ship|bill|sold|remit)\s+to\b", re.I)
ADDRESS_MARKER = re.compile(
    r"\b(?:united states|usa|p\.?o\.?\s+box|street|avenue|suite|floor|road|blvd|drive)\b",
    re.I,
)


def as_decimal(value: Any) -> Optional[Decimal]:
    if value is None or value == "":
        return None
    try:
        return Decimal(str(value).replace(",", "").replace("$", "").strip())
    except (InvalidOperation, ValueError):
        return None


def _warning(field: str, code: str, message: str, raw: Any = None) -> Dict[str, Any]:
    return {
        "field_name": field,
        "warning_code": code,
        "message": message,
        "raw_value": None if raw is None else str(raw),
    }


def supplier_is_valid(value: Any) -> bool:
    if not value:
        return False
    text = " ".join(str(value).split())
    if len(text) < 3 or len(text) > 80 or not re.search(r"[A-Za-z]{2}", text):
        return False
    if BUYER_MARKER.search(text) or ADDRESS_MARKER.search(text):
        return False
    return not re.search(r"[@|]|https?://|www\.", text, re.I)


def validate_line_items(line_items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    if not line_items:
        return [_warning("line_items", "NO_LINE_ITEMS_EXTRACTED", "No line items were extracted.")]

    warnings: List[Dict[str, Any]] = []
    for index, item in enumerate(line_items):
        field = f"line_items[{index}]"
        description = str(item.get("item_description") or "")
        if description and re.search(r"[$@|]|\d\s+\d", description):
            warnings.append(_warning(
                field, "INVALID_LINE_ITEM_DESCRIPTION",
                f"Line {index + 1} description contains columns from the table.",
                description,
            ))
        if "quantity" not in item:
            continue

        quantity = as_decimal(item.get("quantity"))
        price = as_decimal(item.get("unit_price"))
        total = as_decimal(item.get("line_total"))
        if quantity is None or price is None or total is None:
            warnings.append(_warning(
                field, "MISSING_LINE_ITEM_VALUES",
                f"Line {index + 1} is missing quantity, unit price or line total.",
            ))
            continue
        if quantity <= 0 or price < 0 or total < 0:
            warnings.append(_warning(
                field, "INVALID_LINE_ITEM",
                f"Line {index + 1} has invalid negative or zero values.",
            ))
            continue
        if abs(quantity * price - total) > Decimal("0.02"):
            warnings.append(_warning(
                field, "INCONSISTENT_LINE_TOTAL",
                f"Line {index + 1} total {total} != quantity {quantity} x unit price {price}.",
            ))
    return warnings


def validate_totals(fields: Dict[str, Any]) -> List[Dict[str, Any]]:
    subtotal = as_decimal(fields.get("subtotal"))
    total = as_decimal(fields.get("grand_total"))
    if subtotal is None or total is None:
        return []
    tax = as_decimal(fields.get("tax_amount")) or Decimal("0")
    freight = as_decimal(fields.get("freight")) or Decimal("0")
    if abs(total - (subtotal + tax + freight)) > Decimal("0.50"):
        return [_warning(
            "grand_total", "INCONSISTENT_TOTALS",
            f"Grand total {total} != subtotal {subtotal} + freight {freight} + tax {tax}.",
        )]
    return []


def validate_subtotal(
    fields: Dict[str, Any], line_items: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    subtotal = as_decimal(fields.get("subtotal"))
    totals = [as_decimal(item.get("line_total")) for item in line_items]
    if subtotal is None or not totals or any(value is None for value in totals):
        return []
    item_sum = sum((value for value in totals if value is not None), Decimal("0"))
    if abs(item_sum - subtotal) > Decimal("0.02"):
        return [_warning(
            "subtotal", "INCONSISTENT_SUBTOTAL",
            f"Subtotal {subtotal} != sum of line totals {item_sum}.",
        )]
    return []


def validate_output(
    document_type: str, fields: Dict[str, Any], line_items: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    warnings: List[Dict[str, Any]] = []
    primary_id = PRIMARY_IDS.get(document_type)

    for field in REQUIRED_FIELDS.get(document_type, ()):
        if field == primary_id:
            if not fields.get(field):
                warnings.append(_warning(field, "MISSING_IDENTIFIER", f"{field} could not be found."))
        elif field == "supplier_name":
            if not supplier_is_valid(fields.get(field)):
                warnings.append(_warning(
                    field, "INVALID_SUPPLIER",
                    "Supplier name is missing or looks like the buyer/address block.",
                    fields.get(field),
                ))
        elif not fields.get(field):
            warnings.append(_warning(field, "MISSING_TOTAL", f"{field} could not be found."))

    if document_type in PRICED_TYPES:
        warnings.extend(validate_line_items(line_items))
        warnings.extend(validate_subtotal(fields, line_items))
        warnings.extend(validate_totals(fields))
    elif not line_items:
        warnings.append(_warning(
            "line_items", "NO_LINE_ITEMS_EXTRACTED", "No line items were extracted."
        ))

    currency = str(fields.get("currency") or "PKR").upper()
    if currency not in ("PKR", "USD"):
        warnings.append(_warning(
            "currency", "UNSUPPORTED_CURRENCY",
            f"Unsupported currency '{currency}'. Recorda supports PKR and USD.",
        ))
    return warnings


def priced_items_valid(line_items: List[Dict[str, Any]]) -> bool:
    return bool(line_items) and not any(
        warning["warning_code"] in BLOCKING_ITEM_CODES
        for warning in validate_line_items(line_items)
    )


def reconcile_and_complete_totals(
    fields: Dict[str, Any],
    line_items: List[Dict[str, Any]],
    document_type: str,
) -> None:
    """Enforce mathematical integrity across line items and document totals.

    Mutates `fields` and `line_items` in place:
    1. Fills missing line totals (qty * price).
    2. Fills missing unit prices (line_total / qty).
    3. Fills missing or zero subtotal from sum of line totals.
    4. Computes or corrects missing/bogus grand_total (subtotal + tax + freight).
    5. Normalizes tax_amount and freight when appropriate.
    """
    if document_type not in PRICED_TYPES:
        return

    # 1. Complete line item math
    valid_line_totals: List[Decimal] = []
    for item in line_items:
        qty = as_decimal(item.get("quantity"))
        price = as_decimal(item.get("unit_price"))
        total = as_decimal(item.get("line_total"))

        if total is None and qty is not None and price is not None:
            total = round(qty * price, 2)
            item["line_total"] = str(total)
        elif price is None and total is not None and qty is not None and qty != 0:
            price = round(total / qty, 4)
            item["unit_price"] = str(price)

        if total is not None and total > 0:
            valid_line_totals.append(total)

    items_sum = sum(valid_line_totals, Decimal("0")) if valid_line_totals else None

    # 2. Subtotal deduction
    current_sub = as_decimal(fields.get("subtotal"))
    if (current_sub is None or current_sub <= 0) and items_sum is not None and items_sum > 0:
        fields["subtotal"] = str(items_sum)
        current_sub = items_sum

    # 3. Tax and freight defaults
    current_tax = as_decimal(fields.get("tax_amount"))
    current_freight = as_decimal(fields.get("freight"))
    current_grand = as_decimal(fields.get("grand_total"))

    # If subtotal is present but grand_total is missing or suspicious (<= 1 or < subtotal * 0.2)
    if current_sub is not None and current_sub > 0:
        expected_grand = current_sub + (current_tax or Decimal("0")) + (current_freight or Decimal("0"))

        # Replace missing or bogus grand total (like <= 1 or negative)
        if current_grand is None or current_grand <= Decimal("1") or current_grand < (current_sub * Decimal("0.2")):
            fields["grand_total"] = str(round(expected_grand, 2))
            current_grand = expected_grand
        elif abs(current_grand - expected_grand) > Decimal("0.50"):
            # If current_grand matches items_sum exactly, adjust subtotal
            if items_sum is not None and abs(current_grand - items_sum) <= Decimal("0.05"):
                fields["subtotal"] = str(current_grand)
                current_sub = current_grand
            elif abs(expected_grand - current_grand) > Decimal("5.00") and current_grand < current_sub:
                # Obvious under-reading of total by regex
                fields["grand_total"] = str(round(expected_grand, 2))
                current_grand = expected_grand

    # If grand_total exists but subtotal was missing and tax/freight are 0 or null
    if current_grand is not None and current_grand > 0:
        if current_sub is None or current_sub <= 0:
            if not current_tax and not current_freight:
                fields["subtotal"] = str(current_grand)
                current_sub = current_grand

    # If tax is not set and subtotal == grand_total, tax is 0.00
    if fields.get("tax_amount") is None and current_sub is not None and current_grand is not None:
        if abs(current_grand - current_sub) < Decimal("0.05"):
            fields["tax_amount"] = "0.00"
    if fields.get("freight") is None:
        fields["freight"] = "0.00"

