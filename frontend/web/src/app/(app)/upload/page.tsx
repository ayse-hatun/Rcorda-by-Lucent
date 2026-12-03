"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Info,
  Loader2,
  Upload,
  X,
} from "lucide-react";

import { ApiError, uploadDocument } from "@/lib/api";
import { canManageDocument, documentTypesForRole } from "@/lib/auth";
import { cn } from "@/lib/cn";
import { formatFileSize } from "@/lib/format";
import { useUser } from "@/components/user-context";
import type { UploadedDocumentRecord } from "@/lib/types";

const DOC_TYPES = [
  { value: "PURCHASE_ORDER",     label: "Purchase Order" },
  { value: "DELIVERY_CHALLAN",   label: "Delivery Challan" },
  { value: "GOODS_RECEIPT_NOTE", label: "Goods Receipt Note" },
  { value: "SUPPLIER_INVOICE",   label: "Supplier Invoice" },
] as const;

type DocType = (typeof DOC_TYPES)[number]["value"];

const FRIENDLY: Record<string, string> = {
  PURCHASE_ORDER: "Purchase Order",
  DELIVERY_CHALLAN: "Delivery Challan",
  GOODS_RECEIPT_NOTE: "Goods Receipt Note",
  SUPPLIER_INVOICE: "Supplier Invoice",
  UNKNOWN: "procurement document",
};

function friendlyType(t?: string | null) {
  return t ? (FRIENDLY[t] ?? t) : "procurement document";
}

interface FileEntry {
  id: string;
  file: File;
  docType: DocType;
  poReference: string;
  documentNumber: string;
  caseId: string;
  status: "idle" | "uploading" | "done" | "error" | "rejected";
  errorMsg?: string;
  uploadedId?: string;
  typeWarning?: string;
}

function mkId() { return Math.random().toString(36).slice(2); }

function plainError(err: unknown): string {
  if (err instanceof ApiError) {
    const raw = err.detail ?? err.message;
    try {
      const p = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (Array.isArray(p?.errors) && p.errors.length) return p.errors[0] as string;
    } catch { /* fall through */ }
    return typeof raw === "string" ? raw : "Upload failed.";
  }
  if (err instanceof Error) return err.message;
  return "Upload failed.";
}

export default function UploadPage() {
  return (
    <Suspense fallback={null}>
      <UploadFlow />
    </Suspense>
  );
}

