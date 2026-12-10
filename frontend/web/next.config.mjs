/** @type {import('next').NextConfig} */
const landingUrl = process.env.RECORDA_LANDING_INTERNAL_URL ?? "http://127.0.0.1:3001";

const nextConfig = {
  output: "standalone",
  reactStrictMode: true,
  // Aggressive fetch caching — avoids a Supabase round-trip on every click
  experimental: {
    // Default fetch timeout: 10 s. The Supabase host (ap-northeast-2) can be
    // slow; 10 s is enough to surface a real response without hanging forever.
    fetchCacheKeyPrefix: "recorda-v1",
  },
  webpack(config) {
    // Suppress the flood of warnings caused by cross-platform @next/swc-*
    // packages sitting in the root node_modules (not in frontend/web/node_modules).
    // webpack snapshot tracking hits them and complains they are not packages.
    const rootNodeModules = /^C:\\Users\\AKUWAT\\Documents\\GitHub\\Recorda\\node_modules\\/;
    config.snapshot = {
      ...config.snapshot,
      managedPaths: (config.snapshot?.managedPaths ?? []).filter(
        (p) => !rootNodeModules.test(p)
      ),
    };
    return config;
  },
  async rewrites() {
    return [
      { source: "/landing", destination: `${landingUrl}/` },
      { source: "/landing/:path*", destination: `${landingUrl}/:path*` },
      { source: "/static/:path*", destination: `${landingUrl}/static/:path*` },
      { source: "/demo/:path*", destination: `${landingUrl}/demo/:path*` },
      { source: "/early-access", destination: `${landingUrl}/early-access` },
    ];
  },
  async headers() {
    return [
      {
        // Tell the browser to treat Next.js pages as navigations (no extra
        // prefetch delays from repeated revalidation on soft-nav).
        source: "/:path*",
        headers: [
          { key: "X-DNS-Prefetch-Control", value: "on" },
        ],
      },
    ];
  },
};

export default nextConfig;
