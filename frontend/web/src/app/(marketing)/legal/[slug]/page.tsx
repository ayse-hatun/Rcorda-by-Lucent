import { notFound } from "next/navigation";

const PAGES: Record<string, { title: string; blurb: string }> = {
  "privacy-policy": {
    title: "Privacy Policy",
    blurb:
      "How Recorda collects, processes and retains your procurement documents and account data.",
  },
  "terms-of-service": {
    title: "Terms of Service",
    blurb:
      "The terms that govern your use of the Recorda platform during early access and beyond.",
  },
  "security-overview": {
    title: "Security Overview",
    blurb:
      "Tenant isolation, immutable audit trails, role-based access controls and data handling practices.",
  },
};

export function generateStaticParams() {
  return Object.keys(PAGES).map((slug) => ({ slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const page = PAGES[slug];
  return { title: page ? `${page.title}` : "Not found" };
}

export default async function LegalPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const page = PAGES[slug];
  if (!page) notFound();
  return (
    <main id="main" className="px-5 py-16 sm:py-24">
      <div className="mx-auto max-w-2xl rounded-2xl border border-line bg-panel p-8 shadow-card sm:p-10">
        <a className="mb-8 inline-block text-sm text-muted hover:text-ink" href="/">&larr; Back to recorda.ai</a>
        <h1 className="font-display text-4xl font-semibold tracking-[-0.04em]">{page.title}</h1>
        <p className="mt-4 text-lg leading-relaxed text-muted">{page.blurb}</p>
        <p className="mt-6 text-sm text-faint">
          This document is being finalised before public early access. Questions in the meantime? Write to{" "}
          <a className="text-accent underline-offset-2 hover:underline" href="mailto:support@recorda.ai">support@recorda.ai</a>.
        </p>
      </div>
    </main>
  );
}
