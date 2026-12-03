"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  FileText,
  Inbox,
  LayoutDashboard,
  Loader2,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";

import { searchWorkspace } from "@/lib/api";
import { cn } from "@/lib/cn";
import type { SearchResult } from "@/lib/types";
import { Badge } from "./ui";

const QUICK_LINKS = [
  {
    label: "Control room",
    description: "Exposure, queue health and classifier state",
    href: "/",
    icon: LayoutDashboard,
  },
  {
    label: "Document hub",
    description: "Find POs, challans, GRNs and invoices",
    href: "/documents",
    icon: FileText,
  },
  {
    label: "Review queue",
    description: "Documents waiting for a human decision",
    href: "/documents?status=INGESTED",
    icon: Inbox,
  },
  {
    label: "Exception inbox",
    description: "Every persisted reconciliation case",
    href: "/exceptions",
    icon: ShieldAlert,
  },
  {
    label: "Critical exposure",
    description: "Open critical cases, largest first",
    href: "/exceptions?severity=CRITICAL",
    icon: AlertTriangle,
  },
];

interface ResultRow {
  key: string;
  title: string;
  subtitle: string;
  href: string;
  icon: typeof FileText;
  meta: string;
  danger?: boolean;
}

export function CommandPalette({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState(0);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setResult(null);
    setFailed(false);
    setSelected(0);
    const timer = window.setTimeout(() => input.current?.focus(), 30);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const term = query.trim();
    if (term.length < 2) {
      setResult(null);
      setLoading(false);
      setFailed(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    const timer = window.setTimeout(() => {
      searchWorkspace(term)
        .then((data) => {
          if (cancelled) return;
          setResult(data);
          setSelected(0);
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, open]);

  if (!open) return null;

  const rows: ResultRow[] =
    query.trim().length < 2
      ? QUICK_LINKS.map((link) => ({
          key: link.href,
          title: link.label,
          subtitle: link.description,
          href: link.href,
          icon: link.icon,
          meta: "Go",
        }))
      : [
          ...(result?.exceptions ?? []).map((exception) => ({
            key: `e-${exception.id}`,
            title: exception.title,
            subtitle: exception.subtitle,
            href: `/exceptions/${exception.id}`,
            icon: ShieldAlert,
            meta: exception.status,
            danger: exception.severity === "CRITICAL",
          })),
          ...(result?.documents ?? []).map((document) => ({
            key: `d-${document.id}`,
            title: document.title,
            subtitle: document.subtitle,
            href: `/documents/${document.id}/review`,
            icon: FileText,
            meta: document.status,
          })),
        ];

  const go = (href: string) => {
    onClose();
    router.push(href);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((current) => (rows.length ? (current + 1) % rows.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((current) => (rows.length ? (current - 1 + rows.length) % rows.length : 0));
    } else if (event.key === "Enter" && rows[selected]) {
      event.preventDefault();
      go(rows[selected].href);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  const noResults =
    query.trim().length >= 2 &&
    !loading &&
    !failed &&
    result !== null &&
    result.exceptions.length === 0 &&
    result.documents.length === 0;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center px-4 pt-[11vh]"
      role="dialog"
      aria-modal="true"
      aria-label="Search Recorda"
    >
      <button
        type="button"
        aria-label="Close search"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-[rgb(var(--ink)/0.42)] backdrop-blur-[3px]"
      />

      <div className="card animate-pop relative w-full max-w-[660px] overflow-hidden shadow-pop">
        <div className="flex items-center gap-3 border-b border-line px-4 py-3.5">
          <Search className="h-4.5 w-4.5 shrink-0 text-faint" />
          <input
            ref={input}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Search cases, suppliers, PO numbers, documents..."
            className="h-7 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-faint"
            aria-label="Search"
            autoComplete="off"
            spellCheck={false}
          />
          {loading ? <Loader2 className="h-4 w-4 animate-spin text-faint" /> : null}
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                input.current?.focus();
              }}
              className="rounded-md p-1 text-faint hover:bg-panel-2 hover:text-ink"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="kbd hidden sm:inline-flex"
            aria-label="Close"
          >
            ESC
          </button>
        </div>

        <div className="max-h-[min(26rem,52vh)] overflow-y-auto p-2">
          {query.trim().length < 2 ? (
            <p className="px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
              Quick navigation
            </p>
          ) : null}

          {loading && rows.length === 0 ? (
            <div className="space-y-1.5 p-1">
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex items-center gap-3 rounded-lg px-2 py-2.5">
                  <span className="skeleton h-8 w-8 rounded-lg" />
                  <div className="flex-1 space-y-1.5">
                    <span className="skeleton block h-3 w-1/3" />
                    <span className="skeleton block h-2.5 w-2/3" />
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {failed ? (
            <div className="px-3 py-8 text-center">
              <p className="text-sm font-medium text-ink">Search is unavailable</p>
              <p className="mt-1 text-xs text-muted">The API did not respond. Try again in a moment.</p>
            </div>
          ) : null}

          {noResults ? (
            <div className="px-3 py-8 text-center">
              <p className="text-sm font-medium text-ink">No matches for "{query.trim()}"</p>
              <p className="mt-1 text-xs text-muted">
                Try a supplier name, PO reference, or the short case ID.
              </p>
            </div>
          ) : null}

          {query.trim().length >= 2 && result && result.exceptions.length > 0 ? (
            <p className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
              Exception cases
            </p>
          ) : null}

          {rows.map((row, index) => {
            const Icon = row.icon;
            const isQuick = query.trim().length < 2;
            const showDocumentHeading =
              !isQuick &&
              result &&
              result.documents.length > 0 &&
              index === result.exceptions.length;
            return (
              <div key={row.key}>
                {showDocumentHeading ? (
                  <p className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-faint">
                    Documents
                  </p>
                ) : null}
                <button
                  type="button"
                  onMouseEnter={() => setSelected(index)}
                  onClick={() => go(row.href)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition",
                    selected === index ? "bg-accent-soft/70" : "hover:bg-panel-2"
                  )}
                >
                  <span
                    className={cn(
                      "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border",
                      row.danger
                        ? "border-danger/20 bg-danger-soft text-danger"
                        : "border-line bg-panel text-muted"
                    )}
                  >
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-ink">
                      {row.title}
                    </span>
                    <span className="mt-0.5 block truncate text-[11px] text-muted">
                      {row.subtitle}
                    </span>
                  </span>
                  {isQuick ? (
                    <ArrowRight className="h-3.5 w-3.5 text-faint" />
                  ) : (
                    <Badge tone={row.danger ? "danger" : "neutral"}>
                      {row.meta.replace(/_/g, " ")}
                    </Badge>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between border-t border-line bg-panel-2/60 px-3.5 py-2 text-[10px] text-faint">
          <span className="flex items-center gap-2">
            <span className="kbd">Up</span>
            <span className="kbd">Down</span>
            to move
            <span className="kbd ml-1">Enter</span>
            to open
          </span>
          <span className="flex items-center gap-1.5">
            <Search className="h-3 w-3" />
            Search every persisted record
          </span>
        </div>
      </div>
    </div>
  );
}
