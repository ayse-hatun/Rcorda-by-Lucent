import type {
  ClassifierMetrics,
  CorrectionRecord,
  DashboardMetrics,
  DocumentRecord,
  ExtractionRecord,
  OcrRunRecord,
  ReconciliationException,
  ReconciliationReport,
  Supplier,
  UserRecord,
  VerificationRecord,
  CaseRecord,
} from "./types";
import { cookies, headers } from "next/headers";

const RAW_BASE =
  process.env.API_INTERNAL_URL ||
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  "http://localhost:8000";

export const SERVER_API_BASE = RAW_BASE.replace(/\/+$/, "");

/** HttpOnly cookie carrying the short-lived JWT access token. Shared with
 * the API proxy route (src/app/api/[...path]/route.ts). */
export const ACCESS_COOKIE = "recorda_access_token";

/** Request header set by the auth middleware right after a silent refresh. */
const MIDDLEWARE_TOKEN_HEADER = "x-recorda-access-token";

export class ServerApiError extends Error {
  status: number;
  detail?: string;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.name = "ServerApiError";
    this.status = status;
    this.detail = detail;
  }
}

function describeDetail(body: unknown): string | undefined {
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

/**
 * Resolve the access token for the current request. Explicit headers win,
 * then the header the auth middleware set after a silent refresh, then the
 * HttpOnly access-token cookie. Returns null outside a request scope.
 */
async function resolveAccessToken(): Promise<string | null> {
  try {
    const headerStore = await headers();
    const explicit = headerStore.get("authorization");
    if (explicit) return null; // caller supplied credentials already
    const fromMiddleware = headerStore.get(MIDDLEWARE_TOKEN_HEADER);
    if (fromMiddleware) return fromMiddleware;
    const cookieStore = await cookies();
    return cookieStore.get(ACCESS_COOKIE)?.value ?? null;
  } catch {
    // headers()/cookies() unavailable (no request scope) - proceed unauthenticated
    return null;
  }
}

export async function serverFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = `${SERVER_API_BASE}${path}`;
  const incoming = new Headers(init.headers ?? {});
  const accessToken = await resolveAccessToken();
  if (accessToken && !incoming.has("authorization")) {
    incoming.set("authorization", `Bearer ${accessToken}`);
  }
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...Object.fromEntries(incoming.entries()),
      },
    });
  } catch (error) {
    throw new ServerApiError(
      0,
      "Unable to reach the Recorda API.",
      error instanceof Error ? error.message : String(error)
    );
  }

  if (!response.ok) {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    throw new ServerApiError(
      response.status,
      `Recorda API returned ${response.status}.`,
      describeDetail(body) ?? response.statusText
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function query(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export const serverApi = {
  metrics: () => serverFetch<DashboardMetrics>("/v1/dashboard/metrics"),
  dashboardMetrics: () => serverFetch<DashboardMetrics>("/v1/dashboard/metrics"),

  classifierMetrics: () => serverFetch<ClassifierMetrics>("/v1/dashboard/ml-metrics"),

  exceptions: (params: { status?: string } = {}) =>
    serverFetch<ReconciliationException[]>(
      `/v1/reconciliation-exceptions${query(params)}`
    ),

  exception: (id: string) =>
    serverFetch<ReconciliationException>(
      `/v1/reconciliation-exceptions/${encodeURIComponent(id)}`
    ),

  report: (runId: string) =>
    serverFetch<ReconciliationReport>(
      `/v1/reports/reconciliation-runs/${encodeURIComponent(runId)}`
    ),

  documents: (params: {
    limit?: number;
    offset?: number;
    document_type?: string;
    status?: string;
    q?: string;
    supplier_id?: string;
    po_reference?: string;
  } = {}) => serverFetch<DocumentRecord[]>(`/v1/documents${query(params)}`),

  documentStats: () =>
    serverFetch<{
      total: number;
      by_status: Record<string, number>;
      by_type: Record<string, number>;
    }>("/v1/documents/stats"),

  document: (id: string) =>
    serverFetch<DocumentRecord>(`/v1/documents/${encodeURIComponent(id)}`),

  suppliers: () => serverFetch<Supplier[]>("/v1/suppliers?limit=200"),

  extractions: (id: string) =>
    serverFetch<ExtractionRecord[]>(
      `/v1/documents/${encodeURIComponent(id)}/extractions`
    ),

  verification: (id: string) =>
    serverFetch<VerificationRecord>(
      `/v1/documents/${encodeURIComponent(id)}/verification`
    ),

  corrections: (id: string) =>
    serverFetch<CorrectionRecord[]>(
      `/v1/documents/${encodeURIComponent(id)}/verification/corrections`
    ),

  ocrRuns: (id: string) =>
    serverFetch<OcrRunRecord[]>(`/v1/documents/${encodeURIComponent(id)}/ocr`),

  me: () => serverFetch<UserRecord>("/v1/auth/me"),

  users: () => serverFetch<UserRecord[]>("/v1/users"),

  cases: (params: { status?: string } = {}) =>
    serverFetch<CaseRecord[]>(`/v1/cases${query(params)}`),

  case: (id: string) =>
    serverFetch<CaseRecord>(`/v1/cases/${encodeURIComponent(id)}`),

  purchaseOrders: () =>
    serverFetch<import("./types").PurchaseOrderRecord[]>("/v1/purchase-orders"),
};

export async function optionalServer<T>(
  operation: () => Promise<T>
): Promise<T | null> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 404) return null;
    throw error;
  }
}
