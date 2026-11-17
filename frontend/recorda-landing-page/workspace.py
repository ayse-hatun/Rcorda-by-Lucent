"""Internal workspace shell: role-based navigation, access control & authenticated API gateway."""
from __future__ import annotations

import json
import logging
import urllib.request
from typing import Dict, List, Optional, Set

from fastapi import APIRouter, Cookie, Query, Request
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.templating import Jinja2Templates

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/app")
tpl = Jinja2Templates(directory="templates")

# Role definitions & descriptions
ROLES_METADATA = {
    "FINANCE": {
        "title": "Finance (Accounts Payable)",
        "badge": "💼 Finance",
        "description": "Invoice intake, 3-way reconciliation, price/tax discrepancy resolution",
    },
    "STORES": {
        "title": "Stores & Warehouse",
        "badge": "📦 Stores",
        "description": "Goods receiving, gate intake, delivery challans, GRN verification, quantity shortages",
    },
    "PO": {
        "title": "Procurement",
        "badge": "📝 Procurement",
        "description": "Supplier registration, purchase order creation, delivery milestones",
    },
    "ADMIN": {
        "title": "System Administrator",
        "badge": "🔑 Admin",
        "description": "Full platform visibility, user roles, security audits, and configuration",
    },
}

# Standard users per role for token acquisition
ROLE_CREDENTIALS = {
    "FINANCE": ("finance@recorda.local", "Recorda2026!"),
    "STORES":  ("stores@recorda.local",  "Recorda2026!"),
    "PO":      ("po@recorda.local",      "Recorda2026!"),
    "ADMIN":   ("admin@recorda.local",   "Recorda2026!"),
}

# Single source of truth for navigation with role restrictions.
# Segregation of duties:
# - FINANCE cannot access Suppliers, Purchase Orders, or Deliveries.
# - STORES cannot access Suppliers, Purchase Orders, Reconciliation, or Financial Reports.
# - PO cannot access Reconciliation execution or Financial Reports.
# - ADMIN has full access.
PAGES = [
    dict(
        key="dashboard",
        group="main",
        path="/app/dashboard",
        icon="bi-grid-1x2",
        nav="Overview",
        title="Overview",
        summary="A live view of open exceptions and reconciliation results.",
        roles={"ADMIN", "FINANCE", "STORES", "PO"},
    ),
    dict(
        key="suppliers",
        group="main",
        path="/app/suppliers",
        icon="bi-building",
        nav="Suppliers",
        title="Suppliers & Vendors",
        summary="Register suppliers and maintain approved vendor records.",
        roles={"ADMIN", "PO"},  # Strict: Hidden from Finance and Stores!
    ),
    dict(
        key="purchase-orders",
        group="main",
        path="/app/purchase-orders",
        icon="bi-receipt",
        nav="Purchase Orders",
        title="Purchase Orders",
        summary="Create orders with line items and monitor fulfillment progress.",
        roles={"ADMIN", "PO"},  # Strict: Hidden from Finance and Stores!
    ),
    dict(
        key="deliveries",
        group="main",
        path="/app/deliveries",
        icon="bi-truck",
        nav="Deliveries",
        title="Deliveries & Gate Receipts",
        summary="Follow dispatches, track in-transit goods, and record physical receipts.",
        roles={"ADMIN", "STORES", "PO"},  # Hidden from Finance!
    ),
    dict(
        key="documents",
        group="main",
        path="/app/documents",
        icon="bi-files",
        nav="Documents",
        title="Documents",
        summary="Upload originals, review extracted fields, and verify data.",
        roles={"ADMIN", "FINANCE", "STORES", "PO"},
    ),
    dict(
        key="reconciliation",
        group="control",
        path="/app/reconciliation",
        icon="bi-arrow-left-right",
        nav="3-Way Reconciliation",
        title="Reconciliation",
        summary="Execute deterministic 3-way/4-way comparison across PO, GRN, and Invoice.",
        roles={"ADMIN", "FINANCE"},  # Hidden from Stores and PO!
    ),
    dict(
        key="exceptions",
        group="control",
        path="/app/exceptions",
        icon="bi-exclamation-diamond",
        nav="Exceptions",
        title="Exceptions Queue",
        summary="Investigate and resolve discrepancies according to departmental responsibility.",
        roles={"ADMIN", "FINANCE", "STORES", "PO"},
    ),
    dict(
        key="reports",
        group="control",
        path="/app/reports",
        icon="bi-bar-chart",
        nav="Reports",
        title="Reports & Analytics",
        summary="Reporting built on real database records and reconciliation runs.",
        roles={"ADMIN", "FINANCE"},  # Hidden from Stores and PO!
    ),
    dict(
        key="settings",
        group="settings",
        path="/app/settings",
        icon="bi-gear",
        nav="Settings",
        title="System Settings",
        summary="System configuration and platform administration.",
        roles={"ADMIN"},  # Admin only!
    ),
    dict(
        key="profile",
        group="settings",
        path="/app/profile",
        icon="bi-person-circle",
        nav="User Profile",
        title="User Profile",
        summary="Active session and role permissions.",
        roles={"ADMIN", "FINANCE", "STORES", "PO"},
    ),
]

