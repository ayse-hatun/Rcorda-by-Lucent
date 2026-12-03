"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Loader2 } from "lucide-react";
import { createCase, ApiError } from "@/lib/api";

export function NewCaseButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setName("");
    setError(null);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const c = await createCase(name.trim());
      router.push(`/cases/${c.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.detail ?? err.message : "Failed to create case");
      setBusy(false);
    }
  };

  return (
    <>
      <button onClick={() => setOpen(true)} className="btn btn-primary">
        <Plus className="h-4 w-4" /> New case
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-[rgb(var(--ink)/0.45)] p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
          <div role="dialog" aria-modal="true" aria-labelledby="new-case-title" className="animate-pop w-full max-w-md rounded-2xl border border-line bg-panel p-6 shadow-pop">
            <h2 id="new-case-title" className="font-display text-xl font-semibold tracking-[-0.02em]">Open a new case</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-muted">
              Name it so your team knows what it is. The PO number fills in once you upload the purchase order.
            </p>
            <form onSubmit={submit} className="mt-5 space-y-4">
              <label className="block">
                <span className="label">Case name</span>
                <input
                  type="text"
                  className="input h-10"
                  placeholder="e.g. Steel order, Nov 2026"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  disabled={busy}
                  autoFocus
                />
              </label>
              {error ? <p role="alert" className="text-sm text-danger-ink">{error}</p> : null}
              <div className="flex justify-end gap-2">
                <button type="button" onClick={close} disabled={busy} className="btn btn-ghost">Cancel</button>
                <button type="submit" disabled={busy || !name.trim()} className="btn btn-primary">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {busy ? "Creating..." : "Create case"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
