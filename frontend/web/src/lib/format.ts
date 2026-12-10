/**
 * Presentation helpers.
 *
 * Financial aggregation uses fixed-point BigInt math (4 dp) so that no
 * binary floating point value ever participates in a total. Numbers are
 * only produced at the very end, for formatting.
 */

export const SCALE = 10_000n;

type DecimalInput = string | number | null | undefined;

export function parseScaled(value: DecimalInput): bigint | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    return parseScaled(value.toFixed(4));
  }

  let raw = value.trim();
  if (!raw) return null;

  let negative = false;
  if (raw.startsWith("(") && raw.endsWith(")")) {
    negative = true;
    raw = raw.slice(1, -1);
  }
  raw = raw.replace(/[$,\s]/g, "");
  if (raw.startsWith("-")) {
    negative = !negative;
    raw = raw.slice(1);
  } else if (raw.startsWith("+")) {
    raw = raw.slice(1);
  }
  if (!raw) return null;

  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) return null;

  const whole = BigInt(match[1]);
  let fraction = (match[2] || "").padEnd(4, "0").slice(0, 4);
  let scaled = whole * SCALE + BigInt(fraction || "0");

  // Round on the fifth decimal, if a producer ever sends one.
  if ((match[2] || "").length > 4) {
    const fifth = Number((match[2] || "")[4]);
    if (fifth >= 5) scaled += 1n;
  }

  return negative ? -scaled : scaled;
}

export function sumScaled(values: DecimalInput[]): bigint {
  return values.reduce((total, value) => {
    const parsed = parseScaled(value);
    return parsed === null ? total : total + parsed;
  }, 0n);
}

export function formatScaledQuantity(scaled: bigint | null): string {
  if (scaled === null) return "-";
  const negative = scaled < 0n;
  const absolute = negative ? -scaled : scaled;
  const whole = absolute / SCALE;
  const fraction = (absolute % SCALE).toString().padStart(4, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole.toString()}${fraction ? `.${fraction}` : ""}`;
}

export function formatQuantity(value: DecimalInput): string {
  return formatScaledQuantity(parseScaled(value));
}

export function currencySymbol(currency: string): string {
  if (currency.toUpperCase() === "USD") return "$";
  return `${currency.toUpperCase()} `;
}

export function formatScaledMoney(scaled: bigint | null, currency = "USD"): string {
  if (scaled === null) return "-";
  const negative = scaled < 0n;
  const absolute = negative ? -scaled : scaled;
  const cents = (absolute + 50n) / 100n;
  const units = cents / 100n;
  const fraction = (cents % 100n).toString().padStart(2, "0");
  const grouped = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(
    Number(units)
  );
  return `${negative ? "-" : ""}${currencySymbol(currency)}${grouped}.${fraction}`;
}

export function formatMoney(value: DecimalInput, currency = "USD"): string {
  return formatScaledMoney(parseScaled(value), currency);
}

export function formatCompactMoney(value: DecimalInput, currency = "USD"): string {
  const scaled = parseScaled(value);
  if (scaled === null) return "-";
  const amount = Number(scaled) / 10_000;
  const formatter = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: 1,
  });
  return formatter.format(amount);
}

export function formatNumber(value: number, maximumFractionDigits = 0): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits }).format(value);
}

export function formatPercent(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return "-";
  return `${value.toFixed(digits)}%`;
}

const DATE_TIME = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

const DATE_ONLY = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const TIME_ONLY = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return DATE_TIME.format(date);
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return DATE_ONLY.format(date);
}

export function formatTime(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return TIME_ONLY.format(date);
}

export function formatRelative(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value).getTime();
  if (Number.isNaN(date)) return "-";
  const diffSeconds = Math.round((date - Date.now()) / 1000);
  const absolute = Math.abs(diffSeconds);
  const formatter = new Intl.RelativeTimeFormat("en-US", { numeric: "auto" });
  if (absolute < 60) return formatter.format(diffSeconds, "second");
  if (absolute < 3600) return formatter.format(Math.round(diffSeconds / 60), "minute");
  if (absolute < 86_400) return formatter.format(Math.round(diffSeconds / 3600), "hour");
  if (absolute < 2_592_000) return formatter.format(Math.round(diffSeconds / 86_400), "day");
  if (absolute < 31_536_000)
    return formatter.format(Math.round(diffSeconds / 2_592_000), "month");
  return formatter.format(Math.round(diffSeconds / 31_536_000), "year");
}

export function formatAge(value: string | null | undefined): string {
  if (!value) return "-";
  const date = new Date(value).getTime();
  if (Number.isNaN(date)) return "-";
  const hours = Math.max(0, (Date.now() - date) / 3_600_000);
  if (hours < 1) return "<1h open";
  if (hours < 48) return `${Math.floor(hours)}h open`;
  return `${Math.floor(hours / 24)}d open`;
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function shortCaseId(id: string): string {
  return `EX-${id.replace(/-/g, "").slice(0, 7).toUpperCase()}`;
}

export function shortId(id: string | null | undefined, length = 8): string {
  if (!id) return "-";
  return id.replace(/-/g, "").slice(0, length).toUpperCase();
}

export function titleize(value: string | null | undefined): string {
  if (!value) return "-";
  return value
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function pluralize(count: number, singular: string, plural?: string): string {
  return count === 1 ? singular : plural ?? `${singular}s`;
}

export function toCsv(rows: Array<Record<string, string | number | null | undefined>>): string {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0]);
  const escape = (value: string | number | null | undefined) => {
    const text = value === null || value === undefined ? "" : String(value);
    if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
  };
  return [
    headers.join(","),
    ...rows.map((row) => headers.map((header) => escape(row[header])).join(",")),
  ].join("\r\n");
}

export function downloadText(filename: string, contents: string, mime = "text/csv") {
  const blob = new Blob([`\uFEFF${contents}`], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function safeJson(value: unknown): string {
  if (value === null || value === undefined) return "-";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function humanizeKey(key: string): string {
  const labels: Record<string, string> = {
    po_reference: "PO reference",
    po_number: "PO number",
    grn_number: "GRN number",
    dc_number: "Challan number",
    invoice_number: "Invoice number",
    supplier_name: "Supplier",
    grand_total: "Grand total",
    line_total: "Line total",
    unit_price: "Unit price",
    ordered_quantity: "Ordered",
    received_quantity: "Received",
    accepted_quantity: "Accepted",
    rejected_quantity: "Rejected",
    dispatched_quantity: "Dispatched",
    item_code: "Item code",
    item_description: "Description",
    quantity: "Quantity",
    currency: "Currency",
    subtotal: "Subtotal",
    tax_amount: "Tax",
    tax: "Tax",
    due_date: "Due date",
    issue_date: "Issue date",
    invoice_date: "Invoice date",
    order_date: "Order date",
    delivery_date: "Delivery date",
  };
  if (labels[key]) return labels[key];
  return titleize(key);
}
