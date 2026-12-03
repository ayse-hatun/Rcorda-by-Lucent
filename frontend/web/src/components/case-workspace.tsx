"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  FileText,
  Loader2,
  Lock,
  MoreHorizontal,
  RefreshCcw,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  Wrench,
  type LucideIcon,
} from "lucide-react";

import {
  ApiError,
  closeCase,
  closeCaseAsIs,
  deleteCaseDocument,
  documentFileUrl,
  reconcileCase,
  requestCaseReview,
  reviewCaseAgain,
} from "@/lib/api";
import { canManageDocument, canViewReconciliation, roleLabel } from "@/lib/auth";
import { cn } from "@/lib/cn";
import {
  DOCUMENT_TYPES,
  discrepancyMeta,
  documentTypeMeta,
  runStatusMeta,
  severityMeta,
} from "@/lib/domain";
import {
  formatDateTime,
  formatMoney,
  formatQuantity,
  titleize,
} from "@/lib/format";
import type {
  AuthRole,
  CaseAuditEvent,
  CaseDocumentRecord,
  CasePermissions,
  CaseRecord,
  CaseReviewClaim,
  CaseReconciliationRun,
  ReconciliationDiscrepancy,
  UserRecord,
} from "@/lib/types";
import { DocumentDataTable } from "./document-data-table";
import { Modal } from "./modal";
import { useToast } from "./providers";
import {
  Badge,
  CaseStatusBadge,
  ClaimStatusBadge,
  EmptyState,
  SectionHeading,
  SeverityBadge,
  VerificationStatusBadge,
} from "./ui";

const DOC_ORDER = Object.entries(DOCUMENT_TYPES)
  .sort((a, b) => a[1].order - b[1].order)
  .map(([type]) => type);

const SOURCE_LABEL: Record<Source, string> = {
  po: "PO",
  dc: "DC",
  grn: "GRN",
  invoice: "INV",
};

const SOURCE_FOR_DOCUMENT: Record<string, Source> = {
  PURCHASE_ORDER: "po",
  DELIVERY_CHALLAN: "dc",
  GOODS_RECEIPT_NOTE: "grn",
  SUPPLIER_INVOICE: "invoice",
};

const MISSING_FOR_SOURCE: Record<Source, string> = {
  po: "MISSING_PO",
  dc: "MISSING_DC",
  grn: "MISSING_GRN",
  invoice: "MISSING_INVOICE",
};

const MONEY_DISCREPANCIES = new Set([
  "PRICE_VARIANCE",
  "TOTAL_MISMATCH",
  "CALCULATION_DISCREPANCY",
  "CALCULATION_MISMATCH",
  "TAX_DISCREPANCY",
  "SUPPLIER_MISMATCH",
]);

const AUDIT_LABELS: Record<string, string> = {
  CASE_OPENED: "Case opened",
  DOCUMENT_RECEIVED: "Document uploaded",
  DOCUMENT_DELETED: "Document deleted",
  RECONCILIATION_RUN: "Reconciliation run",
  REVIEW_AGAIN: "Documents reprocessed",
  REVIEW_CLAIM_REQUESTED: "Review claim submitted",
  REVIEW_CLAIM_APPROVED: "Review claim approved",
  REVIEW_CLAIM_REJECTED: "Review claim rejected",
  REVIEW_CLAIM_USED: "Review claim used",
  CASE_CLOSED: "Case closed",
  CASE_CLOSED_AS_IS: "Case closed as-is",
  CASE_REOPENED: "Case reopened",
  PO_NUMBER_UPDATED: "PO number updated",
};

type Source = "po" | "dc" | "grn" | "invoice";
type ModalKind = "claim" | "close" | "close-as-is" | "delete" | "review-again" | null;

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.detail ?? error.message;
  return error instanceof Error ? error.message : "Please try again.";
}

function numericSummary(run: CaseReconciliationRun, key: string): string {
  const value = run.summary?.[key];
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value;
  return "0";
}

function formatEvidenceValue(
  key: string,
  value: unknown,
  currency: string
): string | null {
  if (value === null || value === undefined || typeof value === "object") return null;
  const text = String(value);
  if (!text) return null;
  const lowerKey = key.toLowerCase();
  if (/currency/.test(lowerKey)) return text.toUpperCase();
  if (/supplier|status|type|name|code|reference|document/.test(lowerKey)) {
    return titleize(text);
  }
  if (!/^-?\d+(?:\.\d+)?$/.test(text.trim())) return text;
  if (/price|total|amount|value|tax|subtotal|line_sum|stated/.test(lowerKey)) {
    return formatMoney(text, currency);
  }
  return formatQuantity(text);
}

