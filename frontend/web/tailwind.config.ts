import type { Config } from "tailwindcss";

const rgb = (variable: string) => `rgb(var(${variable}) / <alpha-value>)`;

const config: Config = {
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  darkMode: ["class", '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        bg: rgb("--bg"),
        "bg-deep": rgb("--bg-deep"),
        panel: rgb("--panel"),
        "panel-2": rgb("--panel-2"),
        "panel-3": rgb("--panel-3"),
        line: rgb("--line"),
        "line-strong": rgb("--line-strong"),
        ink: rgb("--ink"),
        muted: rgb("--muted"),
        faint: rgb("--faint"),
        accent: {
          DEFAULT: rgb("--accent"),
          strong: rgb("--accent-strong"),
          soft: rgb("--accent-soft"),
          ink: rgb("--accent-ink"),
          contrast: rgb("--accent-contrast"),
        },
        ok: {
          DEFAULT: rgb("--ok"),
          soft: rgb("--ok-soft"),
          ink: rgb("--ok-ink"),
        },
        warn: {
          DEFAULT: rgb("--warn"),
          soft: rgb("--warn-soft"),
          ink: rgb("--warn-ink"),
        },
        danger: {
          DEFAULT: rgb("--danger"),
          soft: rgb("--danger-soft"),
          ink: rgb("--danger-ink"),
        },
        info: {
          DEFAULT: rgb("--info"),
          soft: rgb("--info-soft"),
          ink: rgb("--info-ink"),
        },
      },
      fontFamily: {
        display: ["var(--font-display)"],
        sans: ["var(--font-sans)"],
        mono: ["var(--font-mono)"],
      },
      borderRadius: {
        xl: "0.75rem",
        "2xl": "1.1rem",
      },
      boxShadow: {
        card: "0 1px 2px rgb(var(--shadow-color) / 0.05), 0 18px 38px -30px rgb(var(--shadow-color) / 0.35)",
        lift: "0 2px 4px rgb(var(--shadow-color) / 0.06), 0 26px 50px -30px rgb(var(--shadow-color) / 0.4)",
        pop: "0 20px 55px -22px rgb(var(--shadow-color) / 0.45)",
      },
      keyframes: {
        "count-in": {
          from: { opacity: "0", transform: "translateY(4px)" },
          to: { opacity: "1", transform: "none" },
        },
      },
      animation: {
        "count-in": "count-in 0.5s cubic-bezier(0.22, 0.68, 0.24, 1) both",
      },
    },
  },
  plugins: [],
};

export default config;
