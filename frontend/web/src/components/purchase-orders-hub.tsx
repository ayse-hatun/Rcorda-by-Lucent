"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileCheck,
  FilePlus,
  History,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
  XCircle,
} from "lucide-react";

import {
  ApiError,
  approvePurchaseOrder,
  createPurchaseOrder,
  createSupplier,
  getPurchaseOrderAuditTrail,
  listPurchaseOrders,
  rejectPurchaseOrder,
  resubmitPurchaseOrder,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatDateTime, formatMoney } from "@/lib/format";
import type {
  CreatePurchaseOrderItemInput,
  PurchaseOrderRecord,
  PurchaseOrderReviewRecord,
  Supplier,
  UserRecord,
} from "@/lib/types";
import { Badge } from "./ui";

// ---------------------------------------------------------------------------
// MAIN HUB
// ---------------------------------------------------------------------------

export function PurchaseOrdersHub({
  initialPOs = [],
  suppliers = [],
  user,
}: {
  initialPOs?: PurchaseOrderRecord[];
  suppliers?: Supplier[];
  user: UserRecord | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pos, setPos] = useState<PurchaseOrderRecord[]>(initialPOs);
  const [supplierList, setSupplierList] = useState<Supplier[]>(suppliers);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState("");

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<PurchaseOrderRecord | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectBusy, setRejectBusy] = useState(false);
  const [resubmitTarget, setResubmitTarget] = useState<PurchaseOrderRecord | null>(null);
  const [auditTarget, setAuditTarget] = useState<PurchaseOrderRecord | null>(null);
  const [auditLogs, setAuditLogs] = useState<PurchaseOrderReviewRecord[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);

  const [toast, setToast] = useState<{ kind: "ok" | "err"; msg: string } | null>(null);

  const isProcurement = user?.role === "PO" || user?.role === "ADMIN";
  const isFinance = user?.role === "FINANCE" || user?.role === "ADMIN";

  const showToast = (kind: "ok" | "err", msg: string) => {
    setToast({ kind, msg });
    setTimeout(() => setToast(null), 5000);
  };

  const refreshList = async () => {
    try {
      setLoading(true);
      const data = await listPurchaseOrders();
      setPos(data);
    } catch {
      /* silent */
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshList();
  }, []);

  useEffect(() => {
    if (searchParams.get("create") === "1" && isProcurement) {
      setCreateOpen(true);
      router.replace("/purchase-orders", { scroll: false });
    }
  }, [searchParams, isProcurement, router]);

  // ---- Actions ----

  const handleApprove = async (po: PurchaseOrderRecord) => {
    try {
      setLoading(true);
      const updated = await approvePurchaseOrder(po.id);
      showToast("ok", `✓ ${po.po_number} approved! Case automatically started.`);
      await refreshList();
      router.refresh();
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.detail ?? err.message : "Failed to approve PO");
    } finally {
      setLoading(false);
    }
  };

  const handleRejectConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget || !rejectReason.trim()) return;
    try {
      setRejectBusy(true);
      await rejectPurchaseOrder(rejectTarget.id, rejectReason.trim());
      showToast("ok", `${rejectTarget.po_number} rejected — Procurement notified.`);
      setRejectTarget(null);
      setRejectReason("");
      await refreshList();
    } catch (err) {
      showToast("err", err instanceof ApiError ? err.detail ?? err.message : "Failed to reject PO");
    } finally {
      setRejectBusy(false);
    }
  };

  const openAuditTrail = async (po: PurchaseOrderRecord) => {
    setAuditTarget(po);
    setAuditLoading(true);
    try {
      const logs = await getPurchaseOrderAuditTrail(po.id);
      setAuditLogs(logs);
    } catch {
      setAuditLogs([]);
    } finally {
      setAuditLoading(false);
    }
  };

  // ---- Derived ----

  const q = search.trim().toLowerCase();
  const matchesPO = (po: PurchaseOrderRecord) => {
    if (!q) return true;
    return (
      po.po_number.toLowerCase().includes(q) ||
      (po.supplier?.name && po.supplier.name.toLowerCase().includes(q))
    );
  };

  const pending = pos.filter((p) => p.status === "SUBMITTED" && matchesPO(p));
  const rejected = pos.filter((p) => p.status === "REJECTED" && matchesPO(p));
  const approved = pos.filter((p) => p.status === "APPROVED" && matchesPO(p));

  const hasAny = pos.length > 0;

  return (
    <div className="space-y-8">
      {/* ── Toast ── */}
      {toast ? (
        <div
          className={cn(
            "flex items-center justify-between gap-3 rounded-xl border p-4 text-sm",
            toast.kind === "ok"
              ? "border-ok/30 bg-ok/10 text-ok"
              : "border-danger/30 bg-danger/10 text-danger-ink"
          )}
        >
          <span>{toast.msg}</span>
          <button onClick={() => setToast(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {/* ── Header ── */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-semibold tracking-[-0.02em] text-ink">
            Purchase Orders
          </h2>
          <p className="text-xs text-muted mt-0.5">
            {isProcurement
              ? "Create a PO → Finance approves → Case opens automatically."
              : "Review submitted POs. Approving one opens a reconciliation case instantly."}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={refreshList}
            disabled={loading}
            className="btn btn-secondary btn-sm"
            title="Refresh"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </button>

          {/* PRIMARY CTA — only Procurement sees this */}
          {isProcurement ? (
            <button
              onClick={() => setCreateOpen(true)}
              className="btn btn-primary"
            >
              <FilePlus className="h-4 w-4" />
              Create PO &amp; Start Case
            </button>
          ) : null}
        </div>
      </div>

      {/* ── Search (only when there are POs) ── */}
      {hasAny ? (
        <div className="relative w-72">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <input
            type="text"
            placeholder="Search PO # or supplier…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="input h-8 pl-8 text-xs w-full"
          />
        </div>
      ) : null}

      {/* ── Empty state ── */}
      {!hasAny ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line p-14 text-center">
          <FilePlus className="h-10 w-10 text-faint mb-3" />
          <p className="text-sm font-semibold text-ink">No purchase orders yet</p>
          <p className="text-xs text-muted max-w-xs mt-1">
            {isProcurement
              ? "Create your first PO. Once Finance approves it, a reconciliation case opens automatically — no extra steps."
              : "Waiting for Procurement to submit the first PO."}
          </p>
          {isProcurement ? (
            <button
              onClick={() => setCreateOpen(true)}
              className="btn btn-primary mt-5"
            >
              <FilePlus className="h-4 w-4" />
              Create PO &amp; Start Case
            </button>
          ) : null}
        </div>
      ) : null}

      {/* ═══════════════════════════════════════════════════════════
          SECTION 1 — Finance: Pending Approval Queue
          (Finance and Admin only; hidden from Procurement)
      ═══════════════════════════════════════════════════════════ */}
      {isFinance && pending.length > 0 ? (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <span className="grid h-6 w-6 place-items-center rounded-md bg-accent text-accent-ink">
              <FileCheck className="h-3.5 w-3.5" />
            </span>
            <h3 className="text-sm font-semibold text-ink">
              Pending Your Approval ({pending.length})
            </h3>
            <span className="text-xs text-muted">— Review and approve or reject purchase orders.</span>
          </div>

          <div className="divide-y divide-line/60 rounded-2xl border border-accent/30 bg-accent/5 overflow-hidden">
            {pending.map((po) => (
              <PORow
                key={po.id}
                po={po}
                isFinance={isFinance}
                isProcurement={isProcurement}
                onApprove={() => handleApprove(po)}
                onReject={() => setRejectTarget(po)}
                onAudit={() => openAuditTrail(po)}
                onResubmit={() => setResubmitTarget(po)}
                loading={loading}
              />
            ))}
          </div>
        </section>
      ) : null}

      {/* Show pending to Procurement as "awaiting Finance" */}
      {isProcurement && !isFinance && pending.length > 0 ? (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-accent" />
            <h3 className="text-sm font-semibold text-ink">
              Awaiting Finance Approval ({pending.length})
            </h3>
          </div>
          <div className="divide-y divide-line/60 rounded-2xl border border-line overflow-hidden">
            {pending.map((po) => (
              <PORow
                key={po.id}
                po={po}
                isFinance={false}
                isProcurement={isProcurement}
                onApprove={() => {}}
                onReject={() => {}}
                onAudit={() => openAuditTrail(po)}
                onResubmit={() => setResubmitTarget(po)}
                loading={loading}
              />
            ))}
          </div>
        </section>
      ) : null}

      {/* ═══════════════════════════════════════════════════════════
          SECTION 2 — Rejected (needs Procurement correction)
      ═══════════════════════════════════════════════════════════ */}
      {rejected.length > 0 ? (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <XCircle className="h-4 w-4 text-danger-ink" />
            <h3 className="text-sm font-semibold text-ink">
              Rejected — Needs Correction ({rejected.length})
            </h3>
            {isProcurement ? (
              <span className="text-xs text-muted">— Edit the items below and resubmit to Finance.</span>
            ) : null}
          </div>
          <div className="divide-y divide-line/60 rounded-2xl border border-danger/30 bg-danger/[0.02] overflow-hidden">
            {rejected.map((po) => (
              <PORow
                key={po.id}
                po={po}
                isFinance={isFinance}
                isProcurement={isProcurement}
                onApprove={() => handleApprove(po)}
                onReject={() => setRejectTarget(po)}
                onAudit={() => openAuditTrail(po)}
                onResubmit={() => setResubmitTarget(po)}
                loading={loading}
              />
            ))}
          </div>
        </section>
      ) : null}

      {/* ═══════════════════════════════════════════════════════════
          SECTION 3 — Approved (cases open)
      ═══════════════════════════════════════════════════════════ */}
      {approved.length > 0 ? (
        <section className="space-y-3">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-ok" />
            <h3 className="text-sm font-semibold text-ink">
              Approved — Cases Active ({approved.length})
            </h3>
          </div>
          <div className="divide-y divide-line/60 rounded-2xl border border-ok/20 bg-ok/[0.02] overflow-hidden">
            {approved.map((po) => (
              <PORow
                key={po.id}
                po={po}
                isFinance={isFinance}
                isProcurement={isProcurement}
                onApprove={() => {}}
                onReject={() => {}}
                onAudit={() => openAuditTrail(po)}
                onResubmit={() => {}}
                loading={loading}
              />
            ))}
          </div>
        </section>
      ) : null}

      {/* ── Filtered empty ── */}
      {hasAny && pending.length === 0 && rejected.length === 0 && approved.length === 0 ? (
        <p className="text-center text-xs text-muted py-8">No purchase orders match "{search}".</p>
      ) : null}

      {/* ═══════════════════════════════════════════════════════════
          MODALS
      ═══════════════════════════════════════════════════════════ */}

      {createOpen ? (
        <CreatePOModal
          suppliers={supplierList}
          onSupplierCreated={(s) => setSupplierList((prev) => [...prev, s])}
          onClose={() => setCreateOpen(false)}
          onSuccess={async () => {
            setCreateOpen(false);
            showToast("ok", "PO submitted for Finance approval! Once approved, the case opens automatically.");
            await refreshList();
          }}
        />
      ) : null}

      {resubmitTarget ? (
        <ResubmitPOModal
          po={resubmitTarget}
          suppliers={supplierList}
          onClose={() => setResubmitTarget(null)}
          onSuccess={async () => {
            const pn = resubmitTarget.po_number;
            setResubmitTarget(null);
            showToast("ok", `${pn} resubmitted — waiting for Finance to re-approve.`);
            await refreshList();
          }}
        />
      ) : null}

      {/* Reject modal */}
      {rejectTarget ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[rgb(var(--ink)/0.45)] p-4 backdrop-blur-sm">
          <div className="animate-pop w-full max-w-md rounded-2xl border border-line bg-panel p-6 shadow-pop">
            <h3 className="font-display text-lg font-semibold text-ink">
              Reject {rejectTarget.po_number}
            </h3>
            <p className="mt-1 text-xs text-muted">
              Provide specific feedback so Procurement can correct and resubmit.
            </p>

            <form onSubmit={handleRejectConfirm} className="mt-4 space-y-4">
              <label className="block">
                <span className="label text-xs">Rejection Reason (required)</span>
                <textarea
                  className="input min-h-[90px] text-xs py-2"
                  placeholder="e.g. Unit price for item 2 exceeds the agreed contract rate. Please verify with the supplier and correct before resubmitting."
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  required
                  autoFocus
                />
              </label>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => { setRejectTarget(null); setRejectReason(""); }}
                  disabled={rejectBusy}
                  className="btn btn-ghost btn-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={rejectBusy || !rejectReason.trim()}
                  className="btn btn-sm bg-danger hover:bg-danger/90 text-white border-danger"
                >
                  {rejectBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
                  {rejectBusy ? "Sending…" : "Confirm Rejection"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Audit trail modal */}
      {auditTarget ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[rgb(var(--ink)/0.45)] p-4 backdrop-blur-sm">
          <div className="animate-pop w-full max-w-lg rounded-2xl border border-line bg-panel p-6 shadow-pop">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h3 className="font-display text-lg font-semibold text-ink">
                  Audit Trail — {auditTarget.po_number}
                </h3>
                <p className="text-xs text-muted">Every submission, decision, and correction on record.</p>
              </div>
              <button onClick={() => setAuditTarget(null)} className="btn btn-ghost btn-sm">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 max-h-[400px] overflow-y-auto space-y-3 pr-1">
              {auditLoading ? (
                <div className="py-8 text-center text-xs text-muted">
                  <Loader2 className="h-5 w-5 animate-spin mx-auto mb-2" />
                  Loading…
                </div>
              ) : auditLogs.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted">No events recorded yet.</p>
              ) : (
                auditLogs.map((log) => (
                  <div key={log.id} className="rounded-lg border border-line bg-panel-2/50 p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Badge
                          tone={
                            log.action === "APPROVED"
                              ? "ok"
                              : log.action === "REJECTED"
                              ? "danger"
                              : "accent"
                          }
                        >
                          {log.action}
                        </Badge>
                        <span className="mono font-semibold text-ink">Rev #{log.revision_number}</span>
                      </div>
                      <span className="text-[11px] text-faint">{formatDateTime(log.created_at)}</span>
                    </div>
                    <p className="text-muted">
                      By: <strong className="text-ink">{log.actor_name || log.actor_email}</strong>{" "}
                      <span className="text-faint">({log.actor_role})</span>
                    </p>
                    {log.notes ? (
                      <p className="text-ink bg-panel p-2 rounded border border-line/60 mt-1 italic">
                        &ldquo;{log.notes}&rdquo;
                      </p>
                    ) : null}
                  </div>
                ))
              )}
            </div>

            <div className="mt-5 flex justify-end">
              <button onClick={() => setAuditTarget(null)} className="btn btn-secondary btn-sm">
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// PO ROW — shared across all three sections
// ---------------------------------------------------------------------------

function PORow({
  po,
  isFinance,
  isProcurement,
  onApprove,
  onReject,
  onAudit,
  onResubmit,
  loading,
}: {
  po: PurchaseOrderRecord;
  isFinance: boolean;
  isProcurement: boolean;
  onApprove: () => void;
  onReject: () => void;
  onAudit: () => void;
  onResubmit: () => void;
  loading: boolean;
}) {
  const isApproved = po.status === "APPROVED";
  const isRejected = po.status === "REJECTED";
  const isSubmitted = po.status === "SUBMITTED";
  const [showDetails, setShowDetails] = useState(false);

  return (
    <div className="p-4 space-y-2">
      {/* Top row: identity + actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Identity */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="mono text-sm font-bold text-ink">{po.po_number}</span>
          <Badge tone={isApproved ? "ok" : isRejected ? "danger" : "accent"}>
            {isApproved ? "Approved" : isRejected ? "Rejected" : "Pending Finance"}
          </Badge>
          <span className="mono text-xs px-1.5 py-0.5 rounded bg-panel-2 border border-line text-muted">
            Rev {po.revision_number}
          </span>
          {po.order_date ? (
            <span className="text-xs text-faint">{po.order_date}</span>
          ) : null}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {/* View Details — always available */}
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            className="btn btn-ghost btn-sm text-xs"
            title="View PO line items"
          >
            <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", showDetails && "rotate-180")} />
            {showDetails ? "Hide Details" : "View Details"}
          </button>

          {/* History always available */}
          <button
            onClick={onAudit}
            className="btn btn-ghost btn-sm text-xs"
            title="View decision history"
          >
            <History className="h-3.5 w-3.5" />
            History
          </button>

          {/* Finance: approve / reject on pending */}
          {isFinance && isSubmitted ? (
            <>
              <button
                onClick={onReject}
                className="btn btn-secondary btn-sm text-xs text-danger-ink hover:border-danger/40"
                disabled={loading}
              >
                <XCircle className="h-3.5 w-3.5" />
                Reject
              </button>
              <button
                onClick={onApprove}
                className="btn btn-primary btn-sm text-xs"
                disabled={loading}
              >
                {loading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Approve PO
              </button>
            </>
          ) : null}

          {/* Procurement: resubmit a rejected PO */}
          {isProcurement && isRejected ? (
            <button
              onClick={onResubmit}
              className="btn btn-primary btn-sm text-xs"
            >
              <Send className="h-3.5 w-3.5" />
              Edit &amp; Resubmit (Rev {po.revision_number + 1})
            </button>
          ) : null}

          {/* Approved: go to case */}
          {isApproved && po.case_id ? (
            <Link
              href={`/cases/${po.case_id}`}
              className="btn btn-secondary btn-sm text-xs font-semibold"
            >
              Open Case Workspace
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          ) : null}
        </div>
      </div>

      {/* Detail row */}
      <p className="text-xs text-muted">
        Supplier:{" "}
        <strong className="text-ink">{po.supplier?.name || "Unassigned"}</strong>
        {" "}·{" "}
        Total:{" "}
        <strong className="mono-num text-ink">{formatMoney(po.total_amount, po.currency)}</strong>
        {" "}·{" "}
        {po.items?.length ?? 0} line item{(po.items?.length ?? 0) !== 1 ? "s" : ""}
        {po.created_by ? (
          <span className="ml-1 text-faint">· by {po.created_by}</span>
        ) : null}
      </p>

      {/* Expanded line items table */}
      {showDetails && (
        <div className="mt-2 overflow-x-auto rounded-xl border border-line bg-panel-2/60">
          {po.items && po.items.length > 0 ? (
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-line bg-panel-3/80 text-left">
                  <th className="px-3 py-2 font-semibold text-ink">#</th>
                  <th className="px-3 py-2 font-semibold text-ink">Code</th>
                  <th className="px-3 py-2 font-semibold text-ink">Description</th>
                  <th className="px-3 py-2 font-semibold text-ink text-right">Qty</th>
                  <th className="px-3 py-2 font-semibold text-ink">Unit</th>
                  <th className="px-3 py-2 font-semibold text-ink text-right">Unit Price</th>
                  <th className="px-3 py-2 font-semibold text-ink text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {po.items.map((item: any, idx: number) => (
                  <tr key={item.id ?? idx} className="hover:bg-panel-3/40 transition-colors">
                    <td className="px-3 py-2 text-faint">{item.line_item_id ?? idx + 1}</td>
                    <td className="px-3 py-2 font-mono text-muted">{item.item_code || "—"}</td>
                    <td className="px-3 py-2 text-ink max-w-[200px] truncate">{item.description || "—"}</td>
                    <td className="px-3 py-2 text-right mono-num text-ink">{item.ordered_quantity}</td>
                    <td className="px-3 py-2 text-muted">{item.unit || "—"}</td>
                    <td className="px-3 py-2 text-right mono-num text-ink">
                      {formatMoney(item.unit_price, po.currency)}
                    </td>
                    <td className="px-3 py-2 text-right mono-num font-semibold text-ink">
                      {formatMoney(item.total_price, po.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-line bg-panel-3/60">
                  <td colSpan={6} className="px-3 py-2 text-right text-xs font-semibold text-ink">
                    Total
                  </td>
                  <td className="px-3 py-2 text-right mono-num font-bold text-ink">
                    {formatMoney(po.total_amount, po.currency)}
                  </td>
                </tr>
              </tfoot>
            </table>
          ) : (
            <p className="px-4 py-3 text-xs text-muted">No line items on this PO.</p>
          )}
        </div>
      )}

      {/* Rejection reason (shown to both Procurement and Finance) */}
      {isRejected && po.rejection_reason ? (
        <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger/10 p-2.5 text-xs text-danger-ink max-w-2xl">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <strong>Finance Feedback: </strong>
            {po.rejection_reason}
            {isProcurement ? (
              <span className="ml-1 text-muted">— correct this and use <em>Edit &amp; Resubmit</em> above.</span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Approved: case link inline hint */}
      {isApproved && po.case_id ? (
        <div className="flex items-center gap-1.5 text-xs text-ok">
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>Case created — upload the supplier invoice inside the case workspace.</span>
          <Link href={`/cases/${po.case_id}`} className="underline font-medium">
            Go to case <ArrowRight className="inline h-3 w-3" />
          </Link>
        </div>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// CREATE PURCHASE ORDER MODAL
// ---------------------------------------------------------------------------

function CreatePOModal({
  suppliers = [],
  onSupplierCreated,
  onClose,
  onSuccess,
}: {
  suppliers?: Supplier[];
  onSupplierCreated?: (supplier: Supplier) => void;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [poNumber, setPoNumber] = useState(`PO-${Date.now().toString().slice(-5)}`);
  const [supplierId, setSupplierId] = useState<string>(suppliers[0]?.id || "");
  const [orderDate, setOrderDate] = useState(new Date().toISOString().slice(0, 10));
  const [currency, setCurrency] = useState("PKR");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Quick-add supplier inline form
  const [addingSupplier, setAddingSupplier] = useState(false);
  const [newSupName, setNewSupName] = useState("");
  const [newSupCode, setNewSupCode] = useState("");
  const [newSupEmail, setNewSupEmail] = useState("");
  const [savingSupplier, setSavingSupplier] = useState(false);

  const handleSaveSupplier = async () => {
    if (!newSupName.trim()) {
      setError("Supplier name is required.");
      return;
    }
    setSavingSupplier(true);
    setError(null);
    try {
      const created = await createSupplier({
        name: newSupName.trim(),
        code: newSupCode.trim() || undefined,
        contact_email: newSupEmail.trim() || undefined,
      });
      onSupplierCreated?.(created);
      setSupplierId(created.id);
      setNewSupName("");
      setNewSupCode("");
      setNewSupEmail("");
      setAddingSupplier(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.message : "Failed to create supplier.");
    } finally {
      setSavingSupplier(false);
    }
  };

  const [items, setItems] = useState<CreatePurchaseOrderItemInput[]>([
    {
      line_item_id: "1",
      item_code: "",
      description: "",
      ordered_quantity: 1,
      unit: "pcs",
      unit_price: 0,
      total_price: 0,
    },
  ]);

  const addItem = () => {
    const nextIdx = items.length + 1;
    setItems((prev) => [
      ...prev,
      {
        line_item_id: String(nextIdx),
        item_code: "",
        description: "",
        ordered_quantity: 1,
        unit: "pcs",
        unit_price: 0,
        total_price: 0,
      },
    ]);
  };

  const removeItem = (i: number) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, idx) => idx !== i));
  };

  const updateItem = (i: number, field: keyof CreatePurchaseOrderItemInput, val: any) => {
    setItems((prev) => {
      const copy = [...prev];
      const target = { ...copy[i], [field]: val };
      if (field === "ordered_quantity" || field === "unit_price") {
        target.total_price = (Number(target.ordered_quantity) || 0) * (Number(target.unit_price) || 0);
      }
      copy[i] = target;
      return copy;
    });
  };

  const totalAmount = items.reduce((s, it) => s + (Number(it.total_price) || 0), 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poNumber.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await createPurchaseOrder({
        po_number: poNumber.trim(),
        supplier_id: supplierId || undefined,
        order_date: orderDate || undefined,
        currency,
        items: items.map((it, idx) => ({
          line_item_id: it.line_item_id || String(idx + 1),
          item_code: it.item_code || undefined,
          description: it.description || "Line Item",
          ordered_quantity: Number(it.ordered_quantity) || 1,
          unit: it.unit || "pcs",
          unit_price: Number(it.unit_price) || 0,
          total_price: Number(it.total_price) || 0,
        })),
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.message : "Failed to create PO");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[rgb(var(--ink)/0.45)] p-4 backdrop-blur-sm overflow-y-auto">
      <div className="animate-pop w-full max-w-2xl rounded-2xl border border-line bg-panel p-6 shadow-pop my-8">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-line pb-4">
          <div>
            <h3 className="font-display text-lg font-semibold text-ink flex items-center gap-2">
              <FilePlus className="h-5 w-5 text-accent" />
              Create Purchase Order
            </h3>
            <p className="text-xs text-muted mt-0.5">
              After Finance approves this PO, a reconciliation case opens automatically.
            </p>
          </div>
          <button onClick={onClose} className="btn btn-ghost btn-sm">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Flow hint */}
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-line bg-panel-2/50 px-4 py-2.5 text-xs text-muted">
          <span className="font-semibold text-ink">Flow:</span>
          <span>You fill &amp; submit</span>
          <ArrowRight className="h-3 w-3 shrink-0" />
          <span>Finance approves</span>
          <ArrowRight className="h-3 w-3 shrink-0" />
          <span className="text-ok font-semibold">Case opens</span>
          <ArrowRight className="h-3 w-3 shrink-0" />
          <span>You upload invoice into the case</span>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {/* PO metadata */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="block col-span-2">
              <span className="label text-xs">PO Number *</span>
              <input
                type="text"
                className="input h-9 text-xs"
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
                required
              />
            </label>

            <label className="block">
              <span className="label text-xs">Order Date *</span>
              <input
                type="date"
                className="input h-9 text-xs"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                required
              />
            </label>

            <label className="block">
              <span className="label text-xs">Currency</span>
              <select
                className="select h-9 text-xs w-full"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
              >
                {["PKR", "USD", "EUR", "GBP", "AED", "SAR"].map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="label text-xs">Supplier</span>
              <button
                type="button"
                onClick={() => setAddingSupplier((v) => !v)}
                className="text-xs font-semibold text-accent hover:underline flex items-center gap-1"
              >
                <Plus className="h-3.5 w-3.5" />
                {addingSupplier ? "Cancel" : "New supplier"}
              </button>
            </div>
            <select
              className="select h-9 text-xs w-full"
              value={supplierId}
              onChange={(e) => setSupplierId(e.target.value)}
            >
              <option value="">— No supplier selected —</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>

            {addingSupplier ? (
              <div className="rounded-lg border border-line bg-panel-2 p-3 space-y-2.5">
                <div className="grid gap-2 sm:grid-cols-3">
                  <input
                    className="input h-8 text-xs sm:col-span-1"
                    placeholder="Supplier name *"
                    value={newSupName}
                    onChange={(e) => setNewSupName(e.target.value)}
                    disabled={savingSupplier}
                  />
                  <input
                    className="input h-8 text-xs font-mono"
                    placeholder="Code (e.g. SUP-01)"
                    value={newSupCode}
                    onChange={(e) => setNewSupCode(e.target.value)}
                    disabled={savingSupplier}
                  />
                  <input
                    type="email"
                    className="input h-8 text-xs"
                    placeholder="Contact email (optional)"
                    value={newSupEmail}
                    onChange={(e) => setNewSupEmail(e.target.value)}
                    disabled={savingSupplier}
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={savingSupplier}
                    onClick={() => setAddingSupplier(false)}
                    className="btn btn-secondary btn-sm h-7 text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={savingSupplier || !newSupName.trim()}
                    onClick={handleSaveSupplier}
                    className="btn btn-primary btn-sm h-7 text-xs"
                  >
                    {savingSupplier ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
                    Save Supplier
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Line items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="label text-xs font-semibold text-ink">Line Items *</span>
              <button
                type="button"
                onClick={addItem}
                className="text-xs font-semibold text-accent hover:underline flex items-center gap-1"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Row
              </button>
            </div>

            {/* Column headers */}
            <div className="grid grid-cols-12 gap-2 px-3 text-[10px] font-semibold text-muted uppercase tracking-wide">
              <div className="col-span-2">Code</div>
              <div className="col-span-5">Description</div>
              <div className="col-span-1 text-right">Qty</div>
              <div className="col-span-1">Unit</div>
              <div className="col-span-2 text-right">Unit Price</div>
              <div className="col-span-1"></div>
            </div>

            <div className="divide-y divide-line/60 rounded-xl border border-line bg-panel-2/30 overflow-hidden">
              {items.map((item, idx) => (
                <div key={idx} className="p-2.5 grid grid-cols-12 gap-2 items-center text-xs">
                  <div className="col-span-2">
                    <input
                      type="text"
                      placeholder="ITEM-01"
                      className="input h-8 text-xs"
                      value={item.item_code ?? ""}
                      onChange={(e) => updateItem(idx, "item_code", e.target.value)}
                    />
                  </div>
                  <div className="col-span-5">
                    <input
                      type="text"
                      placeholder="Description *"
                      className="input h-8 text-xs"
                      value={item.description}
                      onChange={(e) => updateItem(idx, "description", e.target.value)}
                      required
                    />
                  </div>
                  <div className="col-span-1">
                    <input
                      type="number"
                      placeholder="1"
                      min="1"
                      className="input h-8 text-xs text-right"
                      value={item.ordered_quantity}
                      onChange={(e) => updateItem(idx, "ordered_quantity", Number(e.target.value))}
                      required
                    />
                  </div>
                  <div className="col-span-1">
                    <input
                      type="text"
                      placeholder="pcs"
                      className="input h-8 text-xs"
                      value={item.unit}
                      onChange={(e) => updateItem(idx, "unit", e.target.value)}
                    />
                  </div>
                  <div className="col-span-2">
                    <input
                      type="number"
                      placeholder="0.00"
                      step="0.01"
                      min="0"
                      className="input h-8 text-xs text-right"
                      value={item.unit_price}
                      onChange={(e) => updateItem(idx, "unit_price", Number(e.target.value))}
                      required
                    />
                  </div>
                  <div className="col-span-1 text-center">
                    <button
                      type="button"
                      onClick={() => removeItem(idx)}
                      disabled={items.length <= 1}
                      className="text-faint hover:text-danger disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-1">
              <span className="text-xs text-muted mr-2">Grand Total:</span>
              <span className="mono-num text-base font-bold text-ink">
                {currency} {totalAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          {error ? <p className="text-xs text-danger-ink">{error}</p> : null}

          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <button type="button" onClick={onClose} disabled={busy} className="btn btn-ghost btn-sm">
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || items.length === 0}
              className="btn btn-primary"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {busy ? "Submitting…" : "Submit for Finance Approval"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// RESUBMIT (Edit & Correct) MODAL — Rule 4 & 5
// ---------------------------------------------------------------------------

function ResubmitPOModal({
  po,
  suppliers = [],
  onClose,
  onSuccess,
}: {
  po: PurchaseOrderRecord;
  suppliers?: Supplier[];
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [supplierId, setSupplierId] = useState<string>(po.supplier_id || "");
  const [orderDate, setOrderDate] = useState(po.order_date || "");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [items, setItems] = useState<CreatePurchaseOrderItemInput[]>(
    po.items && po.items.length > 0
      ? po.items.map((it) => ({
          line_item_id: it.line_item_id,
          item_code: it.item_code || "",
          description: it.description,
          ordered_quantity: Number(it.ordered_quantity),
          unit: it.unit,
          unit_price: Number(it.unit_price),
          total_price: Number(it.total_price),
        }))
      : [{ line_item_id: "1", item_code: "", description: "", ordered_quantity: 1, unit: "pcs", unit_price: 0, total_price: 0 }]
  );

  const addItem = () => {
    const nextIdx = items.length + 1;
    setItems((prev) => [...prev, { line_item_id: String(nextIdx), item_code: "", description: "", ordered_quantity: 1, unit: "pcs", unit_price: 0, total_price: 0 }]);
  };

  const removeItem = (i: number) => {
    if (items.length <= 1) return;
    setItems((prev) => prev.filter((_, idx) => idx !== i));
  };

  const updateItem = (i: number, field: keyof CreatePurchaseOrderItemInput, val: any) => {
    setItems((prev) => {
      const copy = [...prev];
      const target = { ...copy[i], [field]: val };
      if (field === "ordered_quantity" || field === "unit_price") {
        target.total_price = (Number(target.ordered_quantity) || 0) * (Number(target.unit_price) || 0);
      }
      copy[i] = target;
      return copy;
    });
  };

  const totalAmount = items.reduce((s, it) => s + (Number(it.total_price) || 0), 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await resubmitPurchaseOrder(po.id, {
        supplier_id: supplierId || undefined,
        order_date: orderDate || undefined,
        currency: po.currency,
        notes: notes || undefined,
        items: items.map((it, idx) => ({
          line_item_id: it.line_item_id || String(idx + 1),
          item_code: it.item_code || undefined,
          description: it.description || "Line Item",
          ordered_quantity: Number(it.ordered_quantity) || 1,
          unit: it.unit || "pcs",
          unit_price: Number(it.unit_price) || 0,
          total_price: Number(it.total_price) || 0,
        })),
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.message : "Failed to resubmit PO");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[rgb(var(--ink)/0.45)] p-4 backdrop-blur-sm overflow-y-auto">
      <div className="animate-pop w-full max-w-2xl rounded-2xl border border-line bg-panel p-6 shadow-pop my-8">
        <div className="flex items-start justify-between border-b border-line pb-4">
          <div>
            <h3 className="font-display text-lg font-semibold text-ink">
              Correct &amp; Resubmit — {po.po_number}
            </h3>
            <p className="text-xs text-muted mt-0.5">
              This creates Revision #{po.revision_number + 1} and sends back to Finance.
            </p>
          </div>
          <button onClick={onClose} className="btn btn-ghost btn-sm">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Finance feedback banner */}
        {po.rejection_reason ? (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/10 p-3 text-xs text-danger-ink">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <strong className="block mb-0.5">Finance Feedback to Address:</strong>
              {po.rejection_reason}
            </div>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="label text-xs">Supplier</span>
              <select
                className="select h-9 text-xs w-full"
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
              >
                <option value="">— No supplier —</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="label text-xs">Order Date</span>
              <input
                type="date"
                className="input h-9 text-xs"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
              />
            </label>
          </div>

          {/* Line items */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="label text-xs font-semibold text-ink">Line Items</span>
              <button type="button" onClick={addItem} className="text-xs font-semibold text-accent hover:underline flex items-center gap-1">
                <Plus className="h-3.5 w-3.5" /> Add Row
              </button>
            </div>

            <div className="grid grid-cols-12 gap-2 px-3 text-[10px] font-semibold text-muted uppercase tracking-wide">
              <div className="col-span-2">Code</div>
              <div className="col-span-5">Description</div>
              <div className="col-span-1 text-right">Qty</div>
              <div className="col-span-1">Unit</div>
              <div className="col-span-2 text-right">Unit Price</div>
              <div className="col-span-1"></div>
            </div>

            <div className="divide-y divide-line/60 rounded-xl border border-line bg-panel-2/30 overflow-hidden">
              {items.map((item, idx) => (
                <div key={idx} className="p-2.5 grid grid-cols-12 gap-2 items-center text-xs">
                  <div className="col-span-2">
                    <input type="text" placeholder="Code" className="input h-8 text-xs" value={item.item_code ?? ""} onChange={(e) => updateItem(idx, "item_code", e.target.value)} />
                  </div>
                  <div className="col-span-5">
                    <input type="text" placeholder="Description *" className="input h-8 text-xs" value={item.description} onChange={(e) => updateItem(idx, "description", e.target.value)} required />
                  </div>
                  <div className="col-span-1">
                    <input type="number" min="1" className="input h-8 text-xs text-right" value={item.ordered_quantity} onChange={(e) => updateItem(idx, "ordered_quantity", Number(e.target.value))} required />
                  </div>
                  <div className="col-span-1">
                    <input type="text" placeholder="pcs" className="input h-8 text-xs" value={item.unit} onChange={(e) => updateItem(idx, "unit", e.target.value)} />
                  </div>
                  <div className="col-span-2">
                    <input type="number" step="0.01" min="0" className="input h-8 text-xs text-right" value={item.unit_price} onChange={(e) => updateItem(idx, "unit_price", Number(e.target.value))} required />
                  </div>
                  <div className="col-span-1 text-center">
                    <button type="button" onClick={() => removeItem(idx)} disabled={items.length <= 1} className="text-faint hover:text-danger disabled:opacity-30">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-1">
              <span className="text-xs text-muted mr-2">New Total:</span>
              <span className="mono-num text-base font-bold text-ink">
                {po.currency} {totalAmount.toLocaleString("en-US", { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          <label className="block">
            <span className="label text-xs">Correction Notes (optional)</span>
            <input
              type="text"
              placeholder="e.g. Updated item 2 price to match latest vendor quote."
              className="input h-8 text-xs"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>

          {error ? <p className="text-xs text-danger-ink">{error}</p> : null}

          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <button type="button" onClick={onClose} disabled={busy} className="btn btn-ghost btn-sm">
              Cancel
            </button>
            <button type="submit" disabled={busy || items.length === 0} className="btn btn-primary">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {busy ? "Submitting…" : `Resubmit Revision #${po.revision_number + 1}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
