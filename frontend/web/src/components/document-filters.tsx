"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Search, X } from "lucide-react";

import { cn } from "@/lib/cn";

const TYPES = [
  { value: "", label: "All types" },
  { value: "PURCHASE_ORDER", label: "Purchase orders" },
  { value: "DELIVERY_CHALLAN", label: "Challans" },
  { value: "GOODS_RECEIPT_NOTE", label: "GRNs" },
  { value: "SUPPLIER_INVOICE", label: "Invoices" },
];

const STATUSES = [
  { value: "", label: "Any status" },
  { value: "INGESTED", label: "Awaiting review" },
  { value: "VERIFIED", label: "Verified" },
  { value: "REJECTED", label: "Rejected" },
];

export function DocumentFilters({
  initialQ,
  initialStatus,
  initialType,
  counts,
}: {
  initialQ: string;
  initialStatus: string;
  initialType: string;
  counts: Record<string, number>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [query, setQuery] = useState(initialQ);
  const [status, setStatus] = useState(initialStatus);
  const [type, setType] = useState(initialType);
  const firstRender = useRef(true);

  useEffect(() => {
    setQuery(initialQ);
    setStatus(initialStatus);
    setType(initialType);
  }, [initialQ, initialStatus, initialType]);

  const navigate = (next: { q?: string; status?: string; type?: string }) => {
    const params = new URLSearchParams();
    const q = next.q ?? query;
    const s = next.status ?? status;
    const t = next.type ?? type;
    if (q.trim()) params.set("q", q.trim());
    if (s) params.set("status", s);
    if (t) params.set("type", t);
    const suffix = params.toString();
    router.push(`${pathname}${suffix ? `?${suffix}` : ""}`, { scroll: false });
  };

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const timer = window.setTimeout(() => navigate({ q: query }), 280);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const reset = () => {
    setQuery("");
    setStatus("");
    setType("");
    router.push(pathname, { scroll: false });
  };

  const hasFilters = Boolean(query || status || type);

  return (
    <div className="card p-3">
      <div className="flex flex-col gap-2.5 xl:flex-row xl:items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") navigate({ q: query });
              if (event.key === "Escape") setQuery("");
            }}
            placeholder="Search document number, PO reference or file name..."
            className="input pl-9 pr-8"
            aria-label="Search documents"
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
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-line bg-panel-2/60 p-1">
            {TYPES.map((option) => {
              const active = type === option.value;
              return (
                <button
                  key={option.value || "all"}
                  type="button"
                  onClick={() => {
                    setType(option.value);
                    navigate({ type: option.value });
                  }}
                  className={cn(
                    "rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition",
                    active
                      ? "bg-panel text-ink shadow-sm"
                      : "text-muted hover:text-ink"
                  )}
                >
                  {option.label}
                  {option.value && counts[option.value] ? (
                    <span className="mono-num ml-1 text-[10px] text-faint">
                      {counts[option.value]}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="select-wrap w-[150px]">
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value);
                navigate({ status: event.target.value });
              }}
              className="select w-full"
              aria-label="Filter by status"
            >
              {STATUSES.map((option) => (
                <option key={option.value || "any"} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          {hasFilters ? (
            <button type="button" onClick={reset} className="btn btn-ghost btn-sm">
              <X className="h-3.5 w-3.5" />
              Reset
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
