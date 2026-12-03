"""Shared extraction helpers for all document-type extractors.

v2 - fixed for real-world invoice/PO formats:
- Bare date labels (DATE, NUMBER) label-above-value
- po_reference false matches on "subtotal", "pounds", "terms"
- grand_total matching bare "Total" on its own line
- supplier from letterhead company suffix (bottom of invoice OK)
- line items: inline format "SKU desc  qty  price  amount"
- LLM trigger even when OCR text is short
"""

from __future__ import annotations

import re
from decimal import Decimal
from typing import Any, Dict, List, Optional, Tuple

from packages.extraction.base import FieldProvenance
from packages.extraction.normalizers import (
    parse_date_value, parse_decimal_value, normalize_currency_code
)

# ── Cleaners ──────────────────────────────────────────────────────────────────

_HTML        = re.compile(r"<[^>]+>")
_CURRENCY_SYM = re.compile(r"[£€¥₹₽\u00a3\u20ac\ufffd]")
_MOJIBAKE    = re.compile(r"\b\b")


def clean(text: str) -> str:
    t = _HTML.sub("", text or "")
    t = _CURRENCY_SYM.sub("", t)
    t = _MOJIBAKE.sub("", t)
    return t


def page_lines(raw: str) -> List[str]:
    return [ln.strip() for ln in (raw or "").splitlines() if ln.strip()]


# ── ID extraction ─────────────────────────────────────────────────────────────

_ID_SKIP = re.compile(
    r"^(date|type|number|no|reference|and|customer|supplier|to|from|page"
    r"|invoice|purchase|order|delivery|challan|receipt|goods|note|salesperson"
    r"|terms|payment|bill|ship|attn|phone|fax|email|id|po|so|rts|unds|rt)$",
    re.I,
)
_ID_VALUE = re.compile(r"([A-Za-z0-9][A-Za-z0-9_\-\/]{2,})")


def _valid_id(val: str) -> bool:
    """An ID must contain a digit OR a dash, and not be a skip-word."""
    if not val or len(val) < 3:
        return False
    if _ID_SKIP.match(val.strip()):
        return False
    has_digit = bool(re.search(r"\d", val))
    has_dash  = "-" in val
    return has_digit or has_dash


def extract_doc_number(
    full_text_by_page: List[Tuple[int, str, Any]],
    all_lines_by_page: List[Tuple[int, List[str]]],
    same_line_patterns: List[str],
    label_patterns: List[str],
    fallback_standalone: Optional[str] = None,
) -> Optional[Tuple[str, int, str, str]]:
    """Return (value, page_num, context, method) or None."""

    # Strategy 1: keyword:value on same line
    for pat in same_line_patterns:
        rx = re.compile(
            r"(?:" + pat + r")\s*[:\-#]?\s*([A-Za-z0-9][A-Za-z0-9_\-\/]{2,})",
            re.IGNORECASE,
        )
        for p_num, raw, _ in full_text_by_page:
            m = rx.search(raw)
            if m:
                val = m.group(1).strip().rstrip(".,")
                if _valid_id(val):
                    return val, p_num, m.group(0), "REGEX_ANCHOR"

    # Strategy 2: bare label on one line, value on the next
    label_rx = re.compile(
        r"^(?:" + "|".join(label_patterns) + r")\s*[:\-#]?\s*$",
        re.IGNORECASE,
    )
    for p_num, lines in all_lines_by_page:
        for i, line in enumerate(lines):
            cln = clean(line).strip()
            if label_rx.match(cln):
                for j in range(i + 1, min(i + 3, len(lines))):
                    candidate = clean(lines[j]).strip().rstrip(".,")
                    if not candidate:
                        continue
                    if _valid_id(candidate):
                        return candidate, p_num, f"{line}\n{lines[j]}", "LABEL_ABOVE_VALUE"
                    break  # first non-empty value tried - stop

    # Strategy 3: standalone pattern anywhere in text
    if fallback_standalone:
        fb = re.compile(fallback_standalone)
        for p_num, raw, _ in full_text_by_page:
            m = fb.search(raw)
            if m:
                return m.group(0), p_num, m.group(0), "PATTERN_FALLBACK"

    return None


# ── Amount extraction ─────────────────────────────────────────────────────────