GROUPS = [("main", "Main"), ("control", "Control"), ("settings", "Settings")]

CUSTOM_TEMPLATES = {
    "dashboard":       "workspace/dashboard.html",
    "exceptions":      "workspace/exceptions.html",
    "reports":         "workspace/reports.html",
    "suppliers":       "workspace/suppliers.html",
    "purchase-orders": "workspace/purchase_orders.html",
    "documents":       "workspace/documents.html",
}

# Cache tokens in memory per role: { role: token }
_TOKEN_CACHE: Dict[str, str] = {}


def get_active_role(request: Request) -> str:
    """Resolve active persona from cookie or query parameter, defaulting to FINANCE."""
    param = request.query_params.get("as_role")
    if param and param.upper() in ROLES_METADATA:
        return param.upper()
    cookie = request.cookies.get("recorda_role")
    if cookie and cookie.upper() in ROLES_METADATA:
        return cookie.upper()
    return "FINANCE"


def nav_groups_for_role(role: str):
    """Filter navigation groups so only pages allowed for the active role are shown."""
    groups = []
    for g_id, label in GROUPS:
        items = []
        for p in PAGES:
            if p["group"] == g_id and role in p.get("roles", set()):
                # Tailor nav label for specific roles if appropriate
                item_copy = dict(p)
                if p["key"] == "documents" and role == "FINANCE":
                    item_copy["nav"] = "Invoices"
                    item_copy["title"] = "Supplier Invoices"
                elif p["key"] == "documents" and role == "STORES":
                    item_copy["nav"] = "Receipts & Challans"
                    item_copy["title"] = "Receipts & Challans (GRN / DC)"
                elif p["key"] == "exceptions" and role == "FINANCE":
                    item_copy["nav"] = "Price & Tax Exceptions"
                elif p["key"] == "exceptions" and role == "STORES":
                    item_copy["nav"] = "Quantity Exceptions"
                items.append(item_copy)
        if items:
            groups.append(dict(id=g_id, label=label, items=items))
    return groups


def render(request: Request, page: dict):
    role = get_active_role(request)

    # Enforce role access control: reject forbidden pages
    if role not in page.get("roles", set()):
        crumbs = [("Workspace", "/app/dashboard"), (page["title"], None)]
        ctx = dict(
            page=page,
            current_role=role,
            role_meta=ROLES_METADATA.get(role, {}),
            nav=nav_groups_for_role(role),
            crumbs=crumbs,
        )
        return tpl.TemplateResponse(request, "workspace/access_denied.html", ctx, status_code=403)

    crumbs = [("Workspace", "/app/dashboard")] + ([] if page["key"] == "dashboard" else [(page["title"], None)])
    ctx = dict(
        page=page,
        current_role=role,
        role_meta=ROLES_METADATA.get(role, {}),
        nav=nav_groups_for_role(role),
        crumbs=crumbs if len(crumbs) > 1 else [("Workspace", None), (page["title"], None)],
    )
    template = CUSTOM_TEMPLATES.get(page["key"], "workspace/placeholder.html")
    return tpl.TemplateResponse(request, template, ctx)


@router.get("/switch-role", include_in_schema=False)
def switch_role(role: str = Query("FINANCE"), redirect_to: Optional[str] = None):
    """Switch active persona cookie and redirect."""
    role = role.upper()
    if role not in ROLES_METADATA:
        role = "FINANCE"
    target = redirect_to or "/app/dashboard"
    resp = RedirectResponse(target, status_code=303)
    resp.set_cookie("recorda_role", role, max_age=86400, path="/")
    return resp


@router.get("/api/token", include_in_schema=False)
def get_auth_token(request: Request):
    """Deliver a valid JWT access token for the active role from the backend."""
    role = get_active_role(request)
    cached = _TOKEN_CACHE.get(role)
    if cached:
        return JSONResponse(dict(token=cached, role=role))

    email, password = ROLE_CREDENTIALS.get(role, ROLE_CREDENTIALS["FINANCE"])
    try:
        payload = json.dumps({"email": email, "password": password}).encode("utf-8")
        req = urllib.request.Request(
            "http://127.0.0.1:8000/v1/auth/login",
            data=payload,
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            token = data.get("access_token")
            if token:
                _TOKEN_CACHE[role] = token
                return JSONResponse(dict(token=token, role=role))
    except Exception as exc:
        logger.warning("Failed to fetch backend token for role %s: %s", role, exc)

    return JSONResponse(dict(token=None, role=role, error="Could not authenticate with backend"), status_code=502)


@router.get("", include_in_schema=False)
def app_root():
    return RedirectResponse("/app/dashboard", status_code=307)


def _register(page: dict):
    @router.get(page["path"].removeprefix("/app"), name=f"app_{page['key']}", include_in_schema=False)
    def view(request: Request):
        return render(request, page)


for _p in PAGES:
    _register(_p)
