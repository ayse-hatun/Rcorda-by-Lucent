import { NextRequest } from "next/server";

import { documentTypeMeta, discrepancyMeta } from "@/lib/domain";
import { shortCaseId } from "@/lib/format";
import { ServerApiError, serverApi } from "@/lib/server-api";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const term = (request.nextUrl.searchParams.get("q") ?? "").trim().toLowerCase();
  if (term.length < 2) {
    return Response.json({ exceptions: [], documents: [] });
  }

  try {
    const [exceptions, documents] = await Promise.all([
      serverApi.exceptions(),
      serverApi.documents({ q: term, limit: 20 }),
    ]);

    const exceptionMatches = exceptions
      .filter((exception) => {
        const haystack = [
          exception.id,
          shortCaseId(exception.id),
          exception.exception_type,
          discrepancyMeta(exception.exception_type).label,
          exception.supplier_name,
          exception.po_reference,
          exception.description,
          exception.line_item_description,
          exception.status,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return haystack.includes(term);
      })
      .slice(0, 6)
      .map((exception) => ({
        id: exception.id,
        title: `${shortCaseId(exception.id)}  |  ${
          discrepancyMeta(exception.exception_type).label
        }`,
        subtitle:
          exception.supplier_name ??
          exception.po_reference ??
          exception.description,
        status: exception.status,
        severity: exception.severity,
      }));

    const documentMatches = documents
      .filter((document) => {
        const haystack = [
          document.document_number,
          document.po_reference,
          document.file_name,
          document.document_type,
          documentTypeMeta(document.document_type).label,
          document.id,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return haystack.includes(term);
      })
      .slice(0, 6)
      .map((document) => ({
        id: document.id,
        title:
          document.document_number ??
          `${documentTypeMeta(document.document_type).label} ${document.id.slice(0, 8)}`,
        subtitle: [documentTypeMeta(document.document_type).label, document.po_reference]
          .filter(Boolean)
          .join("  |  "),
        status: document.status,
        documentType: document.document_type,
      }));

    return Response.json({
      exceptions: exceptionMatches,
      documents: documentMatches,
    });
  } catch (error) {
    const status = error instanceof ServerApiError && error.status ? 502 : 500;
    return Response.json(
      {
        detail:
          error instanceof ServerApiError
            ? error.detail ?? error.message
            : "Search failed.",
      },
      { status }
    );
  }
}