# Lines that contain the word "total" but are NOT financial totals
_TOTAL_HEADER = re.compile(r"^(line|unit|item|per|disc\.?)\s+", re.I)

# PO reference false-positive words - if the matched value is one of these,
# it is not a real PO reference
_PO_REF_SKIP = re.compile(
    r"^(subtotal|sub-total|subtota|freight|payment|terms|pounds|orders|over|standard"
    r"|delivery|free|invoice|total|amount|due|balance|paid|credit|debit|tax|vat"
    r"|rt|rts|unds|rt-|so\d{0,3}$)$",
    re.I,
)


_AMOUNT_TOKEN = re.compile(
    r"(?<![\w.])(?:(?:Rs\.?|PKR|[$£€¥₹])\s*)?(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,4})?)(?![\w.])",
    re.IGNORECASE,
)


def _amount_candidates(text: str) -> List[Tuple[Decimal, str]]:
    found: List[Tuple[Decimal, str]] = []
    for match in _AMOUNT_TOKEN.finditer(text or ""):
        token = match.group(0).strip()
        remainder = text[match.end():match.end() + 3].lstrip()
        if remainder.startswith("%") or token.endswith("%"):
            continue
        value, _ = parse_decimal_value(token)
        if value is None or value <= 0:
            continue
        if value > 999_999 and "." not in token:
            continue
        found.append((value, token))
    return found


def extract_amount(
    full_text_by_page: List[Tuple[int, str, Any]],
    all_lines_by_page: List[Tuple[int, List[str]]],
    keyword_patterns: List[str],
    skip_if_vat_number: bool = True,
) -> Optional[Tuple[Decimal, int, str]]:
    """Extract a monetary amount. Returns (Decimal, page_num, context) or None."""

    kw_pat = re.compile(r"(?:" + "|".join(keyword_patterns) + r")", re.IGNORECASE)

    # Multi-line pre-processing: join "GRAND\nTOTAL" if split by OCR
    joined_lines_by_page: List[Tuple[int, List[str]]] = []
    for p_num, lines in all_lines_by_page:
        merged: List[str] = []
        skip_next = False
        for i, line in enumerate(lines):
            if skip_next:
                skip_next = False
                continue
            cleaned_line = clean(line).strip()
            if cleaned_line.upper() == "GRAND" and i + 1 < len(lines):
                next_line = clean(lines[i + 1]).strip()
                if next_line.upper().startswith("TOTAL"):
                    merged.append(f"{line} {lines[i + 1]}")
                    skip_next = True
                    continue
            merged.append(line)
        joined_lines_by_page.append((p_num, merged))

    # Same-line pass (on cleaned text)
    for p_num, raw, _ in full_text_by_page:
        # Also handle "GRAND\nTOTAL" in raw text
        norm_raw = re.sub(r"(?i)\bGRAND\s*\n\s*TOTAL\b", "GRAND TOTAL", raw)
        for line in clean(norm_raw).splitlines():
            line = line.strip()
            if _TOTAL_HEADER.match(line):
                continue
            for keyword in kw_pat.finditer(line):
                candidates = _amount_candidates(line[keyword.end():])
                if not candidates:
                    before = _amount_candidates(line[:keyword.start()])
                    candidates = before[-1:]
                for value, token in candidates:
                    if skip_if_vat_number and value > 999_999 and "." not in token:
                        continue
                    # Reject row numbers (e.g. "Total" followed by line 1)
                    if value <= Decimal("1") and len(token) <= 1:
                        continue
                    return value, p_num, line

    # Label-above-value pass
    for p_num, lines in joined_lines_by_page:
        for i, line in enumerate(lines):
            cln = clean(line).strip()
            if not kw_pat.search(cln):
                continue
            if _TOTAL_HEADER.match(cln):
                continue
            # Check if this "Total" is a table column header (preceded by Unit Price / Qty)
            if i > 0:
                prev_line = clean(lines[i - 1]).strip().lower()
                if prev_line in ("unit price", "price", "rate", "qty", "quantity", "description"):
                    # Check if next line is a row number like "1", "2"
                    if i + 1 < len(lines) and re.match(r"^\d{1,2}$", clean(lines[i + 1]).strip()):
                        continue
            for j in range(i + 1, min(i + 4, len(lines))):
                nxt = clean(lines[j]).strip()
                if not nxt:
                    continue
                if kw_pat.search(nxt):
                    break
                candidates = _amount_candidates(nxt)
                if not candidates:
                    continue
                for value, token in candidates:
                    if skip_if_vat_number and value > 999_999 and "." not in token:
                        continue
                    # Reject line item index numbers like "1"
                    if value <= Decimal("1") and len(token) <= 1:
                        continue
                    return value, p_num, f"{line}\n{lines[j]}"
                break

    return None


