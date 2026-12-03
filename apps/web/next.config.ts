import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@siteready/core-audit"],
  poweredByHeader: false,
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
