# Cell 10a: Extractor v2, part 1 - OCR-tolerant IDs and total labels, discount column, unparsed-row guard, arithmetic checks
import re
from decimal import Decimal as D
from datetime import datetime
import numpy as np
from rapidfuzz import fuzz
from packages.ai_engine import recorda_cells as C

SKU = r"[A-Z]{1,3}-[A-Z0-9]{2,}(?:-[A-Z0-9]+)*"
MONEY = r"\$\s*([\d,]+\.\d{2})"
ID = r"([A-Za-z0-9][A-Za-z0-9\-/]{3,}?)(?=Date|Delivery|[^A-Za-z0-9\-/]|$)"
NUM_RE = re.compile(r"(?:Number|PO No\.|Order No\.|Challan No\.|DC No\.|GRN No\.|Receipt No\.|Invoice No\.|Inv #)\s*:?\s*" + ID)
REF_RE = re.compile(r"(?:PO reference|PO number|Against PO|PO ref\.|Your PO|Order ref|Customer PO)\s*:?\s*" + ID)
DATE_RE = re.compile(r"Delivery date\s*:?\s*(\d{1,2} [A-Za-z]{3} \d{4}|\d{2}/\d{2}/\d{4}|\d{4}-\d{2}-\d{2})")
DISC = r"(?:[-\-]|\d+(?:\.\d+)?%?)?"
PRICED = re.compile(rf"^({SKU})\s+(.+?)\s+(\d[\d,]*)\s+{MONEY}\s+{DISC}\s*{MONEY}$")
ROWS = {"PO": PRICED, "INVOICE": PRICED,
        "DC": re.compile(rf"^({SKU})\s+(.+?)\s+(\d[\d,]*)$"),
        "GRN": re.compile(rf"^({SKU})\s+(.+?)\s+(\d[\d,]*)\s+(\d[\d,]*)\s+(\d[\d,]*)\s+(\d[\d,]*)$")}
TOT_WORDS = ("subtotal", "freight", "tax", "total")
FIELDS = ["number", "po_ref", "delivery_date", "supplier", "buyer", "items", "totals"]

dec = lambda s: D(s.replace(",", ""))

def parse_date(s):
    for f in ("%d %b %Y", "%m/%d/%Y", "%Y-%m-%d"):
        try: return datetime.strptime(s, f).date().isoformat()
        except ValueError: pass
    return None

def fix_id(s):                                                 # repair OCR look-alikes by position (letter parts vs digit parts)
    out = []
    for g in s.split("-"):
        if re.fullmatch(r"[0-9lIO]+", g) and re.search(r"\d", g): g = g.translate(str.maketrans("lIO", "110"))
        elif re.fullmatch(r"[A-Za-z01]+", g): g = g.translate(str.maketrans("l01", "IOI"))
        out.append(g)
    return "-".join(out)

def find_party(text, names):
    if not names: return None
    low = text.lower()
    hit = [n for n in names if n.lower() in low]
    if hit: return max(hit, key=len)
    best = max(names, key=lambda n: fuzz.partial_ratio(n.lower(), low))
    return best if fuzz.partial_ratio(best.lower(), low) >= 90 else None

def table_region(lines):                                       # lines between the 'Item ...' header and the first totals line
    start = next((i for i, l in enumerate(lines) if re.search(r"\bItem\b.*\b(?:Description|Qty|Ordered|Dispatched)\b", l)), None)
    if start is None: return []
    for i in range(start + 1, len(lines)):
        w = re.match(r"[A-Za-z]+", lines[i])
        if w and len(w.group(0)) >= 3 and not re.match(SKU, lines[i]) and max(fuzz.ratio(w.group(0).lower(), k) for k in TOT_WORDS) >= 75:
            return lines[start + 1:i]
    return lines[start + 1:]

def get_totals(lines):                                         # label matched fuzzily, so 'Subtttal' still counts as subtotal
    out = dict.fromkeys(TOT_WORDS)
    for l in lines:
        if re.match(SKU, l): continue
        for m in re.finditer(r"([A-Za-z]{3,})\s*[\d.%]*\s*" + MONEY, l):
            lab, sc = max(((k, fuzz.ratio(m.group(1).lower(), k)) for k in TOT_WORDS), key=lambda x: x[1])
            if sc >= 75 and out[lab] is None: out[lab] = dec(m.group(2))
    return out

def checks_ok(o):                                              # arithmetic self-checks; failure -> human review
    if o["unparsed"]: return False
    if o["kind"] in ("PO", "INVOICE"):
        if not o["items"] or any(o[k] is None for k in TOT_WORDS): return False
        if any(abs(i["qty"] * i["price"] - i["amount"]) > D("0.01") for i in o["items"]): return False
        if abs(sum(i["amount"] for i in o["items"]) - o["subtotal"]) > D("0.02"): return False
        return abs(o["subtotal"] + o["freight"] + o["tax"] - o["total"]) <= D("0.02")
    if o["kind"] == "GRN":
        tot = o.get("grn_totals", {})
        return (bool(o["items"]) and all(i["received"] - i["rejected"] == i["accepted"] for i in o["items"])
                and all(sum(i[k] for i in o["items"]) == v for k, v in tot.items()))
    return bool(o["items"])