# ── PO reference extraction ───────────────────────────────────────────────────

def extract_po_reference(
    full_text_by_page: List[Tuple[int, str, Any]],
    all_lines_by_page: List[Tuple[int, List[str]]],
    exclude_id: Optional[str] = None,
) -> Optional[Tuple[str, int, str, str]]:
    """Extract PO reference with strong false-positive filtering."""

    # Keyword patterns for PO reference
    same_patterns = [
        r"linked\s+po",
        r"p\.?o\.?\s+number",
        r"po\s*[#:]",
        r"purchase\s+order\s+(?:no\.?|number|#|ref(?:erence)?)",
        r"po\s+no\.?",
        r"po\s+ref(?:erence)?",
        r"against\s+p\.?o\.?",
        r"your\s+po",
        r"customer\s+po",
        r"order\s+ref(?:erence)?",
    ]
    label_patterns = [
        r"linked\s+po",
        r"po\s+(?:number|reference|no\.?)",
        r"purchase\s+order\s+no\.?",
        r"order\s+no\.?",
        r"order\s+number",
        r"po\s*#",
    ]
    # NOTE: bare "ORDER NO." / "PO NUMBER" labels are common on these invoices
    # The value must be PO-like (has digits, length >= 4)

    result = extract_doc_number(
        full_text_by_page, all_lines_by_page,
        same_line_patterns=same_patterns,
        label_patterns=label_patterns,
        fallback_standalone=r"\b(PO[-\/]\w{3,}|SO\d{4,})\b",
    )
    if result:
        val = result[0]
        if exclude_id and val == exclude_id:
            return None
        if _PO_REF_SKIP.match(val):
            return None
        if not _valid_id(val):
            return None
        return result

    return None


# ── Supplier name extraction ───────────────────────────────────────────────────

_COMPANY_SUFFIX = re.compile(
    r"\b([A-Z][A-Za-z]{2,}[A-Za-z0-9\s&.\-']{0,50}"
    r"(?:\s+(?:PLC|LLC|Ltd|Limited|Inc|Incorporated|LLP|GmbH|Pvt|Corp|Corporation|Company|Co\.?)))\b",
)
_SKIP_SUPPLIER = re.compile(
    r"^(and|the|to|from|customer|buyer|supplier and customer|ship|bill|deliver"
    r"|invoice|purchase|related|linked|synthetic|page|document|unit|kingdom"
    r"|please|payment|all|this|note|vat|gbp|usd|eur|salesperson|attn|phone"
    r"|fax|email|item|description|qty|quantity|amount|price|total|subtotal"
    r"|freight|tax|number|date|order|no\.|each|disc\.?)$",
    re.I,
)


_SUPPLIER_LABEL = re.compile(
    r"^(?:vendor|supplier|seller|consignor|issued\s+by|bill(?:ed)?\s+from"
    r"|remit\s+to|from)\s*[:\-]?\s*$",
    re.I,
)
_SUPPLIER_SAME = re.compile(
    r"(?:vendor|supplier|seller|consignor|issued\s+by|bill(?:ed)?\s+from|remit\s+to|from)"
    r"\s*[:\-]\s*([^\n|]{3,90})",
    re.I,
)


def _supplier_candidate(text: Any) -> Optional[str]:
    name = re.sub(r"\s+", " ", str(text or "")).strip(" \t|,.;:")
    if not name or len(name) > 80 or len(name) < 3:
        return None
    if _SKIP_SUPPLIER.match(name):
        return None
    if re.search(r"\b(?:deliver|ship|bill|sold|remit)\s+to\b", name, re.I):
        return None
    if re.search(
        r"\b(?:united states|usa|p\.?o\.?\s+box|street|avenue|suite|floor|road"
        r"|blvd|drive|phone|fax|email|www\.)\b|@",
        name,
        re.I,
    ):
        return None
    if not re.search(r"[A-Za-z]{2}", name):
        return None
    return name


