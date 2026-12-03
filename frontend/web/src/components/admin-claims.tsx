"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, ClipboardCheck, Loader2, RotateCcw, X } from "lucide-react";

import { ApiError, decideCaseClaim, listPendingCaseClaims } from "@/lib/api";
import { roleLabel } from "@/lib/auth";
import type { AuthRole, CaseReviewClaim } from "@/lib/types";
import { useToast } from "./providers";
import {
  Badge,
  DocumentTypeChip,
  EmptyState,
  PageHeading,
} from "./ui";
import { Modal } from "./modal";

type Decision = "APPROVED" | "REJECTED";

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.detail ?? error.message;
  return error instanceof Error ? error.message : "Something went wrong.";
}

function formatWhen(value: string | null): string {
  if (!value) return "-";
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function AdminClaims() {
  const { toast } = useToast();
  const [claims, setClaims] = useState<CaseReviewClaim[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [target, setTarget] = useState<CaseReviewClaim | null>(null);
  const [decision, setDecision] = useState<Decision>("APPROVED");
  const [note, setNote] = useState("");
  const [modalError, setModalError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      setClaims(await listPendingCaseClaims());
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openDecision = (claim: CaseReviewClaim, next: Decision) => {
    setTarget(claim);
    setDecision(next);
    setNote("");
    setModalError(null);
  };

  const closeDecision = () => {
    if (busy) return;
    setTarget(null);
    setModalError(null);
  };

  const submit = async () => {
    if (!target) return;
    if (decision === "REJECTED" && !note.trim()) {
      setModalError("Explain why the claim is being rejected.");
      return;
    }
    setBusy(target.id);
    setModalError(null);
    try {
      await decideCaseClaim(target.id, decision, note.trim() || undefined);
      setClaims((current) =>
        (current ?? []).filter((claim) => claim.id !== target.id)
      );
      toast({
        title: decision === "APPROVED" ? "Claim approved" : "Claim rejected",
        description:
          decision === "APPROVED"
            ? "The requester can now delete and replace the document."
            : "The requester cannot delete the document.",
        tone: "success",
      });
      setTarget(null);
    } catch (error) {
      setModalError(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeading
        eyebrow="Administration"
        title="Claim review"
        description="Approve or reject requests to replace documents in a case. Approval unlocks deletion for the requester only."
        actions={
          <button type="button" onClick={load} className="btn btn-secondary">
            <RotateCcw className="h-4 w-4" />
            Refresh
          </button>
        }
      />

      {loadError ? (
        <div className="card p-6">
          <p className="text-[12px] text-danger-ink">{loadError}</p>
          <button type="button" onClick={load} className="btn btn-secondary btn-sm mt-3">
            <RotateCcw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      ) : (
        <div className="table-shell">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
            <div>
              <h2 className="text-[14px] font-semibold text-ink">Pending claims</h2>
              <p className="mt-0.5 text-[10.5px] text-muted">
                {claims
                  ? `${claims.length} claim${claims.length === 1 ? "" : "s"} awaiting a decision`
                  : "Loading..."}
              </p>
            </div>
            <Badge tone="warn">Administrator only</Badge>
          </div>
          {claims === null ? (
            <div className="flex items-center justify-center gap-2 py-16 text-[12px] text-muted">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading claims
            </div>
          ) : claims.length === 0 ? (
            <div className="p-5">
              <EmptyState
                compact
                icon={ClipboardCheck}
                title="No pending claims"
                description="Document replacement requests from case owners will appear here."
              />
            </div>
          ) : (
            <div className="scroll-x">
              <table className="w-full min-w-[820px] text-left text-[12px]">
                <thead>
                  <tr className="border-b border-line text-[9.5px] uppercase tracking-[0.08em] text-faint">
                    <th className="min-w-[210px] px-4 py-2.5 font-semibold">Case</th>
                    <th className="min-w-[180px] px-4 py-2.5 font-semibold">Document</th>
                    <th className="min-w-[160px] px-4 py-2.5 font-semibold">Requested by</th>
                    <th className="min-w-[280px] px-4 py-2.5 font-semibold">Reason</th>
                    <th className="min-w-[150px] px-4 py-2.5 font-semibold">Requested</th>
                    <th className="min-w-[170px] px-4 py-2.5 text-right font-semibold">Decision</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/70">
                  {claims.map((claim) => (
                    <tr key={claim.id} className="align-top transition-colors hover:bg-panel-2/30">
                      <td className="px-4 py-3">
                        <Link
                          href={`/cases/${claim.case_id}`}
                          className="font-mono text-[10.5px] font-semibold text-accent hover:underline"
                        >
                          {claim.case_number ?? claim.case_id.slice(0, 8)}
                        </Link>
                        <p className="mt-0.5 font-medium text-ink">{claim.case_name}</p>
                        {claim.case_status ? (
                          <p className="mt-0.5 text-[10px] text-muted">
                            Case status: {claim.case_status}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        {claim.document_type ? (
                          <DocumentTypeChip type={claim.document_type} />
                        ) : (
                          <Badge tone="neutral">Document</Badge>
                        )}
                        <p className="mt-1 font-mono text-[10px] text-muted">
                          {claim.document_number ?? claim.document_id?.slice(0, 8) ?? "-"}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-ink">{claim.requested_by_name}</p>
                        <p className="text-[10px] text-muted">{claim.requested_by_email}</p>
                        <p className="mt-0.5 text-[10px] text-faint">
                          {roleLabel(claim.requested_by_role as AuthRole) ||
                            claim.requested_by_role}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="max-w-[360px] whitespace-pre-wrap text-[11.5px] leading-5 text-muted">
                          {claim.reason}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-[10.5px] text-muted">
                        {formatWhen(claim.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDecision(claim, "APPROVED")}
                            disabled={busy !== null}
                            className="btn btn-secondary btn-sm"
                          >
                            <Check className="h-3.5 w-3.5" />
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => openDecision(claim, "REJECTED")}
                            disabled={busy !== null}
                            className="btn btn-outline-danger btn-sm"
                          >
                            <X className="h-3.5 w-3.5" />
                            Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Modal
        open={target !== null}
        onClose={closeDecision}
        title={decision === "APPROVED" ? "Approve review claim" : "Reject review claim"}
        description={
          target
            ? `${target.requested_by_name} requested to replace ${target.document_type ?? "a document"} in ${target.case_number ?? "the case"}.`
            : undefined
        }
        footer={
          <>
            <button
              type="button"
              onClick={closeDecision}
              disabled={busy !== null}
              className="btn btn-secondary btn-sm"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={busy !== null}
              className={decision === "APPROVED" ? "btn btn-primary btn-sm" : "btn btn-danger btn-sm"}
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {decision === "APPROVED" ? "Approve claim" : "Reject claim"}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-xl border border-line bg-panel-2/40 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
              Requested reason
            </p>
            <p className="mt-1 text-[12px] leading-5 text-ink">{target?.reason}</p>
          </div>
          <label className="block">
            <span className="label">
              {decision === "APPROVED" ? "Note (optional)" : "Rejection reason"}
            </span>
            <textarea
              className="input min-h-[90px]"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              disabled={busy !== null}
              placeholder={
                decision === "APPROVED"
                  ? "Add context for the requester and audit trail."
                  : "Explain what the requester should do instead."
              }
            />
          </label>
          {modalError ? <p className="text-[12px] text-danger-ink">{modalError}</p> : null}
        </div>
      </Modal>
    </div>
  );
}
