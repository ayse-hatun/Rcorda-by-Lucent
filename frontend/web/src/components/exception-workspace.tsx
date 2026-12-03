"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Ban,
  CheckCircle2,
  ClipboardList,
  Clock3,
  FileMinus2,
  FilePlus2,
  FileText,
  History,
  Loader2,
  Lock,
  MessageSquareText,
  PackageCheck,
  Receipt,
  RotateCcw,
  Scale,
  Send,
  TriangleAlert,
  Truck,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import { cn } from "@/lib/cn";
import { canManageException, roleLabel } from "@/lib/auth";
import { useUser } from "./user-context";
import {
  buildVarianceRows,
  discrepancyMeta,
  documentSourceLabel,
  documentTypeMeta,
  exceptionEvidence,
  exceptionQueue,
  exceptionStatusMeta,
  formatVarianceQuantity,
  formatVarianceRate,
  historyActionMeta,
  isOpenException,
  QUEUE_META,
  RESOLUTION_TYPES,
  resolutionMeta,
  resolutionReference as getResolutionReference,
  severityMeta,
  sourceEvidenceRows,
  type EvidenceState,
} from "@/lib/domain";
import {
  formatAge,
  formatDateTime,
  formatMoney,
  formatNumber,
  shortCaseId,
  shortId,
} from "@/lib/format";
import type {
  EvidenceDocument,
  OwnerQueue,
  ReconciliationException,
  ReconciliationReport,
} from "@/lib/types";
import {
  addExceptionNote,
  assignException,
  reopenException,
  resolveException,
  updateExceptionStatus,
} from "@/lib/api";
import {
  Badge,
  DocumentStatusBadge,
  EmptyState,
  ExceptionStatusBadge,
  KeyValue,
  SeverityBadge,
} from "./ui";
import { Modal } from "./modal";
import { useToast } from "./providers";

const DOCUMENT_ORDER = [
  "PURCHASE_ORDER",
  "DELIVERY_CHALLAN",
  "GOODS_RECEIPT_NOTE",
  "SUPPLIER_INVOICE",
] as const;

const DOCUMENT_ICONS: Record<string, LucideIcon> = {
  PURCHASE_ORDER: ClipboardList,
  DELIVERY_CHALLAN: Truck,
  GOODS_RECEIPT_NOTE: PackageCheck,
  SUPPLIER_INVOICE: Receipt,
};

const RESOLUTION_OPTIONS: Array<{ value: string; icon: LucideIcon }> = [
  { value: "CREDIT_NOTE", icon: FileMinus2 },
  { value: "REINVOICED", icon: FilePlus2 },
  { value: "ACCEPTED_TOLERANCE", icon: Scale },
  { value: "ACCEPTED", icon: CheckCircle2 },
  { value: "REJECTED", icon: Ban },
];

const TONE_DOT: Record<string, string> = {
  danger: "bg-danger",
  warn: "bg-warn",
  ok: "bg-ok",
  accent: "bg-accent",
  info: "bg-info",
  neutral: "bg-faint",
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The action could not be completed.";
}

function signedQuantity(value: bigint | null): string {
  if (value === null) return "-";
  return value > 0n ? `+${formatVarianceQuantity(value)}` : formatVarianceQuantity(value);
}

function signedRate(value: bigint | null): string {
  if (value === null) return "-";
  return value > 0n ? `+${formatVarianceRate(value)}` : formatVarianceRate(value);
}

function actorLabel(actor: string): string {
  if (actor === "system") return "Recorda";
  return actor.replace(/[._-]+/g, " ");
}

function detailText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === "string" ? value : JSON.stringify(value);
}

