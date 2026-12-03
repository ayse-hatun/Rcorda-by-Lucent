"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, PackageCheck, X } from "lucide-react";

import { listCases, listPurchaseOrders } from "@/lib/api";
import type { CaseRecord, PurchaseOrderRecord, UserRecord } from "@/lib/types";

interface DepartmentPopup {
  id: string;
  kind: "approved" | "stores";
  title: string;
  body: string;
  href: string;
  cta: string;
}

const POPUP_DURATION_MS = 10_000;
const POLL_INTERVAL_MS = 10_000;

function readSeen(key: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? new Set(parsed) : new Set();
  } catch {
    return new Set();
  }
}

function markSeen(key: string, ids: string[]) {
  if (typeof window === "undefined" || ids.length === 0) return;
  try {
    const existing = readSeen(key);
    ids.forEach((id) => existing.add(id));
    window.localStorage.setItem(key, JSON.stringify(Array.from(existing).slice(-100)));
  } catch {
    /* ignore quota errors */
  }
}

export function DepartmentNotifications({ user }: { user: UserRecord | null }) {
  const [popups, setPopups] = useState<DepartmentPopup[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t) {
      clearTimeout(t);
      timersRef.current.delete(id);
    }
    setPopups((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const pushPopup = useCallback(
    (popup: DepartmentPopup) => {
      setPopups((prev) => {
        if (prev.some((p) => p.id === popup.id)) return prev;
        return [popup, ...prev].slice(0, 3);
      });
      if (!timersRef.current.has(popup.id)) {
        const timer = setTimeout(() => {
          dismiss(popup.id);
        }, POPUP_DURATION_MS);
        timersRef.current.set(popup.id, timer);
      }
    },
    [dismiss],
  );

  const checkUpdates = useCallback(async () => {
    if (!user) return;
    const role = user.role;

    // 1. Procurement (and Admin): alert when Finance approves a PO -> Case begins
    if (role === "PO" || role === "ADMIN") {
      try {
        const approvedPOs = (await listPurchaseOrders({ status: "APPROVED" })) as PurchaseOrderRecord[];
        const seenKey = `recorda_seen_po_approved_${user.id}`;
        const seen = readSeen(seenKey);
        const fresh = approvedPOs.filter((po) => po.case_id && !seen.has(po.id));
        if (fresh.length > 0) {
          markSeen(
            seenKey,
            fresh.map((po) => po.id),
          );
          for (const po of fresh.slice(0, 2)) {
            pushPopup({
              id: `po-approved-${po.id}`,
              kind: "approved",
              title: `Case Approved (${po.po_number})`,
              body: `Finance approved ${po.po_number} and your case is now active. Check it for more info.`,
              href: `/cases/${po.case_id}`,
              cta: "Open Case",
            });
          }
        }
      } catch {
        /* silent network error during poll */
      }
    }

    // 2. Stores (and Admin): remind when a new open case awaits DC / GRN upload
    if (role === "STORES" || role === "ADMIN") {
      try {
        const cases: CaseRecord[] = await listCases();
        const seenKey = `recorda_seen_stores_case_${user.id}`;
        const seen = readSeen(seenKey);
        const waitingForStores = cases.filter((c) => {
          if (c.status !== "OPEN" || seen.has(c.id)) return false;
          const docTypes = new Set(c.documents.map((d) => d.document_type));
          return !docTypes.has("DELIVERY_CHALLAN") || !docTypes.has("GOODS_RECEIPT_NOTE");
        });
        if (waitingForStores.length > 0) {
          markSeen(
            seenKey,
            waitingForStores.map((c) => c.id),
          );
          for (const c of waitingForStores.slice(0, 2)) {
            pushPopup({
              id: `stores-case-${c.id}`,
              kind: "stores",
              title: `New Case ${c.case_number}`,
              body: `PO ${c.po_number ?? c.name} is active. Upload Delivery Challan / GRN once goods are received.`,
              href: c.po_number ? `/upload?po=${encodeURIComponent(c.po_number)}` : `/cases/${c.id}`,
              cta: "Upload Docs",
            });
          }
        }
      } catch {
        /* silent network error during poll */
      }
    }
  }, [user, pushPopup]);

  useEffect(() => {
    if (!user) return;
    checkUpdates();

    const interval = setInterval(checkUpdates, POLL_INTERVAL_MS);
    const onFocus = () => checkUpdates();
    const onVisibility = () => {
      if (document.visibilityState === "visible") checkUpdates();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [user, checkUpdates]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    };
  }, []);

  if (popups.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-5 right-5 z-[90] flex w-full max-w-sm flex-col gap-3 px-4 sm:px-0"
    >
      {popups.map((popup) => {
        const isApproved = popup.kind === "approved";
        return (
          <div
            key={popup.id}
            role="status"
            className="animate-pop relative overflow-hidden rounded-2xl border border-line bg-panel p-4 shadow-pop"
          >
            <div className="flex items-start gap-3">
              <span
                className={
                  isApproved
                    ? "grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-ok-soft text-ok-ink"
                    : "grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-ink"
                }
              >
                {isApproved ? <CheckCircle2 className="h-5 w-5" /> : <PackageCheck className="h-5 w-5" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{popup.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-muted">{popup.body}</p>
                <div className="mt-3 flex items-center gap-3">
                  <Link
                    href={popup.href}
                    onClick={() => dismiss(popup.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
                  >
                    {popup.cta}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => dismiss(popup.id)}
                    className="text-xs text-faint hover:text-ink"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close notification"
                onClick={() => dismiss(popup.id)}
                className="rounded-md p-1 text-faint transition-colors hover:bg-panel-3 hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div
              className={
                isApproved
                  ? "absolute bottom-0 left-0 h-1 bg-ok"
                  : "absolute bottom-0 left-0 h-1 bg-accent"
              }
              style={{
                width: "100%",
                animation: `shrinkWidth ${POPUP_DURATION_MS}ms linear forwards`,
              }}
            />
          </div>
        );
      })}
      <style jsx>{`
        @keyframes shrinkWidth {
          from {
            width: 100%;
          }
          to {
            width: 0%;
          }
        }
      `}</style>
    </div>
  );
}
