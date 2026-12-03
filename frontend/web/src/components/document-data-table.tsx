"use client";

import { useMemo } from "react";

import { cn } from "@/lib/cn";
import { DOCUMENT_TYPES, documentTypeMeta } from "@/lib/domain";
import { formatMoney, formatQuantity, humanizeKey } from "@/lib/format";
import type { CaseDocumentRecord } from "@/lib/types";

const TYPE_ORDER = Object.entries(DOCUMENT_TYPES)
  .sort((a, b) => a[1].order - b[1].order)
  .map(([type]) => type);

const FIELD_ORDER = [
  "document_number",
  "po_number",
  "dc_number",
  "grn_number",
  "invoice_number",
  "po_reference",
  "supplier_name",
  "issue_date",
  "order_date",
  "delivery_date",
  "received_date",
  "invoice_date",
  "due_date",
  "currency",
  "subtotal",
  "freight",
  "tax_amount",
  "grand_total",
];

const MONEY_KEY = /price|total|amount|subtotal|tax|freight|discount|balance/i;
const QTY_KEY = /qty|quantity/i;

function fieldValue(key: string, value: unknown, currency: string): string {
  if (value === null || value === undefined || value === "") return "-";
  const text =
    typeof value === "object" ? JSON.stringify(value) : String(value).trim();
  if (!text) return "-";
  if (/^-?\d+(?:\.\d+)?$/.test(text)) {
    if (MONEY_KEY.test(key)) return formatMoney(text, currency);
    if (QTY_KEY.test(key)) return formatQuantity(text);
  }
  return text;
}

function currencyFor(documents: CaseDocumentRecord[]): string {
  for (const document of documents) {
    const currency = document.fields?.currency;
    if (currency) return String(currency).toUpperCase();
  }
  return "USD";
}

function fieldKeys(documents: CaseDocumentRecord[]): string[] {
  const keys = new Set<string>();
  for (const document of documents) {
    for (const key of Object.keys(document.fields ?? {})) keys.add(key);
  }
  const ordered = FIELD_ORDER.filter((key) => keys.has(key));
  const extra = [...keys]
    .filter((key) => !FIELD_ORDER.includes(key))
    .sort((a, b) => a.localeCompare(b));
  return [...ordered, ...extra];
}

function itemSummary(item: Record<string, unknown> | undefined): string {
  if (!item) return "-";
  const code = item.item_code ?? item.code ?? "";
  const description =
    item.item_description ?? item.description ?? item.item_name ?? "";
  const quantity =
    item.quantity ??
    item.accepted_quantity ??
    item.received_quantity ??
    item.dispatched_quantity ??
    item.billed_quantity ??
    "";
  const price = item.unit_price ?? item.price ?? item.rate ?? "";
  const total = item.line_total ?? item.total ?? "";

  const title = [code, description].filter(Boolean).join(" - ");
  const math = [
    quantity !== "" ? formatQuantity(quantity as string | number) : "",
    price !== "" ? formatMoney(price as string | number) : "",
  ]
    .filter(Boolean)
    .join(" x ");
  const amount =
    total !== "" ? formatMoney(total as string | number) : "";

  return [title || "-", math, amount].filter(Boolean).join(" | ");
}

export function DocumentDataTable({
  documents,
  compact = false,
}: {
  documents: CaseDocumentRecord[];
  compact?: boolean;
}) {
  const orderedDocuments = useMemo(
    () =>
      TYPE_ORDER.map((type) =>
        documents.find((document) => document.document_type === type)
      ).filter((document): document is CaseDocumentRecord => Boolean(document)),
    [documents]
  );

  const keys = useMemo(() => fieldKeys(orderedDocuments), [orderedDocuments]);
  const currency = useMemo(() => currencyFor(orderedDocuments), [orderedDocuments]);
  const itemRows = useMemo(
    () => Math.max(0, ...orderedDocuments.map((document) => document.line_items?.length ?? 0)),
    [orderedDocuments]
  );

  const hasData = keys.length > 0 || itemRows > 0;

  return (
    <div className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div>
          <h2 className="text-[14px] font-semibold text-ink">Document data</h2>
          <p className="mt-0.5 text-[10.5px] text-muted">
            Read-only values from the uploaded documents, side by side.
          </p>
        </div>
        <span className="badge badge-neutral">Read only</span>
      </div>

      {!hasData ? (
        <div className="px-4 py-8 text-center text-[11.5px] text-muted">
          No extracted data yet. Upload a document and wait for processing.
        </div>
      ) : (
        <div className="scroll-x">
          <table
            className={cn(
              "w-full border-collapse text-left",
              compact ? "min-w-[560px]" : "min-w-[760px]"
            )}
          >
            <thead>
              <tr className="border-b border-line bg-panel-2/55">
                <th className="table-head w-[170px] px-3 py-2.5">Field</th>
                {orderedDocuments.map((document) => (
                  <th key={document.id} className="table-head px-3 py-2.5">
                    {documentTypeMeta(document.document_type).short}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key} className="border-b border-line/70 last:border-0">
                  <td className="px-3 py-2 text-[11px] font-medium text-muted">
                    {humanizeKey(key)}
                  </td>
                  {orderedDocuments.map((document) => (
                    <td
                      key={document.id}
                      className="px-3 py-2 font-mono text-[11px] text-ink"
                    >
                      {fieldValue(
                        key,
                        document.fields?.[key],
                        String(document.fields?.currency ?? currency).toUpperCase()
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>

          {itemRows > 0 ? (
            <table
              className={cn(
                "w-full border-collapse text-left",
                compact ? "min-w-[560px]" : "min-w-[760px]"
              )}
            >
              <thead>
                <tr className="border-y border-line bg-panel-2/55">
                  <th className="table-head w-[170px] px-3 py-2.5">Line item</th>
                  {orderedDocuments.map((document) => (
                    <th key={document.id} className="table-head px-3 py-2.5">
                      {documentTypeMeta(document.document_type).short}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: itemRows }).map((_, index) => (
                  <tr
                    key={index}
                    className="border-b border-line/70 align-top last:border-0"
                  >
                    <td className="px-3 py-2 text-[11px] font-medium text-muted">
                      Line {index + 1}
                    </td>
                    {orderedDocuments.map((document) => (
                      <td
                        key={document.id}
                        className="px-3 py-2 text-[10.5px] leading-4 text-ink"
                      >
                        {itemSummary(document.line_items?.[index])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      )}
    </div>
  );
}
