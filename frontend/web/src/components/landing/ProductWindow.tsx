"use client";
import { Loader2 } from "lucide-react";
import { Badge, EvidenceChip } from "@/components/ui";
import type { EvidenceChecklist } from "@/lib/domain";
import { cn } from "@/lib/cn";
import { useScrollProgress } from "./useScrollProgress";

type Tone = "ok" | "danger" | "warn";
type Row = {
  po: string;
  supplier: string;
  evidence: EvidenceChecklist;
  status: { label: string; tone: Tone };
  note: string;
  cents?: number;
};

const all = { po: "present", dc: "present", grn: "present", invoice: "present" } as EvidenceChecklist;

const ROWS: Row[] = [
  { po: "PO-1048", supplier: "Northgate Packaging", evidence: all, status: { label: "Exception", tone: "danger" }, note: "40 units billed, never accepted", cents: 49600 },
  { po: "PO-1051", supplier: "Halvorsen Steel", evidence: all, status: { label: "Matched", tone: "ok" }, note: "All four documents agree" },
  { po: "PO-1053", supplier: "Meridian Textiles", evidence: { ...all, grn: "missing" } as EvidenceChecklist, status: { label: "Waiting", tone: "warn" }, note: "Goods receipt not yet uploaded" },
  { po: "PO-1057", supplier: "Cobalt Logistics", evidence: all, status: { label: "Exception", tone: "danger" }, note: "Invoice price above order price", cents: 35000 },
];

const money = (c: number) => (c / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const ease = (t: number) => 1 - (1 - t) ** 3;
const clamp = (v: number) => Math.min(1, Math.max(0, v));

/**
 * The window settles flat as it scrolls into view, and each trail is
 * reconciled in turn: a pending row flips to its verdict and the at-risk
 * amount counts up. Everything is driven by scroll position.
 */
export default function ProductWindow() {
  const [ref, p] = useScrollProgress<HTMLElement>(1, 0.25);
  const e = ease(p);
  const done = ROWS.filter((_, i) => p >= 0.3 + i * 0.17).length;
  const risk = ROWS.reduce((sum, r, i) => sum + (r.cents ? Math.round(r.cents * ease(clamp((p - (0.3 + i * 0.17)) / 0.2))) : 0), 0);

  return (
    <figure ref={ref} className="m-0 [perspective:1600px]">
      <div
        className="origin-top overflow-hidden rounded-2xl border border-line bg-panel shadow-pop will-change-transform"
        style={{ transform: `rotateX(${(1 - e) * 12}deg) translateY(${(1 - e) * 28}px) scale(${0.965 + 0.035 * e})` }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
          <p className="m-0 font-display text-[0.95rem] font-semibold tracking-[-0.02em]">Record trails</p>
          <p className="m-0 flex items-center gap-2 text-[13px] text-muted" aria-live="off">
            {done < ROWS.length ? <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" aria-hidden="true" /> : <span className="h-2 w-2 rounded-full bg-ok" aria-hidden="true" />}
            <span className="mono-num">{done} of {ROWS.length}</span> reconciled
          </p>
        </div>
        <ul className="m-0 list-none divide-y divide-line p-0">
          {ROWS.map((r, i) => {
            const on = p >= 0.3 + i * 0.17;
            const part = ease(clamp((p - (0.3 + i * 0.17)) / 0.2));
            return (
              <li
                key={r.po}
                className="grid min-h-[4.25rem] grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 sm:grid-cols-[6.5rem_1.3fr_1.2fr_8.5rem_5.5rem] sm:px-5"
              >
                <span className="mono-num text-[13px] font-medium">{r.po}</span>
                <span className="order-3 col-span-2 text-sm text-muted sm:order-none sm:col-span-1">
                  <span className="block font-medium text-ink">{r.supplier}</span>
                  <span className={cn("hidden transition-opacity duration-300 sm:block", on ? "opacity-100" : "opacity-40")}>
                    {on ? r.note : "Comparing quantities, prices and references"}
                  </span>
                </span>
                <span className="hidden items-center gap-1 sm:flex">
                  {(["po", "dc", "grn", "invoice"] as const).map((k) => (
                    <EvidenceChip key={k} kind={k} state={r.evidence[k]} />
                  ))}
                </span>
                <span className="justify-self-end sm:justify-self-start">
                  {on ? (
                    <Badge key="done" tone={r.status.tone} dot className="animate-count-in">{r.status.label}</Badge>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-line-strong px-2.5 py-1 text-[11px] font-medium text-faint">
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Reconciling
                    </span>
                  )}
                </span>
                <span className="mono-num hidden text-right text-sm font-medium text-danger-ink sm:block">
                  {r.cents && on ? money(Math.round(r.cents * part)) : ""}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="flex items-center justify-between border-t border-line bg-panel-2 px-4 py-3 text-[13px] sm:px-5">
          <span className="text-muted">Needs attention</span>
          <span className="mono-num font-medium text-danger-ink">{risk > 0 ? `${money(risk)} at risk` : "Calculating"}</span>
        </div>
      </div>
      <figcaption className="mt-3 text-center text-[13px] text-faint">Sample data. Amounts use exact cents.</figcaption>
    </figure>
  );
}
