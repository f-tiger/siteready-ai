import type { NextConfig } from "next";
import { HEADER_VERSION } from "./src/lib/fleet-account";

const nextConfig: NextConfig = {
  transpilePackages: ["@siteready/core-audit"],
  poweredByHeader: false,
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: "/",
        headers: [{ key: "X-Fleet-Header-Version", value: HEADER_VERSION }],
      },
      {
        source: "/((?!api|auth|unlock|report|01|_next).+)",
        headers: [{ key: "X-Fleet-Header-Version", value: HEADER_VERSION }],
      },
    ];
  },
};

export default nextConfig;
