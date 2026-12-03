"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Download,
  Inbox,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  TriangleAlert,
  X,
} from "lucide-react";

import { cn } from "@/lib/cn";
import {
  discrepancyMeta,
  exceptionEvidence,
  exceptionQueue,
  isOpenException,
  QUEUE_META,
  severityMeta,
} from "@/lib/domain";
import {
  downloadText,
  formatAge,
  formatMoney,
  formatNumber,
  formatScaledMoney,
  shortCaseId,
  sumScaled,
  toCsv,
} from "@/lib/format";
import type { ReconciliationException } from "@/lib/types";
import {
  Badge,
  EmptyState,
  ExceptionStatusBadge,
  EvidenceStrip,
  SeverityBadge,
} from "./ui";

const PAGE_SIZE = 12;

const SORT_OPTIONS = [
  { value: "priority", label: "Priority" },
  { value: "exposure", label: "Largest exposure" },
  { value: "newest", label: "Newest first" },
  { value: "oldest", label: "Oldest first" },
];

function buildEvidenceMap(exceptions: ReconciliationException[]) {
  const map = new Map<string, string>();
  for (const exception of exceptions) {
    if (exception.po_document_id) map.set(exception.po_document_id, "PURCHASE_ORDER");
    const evidence = exception.source_evidence;
    if (!evidence) continue;
    for (const [key, value] of Object.entries(evidence)) {
      const ids = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
      const lower = key.toLowerCase();
      const type = lower.includes("invoice")
        ? "SUPPLIER_INVOICE"
        : lower.includes("grn") || lower.includes("receipt")
          ? "GOODS_RECEIPT_NOTE"
          : lower.includes("challan") || lower.includes("dispatch")
            ? "DELIVERY_CHALLAN"
            : lower.includes("po_") || lower === "po_id"
              ? "PURCHASE_ORDER"
              : null;
      if (!type) continue;
      for (const id of ids) {
        if (typeof id === "string" && id.includes("-")) map.set(id, type);
      }
    }
  }
  return map;
}

