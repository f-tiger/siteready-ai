import type { MetadataRoute } from "next";
import { getSiteOrigin } from "@/lib/site-config";

export default function robots(): MetadataRoute.Robots {
  const origin = getSiteOrigin();
  return {
    rules: [
      {
        userAgent: [
          "*",
          "GPTBot",
          "OAI-SearchBot",
          "ChatGPT-User",
          "ClaudeBot",
          "PerplexityBot",
          "Google-Extended",
          "Applebot-Extended",
        ],
        allow: "/",
        disallow: ["/api/unlock", "/api/checkout", "/api/webhooks/", "/unlock", "/report"],
      },
    ],
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}
