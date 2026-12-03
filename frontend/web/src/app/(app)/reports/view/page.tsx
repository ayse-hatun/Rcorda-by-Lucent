"use client";

import { useEffect, useState } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { Suspense } from "react";
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  FileDown,
  Loader2,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { exportAiReportPdf } from "@/lib/api";
import { cn } from "@/lib/cn";

// ── Markdown Renderer (copy of the same renderer used in report-generator) ──

function formatInlineMarkdown(text: string) {
  const parts = text.split(/(\*\*.*?\*\*|`.*?`)/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={index} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={index} className="rounded bg-panel-3 px-1 py-0.5 font-mono text-xs text-accent">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

function MarkdownViewer({ markdown }: { markdown: string }) {
  const lines = markdown.split("\n");
  const renderedElements: JSX.Element[] = [];
  let tableRows: string[][] = [];
  let inTable = false;
  let inCodeBlock = false;
  let codeBuffer: string[] = [];

  const flushTable = (key: string) => {
    if (tableRows.length === 0) return null;
    const [header, , ...body] = tableRows;
    const element = (
      <div key={key} className="my-4 overflow-x-auto rounded-xl border border-line bg-panel-2/50 shadow-sm">
        <table className="w-full border-collapse text-left text-sm">
          {header && (
            <thead>
              <tr className="border-b border-line bg-panel-3/80">
                {header.map((col, idx) => (
                  <th key={idx} className="px-4 py-2.5 font-semibold text-ink">
                    {col.trim()}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody className="divide-y divide-line/60">
            {body.map((row, rIdx) => (
              <tr key={rIdx} className="hover:bg-panel-3/40 transition-colors">
                {row.map((cell, cIdx) => (
                  <td key={cIdx} className="px-4 py-2 text-ink/90">
                    {cell.trim()}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
    tableRows = [];
    inTable = false;
    return element;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.trim().startsWith("```")) {
      if (inCodeBlock) {
        renderedElements.push(
          <pre key={`code-${i}`} className="my-3 overflow-x-auto rounded-lg bg-panel-3 p-3 font-mono text-xs text-ink">
            {codeBuffer.join("\n")}
          </pre>
        );
        codeBuffer = [];
        inCodeBlock = false;
      } else {
        if (inTable) {
          const t = flushTable(`table-${i}`);
          if (t) renderedElements.push(t);
        }
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeBuffer.push(line);
      continue;
    }

    if (line.trim().startsWith("|") && line.trim().endsWith("|")) {
      inTable = true;
      const cells = line.trim().slice(1, -1).split("|");
      tableRows.push(cells);
      continue;
    } else if (inTable) {
      const t = flushTable(`table-${i}`);
      if (t) renderedElements.push(t);
    }

    if (line.startsWith("# ")) {
      renderedElements.push(
        <h1 key={i} className="mb-4 mt-6 border-b border-line pb-3 font-display text-2xl font-bold tracking-tight text-ink">
          {line.replace("# ", "")}
        </h1>
      );
    } else if (line.startsWith("## ")) {
      renderedElements.push(
        <h2 key={i} className="mb-3 mt-6 flex items-center gap-2 font-display text-lg font-semibold tracking-tight text-ink">
          <span className="h-4 w-1 rounded-full bg-accent" />
          {line.replace("## ", "")}
        </h2>
      );
    } else if (line.startsWith("### ")) {
      renderedElements.push(
        <h3 key={i} className="mb-2 mt-4 text-base font-semibold text-ink">
          {line.replace("### ", "")}
        </h3>
      );
    } else if (line.startsWith("> ")) {
      renderedElements.push(
        <div key={i} className="my-3 rounded-lg border-l-4 border-accent bg-accent/10 px-4 py-2.5 text-sm italic text-ink">
          {line.replace("> ", "")}
        </div>
      );
    } else if (line.startsWith("- ") || line.startsWith("* ")) {
      renderedElements.push(
        <li key={i} className="ml-4 list-disc text-sm leading-relaxed text-ink/90">
          {formatInlineMarkdown(line.substring(2))}
        </li>
      );
    } else if (/^\d+\.\s/.test(line)) {
      renderedElements.push(
        <li key={i} className="ml-4 list-decimal text-sm leading-relaxed text-ink/90">
          {formatInlineMarkdown(line.replace(/^\d+\.\s/, ""))}
        </li>
      );
    } else if (line.trim() === "---" || line.trim() === "***") {
      renderedElements.push(<hr key={i} className="my-5 border-line" />);
    } else if (line.trim() === "") {
      renderedElements.push(<div key={i} className="h-2" />);
    } else {
      renderedElements.push(
        <p key={i} className="text-sm leading-relaxed text-ink/90">
          {formatInlineMarkdown(line)}
        </p>
      );
    }
  }

  if (inTable) {
    const t = flushTable("table-end");
    if (t) renderedElements.push(t);
  }

  return <div className="space-y-1.5">{renderedElements}</div>;
}

// ── Storage key helpers ──

export interface StoredReport {
  report_md: string;
  report_type: string;
  generated_at: string;
  context_summary?: {
    cases_analyzed: number;
    pos_analyzed: number;
    exceptions_analyzed: number;
  };
}

function ReportViewInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const id = searchParams.get("id");

  const [report, setReport] = useState<StoredReport | null>(null);
  const [editableMarkdown, setEditableMarkdown] = useState("");
  const [mode, setMode] = useState<"preview" | "edit">("preview");
  const [copied, setCopied] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    if (!id) {
      setNotFound(true);
      return;
    }
    try {
      const raw = localStorage.getItem(`recorda_report_${id}`);
      if (!raw) {
        setNotFound(true);
        return;
      }
      const stored: StoredReport = JSON.parse(raw);
      setReport(stored);
      setEditableMarkdown(stored.report_md);
    } catch {
      setNotFound(true);
    }
  }, [id]);

  const handleCopy = () => {
    if (!editableMarkdown) return;
    navigator.clipboard.writeText(editableMarkdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleDownload = () => {
    if (!editableMarkdown || !report) return;
    const blob = new Blob([editableMarkdown], { type: "text/markdown;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute(
      "download",
      `recorda-${report.report_type}-report-${new Date(report.generated_at).toISOString().split("T")[0]}.md`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleDownloadPdf = async () => {
    if (!editableMarkdown || !report || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const blob = await exportAiReportPdf({
        report_md: editableMarkdown,
        report_type: report.report_type,
        generated_at: report.generated_at,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const dateStr = new Date(report.generated_at).toISOString().split("T")[0];
      link.setAttribute("download", `recorda-${report.report_type}-report-${dateStr}.pdf`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (notFound) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-32 text-center">
        <div className="grid h-14 w-14 place-items-center rounded-2xl bg-panel-3">
          <Sparkles className="h-6 w-6 text-muted" />
        </div>
        <p className="text-sm text-muted">Report not found or has expired.</p>
        <Link
          href="/reports"
          className="flex items-center gap-1.5 rounded-lg border border-line bg-panel px-4 py-2 text-sm font-medium text-ink hover:bg-panel-2"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Reports
        </Link>
      </div>
    );
  }

  if (!report) {
    return (
      <div className="flex items-center justify-center py-32">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent" />
      </div>
    );
  }

  const generatedTime = new Date(report.generated_at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  const generatedDate = new Date(report.generated_at).toLocaleDateString([], {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  return (
    <div className="mx-auto max-w-[1080px] space-y-6 pb-16 print:max-w-none print:space-y-0 print:pb-0">
      {/* Top bar (hidden when printing) */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4 pt-2 print:hidden">
        <div className="flex items-center gap-3">
          <Link
            href="/reports"
            className="flex items-center gap-1.5 rounded-lg border border-line bg-panel px-3 py-1.5 text-xs font-medium text-muted hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Reports
          </Link>
          <div className="flex items-center gap-2">
            <span className="rounded-md bg-panel-3 px-2 py-1 text-xs font-semibold text-muted">
              {report.report_type.toUpperCase()} REPORT
            </span>
            <span className="text-xs text-faint">
              Generated {generatedTime} · {generatedDate}
            </span>
            {report.context_summary && (
              <div className="hidden sm:flex items-center gap-2 text-xs text-muted">
                <span>·</span>
                <span>{report.context_summary.cases_analyzed} cases</span>
                <span>·</span>
                <span>{report.context_summary.pos_analyzed} POs</span>
                <span>·</span>
                <span>{report.context_summary.exceptions_analyzed} exceptions</span>
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* Preview / Edit Toggle */}
          <div className="flex rounded-lg border border-line bg-panel-2 p-0.5">
            <button
              type="button"
              onClick={() => setMode("preview")}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition",
                mode === "preview" ? "bg-panel text-ink shadow-sm" : "text-muted hover:text-ink"
              )}
            >
              <Eye className="h-3.5 w-3.5" />
              Preview
            </button>
            <button
              type="button"
              onClick={() => setMode("edit")}
              className={cn(
                "flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition",
                mode === "edit" ? "bg-panel text-ink shadow-sm" : "text-muted hover:text-ink"
              )}
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit Markdown
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1 rounded-lg border border-line bg-panel px-3 py-1 text-xs font-medium text-muted hover:text-ink"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-accent" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>

          <button
            type="button"
            onClick={handleDownload}
            className="flex items-center gap-1 rounded-lg border border-line bg-panel px-3 py-1 text-xs font-medium text-muted hover:text-ink"
          >
            <Download className="h-3.5 w-3.5" />
            Export .md
          </button>

          <button
            type="button"
            disabled={downloadingPdf}
            onClick={handleDownloadPdf}
            className="flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1 text-xs font-medium text-white shadow-sm hover:bg-accent/90 disabled:opacity-50"
          >
            {downloadingPdf ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileDown className="h-3.5 w-3.5" />
            )}
            {downloadingPdf ? "Building PDF..." : "Download PDF"}
          </button>
        </div>
      </div>

      {/* Report Body */}
      <div className="rounded-2xl border border-line bg-panel p-6 shadow-sm print:rounded-none print:border-0 print:bg-white print:p-0 print:shadow-none">
        {mode === "edit" ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-faint">
              <span>Markdown Editor (Live edit the report content below)</span>
              <span>
                {editableMarkdown.length} characters ·{" "}
                {editableMarkdown.split(/\s+/).filter(Boolean).length} words
              </span>
            </div>
            <textarea
              rows={32}
              value={editableMarkdown}
              onChange={(e) => setEditableMarkdown(e.target.value)}
              className="w-full rounded-xl border border-line bg-panel-2/60 p-4 font-mono text-xs leading-relaxed text-ink focus:border-accent focus:outline-none"
            />
          </div>
        ) : (
          <div className="prose max-w-none rounded-xl bg-panel-2/30 p-6 print:rounded-none print:bg-white print:p-0">
            <MarkdownViewer markdown={editableMarkdown} />
          </div>
        )}
      </div>
    </div>
  );
}

export default function ReportViewPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-32">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-line border-t-accent" />
        </div>
      }
    >
      <ReportViewInner />
    </Suspense>
  );
}
