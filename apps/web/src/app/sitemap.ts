import type { MetadataRoute } from "next";
import benchmarkSnapshot from "@/data/benchmark-snapshot.json";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import {
  buildReciprocalHreflangAlternates,
  listAllSeedGuides,
  listMicroToolDefinitions,
} from "@/lib/seo/seed-clusters";
import { getSiteOrigin } from "@/lib/site-config";

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = getSiteOrigin();
  const now = new Date();

  const coreRoutes: MetadataRoute.Sitemap = [
    { url: `${origin}/`, lastModified: now, changeFrequency: "daily", priority: 1.0 },
    {
      url: `${origin}/ai-agent-readiness-checker`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.97,
    },
    {
      url: `${origin}/eu-battery`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.95,
    },
    {
      url: `${origin}/eu-battery-passport-qr-generator`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.96,
    },
    {
      url: `${origin}/bfsg-accessibility-checker`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.96,
    },
    {
      url: `${origin}/de/lieferanten-batteriepass-check`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.92,
    },
    {
      url: `${origin}/llms-txt-generator`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.95,
    },
    {
      url: `${origin}/wcag-checker`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.95,
    },
    {
      url: `${origin}/benchmarks`,
      lastModified: new Date(benchmarkSnapshot.generatedAt || now),
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      url: `${origin}/mcp`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${origin}/llms.txt`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.8,
    },
    {
      url: `${origin}/llms-full.txt`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.85,
    },
    {
      url: `${origin}/pricing`,
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${origin}/terms`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.4,
    },
    {
      url: `${origin}/privacy`,
      lastModified: now,
      changeFrequency: "monthly",
      priority: 0.4,
    },
  ];

  const microToolRoutes: MetadataRoute.Sitemap = listMicroToolDefinitions().map((tool) => ({
    url: `${origin}${tool.path}`,
    lastModified: new Date(tool.updatedAt || now),
    changeFrequency: "weekly",
    priority: 0.9,
  }));

  const guideRoutes: MetadataRoute.Sitemap = listAllSeedGuides().map((guide) => {
    const alternates = buildReciprocalHreflangAlternates(guide.slug, guide.locale, origin);
    return {
      url: alternates.canonical,
      lastModified: new Date(guide.updatedAt || now),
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
      lastModified: new Date(entry.auditedAt || benchmarkSnapshot.generatedAt || now),
      changeFrequency: "daily",
      priority: 0.8,
    }));

  return [...coreRoutes, ...microToolRoutes, ...guideRoutes, ...scorecardRoutes];
}