def extract(cells, kind, suppliers, buyers):
    lines = [" ".join(l.replace(" | ", " ").split()) for l in C.rows_view(cells)]
    text = "\n".join(lines)
    m = NUM_RE.search(text)
    r = REF_RE.search(text) if kind != "PO" else None
    raw = [m.group(1) if m else None, r.group(1) if r else None]
    if raw[0] is None: raw[0] = geo_value(cells, NUM_LABELS[kind])
    if raw[1] is None and kind != "PO": raw[1] = geo_value(cells, REF_LABELS)
    num, ref = [fix_id(x) if x else x for x in raw]
    d = DATE_RE.search(text) if kind == "PO" else None
    o = dict(kind=kind, number=num, po_ref=ref, repaired=[num, ref] != raw,
             delivery_date=parse_date(d.group(1)) if d else None,
             supplier=find_party(text, suppliers), buyer=find_party(text, buyers), items=[], unparsed=0)
    for l in merge_wrapped(table_region(lines)):
        g = ROWS[kind].match(l)
        if g:
            v = g.groups()
            if kind in ("PO", "INVOICE"):
                o["items"].append(dict(sku=v[0], desc=v[1], qty=toint(v[2]), price=dec(v[3]), amount=dec(v[4])))
            elif kind == "DC":
                o["items"].append(dict(sku=v[0], desc=v[1], dispatched=toint(v[2])))
            else:
                o["items"].append(dict(sku=v[0], desc=v[1], ordered=toint(v[2]), received=toint(v[3]), rejected=toint(v[4]), accepted=toint(v[5])))
        elif re.match(SKU + r"\b", l):
            o["unparsed"] += 1                                  # an item row we could not read -> never silent
    if kind in ("PO", "INVOICE"):
        o.update(get_totals(lines))
    if kind == "GRN":
        o["grn_totals"] = {m.group(1).lower(): toint(m.group(2)) for l in lines
                           for m in re.finditer(r"Total\s+(ordered|received|rejected|accepted)\s+(\d[\d,]*)\b", l)}
    o["checks_ok"] = checks_ok(o)
    return o

def needs_review(o):
    return (not o["checks_ok"]) or o["number"] is None or o["repaired"]
# Cell 10b: Extractor v2, part 2 - scorer that compares one extraction with the answer key (appended to the file)

def _key(items, kind):
    if kind in ("PO", "INVOICE"):
        return sorted((i["sku"], i["qty"], i["price"], i["amount"]) for i in items)
    if kind == "DC":
        return sorted((i["sku"], i["dispatched"]) for i in items)
    return sorted((i["sku"], i["ordered"], i["received"], i["rejected"], i["accepted"]) for i in items)

def score(o, t, kind):
    L = t["lines"]
    num = {"PO": "po_no", "DC": "dc_no", "GRN": "grn_no", "INVOICE": "inv_no"}[kind]
    P = lambda x: D(str(x))
    if kind == "PO":
        gt = sorted((l["sku"], l["ordered"], P(l["price"]), l["ordered"] * P(l["price"])) for l in L)
    elif kind == "INVOICE":
        gt = sorted((l["sku"], l["billed"], P(l["inv_price"]), l["billed"] * P(l["inv_price"])) for l in L)
    elif kind == "DC":
        gt = sorted((l["sku"], l["dispatched"]) for l in L)
    else:
        gt = sorted((l["sku"], l["ordered"], l["dispatched"], l["rejected"], l["accepted"]) for l in L)
    res = dict.fromkeys(FIELDS, np.nan)
    res.update(number=o["number"] == t[num], supplier=o["supplier"] == t["supplier"],
               buyer=o["buyer"] == t["buyer"], items=_key(o["items"], kind) == gt)
    if kind != "PO":
        want = t["po_no"] if (kind in ("DC", "GRN") or t["inv_has_po_ref"]) else None
        res["po_ref"] = o["po_ref"] == want
    else:
        res["delivery_date"] = o["delivery_date"] == str(t["delivery_date"])
    if kind in ("PO", "INVOICE"):
        p = "po" if kind == "PO" else "inv"
        res["totals"] = [o[k] for k in TOT_WORDS] == [P(t[f"{p}_{k}"]) for k in TOT_WORDS]
    out = {k: (float(v) if v == v else np.nan) for k, v in res.items()}
    out["correct"] = all(bool(v) for v in res.values() if v == v)
    return out


NUM_LABELS = {"PO": {"number", "po no.", "order no."}, "DC": {"number", "challan no.", "dc no."},
              "GRN": {"number", "grn no.", "receipt no."}, "INVOICE": {"number", "invoice no.", "inv #"}}
REF_LABELS = {"po reference", "po number", "against po", "po ref.", "your po", "order ref", "customer po"}

def geo_value(cells, labels):                                  # value for a label cell: same row to its right, else the cell just below it
    for c in cells:
        if c[0].strip().strip(":").lower() not in labels: continue
        yc = (c[2] + c[4]) / 2
        right = sorted((d for d in cells if d is not c and abs((d[2] + d[4]) / 2 - yc) < 4 and d[1] >= c[3] - 1), key=lambda d: d[1])
        below = sorted((d for d in cells if 0 < d[2] - c[4] < 25 and abs(d[1] - c[1]) < 15), key=lambda d: d[2])
        for d in right[:1] + below[:1]:
            v = d[0].strip()
            if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9\-/]{3,}", v) and re.search(r"\d", v): return v
    return None


toint = lambda x: int(x.replace(",", ""))

def merge_wrapped(rows):                                       # a SKU wrapped over two lines ('SE-' then 'M236 ...') is joined back into one row
    out, i = [], 0
    while i < len(rows):
        m = re.match(r"^([A-Z]{1,3}-)\s+(.*)$", rows[i])
        n = re.match(r"^([A-Z0-9][A-Z0-9\-]*)(?:\s+(.*))?$", rows[i + 1]) if m and i + 1 < len(rows) else None
        if m and n:
            out.append(f"{m.group(1)}{n.group(1)} {m.group(2)}")
            if n.group(2): out.append(n.group(2))
            i += 2
        else:
            out.append(rows[i]); i += 1
    return out