function sourceValue(
  discrepancy: ReconciliationDiscrepancy,
  source: Source,
  documents: CaseDocumentRecord[]
): string | null {
  const evidence = discrepancy.source_evidence ?? {};
  const keys: Record<Source, string[]> = {
    po: ["po_price", "po_total", "po_supplier", "ordered_qty", "ordered_quantity"],
    dc: ["dispatched_qty", "dispatched_quantity"],
    grn: ["accepted_qty", "accepted_quantity", "rejected_qty", "rejected_quantity"],
    invoice: ["invoice_price", "billed_qty", "billed_quantity", "billed_total"],
  };
  const prefixes: Record<Source, string[]> = {
    po: ["po_", "ordered_", "purchase_"],
    dc: ["dc_", "dispatch", "challan"],
    grn: ["grn_", "accepted_", "rejected_", "received_"],
    invoice: ["inv_", "invoice_", "billed_", "billing_"],
  };

  const exact = keys[source].find((key) => evidence[key] !== undefined);
  if (exact) {
    return formatEvidenceValue(exact, evidence[exact], discrepancy.currency);
  }
  const prefixed = Object.keys(evidence).find((key) =>
    prefixes[source].some((prefix) => key.toLowerCase().startsWith(prefix))
  );
  if (prefixed) {
    return formatEvidenceValue(prefixed, evidence[prefixed], discrepancy.currency);
  }
  if (
    source !== "po" &&
    typeof evidence.document_id === "string" &&
    typeof evidence.doc_supplier === "string"
  ) {
    const document = documents.find((item) => item.id === evidence.document_id);
    if (document && SOURCE_FOR_DOCUMENT[document.document_type] === source) {
      return formatEvidenceValue("doc_supplier", evidence.doc_supplier, discrepancy.currency);
    }
  }
  if (source === "po" && discrepancy.expected_value != null) {
    return MONEY_DISCREPANCIES.has(discrepancy.discrepancy_type)
      ? formatMoney(discrepancy.expected_value, discrepancy.currency)
      : formatQuantity(discrepancy.expected_value);
  }
  if (source === "invoice" && discrepancy.actual_value != null) {
    return MONEY_DISCREPANCIES.has(discrepancy.discrepancy_type)
      ? formatMoney(discrepancy.actual_value, discrepancy.currency)
      : formatQuantity(discrepancy.actual_value);
  }
  return null;
}

const SOURCE_NAME: Record<Source, string> = {
  po: "Ordered",
  dc: "Dispatched",
  grn: "Accepted",
  invoice: "Billed",
};

type Tab = "documents" | "findings" | "extracted" | "activity";

function SourceValue({
  discrepancy,
  source,
  documents,
}: {
  discrepancy: ReconciliationDiscrepancy;
  source: Source;
  documents: CaseDocumentRecord[];
}) {
  if (discrepancy.discrepancy_type === MISSING_FOR_SOURCE[source]) {
    return <span className="text-sm font-medium text-danger-ink">Missing</span>;
  }
  if (discrepancy.discrepancy_type === "DOCUMENT_NOT_LINKED") {
    const type = String(discrepancy.source_evidence?.document_type ?? "");
    if (SOURCE_FOR_DOCUMENT[type] === source) {
      return <span className="text-sm font-medium text-warn-ink">Not linked</span>;
    }
  }
  const value = sourceValue(discrepancy, source, documents);
  return value ? (
    <span className="mono-num text-[15px] font-medium text-ink">{value}</span>
  ) : (
    <span className="text-faint">-</span>
  );
}

