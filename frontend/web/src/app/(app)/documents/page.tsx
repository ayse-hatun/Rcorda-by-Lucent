import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  FileSearch,
  FileText,
  Upload,
} from "lucide-react";

import { DocumentFilters } from "@/components/document-filters";
import { DataError, DocumentStatusBadge, DocumentTypeChip, EmptyState } from "@/components/ui";
import { documentTypeMeta } from "@/lib/domain";
import { formatDateTime, formatFileSize, shortId } from "@/lib/format";
import { ServerApiError, serverApi } from "@/lib/server-api";
import type { DocumentRecord, Supplier } from "@/lib/types";

export const dynamic = "force-dynamic";
export const revalidate = 30;

const PAGE_SIZE = 24;
const VALID_TYPES   = new Set(["PURCHASE_ORDER","DELIVERY_CHALLAN","GOODS_RECEIPT_NOTE","SUPPLIER_INVOICE"]);
const VALID_STATUS  = new Set(["INGESTED","VERIFIED","REJECTED"]);
const first = (v: string | string[] | undefined) => Array.isArray(v) ? v[0] ?? "" : v ?? "";

export default async function DocumentsPage({
  searchParams,
}: {
  searchParams: { [k: string]: string | string[] | undefined };
}) {
  const q      = first(searchParams.q).slice(0, 100);
  const status = VALID_STATUS.has(first(searchParams.status).toUpperCase()) ? first(searchParams.status).toUpperCase() : "";
  const type   = VALID_TYPES.has(first(searchParams.type).toUpperCase())   ? first(searchParams.type).toUpperCase()   : "";
  const page   = Math.max(1, Number.parseInt(first(searchParams.page) || "1", 10) || 1);

  let documents: DocumentRecord[] = [];
  let stats: { total: number; by_status: Record<string, number>; by_type: Record<string, number> } | null = null;
  let suppliers: Supplier[] = [];
  let error: string | null = null;

  const [docRes, statsRes, supplierRes] = await Promise.allSettled([
    serverApi.documents({ limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE, q: q || undefined, status: status || undefined, document_type: type || undefined }),
    serverApi.documentStats(),
    serverApi.suppliers(),
  ]);

  if (docRes.status === "fulfilled") documents = docRes.value;
  else error = docRes.reason instanceof ServerApiError ? (docRes.reason.detail ?? docRes.reason.message) : "Could not load documents.";
  if (statsRes.status    === "fulfilled") stats     = statsRes.value;
  if (supplierRes.status === "fulfilled") suppliers = supplierRes.value;

  const supplierNames = new Map(suppliers.map((s) => [s.id, s.name]));
  const awaiting = stats?.by_status?.INGESTED ?? 0;
  const hasNext  = documents.length === PAGE_SIZE;
  const hasPrev  = page > 1;

  const pageHref = (target: number) => {
    const p = new URLSearchParams();
    if (q)      p.set("q",      q);
    if (status) p.set("status", status);
    if (type)   p.set("type",   type);
    if (target > 1) p.set("page", String(target));
    const s = p.toString();
    return `/documents${s ? `?${s}` : ""}`;
  };

  const start = (page - 1) * PAGE_SIZE + 1;
  const end   = (page - 1) * PAGE_SIZE + documents.length;

  return (
    <div className="space-y-5">

      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold text-ink">Documents</h1>
          <p className="mt-1 text-[13px] text-muted">
            Browse, search, and review all uploaded documents.
          </p>
        </div>
        <div className="flex gap-2">
          {awaiting > 0 && (
            <Link href="/documents?status=INGESTED" className="btn btn-secondary">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-warn text-[10px] font-bold text-white">
                {awaiting > 99 ? "99+" : awaiting}
              </span>
              Needs review
            </Link>
          )}
          <Link href="/upload" className="btn btn-primary">
            <Upload className="h-4 w-4" />
            Upload
          </Link>
        </div>
      </div>

      {/* Filters */}
      <DocumentFilters
        initialQ={q}
        initialStatus={status}
        initialType={type}
        counts={stats?.by_type ?? {}}
      />

      {error ? (
        <DataError title="Could not load documents" message={error} />
      ) : (
        <div className="card overflow-hidden">
          {/* Table header */}
          <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <p className="text-[13px] font-semibold text-ink">
              {status === "INGESTED" ? "Needs review"
                : type ? documentTypeMeta(type).label
                : q ? `Results for "${q}"`
                : "All documents"}
            </p>
            <p className="text-[11px] text-muted">
              {documents.length > 0 ? `${start}-${end}` : ""}
              {stats?.total != null && !q && !status && !type ? ` of ${stats.total}` : ""}
            </p>
          </div>

          {documents.length === 0 ? (
            <div className="p-6">
              <EmptyState
                icon={FileSearch}
                title={q ? `No results for "${q}"` : "Nothing here yet"}
                description={
                  q ? "Try a shorter PO number or document reference."
                    : status === "INGESTED" ? "No documents waiting for review."
                    : "Upload your first document to get started."
                }
                action={
                  !q && !status && !type ? (
                    <Link href="/upload" className="btn btn-primary btn-sm">
                      <Upload className="h-3.5 w-3.5" /> Upload a document
                    </Link>
                  ) : (
                    <Link href="/documents" className="btn btn-secondary btn-sm">
                      Clear filters
                    </Link>
                  )
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-panel-2/50">
                    <th className="px-5 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted">Document</th>
                    <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted">Supplier</th>
                    <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted">Status</th>
                    <th className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-muted">Uploaded</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody>
                  {documents.map((doc) => {
                    const supplierName = doc.supplier_id
                      ? supplierNames.get(doc.supplier_id)
                      : (doc.po_reference ? `PO: ${doc.po_reference}` : null);
                    const title = doc.document_number ?? `${documentTypeMeta(doc.document_type).short}-${shortId(doc.id, 6)}`;
                    return (
                      <tr key={doc.id} className="border-b border-line/60 last:border-0 hover:bg-panel-2/40 transition-colors">
                        <td className="px-5 py-3.5 align-middle">
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-panel-2 text-muted">
                              <FileText className="h-3.5 w-3.5" />
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <DocumentTypeChip type={doc.document_type} short />
                                <Link
                                  href={`/documents/${doc.id}/review`}
                                  className="font-mono text-[12.5px] font-medium text-ink hover:text-accent"
                                >
                                  {title}
                                </Link>
                              </div>
                              {doc.file_name && (
                                <p className="mt-0.5 text-[11px] text-faint truncate max-w-[200px]">
                                  {doc.file_name}
                                  {doc.file_size ? `  |  ${formatFileSize(doc.file_size)}` : ""}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 align-middle">
                          <p className="max-w-[180px] truncate text-[13px] text-muted">
                            {supplierName ?? <span className="text-faint">No supplier</span>}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 align-middle">
                          <DocumentStatusBadge status={doc.status} />
                        </td>
                        <td className="px-4 py-3.5 align-middle text-[12px] text-muted">
                          {formatDateTime(doc.created_at)}
                        </td>
                        <td className="px-4 py-3.5 text-right align-middle">
                          <Link
                            href={`/documents/${doc.id}/review`}
                            className="btn btn-secondary btn-sm"
                          >
                            {doc.status === "INGESTED" ? "Review" : "Open"}
                            <ArrowUpRight className="h-3 w-3" />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {(hasPrev || hasNext) && (
            <div className="flex items-center justify-between border-t border-line px-5 py-3">
              <span className="text-[12px] text-muted">Page {page}</span>
              <div className="flex gap-1.5">
                {hasPrev ? (
                  <Link href={pageHref(page - 1)} className="btn btn-secondary btn-sm">
                    <ArrowLeft className="h-3.5 w-3.5" /> Previous
                  </Link>
                ) : (
                  <span className="btn btn-secondary btn-sm pointer-events-none opacity-40">
                    <ArrowLeft className="h-3.5 w-3.5" /> Previous
                  </span>
                )}
                {hasNext ? (
                  <Link href={pageHref(page + 1)} className="btn btn-secondary btn-sm">
                    Next <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                ) : (
                  <span className="btn btn-secondary btn-sm pointer-events-none opacity-40">
                    Next <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