export function ExceptionWorkspace({
  exception,
  report,
  reportError,
  documents,
}: {
  exception: ReconciliationException;
  report: ReconciliationReport | null;
  reportError: string | null;
  documents: EvidenceDocument[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const user = useUser();
  const [current, setCurrent] = useState(exception);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [resolveOpen, setResolveOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [resolutionType, setResolutionType] = useState("CREDIT_NOTE");
  const [resolutionNotes, setResolutionNotes] = useState("");
  const [resolutionReference, setResolutionReference] = useState("");
  const [resolutionAmount, setResolutionAmount] = useState("");
  const [reopenNote, setReopenNote] = useState("");

  const queue = exceptionQueue(current);
  const queueMeta = QUEUE_META[queue];
  const typeMeta = discrepancyMeta(current.exception_type);
  const statusMeta = exceptionStatusMeta(current.status);
  const severity = severityMeta(current.severity);
  const open = isOpenException(current);
  const terminal = current.status === "RESOLVED" || current.status === "REJECTED";
  const canManage = canManageException(user?.role, current.exception_type);

  const documentTypesById = useMemo(
    () => new Map(documents.map((document) => [document.id, document.document_type])),
    [documents]
  );
  const evidence = useMemo(
    () => exceptionEvidence(current, documentTypesById),
    [current, documentTypesById]
  );
  const evidenceState: Record<string, EvidenceState> = {
    PURCHASE_ORDER: evidence.po,
    DELIVERY_CHALLAN: evidence.dc,
    GOODS_RECEIPT_NOTE: evidence.grn,
    SUPPLIER_INVOICE: evidence.invoice,
  };

  const documentsByType = useMemo(() => {
    const map = new Map<string, EvidenceDocument[]>();
    for (const document of documents) {
      const key = document.document_type.toUpperCase();
      map.set(key, [...(map.get(key) ?? []), document]);
    }
    return map;
  }, [documents]);

  const varianceRows = useMemo(() => buildVarianceRows(report), [report]);
  const sourceRows = useMemo(() => sourceEvidenceRows(current.source_evidence), [current]);
  const resolution = resolutionMeta(current);
  const reference = getResolutionReference(current);

  const timeline = useMemo(
    () =>
      [...current.history].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      ),
    [current.history]
  );

  const apply = (next: ReconciliationException) => {
    setCurrent(next);
    router.refresh();
  };

  const addNote = async (event: React.FormEvent) => {
    event.preventDefault();
    if (note.trim().length < 2) return;
    setBusy("note");
    try {
      const next = await addExceptionNote(current, note.trim());
      apply(next);
      setNote("");
      toast({ title: "Investigation note added", tone: "success" });
    } catch (error) {
      toast({ title: "Note not saved", description: errorMessage(error), tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const assignQueue = async (nextQueue: OwnerQueue) => {
    if (nextQueue === queue) return;
    setBusy("assign");
    try {
      const next = await assignException(current, nextQueue);
      apply(next);
      toast({
        title: `Owner changed to ${nextQueue}`,
        description: "The handoff is recorded in the case history.",
        tone: "success",
      });
    } catch (error) {
      toast({ title: "Owner not changed", description: errorMessage(error), tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const startReview = async () => {
    if (current.status !== "OPEN") return;
    setBusy("review");
    try {
      const next = await updateExceptionStatus(current.id, {
        status: "UNDER_REVIEW",
        note: `Review started by ${user?.full_name ?? "an owner"}.`,
      });
      apply(next);
      toast({ title: "Case moved to review", tone: "success" });
    } catch (error) {
      toast({ title: "Could not start review", description: errorMessage(error), tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const openResolution = (type = "CREDIT_NOTE") => {
    setResolutionType(type);
    setResolveOpen(true);
  };

  const resolveCase = async (event: React.FormEvent) => {
    event.preventDefault();
    if (resolutionNotes.trim().length < 3) return;
    setBusy("resolve");
    try {
      let latest = current;
      if (latest.status === "OPEN") {
        latest = await updateExceptionStatus(latest.id, {
          status: "UNDER_REVIEW",
          note: "Review started before resolution.",
        });
        setCurrent(latest);
      }

      const supporting = {
        resolution_type: resolutionType,
        ...(resolutionReference.trim() ? { reference: resolutionReference.trim() } : {}),
        ...(resolutionAmount.trim() ? { resolved_amount: resolutionAmount.trim() } : {}),
      };

      const next =
        resolutionType === "REJECTED"
          ? await updateExceptionStatus(latest.id, {
              status: "REJECTED",
              note: resolutionNotes.trim(),
              supporting_information: supporting,
            })
          : await resolveException(latest.id, {
              resolution_notes: resolutionNotes.trim(),
              resolution_type: resolutionType,
              reference: resolutionReference.trim() || undefined,
              amount: resolutionAmount.trim() || undefined,
            });

      apply(next);
      setResolveOpen(false);
      setResolutionNotes("");
      setResolutionReference("");
      setResolutionAmount("");
      toast({
        title:
          resolutionType === "REJECTED"
            ? "Case rejected - payment remains blocked"
            : "Exception resolved",
        description: `${shortCaseId(current.id)} now carries a complete audit trail.`,
        tone: "success",
      });
    } catch (error) {
      toast({ title: "Resolution not recorded", description: errorMessage(error), tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const reopenCase = async (event: React.FormEvent) => {
    event.preventDefault();
    if (reopenNote.trim().length < 3) return;
    setBusy("reopen");
    try {
      const next = await reopenException(current, reopenNote.trim());
      apply(next);
      setReopenOpen(false);
      setReopenNote("");
      toast({
        title: "Case reopened",
        description: "It is back in the queue with its previous resolution intact.",
        tone: "success",
      });
    } catch (error) {
      toast({ title: "Could not reopen case", description: errorMessage(error), tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      <Link
        href="/exceptions"
        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-muted transition hover:text-ink"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Back to exception inbox
      </Link>

      <section className="card relative overflow-hidden p-5">
        <div className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-accent-soft opacity-70 blur-2xl" />
        <div className="relative flex flex-wrap items-start justify-between gap-5">
          <div className="min-w-0 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="mono text-[10px] font-medium uppercase tracking-[0.14em] text-faint">
                {shortCaseId(current.id)}
              </span>
              <span className="h-1 w-1 rounded-full bg-line-strong" />
              <span className="text-[10px] text-muted">{typeMeta.label}</span>
              <span className="h-1 w-1 rounded-full bg-line-strong" />
              <span className="text-[10px] text-muted">{current.supplier_name ?? "Supplier unlinked"}</span>
            </div>
            <h1 className="mt-2 text-[clamp(1.55rem,2.5vw,2.2rem)] font-semibold leading-[1.1] tracking-tight text-ink">
              {current.line_item_description || typeMeta.label}
            </h1>
            <p className="mt-2 max-w-2xl text-[12.5px] leading-6 text-muted">
              {current.description}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <ExceptionStatusBadge status={current.status} />
              <SeverityBadge severity={current.severity} />
              <Badge tone={queueMeta.tone} dot>
                {queue} queue
              </Badge>
              <span className="flex items-center gap-1 text-[10px] text-faint">
                <Clock3 className="h-3 w-3" />
                {formatAge(current.created_at)}
              </span>
            </div>
          </div>
          <div className="shrink-0 rounded-xl border border-line bg-panel-2/70 px-4 py-3 text-right">
            <p className="eyebrow">Financial impact</p>
            <p className="mono-num mt-1 text-[1.6rem] font-semibold leading-none text-ink">
              {formatMoney(current.financial_impact, current.currency)}
            </p>
            <p className="mt-1.5 text-[10px] text-muted">
              {severity.label}  |  {current.currency}
            </p>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-5">
          <section>
            <div className="mb-2.5 flex flex-wrap items-end justify-between gap-2">
              <div>
                <p className="eyebrow">Evidence chain</p>
                <h2 className="mt-0.5 text-[15px] font-semibold text-ink">
                  Documents behind this match
                </h2>
              </div>
              <span className="text-[10px] text-faint">
                {documents.length} linked document{documents.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-4">
              {DOCUMENT_ORDER.map((type) => {
                const meta = documentTypeMeta(type);
                const Icon = DOCUMENT_ICONS[type] ?? FileText;
                const found = documentsByType.get(type) ?? [];
                const primary = found[0];
                const state = evidenceState[type];
                const missing = state === "missing";
                return (
                  <div
                    key={type}
                    className={cn(
                      "card relative flex flex-col overflow-hidden p-3.5",
                      missing && "border-danger/40"
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={cn(
                          "flex h-8 w-8 items-center justify-center rounded-lg",
                          missing
                            ? "bg-danger-soft text-danger"
                            : primary
                              ? "bg-accent-soft text-accent"
                              : "bg-panel-3 text-muted"
                        )}
                      >
                        <Icon className="h-4 w-4" />
                      </span>
                      {found.length > 1 ? (
                        <span className="badge badge-neutral">+{found.length - 1}</span>
                      ) : null}
                      {missing ? <TriangleAlert className="h-3.5 w-3.5 text-danger" /> : null}
                    </div>
                    <p className="mt-2.5 text-[9px] font-medium uppercase tracking-[0.13em] text-faint">
                      {meta.short}
                    </p>
                    <p className="mt-0.5 text-[12px] font-semibold text-ink">{meta.label}</p>
                    {primary ? (
                      <>
                        <p className="mono mt-1 truncate text-[10px] text-muted">
                          {primary.document_number ?? shortId(primary.id)}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          <DocumentStatusBadge status={primary.status} />
                          <span className="text-[9px] text-faint">
                            {documentSourceLabel(primary.source)}
                          </span>
                        </div>
                        <Link
                          href={`/documents/${primary.id}/review`}
                          className="mt-auto flex items-center gap-1 pt-3 text-[10px] font-medium text-accent hover:underline"
                        >
                          Open document
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                      </>
                    ) : (
                      <>
                        <p className="mt-1 text-[10px] leading-4 text-muted">
                          {missing
                            ? "Not on file - this is what triggered the exception."
                            : state === "present"
                              ? "Referenced in evidence but not linked to a file."
                              : "No document linked to this match."}
                        </p>
                        <span className="mt-auto flex items-center gap-1 pt-3 text-[10px] text-faint">
                          <Lock className="h-3 w-3" />
                          {missing ? "Awaiting upload" : "Not available"}
                        </span>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3.5">
              <div>
                <p className="eyebrow">Source evidence</p>
                <h2 className="mt-0.5 text-[15px] font-semibold text-ink">What tripped the match</h2>
              </div>
              <span className="badge badge-danger">{typeMeta.label}</span>
            </div>
            <div className="grid gap-0 lg:grid-cols-[1.15fr_1fr]">
              <div className="border-b border-line p-4 lg:border-b-0 lg:border-r">
                <p className="text-[12.5px] leading-6 text-ink">{current.description}</p>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-line bg-panel-2/60 p-2.5">
                    <p className="text-[9px] uppercase tracking-[0.1em] text-faint">Amount at risk</p>
                    <p className="mono-num mt-1 text-[13px] font-semibold text-danger">
                      {formatMoney(current.financial_impact, current.currency)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-line bg-panel-2/60 p-2.5">
                    <p className="text-[9px] uppercase tracking-[0.1em] text-faint">Line item</p>
                    <p className="mono mt-1 truncate text-[11px] font-medium text-ink">
                      {current.item_code ?? current.line_item_description ?? "Not linked"}
                    </p>
                  </div>
                </div>
                {current.source_evidence ? (
                  <p className="mt-3 flex items-start gap-1.5 text-[10px] leading-4 text-faint">
                    <Lock className="mt-0.5 h-3 w-3 shrink-0" />
                    Persisted reconciliation evidence is immutable. Corrections belong on the source
                    document, not the case.
                  </p>
                ) : null}
              </div>
              <div className="p-4">
                <p className="eyebrow mb-2">Observed values</p>
                {sourceRows.length > 0 ? (
                  <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                    {sourceRows.slice(0, 8).map((row) => (
                      <div key={row.label} className="border-b border-line/70 py-1.5 last:border-0">
                        <p className="text-[9px] text-faint">{row.label}</p>
                        <p className="mono mt-0.5 break-words text-[10px] text-ink">{row.value}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] leading-5 text-muted">
                    No structured evidence snapshot is attached to this exception.
                  </p>
                )}
              </div>
            </div>
          </section>

          <section className="table-shell">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3.5">
              <div>
                <p className="eyebrow">Three-way comparison</p>
                <h2 className="mt-0.5 text-[15px] font-semibold text-ink">
                  Ordered  |  dispatched  |  accepted  |  billed
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {DOCUMENT_ORDER.map((type) => (
                  <span
                    key={type}
                    className="flex items-center gap-1 text-[9px] font-medium uppercase tracking-[0.08em] text-muted"
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        type === "PURCHASE_ORDER" && "bg-accent",
                        type === "DELIVERY_CHALLAN" && "bg-info",
                        type === "GOODS_RECEIPT_NOTE" && "bg-warn",
                        type === "SUPPLIER_INVOICE" && "bg-danger"
                      )}
                    />
                    {documentTypeMeta(type).short}
                  </span>
                ))}
              </div>
            </div>

            {varianceRows.length > 0 ? (
              <div className="scroll-x">
                <table className="w-full min-w-[760px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-line bg-panel-2/55">
                      <th className="table-head px-4 py-2.5">Line item</th>
                      <th className="table-head px-3 py-2.5 text-right">PO</th>
                      <th className="table-head px-3 py-2.5 text-right">DC</th>
                      <th className="table-head px-3 py-2.5 text-right">GRN</th>
                      <th className="table-head px-3 py-2.5 text-right">INV</th>
                      <th className="table-head px-3 py-2.5 text-right">Delta qty</th>
                      <th className="table-head px-3 py-2.5 text-right">Delta rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {varianceRows.map((row) => (
                      <tr key={row.key} className="row-hover border-b border-line/70 last:border-0">
                        <td className="px-4 py-2.5">
                          <p className="max-w-[220px] truncate text-[11px] font-medium text-ink">
                            {row.description}
                          </p>
                          <p className="mono mt-0.5 text-[9px] text-faint">
                            {row.itemCode ?? row.key}
                            {row.sourceDocuments.length > 0
                              ? `  |  ${row.sourceDocuments.join(" / ")}`
                              : ""}
                          </p>
                        </td>
                        <td className="mono-num px-3 py-2.5 text-right text-[11px] text-ink">
                          {formatVarianceQuantity(row.ordered)}
                        </td>
                        <td className="mono-num px-3 py-2.5 text-right text-[11px] text-muted">
                          {formatVarianceQuantity(row.dispatched)}
                        </td>
                        <td className="mono-num px-3 py-2.5 text-right text-[11px] text-muted">
                          {formatVarianceQuantity(row.accepted)}
                        </td>
                        <td className="mono-num px-3 py-2.5 text-right text-[11px] font-medium text-ink">
                          {formatVarianceQuantity(row.billed)}
                        </td>
                        <td
                          className={cn(
                            "mono-num px-3 py-2.5 text-right text-[11px] font-medium",
                            row.quantityDelta !== null && row.quantityDelta !== 0n
                              ? "text-danger"
                              : "text-muted"
                          )}
                        >
                          {signedQuantity(row.quantityDelta)}
                        </td>
                        <td
                          className={cn(
                            "mono-num px-3 py-2.5 text-right text-[11px] font-medium",
                            row.rateDelta !== null && row.rateDelta !== 0n
                              ? row.rateDelta > 0n
                                ? "text-danger"
                                : "text-ok"
                              : "text-muted"
                          )}
                        >
                          {signedRate(row.rateDelta)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-4">
                <EmptyState
                  icon={FileText}
                  title={report ? "No comparable line items" : "Comparison unavailable"}
                  description={
                    report
                      ? "The linked report has no structured line items across the four evidence types."
                      : reportError ?? "The reconciliation report could not be loaded."
                  }
                />
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5">
              <span className="text-[9.5px] text-faint">
                Delta qty = billed - accepted. Positive rate variance is billed above the order rate.
              </span>
              {report ? (
                <span className="mono text-[9px] text-faint">
                  {shortId(report.run_id, 12)}  |  {formatDateTime(report.created_at)}
                </span>
              ) : null}
            </div>
          </section>

          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3.5">
              <div>
                <p className="eyebrow">Persisted findings</p>
                <h2 className="mt-0.5 text-[15px] font-semibold text-ink">
                  Rule outcomes on this run
                </h2>
              </div>
              <span className="flex items-center gap-1 text-[10px] text-faint">
                <Lock className="h-3 w-3" />
                Authoritative report
              </span>
            </div>
            {report && report.discrepancies.length > 0 ? (
              <div className="divide-y divide-line">
                {report.discrepancies.map((finding) => {
                  const findingMeta = discrepancyMeta(finding.discrepancy_type);
                  return (
                    <div key={finding.id} className="p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <SeverityBadge severity={finding.severity} />
                            <p className="text-[12px] font-semibold text-ink">
                              {findingMeta.label}
                            </p>
                            {finding.item_code ? (
                              <span className="mono text-[9px] text-faint">{finding.item_code}</span>
                            ) : null}
                          </div>
                          <p className="mt-1.5 max-w-2xl text-[11px] leading-5 text-muted">
                            {finding.explanation}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-[9px] uppercase tracking-[0.1em] text-faint">
                            Amount at risk
                          </p>
                          <p className="mono-num mt-0.5 text-[13px] font-semibold text-danger">
                            {formatMoney(finding.amount_at_risk, finding.currency)}
                          </p>
                        </div>
                      </div>
                      <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {(
                          [
                            ["Expected", finding.expected_value],
                            ["Actual", finding.actual_value],
                            ["Delta", finding.delta_value],
                          ] as Array<[string, string | null]>
                        ).map(([label, value]) => (
                          <div
                            key={label}
                            className="rounded-md border border-line bg-panel-2/50 px-2 py-1.5"
                          >
                            <p className="text-[8.5px] uppercase tracking-[0.08em] text-faint">
                              {label}
                            </p>
                            <p className="mono mt-0.5 truncate text-[10px] text-ink">
                              {value ?? "-"}
                            </p>
                          </div>
                        ))}
                        <div className="rounded-md border border-line bg-panel-2/50 px-2 py-1.5">
                          <p className="text-[8.5px] uppercase tracking-[0.08em] text-faint">Queue</p>
                          <p className="mt-0.5 text-[10px] text-ink">{findingMeta.queue}</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-4">
                <EmptyState
                  icon={TriangleAlert}
                  title={report ? "No persisted findings" : "Report unavailable"}
                  description={
                    report
                      ? "This run has no discrepancy records attached."
                      : reportError ?? "The linked reconciliation report could not be loaded."
                  }
                />
              </div>
            )}
          </section>
        </div>

        <aside className="min-w-0 space-y-4">
          <section className="card overflow-hidden">
            <div className="border-b border-line px-4 py-3">
              <p className="eyebrow">Decision</p>
              <h2 className="mt-0.5 text-[14px] font-semibold text-ink">
                {terminal ? "This case is closed" : "Move the case forward"}
              </h2>
            </div>
            <div className="space-y-3 p-4">
              <div
                className={cn(
                  "rounded-lg border p-3",
                  terminal ? "border-ok/30 bg-ok-soft/60" : "border-line bg-panel-2/60"
                )}
              >
                <div className="flex items-start gap-2">
                  <span
                    className={cn(
                      "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md",
                      terminal ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn"
                    )}
                  >
                    {terminal ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <History className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <div>
                    <p className="text-[11px] font-medium text-ink">{statusMeta.label}</p>
                    <p className="mt-0.5 text-[10px] leading-4 text-muted">{statusMeta.description}</p>
                  </div>
                </div>
              </div>

              {terminal ? (
                <div className="rounded-lg border border-line p-3">
                  <p className="text-[10px] font-medium text-ink">
                    {resolution?.label ??
                      (current.status === "REJECTED" ? "Rejected - payment blocked" : "Resolved")}
                  </p>
                  {current.resolution_notes ? (
                    <p className="mt-1 text-[10px] leading-4 text-muted">{current.resolution_notes}</p>
                  ) : null}
                  {reference ? (
                    <p className="mono mt-1.5 text-[9px] text-faint">Ref  |  {reference}</p>
                  ) : null}
                  {current.resolved_at ? (
                    <p className="mt-1 text-[9px] text-faint">
                      Closed {formatDateTime(current.resolved_at)}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {canManage ? (
                <div>
                  <label
                    htmlFor="owner-queue"
                    className="mb-1 block text-[10px] font-medium text-muted"
                  >
                    Owner queue
                  </label>
                  <select
                    id="owner-queue"
                    value={queue}
                    onChange={(event) => assignQueue(event.target.value as OwnerQueue)}
                    disabled={!open || busy !== null}
                    className="select"
                  >
                    <option value="Stores">Stores - quantity and receipt</option>
                    <option value="Finance">Finance - price and tax</option>
                    <option value="Procurement">Procurement - order and supplier</option>
                  </select>
                  <p className="mt-1 text-[9.5px] leading-4 text-faint">
                    {queueMeta.questions} {queueMeta.description.toLowerCase()}.
                  </p>
                </div>
              ) : (
                <div className="rounded-lg border border-line bg-panel-2/60 p-3 text-[10px] leading-4 text-muted">
                  <Lock className="mr-1.5 inline h-3 w-3 text-faint" />
                  Your role ({roleLabel(user?.role)}) views this case only -
                  {typeMeta.label.toLowerCase()} exceptions are managed by
                  ADMIN or the owning team.
                </div>
              )}

              {open && canManage ? (
                <>
                  {current.status === "OPEN" ? (
                    <button
                      type="button"
                      onClick={startReview}
                      disabled={busy !== null}
                      className="btn btn-primary w-full"
                    >
                      {busy === "review" ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <History className="h-4 w-4" />
                      )}
                      Start review
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openResolution()}
                      disabled={busy !== null}
                      className="btn btn-primary w-full"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Resolve case
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openResolution("REJECTED")}
                    disabled={busy !== null}
                    className="btn btn-outline-danger w-full"
                  >
                    <Ban className="h-4 w-4" />
                    Reject &amp; block payment
                  </button>
                </>
              ) : canManage ? (
                <button
                  type="button"
                  onClick={() => setReopenOpen(true)}
                  disabled={busy !== null}
                  className="btn btn-secondary w-full"
                >
                  <RotateCcw className="h-4 w-4" />
                  Reopen case
                </button>
              ) : null}
            </div>
          </section>

          <section className="card overflow-hidden">
            <div className="border-b border-line px-4 py-3">
              <p className="eyebrow">Case file</p>
              <h2 className="mt-0.5 text-[14px] font-semibold text-ink">{shortCaseId(current.id)}</h2>
            </div>
            <div className="divide-y divide-line/60 px-4 py-1">
              <KeyValue label="Discrepancy">{typeMeta.label}</KeyValue>
              <KeyValue label="Supplier">{current.supplier_name ?? "Not linked"}</KeyValue>
              <KeyValue label="PO reference" mono>
                {current.po_reference ?? "-"}
              </KeyValue>
              <KeyValue label="Reconciliation run" mono>
                {shortId(current.reconciliation_run_id, 12)}
              </KeyValue>
              <KeyValue label="Raised">{formatDateTime(current.created_at)}</KeyValue>
              <KeyValue label="Last movement">{formatAge(current.updated_at)}</KeyValue>
              <KeyValue label="Case ID" mono>
                {shortId(current.id, 12)}
              </KeyValue>
            </div>
          </section>

          <section className="card overflow-hidden">
            <div className="flex items-center justify-between border-b border-line px-4 py-3">
              <div>
                <p className="eyebrow">Investigation</p>
                <h2 className="mt-0.5 text-[14px] font-semibold text-ink">Audit trail</h2>
              </div>
              <span className="badge badge-neutral">{formatNumber(timeline.length)} events</span>
            </div>

            <div className="max-h-[420px] overflow-y-auto px-4 py-3">
              {timeline.length === 0 ? (
                <p className="py-4 text-[11px] text-muted">No history recorded yet.</p>
              ) : (
                <ol className="relative space-y-3.5 before:absolute before:bottom-1 before:left-[5px] before:top-1 before:w-px before:bg-line">
                  {timeline.map((entry) => {
                    const meta = historyActionMeta(entry.action);
                    const assigned = detailText(entry.details?.assigned_department);
                    return (
                      <li key={entry.id} className="relative pl-4">
                        <span
                          className={cn(
                            "absolute left-0 top-1.5 h-[11px] w-[11px] rounded-full border-2 border-bg",
                            TONE_DOT[meta.tone] ?? "bg-faint"
                          )}
                        />
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <p className="text-[10.5px] font-medium text-ink">{meta.label}</p>
                          <span className="text-[9px] text-faint">
                            {formatAge(entry.created_at)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[9px] text-faint">
                          {actorLabel(entry.actor_id)}
                          {entry.from_status && entry.to_status
                            ? `  |  ${entry.from_status} -> ${entry.to_status}`
                            : ""}
                        </p>
                        {entry.note ? (
                          <p className="mt-1 rounded-md border border-line bg-panel-2/55 px-2 py-1.5 text-[10px] leading-4 text-muted">
                            {entry.note}
                          </p>
                        ) : null}
                        {assigned ? (
                          <p className="mt-1 text-[9px] text-accent">Assigned to {assigned}</p>
                        ) : null}
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            {canManage ? (
              <form onSubmit={addNote} className="border-t border-line p-3">
                <label htmlFor="investigation-note" className="sr-only">
                  Add an investigation note
                </label>
                <textarea
                  id="investigation-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={2}
                  placeholder="Add a note to the audit trail..."
                  className="input"
                />
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-[9px] text-faint">
                    <MessageSquareText className="mr-1 inline h-3 w-3" />
                    Notes are permanent
                  </span>
                  <button
                    type="submit"
                    disabled={note.trim().length < 2 || busy !== null}
                    className="btn btn-secondary btn-sm"
                  >
                    {busy === "note" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Add note
                  </button>
                </div>
              </form>
            ) : null}
          </section>

          <section className="card p-4">
            <div className="flex items-start gap-2.5">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <UserRound className="h-3.5 w-3.5" />
              </span>
              <div>
                <p className="text-[11px] font-medium text-ink">One case, one owner</p>
                <p className="mt-0.5 text-[10px] leading-4 text-muted">
                  Changing the queue records a handoff. The evidence and prior notes stay with the
                  case so the next owner can pick up without rework.
                </p>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-line pt-2.5">
              <span className="flex items-center gap-1.5 text-[9px] text-faint">
                <Lock className="h-3 w-3" />
                {current.currency}  |  persisted case
              </span>
              <Link
                href={
                  current.po_document_id
                    ? `/documents/${current.po_document_id}/review`
                    : "/documents"
                }
                className={cn(
                  "flex items-center gap-1 text-[9px] font-medium text-accent hover:underline",
                  !current.po_document_id && "pointer-events-none opacity-40"
                )}
              >
                Source PO
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </section>
        </aside>
      </div>

      <Modal
        open={resolveOpen}
        onClose={() => setResolveOpen(false)}
        title="Record a resolution"
        description="The resolution and its supporting reference become part of the permanent case history."
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setResolveOpen(false)}
              className="btn btn-secondary"
              disabled={busy !== null}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="resolution-form"
              disabled={busy !== null || resolutionNotes.trim().length < 3}
              className={cn(
                "btn",
                resolutionType === "REJECTED" ? "btn-danger" : "btn-primary"
              )}
            >
              {busy === "resolve" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : resolutionType === "REJECTED" ? (
                <Ban className="h-4 w-4" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
              {resolutionType === "REJECTED" ? "Reject & block payment" : "Resolve & close"}
            </button>
          </>
        }
      >
        <form id="resolution-form" onSubmit={resolveCase} className="space-y-3.5">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {RESOLUTION_OPTIONS.map((option) => {
              const meta = RESOLUTION_TYPES[option.value];
              const Icon = option.icon;
              const selected = resolutionType === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setResolutionType(option.value)}
                  className={cn(
                    "rounded-lg border p-2.5 text-left transition",
                    selected
                      ? meta.tone === "danger"
                        ? "border-danger/50 bg-danger-soft/60"
                        : "border-accent/50 bg-accent-soft/60"
                      : "border-line bg-panel-2/40 hover:border-line-strong hover:bg-panel-2"
                  )}
                >
                  <div className="flex items-start gap-2">
                    <span
                      className={cn(
                        "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md",
                        meta.tone === "danger"
                          ? "bg-danger-soft text-danger"
                          : meta.tone === "ok"
                            ? "bg-ok-soft text-ok"
                            : meta.tone === "info"
                              ? "bg-info-soft text-info"
                              : "bg-warn-soft text-warn"
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <div>
                      <p className="text-[10.5px] font-medium text-ink">{meta.short}</p>
                      <p className="mt-0.5 text-[9px] leading-3.5 text-muted">{meta.description}</p>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          <div>
            <label htmlFor="resolution-notes" className="label">
              Resolution notes <span className="text-danger">*</span>
            </label>
            <textarea
              id="resolution-notes"
              value={resolutionNotes}
              onChange={(event) => setResolutionNotes(event.target.value)}
              rows={3}
              required
              minLength={3}
              placeholder="What was agreed, with whom, and why is the variance acceptable or disputed?"
              className="input"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="resolution-reference" className="label">
                {resolutionType === "CREDIT_NOTE"
                  ? "Credit note reference"
                  : resolutionType === "REINVOICED"
                    ? "Replacement invoice reference"
                    : "Supporting reference"}
              </label>
              <input
                id="resolution-reference"
                value={resolutionReference}
                onChange={(event) => setResolutionReference(event.target.value)}
                placeholder="e.g. CN-2048"
                className="input"
              />
            </div>
            <div>
              <label htmlFor="resolution-amount" className="label">
                Agreed amount
              </label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[11px] text-faint">
                  $
                </span>
                <input
                  id="resolution-amount"
                  value={resolutionAmount}
                  onChange={(event) => setResolutionAmount(event.target.value)}
                  placeholder="0.00"
                  inputMode="decimal"
                  className="input pl-7"
                />
              </div>
            </div>
          </div>

          {resolutionType === "REJECTED" ? (
            <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft/40 p-2.5">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
              <p className="text-[10px] leading-4 text-muted">
                Rejecting keeps payment blocked and records the dispute. The case can be reopened if
                new evidence arrives.
              </p>
            </div>
          ) : null}
        </form>
      </Modal>

      <Modal
        open={reopenOpen}
        onClose={() => setReopenOpen(false)}
        title="Reopen this case"
        description="Explain what changed. The prior resolution stays visible in the audit trail."
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setReopenOpen(false)}
              className="btn btn-secondary"
              disabled={busy !== null}
            >
              Cancel
            </button>
            <button
              type="submit"
              form="reopen-form"
              disabled={busy !== null || reopenNote.trim().length < 3}
              className="btn btn-primary"
            >
              {busy === "reopen" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <RotateCcw className="h-4 w-4" />
              )}
              Reopen case
            </button>
          </>
        }
      >
        <form id="reopen-form" onSubmit={reopenCase}>
          <label htmlFor="reopen-note" className="label">
            Reason for reopening <span className="text-danger">*</span>
          </label>
          <textarea
            id="reopen-note"
            value={reopenNote}
            onChange={(event) => setReopenNote(event.target.value)}
            rows={3}
            required
            minLength={3}
            placeholder="What new evidence or dispute needs another look?"
            className="input"
          />
        </form>
      </Modal>
    </div>
  );
}
