"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  ClipboardCheck,
  ClipboardList,
  FileText,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Moon,
  Search,
  ShieldAlert,
  Sun,
  Upload,
  Users,
  WifiOff,
  X,
  type LucideIcon,
} from "lucide-react";

import { logout, ORGANISATION } from "@/lib/api";
import { initialsFor, roleLabel } from "@/lib/auth";
import type { UserRecord } from "@/lib/types";
import { cn } from "@/lib/cn";
import { Logo, LogoMark } from "./landing/shared";
import { CommandPalette } from "./command-palette";
import { useTheme } from "./providers";

export interface ShellCounts {
  openExceptions: number | null;
  awaitingReview: number | null;
  apiOnline: boolean;
}

type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  match: (path: string) => boolean;
};

const PRIMARY_NAV: NavItem[] = [
  { label: "Dashboard", href: "/app", icon: LayoutDashboard, match: (p) => p === "/app" || p.startsWith("/cases") },
  { label: "Upload", href: "/upload", icon: Upload, match: (p) => p.startsWith("/upload") },
  { label: "Documents", href: "/documents", icon: FileText, match: (p) => p.startsWith("/documents") },
  { label: "Exceptions", href: "/exceptions", icon: ShieldAlert, match: (p) => p.startsWith("/exceptions") },
];

const ROLE_NAV: { item: NavItem; roles: string[] }[] = [
  {
    item: { label: "Purchase Orders", href: "/purchase-orders", icon: ClipboardList, match: (p) => p.startsWith("/purchase-orders") },
    roles: ["PO", "FINANCE", "ADMIN"],
  },
  {
    item: { label: "AI Reports", href: "/reports", icon: BarChart3, match: (p) => p.startsWith("/reports") },
    roles: ["FINANCE", "ADMIN"],
  },
];

const ADMIN_NAV: NavItem[] = [
  { label: "Claim review", href: "/admin/claims", icon: ClipboardCheck, match: (p) => p === "/admin/claims" },
  { label: "Users", href: "/admin/users", icon: Users, match: (p) => p.startsWith("/admin/users") },
];

function NavLink({ item, active, badge, onNavigate, collapsed = false }: { item: NavItem; active: boolean; badge: number | null; onNavigate?: () => void; collapsed?: boolean }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      title={collapsed ? item.label : undefined}
      className={cn(
        "group relative flex h-9 items-center rounded-lg text-sm font-medium transition-colors",
        collapsed ? "justify-center px-0" : "gap-3 px-3",
        active ? "bg-panel-3 text-ink" : "text-muted hover:bg-panel-3/60 hover:text-ink",
      )}
    >
      <Icon className={cn("h-[18px] w-[18px] shrink-0", active ? "text-accent" : "text-faint group-hover:text-muted")} strokeWidth={1.9} />
      <span className={cn("flex-1 truncate", collapsed && "sr-only")}>{item.label}</span>
      {badge ? (
        collapsed ? (
          <span className={cn("absolute right-2 top-1.5 h-2 w-2 rounded-full ring-2 ring-panel", item.href === "/exceptions" ? "bg-danger" : "bg-faint")} aria-label={`${badge} pending`} />
        ) : (
          <span className={cn("mono-num text-xs font-semibold", item.href === "/exceptions" ? "text-danger-ink" : "text-faint")}>{badge}</span>
        )
      ) : null}
    </Link>
  );
}

function Navigation({ path, counts, user, onNavigate, collapsed = false }: { path: string; counts: ShellCounts; user: UserRecord | null; onNavigate?: () => void; collapsed?: boolean }) {
  const badgeFor = (href: string) =>
    href === "/exceptions" ? counts.openExceptions : href === "/documents" ? counts.awaitingReview : null;
  const roleItems = ROLE_NAV.filter((entry) => user?.role && entry.roles.includes(user.role));
  return (
    <nav aria-label="Primary" className={cn("space-y-6", collapsed && "space-y-4")}>
      <div className="space-y-0.5">
        {PRIMARY_NAV.map((item) => (
          <NavLink key={item.href} item={item} active={item.match(path)} badge={badgeFor(item.href)} onNavigate={onNavigate} collapsed={collapsed} />
        ))}
        {roleItems.map(({ item }) => (
          <NavLink key={item.href} item={item} active={item.match(path)} badge={null} onNavigate={onNavigate} collapsed={collapsed} />
        ))}
      </div>
      {user?.role === "ADMIN" ? (
        <div className="space-y-0.5">
          {collapsed ? <div className="mx-3 mb-2 h-px bg-line" role="separator" /> : <p className="px-3 pb-1 text-xs font-medium text-faint">Admin</p>}
          {ADMIN_NAV.map((item) => (
            <NavLink key={item.href} item={item} active={item.match(path)} badge={null} onNavigate={onNavigate} collapsed={collapsed} />
          ))}
        </div>
      ) : null}
    </nav>
  );
}

