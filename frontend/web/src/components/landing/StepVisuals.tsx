import { Check, Lock, X } from "lucide-react";
import { cn } from "@/lib/cn";

const tag = "mono-num inline-flex h-6 min-w-[2.6rem] items-center justify-center rounded-md border border-line bg-panel-2 px-1.5 text-[11px] font-semibold text-muted";
const Row = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <div className={cn("flex items-center gap-3 rounded-lg border border-line bg-panel px-3.5 py-2.5 text-sm", className)}>{children}</div>
);

export function UploadVisual() {
  const files: [string, string, string][] = [
    ["PO", "PO-1048.pdf", "212 KB"],
    ["DC", "DC-7731.jpg", "1.4 MB"],
    ["GRN", "GRN-3302.pdf", "188 KB"],
    ["INV", "INV-2291.pdf", "304 KB"],
  ];
  return (
    <div className="space-y-2">
      <div className="rounded-lg border border-dashed border-line-strong px-4 py-3 text-center text-sm text-muted">Drop originals here, or send them in by email</div>
      {files.map(([k, name, size]) => (
        <Row key={name}>
          <span className={tag}>{k}</span>
          <span className="mono-num min-w-0 flex-1 whitespace-nowrap text-[13px]">{name}</span>
          <span className="mono-num hidden text-xs text-faint sm:inline">{size}</span>
          <span className="inline-flex items-center gap-1 text-xs text-ok-ink"><Lock className="h-3 w-3" aria-hidden="true" />Kept</span>
        </Row>
      ))}
    </div>
  );
}

export function ReadVisual() {
  const fields: [string, string, number][] = [
    ["Supplier", "Northgate Packaging", 99],
    ["Invoice no.", "INV-2291", 99],
    ["Quantity", "500", 97],
    ["Unit price", "$12.40", 96],
    ["Delivery date", "14 Mar", 71],
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-[0.8fr_1.2fr]">
      <div className="hidden space-y-2 rounded-lg border border-line bg-panel p-4 sm:block" aria-hidden="true">
        <div className="mono-num text-[11px] font-semibold text-muted">INVOICE</div>
        {[70, 48, 100, 86, 100, 62, 90].map((w, i) => (
          <div key={i} className={cn("h-2 rounded-full", i === 2 || i === 4 ? "bg-accent/30 ring-1 ring-accent/50" : "bg-panel-3")} style={{ width: `${w}%` }} />
        ))}
      </div>
      <div className="space-y-2">
        {fields.map(([label, value, conf]) => (
          <div key={label} className={cn("rounded-lg border bg-panel px-3.5 py-2.5", conf < 80 ? "border-warn/60" : "border-line")}>
            <div className="flex items-center justify-between text-xs text-muted">
              <span>{label}</span>
              <span className={cn("mono-num", conf < 80 && "font-semibold text-warn-ink")}>{conf}%{conf < 80 ? " · check" : ""}</span>
            </div>
            <div className="mono-num mt-0.5 text-sm font-medium">{value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function VerifyVisual() {
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-line bg-panel p-4">
        <p className="m-0 text-xs text-muted">Quantity received · GRN-3302</p>
        <div className="mt-3 flex items-center gap-3">
          <span className="mono-num text-lg text-faint line-through">406</span>
          <span className="text-faint" aria-hidden="true">→</span>
          <span className="mono-num rounded-md border border-accent bg-accent-soft px-3 py-1 text-lg font-semibold text-accent-ink">460</span>
        </div>
      </div>
      <Row className="justify-between"><span className="text-muted">Read by AI</span><span className="mono-num text-[13px]">406 · 71%</span></Row>
      <Row className="justify-between"><span className="text-muted">Corrected by Stores</span><span className="mono-num text-[13px]">460</span></Row>
      <p className="m-0 px-1 text-[13px] text-muted">The AI value stays in the history. Only the confirmed figure goes forward.</p>
    </div>
  );
}

export function MatchVisual() {
  const kids: [string, string, string][] = [
    ["DC", "DC-7731", "300 units"],
    ["DC", "DC-7740", "200 units"],
    ["GRN", "GRN-3302", "460 units"],
    ["INV", "INV-2291", "500 units"],
  ];
  return (
    <div>
      <Row className="border-accent/50 bg-accent-soft"><span className={tag}>PO</span><span className="mono-num flex-1 text-[13px] font-medium">PO-1048</span><span className="text-xs text-muted">500 ordered</span></Row>
      <div className="ml-5 mt-0 space-y-2 border-l border-line-strong py-3 pl-5">
        {kids.map(([k, ref, qty]) => (
          <Row key={ref} className="relative before:absolute before:-left-5 before:top-1/2 before:h-px before:w-5 before:bg-line-strong">
            <span className={tag}>{k}</span>
            <span className="mono-num flex-1 text-[13px]">{ref}</span>
            <span className="text-xs text-muted">{qty}</span>
          </Row>
        ))}
      </div>
      <p className="m-0 px-1 text-[13px] text-muted">Split delivery: 300 + 200 dispatched against one order.</p>
    </div>
  );
}

export function ReconcileVisual() {
  const rules: [string, string, boolean][] = [
    ["Quantity", "PO 500 · GRN 460 · INV 500", false],
    ["Unit price", "$12.40 on all four", true],
    ["References", "All point to PO-1048", true],
    ["Duplicate invoice", "None found", true],
  ];
  return (
    <div className="space-y-2">
      {rules.map(([name, detail, ok]) => (
        <Row key={name} className={cn(!ok && "border-danger shadow-[0_0_0_3px_rgb(var(--danger)/0.12)]")}>
          <span className={cn("grid h-5 w-5 shrink-0 place-items-center rounded-full", ok ? "bg-ok-soft text-ok-ink" : "bg-danger-soft text-danger-ink")}>
            {ok ? <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" /> : <X className="h-3 w-3" strokeWidth={3} aria-hidden="true" />}
          </span>
          <span className="w-32 shrink-0 font-medium">{name}</span>
          <span className="mono-num flex-1 text-[13px] text-muted">{detail}</span>
        </Row>
      ))}
      <p className="m-0 px-1 pt-1 text-[13px] text-danger-ink">Short by 40 units. $496.00 at risk.</p>
    </div>
  );
}

export function ResolveVisual() {
  const events: [string, string, boolean][] = [
    ["Exception opened", "Quantity rule · PO-1048", true],
    ["Evidence attached", "GRN-3302 and INV-2291", true],
    ["Credit note requested", "Sent to Northgate Packaging", true],
    ["Closed", "Credit note CN-0412 received", false],
  ];
  return (
    <div>
      <ol className="m-0 list-none space-y-0 p-0">
        {events.map(([title, detail, plain], i) => (
          <li key={title} className="relative flex gap-4 pb-5 last:pb-0">
            {i < events.length - 1 && <span className="absolute left-[9px] top-5 h-full w-px bg-line-strong" aria-hidden="true" />}
            <span className={cn("relative z-10 mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full border", plain ? "border-line-strong bg-panel" : "border-ok bg-ok text-white")}>
              {!plain && <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" />}
            </span>
            <div>
              <p className="m-0 text-sm font-medium">{title}</p>
              <p className="mono-num m-0 text-[13px] text-muted">{detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}

export { ReportExportVisual } from "./ReportExportVisual";
