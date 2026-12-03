import { notFound } from "next/navigation";

import { ExceptionWorkspace } from "@/components/exception-workspace";
import { DataError } from "@/components/ui";
import { reportDocumentData } from "@/lib/domain";
import { ServerApiError, serverApi } from "@/lib/server-api";
import type {
  EvidenceDocument,
  ReconciliationException,
  ReconciliationReport,
} from "@/lib/types";

export const dynamic = "force-dynamic";
export const revalidate = 30;

export default async function ExceptionDetailPage({
  params,
}: {
  params: { id: string };
}) {
  let exception: ReconciliationException;
  try {
    exception = await serverApi.exception(params.id);
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 404) notFound();
    return (
      <DataError
        title="This exception could not load"
        message={
          error instanceof ServerApiError
            ? error.detail ?? error.message
            : "The exception endpoint did not respond."
        }
        hint={`Requested case: ${params.id}`}
      />
    );
  }

  const reportResult = await serverApi
    .report(exception.reconciliation_run_id)
    .then((report) => ({ report, error: null as string | null }))
    .catch((error: unknown) => ({
      report: null,
      error:
        error instanceof ServerApiError
          ? error.detail ?? error.message
          : "The reconciliation report did not respond.",
    }));

  const report: ReconciliationReport | null = reportResult.report;
  const documents = new Map<string, EvidenceDocument>();

  for (const document of report?.documents ?? []) {
    const meta = reportDocumentData(document);
    documents.set(document.document_id, {
      id: document.document_id,
      document_type: document.document_type,
      document_number: document.document_number,
      po_reference: document.po_reference,
      status: document.status,
      source: meta.source,
      supplier_name: document.supplier_name,
    });
  }

  const relatedIds = Array.from(
    new Set(
      [exception.po_document_id, ...(exception.related_document_ids ?? [])].filter(
        (id): id is string => Boolean(id)
      )
    )
  ).filter((id) => !documents.has(id));

  const related = await Promise.allSettled(
    relatedIds.slice(0, 8).map((id) => serverApi.document(id))
  );

  for (const result of related) {
    if (result.status !== "fulfilled") continue;
    const document = result.value;
    documents.set(document.id, {
      id: document.id,
      document_type: document.document_type,
      document_number: document.document_number,
      po_reference: document.po_reference,
      status: document.status,
      source: "none",
      supplier_name: null,
    });
  }

  return (
    <ExceptionWorkspace
      exception={exception}
      report={report}
      reportError={reportResult.error}
      documents={Array.from(documents.values())}
    />
  );
}
