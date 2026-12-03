import Nav from "@/components/landing/Nav";
import Hero from "@/components/landing/Hero";
import HowItWorks from "@/components/landing/HowItWorks";
import Exceptions from "@/components/landing/Exceptions";
import Trust from "@/components/landing/Trust";
import Cta from "@/components/landing/Cta";
import Footer from "@/components/landing/Footer";
import { serverApi } from "@/lib/server-api";
import { ServerApiError } from "@/lib/server-api";

export const metadata = {
  title: "Recorda: one record trail, clear decisions",
  description:
    "Recorda reads your purchase orders, delivery challans, goods receipts and invoices, lines them up, and shows exactly where they disagree.",
};

async function getSessionUser() {
  try {
    return await serverApi.me();
  } catch (error) {
    // Not signed in, or the API is unreachable - show the marketing defaults.
    if (error instanceof ServerApiError && error.status !== 401) {
      console.error("Landing session lookup failed:", error.message);
    }
    return null;
  }
}

export default async function LandingPage() {
  const user = await getSessionUser();
  const authed = Boolean(user?.is_active);
  return (
    <>
      <a className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-panel focus:px-3 focus:py-2" href="#main">Skip to content</a>
      <Nav authed={authed} />
      <main id="main">
        <Hero authed={authed} />
        <HowItWorks />
        <Exceptions />
        <Trust />
        <Cta />
      </main>
      <Footer />
    </>
  );
}
