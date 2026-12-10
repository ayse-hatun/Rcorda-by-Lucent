/**
 * Role-permission helpers for the UI.
 *
 * These mirror the backend mappings in apps/api/auth/roles.py. The UI uses
 * them to hide actions a role cannot perform - the backend remains the
 * authoritative enforcement layer and rejects unauthorized calls with 403.
 */

import type { AuthRole } from "./types";

export type { AuthRole } from "./types";
export { AUTH_ROLES } from "./types";

/** Roles allowed to upload / review / approve each document type (ADMIN always). */
const DOCUMENT_TYPE_ROLES: Record<string, AuthRole[]> = {
  PURCHASE_ORDER: ["PO"],
  DELIVERY_CHALLAN: ["STORES"],
  GOODS_RECEIPT_NOTE: ["STORES"],
  SUPPLIER_INVOICE: ["FINANCE", "PO"],
};

/**
 * Reconciliation exception types grouped by the role that manages them.
 * Mirrors EXCEPTION_TYPE_ROLES in apps/api/auth/roles.py.
 */
const EXCEPTION_TYPE_ROLES: Record<string, AuthRole> = {
  MISSING_PO: "PO",
  SUPPLIER_MISMATCH: "PO",
  UNMATCHED_LINE_ITEM: "PO",
  NON_USD_CURRENCY: "FINANCE",
  OVER_BILLED_QUANTITY: "STORES",
  QUANTITY_OVERBILL: "STORES",
  QUANTITY_SHORTAGE: "STORES",
  OVER_DELIVERED: "STORES",
  UNDER_DELIVERED: "STORES",
  PARTIAL_DELIVERY: "STORES",
  REJECTED_GOODS_BILLED: "STORES",
  MISSING_GRN: "STORES",
  MISSING_DC: "STORES",
  MISSING_INVOICE: "FINANCE",
  DOCUMENT_NOT_LINKED: "PO",
  MATCHING_ERROR: "PO",
  PRICE_VARIANCE: "FINANCE",
  CALCULATION_DISCREPANCY: "FINANCE",
  CALCULATION_MISMATCH: "FINANCE",
  TAX_DISCREPANCY: "FINANCE",
  TOTAL_MISMATCH: "FINANCE",
  DUPLICATE_INVOICE: "FINANCE",
};

/** Document types the role may act on (empty for ADMIN - ADMIN sees all). */
export function documentTypesForRole(role: AuthRole | null | undefined): string[] {
  if (!role || role === "ADMIN") {
    return Object.keys(DOCUMENT_TYPE_ROLES);
  }
  return Object.entries(DOCUMENT_TYPE_ROLES)
    .filter(([, roles]) => roles.includes(role))
    .map(([type]) => type);
}

/** True when the role may upload / review / approve this document type. */
export function canManageDocument(
  role: AuthRole | null | undefined,
  documentType: string | null | undefined
): boolean {
  if (!role) return false;
  if (role === "ADMIN") return true;
  const type = (documentType ?? "").toUpperCase();
  return DOCUMENT_TYPE_ROLES[type]?.includes(role) ?? false;
}

/** True when the role may manage this reconciliation exception. */
export function canManageException(
  role: AuthRole | null | undefined,
  exceptionType: string | null | undefined
): boolean {
  if (!role) return false;
  if (role === "ADMIN") return true;
  const owner = EXCEPTION_TYPE_ROLES[(exceptionType ?? "").toUpperCase()];
  return owner === role;
}

/** True when the role may see or run matching and reconciliation. */
export function canViewReconciliation(role: AuthRole | null | undefined): boolean {
  return role === "ADMIN" || role === "FINANCE";
}

/** True when the role may see raw OCR text. */
export function canViewOcr(role: AuthRole | null | undefined): boolean {
  return role === "ADMIN" || role === "FINANCE";
}

/** Human label of the role that owns a document type (null if shared). */
export function documentOwnerLabel(documentType: string | null | undefined): string | null {
  const roles = DOCUMENT_TYPE_ROLES[(documentType ?? "").toUpperCase()];
  if (!roles || roles.length === 0) return null;
  return ROLE_LABELS[roles[0]] ?? roles[0];
}

export const ROLE_LABELS: Record<AuthRole, string> = {
  ADMIN: "Administrator",
  PO: "Procurement",
  STORES: "Stores",
  FINANCE: "Finance",
};

export function roleLabel(role: AuthRole | null | undefined): string {
  if (!role) return "";
  return ROLE_LABELS[role] ?? role;
}

export function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
