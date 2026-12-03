import HalftoneWordmarkFooter from "@/components/ui/halftone-wordmark-footer";

const YEAR = new Date().getFullYear();

export default function Footer() {
  return (
    <HalftoneWordmarkFooter
      wordmark="recorda"
      label="Recorda"
      meta={`©${YEAR} · One record trail. Clear decisions.`}
      palette={{ background: "#090d18", ink: "#e6ebf6", warm: "#ffb224" }}
      height="clamp(400px, 40vw, 580px)"
      dotGap={6}
      columns={[
        {
          title: "Product",
          links: [
            { label: "How it works", href: "/#flow" },
            { label: "Mismatches", href: "/#exceptions" },
            { label: "Security", href: "/#trust" },
          ],
        },
        {
          title: "Legal",
          links: [
            { label: "Privacy Policy", href: "/legal/privacy-policy" },
            { label: "Terms of Service", href: "/legal/terms-of-service" },
            { label: "Security Overview", href: "/legal/security-overview" },
          ],
        },
        {
          title: "Contact",
          links: [
            { label: "support@recorda.ai", href: "mailto:support@recorda.ai" },
            { label: "Sign in", href: "/login" },
          ],
        },
      ]}
    />
  );
}
