"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, FileSpreadsheet, Loader2, Search } from "lucide-react";

import { exportCasesExcel } from "@/lib/api";
import { cn } from "@/lib/cn";
import { DOCUMENT_TYPES, documentTypeMeta } from "@/lib/domain";
import { formatRelative } from "@/lib/format";
import type { CaseRecord } from "@/lib/types";
import { CaseReconcileButton } from "./case-reconcile-button";
import { useToast } from "./providers";
import { CaseStatusBadge } from "./ui";

const DOC_ORDER = Object.keys(DOCUMENT_TYPES);
type Tab = "active" | "closed" | "all";

/** What the person should do next, in their own words. */
function nextStep(item: CaseRecord): string {
  if (item.status === "CLOSED") return "Closed";
  if (item.status === "EXCEPTION") return "Resolve exception";
  if (item.status === "MATCHED") return "Close case";
  const byType = new Map(item.documents.map((d) => [d.document_type, d]));
  const missing = DOC_ORDER.find((t) => !byType.get(t));
  const pending = DOC_ORDER.find((t) => byType.get(t) && byType.get(t)?.verification_status !== "APPROVED");
  if (pending) return `Review ${documentTypeMeta(pending).label.toLowerCase()}`;
  if (missing) return `Upload ${documentTypeMeta(missing).label.toLowerCase()}`;
  return "Ready to reconcile";
}

const PRIORITY: Record<string, number> = { EXCEPTION: 0, OPEN: 1, MATCHED: 2, CLOSED: 3 };

function Progress({ item }: { item: CaseRecord }) {
  const byType = new Map(item.documents.map((d) => [d.document_type, d]));
  const approved = DOC_ORDER.filter((t) => byType.get(t)?.verification_status === "APPROVED").length;
  return (
    <div className="flex items-center gap-2.5" title={`${approved} of ${DOC_ORDER.length} documents approved`}>
      <div className="flex gap-1" aria-hidden="true">
        {DOC_ORDER.map((t) => {
          const d = byType.get(t);
          return (
            <span
              key={t}
              className={cn("h-1.5 w-5 rounded-full", !d ? "bg-line-strong/60" : d.verification_status === "APPROVED" ? "bg-ok" : "bg-warn")}
            />
          );
        })}
      </div>
      <span className="mono-num text-xs text-muted">
        {approved}/{DOC_ORDER.length}
        <span className="sr-only"> documents approved</span>
      </span>
    </div>
  );
}

