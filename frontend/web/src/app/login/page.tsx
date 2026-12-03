"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Eye, EyeOff, Loader2, TriangleAlert } from "lucide-react";

import { ApiError, login } from "@/lib/api";
import HalftoneWordmarkFooter from "@/components/ui/halftone-wordmark-footer";
import { Logo } from "@/components/landing/shared";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { useTheme } from "@/components/providers";

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}

/** Dot colours per theme. The background matches the page, so the word sits on it with no seam. */
const WORD = {
  light: { background: "#F7F8FA", ink: "#B9C2D4", warm: "#2948EB", grain: 0.15 },
  dark: { background: "#090C13", ink: "#3B4768", warm: "#FFB224", grain: 0.4 },
} as const;

function LoginForm() {
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next") ?? "/app";
  const { theme } = useTheme();
  const word = WORD[theme];

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await login(email.trim(), password);
      // Full navigation so server components render with the new cookies.
      window.location.assign(nextPath.startsWith("/") ? nextPath : "/app");
    } catch (err) {
      let message = "Sign in failed.";
      if (err instanceof ApiError) {
        if (err.status === 401) message = "Incorrect email or password.";
        else if (err.status === 403) message = err.detail ?? "This account has been deactivated.";
        else if (err.status === 503) message = err.detail ?? "Authentication is not configured on the server.";
        else message = err.detail ?? err.message;
      } else if (err instanceof Error) {
        message = err.message;
      }
      setError(message);
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-bg">
      <header className="flex h-20 shrink-0 items-center justify-between px-6 sm:px-10">
        <Link href="/" aria-label="Recorda home">
          <Logo />
        </Link>
        <div className="flex items-center gap-4">
          <Link href="/" className="hidden text-sm text-muted transition-colors hover:text-ink sm:block">Back to recorda.ai</Link>
          <ThemeSwitcher />
        </div>
      </header>

      <main id="main" className="flex flex-1 items-center justify-center px-6 py-8">
        <div className="w-full max-w-[380px]">
          <h1 className="m-0 font-display text-[2.25rem] font-semibold leading-[1.05] tracking-[-0.04em] text-ink">
            Sign in
          </h1>
          <p className="m-0 mt-3 text-base leading-relaxed text-muted">
            Use your work email to open your workspace.
          </p>

          <form onSubmit={submit} className="mt-8 space-y-5">
            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-ink">Email</span>
              <input
                type="email"
                autoComplete="username"
                autoFocus
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@company.com"
                className="input h-11 text-base"
                disabled={busy}
              />
            </label>

            <label className="block">
              <span className="mb-1.5 block text-sm font-medium text-ink">Password</span>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  onKeyUp={(event) => setCapsLock(event.getModifierState("CapsLock"))}
                  onBlur={() => setCapsLock(false)}
                  placeholder="Your password"
                  className="input h-11 pr-11 text-base"
                  disabled={busy}
                  aria-describedby={capsLock ? "caps-hint" : undefined}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-md text-faint transition-colors hover:bg-panel-3 hover:text-ink"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {capsLock ? (
                <span id="caps-hint" className="mt-1.5 block text-[13px] text-warn-ink">
                  Caps Lock is on
                </span>
              ) : null}
            </label>

            <div aria-live="polite">
              {error ? (
                <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-3">
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-danger-ink" />
                  <p className="m-0 text-sm leading-relaxed text-danger-ink">{error}</p>
                </div>
              ) : null}
            </div>

            <button type="submit" disabled={busy} className="btn btn-primary btn-lg h-12 w-full text-base">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              {busy ? "Signing in..." : "Sign in"}
              {!busy ? <ArrowRight className="h-4 w-4" /> : null}
            </button>
          </form>

          <p className="m-0 mt-8 text-sm leading-relaxed text-muted">
            Accounts are created by your administrator.
          </p>
          <p className="m-0 mt-2 text-[13px] text-faint">
            <Link href="/legal/privacy-policy" className="transition-colors hover:text-ink">Privacy</Link>
            <span aria-hidden="true"> · </span>
            <Link href="/legal/terms-of-service" className="transition-colors hover:text-ink">Terms</Link>
          </p>
        </div>
      </main>

      <HalftoneWordmarkFooter
        bare
        wordmark="welcome"
        palette={{ background: word.background, ink: word.ink, warm: word.warm }}
        grain={word.grain}
        height="clamp(170px, 23vw, 330px)"
        dotGap={6}
      />
    </div>
  );
}