function UploadFlow() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const user = useUser();
  const allowedTypes = documentTypesForRole(user?.role ?? null) as DocType[];
  const presetType = (DOC_TYPES.find(
    (t) => t.value === (searchParams.get("type") ?? "").toUpperCase() && allowedTypes.includes(t.value)
  )?.value ?? null) as DocType | null;
  const presetPo = (searchParams.get("po") ?? "").trim();
  const presetCase = (searchParams.get("case") ?? "").trim();

  const inputRef = useRef<HTMLInputElement>(null);
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [guided, setGuided] = useState<{ type: DocType; po: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);

  const defaultType = (allowedTypes[0] ?? "PURCHASE_ORDER") as DocType;

  // A guided upload (from the dashboard "upload next" buttons) pre-selects the
  // document type and the PO it belongs to.
  useEffect(() => {
    if (!presetType) return;
    setGuided(presetPo ? { type: presetType, po: presetPo } : { type: presetType, po: "" });
  }, [presetType, presetPo]);

  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const ok = Array.from(files).filter((f) =>
        [".pdf", ".png", ".jpg", ".jpeg"].some((ext) =>
          f.name.toLowerCase().endsWith(ext)
        )
      );
      setEntries((prev) => [
        ...prev,
        ...ok.map((file) => ({
          id: mkId(), file,
          docType: (guided?.type ?? defaultType) as DocType,
          poReference: guided?.po ?? "",
          documentNumber: "",
          caseId: presetCase,
          status: "idle" as const,
        })),
      ]);
    },
    [guided, defaultType]
  );

  const remove = (id: string) => setEntries((p) => p.filter((e) => e.id !== id));
  const patch  = (id: string, diff: Partial<FileEntry>) =>
    setEntries((p) => p.map((e) => (e.id === id ? { ...e, ...diff } : e)));

  const uploadAll = async () => {
    const pending = entries.filter(
      (e) => e.status === "idle" || e.status === "error" || e.status === "rejected"
    );
    if (!pending.length) return;
    setBusy(true);
    for (const entry of pending) {
      patch(entry.id, { status: "uploading", errorMsg: undefined, typeWarning: undefined });
      try {
        const form = new FormData();
        form.append("file", entry.file);
        form.append("document_type", entry.docType);
        if (entry.caseId) form.append("case_id", entry.caseId);
        if (entry.documentNumber.trim()) form.append("document_number", entry.documentNumber.trim());
        if (entry.poReference.trim())    form.append("po_reference",    entry.poReference.trim());
        const result: UploadedDocumentRecord = await uploadDocument(form);
        const typeWarning =
          result.type_match === false
            ? `Heads up: you selected ${FRIENDLY[entry.docType]}, but the document reads like a ${friendlyType(result.classifier_predicted_type)}. If that's wrong, remove this file, pick ${friendlyType(result.classifier_predicted_type)} and upload again - the type decides which fields get extracted.`
            : undefined;
        patch(entry.id, { status: "done", uploadedId: result.id, typeWarning });
      } catch (err) {
        const msg = plainError(err);
        const isBlock = err instanceof ApiError && err.status === 422;
        patch(entry.id, { status: isBlock ? "rejected" : "error", errorMsg: msg });
      }
    }
    setBusy(false);
  };

  const doneIds = entries.filter((e) => e.status === "done").map((e) => e.uploadedId!);
  const allDone = entries.length > 0 && entries.every((e) => e.status === "done");
  const pendingCount = entries.filter(
    (e) => e.status === "idle" || e.status === "error" || e.status === "rejected"
  ).length;

  return (
    <div className="mx-auto max-w-2xl space-y-5">

      {/* Header */}
      <div>
        <h1 className="text-[22px] font-semibold text-ink">Upload a document</h1>
        <p className="mt-1 text-[13px] text-muted">
          {presetCase
            ? "This document will be attached to the case you opened."
            : user?.role === "ADMIN"
              ? "Add a purchase order, delivery challan, goods receipt or invoice."
              : `Your role (${user?.role ?? ""}) handles ${
                  allowedTypes
                    .map((t) => FRIENDLY[t]?.toLowerCase())
                    .filter(Boolean)
                    .join(", ") || "no document types"
                }.`}
        </p>
      </div>

      {/* Guided context banner */}
      {guided || presetCase ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-accent/30 bg-accent-soft/50 px-4 py-3">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          <div className="flex-1 text-[12.5px]">
            <p className="font-semibold text-accent-ink">
              {presetCase
                ? `Adding evidence to case ${presetCase.slice(0, 8).toUpperCase()}`
                : `Adding evidence for PO ${guided?.po || "-"}`}
            </p>
            <p className="mt-0.5 text-muted">
              {guided ? `${FRIENDLY[guided.type]} selected` : "Document upload"}
              {guided?.po
                ? " - the PO number is prefilled so the document gets linked to the right order automatically."
                : "."}
              {presetCase
                ? " It will be attached to this case and replace the Open status when saved."
                : ""}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              {presetCase ? (
                <Link
                  href={`/cases/${presetCase}`}
                  className="text-[11px] font-medium text-accent underline-offset-2 hover:underline"
                >
                  Back to case
                </Link>
              ) : null}
              {guided ? (
                <button
                  type="button"
                  onClick={() => setGuided(null)}
                  className="text-[11px] font-medium text-accent underline-offset-2 hover:underline"
                >
                  Not this? Clear the preselection
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* Drop zone (empty state) / File list (files staged) */}
      {entries.length === 0 ? (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault(); setDragging(false);
            if (e.dataTransfer.files) addFiles(e.dataTransfer.files);
          }}
          onClick={() => inputRef.current?.click()}
          className={cn(
            "flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed py-14 text-center transition-colors",
            dragging
              ? "border-accent bg-accent-soft/30"
              : "border-line bg-panel hover:border-accent/60 hover:bg-panel-2/80"
          )}
        >
          <div className={cn(
            "mb-4 flex h-14 w-14 items-center justify-center rounded-2xl",
            dragging ? "bg-accent-soft" : "bg-panel-3"
          )}>
            <Upload className={cn("h-6 w-6", dragging ? "text-accent" : "text-muted")} />
          </div>
          <p className="text-[15px] font-semibold text-ink">
            {dragging ? "Drop to add" : "Drop files here, or click to browse"}
          </p>
          <p className="mt-1.5 text-sm text-muted">PDF, PNG or JPEG  |  max 10 MB</p>
        </div>
      ) : (
        <div className="card overflow-hidden">
          {/* Corner action bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-panel-2/40 px-4 py-3">
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-ink">
                {entries.length === 1
                  ? "1 file ready"
                  : `${entries.length} files ready`}
              </p>
              <p className="text-[11px] text-muted">
                {pendingCount > 0
                  ? `${pendingCount} waiting to be uploaded  |  PDF, PNG or JPEG  |  max 10 MB`
                  : "All files uploaded and being read"}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {allDone && presetCase ? (
                <Link href={`/cases/${presetCase}`} className="btn btn-secondary">
                  Back to case
                  <ArrowRight className="h-4 w-4" />
                </Link>
              ) : null}
              {allDone && doneIds.length > 1 && (
                <button
                  type="button"
                  onClick={() => router.push("/documents?status=INGESTED")}
                  className="btn btn-secondary"
                >
                  See review queue
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}
              {pendingCount > 0 && (
                <button
                  type="button" onClick={uploadAll} disabled={busy}
                  className="btn btn-primary btn-lg"
                >
                  {busy
                    ? <Loader2 className="h-5 w-5 animate-spin" />
                    : <Upload className="h-5 w-5" />}
                  {busy ? "Uploading..." : `Upload ${pendingCount === 1 ? "file" : `${pendingCount} files`}`}
                </button>
              )}
            </div>
          </div>

          {/* The staged files take the dropzone's place */}
          <div className="divide-y divide-line">
            {entries.map((entry) => (
              <FileRow
                key={entry.id} entry={entry}
                allowedTypes={allowedTypes}
                onRemove={() => remove(entry.id)}
                onChange={(diff) => patch(entry.id, diff)}
                onReview={() => router.push(`/documents/${entry.uploadedId}/review`)}
              />
            ))}
          </div>

          {/* Compact add-more strip */}
          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault(); setDragging(false);
              if (e.dataTransfer.files) addFiles(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            className={cn(
              "flex cursor-pointer items-center justify-center gap-2 border-t border-dashed py-3.5 text-center text-[12.5px] transition-colors",
              dragging
                ? "border-accent bg-accent-soft/30 text-accent-ink"
                : "border-line text-muted hover:bg-panel-2/60 hover:text-ink"
            )}
          >
            <Upload className="h-3.5 w-3.5" />
            {dragging ? "Drop to add" : "Add more files - drop here or click to browse"}
          </div>
        </div>
      )}

      {/* Hidden file input (shared by both pickers) */}
      <input
        ref={inputRef} type="file" multiple
        accept=".pdf,.png,.jpg,.jpeg"
        className="hidden"
        onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }}
      />

      {/* What you can upload - shown only when empty */}
      {entries.length === 0 && (
        <div className="rounded-xl border border-line bg-panel p-5">
          <p className="text-[13px] font-semibold text-ink mb-3">What can I upload?</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {[
              ["Purchase Order", "The order you raised with the supplier"],
              ["Delivery Challan", "The supplier's dispatch slip"],
              ["Goods Receipt Note", "What your stores team signed when goods arrived"],
              ["Supplier Invoice", "The bill you received from the supplier"],
            ]
              .filter(([name]) =>
                DOC_TYPES.some(
                  (dt) => dt.label === name && allowedTypes.includes(dt.value)
                )
              )
              .map(([name, desc]) => (
              <div key={name} className="flex gap-2.5 rounded-xl border border-line bg-panel-2/60 p-3">
                <span className="mt-0.5 h-2 w-2 shrink-0 rounded-full bg-accent" />
                <div>
                  <p className="text-[12px] font-semibold text-ink">{name}</p>
                  <p className="text-[11px] text-muted">{desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* Single file row */
function FileRow({
  entry, allowedTypes, onRemove, onChange, onReview,
}: {
  entry: FileEntry;
  allowedTypes: DocType[];
  onRemove: () => void;
  onChange: (diff: Partial<FileEntry>) => void;
  onReview: () => void;
}) {
  const editable = entry.status === "idle" || entry.status === "error" || entry.status === "rejected";

  return (
    <div className="p-4 space-y-3">

      {/* Name row */}
      <div className="flex items-center gap-3">
        <span className={cn(
          "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border",
          entry.status === "done"      ? "border-ok/30 bg-ok-soft text-ok"
          : entry.status === "uploading" ? "border-accent/30 bg-accent-soft text-accent"
          : (entry.status === "rejected" || entry.status === "error")
              ? "border-danger/30 bg-danger-soft text-danger"
          : "border-line bg-panel-2 text-muted"
        )}>
          {entry.status === "uploading" ? <Loader2 className="h-4 w-4 animate-spin" />
          : entry.status === "done"      ? <CheckCircle2 className="h-4 w-4" />
          : (entry.status === "rejected" || entry.status === "error")
              ? <AlertTriangle className="h-4 w-4" />
          : <FileText className="h-4 w-4" />}
        </span>

        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-ink">{entry.file.name}</p>
          <p className="text-[11px] text-muted">{formatFileSize(entry.file.size)}</p>
        </div>

        {editable && (
          <button type="button" onClick={onRemove}
            className="rounded-lg p-1 text-faint hover:bg-panel-3 hover:text-ink"
            aria-label="Remove">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Form fields */}
      {editable && (
        <div className="ml-12 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="label">Document type</span>
            <div className="select-wrap">
              <select
                value={entry.docType}
                onChange={(e) => onChange({ docType: e.target.value as DocType })}
                className="select"
              >
                {DOC_TYPES.filter((dt) => allowedTypes.includes(dt.value)).map((dt) => (
                  <option key={dt.value} value={dt.value}>{dt.label}</option>
                ))}
              </select>
            </div>
            <span className="mt-1 block text-[11.5px] leading-5 text-faint">
              Not sure? Pick the closest - after upload the AI reads and warns
              you if it looks like a different type.
            </span>
          </label>

          <label className="block">
            <span className="label">Reference number <span className="font-normal normal-case text-faint">(optional)</span></span>
            <input
              value={entry.documentNumber}
              onChange={(e) => onChange({ documentNumber: e.target.value })}
              placeholder="e.g. PO-1048 or INV-2291"
              className="input font-mono"
            />
          </label>

          {entry.docType !== "PURCHASE_ORDER" && (
            <label className="block">
              <span className="label">PO number this belongs to <span className="font-normal normal-case text-faint">(optional)</span></span>
              <input
                value={entry.poReference}
                onChange={(e) => onChange({ poReference: e.target.value })}
                placeholder="e.g. PO-1048"
                className="input font-mono"
              />
            </label>
          )}
        </div>
      )}

      {/* Success state */}
      {entry.status === "done" && (
        <div className="ml-12 space-y-2">
          {entry.typeWarning && (
            <div className="flex items-start gap-2 rounded-xl border border-warn/30 bg-warn-soft/50 px-3 py-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
              <p className="text-[12px] text-warn-ink">{entry.typeWarning}</p>
            </div>
          )}
          <div className="rounded-xl border border-ok/30 bg-ok-soft/40 px-3 py-3">
            <p className="text-[12.5px] font-semibold text-ok-ink">
               Saved - Recorda is now reading it
            </p>
            <p className="mt-1 text-[11.5px] text-muted">
              No action needed: the document goes through OCR and field extraction
              on its own (a few seconds). Then it waits in your review queue for
              you to approve.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button type="button" onClick={onReview} className="btn btn-primary btn-sm">
                Next: review &amp; approve
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
              <span className="text-[11px] text-faint">Give it ~10 seconds so the data sheet is ready.</span>
            </div>
          </div>
        </div>
      )}

      {/* Rejected (wrong doc type) */}
      {entry.status === "rejected" && (
        <div className="ml-12">
          <div className="rounded-xl border border-danger/25 bg-danger-soft/50 px-3 py-3 space-y-1">
            <p className="text-[13px] font-semibold text-danger-ink">This file was not accepted</p>
            <p className="text-[12px] text-danger-ink/80">{entry.errorMsg}</p>
            <p className="text-[11px] text-muted mt-1">
              Please check you have the right file, then remove it and try again.
            </p>
          </div>
        </div>
      )}

      {/* Error (network / server) */}
      {entry.status === "error" && (
        <div className="ml-12">
          <p className="text-[12px] text-danger-ink">
            <AlertTriangle className="mr-1.5 inline h-3.5 w-3.5" />
            {entry.errorMsg}
          </p>
        </div>
      )}

      {entry.status === "uploading" && (
        <div className="ml-12">
          <p className="text-[12px] text-muted">Checking and saving your file...</p>
        </div>
      )}
    </div>
  );
}
