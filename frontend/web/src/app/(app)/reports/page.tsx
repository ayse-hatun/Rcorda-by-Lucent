import { redirect } from "next/navigation";
import { ReportGenerator } from "@/components/report-generator";
import { serverApi } from "@/lib/server-api";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  const user = await serverApi.me().catch(() => null);

  // Security check: Only Finance and Admin may access financial reports
  if (!user || (user.role !== "FINANCE" && user.role !== "ADMIN")) {
    redirect("/app");
  }

  return (
    <div className="mx-auto max-w-[1080px] space-y-8">
      <ReportGenerator />
    </div>
  );
}
