import type { MetadataRoute } from "next";
import {
  ALLOWED_SEARCH_AND_AI_AGENTS,
  DISALLOWED_CRAWL_PATHS,
  PUBLIC_ALLOWED_GEO_PATHS,
} from "@/lib/seo/crawler-policy";
import { getSiteOrigin } from "@/lib/site-config";

export default function robots(): MetadataRoute.Robots {
  const origin = getSiteOrigin();
  return {
    rules: [
      {
        userAgent: [...ALLOWED_SEARCH_AND_AI_AGENTS],
        allow: [...PUBLIC_ALLOWED_GEO_PATHS],
        disallow: [...DISALLOWED_CRAWL_PATHS],
      },
      {
        userAgent: "*",
        allow: ["/api/mcp$", "/"],
        disallow: [...DISALLOWED_CRAWL_PATHS],
      },
    ],
    sitemap: `${origin}/sitemap.xml`,
    host: origin,
  };
}
