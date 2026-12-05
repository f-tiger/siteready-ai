import type { MetadataRoute } from "next";
import benchmarkSnapshot from "@/data/benchmark-snapshot.json";
import { getSiteOrigin } from "@/lib/site-config";

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = getSiteOrigin();
  const now = new Date();

  const coreRoutes: MetadataRoute.Sitemap = [
    { url: `${origin}/`, lastModified: now, changeFrequency: "daily", priority: 1.0 },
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

  const scorecardRoutes: MetadataRoute.Sitemap = benchmarkSnapshot.entries.map((entry) => ({
    url: `${origin}/check/${encodeURIComponent(entry.domain)}`,
    lastModified: new Date(entry.auditedAt || benchmarkSnapshot.generatedAt || now),
    changeFrequency: "daily",
    priority: 0.8,
  }));

  return [...coreRoutes, ...scorecardRoutes];
}
