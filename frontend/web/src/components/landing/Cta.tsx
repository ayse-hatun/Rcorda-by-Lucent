"use client";
import { useState, type FormEvent } from "react";
import { wrap } from "./shared";

type State = "idle" | "sending" | "done" | "error";

export default function Cta() {
  const [state, setState] = useState<State>("idle");
  const [msg, setMsg] = useState("");

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (state === "sending") return;
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setState("sending");
    try {
      const r = await fetch("/api/early-access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Something went wrong. Please try again.");
      setMsg(`Got it. We'll write to ${email} when early access opens.`);
      setState("done");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      setState("error");
    }
  }

  return (
    <section id="access" className="scroll-mt-16 pb-24 sm:pb-32">
      <div className={wrap}>
        <div className="grid items-center gap-10 rounded-3xl border border-line bg-panel p-8 shadow-card sm:p-12 lg:grid-cols-2 lg:gap-16">
          <h2 className="font-display text-[clamp(1.9rem,3.8vw,3rem)] font-semibold leading-[1.04] tracking-[-0.04em]">
            Close the gap between ordered and billed.
          </h2>
          <div>
            <form className="flex flex-col gap-3 sm:flex-row" onSubmit={onSubmit}>
              <label className="sr-only" htmlFor="rc-email">Work email</label>
              <input id="rc-email" name="email" type="email" required placeholder="you@company.com" autoComplete="email" disabled={state === "done"} className="input h-11 flex-1" />
              <button className="btn btn-primary h-11 px-5" disabled={state === "sending" || state === "done"}>
                {state === "sending" ? "Sending..." : "Get early access"}
              </button>
            </form>
            <div aria-live="polite" className="min-h-6">
              {state === "done" && <p className="mt-3 text-sm font-medium text-ok-ink">{msg}</p>}
              {state === "error" && <p className="mt-3 text-sm font-medium text-danger-ink">{msg}</p>}
            </div>
            <p className="mt-2 text-[13px] text-faint">Early access is open for USD procurement teams (multi-currency on roadmap).</p>
          </div>
        </div>
      </div>
    </section>
  );
}
