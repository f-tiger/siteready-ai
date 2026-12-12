/**
 * Deterministic Schema.org `@graph` JSON-LD Builder for Programmatic SEO & GEO Pages
 *
 * Pure TypeScript for Cloudflare Workers (`.open-next/worker.js`):
 * - Zero `node:*` imports
 * - Links `Organization`, `SoftwareApplication`, `TechArticle`, and `FAQPage`
 * - Escapes `<` (`\u003c`) in `serializeJsonLdSafe` to neutralize `</script>` XSS injection
 */

export type SeoLocale = "zh" | "en" | "de";

export type SeoBcp47Language = "zh-CN" | "en" | "de";

export interface JsonLdFaqItem {
  question: string;
  answer: string;
}

export interface BuildSeoJsonLdGraphInput {
  origin: string;
  pageUrl: string;
  headline: string;
  /** 55-85 word statutory Citation Capsule used as TechArticle description & AI abstract */
  description: string;
  locale: SeoLocale;
  dateModified?: string;
  aboutTopics?: ReadonlyArray<string>;
  faqs: ReadonlyArray<JsonLdFaqItem>;
}

export function mapSeoLocaleToBcp47(locale: SeoLocale): SeoBcp47Language {
  switch (locale) {
    case "zh":
      return "zh-CN";
    case "de":
      return "de";
    case "en":
    default:
      return "en";
  }
}

function normalizeOrigin(origin: string): string {
  return origin.trim().replace(/\/+$/, "");
}

/**
 * Builds a linked Schema.org `@graph` connecting:
 * 1. `Organization` (`SiteReady AI` — BYOC EU Western Europe edge compliance compiler)
 * 2. `SoftwareApplication` (`BusinessApplication` with `$79` `LOCK_79`, `$499` `SINGLE_499`, `$1,499` `PRO_1499` USD offers)
 * 3. `TechArticle` (`headline`, `description` = 80-word citation capsule, `inLanguage`, `mainEntityOfPage`, `dateModified`, `about`)
 * 4. `FAQPage` (`Question` / `Answer` pairs)
 */
export function buildSeoJsonLdGraph(input: BuildSeoJsonLdGraphInput): Record<string, unknown> {
  const cleanOrigin = normalizeOrigin(input.origin);
  const inLanguage = mapSeoLocaleToBcp47(input.locale);
  const dateModified = input.dateModified ?? "2026-12-11";
  const aboutTopics =
    input.aboutTopics && input.aboutTopics.length > 0
      ? input.aboutTopics
      : ["Regulation (EU) 2023/1542", "BFSG / WCAG 2.2 AA"];

  const orgId = `${cleanOrigin}/#organization`;
  const softwareId = `${cleanOrigin}/eu-battery#software`;
  const articleId = `${input.pageUrl}#article`;
  const faqId = `${input.pageUrl}#faq`;

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": orgId,
        name: "SiteReady AI",
        url: cleanOrigin,
        email: "support@agiscorecard.com",
        description:
          "BYOC EU Western Europe (Cloudflare weur D1 & eu R2) technical compliance compiler and edge mirror for Regulation (EU) 2023/1542 EU Battery Digital Product Passports, GS1 Digital Link CMYK K100 print vectors, and German BFSG / EN 301 549 / WCAG 2.2 AA storefront readiness. Operates strictly as a technical compliance compiler, not as a statutory EU Economic Operator.",
      },
      {
        "@type": "SoftwareApplication",
        "@id": softwareId,
        name: "SiteReady AI — EU Battery DPP & WCAG 2.2 AA Compiler",
        applicationCategory: "BusinessApplication",
        operatingSystem: "Cloudflare Workers (EU weur / eu Jurisdiction)",
        url: `${cleanOrigin}/eu-battery`,
        provider: { "@id": orgId },
        description:
          "Self-serve EU Battery Digital Product Passport compiler (Regulation (EU) 2023/1542 Art. 13(6) & Art. 77), pure CMYK K100 (0 0 0 1 setcmykcolor) GS1 QR vector generator, VIES repairer RBAC gate, BYOC CNAME + standalone Cloudflare Worker .zip Self-Custody Escape Hatch, and German BFSG / WCAG 2.2 AA DOM readiness toolkit for agile SMB & Mid-Market exporters.",
        offers: [
          {
            "@type": "Offer",
            sku: "LOCK_79",
            name: "Pre-Shipment CMYK K100 QR Lock (100% Credited Toward Annual Single or Pro)",
            price: "79.00",
            priceCurrency: "USD",
            url: `${cleanOrigin}/eu-battery?lock_mode=pre_cny`,
            availability: "https://schema.org/InStock",
          },
          {
            "@type": "Offer",
            sku: "SINGLE_499",
            name: "Standard Single Battery Line ($420/yr net upgrade after $79 Lock credit)",
            price: "499.00",
            priceCurrency: "USD",
            url: `${cleanOrigin}/eu-battery`,
            availability: "https://schema.org/InStock",
          },
          {
            "@type": "Offer",
            sku: "PRO_1499",
            name: "Pro Multi-SKU Suite + EcoBack DE Calculator Syndication ($1,420/yr net upgrade after $79 Lock credit)",
            price: "1499.00",
            priceCurrency: "USD",
            url: `${cleanOrigin}/eu-battery`,
            availability: "https://schema.org/InStock",
          },
        ],
      },
      {
        "@type": "TechArticle",
        "@id": articleId,
        headline: input.headline,
        description: input.description,
        inLanguage,
        url: input.pageUrl,
        mainEntityOfPage: {
          "@type": "WebPage",
          "@id": input.pageUrl,
        },
        dateModified,
        author: { "@id": orgId },
        publisher: { "@id": orgId },
        isPartOf: { "@id": softwareId },
        about: aboutTopics.map((topic) => ({
          "@type": "Thing",
          name: topic,
        })),
      },
      {
        "@type": "FAQPage",
        "@id": faqId,
        inLanguage,
        mainEntity: input.faqs.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
  };
}

/**
 * Serializes a JSON-LD payload safely for `<script type="application/ld+json">`,
 * escaping `<`, `>`, `&`, U+2028, and U+2029 so `</script>` (`\u003c/script\u003e`)
 * or `<!--` can never break out of the HTML script element.
 */
export function serializeJsonLdSafe(graph: unknown): string {
  return JSON.stringify(graph)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}
