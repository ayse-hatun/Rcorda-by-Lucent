import { redirect } from "next/navigation";
import { UserManagement } from "@/components/user-management";
import { serverApi } from "@/lib/server-api";
import type { UserRecord } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function AdminUsersPage() {
  let user: UserRecord;
  try {
    user = await serverApi.me();
  } catch {
    redirect("/login");
  }

  // Server-side role guard - mirrors the backend's require_admin dependency.
  if (user.role !== "ADMIN") {
    redirect("/app");
  }

  return <UserManagement />;
}
