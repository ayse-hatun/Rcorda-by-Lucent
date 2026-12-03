import { notFound } from "next/navigation";

import { ReviewWorkspace } from "@/components/review-workspace";
import { DataError } from "@/components/ui";
import { canViewOcr } from "@/lib/auth";
import { ServerApiError, serverApi, optionalServer } from "@/lib/server-api";
import type {
  CorrectionRecord,
  ExtractionRecord,
  OcrRunRecord,
  Supplier,
  VerificationRecord,
} from "@/lib/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function DocumentReviewPage({
  params,
}: {
  params: { id: string };
}) {
  let document;
  try {
    document = await serverApi.document(params.id);
  } catch (error) {
    if (error instanceof ServerApiError && error.status === 404) notFound();
    return (
      <DataError
        title="This document could not load"
        message={
          error instanceof ServerApiError
            ? error.detail ?? error.message
            : "The document endpoint did not respond."
        }
        hint={`Document ID: ${params.id}`}
      />
    );
  }

  const currentUser = await serverApi.me().catch(() => null);
  const allowOcr = canViewOcr(currentUser?.role);

  const [extractionResult, verificationResult, correctionsResult, ocrResult, suppliersResult] =
    await Promise.allSettled([
      serverApi.extractions(params.id),
      optionalServer(() => serverApi.verification(params.id)),
      optionalServer(() => serverApi.corrections(params.id)),
      allowOcr ? serverApi.ocrRuns(params.id) : Promise.resolve([] as OcrRunRecord[]),
      serverApi.suppliers(),
    ]);

  const extractions: ExtractionRecord[] =
    extractionResult.status === "fulfilled" ? extractionResult.value : [];
  const verification: VerificationRecord | null =
    verificationResult.status === "fulfilled" ? verificationResult.value : null;
  const corrections: CorrectionRecord[] =
    correctionsResult.status === "fulfilled" ? (correctionsResult.value ?? []) : [];
  const ocrRuns: OcrRunRecord[] = ocrResult.status === "fulfilled" ? ocrResult.value : [];
  const suppliers: Supplier[] =
    suppliersResult.status === "fulfilled" ? suppliersResult.value : [];

  const latestExtraction =
    [...extractions].sort((a, b) => b.run_number - a.run_number)[0] ?? null;
  const supplierName =
    suppliers.find((s) => s.id === document.supplier_id)?.name ?? null;

  return (
    <ReviewWorkspace
      key={`${verification?.id ?? "none"}-${verification?.version ?? 0}`}
      document={document}
      supplierName={supplierName}
      extraction={latestExtraction}
      verification={verification}
      corrections={corrections}
      ocrRuns={ocrRuns}
    />
  );
}
