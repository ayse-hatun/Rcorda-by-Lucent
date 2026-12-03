import { ExceptionsInbox } from "@/components/exceptions-inbox";
import { DataError, PageHeading } from "@/components/ui";
import { ServerApiError, serverApi } from "@/lib/server-api";
import type { ReconciliationException } from "@/lib/types";

export const dynamic = "force-dynamic";
export const revalidate = 30;

function first(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

const STATUSES = new Set(["OPEN", "UNDER_REVIEW", "RESOLVED", "REJECTED", "REOPENED"]);
const SEVERITIES = new Set(["CRITICAL", "WARNING", "INFO"]);
const QUEUES = new Set(["Stores", "Finance", "Procurement"]);

export default async function ExceptionsPage({
  searchParams,
}: {
  searchParams: { [key: string]: string | string[] | undefined };
}) {
  const statusParam = first(searchParams.status).toUpperCase();
  const severityParam = first(searchParams.severity).toUpperCase();
  const queueParam = first(searchParams.queue);

  let exceptions: ReconciliationException[] = [];
  let error: string | null = null;

  try {
    exceptions = await serverApi.exceptions();
  } catch (caught) {
    error =
      caught instanceof ServerApiError
        ? caught.detail ?? caught.message
        : "The exception index could not be reached.";
  }

  if (error) {
    return (
      <div className="space-y-5">
        <PageHeading
          eyebrow="Exception management"
          title="Exception inbox"
          description="Every persisted case with its exposure, evidence gaps, and owner."
        />
        <DataError
          title="The exception inbox is unavailable"
          message={error}
          hint="Confirm the API is running and /v1/reconciliation-exceptions responds."
        />
      </div>
    );
  }

  return (
    <ExceptionsInbox
      exceptions={exceptions}
      initialStatus={STATUSES.has(statusParam) ? statusParam : "ALL"}
      initialSeverity={SEVERITIES.has(severityParam) ? severityParam : "ALL"}
      initialQueue={QUEUES.has(queueParam) ? queueParam : "ALL"}
    />
  );
}
