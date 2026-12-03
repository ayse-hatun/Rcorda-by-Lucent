import { notFound, redirect } from "next/navigation";
import { ServerApiError, serverApi } from "@/lib/server-api";

export const dynamic = "force-dynamic";
export const revalidate = 0;

/**
 * /documents/[id] - redirect to the review workspace.
 * This exists so links like /documents/{id} work without needing /review suffix.
 */
export default async function DocumentDetailRedirect({
  params,
}: {
  params: { id: string };
}) {
  try {
    await serverApi.document(params.id);
  } catch (err) {
    if (err instanceof ServerApiError && err.status === 404) notFound();
    throw err;
  }
  redirect(`/documents/${params.id}/review`);
}
