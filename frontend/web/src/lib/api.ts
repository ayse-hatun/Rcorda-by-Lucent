"use client";

import type {
  CaseActionResponse,
  CaseDocumentDeleteResponse,
  CaseRecord,
  CaseReviewClaim,
  CreatePurchaseOrderItemInput,
  DocumentRecord,
  PurchaseOrderRecord,
  PurchaseOrderReviewRecord,
  UploadedDocumentRecord,
  ReconciliationException,
  SearchResult,
  Supplier,
  UserRecord,
  VerificationRecord,
} from "./types";

export const ORGANISATION = {
  name: "Atlas Corp",
  workspace: "Procurement control",
  plan: "Enterprise",
};

export class ApiError extends Error {
  status: number;
  detail?: string;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

function errorDetail(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((entry) => {
        if (entry && typeof entry === "object" && "msg" in entry) {
          return String((entry as { msg: unknown }).msg);
        }
        return String(entry);
      })
      .join("; ");
  }
  return undefined;
}

async function apiFetch<T>(path: string, init: RequestInit = {}, allowAuthRetry = true): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has("Accept")) headers.set("Accept", "application/json");
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const send = () =>
    fetch(path, { ...init, headers, cache: "no-store" }).catch(() => {
      throw new ApiError(
        0,
        "The Recorda API is unreachable.",
        "Check that the API process is running, then retry."
      );
    });

  let response = await send();

  // On an expired access token, try a silent refresh once and retry. Auth
  // endpoints themselves never retry (login/refresh failures are terminal).
  if (
    response.status === 401 &&
    allowAuthRetry &&
    !path.startsWith("/api/v1/auth/") &&
    typeof window !== "undefined"
  ) {
    const refreshed = await refreshSession();
    if (refreshed) {
      response = await send();
    }
    if (response.status === 401) {
      window.location.assign("/login");
      throw new ApiError(401, "Session expired.", "Your session has expired. Please sign in again.");
    }
  }

  if (!response.ok) {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    const detail = errorDetail(body) ?? undefined;
    throw new ApiError(
      response.status,
      detail ?? `Request failed with status ${response.status}.`,
      detail
    );
  }

  if (response.status === 204) return undefined as T;
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) return (await response.json()) as T;
  return (await response.text()) as T;
}

/* ------------------------------------------------------------------ */
/*  Authentication                                                     */
/* ------------------------------------------------------------------ */

export interface LoginResult {
  user: UserRecord;
}

/** Log in against the backend (through the proxy so the refresh-token
 * cookie is stored on this origin), then move the access token into the
 * HttpOnly session cookie. */
export async function login(
  email: string,
  password: string
): Promise<LoginResult> {
  const result = await apiFetch<{
    access_token: string;
    token_type: string;
    user: UserRecord;
  }>(
    "/api/v1/auth/login",
    {
      method: "POST",
      body: JSON.stringify({ email, password }),
    },
    false
  );
  await apiFetch(
    "/api/auth/session",
    {
      method: "POST",
      body: JSON.stringify({ access_token: result.access_token }),
    },
    false
  );
  return { user: result.user };
}

/** Rotate the refresh cookie into a fresh access token and store it. */
export async function refreshSession(): Promise<boolean> {
  try {
    const result = await apiFetch<{
      access_token: string;
      token_type: string;
      user: UserRecord;
    }>(
      "/api/v1/auth/refresh",
      { method: "POST" },
      false
    );
    await apiFetch(
      "/api/auth/session",
      {
        method: "POST",
        body: JSON.stringify({ access_token: result.access_token }),
      },
      false
    );
    return true;
  } catch {
    return false;
  }
}

/** Revoke the backend refresh token, clear the session cookie and return. */
export async function logout(): Promise<void> {
  try {
    await apiFetch("/api/v1/auth/logout", { method: "POST" }, false);
  } catch {
    // Best effort - still clear the local session below.
  }
  try {
    await apiFetch("/api/auth/session", { method: "DELETE" }, false);
  } catch {
    // Ignore.
  }
}

/* ------------------------------------------------------------------ */
/*  User management (ADMIN)                                            */
/* ------------------------------------------------------------------ */