export function ExceptionsInbox({
  exceptions,
  initialStatus,
  initialSeverity,
  initialQueue,
}: {
  exceptions: ReconciliationException[];
  initialStatus: string;
  initialSeverity: string;
  initialQueue: string;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState(initialStatus || "ALL");
  const [severity, setSeverity] = useState(initialSeverity || "ALL");
  const [queue, setQueue] = useState(initialQueue || "ALL");
  const [sort, setSort] = useState("priority");
  const [page, setPage] = useState(1);

  useEffect(() => {
    setStatus(initialStatus || "ALL");
    setSeverity(initialSeverity || "ALL");
    setQueue(initialQueue || "ALL");
    setPage(1);
  }, [initialStatus, initialSeverity, initialQueue]);

  useEffect(() => {
    setPage(1);
  }, [query, status, severity, queue, sort]);

  const documentTypes = useMemo(() => buildEvidenceMap(exceptions), [exceptions]);

  const open = useMemo(() => exceptions.filter(isOpenException), [exceptions]);
  const openExposure = useMemo(
    () => sumScaled(open.map((exception) => exception.financial_impact)),
    [open]
  );
  const criticalOpen = open.filter((exception) => exception.severity === "CRITICAL");
  const resolved = exceptions.filter((exception) => exception.status === "RESOLVED");

  const statusTabs = useMemo(() => {
    const counts: Record<string, number> = { ALL: exceptions.length };
    for (const exception of exceptions) {
      counts[exception.status] = (counts[exception.status] ?? 0) + 1;
    }
    const tabs = [
      { value: "ALL", label: "All" },
      { value: "OPEN", label: "Open" },
      ...(counts.UNDER_REVIEW ? [{ value: "UNDER_REVIEW", label: "In review" }] : []),
      { value: "RESOLVED", label: "Resolved" },
      ...(counts.REJECTED ? [{ value: "REJECTED", label: "Rejected" }] : []),
      ...(counts.REOPENED ? [{ value: "REOPENED", label: "Reopened" }] : []),
    ];
    return tabs.map((tab) => ({ ...tab, count: counts[tab.value] ?? 0 }));
  }, [exceptions]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    const rows = exceptions.filter((exception) => {
      if (status !== "ALL" && exception.status !== status) return false;
      if (severity !== "ALL" && exception.severity !== severity) return false;
      if (queue !== "ALL" && exceptionQueue(exception) !== queue) return false;
      if (!term) return true;
      return [
        exception.id,
        shortCaseId(exception.id),
        exception.exception_type,
        discrepancyMeta(exception.exception_type).label,
        exception.supplier_name,
        exception.po_reference,
        exception.description,
        exception.line_item_description,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(term);
    });

    return rows.sort((a, b) => {
      if (sort === "exposure") {
        const aValue = sumScaled([a.financial_impact]);
        const bValue = sumScaled([b.financial_impact]);
        return aValue > bValue ? -1 : aValue < bValue ? 1 : 0;
      }
      if (sort === "newest")
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      if (sort === "oldest")
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      const rank = severityMeta(a.severity).rank - severityMeta(b.severity).rank;
      if (rank !== 0) return rank;
      const aValue = sumScaled([a.financial_impact]);
      const bValue = sumScaled([b.financial_impact]);
      if (aValue !== bValue) return aValue > bValue ? -1 : 1;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
  }, [exceptions, query, status, severity, queue, sort]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const start = filtered.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const end = (currentPage - 1) * PAGE_SIZE + visible.length;

  const filtersActive = Boolean(query || status !== "ALL" || severity !== "ALL" || queue !== "ALL");

  const reset = () => {
    setQuery("");
    setStatus("ALL");
    setSeverity("ALL");
    setQueue("ALL");
    setSort("priority");
  };

  const exportCsv = () => {
    downloadText(
      `recorda-exceptions-${new Date().toISOString().slice(0, 10)}.csv`,
      toCsv(
        filtered.map((exception) => ({
          case: shortCaseId(exception.id),
          exception: discrepancyMeta(exception.exception_type).label,
          supplier: exception.supplier_name ?? "",
          po_reference: exception.po_reference ?? "",
          owner: exceptionQueue(exception),
          severity: exception.severity,
          status: exception.status,
          financial_impact: exception.financial_impact,
          currency: exception.currency,
          created_at: exception.created_at,
          description: exception.description,
        }))
      )
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl">
          <h1 className="text-[22px] font-semibold text-ink">Exception Inbox</h1>
          <p className="mt-1 text-[13px] text-muted">
            All flagged discrepancies - by severity, owner, and financial exposure.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={exportCsv} className="btn btn-secondary" disabled={filtered.length === 0}>
            <Download className="h-4 w-4" />
            Export view
          </button>
          <Link href="/documents?status=INGESTED" className="btn btn-primary">
            <Inbox className="h-4 w-4" />
            Review queue
          </Link>
        </div>
      </div>

      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <div className="card p-5">
          <div className="flex items-center justify-between">
            <p className="eyebrow">Open cases</p>
            <ShieldAlert className="h-3.5 w-3.5 text-danger" />
          </div>
          <p className="mono-num mt-3 text-[1.7rem] font-semibold leading-none text-ink">
            {formatNumber(open.length)}
          </p>
          <p className="mt-1.5 text-[12px] text-muted">incl. reopened & in review</p>
        </div>
        <div className="card p-5">
          <div className="flex items-center justify-between">
            <p className="eyebrow">Open exposure</p>
            <span className="badge badge-danger">USD</span>
          </div>
          <p className="mono-num mt-3 text-[1.6rem] font-semibold leading-none text-ink">
            {formatScaledMoney(openExposure)}
          </p>
          <p className="mt-1.5 text-[12px] text-muted">authoritative amounts</p>
        </div>
        <div className="card p-5">
          <div className="flex items-center justify-between">
            <p className="eyebrow">Critical open</p>
            <TriangleAlert className="h-3.5 w-3.5 text-warn" />
          </div>
          <p className="mono-num mt-3 text-[1.7rem] font-semibold leading-none text-ink">
            {formatNumber(criticalOpen.length)}
          </p>
          <p className="mt-1.5 text-[12px] text-muted">
            {formatScaledMoney(sumScaled(criticalOpen.map((exception) => exception.financial_impact)))} exposed
          </p>
        </div>
        <div className="card p-5">
          <div className="flex items-center justify-between">
            <p className="eyebrow">Resolved</p>
            <span className="h-1.5 w-1.5 rounded-full bg-ok" />
          </div>
          <p className="mono-num mt-3 text-[1.7rem] font-semibold leading-none text-ink">
            {formatNumber(resolved.length)}
          </p>
          <p className="mt-1.5 text-[12px] text-muted">
            {open.length + resolved.length > 0
              ? `${((resolved.length / (open.length + resolved.length)) * 100).toFixed(1)}% closure rate`
              : "no cases"}
          </p>
        </div>
      </section>

      <section className="card p-3">
        <div className="flex flex-wrap items-center gap-1 border-b border-line pb-2.5">
          {statusTabs.map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setStatus(tab.value)}
              className={cn(
                "flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium transition",
                status === tab.value
                  ? "bg-accent-soft text-accent-ink"
                  : "text-muted hover:bg-panel-2 hover:text-ink"
              )}
            >
              {tab.label}
              <span
                className={cn(
                  "mono-num text-[10px]",
                  status === tab.value ? "text-accent" : "text-faint"
                )}
              >
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        <div className="mt-2.5 flex flex-col gap-2 lg:flex-row lg:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search case, supplier, PO reference or rule..."
              className="input pl-9"
              aria-label="Search exceptions"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-faint hover:bg-panel-2 hover:text-ink"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="select-wrap w-[142px]">
              <select
                value={queue}
                onChange={(event) => setQueue(event.target.value)}
                className="select w-full"
                aria-label="Filter by owner queue"
              >
                <option value="ALL">All owners</option>
                <option value="Stores">Stores</option>
                <option value="Finance">Finance</option>
                <option value="Procurement">Procurement</option>
              </select>
            </div>
            <div className="select-wrap w-[132px]">
              <select
                value={severity}
                onChange={(event) => setSeverity(event.target.value)}
                className="select w-full"
                aria-label="Filter by severity"
              >
              <option value="ALL">Any severity</option>
              <option value="CRITICAL">Critical</option>
              <option value="WARNING">Warning</option>
              <option value="INFO">Info</option>
            </select>
            </div>
            <div className="select-wrap w-[152px]">
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value)}
              className="select w-full"
              aria-label="Sort exceptions"
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            </div>
            {filtersActive ? (
              <button type="button" onClick={reset} className="btn btn-ghost btn-sm">
                <X className="h-3.5 w-3.5" />
                Reset
              </button>
            ) : null}
          </div>
        </div>
      </section>

      <section className="table-shell">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
          <div>
            <h2 className="text-[15px] font-semibold text-ink">
              {status === "ALL"
                ? "All exception cases"
                : `${statusTabs.find((tab) => tab.value === status)?.label ?? "Filtered"} cases`}
            </h2>
            <p className="mt-0.5 text-[12px] text-muted">
              {filtered.length === 1
                ? "1 case matches"
                : `${formatNumber(filtered.length)} cases match`}{" "}
              the current view
              {filtered.length > 0 ? `  |  showing ${start}-${end}` : ""}
            </p>
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={Search}
              title="No exceptions match this view"
              description="Try a shorter search, a different owner queue, or clear the status filter."
              action={
                <button type="button" onClick={reset} className="btn btn-secondary btn-sm">
                  Clear filters
                </button>
              }
            />
          </div>
        ) : (
          <div className="scroll-x">
            <table className="w-full min-w-[820px] border-collapse text-left">
              <thead>
                <tr className="border-b border-line bg-panel-2/55">
                  <th className="table-head px-4 py-2.5">Case</th>
                  <th className="table-head px-3 py-2.5">Exception</th>
                  <th className="table-head px-3 py-2.5">Evidence</th>
                  <th className="table-head px-3 py-2.5">Owner</th>
                  <th className="table-head px-3 py-2.5 text-right">Exposure</th>
                  <th className="table-head px-3 py-2.5">Status</th>
                  <th className="table-head px-3 py-2.5">Age</th>
                  <th className="px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {visible.map((exception) => {
                  const queueName = exceptionQueue(exception);
                  const queueMeta = QUEUE_META[queueName];
                  return (
                    <tr
                      key={exception.id}
                      className="row-hover border-b border-line/70 last:border-0"
                    >
                      <td className="px-4 py-3.5 align-middle">
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              "h-1.5 w-1.5 shrink-0 rounded-full",
                              exception.severity === "CRITICAL" ? "bg-danger" : "bg-warn"
                            )}
                          />
                          <div>
                            <Link
                              href={`/exceptions/${exception.id}`}
                              className="mono block text-[12px] font-medium text-ink hover:text-accent"
                            >
                              {shortCaseId(exception.id)}
                            </Link>
                            <SeverityBadge severity={exception.severity} />
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3.5 align-middle">
                        <p className="max-w-[260px] truncate text-[13px] font-medium text-ink">
                          {discrepancyMeta(exception.exception_type).label}
                        </p>
                        <p className="mt-0.5 max-w-[260px] truncate text-[11px] text-faint">
                          {exception.supplier_name ?? "Supplier not linked"}
                          {exception.po_reference ? `  |  ${exception.po_reference}` : ""}
                        </p>
                      </td>
                      <td className="px-3 py-3 align-middle">
                        <EvidenceStrip
                          evidence={exceptionEvidence(exception, documentTypes)}
                        />
                      </td>
                      <td className="px-3 py-3 align-middle">
                        <Badge tone={queueMeta.tone} dot>
                          {queueName}
                        </Badge>
                      </td>
                      <td className="mono-num px-3 py-3.5 text-right align-middle text-[12.5px] font-medium text-ink">
                        {formatMoney(exception.financial_impact, exception.currency)}
                      </td>
                      <td className="px-3 py-3.5 align-middle">
                        <ExceptionStatusBadge status={exception.status} />
                      </td>
                      <td className="px-3 py-3.5 align-middle">
                        <span className="text-[11.5px] text-muted">{formatAge(exception.created_at)}</span>
                      </td>
                      <td className="px-3 py-3 text-right align-middle">
                        <Link
                          href={`/exceptions/${exception.id}`}
                          className="btn btn-secondary btn-sm"
                        >
                          Open
                          <ArrowUpRight className="h-3 w-3" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
          <span className="text-[12px] text-faint">
            {filtered.length > 0
              ? `Showing ${start}-${end} of ${formatNumber(filtered.length)}`
              : "No rows"}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={currentPage <= 1}
              className="btn btn-secondary btn-sm"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Previous
            </button>
            <span className="mono-num px-2 text-[11px] text-muted">
              {currentPage} / {pages}
            </span>
            <button
              type="button"
              onClick={() => setPage((current) => Math.min(pages, current + 1))}
              disabled={currentPage >= pages}
              className="btn btn-secondary btn-sm"
            >
              Next
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
