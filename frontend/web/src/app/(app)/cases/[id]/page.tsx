import { notFound, redirect } from "next/navigation";

import { CaseWorkspace } from "@/components/case-workspace";
import { ServerApiError, serverApi } from "@/lib/server-api";

export const dynamic = "force-dynamic";

export default async function CaseDetailPage({ params }: { params: { id: string } }) {
  const [caseData, user] = await Promise.all([
    serverApi.case(params.id).catch((error) => {
      if (error instanceof ServerApiError && error.status === 401) {
        redirect("/login");
      }
      if (error instanceof ServerApiError && error.status === 404) return null;
      throw error;
    }),
    serverApi.me().catch(() => null),
  ]);

  if (!caseData) return notFound();

  return <CaseWorkspace initialCase={caseData} currentUser={user} />;
}
