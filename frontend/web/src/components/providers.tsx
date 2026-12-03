"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";

/* ------------------------------------------------------------------ */
/*  Themes                                                            */
/* ------------------------------------------------------------------ */

export type ThemeName = "light" | "dark";

export interface ThemeOption {
  id: ThemeName;
  name: string;
  dark: boolean;
}

export const THEMES: ThemeOption[] = [
  { id: "light", name: "Light", dark: false },
  { id: "dark", name: "Dark", dark: true },
];

const THEME_KEY = "recorda-theme";

interface ThemeContextValue {
  theme: ThemeName;
  setTheme: (theme: ThemeName) => void;
  options: ThemeOption[];
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isTheme(value: string | null): value is ThemeName {
  return value === "light" || value === "dark";
}

function applyTheme(theme: ThemeName) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<ThemeName>("light");

  useEffect(() => {
    const stored = window.localStorage.getItem(THEME_KEY);
    const initial: ThemeName = isTheme(stored) ? stored : stored === "midnight" ? "dark" : "light";
    setThemeState(initial);
    applyTheme(initial);
  }, []);

  const setTheme = useCallback((next: ThemeName) => {
    setThemeState(next);
    applyTheme(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // Storage may be blocked; the theme still applies for this session.
    }
  }, []);

  const value = useMemo(
    () => ({ theme, setTheme, options: THEMES }),
    [theme, setTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("useTheme must be used inside Providers.");
  return context;
}

/* ------------------------------------------------------------------ */
/*  Toasts                                                            */
/* ------------------------------------------------------------------ */

type ToastTone = "success" | "error" | "info";

interface ToastInput {
  title: string;
  description?: string;
  tone?: ToastTone;
  duration?: number;
}

interface Toast extends ToastInput {
  id: number;
  tone: ToastTone;
}

interface ToastContextValue {
  toast: (input: ToastInput) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const TOAST_ICONS = {
  success: CheckCircle2,
  error: AlertTriangle,
  info: Info,
};

const TOAST_ACCENTS: Record<ToastTone, string> = {
  success: "rgb(var(--ok))",
  error: "rgb(var(--danger))",
  info: "rgb(var(--info))",
};

function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const remove = useCallback((id: number) => {
    setToasts((current) => current.filter((entry) => entry.id !== id));
  }, []);

  const toast = useCallback(
    ({ title, description, tone = "info", duration = 5200 }: ToastInput) => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-3), { id, title, description, tone, duration }]);
      if (duration > 0) {
        window.setTimeout(() => remove(id), duration);
      }
    },
    [remove]
  );

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed bottom-5 right-5 z-[100] flex w-[min(22rem,calc(100vw-2.5rem))] flex-col gap-2.5"
        role="status"
        aria-live="polite"
      >
        {toasts.map((entry) => {
          const Icon = TOAST_ICONS[entry.tone];
          return (
            <div
              key={entry.id}
              className="card animate-pop pointer-events-auto relative overflow-hidden p-3.5 pr-9"
            >
              <span
                className="absolute inset-y-0 left-0 w-[3px]"
                style={{ background: TOAST_ACCENTS[entry.tone] }}
              />
              <div className="flex items-start gap-2.5">
                <Icon
                  className="mt-0.5 h-4 w-4 shrink-0"
                  style={{ color: TOAST_ACCENTS[entry.tone] }}
                />
                <div className="min-w-0">
                  <p className="text-[13px] font-medium leading-5 text-ink">{entry.title}</p>
                  {entry.description ? (
                    <p className="mt-0.5 text-xs leading-5 text-muted">{entry.description}</p>
                  ) : null}
                </div>
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => remove(entry.id)}
                className="absolute right-2.5 top-2.5 rounded-md p-1 text-faint transition hover:bg-panel-2 hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used inside Providers.");
  return context;
}

/* ------------------------------------------------------------------ */

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <ToastProvider>{children}</ToastProvider>
    </ThemeProvider>
  );
}
