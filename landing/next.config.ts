import type { NextConfig } from "next";

/*
 * A static site: `pnpm build` writes plain files to out/.
 * Vercel serves it from the domain root. GitHub Pages serves it from /aceternal,
 * so its workflow sets PAGES_BASE_PATH.
 */
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  basePath: process.env.PAGES_BASE_PATH || undefined,
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  outputFileTracingRoot: import.meta.dirname,
};

export default nextConfig;
