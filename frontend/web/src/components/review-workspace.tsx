"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  CheckCircle2,
  ChevronRight,
  Download,
  FileSearch,
  FileText,
  Loader2,
  Lock,
  MessageSquareText,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Undo2,
  X,
  type LucideIcon,
} from "lucide-react";

import {
  approveVerification,
  claimVerification,
  correctVerificationField,
  correctVerificationLineItem,
  documentFileUrl,
  releaseVerification,
  rejectVerification,
  resubmitVerification,
  triggerExtraction,
  triggerOcr,
  ApiError,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import {
  documentStatusMeta,
  documentTypeMeta,
  verificationStatusMeta,
} from "@/lib/domain";
import {
  formatDateTime,
  formatFileSize,
  humanizeKey,
  safeJson,
  shortId,
} from "@/lib/format";
import type {
  CaseDocumentRecord,
  CorrectionRecord,
  DocumentRecord,
  ExtractionRecord,
  OcrRunRecord,
  VerificationRecord,
} from "@/lib/types";
import { canManageDocument, canViewOcr, roleLabel } from "@/lib/auth";
import { DocumentDataTable } from "./document-data-table";
import { useUser } from "./user-context";
import { Modal } from "./modal";
import { useToast } from "./providers";
import {
  Badge,
  DocumentStatusBadge,
  DocumentTypeChip,
  KeyValue,
  VerificationStatusBadge,
} from "./ui";

type FieldMap = Record<string, string>;

function toFieldMap(fields: Record<string, unknown> | null | undefined): FieldMap {
  if (!fields) return {};
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      value === null || value === undefined
        ? ""
        : typeof value === "object"
          ? JSON.stringify(value)
          : String(value),
    ])
  );
}

function copyItems(items: Record<string, unknown>[] | null | undefined) {
  return (items ?? []).map((item) => ({ ...item }));
}

function inputValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.detail ?? error.message;
  return error instanceof Error ? error.message : "Something went wrong.";
}

const FIELD_ORDER = [
  "po_number",
  "grn_number",
  "dc_number",
  "invoice_number",
  "po_reference",
  "supplier_name",
  "issue_date",
  "order_date",
  "delivery_date",
  "received_date",
  "invoice_date",
  "due_date",
  "currency",
  "subtotal",
  "freight",
  "tax_amount",
  "tax",
  "grand_total",
];

function orderFields(fields: FieldMap): string[] {
  const keys = Object.keys(fields);
  return [
    ...FIELD_ORDER.filter((key) => keys.includes(key)),
    ...keys
      .filter((key) => !FIELD_ORDER.includes(key))
      .sort((a, b) => a.localeCompare(b)),
  ];
}

const ITEM_COLUMNS = [
  "item_code",
  "item_description",
  "quantity",
  "ordered_quantity",
  "dispatched_quantity",
  "received_quantity",
  "accepted_quantity",
  "unit_price",
  "line_total",
];

function itemColumns(items: Record<string, unknown>[]): string[] {
  const keys = new Set<string>();
  for (const item of items) {
    for (const key of Object.keys(item)) keys.add(key);
  }
  const extras = [...keys]
    .filter((key) => !ITEM_COLUMNS.includes(key))
    .sort((a, b) => a.localeCompare(b));
  return [
    ...ITEM_COLUMNS.filter((key) => keys.has(key) || itemColumnsCore.includes(key)),
    ...extras,
  ];
}

const itemColumnsCore = [
  "item_code",
  "item_description",
  "quantity",
  "unit_price",
  "line_total",
];

type StepState = "done" | "current" | "todo" | "bad";

function Stepper({ steps }: { steps: { label: string; detail: string; state: StepState }[] }) {
  return (
    <ol className="m-0 grid list-none grid-cols-3 gap-2 p-0" aria-label="Review progress">
      {steps.map((s, i) => (
        <li key={s.label} aria-current={s.state === "current" ? "step" : undefined}>
          <div className="flex items-center">
            <span
              className={cn(
                "grid h-7 w-7 shrink-0 place-items-center rounded-full border-2 text-xs font-semibold",
                s.state === "done" && "border-ok bg-ok text-white",
                s.state === "current" && "border-accent bg-accent text-accent-contrast",
                s.state === "bad" && "border-danger bg-danger text-white",
                s.state === "todo" && "border-line-strong bg-panel text-faint"
              )}
            >
              {s.state === "done" ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : s.state === "bad" ? <X className="h-3.5 w-3.5" strokeWidth={3} /> : i + 1}
            </span>
            {i < steps.length - 1 ? (
              <span className={cn("mx-2 h-0.5 flex-1 rounded-full", s.state === "done" ? "bg-ok" : "bg-line")} />
            ) : null}
          </div>
          <p className={cn("m-0 mt-2.5 text-sm font-medium", s.state === "todo" ? "text-faint" : "text-ink")}>{s.label}</p>
          <p className="m-0 hidden truncate text-[13px] text-muted sm:block xl:hidden">{s.detail}</p>
        </li>
      ))}
    </ol>
  );
}