/** One place for everything about "me": who I am, the theme, signing out. */
function AccountMenu({ user, collapsed = false }: { user: UserRecord | null; collapsed?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { theme, setTheme } = useTheme();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const signOut = async () => {
    if (busy) return;
    setBusy(true);
    await logout();
    window.location.assign("/login");
  };

  return (
    <div ref={ref} className="relative">
      {open ? (
        <div role="menu" className={cn("animate-pop absolute bottom-full z-50 mb-2 overflow-hidden rounded-xl border border-line bg-panel shadow-pop", collapsed ? "left-0 w-64" : "inset-x-0")}>
          <div className="border-b border-line px-3.5 py-3">
            <p className="m-0 truncate text-sm font-medium">{user?.email ?? ""}</p>
            <p className="m-0 mt-0.5 truncate text-xs text-faint">{ORGANISATION.name}</p>
          </div>
          <div className="p-1.5">
            <div className="flex items-center justify-between rounded-lg px-2 py-1.5">
              <span className="text-sm text-muted">Theme</span>
              <div className="flex rounded-lg bg-panel-3 p-0.5" role="group" aria-label="Theme">
                {([["light", Sun, "Light"], ["dark", Moon, "Dark"]] as const).map(([id, Icon, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={theme === id}
                    aria-label={label}
                    onClick={() => setTheme(id)}
                    className={cn("grid h-7 w-8 place-items-center rounded-md transition-colors", theme === id ? "bg-panel text-ink shadow-card" : "text-faint hover:text-ink")}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              role="menuitem"
              onClick={signOut}
              disabled={busy}
              className="flex h-9 w-full items-center gap-2.5 rounded-lg px-2 text-sm text-muted transition-colors hover:bg-panel-3 hover:text-ink"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
              Sign out
            </button>
          </div>
        </div>
      ) : null}
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        title={collapsed ? user?.full_name ?? "Account" : undefined}
        aria-label={collapsed ? "Account menu" : undefined}
        className={cn("flex w-full items-center rounded-xl p-2 text-left transition-colors hover:bg-panel-3", collapsed ? "justify-center" : "gap-2.5")}
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-semibold text-accent-ink">
          {user ? initialsFor(user.full_name) : "-"}
        </span>
        {collapsed ? null : (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium leading-tight">{user?.full_name ?? "Signed out"}</span>
              <span className="block truncate text-xs text-faint">{user ? roleLabel(user.role) : ""}</span>
            </span>
            <ChevronsUpDown className="h-4 w-4 shrink-0 text-faint" />
          </>
        )}
      </button>
    </div>
  );
}

function SidebarBody({ path, counts, user, onNavigate, collapsed = false }: { path: string; counts: ShellCounts; user: UserRecord | null; onNavigate?: () => void; collapsed?: boolean }) {
  return (
    <>
      <div className={cn("flex-1 overflow-y-auto pt-2", collapsed ? "px-2" : "px-3")}>
        <Navigation path={path} counts={counts} user={user} onNavigate={onNavigate} collapsed={collapsed} />
      </div>
      <div className={cn("space-y-2", collapsed ? "p-2" : "p-3")}>
        {!counts.apiOnline ? (
          <div role="alert" title="Can't reach the server" className={cn("flex items-center gap-2 rounded-lg bg-danger-soft py-2 text-xs font-medium text-danger-ink", collapsed ? "justify-center px-0" : "px-3")}>
            <WifiOff className="h-3.5 w-3.5 shrink-0" /> {collapsed ? <span className="sr-only">Can&apos;t reach the server</span> : <>Can&apos;t reach the server</>}
          </div>
        ) : null}
        <AccountMenu user={user} collapsed={collapsed} />
      </div>
    </>
  );
}

export function AppShell({ children, counts, user }: { children: React.ReactNode; counts: ShellCounts; user: UserRecord | null }) {
  const path = usePathname();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("recorda-sidebar") === "collapsed");
    } catch {}
    setReady(true);
  }, []);

  const toggleSidebar = () =>
    setCollapsed((value) => {
      const next = !value;
      try {
        localStorage.setItem("recorda-sidebar", next ? "collapsed" : "expanded");
      } catch {}
      return next;
    });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => setDrawerOpen(false), [path]);

  useEffect(() => {
    if (!drawerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [drawerOpen]);

  return (
    <div className="min-h-screen bg-bg">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:rounded-lg focus:bg-panel focus:px-3 focus:py-2 focus:text-sm focus:text-ink focus:shadow-pop">
        Skip to content
      </a>

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-line bg-panel lg:flex",
          collapsed ? "w-[72px]" : "w-[232px]",
          ready && "transition-[width] duration-200 ease-out",
        )}
      >
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="absolute -right-3 top-[22px] z-50 grid h-6 w-6 place-items-center rounded-full border border-line bg-panel text-muted shadow-card transition-colors hover:border-line-strong hover:text-ink"
        >
          {collapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronLeft className="h-3.5 w-3.5" />}
        </button>
        <div className={cn("flex h-16 shrink-0 items-center", collapsed ? "justify-center" : "px-5")}>
          <Link href="/app" aria-label="Recorda home">{collapsed ? <LogoMark /> : <Logo />}</Link>
        </div>
        <SidebarBody path={path} counts={counts} user={user} collapsed={collapsed} />
      </aside>

      <div className={cn(collapsed ? "lg:pl-[72px]" : "lg:pl-[232px]", ready && "transition-[padding] duration-200 ease-out")}>
        <header className="sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur-xl">
          <div className="flex h-14 items-center gap-3 px-4 sm:px-6 lg:px-10">
            <button type="button" className="icon-btn lg:hidden" onClick={() => setDrawerOpen(true)} aria-label="Open navigation">
              <Menu className="h-5 w-5" />
            </button>
            <Link href="/app" className="lg:hidden" aria-label="Recorda home"><Logo className="text-[1.05rem]" /></Link>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="ml-auto flex h-9 items-center gap-2.5 rounded-lg border border-line bg-panel px-3 text-sm text-faint transition-colors hover:border-line-strong lg:ml-0 lg:w-[22rem]"
            >
              <Search className="h-4 w-4" />
              <span className="hidden flex-1 text-left sm:block">Search</span>
              <kbd className="mono-num hidden rounded border border-line px-1.5 text-[11px] text-faint sm:block">Ctrl K</kbd>
            </button>
          </div>
        </header>

        <main id="main" className="mx-auto w-full max-w-[1480px] px-4 py-8 sm:px-6 lg:px-10 lg:py-10">
          {children}
        </main>
      </div>

      {drawerOpen ? (
        <div className="fixed inset-0 z-[70] lg:hidden" role="dialog" aria-modal="true">
          <button type="button" aria-label="Close navigation" onClick={() => setDrawerOpen(false)} className="absolute inset-0 cursor-default bg-[rgb(var(--ink)/0.42)] backdrop-blur-[2px]" />
          <div className="animate-pop absolute inset-y-0 left-0 flex w-[84%] max-w-[290px] flex-col border-r border-line bg-panel shadow-pop">
            <div className="flex h-16 items-center justify-between px-5">
              <Logo />
              <button type="button" onClick={() => setDrawerOpen(false)} className="icon-btn" aria-label="Close navigation">
                <X className="h-4 w-4" />
              </button>
            </div>
            <SidebarBody path={path} counts={counts} user={user} onNavigate={() => setDrawerOpen(false)} />
          </div>
        </div>
      ) : null}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
