import { History, ShieldCheck, Users, type LucideIcon } from "lucide-react";
import { wrap } from "./shared";

const FIELDS = [
  ["Supplier", "Northgate Packaging", "AI read"],
  ["Quantity received", "460", "Corrected by Stores"],
  ["Invoice total", "$6,200.00", "AI read"],
] as const;

const SAFEGUARDS: { title: string; body: string; Icon: LucideIcon }[] = [
  { title: "Tenant isolation", body: "Your documents are never used to train public AI models.", Icon: ShieldCheck },
  { title: "Immutable audit trail", body: "Original PDFs and images stay untouched, with timestamped provenance logs.", Icon: History },
  { title: "Role-based access", body: "Granular permissions across Procurement, Stores, Finance and Management.", Icon: Users },
];

export default function Trust() {
  return (
    <section id="trust" className="scroll-mt-16 py-24 sm:py-32">
      <div className={wrap}>
        <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-20">
          <div>
            <h2 className="font-display text-[clamp(2rem,4.2vw,3.25rem)] font-semibold leading-[1.02] tracking-[-0.04em]">
              AI reads. Rules decide. People approve.
            </h2>
            <p className="mt-5 max-w-[52ch] text-lg leading-relaxed text-muted">
              Extraction is probabilistic, so Recorda never lets it make the call. Every figure is marked as read by AI or corrected by a person, and reconciliation runs on explicit rules you can read. Recorda never approves a payment.
            </p>
            <p className="mt-4 text-[15px] text-faint">Built for procurement, stores, finance and managers.</p>
          </div>
          <div className="grid gap-3">
            {FIELDS.map(([label, value, who]) => (
              <div key={label} className="flex items-center justify-between gap-4 rounded-xl border border-line bg-panel px-5 py-4 shadow-card">
                <div>
                  <p className="m-0 text-[13px] text-muted">{label}</p>
                  <p className="mono-num m-0 mt-0.5 text-lg font-medium">{value}</p>
                </div>
                <span className={who === "AI read" ? "badge badge-accent" : "badge badge-warn"}>{who}</span>
              </div>
            ))}
          </div>
        </div>

        <ul className="m-0 mt-20 grid list-none gap-x-10 gap-y-8 border-t border-line p-0 pt-10 md:grid-cols-3">
          {SAFEGUARDS.map(({ title, body, Icon }) => (
            <li key={title} className="flex gap-4">
              <Icon className="mt-0.5 h-5 w-5 shrink-0 text-accent" strokeWidth={1.8} aria-hidden="true" />
              <div>
                <h3 className="m-0 font-display text-base font-semibold tracking-[-0.02em]">{title}</h3>
                <p className="mt-1 text-[15px] leading-relaxed text-muted">{body}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
