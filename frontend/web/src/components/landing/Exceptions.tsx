"use client";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { SCENARIOS, buildScenario, type ScenarioKey } from "./reconcile";
import { wrap } from "./shared";

export default function Exceptions() {
  const [key, setKey] = useState<ScenarioKey>("partial");
  const s = buildScenario(key);
  return (
    <section id="exceptions" className="scroll-mt-16 border-y border-line bg-panel-2 py-24 sm:py-32">
      <div className={wrap}>
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div className="max-w-2xl">
            <h2 className="font-display text-[clamp(2rem,4.2vw,3.25rem)] font-semibold leading-[1.02] tracking-[-0.04em]">
              Every mismatch, named.
            </h2>
            <p className="mt-5 text-lg leading-relaxed text-muted">
              Recorda doesn&apos;t hand you a score. It hands you a reason. Pick a scenario to see one.
            </p>
          </div>
          <div role="group" aria-label="Scenario" className="flex gap-1 rounded-xl border border-line bg-panel p-1">
            {SCENARIOS.map((sc) => (
              <button
                key={sc.key}
                type="button"
                aria-pressed={sc.key === key}
                onClick={() => setKey(sc.key)}
                className={cn(
                  "rounded-lg px-3.5 py-2 text-sm font-medium transition-colors",
                  sc.key === key ? "bg-ink text-bg" : "text-muted hover:text-ink",
                )}
              >
                {sc.label}
              </button>
            ))}
          </div>
        </div>

        <div key={key} aria-live="polite" className="mt-10">
          <ol className={cn("m-0 grid list-none gap-3 p-0 sm:grid-cols-2", s.docs.length === 5 ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
            {s.docs.map((d, i) => (
              <li
                key={`${d.k}-${i}`}
                className={cn(
                  "relative rounded-xl border bg-panel p-5",
                  d.flag ? "border-danger shadow-[0_0_0_3px_rgb(var(--danger)/0.14)]" : "border-line",
                )}
              >
                <div className="flex h-8 items-center justify-between">
                  <span className="font-display text-2xl font-semibold tracking-[-0.03em]">{d.k}</span>
                  {d.flag ? <span className="badge badge-danger">Differs</span> : <span className="text-[13px] text-faint">{d.say}</span>}
                </div>
                <p className="mono-num mb-4 mt-1 text-[13px] text-muted">{d.ref}</p>
                <dl className="m-0 flex gap-6 text-sm">
                  <div>
                    <dt className="text-xs text-faint">Qty</dt>
                    <dd className={cn("mono-num m-0 font-medium", d.flag && "text-danger-ink")}>{d.qty}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-faint">Unit</dt>
                    <dd className={cn("mono-num m-0 font-medium", d.flag && "text-danger-ink")}>${(d.price / 100).toFixed(2)}</dd>
                  </div>
                </dl>
              </li>
            ))}
          </ol>

          <div role="status" className="mt-3 flex flex-wrap items-end justify-between gap-6 rounded-2xl bg-[#0d1220] p-7 text-white sm:p-8">
            <div>
              <span className="mono-num text-[13px] text-[#ff9a85]">{s.rule}</span>
              <h3 className="mt-2 font-display text-[1.65rem] font-semibold leading-tight tracking-[-0.03em]">{s.title}</h3>
              <p className="mt-2 max-w-[52ch] text-[15px] leading-relaxed text-[#aab4c8]">{s.why}</p>
            </div>
            <div className="text-right">
              <span className="block text-[13px] text-[#aab4c8]">at risk</span>
              <span className="font-display text-[2.6rem] font-semibold leading-none tracking-[-0.04em]">{s.amount}</span>
            </div>
          </div>
        </div>
        <p className="mt-6 text-[15px] text-muted">
          Also caught: over-delivery, missing documents, partial and late deliveries, and a replayable history of every check.
        </p>
        <p className="mt-1 text-[13px] text-faint">Sample data. Amounts use exact cents.</p>
      </div>
    </section>
  );
}