def extract_supplier(
    full_text_by_page: List[Tuple[int, str, Any]],
    all_lines_by_page: List[Tuple[int, List[str]]],
) -> Optional[Tuple[str, int, str, str]]:
    """Return (name, page_num, context, method) or None."""

    # Strategy 1: label such as VENDOR on its own line, value below it
    for p_num, lines in all_lines_by_page:
        for i, line in enumerate(lines):
            if not _SUPPLIER_LABEL.match(clean(line).strip()):
                continue
            for j in range(i + 1, min(i + 4, len(lines))):
                raw_candidate = clean(lines[j]).strip()
                if not raw_candidate:
                    continue
                if re.search(r"\b(?:deliver|ship|bill|sold)\s+to\b", raw_candidate, re.I):
                    break
                name = _supplier_candidate(raw_candidate)
                if name:
                    return name, p_num, f"{line}\n{lines[j]}", "LABEL_ABOVE_VALUE"
            break

    # Strategy 2: same-line keyword anchor
    for p_num, raw, _ in full_text_by_page:
        for match in _SUPPLIER_SAME.finditer(clean(raw)):
            candidate = re.split(r"\s{3,}|\t|\|", match.group(1))[0]
            name = _supplier_candidate(candidate)
            if name:
                return name, p_num, match.group(0), "KEYWORD_ANCHOR"

    # Strategy 3: line-based company suffix fallback
    for p_num, lines in all_lines_by_page:
        for line in lines:
            if re.search(r"\b(?:deliver|ship|bill|sold)\s+to\b", line, re.I):
                continue
            for match in _COMPANY_SUFFIX.finditer(clean(line)):
                name = _supplier_candidate(match.group(1))
                if name and len(name) > 5:
                    return name, p_num, line, "COMPANY_SUFFIX"

    return None


# ── Date extraction ───────────────────────────────────────────────────────────

def extract_date(
    full_text_by_page: List[Tuple[int, str, Any]],
    all_lines_by_page: List[Tuple[int, List[str]]],
    keyword_patterns: List[str],
) -> Optional[Tuple[str, int, str]]:
    """Return (iso_date_string, page_num, context) or None."""

    kw_full = re.compile(
        r"(?:" + "|".join(keyword_patterns) + r")\s*[:\-]?\s*"
        r"([0-9A-Za-z][0-9A-Za-z\s,\-\/\.]{3,24})",
        re.IGNORECASE,
    )

    # Same-line
    for p_num, raw, _ in full_text_by_page:
        m = kw_full.search(raw)
        if m:
            date_str = m.group(1).strip().split("\n")[0][:25]
            parsed, _ = parse_date_value(date_str)
            if parsed:
                return str(parsed), p_num, m.group(0)

    # Label-above-value (handles "DATE\n11/06/2023")
    label_rx = re.compile(
        r"^(?:" + "|".join(keyword_patterns) + r")\s*[:\-]?\s*$",
        re.IGNORECASE,
    )
    for p_num, lines in all_lines_by_page:
        for i, line in enumerate(lines):
            cln = clean(line).strip()
            if label_rx.match(cln):
                for j in range(i + 1, min(i + 3, len(lines))):
                    candidate = clean(lines[j]).strip()[:25]
                    if not candidate:
                        continue
                    parsed, _ = parse_date_value(candidate)
                    if parsed:
                        return str(parsed), p_num, f"{line}\n{lines[j]}"
                    break  # only try the immediately next line

    return None


# ── Currency extraction ───────────────────────────────────────────────────────

_CURR_PAT = re.compile(
    r"\b(PKR|USD|GBP|EUR|INR|AED|SAR|CAD|AUD|CHF|JPY|Rs\.?|Rupees?)\b|([£€\$¥₹₽])",
    re.IGNORECASE,
)
_SYM_MAP = {
    "£": "GBP", "€": "EUR", "$": "USD", "¥": "JPY", "₹": "INR", "₽": "RUB",
    "Rs.": "PKR", "Rs": "PKR", "rupees": "PKR", "rupee": "PKR", "rs": "PKR", "rs.": "PKR",
}


