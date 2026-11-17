"""Internal workspace shell: role-based navigation, access control & authenticated API gateway."""
from __future__ import annotations

import json
import logging
import os
import urllib.request
from typing import Dict, List, Optional, Set

from fastapi import APIRouter, Cookie, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.templating import Jinja2Templates

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/app")
tpl = Jinja2Templates(directory="templates")

APP_ENV = os.environ.get("APP_ENV", "development").strip().lower()
IS_PRODUCTION = APP_ENV == "production"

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

# Development-only test credentials (strictly disabled in production)
DEV_ROLE_CREDENTIALS = {
    "FINANCE": ("finance@recorda.local", "Recorda2026!"),
    "STORES":  ("stores@recorda.local",  "Recorda2026!"),
    "PO":      ("po@recorda.local",      "Recorda2026!"),
    "ADMIN":   ("admin@recorda.local",   "Recorda2026!"),
}

# Single source of truth for navigation.
# Separate VIEWING from EDITING:
# - Finance can view Suppliers, Purchase Orders, and Deliveries (read-only for 3-way match verification).
# - Stores can view Purchase Orders (read-only to verify received quantities against orders).
# - PO can view Deliveries and Invoice reconciliation status.
# - Direct mutation permissions are enforced at the backend API layer.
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
        can_edit={"ADMIN", "FINANCE", "STORES", "PO"},
    ),
    dict(
        key="suppliers",
        group="main",
        path="/app/suppliers",
        icon="bi-building",
        nav="Suppliers",
        title="Suppliers & Vendors",
        summary="Vendor master data. Finance has read-only lookup; Procurement manages records.",
        roles={"ADMIN", "PO", "FINANCE"},
        can_edit={"ADMIN", "PO"},  # Finance is strictly read-only
    ),
    dict(
        key="purchase-orders",
        group="main",
        path="/app/purchase-orders",
        icon="bi-receipt",
        nav="Purchase Orders",
        title="Purchase Orders",
        summary="Procurement purchase orders and line items. Stores and Finance have read-only lookup.",
        roles={"ADMIN", "PO", "FINANCE", "STORES"},
        can_edit={"ADMIN", "PO"},  # Finance and Stores are strictly read-only
    ),
    dict(
        key="deliveries",
        group="main",
        path="/app/deliveries",
        icon="bi-truck",
        nav="Deliveries",
        title="Deliveries & Gate Receipts",
        summary="Log dispatches, track in-transit goods, and record physical receipts.",
        roles={"ADMIN", "STORES", "PO", "FINANCE"},
        can_edit={"ADMIN", "STORES", "PO"},  # Finance is read-only
    ),
    dict(
        key="documents",
        group="main",
        path="/app/documents",
        icon="bi-files",
        nav="Documents",
        title="Documents",
        summary="4-way document chain: PO, GRN, Delivery Challan, and Supplier Invoice.",
        roles={"ADMIN", "FINANCE", "STORES", "PO"},
        can_edit={"ADMIN", "FINANCE", "STORES", "PO"},  # Upload type gated per role
    ),
    dict(
        key="reconciliation",
        group="control",
        path="/app/reconciliation",
        icon="bi-arrow-left-right",
        nav="3-Way Reconciliation",
        title="Reconciliation",
        summary="3-way/4-way comparison across PO, GRN, and Invoice with tolerance checks.",
        roles={"ADMIN", "FINANCE", "STORES", "PO"},
        can_edit={"ADMIN", "FINANCE"},  # Finance & Admin trigger reconciliation
    ),
    dict(
        key="exceptions",
        group="control",
        path="/app/exceptions",
        icon="bi-exclamation-diamond",
        nav="Exceptions",
        title="Exceptions Queue",
        summary="All departments review exception context; resolution restricted to owning department.",
        roles={"ADMIN", "FINANCE", "STORES", "PO"},
        can_edit={"ADMIN", "FINANCE", "STORES", "PO"},  # Exception resolution gated by type
    ),
    dict(
        key="reports",
        group="control",
        path="/app/reports",
        icon="bi-bar-chart",
        nav="Reports",
        title="Reports & Analytics",
        summary="Reporting built on real database records and reconciliation runs.",
        roles={"ADMIN", "FINANCE", "PO"},
        can_edit={"ADMIN", "FINANCE", "PO"},
    ),
    dict(
        key="settings",
        group="settings",
        path="/app/settings",
        icon="bi-gear",
        nav="Settings",
        title="System Settings",
        summary="Platform configuration and user role administration.",
        roles={"ADMIN"},  # Admin only!
        can_edit={"ADMIN"},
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
        can_edit={"ADMIN", "FINANCE", "STORES", "PO"},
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
    # In production, role MUST come from authenticated session/JWT, not arbitrary cookie
    if IS_PRODUCTION:
        auth_role = getattr(request.state, "user_role", None)
        if auth_role and auth_role.upper() in ROLES_METADATA:
            return auth_role.upper()
        return "FINANCE"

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
                item_copy = dict(p)
                # Indicate read-only vs editable in item
                item_copy["is_read_only"] = role not in p.get("can_edit", set())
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
            is_production=IS_PRODUCTION,
            role_meta=ROLES_METADATA.get(role, {}),
            nav=nav_groups_for_role(role),
            crumbs=crumbs,
        )
        return tpl.TemplateResponse(request, "workspace/access_denied.html", ctx, status_code=403)

    is_read_only = role not in page.get("can_edit", set())
    crumbs = [("Workspace", "/app/dashboard")] + ([] if page["key"] == "dashboard" else [(page["title"], None)])
    ctx = dict(
        page=page,
        current_role=role,
        is_read_only=is_read_only,
        is_production=IS_PRODUCTION,
        role_meta=ROLES_METADATA.get(role, {}),
        nav=nav_groups_for_role(role),
        crumbs=crumbs if len(crumbs) > 1 else [("Workspace", None), (page["title"], None)],
    )
    template = CUSTOM_TEMPLATES.get(page["key"], "workspace/placeholder.html")
    return tpl.TemplateResponse(request, template, ctx)


@router.get("/switch-role", include_in_schema=False)
def switch_role(role: str = Query("FINANCE"), redirect_to: Optional[str] = None):
    """Switch active persona cookie (development mode only)."""
    if IS_PRODUCTION:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Persona switching is disabled in production environments.",
        )
    role = role.upper()
    if role not in ROLES_METADATA:
        role = "FINANCE"
    target = redirect_to or "/app/dashboard"
    resp = RedirectResponse(target, status_code=303)
    resp.set_cookie("recorda_role", role, max_age=86400, path="/")
    return resp


@router.get("/api/token", include_in_schema=False)
def get_auth_token(request: Request):
    """Deliver a valid JWT access token for the active role (development mode only)."""
    if IS_PRODUCTION:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Direct token acquisition endpoint is disabled in production.",
        )
    role = get_active_role(request)
    cached = _TOKEN_CACHE.get(role)
    if cached:
        return JSONResponse(dict(token=cached, role=role))

    email, password = DEV_ROLE_CREDENTIALS.get(role, DEV_ROLE_CREDENTIALS["FINANCE"])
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
