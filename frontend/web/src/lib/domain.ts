import type {
  DocumentType,
  ExceptionStatus,
  OwnerQueue,
  ReconciliationException,
  ReconciliationReport,
  ReportDocument,
  Severity,
  VerificationStatus,
} from "./types";
import { formatMoney, formatQuantity, formatScaledQuantity, parseScaled, SCALE, titleize } from "./format";

/* ------------------------------------------------------------------ */
/*  Documents                                                         */
/* ------------------------------------------------------------------ */

export interface DocumentTypeMeta {
  label: string;
  short: string;
  description: string;
  tone: "accent" | "ok" | "warn" | "danger" | "info" | "neutral";
  order: number;
}

export const DOCUMENT_TYPES: Record<string, DocumentTypeMeta> = {
  PURCHASE_ORDER: {
    label: "Purchase order",
    short: "PO",
    description: "What procurement asked for",
    tone: "accent",
    order: 0,
  },
  DELIVERY_CHALLAN: {
    label: "Delivery challan",
    short: "DC",
    description: "What the supplier says it dispatched",
    tone: "info",
    order: 1,
  },
  GOODS_RECEIPT_NOTE: {
    label: "Goods receipt",
    short: "GRN",
    description: "What stores actually accepted",
    tone: "warn",
    order: 2,
  },
  SUPPLIER_INVOICE: {
    label: "Supplier invoice",
    short: "INV",
    description: "What finance is being charged",
    tone: "danger",
    order: 3,
  },
};

export function documentTypeMeta(type: DocumentType | string | null | undefined): DocumentTypeMeta {
  if (!type) {
    return {
      label: "Document",
      short: "DOC",
      description: "Procurement evidence",
      tone: "neutral",
      order: 9,
    };
  }
  return (
    DOCUMENT_TYPES[type.toUpperCase()] ?? {
      label: titleize(type),
      short: type.slice(0, 4).toUpperCase(),
      description: "Supporting evidence",
      tone: "neutral",
      order: 9,
    }
  );
}

export const DOCUMENT_STATUS_META: Record<
  string,
  { label: string; tone: "ok" | "warn" | "danger" | "accent" | "neutral" }
> = {
  INGESTED: { label: "Awaiting review", tone: "warn" },
  VERIFIED: { label: "Verified", tone: "ok" },
  REJECTED: { label: "Rejected", tone: "danger" },
};

export function documentStatusMeta(status: string) {
  return DOCUMENT_STATUS_META[status] ?? { label: titleize(status), tone: "neutral" as const };
}

/* ------------------------------------------------------------------ */
/*  Exceptions                                                        */
/* ------------------------------------------------------------------ */

export const EXCEPTION_STATUS_META: Record<
  string,
  {
    label: string;
    tone: "ok" | "warn" | "danger" | "accent" | "neutral" | "info";
    description: string;
  }
> = {
  OPEN: {
    label: "Open",
    tone: "danger",
    description: "Newly raised and waiting for an owner to pick it up.",
  },
  UNDER_REVIEW: {
    label: "Under review",
    tone: "warn",
    description: "An owner is actively investigating the evidence.",
  },
  RESOLVED: {
    label: "Resolved",
    tone: "ok",
    description: "Closed with a documented resolution.",
  },
  REJECTED: {
    label: "Rejected",
    tone: "danger",
    description: "Disputed. Payment should remain blocked.",
  },
  REOPENED: {
    label: "Reopened",
    tone: "info",
    description: "A previously closed case has been sent back to the queue.",
  },
};

export function exceptionStatusMeta(status: ExceptionStatus | string) {
  return (
    EXCEPTION_STATUS_META[status] ?? {
      label: titleize(status),
      tone: "neutral" as const,
      description: "Case status",
    }
  );
}

export const SEVERITY_META: Record<
  string,
  { label: string; tone: "danger" | "warn" | "info" | "neutral"; rank: number }
