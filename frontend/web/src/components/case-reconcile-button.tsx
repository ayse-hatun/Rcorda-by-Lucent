"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";

import { ApiError, reconcileCase } from "@/lib/api";
import { useToast } from "./providers";

export function CaseReconcileButton({ caseId }: { caseId: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  const run = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await reconcileCase(caseId);
      toast({
        title:
          result.outcome === "NEEDS_REVIEW"
            ? "Documents need review"
            : `Reconciliation ${result.run_status?.toLowerCase() ?? "complete"}`,
        description: result.message,
        tone: result.outcome === "NEEDS_REVIEW" ? "info" : "success",
      });
      router.refresh();
    } catch (error) {
      toast({
        title: "Reconciliation failed",
        description:
          error instanceof ApiError ? error.detail ?? error.message : "Please try again.",
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={run}
      disabled={busy}
      className="btn btn-primary btn-sm"
      title="Run reconciliation"
    >
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <RefreshCw className="h-3.5 w-3.5" />
      )}
      Reconcile
    </button>
  );
}
