"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  BarChart3,
  Check,
  ExternalLink,
  FileCheck2,
  FileSpreadsheet,
  Layers,
  Loader2,
  Edit3,
  Download,
  Sparkles,
  TrendingDown,
  Wand2,
} from "lucide-react";
import { exportCasesExcel, generateAiReport, type AiReportResponse } from "@/lib/api";
import { cn } from "@/lib/cn";
import { useToast } from "./providers";
import type { StoredReport } from "@/app/(app)/reports/view/page";

type ReportType = "monthly" | "casewise" | "exception" | "supplier";

interface ReportTypeOption {
  id: ReportType;
  title: string;
  badge: string;
  description: string;
  icon: any;
  defaultPrompt: string;
}

const REPORT_TYPES: ReportTypeOption[] = [
  {
    id: "monthly",
    title: "Monthly Financial Report",
    badge: "Finance",
    description: "Full financial health check: PO values, approval metrics, open exceptions, and cash exposure.",
    icon: BarChart3,
    defaultPrompt: "Include an executive summary suitable for finance leadership, KPI table, and clear recommendations.",
  },
  {
    id: "casewise",
    title: "Case-wise Reconciliation",
    badge: "Operations",
    description: "Granular breakdown of every active and closed case, document chain completeness, and pending actions.",
    icon: Layers,
    defaultPrompt: "List each case with missing documents highlighted and detailed status of 4-way matching.",
  },
  {
    id: "exception",
    title: "Exception & Risk Analysis",
    badge: "Risk",
    description: "Deep dive into financial exposure, quantity shortages, price variances, and resolution bottlenecks.",
    icon: TrendingDown,
    defaultPrompt: "Prioritize by financial exposure at risk and group exceptions by assigned department.",
  },
  {
    id: "supplier",
    title: "Supplier Performance",
    badge: "Vendor Mgmt",
    description: "Supplier scorecard with PO delivery rates, exception frequency, and total transactional volume.",
    icon: FileSpreadsheet,
    defaultPrompt: "Rank suppliers by transaction volume and highlight vendors with recurring price variances.",
  },
];

const PROMPT_SUGGESTIONS = [
  "Format as an executive briefing with high-level bullet points",
  "Highlight cases with missing delivery challans or invoices",
  "Focus on price variances exceeding standard tolerance",
  "Include a numbered list of immediate action items for Finance",
  "Group analysis by supplier with risk scores",
];