def extract_currency(
    full_text_by_page: List[Tuple[int, str, Any]],
) -> Optional[Tuple[str, int, str, Optional[str]]]:
    for p_num, raw, _ in full_text_by_page:
        m = _CURR_PAT.search(raw)
        if m:
            raw_curr = (m.group(1) or m.group(2)).strip()
            if raw_curr in _SYM_MAP:
                raw_curr = _SYM_MAP[raw_curr]
            code, warn = normalize_currency_code(raw_curr)
            return code, p_num, m.group(0), warn
    return None


# ── Line-item table extraction ─────────────────────────────────────────────────

_UOM_PAT = re.compile(
    r"^(Case|Pcs|Unit|Kg|Box(?:es)?|Ea|Each|Bag(?:s)?|Ltr|Set|Roll|Carton|Pack(?:s)?)$",
    re.IGNORECASE,
)
_SKU_PAT = re.compile(r"^[A-Z]{1,4}-[A-Z0-9]{2,}-?[A-Z0-9]*$")
_NUMERIC_GLUE = {"@", "|", "-", "-", "-", "�", "?", "%", "USD", "GBP", "EUR", "CAD", "AUD"}
_FOOTER_PAT = re.compile(
    r"^(?:subtotal|sub-total|total|payment|notes?|please|authorised|authorized"
    r"|page\s*\d|bank:|iban:|account:)",
    re.I,
)
_GRN_FIELDS = [
    "ordered_quantity", "received_quantity", "rejected_quantity", "accepted_quantity",
]


def _numeric_value(token: str) -> Optional[str]:
    value = token.strip().replace(",", "")
    if value.startswith("(") and value.endswith(")"):
        value = value[1:-1]
    value = value.lstrip("$£€¥₹").strip()
    if not re.fullmatch(r"-?\d+(?:\.\d+)?", value):
        return None
    return value


def _numeric_tail(tokens: List[str]) -> Tuple[int, List[Tuple[int, str]]]:
    numbers: List[Tuple[int, str]] = []
    start = len(tokens)
    for index in range(len(tokens) - 1, -1, -1):
        token = tokens[index]
        value = _numeric_value(token)
        if value is not None:
            numbers.append((index, value))
            start = index
            continue
        if _UOM_PAT.match(token) or token in _NUMERIC_GLUE or not any(
            char.isalnum() for char in token
        ):
            continue
        break
    numbers.reverse()
    return start, numbers


def _select_line_values(
    item_fields: List[str],
    numbers: List[Tuple[int, str]],
    tokens: List[str],
) -> Tuple[Dict[str, Optional[str]], int]:
    values = [value for _, value in numbers]
    decimals = [Decimal(value) for value in values]

    if item_fields == _GRN_FIELDS:
        selected = numbers[-4:]
        mapped: Dict[str, Optional[str]] = {field: None for field in item_fields}
        if len(selected) >= 4:
            mapped["ordered_quantity"] = selected[0][1]
            mapped["received_quantity"] = selected[1][1]
            mapped["accepted_quantity"] = selected[2][1]
            mapped["rejected_quantity"] = selected[3][1]
        elif len(selected) == 3:
            mapped["received_quantity"] = selected[0][1]
            mapped["accepted_quantity"] = selected[1][1]
            mapped["rejected_quantity"] = selected[2][1]
        elif len(selected) == 2:
            mapped["received_quantity"] = selected[0][1]
            mapped["accepted_quantity"] = selected[1][1]
        elif len(selected) == 1:
            mapped["received_quantity"] = selected[0][1]
        return mapped, selected[0][0] if selected else len(values)

    if item_fields == ["quantity", "unit_price", "line_total"] and len(decimals) >= 3:
        start = len(decimals) - 3
        for candidate in range(len(decimals) - 3, -1, -1):
            quantity, price, total = decimals[candidate:candidate + 3]
            if abs(quantity * price - total) <= Decimal("0.02"):
                start = candidate
                break
        selected = numbers[start:start + 3]
        return (
            {
                "quantity": selected[0][1],
                "unit_price": selected[1][1],
                "line_total": selected[2][1],
            },
            selected[0][0],
        )

    if len(item_fields) == 1 and numbers:
        chosen = numbers[-1]
        for number_index, (token_index, value) in enumerate(numbers):
            if token_index + 1 < len(tokens) and _UOM_PAT.match(tokens[token_index + 1]):
                chosen = (token_index, value)
                break
        return {item_fields[0]: chosen[1]}, chosen[0]

    count = min(len(item_fields), len(numbers))
    selected = numbers[-count:]
    mapped = {field: None for field in item_fields}
    for index, (_, value) in enumerate(selected):
        mapped[item_fields[index]] = value
    return mapped, selected[0][0] if selected else len(values)


