"use client";

import { Moon, Sun } from "lucide-react";

import { cn } from "@/lib/cn";
import { useTheme } from "./providers";

/**
 * Light / dark toggle. The props are kept from the old palette picker so the
 * existing call sites in the app shell keep working.
 */
export function ThemeSwitcher({
  showLabel = false,
  className,
}: {
  showLabel?: boolean;
  align?: "left" | "right";
  direction?: "up" | "down";
  className?: string;
}) {
  const { theme, setTheme } = useTheme();
  const dark = theme === "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(dark ? "light" : "dark")}
      aria-label={dark ? "Switch to light theme" : "Switch to dark theme"}
      title={dark ? "Light theme" : "Dark theme"}
      className={cn(
        "inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-line bg-panel px-2.5 text-sm text-muted transition-colors hover:bg-panel-2 hover:text-ink",
        !showLabel && "w-9 px-0",
        className,
      )}
    >
      {dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      {showLabel ? <span>{dark ? "Light theme" : "Dark theme"}</span> : null}
    </button>
  );
}