function FindingRow({
  discrepancy: d,
  documents,
}: {
  discrepancy: ReconciliationDiscrepancy;
  documents: CaseDocumentRecord[];
}) {
  const [open, setOpen] = useState(false);
  const label = discrepancyMeta(d.discrepancy_type);
  const money = MONEY_DISCREPANCIES.has(d.discrepancy_type);
  const fmt = (v: string | null) =>
    v == null ? null : money ? formatMoney(v, d.currency) : formatQuantity(v);
  const risk = Number(d.amount_at_risk);
  const expected = fmt(d.expected_value);
  const actual = fmt(d.actual_value);
  const delta = fmt(d.delta_value);
  const title = d.line_item_description ?? d.item_code ?? label.label;
  const showType = title !== label.label;
  const sources = ["po", "dc", "grn", "invoice"] as Source[];
  const hasSources = sources.some(
    (s) =>
      d.discrepancy_type === MISSING_FOR_SOURCE[s] ||
      (d.discrepancy_type === "DOCUMENT_NOT_LINKED" &&
        SOURCE_FOR_DOCUMENT[String(d.source_evidence?.document_type ?? "")] === s) ||
      Boolean(sourceValue(d, s, documents))
  );
  const hasMore = hasSources || expected || actual || delta;
  return (
    <li className="overflow-hidden rounded-xl border border-line bg-panel">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-start gap-4 px-5 py-4 text-left transition-colors hover:bg-panel-2"
      >
        <span className="mt-0.5 shrink-0">
          <SeverityBadge severity={d.severity} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium text-ink">{title}</span>
          <span className={cn("mt-0.5 block text-sm leading-relaxed text-muted", !open && "line-clamp-1")}>
            {showType ? `${label.label} · ` : ""}
            {d.explanation}
          </span>
        </span>
        {Number.isFinite(risk) && risk > 0 ? (
          <span className="mono-num mt-0.5 shrink-0 text-sm font-semibold text-danger-ink">
            {formatMoney(d.amount_at_risk, d.currency)}
          </span>
        ) : null}
        <ChevronDown className={cn("mt-1 h-4 w-4 shrink-0 text-faint transition-transform", open && "rotate-180")} />
      </button>
      {open && hasMore ? (
        <div className="space-y-3 border-t border-line px-5 pb-5 pt-4">
          {hasSources ? (
            <dl className="m-0 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {sources.map((source) => (
                <div key={source} className="rounded-lg bg-panel-2 px-3 py-2.5">
                  <dt className="text-xs text-faint">{SOURCE_NAME[source]}</dt>
                  <dd className="m-0 mt-0.5">
                    <SourceValue discrepancy={d} source={source} documents={documents} />
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          {expected || actual || delta ? (
            <p className="m-0 text-[13px] text-muted">
              {expected ? <>Expected <span className="mono-num text-ink">{expected}</span></> : null}
              {expected && actual ? " · " : ""}
              {actual ? <>Actual <span className="mono-num text-ink">{actual}</span></> : null}
              {delta ? <> · Difference <span className="mono-num text-ink">{delta}</span></> : null}
            </p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function FindingsTab({
  run,
  documents,
}: {
  run: CaseReconciliationRun | null;
  documents: CaseDocumentRecord[];
}) {
  const [filter, setFilter] = useState<string>("ALL");
  if (!run) {
    return (
      <EmptyState
        icon={RefreshCw}
        title="Not reconciled yet"
        description="Approve all four documents, then run reconciliation to compare the PO, delivery challan, GRN and invoice."
      />
    );
  }
  const meta = runStatusMeta(run.status);
  const sorted = [...run.discrepancies].sort(
    (a, b) => (severityMeta(a.severity).rank ?? 9) - (severityMeta(b.severity).rank ?? 9)
  );
  const counts = new Map<string, number>();
  for (const d of sorted) counts.set(d.severity.toUpperCase(), (counts.get(d.severity.toUpperCase()) ?? 0) + 1);
  const chips: [string, string, number][] = [
    ["ALL", "All", sorted.length],
    ...(["CRITICAL", "WARNING", "INFO"] as const)
      .filter((s) => counts.get(s))
      .map((s) => [s, severityMeta(s).label, counts.get(s) ?? 0] as [string, string, number]),
  ];
  const shown = filter === "ALL" ? sorted : sorted.filter((d) => d.severity.toUpperCase() === filter);
  const atRisk = Number(numericSummary(run, "total_amount_at_risk"));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-4 rounded-xl border border-line bg-panel p-5">
        <div className="min-w-0">
          <Badge tone={meta.tone} dot>{meta.label}</Badge>
          <p className="m-0 mt-2.5 max-w-[46ch] text-sm leading-relaxed text-muted">{meta.description}</p>
          <p className="m-0 mt-1 text-[13px] text-faint">
            Run by {run.created_by} · {formatDateTime(run.created_at)}
          </p>
        </div>
        <dl className="m-0 flex gap-8">
          <div>
            <dt className="text-xs text-faint">Findings</dt>
            <dd className="mono-num m-0 mt-1 text-xl font-semibold">{sorted.length}</dd>
          </div>
          <div>
            <dt className="text-xs text-faint">Billed</dt>
            <dd className="mono-num m-0 mt-1 text-xl font-semibold">{formatMoney(numericSummary(run, "total_billed_amount"))}</dd>
          </div>
          <div>
            <dt className="text-xs text-faint">At risk</dt>
            <dd className={cn("mono-num m-0 mt-1 text-xl font-semibold", atRisk > 0 && "text-danger-ink")}>{formatMoney(atRisk)}</dd>
          </div>
        </dl>
      </div>
      {sorted.length === 0 ? (
        <div className="rounded-xl border border-ok/25 bg-ok-soft px-5 py-8 text-center">
          <CheckCircle2 className="mx-auto h-6 w-6 text-ok" />
          <p className="m-0 mt-2 text-base font-medium text-ok-ink">No discrepancies found</p>
          <p className="m-0 mt-1 text-sm text-muted">The PO, delivery challan, GRN and invoice agree within tolerance.</p>
        </div>
      ) : (
        <>
          {chips.length > 2 ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter findings by severity">
              {chips.map(([id, name, n]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={filter === id}
                  onClick={() => setFilter(id)}
                  className={cn(
                    "rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors",
                    filter === id ? "border-ink bg-ink text-bg" : "border-line bg-panel text-muted hover:border-line-strong hover:text-ink"
                  )}
                >
                  {name} <span className="mono-num ml-0.5 text-xs opacity-70">{n}</span>
                </button>
              ))}
            </div>
          ) : null}
          <ul className="m-0 list-none space-y-2 p-0">
            {shown.map((d) => (
              <FindingRow key={d.id} discrepancy={d} documents={documents} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function auditDetail(event: CaseAuditEvent): string | null {
  const details = event.details;
  if (!details) return null;
  for (const key of ["reason", "review_note", "file_name"]) {
    const v = details[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  const documentType = details.document_type;
  if (typeof documentType === "string" && documentType.trim()) {
    return documentTypeMeta(documentType).label;
  }
  return null;
}

function ActivityTab({ claims, events }: { claims: CaseReviewClaim[]; events: CaseAuditEvent[] }) {
  return (
    <div className="max-w-2xl space-y-10">
      {claims.length > 0 ? (
        <section>
          <h2 className="m-0 font-display text-lg font-semibold tracking-[-0.02em]">Replacement requests</h2>
          <ul className="m-0 mt-4 list-none space-y-3 p-0">
            {claims.map((claim) => {
              const doc = documentTypeMeta(claim.document_type ?? "");
              return (
                <li key={claim.id} className="rounded-xl border border-line bg-panel p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ClaimStatusBadge status={claim.status} />
                    <span className="text-[13px] text-faint">{formatDateTime(claim.created_at)}</span>
                  </div>
                  <p className="m-0 mt-2.5 text-sm leading-relaxed text-ink">{claim.reason}</p>
                  <p className="m-0 mt-1.5 text-[13px] text-muted">
                    {doc.label}
                    {claim.document_number ? ` · ${claim.document_number}` : ""} · {claim.requested_by_name} (
                    {roleLabel(claim.requested_by_role as AuthRole) || claim.requested_by_role})
                  </p>
                  {claim.review_note ? (
                    <p className="m-0 mt-2.5 rounded-lg bg-panel-2 px-3 py-2 text-[13px] text-muted">
                      Administrator: {claim.review_note}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <section>
        <h2 className="m-0 font-display text-lg font-semibold tracking-[-0.02em]">History</h2>
        {events.length === 0 ? (
          <p className="mt-3 text-sm text-muted">Uploads, reviews and closures will appear here.</p>
        ) : (
          <ol className="m-0 mt-5 list-none p-0">
            {events.slice(0, 40).map((event, i, all) => {
              const label = AUDIT_LABELS[event.action] ?? titleize(event.action);
              const detail = auditDetail(event);
              return (
                <li key={event.id} className="relative flex gap-4 pb-6 last:pb-0">
                  {i < all.length - 1 ? <span className="absolute left-[5px] top-4 h-full w-px bg-line-strong" aria-hidden="true" /> : null}
                  <span className="relative z-10 mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full border-2 border-line-strong bg-bg" />
                  <div className="min-w-0">
                    <p className="m-0 text-sm font-medium text-ink">{label}</p>
                    <p className="m-0 mt-0.5 text-[13px] text-muted">
                      {event.actor_name} · {roleLabel(event.actor_role as AuthRole) || event.actor_role} ·{" "}
                      {formatDateTime(event.created_at)}
                    </p>
                    {detail ? <p className="m-0 mt-0.5 text-[13px] text-faint">{detail}</p> : null}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}

type StepState = "done" | "current" | "todo";

function Stepper({ steps }: { steps: { label: string; detail: string; state: StepState }[] }) {
  return (
    <ol className="m-0 grid list-none grid-cols-4 gap-2 p-0" aria-label="Case progress">
      {steps.map((s, i) => (
        <li key={s.label} aria-current={s.state === "current" ? "step" : undefined}>
          <div className="flex items-center">
            <span
              className={cn(
                "grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 text-xs font-semibold",
                s.state === "done" && "border-ok bg-ok text-white",
                s.state === "current" && "border-accent bg-accent text-accent-contrast",
                s.state === "todo" && "border-line-strong bg-panel text-faint"
              )}
            >
              {s.state === "done" ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : i + 1}
            </span>
            {i < steps.length - 1 ? (
              <span className={cn("mx-2 h-0.5 flex-1 rounded-full", s.state === "done" ? "bg-ok" : "bg-line")} />
            ) : null}
          </div>
          <p className={cn("m-0 mt-2.5 text-sm font-medium", s.state === "todo" ? "text-faint" : "text-ink")}>{s.label}</p>
          <p className="m-0 hidden truncate text-[13px] text-muted sm:block">{s.detail}</p>
        </li>
      ))}
    </ol>
  );
}

type MenuItem = { label: string; icon: LucideIcon; onClick: () => void; danger?: boolean };

function MoreMenu({ items, disabled }: { items: MenuItem[]; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  if (items.length === 0) return null;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className="btn btn-secondary"
      >
        <MoreHorizontal className="h-4 w-4" /> More
      </button>
      {open ? (
        <div role="menu" className="animate-pop absolute right-0 top-full z-20 mt-2 w-64 overflow-hidden rounded-xl border border-line bg-panel p-1.5 shadow-pop">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
                className={cn(
                  "flex h-10 w-full items-center gap-2.5 rounded-lg px-3 text-sm transition-colors hover:bg-panel-3",
                  item.danger ? "text-danger-ink" : "text-ink"
                )}
              >
                <Icon className="h-4 w-4" /> {item.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function permissionsFor(data: CaseRecord): CasePermissions {
  return data.permissions;
}

export function CaseWorkspace({
  initialCase,
  currentUser,
}: {
  initialCase: CaseRecord;
  currentUser: UserRecord | null;
}) {
  const data = initialCase;
  const router = useRouter();
  const { toast } = useToast();
  const permissions = permissionsFor(data);
  const role = currentUser?.role ?? null;
  const showReconciliation = canViewReconciliation(role);

  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(
    data.documents[0]?.id ?? null
  );
  const [modal, setModal] = useState<ModalKind>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [claimDocumentId, setClaimDocumentId] = useState("");
  const [claimReason, setClaimReason] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(
    data.status === "EXCEPTION" && showReconciliation ? "findings" : "documents"
  );

  useEffect(() => {
    if (
      selectedDocumentId &&
      data.documents.some((document) => document.id === selectedDocumentId)
    ) {
      return;
    }
    setSelectedDocumentId(data.documents[0]?.id ?? null);
  }, [data.documents, selectedDocumentId]);

  const byType = useMemo(
    () =>
      new Map(
        data.documents.map((document) => [document.document_type, document] as const)
      ),
    [data.documents]
  );
  const selectedDocument =
    data.documents.find((document) => document.id === selectedDocumentId) ?? null;
  const deletableIds = new Set(permissions.deletable_document_ids);
  const deleteTarget = data.documents.find(
    (document) => document.id === deleteTargetId
  );
  const activeClaim = data.active_claim;
  const isClosed = data.status === "CLOSED";
  const isCloser = role === "ADMIN" || role === "FINANCE";
  const anyBusy = busy !== null;

  const documentLabel = selectedDocument
    ? documentTypeMeta(selectedDocument.document_type).label
    : "document";

  const openModal = (kind: Exclude<ModalKind, null>) => {
    setModalError(null);
    setCloseNote("");
    setClaimReason("");
    setClaimDocumentId(selectedDocument?.id ?? data.documents[0]?.id ?? "");
    setDeleteTargetId(null);
    setModal(kind);
  };

  const closeModal = () => {
    if (anyBusy) return;
    setModal(null);
    setModalError(null);
  };

  const notifyError = (title: string, error: unknown) => {
    toast({ title, description: errorMessage(error), tone: "error" });
  };

  const handleReconcile = async () => {
    if (anyBusy) return;
    setBusy("reconcile");
    try {
      const result = await reconcileCase(data.id);
      const meta = runStatusMeta(result.run_status);
      toast({
        title:
          result.outcome === "NEEDS_REVIEW"
            ? "Documents need review"
            : `Reconciliation ${meta.label.toLowerCase()}`,
        description: result.message,
        tone:
          result.outcome === "RECONCILED" && result.run_status === "PASS"
            ? "success"
            : "info",
      });
      router.refresh();
    } catch (error) {
      notifyError("Reconciliation failed", error);
    } finally {
      setBusy(null);
    }
  };

  const handleReviewAgain = async () => {
    if (anyBusy) return;
    setBusy("review-again");
    try {
      const result = await reviewCaseAgain(data.id);
      toast({
        title: "Documents sent for review",
        description: result.message,
        tone: "success",
      });
      setModal(null);
      router.refresh();
    } catch (error) {
      setModalError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const handleClaim = async () => {
    if (!claimDocumentId) {
      setModalError("Choose a document to replace.");
      return;
    }
    if (claimReason.trim().length < 5) {
      setModalError("Explain why the document needs to be replaced.");
      return;
    }
    setBusy("claim");
    setModalError(null);
    try {
      await requestCaseReview(data.id, claimDocumentId, claimReason.trim());
      toast({
        title: "Review claim submitted",
        description: "An administrator will review your request.",
        tone: "success",
      });
      setModal(null);
      router.refresh();
    } catch (error) {
      setModalError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const handleClose = async (asIs: boolean) => {
    const note = closeNote.trim();
    if (asIs && !note) {
      setModalError("A note is required when closing with exceptions.");
      return;
    }
    setBusy(asIs ? "close-as-is" : "close");
    setModalError(null);
    try {
      if (asIs) {
        await closeCaseAsIs(data.id, note);
      } else {
        await closeCase(data.id, note || undefined);
      }
      toast({
        title: asIs ? "Case closed with exceptions" : "Case closed",
        description: asIs
          ? "The discrepancies were accepted and the case is now read-only."
          : "The matched case is now read-only.",
        tone: "success",
      });
      setModal(null);
      router.refresh();
    } catch (error) {
      setModalError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy("delete");
    setModalError(null);
    try {
      const result = await deleteCaseDocument(data.id, deleteTarget.id);
      toast({
        title: "Document deleted",
        description: result.consumed_claim_id
          ? "The approved claim was used. The case is back to Open - upload a replacement document."
          : "The case is back to Open. Upload a replacement document when ready.",
        tone: "success",
      });
      setModal(null);
      setDeleteTargetId(null);
      router.refresh();
    } catch (error) {
      setModalError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  const uploadHref = (type: string) => {
    const params = new URLSearchParams({ type });
    params.set("case", data.id);
    if (data.po_number) params.set("po", data.po_number);
    return `/upload?${params.toString()}`;
  };

  const total = DOC_ORDER.length;
  const uploaded = data.documents.length;
  const approved = data.documents.filter((d) => d.verification_status === "APPROVED").length;
  const run = data.latest_reconciliation;
  const findingCount = run?.discrepancies.length ?? 0;
  const reconciled = ["MATCHED", "EXCEPTION", "CLOSED"].includes(data.status);
  const atRisk = run ? Number(numericSummary(run, "total_amount_at_risk")) : 0;

  const stepDone = [uploaded >= total, approved >= total, reconciled, isClosed];
  const currentIdx = stepDone.findIndex((d) => !d);
  const stepState = (i: number): StepState => (stepDone[i] ? "done" : i === currentIdx ? "current" : "todo");
  const steps = [
    { label: "Upload", detail: `${uploaded} of ${total} uploaded`, state: stepState(0) },
    { label: "Review", detail: `${approved} of ${total} approved`, state: stepState(1) },
    {
      label: "Reconcile",
      detail: !reconciled ? "Not run" : data.status === "EXCEPTION" ? `${findingCount} finding${findingCount === 1 ? "" : "s"}` : "Passed",
      state: stepState(2),
    },
    { label: "Close", detail: isClosed ? "Closed" : "Open", state: stepState(3) },
  ];

  const firstPending = DOC_ORDER.find((t) => byType.get(t) && byType.get(t)?.verification_status !== "APPROVED");
  const firstMissing = DOC_ORDER.find((t) => !byType.get(t));

  type Next = { tone: "accent" | "danger" | "ok" | "warn" | "neutral"; icon: LucideIcon; title: string; body: string; primary?: React.ReactNode };
  let next: Next;
  if (activeClaim?.status === "PENDING") {
    next = {
      tone: "warn",
      icon: Clock,
      title: "Waiting for an administrator",
      body: `${activeClaim.requested_by_name} asked to replace the ${documentTypeMeta(activeClaim.document_type ?? "").label.toLowerCase()}. Uploads and deletions stay locked until it is decided.`,
      primary: role === "ADMIN" ? <Link href="/admin/claims" className="btn btn-primary">Decide claim</Link> : undefined,
    };
  } else if (activeClaim?.status === "APPROVED") {
    next = {
      tone: "ok",
      icon: ShieldCheck,
      title: "Replacement approved",
      body:
        activeClaim.requested_by_email === currentUser?.email
          ? "Delete the approved document in the Documents tab, then upload its replacement."
          : "The requester can now delete the approved document and upload its replacement.",
    };
  } else if (data.status === "EXCEPTION") {
    next = showReconciliation
      ? {
          tone: "danger",
          icon: AlertTriangle,
          title: `${findingCount} mismatch${findingCount === 1 ? "" : "es"} to resolve`,
          body: `${atRisk > 0 ? `${formatMoney(atRisk)} is at risk. ` : ""}Go through each finding, then reprocess the documents or close the case with the exceptions accepted.`,
          primary:
            tab !== "findings" ? (
              <button type="button" className="btn btn-primary" onClick={() => setTab("findings")}>
                See mismatches <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <>
                {permissions.can_review_again ? (
                  <button type="button" className="btn btn-secondary" disabled={anyBusy} onClick={() => openModal("review-again")}>
                    <Wrench className="h-4 w-4" /> Fix and review again
                  </button>
                ) : null}
                {isCloser && permissions.can_close_as_is ? (
                  <button type="button" className="btn btn-primary" disabled={anyBusy} onClick={() => openModal("close-as-is")}>
                    <Lock className="h-4 w-4" /> Close with exceptions
                  </button>
                ) : null}
              </>
            ),
        }
      : { tone: "warn", icon: Clock, title: "Finance is reviewing the mismatches", body: "Reconciliation found differences. Finance will resolve them or close the case." };
  } else if (data.status === "MATCHED") {
    next = {
      tone: "ok",
      icon: CheckCircle2,
      title: "Reconciliation passed",
      body: isCloser ? "Every document agrees. Close the case to lock it." : "Every document agrees. Finance will close the case.",
      primary: isCloser ? (
        <button type="button" className="btn btn-primary" disabled={anyBusy || !permissions.can_close_case} onClick={() => openModal("close")}>
          <CheckCircle2 className="h-4 w-4" /> Close case
        </button>
      ) : undefined,
    };
  } else if (firstPending) {
    const doc = byType.get(firstPending)!;
    next = {
      tone: "accent",
      icon: FileText,
      title: `Review the ${documentTypeMeta(firstPending).label.toLowerCase()}`,
      body: `${approved} of ${total} documents approved so far. Check the extracted data against the original.`,
      primary: (
        <Link href={`/documents/${doc.id}/review`} className="btn btn-primary">
          Open review <ArrowRight className="h-4 w-4" />
        </Link>
      ),
    };
  } else if (firstMissing) {
    const meta = documentTypeMeta(firstMissing);
    next = canManageDocument(role, firstMissing)
      ? {
          tone: "accent",
          icon: Upload,
          title: `Upload the ${meta.label.toLowerCase()}`,
          body: `${uploaded} of ${total} documents are in. ${meta.description}.`,
          primary: (
            <Link href={uploadHref(firstMissing)} className="btn btn-primary">
              <Upload className="h-4 w-4" /> Upload {meta.short}
            </Link>
          ),
        }
      : {
          tone: "neutral",
          icon: Clock,
          title: `Waiting for the ${meta.label.toLowerCase()}`,
          body: `${meta.tone === "accent" ? "Procurement" : "The document owner"} needs to upload it before this case can move on.`,
        };
  } else {
    next = showReconciliation
      ? {
          tone: "accent",
          icon: RefreshCw,
          title: "Ready to reconcile",
          body: "All four documents are approved. Run reconciliation to compare them.",
          primary: (
            <button type="button" className="btn btn-primary" onClick={handleReconcile} disabled={anyBusy || !permissions.can_reconcile}>
              {busy === "reconcile" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              Run reconciliation
            </button>
          ),
        }
      : { tone: "neutral", icon: CheckCircle2, title: "All documents approved", body: "Finance will run reconciliation." };
  }

  const menu: MenuItem[] = [];
  if (!isClosed) {
    if (role && role !== "ADMIN" && permissions.can_request_review)
      menu.push({ label: "Request document replacement", icon: ShieldCheck, onClick: () => openModal("claim") });
    const explicit = data.status === "EXCEPTION" && showReconciliation && tab === "findings";
    if (showReconciliation && permissions.can_review_again && !explicit)
      menu.push({ label: "Fix and review again", icon: Wrench, onClick: () => openModal("review-again"), danger: true });
    if (isCloser && permissions.can_close_case && data.status !== "MATCHED")
      menu.push({ label: "Close case", icon: CheckCircle2, onClick: () => openModal("close") });
    if (isCloser && permissions.can_close_as_is && !explicit)
      menu.push({ label: "Close with exceptions", icon: Lock, onClick: () => openModal("close-as-is") });
  }

  const toneIcon: Record<Next["tone"], string> = {
    accent: "bg-accent-soft text-accent-ink",
    danger: "bg-danger-soft text-danger-ink",
    ok: "bg-ok-soft text-ok-ink",
    warn: "bg-warn-soft text-warn-ink",
    neutral: "bg-panel-3 text-muted",
  };
  const NextIcon = next.icon;

  const tabs: { id: Tab; label: string; count?: string; alert?: boolean }[] = [
    { id: "documents", label: "Documents", count: `${uploaded}/${total}` },
    ...(showReconciliation
      ? [{ id: "findings" as Tab, label: "Mismatches", count: run ? String(findingCount) : undefined, alert: data.status === "EXCEPTION" }]
      : [{ id: "extracted" as Tab, label: "Extracted data" }]),
    { id: "activity", label: "Activity", count: String(data.audit_events.length) },
  ];

  return (
    <div className="mx-auto max-w-[1240px] space-y-6">
      <header>
        <Link href="/app" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Cases
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="m-0 font-display text-[1.75rem] font-semibold leading-tight tracking-[-0.035em] sm:text-[2rem]">{data.name}</h1>
            <p className="m-0 mt-2 text-sm text-muted">
              <span className="mono-num">{data.case_number}</span>
              {" · "}
              {data.po_number ? <span className="mono-num">{data.po_number}</span> : <span className="text-faint">PO number pending</span>}
              {" · "}Opened {formatDateTime(data.created_at)}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <CaseStatusBadge status={data.status} />
            {data.close_mode ? <Badge tone="neutral">{titleize(data.close_mode)}</Badge> : null}
          </div>
        </div>
      </header>

      <section aria-label="Case status" className="rounded-2xl border border-line bg-panel p-6">
        <Stepper steps={steps} />
        <div className="mt-6 border-t border-line pt-6">
          {isClosed ? (
            <div className="flex items-start gap-4">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-panel-3 text-muted">
                <Lock className="h-[18px] w-[18px]" />
              </span>
              <div>
                <p className="m-0 text-base font-medium">Closed by {data.closed_by ?? "unknown"}</p>
                <p className="m-0 mt-0.5 text-sm text-muted">
                  {formatDateTime(data.closed_at)}
                  {data.close_reason ? ` · ${data.close_reason}` : ""}. This case is read-only.
                </p>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
              <div className="flex min-w-0 flex-1 items-start gap-4">
                <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-full", toneIcon[next.tone])}>
                  <NextIcon className="h-[18px] w-[18px]" />
                </span>
                <div className="min-w-0">
                  <p className="m-0 text-base font-medium">{next.title}</p>
                  <p className="m-0 mt-0.5 max-w-[60ch] text-sm leading-relaxed text-muted">{next.body}</p>
                </div>
              </div>
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <MoreMenu items={menu} disabled={anyBusy} />
                {next.primary}
              </div>
            </div>
          )}
        </div>
      </section>

      <div>
        <div role="tablist" aria-label="Case sections" className="flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "-mb-px flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3.5 py-3 text-sm font-medium transition-colors",
                tab === t.id ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"
              )}
            >
              {t.label}
              {t.count ? (
                <span className={cn("mono-num rounded-md px-1.5 py-0.5 text-xs", t.alert ? "bg-danger-soft text-danger-ink" : "bg-panel-3 text-muted")}>{t.count}</span>
              ) : null}
            </button>
          ))}
        </div>

        <div role="tabpanel" className="pt-6">
          {tab === "documents" ? (
            <div className="grid gap-6 lg:grid-cols-[minmax(0,23rem)_minmax(0,1fr)]">
              <ul className="m-0 h-fit list-none divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel p-0">
                {DOC_ORDER.map((type) => {
                  const meta = documentTypeMeta(type);
                  const document = byType.get(type);
                  const isApproved = document?.verification_status === "APPROVED";
                  const selected = document?.id === selectedDocumentId;
                  const canUpload = !document && !isClosed && canManageDocument(role, type);
                  const deletable = document ? deletableIds.has(document.id) : false;
                  return (
                    <li key={type} className={cn("flex items-center gap-3 px-4 py-3.5 transition-colors", selected && "bg-panel-2")}>
                      <button
                        type="button"
                        onClick={() => document && setSelectedDocumentId(document.id)}
                        disabled={!document}
                        className={cn("flex min-w-0 flex-1 items-center gap-3 text-left", document ? "cursor-pointer" : "cursor-default")}
                      >
                        <span
                          className={cn(
                            "grid h-9 w-9 shrink-0 place-items-center rounded-full text-[11px] font-semibold",
                            isApproved && "bg-ok-soft text-ok-ink",
                            document && !isApproved && "bg-warn-soft text-warn-ink",
                            !document && "border border-dashed border-line-strong text-faint"
                          )}
                        >
                          {isApproved ? <Check className="h-4 w-4" strokeWidth={2.5} /> : document ? <Clock className="h-4 w-4" /> : meta.short}
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-medium text-ink">{meta.label}</span>
                          <span className="block truncate text-[13px] text-muted">
                            {document ? (
                              <>
                                <span className="mono-num">{document.document_number ?? document.file_name ?? "Uploaded"}</span>
                                {" · "}
                                {isApproved ? "Approved" : "Awaiting review"}
                              </>
                            ) : (
                              "Not uploaded"
                            )}
                          </span>
                        </span>
                      </button>
                      {document ? (
                        <Link href={`/documents/${document.id}/review`} className="shrink-0 text-sm font-medium text-accent hover:underline">
                          {document.can_review || !isApproved ? "Review" : "View"}
                        </Link>
                      ) : canUpload ? (
                        <Link href={uploadHref(type)} className="btn btn-secondary btn-sm shrink-0">
                          <Upload className="h-3.5 w-3.5" /> Upload
                        </Link>
                      ) : (
                        <span className="shrink-0 text-[13px] text-faint">{isClosed ? "Read-only" : "Waiting"}</span>
                      )}
                      {document && !isClosed && deletable ? (
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteTargetId(document.id);
                            setModalError(null);
                            setModal("delete");
                          }}
                          className="icon-btn h-8 w-8 shrink-0 text-danger hover:bg-danger-soft"
                          title="Delete document"
                          aria-label={`Delete ${meta.label}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>

              <div className="overflow-hidden rounded-xl border border-line bg-panel lg:sticky lg:top-20 lg:self-start">
                <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
                  <div className="min-w-0">
                    <h2 className="m-0 truncate text-base font-medium">{selectedDocument ? documentLabel : "Preview"}</h2>
                    <p className="m-0 truncate text-[13px] text-muted">
                      {selectedDocument ? (selectedDocument.file_name ?? "Stored document") : "Select a document to see it here."}
                    </p>
                  </div>
                  {selectedDocument ? (
                    <a href={documentFileUrl(selectedDocument.id)} className="btn btn-secondary btn-sm shrink-0" target="_blank" rel="noreferrer">
                      <Download className="h-3.5 w-3.5" /> Download
                    </a>
                  ) : null}
                </div>
                {selectedDocument ? (
                  <iframe
                    key={selectedDocument.id}
                    src={documentFileUrl(selectedDocument.id, true)}
                    title={`${documentLabel} preview`}
                    className="h-[62vh] min-h-[440px] w-full bg-white"
                  />
                ) : (
                  <div className="p-5">
                    <EmptyState compact icon={FileText} title="No document selected" description="Upload a document to this case to preview and review it." />
                  </div>
                )}
              </div>
            </div>
          ) : null}

          {tab === "findings" && showReconciliation ? <FindingsTab run={run} documents={data.documents} /> : null}
          {tab === "extracted" ? <DocumentDataTable documents={data.documents} /> : null}
          {tab === "activity" ? <ActivityTab claims={data.claims} events={data.audit_events} /> : null}
        </div>
      </div>

      <Modal
        open={modal === "claim"}
        onClose={closeModal}
        title="Request claim review"
        description="An administrator must approve replacing a document in this case."
        footer={
          <>
            <button
              type="button"
              onClick={closeModal}
              disabled={anyBusy}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleClaim}
              disabled={anyBusy}
              className="btn btn-primary"
            >
              {busy === "claim" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Submit claim
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <label className="block">
            <span className="label">Document to replace</span>
            <select
              className="input"
              value={claimDocumentId}
              onChange={(event) => setClaimDocumentId(event.target.value)}
              disabled={anyBusy}
            >
              {data.documents.map((document) => (
                <option key={document.id} value={document.id}>
                  {documentTypeMeta(document.document_type).label}
                  {document.document_number ? `  |  ${document.document_number}` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Reason</span>
            <textarea
              className="input min-h-[100px]"
              placeholder="Explain what is wrong with the document and why it needs replacing."
              value={claimReason}
              onChange={(event) => setClaimReason(event.target.value)}
              disabled={anyBusy}
            />
          </label>
          {modalError ? <p className="text-sm text-danger-ink">{modalError}</p> : null}
        </div>
      </Modal>

      <Modal
        open={modal === "review-again"}
        onClose={closeModal}
        title="Fix and review again"
        description="Every document will be re-extracted and reset to pending review. Approvals will be cleared."
        footer={
          <>
            <button
              type="button"
              onClick={closeModal}
              disabled={anyBusy}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleReviewAgain}
              disabled={anyBusy}
              className="btn btn-danger"
            >
              {busy === "review-again" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RefreshCcw className="h-4 w-4" />
              )}
              Reprocess documents
            </button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-muted">
          Use this when extraction is wrong or a document needs a fresh OCR pass. All four
          documents must be approved again before reconciliation can run. Existing
          reconciliation results stay visible until the next run.
        </p>
        {modalError ? <p className="mt-3 text-sm text-danger-ink">{modalError}</p> : null}
      </Modal>

      <Modal
        open={modal === "close" || modal === "close-as-is"}
        onClose={closeModal}
        title={modal === "close-as-is" ? "Close with exceptions" : "Close case"}
        description={
          modal === "close-as-is"
            ? "The case will be closed even though discrepancies remain. A note is required for the audit trail."
            : "This confirms reconciliation passed and closes the case."
        }
        footer={
          <>
            <button
              type="button"
              onClick={closeModal}
              disabled={anyBusy}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleClose(modal === "close-as-is")}
              disabled={anyBusy}
              className={
                modal === "close-as-is"
                  ? "btn btn-danger"
                  : "btn border-ok/40 bg-ok text-white hover:bg-ok/90"
              }
            >
              {busy === "close" || busy === "close-as-is" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Lock className="h-4 w-4" />
              )}
              {modal === "close-as-is" ? "Close with exceptions" : "Close case"}
            </button>
          </>
        }
      >
        <label className="block">
          <span className="label">
            {modal === "close-as-is" ? "Exception note" : "Closing note (optional)"}
          </span>
          <textarea
            className="input min-h-[100px]"
            placeholder={
              modal === "close-as-is"
                ? "Explain why this case is being closed with unresolved discrepancies."
                : "Add any context for the audit trail."
            }
            value={closeNote}
            onChange={(event) => setCloseNote(event.target.value)}
            disabled={anyBusy}
          />
        </label>
        {modalError ? <p className="mt-3 text-sm text-danger-ink">{modalError}</p> : null}
      </Modal>

      <Modal
        open={modal === "delete"}
        onClose={closeModal}
        title="Delete document"
        description={
          deleteTarget
            ? `${documentTypeMeta(deleteTarget.document_type).label} will be removed from this case.`
            : undefined
        }
        footer={
          <>
            <button
              type="button"
              onClick={closeModal}
              disabled={anyBusy}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={anyBusy}
              className="btn btn-danger"
            >
              {busy === "delete" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              Delete document
            </button>
          </>
        }
      >
        <div className="space-y-3 text-sm leading-relaxed text-muted">
          <p>
            The file is permanently removed from the case and the case returns to Open.
            Upload a replacement document afterwards.
          </p>
          {role === "ADMIN" ? (
            <p>Administrator deletions also supersede any active review claims.</p>
          ) : (
            <p>This action will consume the administrator-approved review claim.</p>
          )}
          {modalError ? <p className="text-danger-ink">{modalError}</p> : null}
        </div>
      </Modal>
    </div>
  );
}

