"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileText,
  Loader2,
  ScanText,
  Upload,
  X,
} from "lucide-react";

import {
  ApiError,
  createCase,
  getVerification,
  uploadDocument,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { useUser } from "@/components/user-context";
import type { UploadedDocumentRecord } from "@/lib/types";

type DocType =
  | "PURCHASE_ORDER"
  | "DELIVERY_CHALLAN"
  | "GOODS_RECEIPT_NOTE"
  | "SUPPLIER_INVOICE";

const SLOTS: Array<{ type: DocType; label: string; hint: string }> = [
  { type: "PURCHASE_ORDER", label: "Purchase Order", hint: "The order you raised" },
  { type: "DELIVERY_CHALLAN", label: "Delivery Challan", hint: "Supplier dispatch slip" },
  { type: "GOODS_RECEIPT_NOTE", label: "Goods Receipt Note", hint: "What stores accepted" },
  { type: "SUPPLIER_INVOICE", label: "Supplier Invoice", hint: "The bill you received" },
];

const FRIENDLY: Record<string, string> = {
  PURCHASE_ORDER: "Purchase Order",
  DELIVERY_CHALLAN: "Delivery Challan",
  GOODS_RECEIPT_NOTE: "Goods Receipt Note",
  SUPPLIER_INVOICE: "Supplier Invoice",
};

const friendly = (type?: string | null) =>
  type ? (FRIENDLY[type] ?? type) : "another document type";

interface Slot {
  type: DocType;
  file: File | null;
  status: "idle" | "uploading" | "done" | "error";
  uploadedId?: string;
  predictedType?: string | null;
  confidence?: number | null;
  typeMatch?: boolean | null;
  warnings: string[];
  error?: string;
}

const emptySlots = (): Slot[] =>
  SLOTS.map((slot) => ({
    type: slot.type,
    file: null,
    status: "idle",
    warnings: [],
  }));

/** Best-effort placement of a multi-file selection into the four slots. */
function guessType(name: string): DocType | null {
  const n = name.toLowerCase();
  if (/purchase[ _-]?order|\bpo\b/.test(n)) return "PURCHASE_ORDER";
  if (/goods[ _-]?receipt|\bgrn\b/.test(n)) return "GOODS_RECEIPT_NOTE";
  if (/delivery[ _-]?challan|\bdc\b/.test(n)) return "DELIVERY_CHALLAN";
  if (/invoice|\binv\b|bill/.test(n)) return "SUPPLIER_INVOICE";
  return null;
}

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    const detail = err.detail ?? err.message;
    if (typeof detail === "string") {
      try {
        const parsed = JSON.parse(detail);
        if (Array.isArray(parsed?.errors) && parsed.errors.length) {
          return String(parsed.errors[0]);
        }
      } catch {
        /* use the raw detail */
      }
      return detail;
    }
  }
  return err instanceof Error ? err.message : "Upload failed. Please try again.";
}

export default function UploadPage() {
  return (
    <Suspense fallback={null}>
      <BatchUpload />
    </Suspense>
  );
}

