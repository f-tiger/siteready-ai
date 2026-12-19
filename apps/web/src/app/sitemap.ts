import type { MetadataRoute } from "next";
import benchmarkSnapshot from "@/data/benchmark-snapshot.json";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import {
  buildReciprocalHreflangAlternates,
  listAllSeedGuides,
  listMicroToolDefinitions,
} from "@/lib/seo/seed-clusters";
import { getSiteOrigin } from "@/lib/site-config";

export const STATIC_ROUTE_LASTMOD = {
  "/": "2026-12-19",
  "/ai-agent-readiness-checker": "2026-12-14",
  "/eu-battery": "2026-12-19",
  "/eu-battery-passport-qr-generator": "2026-12-14",
  "/bfsg-accessibility-checker": "2026-12-14",
  "/de/lieferanten-batteriepass-check": "2026-12-12",
  "/llms-txt-generator": "2026-12-10",
  "/wcag-checker": "2026-12-10",
  "/benchmarks": "2026-12-19",
  "/mcp": "2026-12-12",
  "/llms.txt": "2026-12-19",
  "/llms-full.txt": "2026-12-19",
  "/pricing": "2026-12-19",
  "/terms": "2026-11-15",
  "/privacy": "2026-11-15",
} as const;

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = getSiteOrigin();
  const benchmarkLastMod =
    benchmarkSnapshot.generatedAt || STATIC_ROUTE_LASTMOD["/benchmarks"];

  const coreRoutes: MetadataRoute.Sitemap = [
    {
      url: `${origin}/`,
      lastModified: STATIC_ROUTE_LASTMOD["/"],
      changeFrequency: "daily",
      priority: 1.0,
    },
    {
      url: `${origin}/ai-agent-readiness-checker`,
      lastModified: STATIC_ROUTE_LASTMOD["/ai-agent-readiness-checker"],
      changeFrequency: "weekly",
      priority: 0.97,
    },
    {
      url: `${origin}/eu-battery`,
      lastModified: STATIC_ROUTE_LASTMOD["/eu-battery"],
      changeFrequency: "weekly",
      priority: 0.95,
    },
    {
      url: `${origin}/eu-battery-passport-qr-generator`,
      lastModified: STATIC_ROUTE_LASTMOD["/eu-battery-passport-qr-generator"],
      changeFrequency: "weekly",
      priority: 0.96,
    },
    {
      url: `${origin}/bfsg-accessibility-checker`,
      lastModified: STATIC_ROUTE_LASTMOD["/bfsg-accessibility-checker"],
      changeFrequency: "weekly",
      priority: 0.96,
    },
    {
      url: `${origin}/de/lieferanten-batteriepass-check`,
      lastModified: STATIC_ROUTE_LASTMOD["/de/lieferanten-batteriepass-check"],
      changeFrequency: "weekly",
      priority: 0.92,
    },
    {
      url: `${origin}/llms-txt-generator`,
      lastModified: STATIC_ROUTE_LASTMOD["/llms-txt-generator"],
      changeFrequency: "weekly",
      priority: 0.95,
    },
    {
      url: `${origin}/wcag-checker`,
      lastModified: STATIC_ROUTE_LASTMOD["/wcag-checker"],
      changeFrequency: "weekly",
      priority: 0.95,
    },
    {
      url: `${origin}/benchmarks`,
      lastModified: benchmarkLastMod,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      url: `${origin}/mcp`,
      lastModified: STATIC_ROUTE_LASTMOD["/mcp"],
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${origin}/llms.txt`,
      lastModified: STATIC_ROUTE_LASTMOD["/llms.txt"],
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${origin}/llms-full.txt`,
      lastModified: STATIC_ROUTE_LASTMOD["/llms-full.txt"],
      changeFrequency: "weekly",
      priority: 0.85,
    },
    {
      url: `${origin}/pricing`,
      lastModified: STATIC_ROUTE_LASTMOD["/pricing"],
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${origin}/terms`,
      lastModified: STATIC_ROUTE_LASTMOD["/terms"],
      changeFrequency: "monthly",
      priority: 0.4,
    },
    {
      url: `${origin}/privacy`,
      lastModified: STATIC_ROUTE_LASTMOD["/privacy"],
      changeFrequency: "monthly",
      priority: 0.4,
    },
  ];

  const microToolRoutes: MetadataRoute.Sitemap = listMicroToolDefinitions().map((tool) => ({
    url: `${origin}${tool.path}`,
    lastModified: tool.updatedAt || STATIC_ROUTE_LASTMOD["/eu-battery"],
    changeFrequency: "weekly",
    priority: 0.9,
  }));

  const guideRoutes: MetadataRoute.Sitemap = listAllSeedGuides().map((guide) => {
    const alternates = buildReciprocalHreflangAlternates(guide.slug, guide.locale, origin);
    return {
      url: alternates.canonical,
      lastModified: guide.updatedAt || STATIC_ROUTE_LASTMOD["/eu-battery"],
      changeFrequency: "weekly",
      priority: 0.88,
      alternates: {
        languages: alternates.languages,
      },
    };
  });

  const scorecardRoutes: MetadataRoute.Sitemap = benchmarkSnapshot.entries
    .filter((entry) => !checkGtmNegativeIcp(entry.domain).outOfScope)
    .map((entry) => ({
      url: `${origin}/check/${encodeURIComponent(entry.domain)}`,
      lastModified: entry.auditedAt || benchmarkLastMod,
      changeFrequency: "daily",
      priority: 0.8,
    }));

  return [...coreRoutes, ...microToolRoutes, ...guideRoutes, ...scorecardRoutes];
}

