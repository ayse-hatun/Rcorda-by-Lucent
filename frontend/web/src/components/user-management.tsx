"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, RotateCcw, ShieldCheck, Trash2, UserPlus, X } from "lucide-react";

import {
  ApiError,
  createUser,
  listUsers,
  resetWorkspace,
  updateUser,
} from "@/lib/api";
import { AUTH_ROLES, roleLabel, type AuthRole } from "@/lib/auth";
import type { UserRecord } from "@/lib/types";
import { cn } from "@/lib/cn";
import { useToast } from "./providers";
import { Badge, PageHeading } from "./ui";
import { Modal } from "./modal";

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.detail ?? error.message;
  return error instanceof Error ? error.message : "Something went wrong.";
}

function formatDateTime(value: string): string {
  if (!value) return "-";
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export function UserManagement() {
  const { toast } = useToast();
  const [users, setUsers] = useState<UserRecord[] | null>(null);
  const [loadError, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      setUsers(await listUsers());
    } catch (error) {
      setError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patch = async (
    user: UserRecord,
    payload: { role?: string; is_active?: boolean; full_name?: string; password?: string },
    description: string
  ) => {
    setBusy(user.id);
    try {
      const next = await updateUser(user.id, payload);
      setUsers((current) =>
        (current ?? []).map((entry) => (entry.id === next.id ? next : entry))
      );
      toast({ title: description, tone: "success" });
    } catch (error) {
      toast({ title: "Update failed", description: errorMessage(error), tone: "error" });
    } finally {
      setBusy(null);
    }
  };

  const onCreated = (user: UserRecord) => {
    setUsers((current) => [...(current ?? []), user]);
    setCreateOpen(false);
    toast({
      title: "User created",
      description: `${user.email} can now sign in with the ${roleLabel(user.role as AuthRole)} role.`,
      tone: "success",
    });
  };

  if (loadError) {
    return (
      <div className="space-y-5">
        <PageHeading
          eyebrow="Administration"
          title="User management"
          description="Create accounts, assign roles and control access."
        />
        <div className="card p-6">
          <p className="text-[12px] text-danger-ink">{loadError}</p>
          <button type="button" onClick={load} className="btn btn-secondary btn-sm mt-3">
            <RotateCcw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeading
        eyebrow="Administration"
        title="User management"
        description="Create accounts, assign roles and control access. Roles decide which document types and exceptions a user can manage."
        actions={
          <button type="button" onClick={() => setCreateOpen(true)} className="btn btn-primary">
            <UserPlus className="h-4 w-4" />
            New user
          </button>
        }
      />

      <div className="table-shell">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div>
            <h2 className="text-[14px] font-semibold text-ink">Accounts</h2>
            <p className="mt-0.5 text-[10.5px] text-muted">
              {users ? `${users.length} account${users.length === 1 ? "" : "s"}` : "Loading..."}
            </p>
          </div>
          <Badge tone="neutral">No public registration</Badge>
        </div>
        <div className="scroll-x">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="border-b border-line text-[9.5px] uppercase tracking-[0.08em] text-faint">
                <th className="px-4 py-2.5 font-semibold min-w-[200px]">User</th>
                <th className="px-4 py-2.5 font-semibold w-[200px] min-w-[190px]">Role</th>
                <th className="px-4 py-2.5 font-semibold w-[130px] min-w-[120px]">Status</th>
                <th className="px-4 py-2.5 font-semibold min-w-[140px]">Last login</th>
                <th className="px-4 py-2.5 text-right font-semibold min-w-[120px]">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {(users ?? []).map((user) => (
                <tr key={user.id} className="hover:bg-panel-2/30 transition-colors">
                  <td className="px-4 py-3 min-w-[200px]">
                    <p className="font-medium text-ink">{user.full_name}</p>
                    <p className="text-[10.5px] text-muted">{user.email}</p>
                  </td>
                  <td className="px-4 py-3 w-[200px] min-w-[190px]">
                    <div className="select-wrap w-[180px]">
                      <select
                        value={user.role}
                        disabled={busy === user.id}
                        onChange={(event) =>
                          patch(user, { role: event.target.value }, `Role updated for ${user.email}`)
                        }
                        className="select w-full text-[12px]"
                        aria-label={`Role for ${user.email}`}
                      >
                        {AUTH_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {roleLabel(role)}
                          </option>
                        ))}
                      </select>
                    </div>
                  </td>
                  <td className="px-4 py-3 w-[130px] min-w-[120px]">
                    <div className="flex items-center">
                      {user.is_active ? (
                        <Badge tone="ok">Active</Badge>
                      ) : (
                        <Badge tone="danger">Deactivated</Badge>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[10.5px] text-muted">
                    {user.last_login_at ? formatDateTime(user.last_login_at) : "Never"}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      disabled={busy === user.id}
                      onClick={() =>
                        patch(
                          user,
                          { is_active: !user.is_active },
                          user.is_active
                            ? `${user.email} deactivated - tokens revoked`
                            : `${user.email} reactivated`
                        )
                      }
                      className={cn("btn btn-sm", user.is_active ? "btn-outline-danger" : "btn-secondary")}
                    >
                      {busy === user.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : user.is_active ? (
                        <X className="h-3.5 w-3.5" />
                      ) : (
                        <ShieldCheck className="h-3.5 w-3.5" />
                      )}
                      {user.is_active ? "Deactivate" : "Reactivate"}
                    </button>
                  </td>
                </tr>
              ))}
              {users && users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-[11px] text-muted">
                    No accounts yet - create the first one.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card border-danger/30 bg-danger-soft/20 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-danger-ink">
              <AlertTriangle className="h-4 w-4" />
              Reset Workspace Data
            </div>
            <p className="text-xs text-muted max-w-xl">
              Clears all documents, cases, purchase orders, exceptions, reconciliations, and suppliers for fresh testing while keeping all user accounts intact.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setResetOpen(true)}
            className="btn btn-outline-danger btn-sm shrink-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear All Data
          </button>
        </div>
      </div>

      <CreateUserModal
        open={createOpen}
        busy={busy === "create"}
        onClose={() => setCreateOpen(false)}
        onCreated={onCreated}
      />

      <ResetWorkspaceModal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onSuccess={(filesRemoved) => {
          setResetOpen(false);
          toast({
            title: "Workspace cleared",
            description: `All documents, cases, POs, and exceptions were deleted (${filesRemoved} stored files removed). User accounts preserved.`,
            tone: "success",
          });
        }}
      />
    </div>
  );
}

function CreateUserModal({
  open,
  busy,
  onClose,
  onCreated,
}: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onCreated: (user: UserRecord) => void;
}) {
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [role, setRole] = useState<AuthRole>("PO");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setEmail("");
      setFullName("");
      setRole("PO");
      setPassword("");
      setError(null);
    }
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    try {
      const user = await createUser({
        email: email.trim(),
        full_name: fullName.trim(),
        role,
        password,
      });
      onCreated(user);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create a user account"
      description="Accounts are created by administrators only. Share the password securely - it is hashed at rest and never shown again."
      size="sm"
    >
      <form onSubmit={submit} className="space-y-3.5" id="create-user-form">
        <label className="block">
          <span className="label">Work email</span>
          <input
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@company.example"
            className="input"
            disabled={busy}
          />
        </label>
        <label className="block">
          <span className="label">Full name</span>
          <input
            required
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            placeholder="e.g. Ayse Hatun"
            className="input"
            disabled={busy}
          />
        </label>
        <label className="block">
          <span className="label">Role</span>
          <div className="select-wrap">
            <select
              value={role}
              onChange={(event) => setRole(event.target.value as AuthRole)}
              className="select"
              disabled={busy}
            >
              {AUTH_ROLES.map((option) => (
                <option key={option} value={option}>
                  {roleLabel(option)} ({option})
                </option>
              ))}
            </select>
          </div>
        </label>
        <label className="block">
          <span className="label">Initial password</span>
          <input
            type="password"
            required
            minLength={8}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder="Minimum 8 characters"
            className="input"
            disabled={busy}
            autoComplete="new-password"
          />
        </label>

        {error ? (
          <p className="rounded-lg border border-danger/25 bg-danger-soft/50 px-3 py-2 text-[11px] text-danger-ink">
            {error}
          </p>
        ) : null}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="btn btn-secondary btn-sm" disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
            Create user
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ResetWorkspaceModal({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: (filesRemoved: number) => void;
}) {
  const { toast } = useToast();
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setConfirmText("");
  }, [open]);

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (confirmText.trim().toUpperCase() !== "RESET") return;
    setBusy(true);
    try {
      const res = await resetWorkspace();
      onSuccess(res.files_removed);
    } catch (error) {
      toast({
        title: "Reset failed",
        description: errorMessage(error),
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Clear all workspace data">
      <form onSubmit={handleReset} className="space-y-4">
        <div className="rounded-lg border border-danger/30 bg-danger-soft/40 p-3 text-xs text-danger-ink">
          This permanently deletes all uploaded documents, cases, purchase orders, exceptions, reconciliations, and suppliers. User accounts will be preserved.
        </div>
        <label className="block">
          <span className="label">Type RESET to confirm</span>
          <input
            type="text"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder="RESET"
            className="input font-mono"
            disabled={busy}
            required
          />
        </label>
        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="btn btn-secondary btn-sm" disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || confirmText.trim().toUpperCase() !== "RESET"}
            className="btn btn-outline-danger btn-sm"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            {busy ? "Clearing..." : "Confirm Clear All Data"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
