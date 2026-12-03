import type { LucideIcon } from "lucide-react";
import { AlertTriangle, Check, Minus, X } from "lucide-react";

import { cn } from "@/lib/cn";
import {
  caseStatusMeta,
  claimStatusMeta,
  documentStatusMeta,
  documentTypeMeta,
  exceptionStatusMeta,
  severityMeta,
  type EvidenceChecklist,
  type EvidenceState,
  verificationStatusMeta,
} from "@/lib/domain";
import type { DocumentType } from "@/lib/types";

export type BadgeTone = "neutral" | "accent" | "ok" | "warn" | "danger" | "info";

export function Badge({
  tone = "neutral",
  children,
  className,
  dot = false,
}: {
  tone?: BadgeTone;
  children: React.ReactNode;
  className?: string;
  dot?: boolean;
}) {
  return (
    <span className={cn("badge", `badge-${tone}`, className)}>
      {dot ? <span className="h-1.5 w-1.5 rounded-full bg-current opacity-80" /> : null}
      {children}
    </span>
  );
}

export function ExceptionStatusBadge({ status }: { status: string }) {
  const meta = exceptionStatusMeta(status);
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

export function DocumentStatusBadge({ status }: { status: string }) {
  const meta = documentStatusMeta(status);
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

export function VerificationStatusBadge({ status }: { status: string }) {
  const meta = verificationStatusMeta(status);
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

export function CaseStatusBadge({ status }: { status: string }) {
  const meta = caseStatusMeta(status);
  return (
    <Badge tone={meta.tone} dot>
      {meta.label}
    </Badge>
  );
}

export function ClaimStatusBadge({ status }: { status: string }) {
  const meta = claimStatusMeta(status);
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

export function SeverityBadge({ severity }: { severity: string }) {
  const meta = severityMeta(severity);
  return (
    <Badge tone={meta.tone} dot>
      {meta.label}
    </Badge>
  );
}

export function DocumentTypeChip({
  type,
  short = false,
}: {
  type: DocumentType | string;
  short?: boolean;
}) {
  const meta = documentTypeMeta(type);
  return <Badge tone={meta.tone}>{short ? meta.short : meta.label}</Badge>;
}

const EVIDENCE_LABELS: Record<keyof EvidenceChecklist, string> = {
  po: "PO",
  dc: "DC",
  grn: "GRN",
  invoice: "INV",
};

const EVIDENCE_TITLES: Record<keyof EvidenceChecklist, string> = {
  po: "Purchase order",
  dc: "Delivery challan",
  grn: "Goods receipt note",
  invoice: "Supplier invoice",
};

const EVIDENCE_ORDER: Array<keyof EvidenceChecklist> = ["po", "dc", "grn", "invoice"];

export function EvidenceChip({
  kind,
  state,
}: {
  kind: keyof EvidenceChecklist;
  state: EvidenceState;
}) {
  return (
    <span
      title={`${EVIDENCE_TITLES[kind]}  |  ${state}`}
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-1 font-mono text-[10.5px] font-semibold leading-none tracking-wide",
        state === "present" && "border-line bg-panel-2 text-muted",
        state === "missing" && "border-danger/25 bg-danger-soft text-danger-ink",
        state === "unknown" && "border-dashed border-line bg-transparent text-faint"
      )}
    >
      {EVIDENCE_LABELS[kind]}
      {state === "present" ? <Check className="h-3 w-3" /> : null}
      {state === "missing" ? <X className="h-3 w-3" /> : null}
      {state === "unknown" ? <Minus className="h-3 w-3" /> : null}
    </span>
  );
}

export function EvidenceStrip({ evidence }: { evidence: EvidenceChecklist }) {
  return (
    <div className="flex items-center gap-1">
      {EVIDENCE_ORDER.map((kind) => (
        <EvidenceChip key={kind} kind={kind} state={evidence[kind]} />
      ))}
    </div>
  );
}

export function PageHeading({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
      <div className="max-w-3xl">
        {eyebrow ? <p className="eyebrow mb-2">{eyebrow}</p> : null}
        <h1 className="text-[clamp(1.6rem,2.4vw,2.15rem)] font-semibold leading-[1.08] text-ink">
          {title}
        </h1>
        {description ? (
          <p className="mt-2 max-w-2xl text-[13px] leading-6 text-muted">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function SectionHeading({
  title,
  description,
  action,
  className,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-start justify-between gap-4", className)}>
      <div>
        <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
        {description ? <p className="mt-0.5 text-xs text-muted">{description}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  compact = false,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-line bg-panel-2/50 px-6 text-center",
        compact ? "py-8" : "py-16"
      )}
    >
      <span className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-panel text-muted">
        <Icon className="h-5 w-5" />
      </span>
      <h3 className="mt-3 text-sm font-semibold text-ink">{title}</h3>
      <p className="mt-1 max-w-sm text-xs leading-5 text-muted">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function DataError({
  title = "This view could not load",
  message,
  hint,
}: {
  title?: string;
  message: string;
  hint?: string;
}) {
  return (
    <div className="card flex items-start gap-3 border-danger/20 p-5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-danger-soft text-danger">
        <AlertTriangle className="h-4.5 w-4.5" />
      </span>
      <div>
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        <p className="mt-1 text-xs leading-5 text-muted">{message}</p>
        {hint ? (
          <p className="mt-2 font-mono text-[10px] leading-4 text-faint">{hint}</p>
        ) : null}
      </div>
    </div>
  );
}

export function Metric({
  label,
  value,
  detail,
  icon: Icon,
  tone = "neutral",
  className,
}: {
  label: string;
  value: React.ReactNode;
  detail?: React.ReactNode;
  icon?: LucideIcon;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <div className={cn("card relative overflow-hidden p-4", className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="eyebrow">{label}</p>
        {Icon ? (
          <span
            className={cn(
              "flex h-7 w-7 items-center justify-center rounded-lg",
              tone === "danger" && "bg-danger-soft text-danger",
              tone === "warn" && "bg-warn-soft text-warn",
              tone === "ok" && "bg-ok-soft text-ok",
              tone === "accent" && "bg-accent-soft text-accent",
              tone === "info" && "bg-info-soft text-info",
              tone === "neutral" && "bg-panel-3 text-muted"
            )}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>
        ) : null}
      </div>
      <div className="mt-3 text-[1.65rem] font-semibold leading-none tracking-tight text-ink">
        {value}
      </div>
      {detail ? <div className="mt-2 text-[11px] leading-4 text-muted">{detail}</div> : null}
    </div>
  );
}

export function KeyValue({
  label,
  children,
  mono = false,
}: {
  label: string;
  children: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <span className="text-[11px] text-muted">{label}</span>
      <span
        className={cn(
          "max-w-[62%] text-right text-[11px] font-medium text-ink",
          mono && "font-mono"
        )}
      >
        {children}
      </span>
    </div>
  );
}

export function ProgressBar({
  value,
  tone = "accent",
  label,
}: {
  value: number;
  tone?: "accent" | "ok" | "warn" | "danger" | "info";
  label?: string;
}) {
  const percentage = Math.max(0, Math.min(100, value));
  return (
    <div>
      {label ? (
        <div className="mb-1.5 flex items-center justify-between text-[10px] text-muted">
          <span>{label}</span>
          <span className="mono-num">{Math.round(percentage)}%</span>
        </div>
      ) : null}
      <div className="h-1.5 overflow-hidden rounded-full bg-panel-3">
        <div
          className={cn(
            "h-full rounded-full",
            tone === "accent" && "bg-accent",
            tone === "ok" && "bg-ok",
            tone === "warn" && "bg-warn",
            tone === "danger" && "bg-danger",
            tone === "info" && "bg-info"
          )}
          style={{ width: `${percentage}%` }}
        />
      </div>
    </div>
  );
}