function BatchUpload() {
  const router = useRouter();
  const params = useSearchParams();
  const user = useUser();
  const presetCase = (params.get("case") ?? "").trim();
  const presetPo = (params.get("po") ?? "").trim();
  const autoMode = (params.get("all") ?? "") === "1" && user?.role === "ADMIN";
  const queryType = (params.get("type") ?? "").trim().toUpperCase();
  const presetType: DocType = SLOTS.some((slot) => slot.type === queryType)
    ? (queryType as DocType)
    : "PURCHASE_ORDER";

  const inputRef = useRef<HTMLInputElement>(null);
  const slotInputRef = useRef<HTMLInputElement>(null);
  const targetSlot = useRef<number | null>(null);
  const cancelled = useRef(false);

  const [slots, setSlots] = useState<Slot[]>(emptySlots);
  const [phase, setPhase] = useState<"staging" | "uploading" | "reading" | "ready">(
    "staging"
  );
  const [caseId, setCaseId] = useState<string>(presetCase);
  const [busyLabel, setBusyLabel] = useState("");
  const [fatalError, setFatalError] = useState("");

  useEffect(() => {
    setSlots(emptySlots());
    setPhase("staging");
    setBusyLabel("");
    setFatalError("");
    setCaseId(presetCase);
  }, [presetCase, presetType, autoMode]);

  useEffect(() => () => { cancelled.current = true; }, []);

  const patch = (index: number, diff: Partial<Slot>) =>
    setSlots((prev) => prev.map((s, i) => (i === index ? { ...s, ...diff } : s)));

  const addFiles = useCallback(
    (files: FileList | File[], onlySlot?: number) => {
      const accepted = Array.from(files).filter((file) =>
        [".pdf", ".png", ".jpg", ".jpeg"].some((ext) =>
          file.name.toLowerCase().endsWith(ext)
        )
      );
      if (!accepted.length) return;

      setSlots((prev) => {
        if (!autoMode) {
          const index =
            onlySlot ?? prev.findIndex((slot) => slot.type === presetType);
          return prev.map((slot, i) =>
            i === index
              ? {
                  ...slot,
                  file: accepted[0],
                  status: "idle",
                  uploadedId: undefined,
                  warnings: [],
                  error: undefined,
                }
              : {
                  ...slot,
                  file: null,
                  status: "idle",
                  uploadedId: undefined,
                  warnings: [],
                  error: undefined,
                }
          );
        }

        const next = prev.map((s) => ({ ...s }));
        if (onlySlot !== undefined) {
          next[onlySlot] = {
            ...next[onlySlot],
            file: accepted[0],
            status: "idle",
            uploadedId: undefined,
            warnings: [],
            error: undefined,
          };
          return next;
        }
        for (const file of accepted) {
          const guessed = guessType(file.name);
          const index = guessed
            ? next.findIndex((s) => s.type === guessed)
            : next.findIndex((s) => !s.file);
          const target = index >= 0 ? index : next.findIndex((s) => !s.file);
          if (target >= 0) {
            next[target] = {
              ...next[target],
              file,
              status: "idle",
              uploadedId: undefined,
              warnings: [],
              error: undefined,
            };
          }
        }
        return next;
      });
    },
    [autoMode, presetType]
  );

  const filled = slots.filter((s) => s.file).length;
  const canUpload = !busyLabel && (autoMode ? filled === SLOTS.length : filled > 0);

  const uploadAll = async () => {
    if (!canUpload) return;
    setFatalError("");
    setPhase("uploading");
    let successCount = slots.filter((slot) => slot.status === "done").length;
    let runErrors = 0;
    try {
      let targetCase = caseId;
      if (!targetCase) {
        setBusyLabel("Opening a case");
        const label = presetPo ? `PO ${presetPo}` : "Procurement batch";
        const created = await createCase(`${label} - ${new Date().toLocaleDateString()}`);
        targetCase = created.id;
        setCaseId(targetCase);
      }

      for (let i = 0; i < slots.length; i += 1) {
        const slot = slots[i];
        if (!slot.file || slot.status === "done") continue;
        setBusyLabel(`Uploading ${FRIENDLY[slot.type]}`);
        patch(i, { status: "uploading", error: undefined });
        try {
          const form = new FormData();
          form.append("file", slot.file);
          form.append("document_type", autoMode ? "AUTO" : slot.type);
          form.append("case_id", targetCase);
          if (presetPo && slot.type !== "PURCHASE_ORDER") {
            form.append("po_reference", presetPo);
          }
          const result: UploadedDocumentRecord = await uploadDocument(form);
          patch(i, {
            status: "done",
            uploadedId: result.id,
            predictedType: result.document_type ?? result.classifier_predicted_type,
            confidence: result.classifier_confidence,
            typeMatch: result.type_match,
            warnings: result.validation_warnings ?? [],
          });
          successCount += 1;
        } catch (error) {
          runErrors += 1;
          patch(i, { status: "error", error: errorText(error) });
        }
      }
      setBusyLabel("");
      setPhase(successCount > 0 && runErrors === 0 ? "reading" : "staging");
    } catch (error) {
      setPhase("staging");
      setBusyLabel("");
      setFatalError(errorText(error));
    }
  };

  // Auto-run the OCR/extraction hand-off: once every verification session is
  // available, open the documents for human review in one chain.
  useEffect(() => {
    if (phase !== "reading") return;
    const ids = slots
      .filter((s) => s.status === "done" && s.uploadedId)
      .map((s) => s.uploadedId as string);
    if (!ids.length || !caseId) return;

    let attempt = 0;
    const timer = window.setInterval(async () => {
      if (cancelled.current) {
        window.clearInterval(timer);
        return;
      }
      attempt += 1;
      setBusyLabel(`Reading documents (${attempt}/30)`);
      try {
        await Promise.all(ids.map((id) => getVerification(id)));
        window.clearInterval(timer);
        setPhase("ready");
        router.push(
          `/documents/${ids[0]}/review?case=${encodeURIComponent(caseId)}&docs=${encodeURIComponent(ids.join(","))}`
        );
      } catch {
        if (attempt >= 30) {
          window.clearInterval(timer);
          setPhase("ready");
        }
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [phase, slots, caseId, router]);

  const doneIds = slots
    .filter((s) => s.status === "done" && s.uploadedId)
    .map((s) => s.uploadedId as string);
  const failed = slots.some((s) => s.status === "error");

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="text-[22px] font-semibold text-ink">
          {autoMode ? "Upload all documents" : `Upload ${FRIENDLY[presetType]}`}
        </h1>
        <p className="mt-1 text-[13px] text-muted">
          {autoMode
            ? "Add the purchase order, delivery challan, goods receipt note and invoice together. Recorda detects each document type, runs OCR and extraction, then opens every document for your approval."
            : `Add the ${FRIENDLY[presetType].toLowerCase()} to this case. Recorda checks the file, extracts its fields, and opens it for your approval.`}
        </p>
        {caseId ? (
          <p className="mt-2 text-[12px] text-accent-ink">
            Attached to case{" "}
            <Link href={`/cases/${caseId}`} className="font-mono underline underline-offset-2">
              {caseId.slice(0, 8).toUpperCase()}
            </Link>
            {user?.role && user.role !== "ADMIN" ? ` · signed in as ${user.role}` : ""}
          </p>
        ) : null}
      </div>

      {/* One picker for all four files */}
      <div
        onDragOver={(e) => { e.preventDefault(); }}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files) addFiles(e.dataTransfer.files);
        }}
        className="rounded-2xl border border-dashed border-line bg-panel px-5 py-6 text-center"
      >
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft">
          <Upload className="h-5 w-5 text-accent" />
        </div>
        <p className="text-[14px] font-semibold text-ink">
          {autoMode
            ? "Drop all four files here, or choose them together"
            : `Drop the ${FRIENDLY[presetType].toLowerCase()} here, or choose a file`}
        </p>
        <p className="mt-1 text-[12px] text-muted">
          {autoMode
            ? "PDF, PNG or JPEG (max 10 MB each). Each file is detected separately; you can replace any slot below."
            : "PDF, PNG or JPEG (max 10 MB). Recorda checks the content and extracts the fields."}
        </p>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={phase !== "staging"}
          className="btn btn-primary mt-4"
        >
          Choose files
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple={autoMode}
          accept=".pdf,.png,.jpg,.jpeg"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {/* One slot per document type, or a single slot when uploading one type */}
      <div className="space-y-3">
        {slots
          .map((slot, index) => ({ slot, index }))
          .filter(({ slot }) => autoMode || slot.type === presetType)
          .map(({ slot, index }) => {
            const meta = SLOTS[index];
            return (
              <div key={slot.type} className="card p-4">
              <div className="flex items-start gap-3">
                <span
                  className={cn(
                    "flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border",
                    slot.status === "done"
                      ? "border-ok/30 bg-ok-soft text-ok"
                      : slot.status === "error"
                        ? "border-danger/30 bg-danger-soft text-danger"
                        : "border-line bg-panel-2 text-muted"
                  )}
                >
                  {slot.status === "uploading" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : slot.status === "done" ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : (
                    <FileText className="h-4 w-4" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-ink">{meta.label}</p>
                  <p className="text-[11px] text-muted">{meta.hint}</p>
                </div>
                {phase === "staging" && slot.file ? (
                  <button
                    type="button"
                    onClick={() => patch(index, { file: null, warnings: [] })}
                    className="rounded-lg p-1 text-faint hover:bg-panel-3 hover:text-ink"
                    aria-label={`Remove ${meta.label}`}
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : null}
              </div>

              {phase === "staging" ? (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {slot.file ? (
                    <>
                      <span className="min-w-0 truncate rounded-lg bg-panel-2 px-2.5 py-1.5 text-[12px] text-ink">
                        {slot.file.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          targetSlot.current = index;
                          slotInputRef.current?.click();
                        }}
                        className="btn btn-ghost btn-sm"
                      >
                        Change
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        targetSlot.current = index;
                        slotInputRef.current?.click();
                      }}
                      className="btn btn-secondary btn-sm"
                    >
                      Add file
                    </button>
                  )}
                </div>
              ) : null}

              {slot.status === "uploading" ? (
                <p className="mt-3 text-[12px] text-muted">Checking, reading and saving...</p>
              ) : null}

              {slot.status === "error" ? (
                <div className="mt-3 rounded-xl border border-danger/25 bg-danger-soft/50 px-3 py-2.5">
                  <p className="text-[12px] text-danger-ink">{slot.error}</p>
                  <button
                    type="button"
                    className="mt-1 text-[11px] font-medium text-accent underline underline-offset-2"
                    onClick={() => patch(index, { status: "idle", file: null })}
                  >
                    Choose another file
                  </button>
                </div>
              ) : null}

              {slot.status === "done" ? (
                <div className="mt-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="badge badge-neutral">
                        Detected: {friendly(slot.predictedType)}
                        {slot.confidence != null ? ` (${Math.round(slot.confidence * 100)}%)` : ""}
                      </span>
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full px-2 py-1",
                          slot.typeMatch === false
                            ? "bg-warn-soft text-warn-ink"
                            : "bg-ok-soft text-ok-ink"
                        )}
                      >
                        <ScanText className="h-3.5 w-3.5" />
                        {slot.typeMatch === false
                          ? "OCR/text says different"
                          : "OCR/text confirms"}
                      </span>
                    </div>
                    {slot.uploadedId ? (
                      <Link
                        href={`/documents/${slot.uploadedId}/review?case=${encodeURIComponent(caseId)}&docs=${encodeURIComponent(doneIds.join(","))}&step=${doneIds.indexOf(slot.uploadedId) + 1}`}
                        className="btn btn-secondary btn-sm"
                      >
                        Review fields &amp; OCR <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    ) : null}
                  </div>
                  {slot.typeMatch === false ? (
                    <div className="flex gap-2 rounded-xl border border-warn/30 bg-warn-soft/50 px-3 py-2.5">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
                      <p className="text-[11.5px] text-warn-ink">
                        The model and the words on the page disagree. Review this
                        document carefully - you can correct its type and fields
                        before approval, or replace the file.
                      </p>
                    </div>
                  ) : null}
                  {slot.warnings
                    .filter((warning) => !warning.toLowerCase().includes("ocr"))
                    .map((warning, i) => (
                      <p key={i} className="text-[11px] text-muted">- {warning}</p>
                    ))}
                </div>
              ) : null}
            </div>
            );
          })}
      </div>

      <input
        ref={slotInputRef}
        type="file"
        accept=".pdf,.png,.jpg,.jpeg"
        className="hidden"
        onChange={(e) => {
          const slot = targetSlot.current;
          if (slot !== null && e.target.files) addFiles(e.target.files, slot);
          e.target.value = "";
        }}
      />

      {phase === "staging" ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[12px] text-muted">
            {autoMode
              ? `${filled} of 4 files selected`
              : filled > 0
                ? "1 file selected"
                : "No file selected"}
          </p>
          <button
            type="button"
            onClick={uploadAll}
            disabled={!canUpload}
            className="btn btn-primary btn-lg"
          >
            <Upload className="h-4 w-4" />
            {autoMode ? "Upload all 4" : `Upload ${FRIENDLY[presetType]}`}
          </button>
        </div>
      ) : null}

      {fatalError ? (
        <div className="flex items-start gap-2 rounded-xl border border-danger/25 bg-danger-soft/50 px-4 py-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
          <p className="text-[12px] text-danger-ink">{fatalError}</p>
        </div>
      ) : null}

      {phase === "reading" && doneIds.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/30 bg-accent-soft/50 px-4 py-3 text-[12.5px] text-accent-ink">
          <div className="flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            {busyLabel || "Reading documents..."}
          </div>
          <Link
            href={`/documents/${doneIds[0]}/review?case=${encodeURIComponent(caseId)}&docs=${encodeURIComponent(doneIds.join(","))}&step=1`}
            className="btn btn-primary btn-sm"
          >
            Review all sequentially <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      ) : null}

      {phase === "uploading" ? (
        <div className="flex items-center gap-2 rounded-xl border border-accent/30 bg-accent-soft/50 px-4 py-3 text-[12.5px] text-accent-ink">
          <Loader2 className="h-4 w-4 animate-spin" />
          {busyLabel || "Working..."}
        </div>
      ) : null}

      {phase === "ready" ? (
        <div className="space-y-3 rounded-xl border border-ok/30 bg-ok-soft/40 px-4 py-4">
          <p className="text-[13px] font-semibold text-ok-ink">
            {doneIds.length} document{doneIds.length === 1 ? "" : "s"} saved and ready to review
          </p>
          <p className="text-[12px] text-muted">
            OCR, field extraction and the type check are done. Opening the review
            screens now; approve each one and you will be taken straight to the
            reconciliation button.
          </p>
          <div className="flex flex-wrap gap-2">
            {doneIds.length ? (
              <Link href={`/documents/${doneIds[0]}/review?case=${encodeURIComponent(caseId)}&docs=${encodeURIComponent(doneIds.join(","))}`} className="btn btn-primary">
                Continue to review <ArrowRight className="h-4 w-4" />
              </Link>
            ) : null}
            {failed ? (
              <Link href={`/cases/${caseId}`} className="btn btn-secondary">
                Go to case
              </Link>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