export function listUsers(): Promise<UserRecord[]> {
  return apiFetch("/api/v1/users");
}

export function createUser(payload: {
  email: string;
  full_name: string;
  role: string;
  password: string;
}): Promise<UserRecord> {
  return apiFetch("/api/v1/users", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateUser(
  userId: string,
  payload: {
    role?: string;
    is_active?: boolean;
    full_name?: string;
    password?: string;
  }
): Promise<UserRecord> {
  return apiFetch(`/api/v1/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

/* ------------------------------------------------------------------ */
/*  Exceptions                                                        */
/* ------------------------------------------------------------------ */

export interface StatusUpdate {
  status: string;
  actor?: string;
  note?: string;
  supporting_information?: Record<string, unknown>;
}

export function updateExceptionStatus(
  id: string,
  payload: StatusUpdate
): Promise<ReconciliationException> {
  return apiFetch(`/api/v1/reconciliation-exceptions/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    body: JSON.stringify({
      actor: payload.actor,
      status: payload.status,
      note: payload.note,
      supporting_information: payload.supporting_information,
    }),
  });
}

export function resolveException(
  id: string,
  payload: {
    resolution_notes: string;
    resolution_type: string;
    reference?: string;
    amount?: string;
    supporting_information?: Record<string, unknown>;
  }
): Promise<ReconciliationException> {
  const supporting = {
    ...(payload.supporting_information ?? {}),
    resolution_type: payload.resolution_type,
    ...(payload.reference ? { reference: payload.reference } : {}),
    ...(payload.amount ? { resolved_amount: payload.amount } : {}),
  };
  return apiFetch(`/api/v1/reconciliation-exceptions/${encodeURIComponent(id)}/resolve`, {
    method: "POST",
    body: JSON.stringify({
      resolution_notes: payload.resolution_notes,
      supporting_information: supporting,
    }),
  });
}

export function addExceptionNote(
  exception: ReconciliationException,
  note: string
): Promise<ReconciliationException> {
  return updateExceptionStatus(exception.id, {
    status: exception.status,
    note,
  });
}

export function assignException(
  exception: ReconciliationException,
  queue: "Stores" | "Finance" | "Procurement",
  note?: string
): Promise<ReconciliationException> {
  return updateExceptionStatus(exception.id, {
    status: exception.status,
    note: note ?? `Owner changed to ${queue}.`,
    supporting_information: { assigned_department: queue.toUpperCase() },
  });
}

export function reopenException(
  exception: ReconciliationException,
  note: string
): Promise<ReconciliationException> {
  return updateExceptionStatus(exception.id, {
    status: "REOPENED",
    note,
  });
}

/* ------------------------------------------------------------------ */
/*  Verification workspace                                            */
/* ------------------------------------------------------------------ */

export function claimVerification(
  documentId: string,
  version: number
): Promise<VerificationRecord> {
  return apiFetch(`/api/v1/documents/${encodeURIComponent(documentId)}/verification/claim`, {
    method: "POST",
    body: JSON.stringify({ expected_version: version }),
  });
}

export function releaseVerification(
  documentId: string,
  version: number
): Promise<VerificationRecord> {
  return apiFetch(
    `/api/v1/documents/${encodeURIComponent(documentId)}/verification/release`,
    {
      method: "POST",
      body: JSON.stringify({ expected_version: version }),
    }
  );
}

export function correctVerificationField(
  documentId: string,
  field: string,
  value: string,
  version: number,
  reason?: string
): Promise<VerificationRecord> {
  return apiFetch(
    `/api/v1/documents/${encodeURIComponent(documentId)}/verification/correct-field`,
    {
      method: "POST",
      body: JSON.stringify({
        field_name: field,
        corrected_value: value,
                expected_version: version,
        reason,
      }),
    }
  );
}

export function correctVerificationLineItem(
  documentId: string,
  index: number,
  updates: Record<string, unknown>,
  version: number,
  reason?: string
): Promise<VerificationRecord> {
  return apiFetch(
    `/api/v1/documents/${encodeURIComponent(documentId)}/verification/correct-line-item`,
    {
      method: "POST",
      body: JSON.stringify({
        line_item_index: index,
        item_updates: updates,
                expected_version: version,
        reason,
      }),
    }
  );
}

export function approveVerification(
  documentId: string,
  version: number,
  notes?: string
): Promise<VerificationRecord> {
  return apiFetch(
    `/api/v1/documents/${encodeURIComponent(documentId)}/verification/approve`,
    {
      method: "POST",
      body: JSON.stringify({
                expected_version: version,
        notes,
      }),
    }
  );
}

export function rejectVerification(
  documentId: string,
  version: number,
  reason: string,
  notes?: string
): Promise<VerificationRecord> {
  return apiFetch(
    `/api/v1/documents/${encodeURIComponent(documentId)}/verification/reject`,
    {
      method: "POST",
      body: JSON.stringify({
                expected_version: version,
        reason,
        notes,
      }),
    }
  );
}

export function resubmitVerification(
  documentId: string,
  version: number,
  reason?: string
): Promise<VerificationRecord> {
  return apiFetch(
    `/api/v1/documents/${encodeURIComponent(documentId)}/verification/resubmit`,
    {
      method: "POST",
      body: JSON.stringify({
                expected_version: version,
        reason,
      }),
    }
  );
}

/* ------------------------------------------------------------------ */
/*  Ingestion                                                         */
/* ------------------------------------------------------------------ */

export function triggerExtraction(documentId: string): Promise<unknown> {
  return apiFetch(`/api/v1/documents/${encodeURIComponent(documentId)}/extract`, {
    method: "POST",
  });
}

export function triggerOcr(documentId: string): Promise<unknown> {
  return apiFetch(`/api/v1/documents/${encodeURIComponent(documentId)}/ocr`, {
    method: "POST",
  });
}

export async function uploadDocument(form: FormData): Promise<UploadedDocumentRecord> {
  return apiFetch("/api/v1/documents/upload", { method: "POST", body: form });
}

export function documentFileUrl(documentId: string, inline = false): string {
  return `/api/v1/documents/${encodeURIComponent(documentId)}/download${inline ? "?inline=true" : ""}`;
}

/* ------------------------------------------------------------------ */
/*  Search                                                            */
/* ------------------------------------------------------------------ */

export function searchWorkspace(term: string): Promise<SearchResult> {
  return apiFetch(`/api/search?q=${encodeURIComponent(term)}`);
}

export function createCase(name: string): Promise<CaseRecord> {
  return apiFetch("/api/v1/cases", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export function reconcileCase(caseId: string): Promise<CaseActionResponse> {
  return apiFetch(`/api/v1/cases/${encodeURIComponent(caseId)}/reconcile`, {
    method: "POST",
  });
}

export function reviewCaseAgain(caseId: string): Promise<CaseActionResponse> {
  return apiFetch(`/api/v1/cases/${encodeURIComponent(caseId)}/review-again`, {
    method: "POST",
  });
}

export function closeCase(caseId: string, reason?: string): Promise<CaseRecord> {
  return apiFetch(`/api/v1/cases/${encodeURIComponent(caseId)}/close`, {
    method: "POST",
    body: JSON.stringify({ reason: reason || undefined }),
  });
}

export function closeCaseAsIs(caseId: string, reason: string): Promise<CaseRecord> {
  return apiFetch(`/api/v1/cases/${encodeURIComponent(caseId)}/close-as-is`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export function requestCaseReview(
  caseId: string,
  documentId: string,
  reason: string
): Promise<CaseReviewClaim> {
  return apiFetch(`/api/v1/cases/${encodeURIComponent(caseId)}/review-claims`, {
    method: "POST",
    body: JSON.stringify({ document_id: documentId, reason }),
  });
}

export function deleteCaseDocument(
  caseId: string,
  documentId: string
): Promise<CaseDocumentDeleteResponse> {
  return apiFetch(
    `/api/v1/cases/${encodeURIComponent(caseId)}/documents/${encodeURIComponent(documentId)}`,
    { method: "DELETE" }
  );
}

export function listPendingCaseClaims(): Promise<CaseReviewClaim[]> {
  return apiFetch("/api/v1/review-claims/pending");
}

export function decideCaseClaim(
  claimId: string,
  decision: "APPROVED" | "REJECTED",
  reviewNote?: string
): Promise<CaseReviewClaim> {
  return apiFetch(
    `/api/v1/review-claims/${encodeURIComponent(claimId)}/decision`,
    {
      method: "POST",
      body: JSON.stringify({
        decision,
        review_note: reviewNote || undefined,
      }),
    }
  );
}

export function getVerification(documentId: string): Promise<VerificationRecord> {
  return apiFetch(`/api/v1/documents/${encodeURIComponent(documentId)}/verification`);
}

export function listCases(params?: { status?: string }): Promise<CaseRecord[]> {
  const q = params?.status ? `?status=${encodeURIComponent(params.status)}` : "";
  return apiFetch(`/api/v1/cases${q}`);
}

export function listPurchaseOrders(params?: {
  status?: string;
  supplier_id?: string;
  search?: string;
}): Promise<PurchaseOrderRecord[]> {
  const sp = new URLSearchParams();
  if (params?.status) sp.set("status", params.status);
  if (params?.supplier_id) sp.set("supplier_id", params.supplier_id);
  if (params?.search) sp.set("search", params.search);
  const q = sp.toString();
  return apiFetch(`/api/v1/purchase-orders${q ? `?${q}` : ""}`);
}

export function createPurchaseOrder(payload: {
  po_number: string;
  supplier_id?: string | null;
  order_date?: string | null;
  currency?: string;
  items: CreatePurchaseOrderItemInput[];
}): Promise<PurchaseOrderRecord> {
  return apiFetch("/api/v1/purchase-orders", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function approvePurchaseOrder(poId: string, notes?: string): Promise<PurchaseOrderRecord> {
  return apiFetch(`/api/v1/purchase-orders/${encodeURIComponent(poId)}/approve`, {
    method: "POST",
    body: JSON.stringify({ notes: notes || undefined }),
  });
}

export function rejectPurchaseOrder(poId: string, reason: string): Promise<PurchaseOrderRecord> {
  return apiFetch(`/api/v1/purchase-orders/${encodeURIComponent(poId)}/reject`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export function resubmitPurchaseOrder(
  poId: string,
  payload: {
    supplier_id?: string | null;
    order_date?: string | null;
    currency?: string;
    items: CreatePurchaseOrderItemInput[];
    notes?: string;
  }
): Promise<PurchaseOrderRecord> {
  return apiFetch(`/api/v1/purchase-orders/${encodeURIComponent(poId)}/resubmit`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export function getPurchaseOrderAuditTrail(poId: string): Promise<PurchaseOrderReviewRecord[]> {
  return apiFetch(`/api/v1/purchase-orders/${encodeURIComponent(poId)}/audit-trail`);
}

export function createSupplier(payload: {
  name: string;
  code?: string;
  contact_email?: string;
  email?: string;
  phone?: string;
  address?: string;
}): Promise<Supplier> {
  return apiFetch("/api/v1/suppliers", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface AiReportResponse {
  report_md: string;
  generated_at: string;
  context_summary: {
    cases_analyzed: number;
    pos_analyzed: number;
    exceptions_analyzed: number;
    total_po_value: number;
    date_from: string | null;
    date_to: string | null;
  };
}

export function generateAiReport(payload: {
  report_type: string;
  date_from?: string;
  date_to?: string;
  custom_instructions?: string;
}): Promise<AiReportResponse> {
  return apiFetch("/api/v1/ai-reports/generate", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function exportAiReportPdf(payload: {
  report_md: string;
  report_type?: string;
  generated_at?: string;
}): Promise<Blob> {
  const res = await fetch("/api/v1/ai-reports/export-pdf", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new ApiError(res.status, "Failed to export AI report PDF");
  }
  return res.blob();
}

export async function exportCasesExcel(payload: {
  date_from?: string;
  date_to?: string;
  status_filter?: string;
}): Promise<Blob> {
  const res = await fetch("/api/v1/ai-reports/export-excel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new ApiError(res.status, "Failed to export cases Excel workbook");
  }
  return res.blob();
}

export function resetWorkspace(): Promise<{
  deleted: Record<string, number>;
  files_removed: number;
}> {
  return apiFetch("/api/v1/users/reset-workspace", {
    method: "POST",
  });
}

