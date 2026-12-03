"use client";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { ThemeSwitcher } from "@/components/theme-switcher";
import { Logo, wrap } from "./shared";

const LINKS = [
  ["How it works", "#flow"],
  ["Mismatches", "#exceptions"],
  ["Security", "#trust"],
] as const;

export default function Nav({ authed = false }: { authed?: boolean }) {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const f = () => setStuck(window.scrollY > 8);
    f();
    window.addEventListener("scroll", f, { passive: true });
    return () => window.removeEventListener("scroll", f);
  }, []);

  return (
    <header
      className={cn(
        "sticky top-0 z-40 border-b transition-colors",
        stuck ? "border-line bg-bg/80 backdrop-blur-xl" : "border-transparent bg-transparent",
      )}
    >
      <div className={cn(wrap, "flex h-16 items-center justify-between gap-6")}>
        <a href="/" aria-label="Recorda home" className="rounded-md">
          <Logo />
        </a>
        <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
          {LINKS.map(([label, href]) => (
            <a key={href} href={href} className="rounded-lg px-3 py-2 text-sm text-muted transition-colors hover:bg-panel-3 hover:text-ink">
              {label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-2">
          <ThemeSwitcher />
          {authed ? (
            <a className="btn btn-secondary hidden sm:inline-flex" href="/app">Open workspace</a>
          ) : (
            <a className="btn btn-ghost hidden sm:inline-flex" href="/login">Sign in</a>
          )}
          <a className="btn btn-primary" href="#access">Get early access</a>
        </div>
      </div>
    </header>
  );
}
