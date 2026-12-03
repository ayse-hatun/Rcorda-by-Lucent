# Cell 19a: Matching - link DC / GRN / INVOICE to their PO (exact reference, one-edit fuzzy, supplier+items fallback) and score against the answer key
import re
from decimal import Decimal as D
from rapidfuzz.distance import Levenshtein

def norm_ref(x):
    return re.sub(r"[^A-Z0-9]", "", x.upper()) if x else None

def summarize(o, key, txn_id, kind, mode, review):               # keep only what matching needs, as plain JSON types
    if kind in ("PO", "INVOICE"):
        items = [dict(sku=i["sku"], qty=i["qty"], price=str(i["price"])) for i in o["items"]]
    else:
        items = [dict(sku=i["sku"]) for i in o["items"]]
    return dict(key=key, txn_id=txn_id, kind=kind, mode=mode, number=o["number"], po_ref=o["po_ref"],
                supplier=o["supplier"], buyer=o["buyer"], needs_review=bool(review), items=items)

def lines_of(d):
    return {i["sku"]: (i["qty"], D(i["price"])) for i in d["items"]}

def fallback(d, pos):                                            # invoice with no PO reference: same supplier + buyer, then compare items
    if not d["supplier"] or not d["buyer"]:
        return dict(why="supplier or buyer unreadable")
    mine, cands = lines_of(d), []
    for p in pos:
        if p["supplier"] != d["supplier"] or p["buyer"] != d["buyer"]:
            continue
        theirs = lines_of(p)
        union, both = set(mine) | set(theirs), set(mine) & set(theirs)
        if not union:
            continue
        jac = len(both) / len(union)
        same = sum(1 for s in both if mine[s] == theirs[s]) / len(union)
        cands.append((jac + same, p))
    cands.sort(key=lambda x: -x[0])
    if not cands:
        return dict(why="no PO from this supplier and buyer")
    if cands[0][0] < 1.9:
        return dict(why="items do not match closely")
    if len(cands) > 1 and cands[1][0] > cands[0][0] - 0.2:
        return dict(why="ambiguous: several POs fit")
    return dict(linked=cands[0][1]["key"], method="fallback")

def link(docs):
    pos = [d for d in docs if d["kind"] == "PO"]
    idx = {}
    for p in pos:
        k = norm_ref(p["number"])
        if k:
            idx.setdefault(k, []).append(p)
    out = []
    for d in docs:
        if d["kind"] == "PO":
            continue
        res = dict(key=d["key"], kind=d["kind"], linked=None, method="review", why="")
        ref = norm_ref(d["po_ref"])
        if ref:
            hit = idx.get(ref, [])
            if len(hit) == 1:
                res.update(linked=hit[0]["key"], method="exact")
            elif len(hit) > 1:
                res.update(why="reference matches several POs")
            else:
                near = [p for k, v in idx.items() if Levenshtein.distance(ref, k) <= 1 for p in v]
                if len(near) == 1:
                    res.update(linked=near[0]["key"], method="fuzzy")
                else:
                    res.update(why="reference not found")
        elif d["kind"] == "INVOICE":
            res.update(fallback(d, pos))
        else:
            res.update(why="no reference on document")
        out.append(res)
    return out

def evaluate(docs, links):
    by, rows = {d["key"]: d for d in docs}, []
    for l in links:
        d = by[l["key"]]
        if l["linked"] is None:
            outcome = "review"
        else:
            outcome = "correct" if by[l["linked"]]["txn_id"] == d["txn_id"] else "wrong"
        rows.append(dict(key=l["key"], kind=l["kind"], ref_given=d["po_ref"] is not None, method=l["method"],
                         why=l["why"], outcome=outcome, doc_flagged=d["needs_review"]))
    return rows
# Cell 20a: Matching v2 - verify every reference-based link against the PO's buyer, supplier and items (appended to the file)

def verify(d, p):
    if d["buyer"] and p["buyer"] and d["buyer"] != p["buyer"]:
        return "buyer differs from PO"
    if d["supplier"] and p["supplier"] and d["supplier"] != p["supplier"]:
        return "supplier differs from PO"
    mine = {i["sku"] for i in d["items"]}
    if not mine:
        return "no items to verify against PO"
    if not mine <= {i["sku"] for i in p["items"]}:
        return "items not on the PO"
    return None

def link_verified(docs):
    by = {d["key"]: d for d in docs}
    out = []
    for l in link(docs):
        if l["linked"] is not None and l["method"] in ("exact", "fuzzy"):
            why = verify(by[l["key"]], by[l["linked"]])
            if why:
                l = dict(l, linked=None, method="review", why=why)
        out.append(l)
    return out
# Cell 22a: Matching v3 - a one-character-off reference only SUGGESTS a PO (never auto-links); reusable fault injector and scorer
import random
import pandas as pd

def link_strict(docs):
    by = {d["key"]: d for d in docs}
    out = []
    for l in link(docs):
        if l["method"] == "fuzzy":
            sug = by[l["linked"]]["number"]
            l = dict(l, linked=None, method="review", why=f"reference is one character off a PO (suggested: {sug})")
        elif l["linked"] is not None and l["method"] == "exact":
            why = verify(by[l["key"]], by[l["linked"]])
            if why:
                l = dict(l, linked=None, method="review", why=why)
        out.append(l)
    return out

def inject_faults(docs, seed=7):                                 # same recipe as the Cell 20b stress test
    rng = random.Random(seed)
    pos = [d for d in docs if d["kind"] == "PO"]
    def corrupt_digit(s):
        idx = [i for i, c in enumerate(s) if c.isdigit()]
        if not idx:
            return s
        i = rng.choice(idx)
        return s[:i] + rng.choice([c for c in "0123456789" if c != s[i]]) + s[i + 1:]
    faulty, fault = [], {}
    for d in docs:
        d, f = dict(d), "none"
        if d["kind"] != "PO" and d["po_ref"]:
            x, ref = rng.random(), d["po_ref"]
            if x < .08:
                f, d["po_ref"] = "typo", corrupt_digit(ref)
            elif x < .11:
                f, d["po_ref"] = "wrong_ref", rng.choice([p for p in pos if p["txn_id"] != d["txn_id"]])["number"]
            elif x < .14:
                new = re.sub(r"\d{4}$", "9" + str(rng.randint(100, 999)), ref)
                if new != ref:
                    f, d["po_ref"] = "unknown_ref", new
            elif x < .18:
                f, d["po_ref"] = "missing_ref", None
        fault[d["key"]] = f
        faulty.append(d)
    return faulty, fault

def score_links(docs, fault, links):
    by = {d["key"]: d for d in docs}
    present = {d["txn_id"] for d in docs if d["kind"] == "PO"}
    rows = []
    for l in links:
        d = by[l["key"]]
        ok = l["linked"] is not None and by[l["linked"]]["txn_id"] == d["txn_id"]
        out = "correct link" if ok else ("review" if l["linked"] is None else "WRONG LINK")
        rows.append(dict(key=l["key"], kind=l["kind"], fault=fault[l["key"]], po_in_pool=d["txn_id"] in present,
                         method=l["method"], outcome=out))
    return pd.DataFrame(rows)
