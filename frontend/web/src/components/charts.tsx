import { cn } from "@/lib/cn";

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

export function Donut({
  segments,
  size = 148,
  thickness = 11,
  centerLabel,
  centerValue,
  className,
}: {
  segments: DonutSegment[];
  size?: number;
  thickness?: number;
  centerLabel?: string;
  centerValue?: string;
  className?: string;
}) {
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  let offset = 0;

  return (
    <div className={cn("relative shrink-0", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Distribution">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgb(var(--panel-3))"
          strokeWidth={thickness}
        />
        {total > 0
          ? segments.map((segment) => {
              const fraction = segment.value / total;
              const length = Math.max(0, fraction * circumference - 3);
              const dashOffset = -offset;
              offset += fraction * circumference;
              return (
                <circle
                  key={segment.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={segment.color}
                  strokeWidth={thickness}
                  strokeLinecap="butt"
                  strokeDasharray={`${length} ${circumference}`}
                  strokeDashoffset={dashOffset}
                  transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
              );
            })
          : null}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        {centerValue ? (
          <span className="mono-num text-[1.15rem] font-semibold leading-none text-ink">
            {centerValue}
          </span>
        ) : null}
        {centerLabel ? (
          <span className="mt-1 max-w-[80px] text-center text-[9px] uppercase leading-3 tracking-[0.12em] text-faint">
            {centerLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export interface ExposureRow {
  label: string;
  count: number;
  value: string;
  share: number;
  tone: "danger" | "warn" | "accent" | "info" | "ok";
}

const TONE_BG: Record<ExposureRow["tone"], string> = {
  danger: "bg-danger",
  warn: "bg-warn",
  accent: "bg-accent",
  info: "bg-info",
  ok: "bg-ok",
};

export function ExposureBars({ rows }: { rows: ExposureRow[] }) {
  return (
    <div className="space-y-3">
      {rows.map((row) => (
        <div key={row.label}>
          <div className="mb-1.5 flex items-baseline justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", TONE_BG[row.tone])} />
              <span className="truncate text-[11.5px] font-medium text-ink">{row.label}</span>
              <span className="text-[9.5px] text-faint">{row.count} cases</span>
            </div>
            <span className="mono-num shrink-0 text-[11.5px] font-medium text-ink">
              {row.value}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-panel-3">
            <div
              className={cn("h-full rounded-full", TONE_BG[row.tone])}
              style={{ width: `${Math.max(1.5, row.share * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function DotMatrix({
  rows,
  labels,
  values,
}: {
  rows: string[];
  labels: string[];
  values: number[][];
}) {
  const max = Math.max(1, ...values.flat());
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-1">
        <thead>
          <tr>
            <th />
            {labels.map((label) => (
              <th
                key={label}
                className="pb-1 text-center text-[9px] font-medium uppercase tracking-[0.1em] text-faint"
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={row}>
              <td className="pr-2 text-right text-[9px] font-medium uppercase tracking-[0.08em] text-faint">
                {row}
              </td>
              {values[rowIndex]?.map((value, columnIndex) => {
                const intensity = value / max;
                return (
                  <td key={`${row}-${labels[columnIndex]}`} className="text-center">
                    <span
                      className={cn(
                        "flex h-7 min-w-9 items-center justify-center rounded-md border text-[10px] font-medium",
                        value === 0
                          ? "border-line bg-transparent text-faint"
                          : "border-transparent text-ink"
                      )}
                      style={
                        value === 0
                          ? undefined
                          : {
                              background: `rgb(var(--accent) / ${0.1 + intensity * 0.5})`,
                            }
                      }
                      title={`${row} -> ${labels[columnIndex]}: ${value}`}
                    >
                      {value}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Meter({
  value,
  label,
  detail,
  tone = "accent",
}: {
  value: number;
  label: string;
  detail?: string;
  tone?: "accent" | "ok" | "warn" | "danger";
}) {
  const colors = {
    accent: "rgb(var(--accent))",
    ok: "rgb(var(--ok))",
    warn: "rgb(var(--warn))",
    danger: "rgb(var(--danger))",
  };
  return (
    <div className="flex items-center gap-3">
      <div
        className="relative flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full"
        style={{
          background: `conic-gradient(${colors[tone]} ${Math.max(0, Math.min(100, value)) * 3.6}deg, rgb(var(--panel-3)) 0deg)`,
        }}
      >
        <span className="absolute inset-[5px] rounded-full bg-panel" />
        <span className="mono-num relative text-[10px] font-semibold text-ink">
          {Math.round(value)}%
        </span>
      </div>
      <div className="min-w-0">
        <p className="text-[11.5px] font-medium text-ink">{label}</p>
        {detail ? <p className="mt-0.5 text-[10px] leading-4 text-muted">{detail}</p> : null}
      </div>
    </div>
  );
}
