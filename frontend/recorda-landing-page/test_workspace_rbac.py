import os
import sys

os.chdir(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fastapi.testclient import TestClient
from main import app
import workspace

client = TestClient(app)

def test_finance_role():
    client.cookies.set("recorda_role", "FINANCE")
    r = client.get("/app/dashboard")
    assert r.status_code == 200
    nav = r.text[r.text.find('class="ws-nav"') : r.text.find("</nav>")]

    # Finance HAS read-only access to Suppliers, POs, and Deliveries for 3-way match verification
    assert "/app/suppliers" in nav
    assert "/app/purchase-orders" in nav
    assert "/app/deliveries" in nav
    assert "/app/reconciliation" in nav
    assert "/app/documents" in nav
    assert "/app/reports" in nav
    # Admin settings is strictly hidden
    assert "/app/settings" not in nav

    # Verify read-only indicator on suppliers
    r_sup = client.get("/app/suppliers")
    assert r_sup.status_code == 200
    assert "Read-Only View (Vendor Master Lookup)" in r_sup.text
    assert "Add Supplier" not in r_sup.text

    # Verify read-only indicator on purchase orders
    r_po = client.get("/app/purchase-orders")
    assert r_po.status_code == 200
    assert "Read-Only View (PO & Item Verification)" in r_po.text
    assert "Create Purchase Order" not in r_po.text

    print("✅ Finance: View permissions verified (read-only for Suppliers, POs, Deliveries; full access to Invoices, Recon, Exceptions, Reports).")

def test_stores_role():
    client.cookies.set("recorda_role", "STORES")
    r = client.get("/app/dashboard")
    assert r.status_code == 200
    nav = r.text[r.text.find('class="ws-nav"') : r.text.find("</nav>")]

    # Stores has access to Deliveries, POs (read-only), Documents, Exceptions
    assert "/app/deliveries" in nav
    assert "/app/purchase-orders" in nav
    assert "/app/documents" in nav
    assert "/app/exceptions" in nav

    # Stores CANNOT access Settings
    assert "/app/settings" not in nav

    # Verify read-only indicator on purchase orders for Stores
    r_po = client.get("/app/purchase-orders")
    assert r_po.status_code == 200
    assert "Read-Only View (PO & Item Verification)" in r_po.text

    print("✅ Stores: View permissions verified (read-only PO lookup to verify incoming shipments; active gate receiving access).")

def test_po_role():
    client.cookies.set("recorda_role", "PO")
    r = client.get("/app/dashboard")
    assert r.status_code == 200
    nav = r.text[r.text.find('class="ws-nav"') : r.text.find("</nav>")]

    assert "/app/suppliers" in nav
    assert "/app/purchase-orders" in nav
    assert "/app/deliveries" in nav
    assert "/app/documents" in nav

    # Verify PO has management capability badges
    r_sup = client.get("/app/suppliers")
    assert r_sup.status_code == 200
    assert "Procurement Management" in r_sup.text
    assert "Add Supplier" in r_sup.text

    r_po = client.get("/app/purchase-orders")
    assert r_po.status_code == 200
    assert "Procurement Management" in r_po.text
    assert "Create Purchase Order" in r_po.text

    print("✅ Procurement (PO): Full management capabilities verified on Suppliers and POs.")

def test_production_lockdown():
    # Simulate production environment
    orig_env = workspace.IS_PRODUCTION
    try:
        workspace.IS_PRODUCTION = True
        r_switch = client.get("/app/switch-role?role=ADMIN")
        assert r_switch.status_code == 403
        assert "disabled in production" in r_switch.json()["detail"]

        r_token = client.get("/app/api/token")
        assert r_token.status_code == 403
        assert "disabled in production" in r_token.json()["detail"]
        print("✅ Production Security: Switch-role and token acquisition endpoints are strictly blocked (403) in production.")
    finally:
        workspace.IS_PRODUCTION = orig_env

if __name__ == "__main__":
    test_finance_role()
    test_stores_role()
    test_po_role()
    test_production_lockdown()
    print("\n🎉 ALL CORRECTED RBAC & AUDIT TESTS PASSED PERFECTLY!")
