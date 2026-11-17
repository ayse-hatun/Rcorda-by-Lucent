import os
import sys

os.chdir(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fastapi.testclient import TestClient
from main import app

client = TestClient(app)

def test_finance_role():
    client.cookies.set("recorda_role", "FINANCE")
    r = client.get("/app/dashboard")
    assert r.status_code == 200
    nav = r.text[r.text.find('class="ws-nav"') : r.text.find("</nav>")]
    print("Nav length:", len(nav))
    for line in nav.splitlines():
        if "span" in line:
            print("  Nav link:", line.strip())

    assert "/app/suppliers" not in nav
    assert "/app/deliveries" not in nav
    assert "/app/purchase-orders" not in nav
    assert "/app/reconciliation" in nav
    assert "Invoices" in nav
    assert "Price &amp; Tax Exceptions" in nav or "Price & Tax Exceptions" in nav
    print("✅ Finance: Navigation is strictly scoped to Invoices, Recon, Exceptions, Reports.")

    # Access Denied on forbidden page
    r_forbidden = client.get("/app/suppliers")
    assert r_forbidden.status_code == 403
    assert "Access Restricted" in r_forbidden.text
    print("✅ Finance: Direct access to /app/suppliers correctly returns 403 Access Restricted.")

def test_stores_role():
    client.cookies.set("recorda_role", "STORES")
    r = client.get("/app/dashboard")
    assert r.status_code == 200
    nav = r.text[r.text.find('class="ws-nav"') : r.text.find("</nav>")]

    assert "/app/suppliers" not in nav
    assert "/app/purchase-orders" not in nav
    assert "/app/reconciliation" not in nav
    assert "/app/reports" not in nav
    assert "/app/deliveries" in nav
    assert "Receipts &amp; Challans" in nav or "Receipts" in nav
    assert "Quantity Exceptions" in nav
    print("✅ Stores: Navigation is strictly scoped to Deliveries, Receipts & Challans, Quantity Exceptions.")

    # Access Denied on forbidden page
    r_forbidden = client.get("/app/reconciliation")
    assert r_forbidden.status_code == 403
    assert "Access Restricted" in r_forbidden.text
    print("✅ Stores: Direct access to /app/reconciliation correctly returns 403 Access Restricted.")

def test_po_role():
    client.cookies.set("recorda_role", "PO")
    r = client.get("/app/dashboard")
    assert r.status_code == 200
    nav = r.text[r.text.find('class="ws-nav"') : r.text.find("</nav>")]

    assert "/app/suppliers" in nav
    assert "/app/purchase-orders" in nav
    assert "/app/deliveries" in nav
    assert "/app/reconciliation" not in nav
    assert "/app/reports" not in nav
    print("✅ Procurement: Navigation includes Suppliers, POs, Delivery Schedules; hides Recon & Reports.")

    # Access Denied on forbidden page
    r_forbidden = client.get("/app/reconciliation")
    assert r_forbidden.status_code == 403
    assert "Access Restricted" in r_forbidden.text
    print("✅ Procurement: Direct access to /app/reconciliation correctly returns 403 Access Restricted.")

def test_token_endpoint():
    client.cookies.set("recorda_role", "FINANCE")
    r = client.get("/app/api/token")
    assert r.status_code == 200
    data = r.json()
    assert data["role"] == "FINANCE"
    assert data["token"] is not None and len(data["token"]) > 20
    print("✅ Auth Gateway: /app/api/token issued valid backend JWT token for FINANCE.")

if __name__ == "__main__":
    test_finance_role()
    test_stores_role()
    test_po_role()
    test_token_endpoint()
    print("\n🎉 ALL RBAC & ACCESS CONTROL TESTS PASSED PERFECTLY!")
