"""Internal workspace shell: navigation config + placeholder routes. No business logic lives here."""
from fastapi import APIRouter, Request
from fastapi.responses import RedirectResponse
from fastapi.templating import Jinja2Templates

router = APIRouter(prefix="/app")
tpl = Jinja2Templates(directory="templates")

# Single source of truth for navigation. Add a page here and it gets a route, a nav link and breadcrumbs.
PAGES = [
    dict(key="dashboard", group="main", path="/app/dashboard", icon="bi-grid-1x2", nav="Overview", title="Overview",
         summary="A live view of open exceptions and reconciliation results.",
         planned=["Open exceptions by type", "Latest validation runs", "Orders waiting on documents"]),
    dict(key="suppliers", group="main", path="/app/suppliers", icon="bi-building", nav="Suppliers", title="Suppliers",
         summary="Register suppliers and keep their details current.",
         planned=["Searchable, paginated supplier list", "Create and edit suppliers", "Unique supplier codes"]),
    dict(key="purchase-orders", group="main", path="/app/purchase-orders", icon="bi-receipt", nav="Purchase Orders", title="Purchase orders",
         summary="Create orders with multiple line items and see how each one is progressing.",
         planned=["Order list linked to suppliers", "Line items and totals", "Delivery schedules per item"]),
    dict(key="deliveries", group="main", path="/app/deliveries", icon="bi-truck", nav="Deliveries", title="Deliveries",
         summary="Follow what was dispatched, what is in transit and what was received.",
         planned=["Partial, early and late deliveries", "Dispatch and receipt tracking", "Schedule amendments"]),
    dict(key="documents", group="main", path="/app/documents", icon="bi-files", nav="Documents", title="Documents",
         summary="Upload originals, review what was extracted, and correct it.",
         planned=["Upload POs, challans, GRNs and invoices", "AI-read fields shown apart from human corrections", "Original files always retained"]),
    dict(key="reconciliation", group="control", path="/app/reconciliation", icon="bi-arrow-left-right", nav="Reconciliation", title="Reconciliation",
         summary="Run rule-based comparisons across related documents and keep the history.",
         planned=["Quantity, price and reference checks", "Saved validation runs you can replay", "Evidence behind every result"]),
    dict(key="exceptions", group="control", path="/app/exceptions", icon="bi-exclamation-diamond", nav="Exceptions", title="Exceptions",
         summary="Investigate and resolve discrepancies, with the full history preserved.",
         planned=["Exception queue with evidence", "Review and resolve", "Status history"]),
    dict(key="reports", group="control", path="/app/reports", icon="bi-bar-chart", nav="Reports", title="Reports",
         summary="Reporting built on real database records.",
         planned=["Reconciliation outcomes", "Exception summaries"]),
    dict(key="settings", group="settings", path="/app/settings", icon="bi-gear", nav="Settings", title="Settings",
         summary="System configuration.",
         planned=["Configuration options will be listed here once they exist"]),
    dict(key="profile", group="settings", path="/app/profile", icon="bi-person-circle", nav="User Profile", title="User profile",
         summary="Account details. Sign-in is planned for the security phase, so there is no account yet.",
         planned=["Profile details", "Role and access, once authentication is built"]),
]
GROUPS = [("main", "Main"), ("control", "Control"), ("settings", "Settings")]

def nav_groups():
    return [dict(id=g, label=label, items=[p for p in PAGES if p["group"] == g]) for g, label in GROUPS]

CUSTOM_TEMPLATES = {
    "dashboard":       "workspace/dashboard.html",
    "exceptions":      "workspace/exceptions.html",
    "reports":         "workspace/reports.html",
    "suppliers":       "workspace/suppliers.html",
    "purchase-orders": "workspace/purchase_orders.html",
    "documents":       "workspace/documents.html",
}

def render(request: Request, page: dict):
    crumbs = [("Workspace", "/app/dashboard")] + ([] if page["key"] == "dashboard" else [(page["title"], None)])
    ctx = dict(page=page, nav=nav_groups(), crumbs=crumbs if len(crumbs) > 1 else [("Workspace", None), (page["title"], None)])
    template = CUSTOM_TEMPLATES.get(page["key"], "workspace/placeholder.html")
    return tpl.TemplateResponse(request, template, ctx)

@router.get("", include_in_schema=False)
def app_root():
    return RedirectResponse("/app/dashboard", status_code=307)

def _register(page: dict):
    @router.get(page["path"].removeprefix("/app"), name=f"app_{page['key']}", include_in_schema=False)
    def view(request: Request):
        return render(request, page)

for _p in PAGES:
    _register(_p)
