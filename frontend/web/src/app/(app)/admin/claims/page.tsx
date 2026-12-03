import { redirect } from "next/navigation";

import { AdminClaims } from "@/components/admin-claims";
import { serverApi } from "@/lib/server-api";
import type { UserRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function AdminClaimsPage() {
  let user: UserRecord;
  try {
    user = await serverApi.me();
  } catch {
    redirect("/login");
  }

  if (user.role !== "ADMIN") {
    redirect("/app");
  }

  return <AdminClaims />;
}