> = {
  CRITICAL: { label: "Critical", tone: "danger", rank: 0 },
  WARNING: { label: "Warning", tone: "warn", rank: 1 },
  INFO: { label: "Info", tone: "info", rank: 2 },
};

export function severityMeta(severity: Severity | string) {
  return (
    SEVERITY_META[severity] ?? {
      label: titleize(severity),
      tone: "neutral" as const,
      rank: 9,
    }
  );
}

export const VERIFICATION_STATUS_META: Record<
  string,
  { label: string; tone: "ok" | "warn" | "danger" | "accent" | "neutral" | "info" }
> = {
  PENDING_REVIEW: { label: "Pending review", tone: "warn" },
  IN_REVIEW: { label: "In review", tone: "accent" },
  APPROVED: { label: "Approved", tone: "ok" },
  REJECTED: { label: "Rejected", tone: "danger" },
  RESUBMITTED: { label: "Resubmitted", tone: "info" },
};

export function verificationStatusMeta(status: VerificationStatus | string) {
  return (
    VERIFICATION_STATUS_META[status] ?? {
      label: titleize(status),
      tone: "neutral" as const,
    }
  );
}

export interface QueueMeta {
  label: OwnerQueue;
  tone: "warn" | "ok" | "info" | "accent";
  description: string;
  questions: string;
}

export const QUEUE_META: Record<OwnerQueue, QueueMeta> = {
  Stores: {
    label: "Stores",
    tone: "warn",
    description: "Quantity and receipt evidence",
    questions: "What actually arrived?",
  },
  Finance: {
    label: "Finance",
    tone: "ok",
    description: "Price, tax and invoice arithmetic",
    questions: "What are we being billed for?",
  },
  Procurement: {
    label: "Procurement",
    tone: "info",
    description: "Orders, suppliers and references",
    questions: "What did we order, and from whom?",
  },
};

export const DISCREPANCY_META: Record<
  string,
  { label: string; queue: OwnerQueue; description: string }
> = {
  OVER_BILLED_QUANTITY: {
    label: "Overbilled quantity",
    queue: "Stores",
    description: "The invoice bills more units than stores accepted.",
  },
  UNDER_DELIVERED: {
    label: "Under-delivered",
    queue: "Stores",
    description: "Fewer units arrived than the order required.",
  },
  REJECTED_GOODS_BILLED: {
    label: "Rejected goods billed",
    queue: "Stores",
    description: "Goods were rejected at receipt but remain on the invoice.",
  },
  OVER_DELIVERED: {
    label: "Over-delivered",
    queue: "Stores",
    description: "More units were received than the purchase order allowed.",
  },
  PARTIAL_DELIVERY: {
    label: "Partial delivery",
    queue: "Stores",
    description: "The delivery covers only part of the ordered quantity.",
  },
  MISSING_GRN: {
    label: "Missing GRN",
    queue: "Stores",
    description: "An invoice exists without a verified goods receipt note.",
  },
  MISSING_DC: {
    label: "Missing challan",
    queue: "Stores",
    description: "Receipt or billing documents exist without a delivery challan.",
  },
  PRICE_VARIANCE: {
    label: "Price variance",
    queue: "Finance",
    description: "The invoiced unit price differs from the contracted rate.",
  },
  CALCULATION_DISCREPANCY: {
    label: "Calculation error",
    queue: "Finance",
    description: "Line arithmetic or the document total does not add up.",
  },
  TAX_DISCREPANCY: {
    label: "Tax discrepancy",
    queue: "Finance",
    description: "Tax charged does not match the expected rule.",
  },
  TOTAL_MISMATCH: {
    label: "Total mismatch",
    queue: "Finance",
    description: "The invoice total does not reconcile to its supporting lines.",
  },
  MISSING_INVOICE: {
    label: "Missing invoice",
    queue: "Finance",
    description: "No approved supplier invoice is attached to this case.",
  },
  DOCUMENT_NOT_LINKED: {
    label: "Document not linked",
    queue: "Procurement",
    description: "A document could not be connected to the transaction chain.",
  },
  MATCHING_ERROR: {
    label: "Matching error",
    queue: "Procurement",
    description: "Automatic document matching could not complete for this case.",
  },
  MISSING_PO: {
    label: "Missing purchase order",
    queue: "Procurement",
    description: "No approved purchase order is linked to this transaction.",
  },
  SUPPLIER_MISMATCH: {
    label: "Supplier mismatch",
    queue: "Procurement",
    description: "The supplier on the documents does not match the order.",
  },
  UNMATCHED_LINE_ITEM: {
    label: "Unmatched line",
    queue: "Procurement",
    description: "A line item could not be linked to an order line.",
  },
  NON_USD_CURRENCY: {
    label: "Non-USD currency",
    queue: "Procurement",
    description: "The transaction uses a currency outside the first release.",
  },
};