export function ReviewWorkspace({
  document,
  supplierName,
  extraction,
  verification,
  corrections,
  ocrRuns,
}: {
  document: DocumentRecord;
  supplierName: string | null;
  extraction: ExtractionRecord | null;
  verification: VerificationRecord | null;
  corrections: CorrectionRecord[];
  ocrRuns: OcrRunRecord[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const user = useUser();
  const canManage = canManageDocument(user?.role, document.document_type);
  const showOcr = canViewOcr(user?.role);

  const initialFields = useMemo(
    () => toFieldMap(verification?.verified_fields ?? extraction?.fields),
    [verification, extraction]
  );
  const initialItems = useMemo(
    () => copyItems(verification?.verified_line_items ?? extraction?.line_items),
    [verification, extraction]
  );

  const [session, setSession] = useState<VerificationRecord | null>(verification);
  const [fields, setFields] = useState<FieldMap>(initialFields);
  const [items, setItems] = useState<Record<string, unknown>[]>(initialItems);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [view, setView] = useState<"source" | "data" | "ocr">("source");
  const [sourceFailed, setSourceFailed] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");

  const originalFields = useRef<FieldMap>(initialFields);
  const originalItems = useRef<Record<string, unknown>[]>(initialItems);

  const canEdit = canManage && session?.status === "IN_REVIEW";
  const isTerminal = session?.status === "APPROVED" || session?.status === "REJECTED";
  const fieldKeys = orderFields(fields);
  const columns = itemColumns(items);

  const dirtyFields = Object.entries(fields).filter(
    ([key, value]) => value !== (originalFields.current[key] ?? "")
  );
  const dirtyItems = items
    .map((item, index) => ({
      index,
      updates: Object.fromEntries(
        Object.entries(item).filter(
          ([key, value]) =>
            inputValue(value) !== inputValue(originalItems.current[index]?.[key])
        )
      ),
    }))
    .filter((entry) => Object.keys(entry.updates).length > 0);
  const dirty = dirtyFields.length > 0 || dirtyItems.length > 0;

  const hasSource = Boolean(document.s3_key);
  const isImage = document.mime_type?.startsWith("image/") ?? false;
  const isPdf = document.mime_type === "application/pdf";
  const latestOcr = showOcr
    ? [...ocrRuns].sort((a, b) => b.run_number - a.run_number)[0] ?? null
    : null;
  const ocrText = latestOcr?.full_text || latestOcr?.pages?.[0]?.raw_text || "";

  const dataRecord: CaseDocumentRecord = {
    ...document,
    verification_status: session?.status ?? null,
    extraction_id: extraction?.id ?? null,
    extraction_status: extraction?.status ?? null,
    has_extraction: Boolean(extraction),
    can_review: !session || session.status !== "APPROVED",
    fields: verification?.verified_fields ?? extraction?.fields ?? null,
    line_items: verification?.verified_line_items ?? extraction?.line_items ?? null,
  };

  const resetFromSession = (next: VerificationRecord) => {
    const nextFields = toFieldMap(next.verified_fields);
    const nextItems = copyItems(next.verified_line_items);
    setSession(next);
    setFields(nextFields);
    setItems(nextItems);
    originalFields.current = nextFields;
    originalItems.current = nextItems;
  };

  const claim = async (): Promise<VerificationRecord | null> => {
    if (!session) return null;
    setBusy("claim");
    try {
      const next = await claimVerification(document.id, session.version);
      resetFromSession(next);
      toast({ tone: "success", title: "Review claimed", description: "The document is now locked to you." });
      return next;
    } catch (error) {
      toast({ tone: "error", title: "Could not claim review", description: describeError(error) });
      return null;
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!session) return;
    if (!canEdit) {
      toast({ tone: "error", title: "Claim the review first", description: "Only the active reviewer can save corrections." });
      return;
    }
    if (!dirty) {
      toast({ tone: "info", title: "Nothing to save", description: "No fields have changed." });
      return;
    }

    setBusy("save");
    try {
      let latest = session;
      for (const [key, value] of dirtyFields) {
        latest = await correctVerificationField(
          document.id,
          key,
          value,
          latest.version,
          "Corrected in verification workspace"
        );
      }
      for (const entry of dirtyItems) {
        latest = await correctVerificationLineItem(
          document.id,
          entry.index,
          entry.updates,
          latest.version,
          "Line item corrected in verification workspace"
        );
      }
      resetFromSession(latest);
      toast({
        tone: "success",
        title: "Corrections saved",
        description: `${dirtyFields.length} field${dirtyFields.length === 1 ? "" : "s"} and ${dirtyItems.length} line item${dirtyItems.length === 1 ? "" : "s"} updated.`,
      });
      router.refresh();
    } catch (error) {
      toast({ tone: "error", title: "Corrections were not saved", description: describeError(error) });
    } finally {
      setBusy(null);
    }
  };

  const approve = async () => {
    if (!session) return;
    if (dirty) {
      toast({
        tone: "error",
        title: "Save corrections before approving",
        description: "The verification session still has unsaved edits.",
      });
      return;
    }
    setBusy("approve");
    try {
      let latest = session;
      if (latest.status === "PENDING_REVIEW") {
        latest = await claimVerification(document.id, latest.version);
      }
      const approved = await approveVerification(document.id, latest.version, notes || undefined);
      resetFromSession(approved);
      toast({
        tone: "success",
        title: "Document verified",
        description: "Verified fields are now authoritative for reconciliation.",
      });
      router.refresh();
    } catch (error) {
      toast({ tone: "error", title: "Approval failed", description: describeError(error) });
    } finally {
      setBusy(null);
    }
  };

  const reject = async () => {
    if (!session) return;
    if (!rejectReason.trim()) {
      toast({ tone: "error", title: "A rejection reason is required" });
      return;
    }
    setBusy("reject");
    try {
      let latest = session;
      if (latest.status === "PENDING_REVIEW") {
        latest = await claimVerification(document.id, latest.version);
      }
      const rejected = await rejectVerification(
        document.id,
        latest.version,
        rejectReason.trim(),
        notes || undefined
      );
      resetFromSession(rejected);
      setRejectOpen(false);
      setRejectReason("");
      toast({ tone: "success", title: "Document rejected", description: "The document is withheld from reconciliation." });
      router.refresh();
    } catch (error) {
      toast({ tone: "error", title: "Rejection failed", description: describeError(error) });
    } finally {
      setBusy(null);
    }
  };

  const release = async () => {
    if (!session) return;
    setBusy("release");
    try {
      const released = await releaseVerification(document.id, session.version);
      resetFromSession(released);
      toast({ tone: "info", title: "Review released", description: "The document is back in the shared queue." });
      router.refresh();
    } catch (error) {
      toast({ tone: "error", title: "Could not release review", description: describeError(error) });
    } finally {
      setBusy(null);
    }
  };

  const resubmit = async () => {
    if (!session) return;
    setBusy("resubmit");
    try {
      const next = await resubmitVerification(document.id, session.version, "Reopened for a second review");
      resetFromSession(next);
      toast({ tone: "success", title: "Resubmitted", description: "The document is back in the verification queue." });
      router.refresh();
    } catch (error) {
      toast({ tone: "error", title: "Resubmit failed", description: describeError(error) });
    } finally {
      setBusy(null);
    }
  };

  const process = async (kind: "ocr" | "extract") => {
    setBusy(kind);
    try {
      if (kind === "ocr") await triggerOcr(document.id);
      else await triggerExtraction(document.id);
      toast({
        tone: "success",
        title: kind === "ocr" ? "OCR run started" : "Extraction run started",
        description: "Reloading the document state.",
      });
      router.refresh();
    } catch (error) {
      toast({
        tone: "error",
        title: kind === "ocr" ? "OCR failed" : "Extraction failed",
        description: describeError(error),
      });
    } finally {
      setBusy(null);
    }
  };

  const verificationMeta = session ? verificationStatusMeta(session.status) : null;

  const discard = () => {
    setFields({ ...originalFields.current });
    setItems(copyItems(originalItems.current));
  };

  const typeMeta = documentTypeMeta(document.document_type);
  const title = document.document_number ?? `${typeMeta.short}-${shortId(document.id, 8)}`;
  const status = session?.status ?? null;
  const editCount = dirtyFields.length + dirtyItems.length;
  const flagged = Boolean(extraction && (extraction.needs_human_review || (extraction.validation_warnings?.length ?? 0) > 0));

  const steps: { label: string; detail: string; state: StepState }[] = [
    {
      label: "Start review",
      detail: "Claim the document",
      state: !status || status === "PENDING_REVIEW" ? "current" : "done",
    },
    {
      label: "Check the values",
      detail: "Compare and correct",
      state: status === "IN_REVIEW" ? "current" : status === "APPROVED" || status === "REJECTED" ? "done" : "todo",
    },
    {
      label: status === "REJECTED" ? "Rejected" : "Approve",
      detail: status === "REJECTED" ? "Withheld from matching" : "Make the values official",
      state: status === "APPROVED" ? "done" : status === "REJECTED" ? "bad" : "todo",
    },
  ];

  type Next = { tone: "accent" | "ok" | "warn" | "danger" | "neutral"; icon: LucideIcon; title: string; body: string; primary?: React.ReactNode };
  let next: Next;
  if (!session) {
    next = {
      tone: "warn", icon: Clock, title: "Preparing the review",
      body: "A verification session is created automatically from the latest extraction. Refresh if it has not appeared yet.",
      primary: (<button type="button" onClick={() => router.refresh()} className="btn btn-secondary"><RefreshCw className="h-4 w-4" /> Refresh</button>),
    };
  } else if (!extraction) {
    next = {
      tone: "warn", icon: ScanLine, title: "Waiting for extraction",
      body: showOcr ? "Run OCR, then extract the fields before a person can verify them." : "This document has not finished processing. Extracted data will appear here once it is ready.",
    };
  } else if (status === "PENDING_REVIEW") {
    next = canManage
      ? {
          tone: "accent", icon: Lock, title: "Start the review",
          body: "Claim this document so only you can edit it. You can release it again at any time.",
          primary: (
            <button type="button" onClick={claim} disabled={busy !== null} className="btn btn-primary">
              {busy === "claim" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />} Start review
            </button>
          ),
        }
      : { tone: "neutral", icon: Lock, title: "Read-only for your role", body: `Your role (${roleLabel(user?.role)}) cannot manage ${typeMeta.label.toLowerCase()} documents.` };
  } else if (status === "IN_REVIEW") {
    next = canEdit
      ? {
          tone: "accent", icon: FileSearch, title: "Check the values against the original",
          body: dirty ? `${editCount} unsaved edit${editCount === 1 ? "" : "s"}. Use the bar at the bottom to save them, then approve.` : "Compare each value with the document, fix anything wrong, then approve at the bottom.",
          primary: (
            <a href="#decision" className="btn btn-primary">Go to decision <ArrowRight className="h-4 w-4" /></a>
          ),
        }
      : { tone: "neutral", icon: Lock, title: "Another reviewer has this document", body: "They hold the claim. You can read everything here but not edit it." };
  } else if (status === "APPROVED") {
    next = { tone: "ok", icon: ShieldCheck, title: "Approved", body: `Approved by ${session.reviewed_by ?? "a reviewer"} on ${formatDateTime(session.reviewed_at)}. These values are now the official numbers for matching.` };
  } else if (status === "REJECTED") {
    next = {
      tone: "danger", icon: X, title: "Rejected",
      body: session.rejection_reason ?? "This document is withheld from reconciliation.",
      primary: canManage ? (
        <button type="button" onClick={resubmit} disabled={busy !== null} className="btn btn-secondary">
          {busy === "resubmit" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Resubmit for review
        </button>
      ) : undefined,
    };
  } else {
    next = { tone: "neutral", icon: Clock, title: verificationMeta?.label ?? "In progress", body: "" };
  }
  const toneIcon: Record<Next["tone"], string> = {
    accent: "bg-accent-soft text-accent-ink",
    ok: "bg-ok-soft text-ok-ink",
    warn: "bg-warn-soft text-warn-ink",
    danger: "bg-danger-soft text-danger-ink",
    neutral: "bg-panel-3 text-muted",
  };
  const NextIcon = next.icon;

  const th = "px-2 py-2.5 text-left text-xs font-medium text-muted";

  return (
    <div className="mx-auto max-w-[1320px] space-y-6">
      <header>
        <Link href="/documents" className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted transition-colors hover:text-ink">
          <ArrowLeft className="h-4 w-4" /> Documents
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="mb-2.5 flex flex-wrap items-center gap-2">
              <DocumentTypeChip type={document.document_type} />
              <DocumentStatusBadge status={document.status} />
            </div>
            <h1 className="mono m-0 truncate text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] sm:text-[2rem]">{title}</h1>
            <p className="m-0 mt-2 text-sm text-muted">
              {supplierName ?? "Supplier not linked"}
              {document.po_reference ? ` · ${document.po_reference}` : ""}
              {document.file_name ? ` · ${document.file_name}` : " · no source file"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {session ? <VerificationStatusBadge status={session.status} /> : <Badge tone="warn">No session</Badge>}
            {dirty ? <Badge tone="warn" dot>Unsaved edits</Badge> : null}
          </div>
        </div>
      </header>

      <section aria-label="Review status" className="rounded-2xl border border-line bg-panel p-5 xl:grid xl:grid-cols-[25rem_minmax(0,1fr)] xl:items-center xl:gap-8">
        <Stepper steps={steps} />
        <div className="mt-5 flex flex-col gap-4 border-t border-line pt-5 sm:flex-row sm:items-center sm:justify-between sm:gap-6 xl:mt-0 xl:border-l xl:border-t-0 xl:pb-0 xl:pl-8 xl:pt-0">
          <div className="flex min-w-0 flex-1 items-start gap-4">
            <span className={cn("grid h-10 w-10 shrink-0 place-items-center rounded-full", toneIcon[next.tone])}>
              <NextIcon className="h-[18px] w-[18px]" />
            </span>
            <div className="min-w-0">
              <p className="m-0 text-base font-medium">{next.title}</p>
              <p className="m-0 mt-0.5 max-w-[60ch] text-sm leading-relaxed text-muted">{next.body}</p>
            </div>
          </div>
          {next.primary ? <div className="flex flex-wrap items-center gap-2 pl-14 sm:pl-0">{next.primary}</div> : null}
        </div>
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] xl:items-start">
      <section className="flex flex-col overflow-hidden rounded-xl border border-line bg-panel xl:sticky xl:top-[4.5rem] xl:h-[calc(100vh-6rem)]">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 className="m-0 text-base font-medium">Original document</h2>
          <div className="flex items-center gap-2">
            <div className="flex gap-1 rounded-lg bg-panel-3 p-1" role="group" aria-label="Document view">
              {[
                ["source", "Source"],
                ["data", "Data sheet"],
                ...(showOcr && ocrText ? ([["ocr", "OCR text"]] as const) : []),
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={view === value}
                  onClick={() => setView(value as typeof view)}
                  className={cn("rounded-md px-3 py-1.5 text-sm font-medium transition-colors", view === value ? "bg-panel text-ink shadow-card" : "text-muted hover:text-ink")}
                >
                  {label}
                </button>
              ))}
            </div>
            {hasSource ? (
              <a href={documentFileUrl(document.id)} className="btn btn-secondary" aria-label="Download source file">
                <Download className="h-4 w-4" /> <span className="hidden sm:inline">Download</span>
              </a>
            ) : null}
          </div>
        </div>

        {view === "source" ? (
          hasSource && !sourceFailed ? (
            <div className="bg-bg-deep xl:min-h-0 xl:flex-1 xl:overflow-hidden">
              {isImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={documentFileUrl(document.id, true)}
                  alt={`Source document ${document.document_number ?? ""}`}
                  className="mx-auto max-h-[720px] w-full object-contain xl:h-full xl:max-h-full"
                  onError={() => setSourceFailed(true)}
                />
              ) : isPdf ? (
                <iframe
                  src={documentFileUrl(document.id, true)}
                  title={`Source document ${document.document_number ?? ""}`}
                  className="h-[70vh] min-h-[460px] w-full bg-white xl:h-full xl:min-h-0"
                  onError={() => setSourceFailed(true)}
                />
              ) : (
                <div className="flex h-[280px] flex-col items-center justify-center gap-3 p-6 text-center">
                  <FileText className="h-7 w-7 text-faint" />
                  <p className="m-0 text-sm text-muted">Preview unavailable for this file type.</p>
                  <a href={documentFileUrl(document.id)} className="btn btn-secondary"><Download className="h-4 w-4" /> Download</a>
                </div>
              )}
            </div>
          ) : (
            <div className="p-5 xl:min-h-0 xl:flex-1 xl:overflow-auto">
              <div className="flex items-start gap-3 rounded-xl border border-dashed border-line-strong bg-panel-2 p-4">
                <FileSearch className="mt-0.5 h-5 w-5 shrink-0 text-warn" />
                <div>
                  <p className="m-0 text-sm font-medium">{sourceFailed ? "The source file failed to render" : "No original file is stored"}</p>
                  <p className="m-0 mt-1 text-sm leading-relaxed text-muted">
                    This record has structured data but no original file in storage, so the reconstructed data sheet is shown instead.
                  </p>
                </div>
              </div>
              <DataSheet fields={fields} items={items} />
            </div>
          )
        ) : null}

        {view === "data" ? (
          <div className="p-5 xl:min-h-0 xl:flex-1 xl:overflow-auto">
            <DataSheet fields={fields} items={items} />
          </div>
        ) : null}

        {view === "ocr" && showOcr ? (
          <div className="p-5 xl:min-h-0 xl:flex-1 xl:overflow-auto">
            {ocrText ? (
              <pre className="m-0 max-h-[560px] overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-panel-2 p-4 font-mono text-[13px] leading-6 text-muted">{ocrText}</pre>
            ) : (
              <p className="py-10 text-center text-sm text-muted">No OCR text is available for this document.</p>
            )}
          </div>
        ) : null}

        <div className="flex shrink-0 items-center justify-between border-t border-line px-5 py-2.5 text-[13px] text-faint">
          <span>{document.mime_type ?? "application/octet-stream"}</span>
          <span>{formatFileSize(document.file_size)}</span>
        </div>
      </section>
        <div className="space-y-6">
          {extraction && flagged ? (
            <div className="flex items-start gap-3 rounded-xl border border-warn/30 bg-warn-soft px-5 py-4">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warn-ink" />
              <div>
                <p className="m-0 text-sm font-medium text-warn-ink">Extraction flagged for a person to check</p>
                <p className="m-0 mt-0.5 text-sm leading-relaxed text-warn-ink/85">
                  {extraction.validation_warnings?.length
                    ? `${extraction.validation_warnings.length} validation warning${extraction.validation_warnings.length === 1 ? "" : "s"} found. Check totals, references and quantities before approving.`
                    : "The extractor marked this document as needing human review."}
                </p>
              </div>
            </div>
          
      ) : null}
          {!extraction ? (
        <section className="rounded-xl border border-line bg-panel px-6 py-10">
          <div className="mx-auto flex max-w-md flex-col items-center text-center">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-warn-soft text-warn-ink"><ScanLine className="h-5 w-5" /></span>
            <h2 className="m-0 mt-4 font-display text-xl font-semibold tracking-[-0.02em]">No structured extraction yet</h2>
            <p className="m-0 mt-2 text-sm leading-relaxed text-muted">
              {showOcr
                ? "This document has not been processed by the extraction pipeline. Run OCR first, then extract the fields before a person can verify them."
                : "This document has not finished processing. Extracted data will appear here once it is available."}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {showOcr ? (
                <button
                  type="button"
                  onClick={() => process("ocr")}
                  disabled={!hasSource || busy !== null || !canManage}
                  className="btn btn-secondary"
                  title={!hasSource ? "No source file is stored for this document" : !canManage ? "Your role cannot process this document type" : undefined}
                >
                  {busy === "ocr" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} Run OCR
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => process("extract")}
                disabled={busy !== null || !canManage}
                className="btn btn-primary"
                title={!canManage ? "Your role cannot process this document type" : undefined}
              >
                {busy === "extract" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Extract fields
              </button>
              <button type="button" onClick={() => router.refresh()} className="btn btn-ghost"><RefreshCw className="h-4 w-4" /> Refresh</button>
            </div>
            {showOcr && !hasSource ? <p className="m-0 mt-4 text-[13px] text-faint">OCR needs a stored source file. This record only has a data sheet.</p> : null}
          </div>
        </section>
          ) : (
          <section className="rounded-xl border border-line bg-panel">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
              <div>
                <h2 className="m-0 text-base font-medium">Extracted fields</h2>
                <p className="m-0 mt-0.5 text-[13px] text-muted">
                  {verification?.verified_fields ? "Human-verified values" : "Latest AI extraction"} · run {extraction.run_number}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {canManage ? (
                  <button type="button" onClick={() => process("extract")} disabled={busy !== null} className="btn btn-ghost" title="Run the extraction pipeline again on the latest OCR text">
                    {busy === "extract" ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Re-run extraction
                  </button>
                ) : null}
                <Badge tone={canEdit ? "accent" : "neutral"}>{canEdit ? "Editable" : "Read only"}</Badge>
              </div>
            </div>
            <div className="space-y-3 p-5">
              {fieldKeys.map((key) => {
                const changed = fields[key] !== (originalFields.current[key] ?? "");
                return (
                  <label key={key} className="block sm:grid sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:items-center sm:gap-3">
                    <span className="mb-1.5 flex items-center justify-between gap-2 text-[13px] text-muted sm:mb-0">
                      <span>{humanizeKey(key)}</span>
                      {changed ? <span className="font-medium text-accent">edited</span> : null}
                    </span>
                    <input
                      value={fields[key]}
                      onChange={(event) => setFields((current) => ({ ...current, [key]: event.target.value }))}
                      readOnly={!canEdit}
                      className={cn("input h-10 font-mono text-sm", changed && "border-accent/60 bg-accent-soft/40", !canEdit && "bg-panel-2")}
                    />
                  </label>
                );
              })}
            </div>
          </section>

          )}
        </div>
      </div>

      {!showOcr ? <DocumentDataTable documents={[dataRecord]} compact /> : null}
      {extraction ? (
          <section className="overflow-hidden rounded-xl border border-line bg-panel">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
              <div>
                <h2 className="m-0 text-base font-medium">Line items</h2>
                <p className="m-0 mt-0.5 text-[13px] text-muted">
                  {items.length} line item{items.length === 1 ? "" : "s"} · quantities and prices feed the matching checks
                </p>
              </div>
              {dirtyItems.length > 0 ? <Badge tone="warn">{dirtyItems.length} edited</Badge> : null}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-panel-2">
                    <th className={cn(th, "w-10 pl-5 text-center")}>#</th>
                    {columns.map((column) => (
                      <th key={column} className={th}>{humanizeKey(column)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, index) => {
                    const rowChanged = dirtyItems.some((entry) => entry.index === index);
                    return (
                      <tr key={index} className={cn("border-b border-line last:border-0", rowChanged && "bg-accent-soft/30")}>
                        <td className="py-2 pl-5 pr-2 text-center text-[13px] text-faint">{index + 1}</td>
                        {columns.map((column) => {
                          const value = inputValue(item[column]);
                          const changed = value !== inputValue(originalItems.current[index]?.[column]);
                          return (
                            <td key={column} className="px-1.5 py-1.5">
                              <input
                                value={value}
                                onChange={(event) =>
                                  setItems((current) =>
                                    current.map((existing, itemIndex) =>
                                      itemIndex === index ? { ...existing, [column]: event.target.value } : existing
                                    )
                                  )
                                }
                                readOnly={!canEdit}
                                aria-label={`Line ${index + 1} ${humanizeKey(column)}`}
                                className={cn("input h-9 px-2 text-[13px]", column === "item_code" && "font-mono", changed && "border-accent/60 bg-accent-soft/40", !canEdit && "bg-panel-2")}
                              />
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={columns.length + 1} className="px-4 py-10 text-center text-sm text-muted">The extraction returned no line items.</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
      ) : null}

      {canEdit || status === "APPROVED" || status === "REJECTED" ? (
        <section id="decision" className="scroll-mt-24 rounded-xl border border-line bg-panel p-6">
          {canEdit ? (
            <>
              <h2 className="m-0 font-display text-xl font-semibold tracking-[-0.02em]">Your decision</h2>
              <p className="m-0 mt-1 text-sm leading-relaxed text-muted">
                Approving makes these values the official numbers every check is run against.
              </p>
              <label className="mb-1.5 mt-5 block text-[13px] text-muted" htmlFor="review-notes">Reviewer notes (optional)</label>
              <textarea
                id="review-notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                rows={3}
                placeholder="Add context for the approval or rejection"
                className="input text-sm"
              />
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button type="button" onClick={approve} disabled={busy !== null || dirty} className="btn btn-primary" title={dirty ? "Save corrections first" : undefined}>
                  {busy === "approve" ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Approve document
                </button>
                <button type="button" onClick={() => setRejectOpen(true)} disabled={busy !== null} className="btn btn-outline-danger">
                  <X className="h-4 w-4" /> Reject document
                </button>
                <button type="button" onClick={release} disabled={busy !== null} className="btn btn-ghost sm:ml-auto">
                  {busy === "release" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Release claim
                </button>
              </div>
              {dirty ? <p className="m-0 mt-3 text-sm text-warn-ink">Save your corrections before approving.</p> : null}
            </>
          ) : null}

          {status === "APPROVED" ? (
            <>
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-ok-soft text-ok-ink"><ShieldCheck className="h-[18px] w-[18px]" /></span>
                <div>
                  <h2 className="m-0 font-display text-xl font-semibold tracking-[-0.02em]">Verified source of truth</h2>
                  <p className="m-0 mt-1 max-w-[62ch] text-sm leading-relaxed text-muted">
                    Approved by {session?.reviewed_by ?? "a reviewer"} on {formatDateTime(session?.reviewed_at)}.
                    {session?.notes ? ` ${session.notes}` : ""} Matching ran automatically, so this document is now linked to its transaction chain.
                  </p>
                </div>
              </div>
              <NextStepsPanel documentType={document.document_type} documentNumber={document.document_number} />
            </>
          ) : null}

          {status === "REJECTED" ? (
            <div className="flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-danger-soft text-danger-ink"><X className="h-[18px] w-[18px]" /></span>
              <div>
                <h2 className="m-0 font-display text-xl font-semibold tracking-[-0.02em]">Rejected</h2>
                <p className="m-0 mt-1 max-w-[62ch] text-sm leading-relaxed text-muted">{session?.rejection_reason}</p>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {corrections.length > 0 ? (
        <section className="rounded-xl border border-line bg-panel p-6">
          <div className="flex items-center justify-between">
            <h2 className="m-0 text-base font-medium">Correction trail</h2>
            <Badge tone="neutral">{corrections.length}</Badge>
          </div>
          <ul className="m-0 mt-4 list-none divide-y divide-line p-0">
            {corrections.slice(0, 6).map((correction) => (
              <li key={correction.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="m-0 text-sm font-medium">
                    {correction.correction_type === "LINE_ITEM_UPDATE"
                      ? `Line ${correction.line_item_index !== null ? correction.line_item_index + 1 : ""} updated`
                      : humanizeKey(correction.field_name ?? correction.correction_type)}
                  </p>
                  <p className="mono m-0 mt-0.5 truncate text-[13px] text-muted">
                    {safeJson(correction.original_value)} to {safeJson(correction.corrected_value)}
                  </p>
                </div>
                <span className="shrink-0 text-[13px] text-faint">{formatDateTime(correction.created_at)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="rounded-xl border border-line bg-panel p-6">
        <h2 className="m-0 text-base font-medium">Document details</h2>
        <dl className="m-0 mt-4 grid gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
          {(
            [
              ["Type", typeMeta.label, false],
              ["Supplier", supplierName ?? "Not linked", false],
              ["PO reference", document.po_reference ?? "-", true],
              ["Document status", documentStatusMeta(document.status).label, false],
              ["Uploaded", formatDateTime(document.created_at), false],
              ["SHA-256", shortId(document.sha256, 12), true],
              ["Extraction run", extraction ? `#${extraction.run_number}` : "-", true],
              ["Version", String(session?.version ?? "-"), true],
            ] as [string, string, boolean][]
          ).map(([k, v, mono]) => (
            <div key={k} className="min-w-0">
              <dt className="text-xs text-faint">{k}</dt>
              <dd className={cn("m-0 mt-1 truncate text-sm text-ink", mono && "mono")}>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="m-0 mt-6 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line pt-4 text-[13px] text-muted">
          <MessageSquareText className="h-4 w-4 text-faint" />
          Every edit is written to a permanent correction trail before approval.
          <Link href="/exceptions" className="inline-flex items-center gap-0.5 font-medium text-accent hover:underline">
            Open exceptions <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        </p>
      </section>

      {canEdit && dirty ? (
        <div className="sticky bottom-4 z-30">
          <div className="mx-auto flex max-w-[620px] items-center justify-between gap-4 rounded-2xl border border-line bg-panel px-5 py-3 shadow-pop">
            <span className="flex items-center gap-2 text-sm font-medium">
              <span className="h-2 w-2 rounded-full bg-warn" aria-hidden="true" />
              {editCount} unsaved edit{editCount === 1 ? "" : "s"}
            </span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={discard} disabled={busy !== null} className="btn btn-ghost">Discard</button>
              <button type="button" onClick={save} disabled={busy !== null} className="btn btn-primary">
                {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save corrections
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <Modal
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        title="Reject this document?"
        description="The document will be withheld from reconciliation. A reason is mandatory and is kept in the audit trail."
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setRejectOpen(false)} className="btn btn-secondary">
              Cancel
            </button>
            <button
              type="button"
              onClick={reject}
              disabled={busy !== null || !rejectReason.trim()}
              className="btn btn-danger"
            >
              {busy === "reject" ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
              Reject document
            </button>
          </>
        }
      >
        <label className="mb-1.5 block text-[13px] text-muted" htmlFor="reject-reason">
          Rejection reason
        </label>
        <textarea
          id="reject-reason"
          value={rejectReason}
          onChange={(event) => setRejectReason(event.target.value)}
          rows={4}
          placeholder="What makes this document unusable for reconciliation?"
          className="input text-sm"
        />
        <p className="mt-2 text-sm leading-relaxed text-muted">
          This is a human decision. The AI extraction remains on record but cannot feed matching.
        </p>
      </Modal>
    </div>
  );
}

function DataSheet({ fields, items }: { fields: FieldMap; items: Record<string, unknown>[] }) {
  const keys = orderFields(fields);
  return (
    <div className="mt-4">
      <h3 className="m-0 text-sm font-medium">Reconstructed data sheet</h3>
      <dl className="m-0 mt-2 divide-y divide-line">
        {keys.map((key) => (
          <div key={key} className="flex items-start justify-between gap-4 py-2.5">
            <dt className="text-sm text-muted">{humanizeKey(key)}</dt>
            <dd className="mono m-0 max-w-[60%] break-words text-right text-sm text-ink">{fields[key] || "-"}</dd>
          </div>
        ))}
      </dl>
      {items.length > 0 ? (
        <div className="mt-6">
          <h3 className="m-0 text-sm font-medium">Line items</h3>
          <ul className="m-0 mt-3 list-none space-y-2 p-0">
            {items.map((item, index) => (
              <li key={index} className="rounded-lg border border-line bg-panel-2 p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium text-ink">{String(item.item_description ?? item.description ?? `Line ${index + 1}`)}</span>
                  <span className="mono text-[13px] text-faint">{String(item.item_code ?? "")}</span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
                  {Object.entries(item)
                    .filter(([key]) => !["item_description", "description", "item_code"].includes(key))
                    .slice(0, 6)
                    .map(([key, value]) => (
                      <span key={key}>
                        {humanizeKey(key)}: <span className="mono text-ink">{inputValue(value)}</span>
                      </span>
                    ))}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function NextStepsPanel({ documentType, documentNumber }: { documentType: string; documentNumber: string | null }) {
  const type = documentType.toUpperCase();
  const poNumber = documentNumber ?? "";
  const chainLinks =
    type === "PURCHASE_ORDER"
      ? [
          { href: `/upload?type=DELIVERY_CHALLAN&po=${encodeURIComponent(poNumber)}`, label: "Upload delivery challan" },
          { href: `/upload?type=GOODS_RECEIPT_NOTE&po=${encodeURIComponent(poNumber)}`, label: "Upload goods receipt" },
          { href: `/upload?type=SUPPLIER_INVOICE&po=${encodeURIComponent(poNumber)}`, label: "Upload invoice" },
        ]
      : null;

  return (
    <div className="mt-6 rounded-xl border border-line bg-panel-2 p-5">
      <h3 className="m-0 text-base font-medium">What happens next</h3>
      {type === "PURCHASE_ORDER" ? (
        <>
          <p className="m-0 mt-1 text-sm leading-relaxed text-muted">
            This PO starts a transaction chain. To check delivery and billing, upload the documents that belong to it. The PO number is filled in for you.
          </p>
          <div className="mt-4 grid gap-2 sm:grid-cols-3">
            {chainLinks?.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="flex items-center justify-between rounded-lg border border-line bg-panel px-4 py-3 text-sm font-medium text-ink transition-colors hover:border-accent/60"
              >
                {link.label}
                <ArrowRight className="h-4 w-4 text-faint" />
              </Link>
            ))}
          </div>
        </>
      ) : type === "SUPPLIER_INVOICE" ? (
        <p className="m-0 mt-1 text-sm leading-relaxed text-muted">
          Matching already ran. If the PO referenced on this invoice is approved, the invoice joined its chain. Otherwise a &quot;missing PO&quot; case was raised in the exception inbox.
        </p>
      ) : (
        <p className="m-0 mt-1 text-sm leading-relaxed text-muted">
          Matching already ran. This document is now part of its transaction chain and will be checked when the chain is reconciled.
        </p>
      )}
      <Link href="/app" className="btn btn-primary mt-5">
        Done, back to dashboard <ArrowRight className="h-4 w-4" />
      </Link>
    </div>
  );
}