export function ReportGenerator() {
  const { toast } = useToast();
  const [reportType, setReportType] = useState<ReportType>("monthly");
  const [dateFrom, setDateFrom] = useState<string>("");
  const [dateTo, setDateTo] = useState<string>("");
  const [customInstructions, setCustomInstructions] = useState<string>("");

  const [generating, setGenerating] = useState<boolean>(false);
  const [exportingExcel, setExportingExcel] = useState<boolean>(false);
  const [excelStatusFilter, setExcelStatusFilter] = useState<"all" | "success" | "exception" | "open">("all");
  const [error, setError] = useState<string | null>(null);

  // Last generated report metadata (for re-opening if popup was blocked)
  const [lastReport, setLastReport] = useState<{
    id: string;
    type: ReportType;
    generatedAt: string;
    summary?: AiReportResponse["context_summary"];
  } | null>(null);

  // Quick Date Range Helpers
  const setRangePreset = (preset: "this-month" | "last-30" | "all") => {
    const now = new Date();
    if (preset === "this-month") {
      const first = new Date(now.getFullYear(), now.getMonth(), 1);
      setDateFrom(first.toISOString().split("T")[0]);
      setDateTo(now.toISOString().split("T")[0]);
    } else if (preset === "last-30") {
      const past = new Date();
      past.setDate(past.getDate() - 30);
      setDateFrom(past.toISOString().split("T")[0]);
      setDateTo(now.toISOString().split("T")[0]);
    } else {
      setDateFrom("");
      setDateTo("");
    }
  };

  const handleGenerate = async () => {
    setGenerating(true);
    setError(null);
    try {
      const res = await generateAiReport({
        report_type: reportType,
        date_from: dateFrom || undefined,
        date_to: dateTo || undefined,
        custom_instructions: customInstructions.trim() || undefined,
      });

      const reportId = `${Date.now()}`;
      const stored: StoredReport = {
        report_md: res.report_md,
        report_type: reportType,
        generated_at: res.generated_at,
        context_summary: res.context_summary,
      };
      localStorage.setItem(`recorda_report_${reportId}`, JSON.stringify(stored));

      setLastReport({
        id: reportId,
        type: reportType,
        generatedAt: res.generated_at,
        summary: res.context_summary,
      });

      const reportTitle =
        REPORT_TYPES.find((t) => t.id === reportType)?.title ?? "AI Report";

      toast({
        tone: "success",
        title: `${reportTitle} is ready`,
        description: "Opening report in a new page.",
      });

      window.open(`/reports/view?id=${reportId}`, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      setError(err?.detail || err?.message || "Failed to generate report. Please try again.");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="border-b border-line pb-5">
        <div className="flex items-center gap-2.5">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-accent/10 text-accent">
            <Sparkles className="h-4 w-4" />
          </span>
          <h1 className="font-display text-2xl font-semibold tracking-[-0.03em] text-ink">
            AI Financial Report Maker
          </h1>
        </div>
        <p className="mt-1.5 text-sm text-muted">
          All case, purchase order, exception, and vendor reconciliation data is aggregated directly in code,
          then analysed into an editable management report.
        </p>
      </div>

      {/* Main Grid Configuration */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left 2 Cols: Report Configuration */}
        <div className="space-y-6 lg:col-span-2">
          {/* 1. Report Type Picker */}
          <div>
            <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-muted">
              1. Choose Report Format
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {REPORT_TYPES.map((t) => {
                const Icon = t.icon;
                const isSelected = reportType === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setReportType(t.id);
                      if (!customInstructions) {
                        setCustomInstructions(t.defaultPrompt);
                      }
                    }}
                    className={cn(
                      "flex flex-col items-start gap-2 rounded-xl border p-4 text-left transition-all",
                      isSelected
                        ? "border-accent bg-accent/5 ring-1 ring-accent"
                        : "border-line bg-panel hover:border-line-strong hover:bg-panel-2"
                    )}
                  >
                    <div className="flex w-full items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span
                          className={cn(
                            "grid h-7 w-7 place-items-center rounded-md",
                            isSelected ? "bg-accent text-white" : "bg-panel-3 text-muted"
                          )}
                        >
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <span className="font-medium text-sm text-ink">{t.title}</span>
                      </div>
                      <span className="rounded-full bg-panel-3 px-2 py-0.5 text-[10px] font-medium text-faint">
                        {t.badge}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-muted">{t.description}</p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Date Range Picker */}
          <div>
            <div className="flex items-center justify-between">
              <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-muted">
                2. Target Period (Filter DB Context)
              </label>
              <div className="flex items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setRangePreset("this-month")}
                  className="rounded-md border border-line bg-panel px-2 py-1 text-muted hover:text-ink"
                >
                  This Month
                </button>
                <button
                  type="button"
                  onClick={() => setRangePreset("last-30")}
                  className="rounded-md border border-line bg-panel px-2 py-1 text-muted hover:text-ink"
                >
                  Last 30 Days
                </button>
                <button
                  type="button"
                  onClick={() => setRangePreset("all")}
                  className="rounded-md border border-line bg-panel px-2 py-1 text-muted hover:text-ink"
                >
                  All Time
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <span className="mb-1 block text-xs text-faint">From Date (inclusive)</span>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <span className="mb-1 block text-xs text-faint">To Date (inclusive)</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* 3. Custom Instructions / Template Tuning */}
          <div>
            <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-muted">
              3. Instructions / Custom Report Template
            </label>
            <textarea
              rows={3}
              value={customInstructions}
              onChange={(e) => setCustomInstructions(e.target.value)}
              placeholder="e.g., Focus on unresolved supplier shortages, recommend process improvements for Procurement, format with executive KPI summary..."
              className="w-full rounded-xl border border-line bg-panel p-3 text-sm text-ink placeholder:text-faint focus:border-accent focus:outline-none"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PROMPT_SUGGESTIONS.map((s, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setCustomInstructions((prev) => (prev ? `${prev}. ${s}` : s))}
                  className="rounded-full border border-line/80 bg-panel-2 px-2.5 py-0.5 text-[11px] text-muted transition hover:border-line-strong hover:text-ink"
                >
                  + {s}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right 1 Col: Process Info & Action Card */}
        <div className="flex flex-col justify-between rounded-2xl border border-line bg-panel p-5">
          <div className="space-y-4">
            <h3 className="font-display text-sm font-semibold tracking-tight text-ink">
              Data Pipeline Guarantee
            </h3>
            <ul className="space-y-3 text-xs text-muted">
              <li className="flex items-start gap-2">
                <FileCheck2 className="h-4 w-4 shrink-0 text-accent" />
                <span>
                  <strong>Zero AI queries:</strong> All data is fetched directly by backend SQL queries. The AI never queries the database.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Layers className="h-4 w-4 shrink-0 text-accent" />
                <span>
                  <strong>Pre-aggregated context:</strong> POs, 4-way matching statuses, discrepancies, and vendor stats are bundled into a verified context payload.
                </span>
              </li>
              <li className="flex items-start gap-2">
                <Edit3 className="h-4 w-4 shrink-0 text-accent" />
                <span>
                  <strong>Fully editable:</strong> The generated markdown report can be edited inline, fine-tuned, and exported.
                </span>
              </li>
            </ul>

            {error && (
              <div className="rounded-lg bg-danger-soft p-3 text-xs text-danger-ink">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertCircle className="h-3.5 w-3.5" />
                  Generation Failed
                </div>
                <p className="mt-1 text-danger-ink/90">{error}</p>
              </div>
            )}
          </div>

          <div className="mt-6 space-y-3 pt-4 border-t border-line">
            <button
              type="button"
              disabled={generating}
              onClick={handleGenerate}
              className={cn(
                "flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 font-medium text-sm text-white shadow-sm transition-all hover:bg-accent/90 disabled:opacity-50",
                generating && "animate-pulse"
              )}
            >
              {generating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Collecting Data & Generating...
                </>
              ) : (
                <>
                  <Wand2 className="h-4 w-4" />
                  Generate AI Report
                </>
              )}
            </button>

            <div className="rounded-xl border border-line bg-panel-2/60 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                  Corporate Excel Register
                </span>
                <select
                  aria-label="Cases status filter for Excel export"
                  value={excelStatusFilter}
                  onChange={(e) => setExcelStatusFilter(e.target.value as any)}
                  className="rounded-md border border-line bg-panel px-2 py-1 text-[11px] text-ink focus:border-accent focus:outline-none"
                >
                  <option value="all">All Cases</option>
                  <option value="success">Success (Matched/Closed)</option>
                  <option value="exception">Exceptions Only</option>
                  <option value="open">Open Only</option>
                </select>
              </div>
              <button
                type="button"
                disabled={exportingExcel}
                onClick={async () => {
                  setExportingExcel(true);
                  setError(null);
                  try {
                    const blob = await exportCasesExcel({
                      date_from: dateFrom || undefined,
                      date_to: dateTo || undefined,
                      status_filter: excelStatusFilter,
                    });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement("a");
                    a.href = url;
                    const tag = dateFrom ? dateFrom.slice(0, 7) : "all-time";
                    a.download = `recorda-cases-${tag}-${excelStatusFilter}.xlsx`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    URL.revokeObjectURL(url);
                    toast({
                      title: "Excel register downloaded",
                      description: `Saved recorda-cases-${tag}-${excelStatusFilter}.xlsx`,
                      tone: "success",
                    });
                  } catch (err: any) {
                    setError(err?.detail || err?.message || "Failed to export Excel sheet.");
                  } finally {
                    setExportingExcel(false);
                  }
                }}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-xs font-medium text-ink shadow-sm transition hover:bg-panel-3 disabled:opacity-50"
              >
                {exportingExcel ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Building .xlsx Workbook...
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5 text-accent" />
                    Export Cases to Excel (.xlsx)
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Ready Report Banner (opens in new page) */}
      {lastReport && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-accent/40 bg-accent/5 p-5 shadow-sm">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-accent text-white">
              <Check className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-ink">
                  {lastReport.type.toUpperCase()} Report is ready
                </span>
                <span className="text-xs text-faint">
                  Generated{" "}
                  {new Date(lastReport.generatedAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
              {lastReport.summary && (
                <p className="mt-0.5 text-xs text-muted">
                  {lastReport.summary.cases_analyzed} cases · {lastReport.summary.pos_analyzed} POs ·{" "}
                  {lastReport.summary.exceptions_analyzed} exceptions
                </p>
              )}
            </div>
          </div>

          <Link
            href={`/reports/view?id=${lastReport.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-accent/90"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Open Report in New Page
          </Link>
        </div>
      )}
    </div>
  );
}
