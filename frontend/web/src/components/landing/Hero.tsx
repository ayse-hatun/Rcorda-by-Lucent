import { GridPulse } from "@/components/ui/grid-pulse";
import { wrap } from "./shared";
import ProductWindow from "./ProductWindow";

/** A halo in the page colour, so lit cells never crowd the letters. */
const guard =
  "[text-shadow:0_0_6px_rgb(var(--bg)),0_0_16px_rgb(var(--bg)),0_0_34px_rgb(var(--bg)),0_0_56px_rgb(var(--bg))]";

export default function Hero({ authed = false }: { authed?: boolean }) {
  return (
    <section id="top" className="relative -mt-16 overflow-hidden pt-16">
      <GridPulse />
      <div className={`${wrap} relative z-10 pb-20 pt-16 sm:pt-24`}>
        <h1
          data-grid-avoid
          className={`max-w-4xl font-display text-[clamp(2.9rem,7.4vw,6rem)] font-semibold leading-[0.95] tracking-[-0.045em] text-ink ${guard}`}
        >
          One record trail.
          <br />
          Clear decisions.
        </h1>
        <p
          data-grid-avoid
          className={`mt-7 max-w-[46ch] text-[clamp(1.05rem,1.5vw,1.3rem)] leading-relaxed text-muted ${guard}`}
        >
          Recorda reads your purchase orders, delivery challans, goods receipts and invoices, lines them up, and shows exactly where they disagree. Before anyone pays.
        </p>
        <div className="mt-9 flex flex-wrap items-center gap-3">
          <a className="btn btn-primary btn-lg" href="#access">Get early access</a>
          {authed ? (
            <a className="btn btn-secondary btn-lg" href="/app">Open workspace</a>
          ) : (
            <a className="btn btn-secondary btn-lg bg-bg/80 backdrop-blur" href="/login">Sign in</a>
          )}
        </div>
        <div className="mt-16 sm:mt-20">
          <ProductWindow />
        </div>
      </div>
    </section>
  );
}
