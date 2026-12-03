"""Test extraction on all documents and write results."""
import sys, json, urllib.request, urllib.error
sys.path.insert(0, "c:\\Users\\AKUWAT\\Documents\\GitHub\\Recorda")

BASE = "http://127.0.0.1:8000"
OUT  = "c:\\Users\\AKUWAT\\Documents\\GitHub\\Recorda\\scripts\\extraction_test_result.txt"

def api(path, token=None):
    req = urllib.request.Request(BASE + path)
    req.add_header("Accept", "application/json")
    if token: req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read())

def post(path, body=None, token=None):
    data = json.dumps(body or {}).encode()
    req = urllib.request.Request(BASE + path, data=data, method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("Accept", "application/json")
    if token: req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())

out = []
def p(s=""): out.append(str(s)); print(s)

try:
    r = post("/v1/auth/login", {"email":"admin@recorda.local","password":"eSoi-XMCUeUNBgZS"})
    token = r["access_token"]
    p(f"Login: {r['user']['email']}")

    docs = api("/v1/documents", token)
    p(f"Documents: {len(docs)}")

    for doc in docs:
        did   = doc["id"]
        dtype = doc["document_type"]
        fname = doc["file_name"] or "unknown"
        p(f"\n{'='*60}")
        p(f"[{dtype}] {fname}")

        # Re-run extraction to get fresh result with new code
        try:
            ext = post(f"/v1/documents/{did}/extract", token=token)
            fields = ext.get("fields", {})
            items  = ext.get("line_items", [])
            warns  = ext.get("validation_warnings", [])

            # Key field by type
            if dtype == "PURCHASE_ORDER":   kf = fields.get("po_number")
            elif dtype == "SUPPLIER_INVOICE": kf = fields.get("invoice_number")
            elif dtype == "DELIVERY_CHALLAN": kf = fields.get("dc_number")
            else:                             kf = fields.get("grn_number")

            p(f"  status={ext.get('status')} needs_review={ext.get('needs_human_review')}")
            p(f"  id_field={kf}")
            p(f"  supplier={fields.get('supplier_name','')}")
            p(f"  date={fields.get('invoice_date') or fields.get('po_date') or fields.get('dispatch_date') or fields.get('receipt_date')}")
            p(f"  po_ref={fields.get('po_reference')}")
            p(f"  subtotal={fields.get('subtotal')}  tax={fields.get('tax_amount')}  total={fields.get('grand_total')}")
            p(f"  line_items={len(items)}")
            for it in items[:2]:
                p(f"    {it.get('item_description','')[:50]} qty={it.get('quantity')} price={it.get('unit_price')}")
            if warns:
                p(f"  WARNINGS: {[w.get('warning_code') for w in warns]}")
        except Exception as e:
            p(f"  ERROR: {e}")

except Exception as e:
    p(f"FATAL: {e}")
    import traceback; p(traceback.format_exc())

with open(OUT, "w", encoding="utf-8") as f:
    f.write("\n".join(out))
print(f"\nWritten to {OUT}")
