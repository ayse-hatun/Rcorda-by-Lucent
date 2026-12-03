import Link from "next/link";
import { ArrowUpRight, FileText, Plus } from "lucide-react";
import { serverApi } from "@/lib/server-api";
import { NewCaseButton } from "@/components/new-case-button";
import { CasesTable } from "@/components/cases-table";
import { cn } from "@/lib/cn";
import type { CaseRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

function Tile({ href, label, value, hint, tone }: { href: string; label: string; value: number; hint: string; tone?: "danger" | "accent" }) {
  const clear = value === 0;
  return (
    <Link href={href} className="group relative grid grid-cols-[1fr_auto] items-center gap-x-4 px-6 py-4 transition-colors hover:bg-panel-2 sm:block sm:py-5">
      <ArrowUpRight className="absolute right-5 top-5 hidden h-4 w-4 text-faint opacity-0 transition-opacity group-hover:opacity-100 sm:block" />
      <p className="col-start-1 row-start-1 m-0 text-sm text-muted">{label}</p>
      <p
        className={cn(
          "mono-num col-start-2 row-span-2 row-start-1 m-0 font-display text-[2rem] font-semibold leading-none tracking-[-0.04em] sm:mt-2 sm:text-[2.5rem]",
          clear ? "text-faint" : tone === "danger" ? "text-danger-ink" : "text-ink",
        )}
      >
        {value}
      </p>
      <p className="col-start-1 row-start-2 m-0 mt-1 text-[13px] text-faint sm:mt-2">{clear ? "All clear" : hint}</p>
    </Link>
  );
}

export default async function DashboardPage() {
  const [cases, user, metrics] = await Promise.all([
    serverApi.cases().catch(() => [] as CaseRecord[]),
    serverApi.me().catch(() => null),
    serverApi.metrics().catch(() => null),
  ]);

  const isAdmin = user?.role === "ADMIN";
  const isPO = user?.role === "PO" || isAdmin;
  const canExportExcel = user?.role === "FINANCE" || isAdmin;
  const active = cases.filter((c) => c.status !== "CLOSED").length;
  const exceptions = metrics?.open_exceptions ?? 0;
  const review = metrics?.documents_awaiting_review ?? 0;
  const first = user?.full_name?.split(" ")[0];

  const summary =
    exceptions + review > 0
      ? [
          exceptions ? `${exceptions} ${exceptions === 1 ? "exception" : "exceptions"}` : null,
          review ? `${review} ${review === 1 ? "document" : "documents"} to review` : null,
        ]
          .filter(Boolean)
          .join(" and ") + " waiting."
      : "Nothing is waiting on you right now.";

  return (
    <div className="mx-auto max-w-[1080px] space-y-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-[2rem] font-semibold leading-tight tracking-[-0.035em]">
            {first ? `Welcome back, ${first}` : "Dashboard"}
          </h1>
          <p className="mt-1.5 text-base text-muted">{summary}</p>
        </div>
        {isAdmin ? (
          <NewCaseButton />
        ) : isPO ? (
          <Link href="/purchase-orders?create=1" className="btn btn-primary">
            <Plus className="h-4 w-4" /> New Purchase Order
          </Link>
        ) : null}
      </header>

      <div className="grid grid-cols-1 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-panel sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <Tile href="/exceptions?status=OPEN" label="Open exceptions" value={exceptions} hint="Mismatches to resolve" tone="danger" />
        <Tile href="/documents?status=INGESTED" label="Awaiting review" value={review} hint="Documents to check" />
        <Tile href="#cases" label="Active cases" value={active} hint="In progress" />
      </div>

      {cases.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-line-strong px-6 py-16 text-center">
          <span className="grid h-11 w-11 place-items-center rounded-full bg-panel-3 text-muted">
            <FileText className="h-5 w-5" />
          </span>
          <h2 className="font-display text-xl font-semibold tracking-[-0.02em]">Start with a purchase order</h2>
          <p className="max-w-sm text-sm leading-relaxed text-muted">
            {isPO
              ? "A case holds one purchase order and everything that arrives against it. Create one to begin."
              : "Procurement opens a case for each purchase order. When one is ready you can upload your documents to it."}
          </p>
          {isAdmin ? (
          <NewCaseButton />
        ) : isPO ? (
          <Link href="/purchase-orders?create=1" className="btn btn-primary">
            <Plus className="h-4 w-4" /> New Purchase Order
          </Link>
        ) : null}
        </div>
      ) : (
        <CasesTable cases={cases} canExportExcel={canExportExcel} />
      )}
    </div>
  );
}