export function discrepancyMeta(type: string | null | undefined) {
  if (!type) {
    return {
      label: "Discrepancy",
      queue: "Finance" as OwnerQueue,
      description: "A reconciliation rule found a difference.",
    };
  }
  return (
    DISCREPANCY_META[type.toUpperCase()] ?? {
      label: titleize(type),
      queue: "Finance" as OwnerQueue,
      description: "A reconciliation rule found a difference.",
    }
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function queueFromDepartment(value: unknown): OwnerQueue | null {
  const text = asString(value)?.toUpperCase();
  if (text === "STORES") return "Stores";
  if (text === "FINANCE") return "Finance";
  if (text === "PROCUREMENT") return "Procurement";
  return null;
}

/** The queue is derived from discrepancy type unless a human reassigned it. */
export function exceptionQueue(exception: ReconciliationException): OwnerQueue {
  for (let index = exception.history.length - 1; index >= 0; index -= 1) {
    const details = exception.history[index]?.details;
    const assigned = details ? queueFromDepartment(details.assigned_department) : null;
    if (assigned) return assigned;
  }
  return discrepancyMeta(exception.exception_type).queue;
}

export function exceptionTitle(exception: ReconciliationException): string {
  if (exception.line_item_description) {
    return `${discrepancyMeta(exception.exception_type).label}  |  ${exception.line_item_description}`;
  }
  return discrepancyMeta(exception.exception_type).label;
}

export const OPEN_STATUSES = new Set(["OPEN", "UNDER_REVIEW", "REOPENED"]);

export function isOpenException(exception: ReconciliationException): boolean {
  return OPEN_STATUSES.has(exception.status);
}

export function isCriticalOpen(exception: ReconciliationException): boolean {
  return isOpenException(exception) && exception.severity === "CRITICAL";
}

/* ------------------------------------------------------------------ */
/*  Evidence checklist                                                */
/* ------------------------------------------------------------------ */

export type EvidenceState = "present" | "missing" | "unknown";
export interface EvidenceChecklist {
  po: EvidenceState;
  grn: EvidenceState;
  invoice: EvidenceState;
  dc: EvidenceState;
}

function evidenceStateFromType(
  type: DocumentType,
  found: Set<string>
): EvidenceState {
  if (found.has("PURCHASE_ORDER") && type === "PURCHASE_ORDER") return "present";
  if (found.has("GOODS_RECEIPT_NOTE") && type === "GOODS_RECEIPT_NOTE") return "present";
  if (found.has("SUPPLIER_INVOICE") && type === "SUPPLIER_INVOICE") return "present";
  if (found.has("DELIVERY_CHALLAN") && type === "DELIVERY_CHALLAN") return "present";
  return "unknown";
}

export function exceptionEvidence(
  exception: ReconciliationException,
  documentTypesById: Map<string, DocumentType>
): EvidenceChecklist {
  const found = new Set<string>();
  const ids = new Set<string>(exception.related_document_ids ?? []);
  if (exception.po_document_id) ids.add(exception.po_document_id);
  for (const id of ids) {
    const type = documentTypesById.get(id);
    if (type) found.add(type.toUpperCase());
  }

  const evidenceKeys = Object.keys(exception.source_evidence ?? {}).join(" ").toLowerCase();
  const type = exception.exception_type.toUpperCase();

  const po: EvidenceState =
    type === "MISSING_PO"
      ? "missing"
      : found.has("PURCHASE_ORDER") || Boolean(exception.po_document_id) || evidenceKeys.includes("po_")
        ? "present"
        : "unknown";

  const grn: EvidenceState =
    type === "MISSING_GRN"
      ? "missing"
      : found.has("GOODS_RECEIPT_NOTE") ||
          /grn|receipt|accepted|received/.test(evidenceKeys)
        ? "present"
        : "unknown";

  const invoice: EvidenceState =
    found.has("SUPPLIER_INVOICE") ||
    /invoice|billed|billing/.test(evidenceKeys) ||
    type === "OVER_BILLED_QUANTITY" ||
    type === "PRICE_VARIANCE"
      ? "present"
      : "unknown";

  const dc: EvidenceState =
    type === "MISSING_DC"
      ? "missing"
      : found.has("DELIVERY_CHALLAN") || /dispatch|challan|dc_/.test(evidenceKeys)
        ? "present"
        : "unknown";

  return { po, grn, invoice, dc };
}

export function evidenceCompleteness(evidence: EvidenceChecklist): number {
  const states = [evidence.po, evidence.grn, evidence.invoice];
  return states.filter((state) => state === "present").length / states.length;
}

/* ------------------------------------------------------------------ */
/*  Report data + variance rows                                       */
/* ------------------------------------------------------------------ */

export interface NormalizedLineItem {
  index: number;
  itemCode: string | null;
  description: string;
  quantity: string | null;
  unitPrice: string | null;
  lineTotal: string | null;
  unit: string | null;
  raw: Record<string, unknown>;
}

export interface ReportDocumentData {
  fields: Record<string, unknown>;
  lineItems: NormalizedLineItem[];
  source: "human" | "ai" | "none";
  status: string | null;
}

function pickQuantity(item: Record<string, unknown>, documentType: string): string | null {
  const type = documentType.toUpperCase();
  const candidates =
    type === "GOODS_RECEIPT_NOTE"
      ? ["accepted_quantity", "received_quantity", "quantity", "dispatched_quantity"]
      : type === "DELIVERY_CHALLAN"
        ? ["dispatched_quantity", "received_quantity", "quantity"]
        : type === "PURCHASE_ORDER"
          ? ["ordered_quantity", "quantity", "dispatched_quantity"]
          : ["quantity", "accepted_quantity", "received_quantity"];
  for (const key of candidates) {
    const value = item[key];
    if (value !== null && value !== undefined && value !== "") return asString(value);
  }
  return null;
}

export function normalizeLineItems(
  items: Record<string, unknown>[] | null | undefined,
  documentType = ""
): NormalizedLineItem[] {
  return (items ?? []).map((raw, index) => ({
    index,
    itemCode: asString(raw.item_code) ?? asString(raw.po_item_id) ?? null,
    description:
      asString(raw.item_description) ??
      asString(raw.description) ??
      asString(raw.name) ??
      `Line ${index + 1}`,
    quantity: pickQuantity(raw, documentType),
    unitPrice: asString(raw.unit_price) ?? asString(raw.price) ?? null,
    lineTotal: asString(raw.line_total) ?? asString(raw.total_price) ?? null,
    unit: asString(raw.unit) ?? null,
    raw,
  }));
}

export function reportDocumentData(document: ReportDocument): ReportDocumentData {
  const human = document.human_verification;
  const ai = document.ai_extraction;
  if (human && human.status === "APPROVED" && human.verified_fields) {
    return {
      fields: human.verified_fields,
      lineItems: normalizeLineItems(human.verified_line_items, document.document_type),
      source: "human",
      status: human.status,
    };
  }
  if (ai) {
    return {
      fields: ai.fields ?? {},
      lineItems: normalizeLineItems(ai.line_items, document.document_type),
      source: "ai",
      status: ai.status,
    };
  }
  if (human) {
    return {
      fields: human.verified_fields ?? {},
      lineItems: normalizeLineItems(human.verified_line_items, document.document_type),
      source: "human",
      status: human.status,
    };
  }
  return { fields: {}, lineItems: [], source: "none", status: null };
}

export function documentsOfType(
  report: ReconciliationReport | null,
  type: string
): ReportDocument[] {
  if (!report) return [];
  return report.documents
    .filter((document) => document.document_type.toUpperCase() === type)
    .sort((a, b) => a.document_number?.localeCompare(b.document_number ?? "") ?? 0);
}

export function sortedReportDocuments(report: ReconciliationReport | null): ReportDocument[] {
  if (!report) return [];
  return [...report.documents].sort((a, b) => {
    const aMeta = documentTypeMeta(a.document_type);
    const bMeta = documentTypeMeta(b.document_type);
    if (aMeta.order !== bMeta.order) return aMeta.order - bMeta.order;
    return (a.document_number ?? "").localeCompare(b.document_number ?? "");
  });
}

export interface VarianceRow {
  key: string;
  itemCode: string | null;
  description: string;
  ordered: bigint | null;
  dispatched: bigint | null;
  accepted: bigint | null;
  billed: bigint | null;
  poRate: bigint | null;
  invoiceRate: bigint | null;
  quantityDelta: bigint | null;
  rateDelta: bigint | null;
  sourceDocuments: string[];
}

function addQuantity(target: Map<string, bigint>, key: string, value: string | null) {
  if (value === null) return;
  const parsed = parseScaled(value);
  if (parsed === null) return;
  target.set(key, (target.get(key) ?? 0n) + parsed);
}

function addRate(target: Map<string, Set<string>>, key: string, value: string | null) {
  if (value === null) return;
  const set = target.get(key) ?? new Set<string>();
  set.add(value);
  target.set(key, set);
}

export function buildVarianceRows(report: ReconciliationReport | null): VarianceRow[] {
  if (!report) return [];

  const keys = new Map<
    string,
    {
      itemCode: string | null;
      description: string;
      ordered: Map<string, bigint>;
      dispatched: Map<string, bigint>;
      accepted: Map<string, bigint>;
      billed: Map<string, bigint>;
      poRates: Map<string, Set<string>>;
      invoiceRates: Map<string, Set<string>>;
      sourceDocuments: Set<string>;
    }
  >();

  const ensure = (itemCode: string | null, description: string) => {
    const key = (itemCode || description || "unidentified").trim().toUpperCase();
    let entry = keys.get(key);
    if (!entry) {
      entry = {
        itemCode,
        description,
        ordered: new Map(),
        dispatched: new Map(),
        accepted: new Map(),
        billed: new Map(),
        poRates: new Map(),
        invoiceRates: new Map(),
        sourceDocuments: new Set(),
      };
      keys.set(key, entry);
    }
    return entry;
  };

  for (const document of report.documents) {
    const data = reportDocumentData(document);
    const type = document.document_type.toUpperCase();
    for (const item of data.lineItems) {
      const entry = ensure(item.itemCode, item.description);
      const key = entry.itemCode || entry.description || "line";
      if (type === "PURCHASE_ORDER") {
        addQuantity(entry.ordered, key, item.quantity);
        addRate(entry.poRates, key, item.unitPrice);
      } else if (type === "DELIVERY_CHALLAN") {
        addQuantity(entry.dispatched, key, item.quantity);
      } else if (type === "GOODS_RECEIPT_NOTE") {
        addQuantity(entry.accepted, key, item.quantity);
      } else if (type === "SUPPLIER_INVOICE") {
        addQuantity(entry.billed, key, item.quantity);
        addRate(entry.invoiceRates, key, item.unitPrice);
      }
      entry.sourceDocuments.add(
        document.document_number ??
          documentTypeMeta(document.document_type).short
      );
    }
  }

  const singleRate = (map: Map<string, Set<string>>, key: string): bigint | null => {
    const values = map.get(key);
    if (!values || values.size !== 1) return null;
    return parseScaled([...values][0]);
  };

  return [...keys.entries()]
    .map(([key, entry]) => {
      const ordered = entry.ordered.get(key) ?? null;
      const dispatched = entry.dispatched.get(key) ?? null;
      const accepted = entry.accepted.get(key) ?? null;
      const billed = entry.billed.get(key) ?? null;
      const poRate = singleRate(entry.poRates, key);
      const invoiceRate = singleRate(entry.invoiceRates, key);
      const quantityDelta =
        billed !== null && accepted !== null ? billed - accepted : null;
      const rateDelta =
        poRate !== null && invoiceRate !== null ? invoiceRate - poRate : null;
      return {
        key,
        itemCode: entry.itemCode,
        description: entry.description,
        ordered,
        dispatched,
        accepted,
        billed,
        poRate,
        invoiceRate,
        quantityDelta,
        rateDelta,
        sourceDocuments: [...entry.sourceDocuments],
      };
    })
    .sort((a, b) => a.description.localeCompare(b.description));
}

export function formatVarianceQuantity(value: bigint | null): string {
  return value === null ? "-" : formatScaledQuantity(value);
}

export function formatVarianceRate(value: bigint | null): string {
  return value === null ? "-" : formatMoney(formatScaledQuantity(value));
}

export const COMPARISON_SCALE = SCALE;

/* ------------------------------------------------------------------ */
/*  Source evidence / resolution / history                            */
/* ------------------------------------------------------------------ */

export function sourceEvidenceRows(
  evidence: Record<string, unknown> | null
): Array<{ label: string; value: string; tone?: "ok" | "warn" | "danger" | "neutral" }> {
  if (!evidence) return [];
  return Object.entries(evidence)
    .filter(([, value]) => value !== null && value !== undefined && value !== "")
    .map(([key, value]) => {
      let display: string;
      if (Array.isArray(value)) {
        display = value.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join(", ");
      } else if (typeof value === "object" && value !== null) {
        display = JSON.stringify(value);
      } else {
        display = String(value);
      }
      return { label: titleize(key), value: display };
    });
}

export const RESOLUTION_TYPES: Record<
  string,
  { label: string; short: string; description: string; tone: "ok" | "warn" | "danger" | "info" }
> = {
  CREDIT_NOTE: {
    label: "Resolved - credit note",
    short: "Credit note",
    description: "The supplier issued a credit for the disputed amount.",
    tone: "ok",
  },
  REINVOICED: {
    label: "Resolved - re-invoiced",
    short: "Re-invoiced",
    description: "The supplier cancelled the invoice and billed again correctly.",
    tone: "info",
  },
  ACCEPTED_TOLERANCE: {
    label: "Resolved - tolerance accepted",
    short: "Tolerance",
    description: "The variance is legitimate and within the approved tolerance.",
    tone: "warn",
  },
  REJECTED: {
    label: "Rejected - payment blocked",
    short: "Rejected",
    description: "The charge is disputed and payment must remain blocked.",
    tone: "danger",
  },
  ACCEPTED: {
    label: "Resolved - accepted",
    short: "Accepted",
    description: "The variance was accepted and documented.",
    tone: "warn",
  },
};

export function resolutionMeta(exception: ReconciliationException) {
  const supporting = exception.resolution_supporting_information;
  const raw = supporting ? asString(supporting.resolution_type) : null;
  const key = raw?.toUpperCase() ?? (exception.status === "REJECTED" ? "REJECTED" : "");
  return RESOLUTION_TYPES[key] ?? null;
}

export function resolutionReference(exception: ReconciliationException): string | null {
  const supporting = exception.resolution_supporting_information;
  if (!supporting) return null;
  return (
    asString(supporting.credit_note_reference) ??
    asString(supporting.replacement_invoice_reference) ??
    asString(supporting.reference) ??
    null
  );
}

export function historyActionMeta(action: string) {
  const key = action.toUpperCase();
  if (key === "CREATED")
    return { label: "Case created", tone: "danger" as const, icon: "spark" };
  if (key === "COMMENT")
    return { label: "Investigation note", tone: "info" as const, icon: "comment" };
  if (key === "ASSIGNED")
    return { label: "Owner changed", tone: "accent" as const, icon: "user" };
  if (key === "RESOLVED")
    return { label: "Resolved", tone: "ok" as const, icon: "check" };
  if (key === "REJECTED")
    return { label: "Rejected", tone: "danger" as const, icon: "x" };
  if (key === "REOPENED")
    return { label: "Reopened", tone: "info" as const, icon: "rotate" };
  if (key === "STATUS_CHANGED")
    return { label: "Status changed", tone: "warn" as const, icon: "arrow" };
  return { label: titleize(action), tone: "neutral" as const, icon: "dot" };
}

export function fieldValueDisplay(key: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  const lower = key.toLowerCase();
  if (
    lower.includes("total") ||
    lower.includes("price") ||
    lower.includes("amount") ||
    lower === "subtotal" ||
    lower === "tax"
  ) {
    return formatMoney(asString(value));
  }
  if (lower.includes("quantity") || lower === "quantity" || lower === "qty") {
    return formatQuantity(asString(value));
  }
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function documentSourceLabel(source: ReportDocumentData["source"]): string {
  if (source === "human") return "Human verified";
  if (source === "ai") return "AI extracted";
  return "No structured data";
}

export function relatedDocumentLabel(
  id: string,
  documentTypesById: Map<string, DocumentType>
): string {
  const type = documentTypesById.get(id);
  return type ? documentTypeMeta(type).short : "DOC";
}

export const CASE_STATUS_META: Record<
  string,
  { label: string; tone: "ok" | "warn" | "danger" | "accent" | "neutral" | "info" }
> = {
  OPEN: { label: "Open", tone: "accent" },
  MATCHED: { label: "Matched", tone: "ok" },
  EXCEPTION: { label: "Exception", tone: "danger" },
  CLOSED: { label: "Closed", tone: "neutral" },
};

export function caseStatusMeta(status: string | null | undefined) {
  if (!status) return { label: "Case", tone: "neutral" as const };
  return (
    CASE_STATUS_META[status.toUpperCase()] ?? {
      label: titleize(status),
      tone: "neutral" as const,
    }
  );
}

export const RUN_STATUS_META: Record<
  string,
  { label: string; tone: "ok" | "warn" | "danger" | "neutral" | "info"; description: string }
> = {
  PASS: {
    label: "Passed",
    tone: "ok",
    description: "Every check passed and the case is ready to close.",
  },
  WARNING: {
    label: "Warnings",
    tone: "warn",
    description: "Warnings were found that require review before closing.",
  },
  FAIL: {
    label: "Failed",
    tone: "danger",
    description: "Critical discrepancies were found in this case.",
  },
  INCOMPLETE: {
    label: "Incomplete",
    tone: "info",
    description: "Reconciliation could not complete because evidence is missing.",
  },
};

export function runStatusMeta(status: string | null | undefined) {
  if (!status) return RUN_STATUS_META.INCOMPLETE;
  return RUN_STATUS_META[status.toUpperCase()] ?? {
    label: titleize(status),
    tone: "neutral" as const,
    description: "Reconciliation status",
  };
}

export const CLAIM_STATUS_META: Record<
  string,
  { label: string; tone: "ok" | "warn" | "danger" | "accent" | "neutral" | "info" }
> = {
  PENDING: { label: "Pending approval", tone: "warn" },
  APPROVED: { label: "Approved", tone: "ok" },
  REJECTED: { label: "Rejected", tone: "danger" },
  USED: { label: "Used", tone: "neutral" },
};

export function claimStatusMeta(status: string | null | undefined) {
  if (!status) return { label: "Claim", tone: "neutral" as const };
  return (
    CLAIM_STATUS_META[status.toUpperCase()] ?? {
      label: titleize(status),
      tone: "neutral" as const,
    }
  );
}
