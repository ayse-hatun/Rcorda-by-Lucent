"use client";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { wrap } from "./shared";
import { MatchVisual, ReadVisual, ReconcileVisual, ReportExportVisual, ResolveVisual, UploadVisual, VerifyVisual } from "./StepVisuals";

const STEPS = [
  { title: "Upload", body: "Drop in the original documents. They are kept untouched, always.", Visual: UploadVisual },
  { title: "Read", body: "OCR identifies each document type and pulls out the fields and line items.", Visual: ReadVisual },
  { title: "Verify", body: "A person confirms or corrects anything the AI wasn't sure about.", Visual: VerifyVisual },
  { title: "Match", body: "Related documents are linked to the right order, including split deliveries.", Visual: MatchVisual },
  { title: "Reconcile", body: "Fixed business rules compare quantities, prices and references.", Visual: ReconcileVisual },
  { title: "Resolve", body: "Each exception carries its evidence and history until it's closed.", Visual: ResolveVisual },
  { title: "Report & Export", body: "One click for an AI brief of what was found, one for an audit-ready Excel workbook.", Visual: ReportExportVisual },
];

export default function HowItWorks() {
  const [active, setActive] = useState(0);
  const items = useRef<(HTMLLIElement | null)[]>([]);

  useEffect(() => {
    const io = new IntersectionObserver(
      (entries) => {
        for (const en of entries) {
          if (en.isIntersecting) setActive(Number((en.target as HTMLElement).dataset.i));
        }
      },
      { rootMargin: "-42% 0px -48% 0px" },
    );
    items.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <section id="flow" className="scroll-mt-16 py-24 sm:py-32">
      <div className={wrap}>
        <div className="max-w-2xl">
          <h2 className="font-display text-[clamp(2rem,4.2vw,3.25rem)] font-semibold leading-[1.02] tracking-[-0.04em]">
            From a pile of files to a decision
          </h2>
          <p className="mt-5 text-lg leading-relaxed text-muted">
            Seven steps, in order. Nothing moves forward until the step before it is settled.
          </p>
        </div>

        <div className="mt-16 grid gap-x-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <ol className="m-0 list-none p-0">
            {STEPS.map(({ title, body, Visual }, i) => (
              <li
                key={title}
                data-i={i}
                ref={(el) => {
                  items.current[i] = el;
                }}
                className={cn(
                  "relative border-l-2 py-6 pl-8 transition-colors duration-300 lg:min-h-[34vh] lg:py-10",
                  i <= active ? "border-accent" : "border-line",
                )}
              >
                <span
                  className={cn(
                    "mono-num absolute -left-[13px] top-7 grid h-6 w-6 place-items-center rounded-full border-2 bg-bg text-[11px] font-semibold transition-colors duration-300 lg:top-11",
                    i <= active ? "border-accent text-accent" : "border-line text-faint",
                    i === active && "bg-accent text-accent-contrast",
                  )}
                >
                  {i + 1}
                </span>
                <h3 className={cn("font-display text-2xl font-semibold tracking-[-0.03em] transition-colors duration-300", i === active ? "text-ink" : "lg:text-faint")}>
                  {title}
                </h3>
                <p className={cn("mt-2 max-w-[38ch] text-base leading-relaxed transition-colors duration-300", i === active ? "text-muted" : "text-muted lg:text-faint")}>{body}</p>
                <div className="mt-6 rounded-2xl border border-line bg-panel-2 p-4 lg:hidden">
                  <Visual />
                </div>
              </li>
            ))}
          </ol>

          <div className="relative hidden lg:block">
            <div className="sticky top-28">
              <div className="overflow-hidden rounded-2xl border border-line bg-panel shadow-pop">
                <div className="flex items-center justify-between border-b border-line px-5 py-3 text-[13px]">
                  <span className="font-medium">{STEPS[active].title}</span>
                  <span className="mono-num text-faint">Step {active + 1} of {STEPS.length}</span>
                </div>
                <div className="relative h-[29rem] bg-panel-2 p-6 [background-image:radial-gradient(rgb(var(--line))_1px,transparent_1px)] [background-size:18px_18px]">
                  {STEPS.map(({ title, Visual }, i) => (
                    <div
                      key={title}
                      aria-hidden={i !== active}
                      className={cn(
                        "absolute inset-6 transition-all duration-500 ease-out",
                        i === active ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-3 opacity-0",
                      )}
                    >
                      <Visual />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
