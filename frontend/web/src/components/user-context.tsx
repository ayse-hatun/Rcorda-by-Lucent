"use client";

import { createContext, useContext } from "react";
import type { UserRecord } from "@/lib/types";

const UserContext = createContext<UserRecord | null>(null);

export function UserProvider({
  user,
  children,
}: {
  user: UserRecord | null;
  children: React.ReactNode;
}) {
  return <UserContext.Provider value={user}>{children}</UserContext.Provider>;
}

/** The authenticated user for the current dashboard session. Null when the
 * session could not be resolved - callers must fail closed (hide actions). */
export function useUser(): UserRecord | null {
  return useContext(UserContext);
}