def _item_uom(tokens: List[str], numbers: List[Tuple[int, str]]) -> str:
    for index, _ in numbers:
        if index + 1 < len(tokens) and _UOM_PAT.match(tokens[index + 1]):
            return tokens[index + 1].lower()
    return "each"


def _clean_description(tokens: List[str]) -> str:
    while tokens and (
        _UOM_PAT.match(tokens[-1])
        or tokens[-1] in _NUMERIC_GLUE
        or not any(char.isalnum() for char in tokens[-1])
        or re.fullmatch(r"\d{1,3}", tokens[-1])
    ):
        tokens = tokens[:-1]
    description = re.sub(r"\s+", " ", " ".join(tokens)).strip(" .,-|")
    return description[:300]


def extract_line_items_table(
    full_text_by_page: List[Tuple[int, str, Any]],
    item_fields: List[str],
) -> List[Dict[str, Any]]:
    """Parse inline and multi-line item rows, accumulating items across all pages."""

    items: List[Dict[str, Any]] = []
    needed = len(item_fields)
    minimum = 1 if item_fields == _GRN_FIELDS else needed

    for p_num, raw, _ in full_text_by_page:
        lines = [line.strip() for line in clean(raw).splitlines() if line.strip()]
        index = 0
        while index < len(lines):
            tokens = lines[index].split()
            if not tokens or not _SKU_PAT.match(tokens[0]):
                index += 1
                continue

            sku = tokens[0]
            rest = tokens[1:]
            tail_start, inline_numbers = _numeric_tail(rest)
            desc_parts: List[str] = []
            data_tokens: List[str] = []
            numbers: List[Tuple[int, str]] = []
            last_line = index
            inline_row = len(inline_numbers) >= minimum

            if inline_row:
                data_tokens = rest
                numbers = inline_numbers
            else:
                desc_parts = list(rest)
                collected: List[Tuple[int, str]] = []
                for next_index in range(index + 1, min(index + 7, len(lines))):
                    next_tokens = lines[next_index].split()
                    if not next_tokens:
                        continue
                    if _SKU_PAT.match(next_tokens[0]) or _FOOTER_PAT.match(lines[next_index]):
                        break
                    line_tail_start, line_numbers = _numeric_tail(next_tokens)
                    last_line = next_index
                    if line_numbers:
                        if len(line_numbers) >= minimum:
                            data_tokens = next_tokens
                            numbers = line_numbers
                            break
                        prefix = next_tokens[:line_tail_start]
                        if prefix:
                            desc_parts.extend(prefix)
                        collected.extend(line_numbers)
                        if len(collected) >= minimum:
                            numbers = collected
                            data_tokens = []
                            break
                    else:
                        desc_parts.extend(next_tokens)

                if len(numbers) < minimum:
                    index = max(index + 1, last_line + 1)
                    continue

            mapped, first_number_index = _select_line_values(item_fields, numbers, data_tokens or rest)
            if not mapped or all(value is None for value in mapped.values()):
                index = max(index + 1, last_line + 1)
                continue

            if inline_row:
                inline_desc = rest[:first_number_index]
            elif data_tokens:
                data_tail_start, _ = _numeric_tail(data_tokens)
                inline_desc = data_tokens[:data_tail_start]
            else:
                inline_desc = []
            description = _clean_description(list(desc_parts) + list(inline_desc))
            if not description:
                index = max(index + 1, last_line + 1)
                continue

            entry: Dict[str, Any] = {
                "item_code": sku,
                "item_description": description,
                "unit_of_measure": _item_uom(data_tokens or rest, numbers),
                "page_number": p_num,
            }
            entry.update(mapped)
            items.append(entry)
            index = max(index + 1, last_line + 1)

    return items
