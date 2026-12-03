"""Role-based authentication and authorization for Recorda (MVP RBAC)."""

from apps.api.auth.roles import (
    ADMIN,
    ALL_AUTH_ROLES,
    AuthRole,
    PO,
    STORES,
    FINANCE,
    department_for_auth_role,
    ensure_exception_access,
    ensure_document_access,
    roles_for_document_type,
    role_for_exception_type,
)

__all__ = [
    "ADMIN",
    "PO",
    "STORES",
    "FINANCE",
    "ALL_AUTH_ROLES",
    "AuthRole",
    "department_for_auth_role",
    "ensure_document_access",
    "ensure_exception_access",
    "roles_for_document_type",
    "role_for_exception_type",
]
