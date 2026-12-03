export const wrap = "mx-auto w-full max-w-6xl px-5 sm:px-8";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 font-display text-[1.2rem] font-semibold tracking-[-0.03em] ${className}`}>
      <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
        <rect width="26" height="26" rx="7" fill="rgb(var(--accent))" />
        <path d="M7 9h12M7 13h12M7 17h6" stroke="rgb(var(--accent-contrast))" strokeWidth="2" strokeLinecap="round" />
      </svg>
      Recorda
    </span>
  );
}

export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
      <rect width="26" height="26" rx="7" fill="rgb(var(--accent))" />
      <path d="M7 9h12M7 13h12M7 17h6" stroke="rgb(var(--accent-contrast))" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
