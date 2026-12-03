/** Marketing layout: no sidebar, no topbar. The landing page stands alone. */
export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-bg text-ink">{children}</div>;
}