export function CasesTable({ cases, canExportExcel = false }: { cases: CaseRecord[]; canExportExcel?: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [tab, setTab] = useState<Tab>("active");
  const [q, setQ] = useState("");
  const [exportMonth, setExportMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });
  const [exporting, setExporting] = useState(false);

  const handleExportExcel = async () => {
    setExporting(true);
    try {
      let dateFrom: string | undefined;
      let dateTo: string | undefined;
      if (exportMonth) {
        const [yearStr, monthStr] = exportMonth.split("-");
        const year = Number(yearStr);
        const month = Number(monthStr);
        if (year && month) {
          dateFrom = `${exportMonth}-01`;
          const lastDay = new Date(year, month, 0).getDate();
          dateTo = `${exportMonth}-${String(lastDay).padStart(2, "0")}`;
        }
      }
      const statusFilter = tab === "closed" ? "success" : "all";
      const blob = await exportCasesExcel({
        date_from: dateFrom,
        date_to: dateTo,
        status_filter: statusFilter,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const tag = exportMonth || "all-time";
      a.download = `recorda-cases-${tag}-${statusFilter}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast({
        title: "Excel register downloaded",
        description: `Saved recorda-cases-${tag}-${statusFilter}.xlsx`,
        tone: "success",
      });
    } catch (error) {
      toast({
        title: "Export failed",
        description: error instanceof Error ? error.message : "Could not export Excel workbook.",
        tone: "error",
      });
    } finally {
      setExporting(false);
    }
  };

  const counts = useMemo(
    () => ({
      active: cases.filter((c) => c.status !== "CLOSED").length,
      closed: cases.filter((c) => c.status === "CLOSED").length,
      all: cases.length,
    }),
    [cases],
  );

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return cases
      .filter((c) => (tab === "all" ? true : tab === "closed" ? c.status === "CLOSED" : c.status !== "CLOSED"))
      .filter((c) => !needle || `${c.name} ${c.case_number} ${c.po_number ?? ""}`.toLowerCase().includes(needle))
      .sort((a, b) => (PRIORITY[a.status] ?? 1) - (PRIORITY[b.status] ?? 1) || +new Date(b.updated_at) - +new Date(a.updated_at));
  }, [cases, tab, q]);

  return (
    <section id="cases" className="scroll-mt-24">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg bg-panel-3 p-1" role="group" aria-label="Filter cases">
          {(["active", "closed", "all"] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tab === t}
              onClick={() => setTab(t)}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm font-medium capitalize transition-colors",
                tab === t ? "bg-panel text-ink shadow-card" : "text-muted hover:text-ink",
              )}
            >
              {t} <span className="mono-num ml-0.5 text-xs text-faint">{counts[t]}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {canExportExcel ? (
            <div className="flex items-center gap-1.5">
              <input
                type="month"
                aria-label="Export month"
                value={exportMonth}
                onChange={(e) => setExportMonth(e.target.value)}
                className="input h-9 w-[145px] text-xs"
              />
              <button
                type="button"
                onClick={handleExportExcel}
                disabled={exporting}
                className="btn btn-secondary h-9 px-3 text-xs whitespace-nowrap"
                title="Download corporate Excel register (.xlsx)"
              >
                {exporting ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <FileSpreadsheet className="h-3.5 w-3.5 text-accent" />
                )}
                {exporting ? "Exporting..." : "Export Excel"}
              </button>
            </div>
          ) : null}
          <label className="relative block flex-1 sm:w-64">
            <span className="sr-only">Search cases</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search cases" className="input h-9 w-full pl-9" />
          </label>
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-line bg-panel">
        {rows.length === 0 ? (
          <p className="px-6 py-14 text-center text-sm text-muted">
            {q ? `No cases match "${q}".` : "Nothing here yet."}
          </p>
        ) : (
          <ul className="m-0 list-none divide-y divide-line p-0">
            {rows.map((item) => {
              const step = nextStep(item);
              const closed = item.status === "CLOSED";
              const canReconcile = !closed && item.permissions.can_reconcile;
              return (
                <li
                  key={item.id}
                  onClick={() => router.push(`/cases/${item.id}`)}
                  className="group grid cursor-pointer grid-cols-[1fr_auto] items-center gap-x-6 gap-y-2 px-5 py-4 transition-colors hover:bg-panel-2 md:grid-cols-[minmax(0,1.6fr)_9rem_8rem_minmax(0,1.1fr)]"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/cases/${item.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="block truncate text-[15px] font-medium text-ink hover:underline"
                    >
                      {item.name}
                    </Link>
                    <p className="m-0 mt-0.5 truncate text-[13px] text-faint">
                      <span className="mono-num">{item.case_number}</span>
                      {item.po_number ? <> · <span className="mono-num">{item.po_number}</span></> : null}
                      <span className="hidden sm:inline"> · updated {formatRelative(item.updated_at)}</span>
                    </p>
                  </div>
                  <div className="justify-self-end md:justify-self-start"><CaseStatusBadge status={item.status} /></div>
                  <div className="hidden md:block"><Progress item={item} /></div>
                  <div className="col-span-2 flex items-center justify-between gap-3 md:col-span-1 md:justify-end" onClick={(e) => e.stopPropagation()}>
                    {canReconcile ? (
                      <CaseReconcileButton caseId={item.id} />
                    ) : (
                      <Link
                        href={`/cases/${item.id}`}
                        className={cn(
                          "inline-flex items-center gap-1.5 text-sm font-medium transition-colors",
                          closed ? "text-faint" : item.status === "EXCEPTION" ? "text-danger-ink" : "text-ink",
                        )}
                      >
                        {step}
                        {!closed ? <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" /> : null}
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
