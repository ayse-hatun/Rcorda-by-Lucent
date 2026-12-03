import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AppShell, type ShellCounts } from "@/components/app-shell";
import { UserProvider } from "@/components/user-context";
import { serverApi } from "@/lib/server-api";
import type { UserRecord } from "@/lib/types";

async function shellCounts(): Promise<ShellCounts> {
  try {
    const metrics = await serverApi.metrics();
    return {
      openExceptions: metrics.open_exceptions,
      awaitingReview: metrics.documents_awaiting_review,
      apiOnline: true,
    };
  } catch {
    return { openExceptions: null, awaitingReview: null, apiOnline: false };
  }
}

async function currentUser(): Promise<UserRecord> {
  try {
    return await serverApi.me();
  } catch {
    // Invalid or expired session (and silent refresh did not run / failed).
    redirect("/login");
  }
}

async function ShellWithUser({ children }: { children: React.ReactNode }) {
  const [user, counts] = await Promise.all([currentUser(), shellCounts()]);
  return (
    <UserProvider user={user}>
      <AppShell counts={counts} user={user}>
        {children}
      </AppShell>
    </UserProvider>
  );
}

const OFFLINE: ShellCounts = { openExceptions: null, awaitingReview: null, apiOnline: false };

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Suspense fallback={<AppShell counts={OFFLINE} user={null}>{children}</AppShell>}>
        <ShellWithUser>{children}</ShellWithUser>
      </Suspense>
    </>
  );
}
