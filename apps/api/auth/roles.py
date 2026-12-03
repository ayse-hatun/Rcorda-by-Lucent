"""Fixed authorization roles and permission mappings.

Only four roles participate in authorization: ADMIN, PO, STORES, FINANCE.
Legacy DepartmentRole values (MANAGEMENT, AUDITOR, PROCUREMENT) remain valid
for historical exception data but never grant access.
"""

from __future__ import annotations

from enum import Enum
from typing import Optional, Set

from fastapi import HTTPException, status

from packages.domain.models import DepartmentRole


class AuthRole(str, Enum):
    """Roles enforced by the backend. Never trust a role from the client."""

    ADMIN = "ADMIN"
    PO = "PO"
    STORES = "STORES"
    FINANCE = "FINANCE"


ADMIN = AuthRole.ADMIN
PO = AuthRole.PO
STORES = AuthRole.STORES
FINANCE = AuthRole.FINANCE

ALL_AUTH_ROLES: Set[AuthRole] = {ADMIN, PO, STORES, FINANCE}

# Which roles may upload / review / approve each document type.
# ADMIN is included everywhere by definition.
DOCUMENT_TYPE_ROLES: dict[str, frozenset] = {
    "PURCHASE_ORDER": frozenset({PO}),
    "DELIVERY_CHALLAN": frozenset({STORES}),
    "GOODS_RECEIPT_NOTE": frozenset({STORES}),
    "SUPPLIER_INVOICE": frozenset({FINANCE, PO}),
}

# Reconciliation exception types grouped by the role that handles them.
# PO handles supplier/reference issues, STORES delivery/quantity issues,
# FINANCE price/tax/total issues. ADMIN handles everything.
EXCEPTION_TYPE_ROLES: dict[str, frozenset] = {
    # Supplier / reference related -> PO
    "MISSING_PO": frozenset({PO}),
    "SUPPLIER_MISMATCH": frozenset({PO}),
    "UNMATCHED_LINE_ITEM": frozenset({PO}),
    "DOCUMENT_NOT_LINKED": frozenset({PO}),
    "MATCHING_ERROR": frozenset({PO}),
    "NON_USD_CURRENCY": frozenset({FINANCE}),
    # Delivery / quantity related -> STORES
    # (covers both the legacy domain names and the reconciliation finding names)
    "OVER_BILLED_QUANTITY": frozenset({STORES}),
    "QUANTITY_OVERBILL": frozenset({STORES}),
    "QUANTITY_SHORTAGE": frozenset({STORES}),
    "OVER_DELIVERED": frozenset({STORES}),
    "UNDER_DELIVERED": frozenset({STORES}),
    "PARTIAL_DELIVERY": frozenset({STORES}),
    "REJECTED_GOODS_BILLED": frozenset({STORES}),
    "MISSING_GRN": frozenset({STORES}),
    "MISSING_DC": frozenset({STORES}),
    # Price / tax / total related -> FINANCE
    "PRICE_VARIANCE": frozenset({FINANCE}),
    "CALCULATION_DISCREPANCY": frozenset({FINANCE}),
    "CALCULATION_MISMATCH": frozenset({FINANCE}),
    "TAX_DISCREPANCY": frozenset({FINANCE}),
    "TOTAL_MISMATCH": frozenset({FINANCE}),
    "DUPLICATE_INVOICE": frozenset({FINANCE}),
    "MISSING_INVOICE": frozenset({FINANCE}),
}

_AUTH_ROLE_BY_DEPARTMENT = {
    DepartmentRole.PROCUREMENT: PO,
    DepartmentRole.STORES: STORES,
    DepartmentRole.FINANCE: FINANCE,
}
_DEPARTMENT_BY_AUTH_ROLE = {
    PO: DepartmentRole.PROCUREMENT,
    STORES: DepartmentRole.STORES,
    FINANCE: DepartmentRole.FINANCE,
}


def roles_for_document_type(document_type: str) -> frozenset:
    """Roles (plus ADMIN) allowed to act on a document of this type."""
    return DOCUMENT_TYPE_ROLES.get((document_type or "").upper(), frozenset())


def _forbidden(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail=detail,
    )


def ensure_document_access(
    user, document_type: str, allow_any_procurement: bool = False
) -> None:
    """Raise 403 unless `user` may act on a document of `document_type`.

    ``allow_any_procurement`` lets any active procurement role act on any
    document type.  It is used by the batch upload / review flow, where one
    person ingests and approves all four documents of a case.
    """
    user_role = AuthRole(user.role)
    if user_role == ADMIN:
        return
    if allow_any_procurement and user_role in ALL_AUTH_ROLES:
        return
    allowed = roles_for_document_type(document_type)
    if user_role not in allowed:
        allowed_names = sorted(r.value for r in allowed) or ["no role"]
        raise _forbidden(
            f"Role '{user.role}' may not act on documents of type "
            f"'{document_type}'. Allowed roles: ADMIN, {', '.join(allowed_names)}."
        )


def role_for_exception_type(exception_type: str) -> Optional[AuthRole]:
    """The role that handles this exception type, if any (ADMIN always may)."""
    allowed = EXCEPTION_TYPE_ROLES.get((exception_type or "").upper())
    if not allowed:
        return None
    return next(iter(allowed))


def ensure_exception_access(
    user,
    exception_type: str,
    owner_department: Optional[DepartmentRole] = None,
) -> None:
    """Raise 403 unless `user` may manage this exception.

    Resolution follows the exception's type mapping; the (legacy) owner
    department is also accepted when it maps to the user's role.
    """
    user_role = AuthRole(user.role)
    if user_role == ADMIN:
        return

    owning = role_for_exception_type(exception_type)
    if owning is None:
        # Unknown exception type: only ADMIN may act.
        raise _forbidden(
            f"Role '{user.role}' may not manage exceptions of type "
            f"'{exception_type}'. Only ADMIN may act on this exception."
        )

    if user_role == owning:
        return

    # Legacy stored owner department also grants access when it matches.
    if owner_department is not None and _AUTH_ROLE_BY_DEPARTMENT.get(
        owner_department
    ) == user_role:
        return

    raise _forbidden(
        f"Exception '{exception_type}' is handled by role "
        f"'{owning.value}'. Role '{user.role}' may view it but not manage it."
    )


def department_for_auth_role(role: AuthRole) -> DepartmentRole:
    """Map an auth role to its legacy DepartmentRole queue."""
    return _DEPARTMENT_BY_AUTH_ROLE[role]
