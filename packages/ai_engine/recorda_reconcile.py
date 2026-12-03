# Cell 23a: Reconciliation engine (Decimal, tolerances 0% qty / 1% price) + full document summary + unit tests
from collections import defaultdict
from datetime import date
from decimal import Decimal as D

QTY_TOL_PCT, PRICE_TOL_PCT = D("0"), D("1")

def full_summary(o, key, txn_id, kind, mode, review):            # everything matching and reconciliation need from one extracted document
    items = [{k: (str(v) if isinstance(v, D) else v) for k, v in i.items() if k != "desc"} for i in o["items"]]
    return dict(key=key, txn_id=txn_id, kind=kind, mode=mode, number=o["number"], po_ref=o["po_ref"],
                supplier=o["supplier"], buyer=o["buyer"], delivery_date=o["delivery_date"],
                needs_review=bool(review), items=items)

def _sum(docs, field):
    t = defaultdict(int)
    for d in docs:
        for i in d["items"]:
            t[i["sku"]] += i[field]
    return t

def reconcile(po, dcs, grns, invs, as_of):
    ex, uniq, seen = set(), [], set()
    for inv in invs:                                             # the same invoice number twice = duplicate billing, counted once
        if inv["number"] in seen:
            ex.add("DUPLICATE_INVOICE")
            continue
        seen.add(inv["number"])
        uniq.append(inv)
    ordered, disp = _sum([po], "qty"), _sum(dcs, "dispatched")
    acc, billed = _sum(grns, "accepted"), _sum(uniq, "qty")
    po_price = {i["sku"]: D(i["price"]) for i in po["items"]}

    if not dcs: ex.add("MISSING_DC")
    if not grns: ex.add("MISSING_GRN")
    if grns and any(acc[s] < q for s, q in ordered.items()): ex.add("SHORT_DELIVERY")
    if grns and any(acc[s] > q for s, q in ordered.items()): ex.add("OVER_DELIVERY")
    if uniq and grns and any(b > acc[s] * (100 + QTY_TOL_PCT) / 100 for s, b in billed.items()): ex.add("INV_OVER_ACCEPTED")
    if uniq and dcs and any(b > disp[s] * (100 + QTY_TOL_PCT) / 100 for s, b in billed.items()): ex.add("INV_OVER_DISPATCHED")
    for inv in uniq:
        for i in inv["items"]:
            p = po_price.get(i["sku"])
            if p and abs(D(i["price"]) - p) * 100 > PRICE_TOL_PCT * p: ex.add("PRICE_MISMATCH")
    if po.get("delivery_date") and date.fromisoformat(po["delivery_date"]) < as_of and any(acc[s] < q for s, q in ordered.items()):
        ex.add("OVERDUE")
    lines = [dict(sku=s, ordered=q, dispatched=disp[s], accepted=acc[s], billed=billed[s],
                  outstanding=q - acc[s], in_transit=max(disp[s] - acc[s], 0)) for s, q in ordered.items()]
    return dict(exceptions=sorted(ex), lines=lines)

# ---------------- unit tests (written from the spec, independent of the data generator) ----------------
def _po(items, delivery="2025-08-01"):
    return dict(kind="PO", number="PO-1", delivery_date=delivery, items=[dict(sku=s, qty=q, price=p) for s, q, p in items])
def _dc(items): return dict(kind="DC", number="DC-1", items=[dict(sku=s, dispatched=q) for s, q in items])
def _grn(items): return dict(kind="GRN", number="GRN-1", items=[dict(sku=s, accepted=q) for s, q in items])
def _inv(items, number="INV-1"): return dict(kind="INVOICE", number=number, items=[dict(sku=s, qty=q, price=p) for s, q, p in items])

def run_unit_tests():
    A, results = date(2025, 7, 1), []
    def check(name, got, want):
        assert got == want, f"FAILED {name}: got {got}, expected {want}"
        results.append(name)
    base = lambda **k: reconcile(**{**dict(po=_po([("A", 100, "10.00")]), dcs=[_dc([("A", 100)])],
                                           grns=[_grn([("A", 100)])], invs=[_inv([("A", 100, "10.00")])], as_of=A), **k})["exceptions"]
    check("clean transaction has no exceptions", base(), [])
    r = reconcile(_po([("A", 100, "10.00")]), [_dc([("A", 60)])], [_grn([("A", 50)])], [_inv([("A", 100, "10.00")])], A)
    check("ABC Supplies: exceptions", r["exceptions"], ["INV_OVER_ACCEPTED", "INV_OVER_DISPATCHED", "SHORT_DELIVERY"])
    check("ABC Supplies: outstanding 50, in transit 10, billed 100",
          (r["lines"][0]["outstanding"], r["lines"][0]["in_transit"], r["lines"][0]["billed"]), (50, 10, 100))
    check("ABC Supplies past its delivery date is also overdue",
          reconcile(_po([("A", 100, "10.00")], "2025-06-01"), [_dc([("A", 60)])], [_grn([("A", 50)])],
                    [_inv([("A", 100, "10.00")])], A)["exceptions"],
          ["INV_OVER_ACCEPTED", "INV_OVER_DISPATCHED", "OVERDUE", "SHORT_DELIVERY"])
    check("price exactly 1.00% above PO is within tolerance", base(invs=[_inv([("A", 100, "10.10")])]), [])
    check("price 1.01% above PO is a mismatch", base(invs=[_inv([("A", 100, "10.101")])]), ["PRICE_MISMATCH"])
    check("price 1.10% below PO is a mismatch", base(invs=[_inv([("A", 100, "9.89")])]), ["PRICE_MISMATCH"])
    check("billed 100 vs accepted 100 passes", base(), [])
    check("billed 101 vs accepted 100 is flagged (0% tolerance)",
          base(invs=[_inv([("A", 101, "10.00")])]), ["INV_OVER_ACCEPTED", "INV_OVER_DISPATCHED"])
    check("duplicate invoice flagged and counted once", base(invs=[_inv([("A", 100, "10.00")]), _inv([("A", 100, "10.00")])]),
          ["DUPLICATE_INVOICE"])
    check("missing DC", base(dcs=[]), ["MISSING_DC"])
    check("missing GRN", base(grns=[]), ["MISSING_GRN"])
    check("missing GRN past delivery date is overdue",
          base(po=_po([("A", 100, "10.00")], "2025-06-01"), grns=[]), ["MISSING_GRN", "OVERDUE"])
    check("fully accepted goods are not overdue", base(po=_po([("A", 100, "10.00")], "2025-06-01")), [])
    check("over-delivery", base(grns=[_grn([("A", 110)])], dcs=[_dc([("A", 110)])], invs=[_inv([("A", 110, "10.00")])]), ["OVER_DELIVERY"])
    check("two items, only one short", base(po=_po([("A", 100, "10.00"), ("B", 50, "4.00")]),
          dcs=[_dc([("A", 100), ("B", 50)])], grns=[_grn([("A", 100), ("B", 40)])],
          invs=[_inv([("A", 100, "10.00"), ("B", 40, "4.00")])]), ["SHORT_DELIVERY"])
    return results
