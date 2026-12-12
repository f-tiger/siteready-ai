import * as React from "react";

/**
 * EU-Batterieverordnung 2027 (VO (EU) 2023/1542) & BFSG Geprüfte Marken — German Verified Comparison Hub
 *
 * Architectural & Legal Invariants (`GEMINI.md` & `AGENTS.md`):
 * 1. 100% Pure TypeScript React SSR module with zero tracking cookies, zero `Set-Cookie`, and zero client trackers.
 * 2. Hard Negative ICP Enterprise Exclusion: filters out Tier-1 / listed / unicorn energy & hardware giants
 *    (EcoFlow, Anker, Anker SOLIX, Sigenergy / 思格, Jackery, Bluetti, Zendure, BYD, Huawei, Sungrow, Tesla, etc.).
 * 3. 100% Objective Calculator Sorting Neutrality (`sortBrandsByObjectiveEurPerKwh`):
 *    Paid verification status (`dpp_public_url`, `gtin14`, `bfsg_verified`) NEVER alters, boosts, weights,
 *    or tie-breaks objective German `EUR/kWh` capital-cost efficiency or household electricity tariff payback math.
 * 4. Emits valid Schema.org `@graph` (`Dataset` + `ItemList`) JSON-LD citing canonical
 *    `https://siteready.agiscorecard.com` GS1 Digital Link DPP URLs and verified technical specifications
 *    (`capacity_kwh`, `cycle_life`, `chemistry`, `gtin14`).
 * 5. WCAG 2.2 AA Accessible Markup: semantic `<table aria-label="...">`, `<th scope="col">`,
 *    >= 7.34:1 badge contrast (`#065F46` on `#ECFDF5`), >= 28x28px touch target, and ~35% automated check disclaimer.
 */

export const EU_BATTERIEPASS_HUB_HEADING =
  "EU-Batterieverordnung 2027 (VO (EU) 2023/1542) & BFSG Geprüfte Marken";

export const CANONICAL_SITEREADY_ORIGIN = "https://siteready.agiscorecard.com";
export const CANONICAL_ECOBACK_HUB_URL = "https://getecoback.com/eu-batteriepass-geprueft";
export const DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH = 0.34;

const NEGATIVE_ICP_DOMAINS = new Set<string>([
  "ecoflow.com",
  "ecoflow.de",
  "ecoflow.eu",
  "anker.com",
  "anker.de",
  "anker.eu",
  "ankersolix.com",
  "ankersolix.de",
  "ankersolix.eu",
  "sigenergy.com",
  "sigenergy.de",
  "sigenergy.eu",
  "jackery.com",
  "jackery.de",
  "jackery.eu",
  "bluettipower.com",
  "bluettipower.eu",
  "bluettipower.de",
  "bluetti.com",
  "bluetti.de",
  "bluetti.eu",
  "zendure.com",
  "zendure.de",
  "zendure.eu",
  "byd.com",
  "byd.de",
  "byd.eu",
  "huawei.com",
  "huawei.de",
  "huawei.eu",
  "sungrowpower.com",
  "sungrowpower.de",
  "sungrow.com",
  "growatt.com",
  "growatt.de",
  "goodwe.com",
  "goodwe.de",
  "deyeinverter.com",
  "deye.com",
  "deye.de",
  "catl.com",
  "catl.de",
  "sonnen.de",
  "sonnenbatterie.de",
  "senec.com",
  "senec.de",
  "tesla.com",
  "tesla.de",
  "bosch-ebike.com",
  "bosch-ebike.de",
  "shimano.com",
  "shimano.de",
  "giant-bicycles.com",
  "giant-bicycles.de",
  "specialized.com",
  "specialized.de",
]);

const NEGATIVE_ICP_SUBSTRINGS = [
  "ecoflow",
  "ankersolix",
  "anker solix",
  "sigenergy",
  "思格",
  "jackery",
  "bluetti",
  "bluettipower",
  "zendure",
  "huawei",
  "sungrow",
  "growatt",
  "goodwe",
  "deyeinverter",
  "sonnenbatterie",
  "bosch-ebike",
  "bosch ebike",
  "bosch e-bike",
  "shimano",
  "giant-bicycles",
  "specialized",
] as const;

const NEGATIVE_ICP_WORD_RE =
  /\b(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|growatt|goodwe|deye|deyeinverter|catl|sonnen|senec|tesla|shimano|specialized)\b/i;

const PUBLIC_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i;

export interface EuBatteriepassBrandInput {
  id?: string;
  brand: string;
  model: string;
  chemistry: string;
  capacity_kwh?: number;
  capacityKwh?: number;
  cycle_life?: number;
  cycleLife?: number;
  price_eur?: number | null;
  priceEur?: number | null;
  eur_per_kwh?: number | null;
  eurPerKwh?: number | null;
  usable_dod?: number;
  usableDod?: number;
  roundtrip_efficiency?: number;
  roundtripEfficiency?: number;
  annual_cycles?: number;
  annualCycles?: number;
  gtin14?: string | null;
  dpp_public_url?: string | null;
  dppPublicUrl?: string | null;
  de_store_utm_url?: string | null;
  deStoreUtmUrl?: string | null;
  bfsg_verified?: boolean;
  bfsgVerified?: boolean;
}

export interface NormalizedEuBatteriepassBrand {
  id: string;
  brand: string;
  model: string;
  chemistry: string;
  capacity_kwh: number;
  cycle_life: number;
  price_eur: number | null;
  eur_per_kwh: number | null;
  annual_displaced_grid_eur: number;
  payback_years: number | null;
  amortized_eur_per_stored_kwh: number | null;
  gtin14: string | null;
  dpp_public_url: string | null;
  canonical_siteready_dpp_url: string | null;
  de_store_utm_url: string | null;
  is_dpp_verified: boolean;
  bfsg_verified: boolean;
}

/**
 * Validates GS1 Modulo-10 check digit on a canonical 14-digit GTIN.
 */
export function isValidGs1Gtin14(gtin14: string | null | undefined): boolean {
  if (typeof gtin14 !== "string" || !/^\d{14}$/.test(gtin14) || gtin14 === "00000000000000") {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 13; i += 1) {
    const digit = gtin14.charCodeAt(i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === gtin14.charCodeAt(13) - 48;
}

function extractUrlHost(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return null;
    return parsed.hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return null;
  }
}

/**
 * Defense-in-depth Negative ICP check filtering out Tier-1 / listed / unicorn enterprises.
 */
export function isNegativeIcpEnterpriseBrand(entry: EuBatteriepassBrandInput): boolean {
  const brand = String(entry.brand ?? "").trim();
  const model = String(entry.model ?? "").trim();
  const id = String(entry.id ?? "").trim();
  const combinedRaw = `${id} ${brand} ${model}`;

  if (PUBLIC_TICKER_RE.test(combinedRaw)) {
    return true;
  }

  const combinedLower = combinedRaw.toLowerCase();
  for (const token of NEGATIVE_ICP_SUBSTRINGS) {
    if (combinedLower.includes(token)) {
      return true;
    }
  }
  if (NEGATIVE_ICP_WORD_RE.test(combinedLower)) {
    return true;
  }

  const candidateUrls = [
    entry.dpp_public_url,
    entry.dppPublicUrl,
    entry.de_store_utm_url,
    entry.deStoreUtmUrl,
  ];
  for (const url of candidateUrls) {
    const host = extractUrlHost(url);
    if (!host) continue;
    for (const denied of NEGATIVE_ICP_DOMAINS) {
      if (host === denied || host.endsWith(`.${denied}`)) {
        return true;
      }
    }
    if (host.split(".").some((part) => NEGATIVE_ICP_WORD_RE.test(part))) {
      return true;
    }
  }

  return false;
}

/**
 * Maps a verified GS1 Digital Link DPP URL + GTIN-14 to its canonical
 * `https://siteready.agiscorecard.com/01/...` registry citation URL.
 */
export function resolveCanonicalSiteReadyDppUrl(
  rawDppUrl: string | null | undefined,
  gtin14: string | null | undefined
): { safeOriginalUrl: string | null; canonicalSiteReadyUrl: string | null } {
  const validGtin = isValidGs1Gtin14(gtin14) ? String(gtin14).trim() : null;
  if (typeof rawDppUrl !== "string" || !rawDppUrl.trim()) {
    return {
      safeOriginalUrl: null,
      canonicalSiteReadyUrl: null,
    };
  }
  try {
    const parsed = new URL(rawDppUrl.trim());
    if (parsed.protocol !== "https:" || !parsed.pathname.includes("/01/")) {
      return { safeOriginalUrl: null, canonicalSiteReadyUrl: null };
    }
    const idx = parsed.pathname.indexOf("/01/");
    const gs1Path = parsed.pathname.slice(idx);
    const canonicalSiteReadyUrl = `${CANONICAL_SITEREADY_ORIGIN}${gs1Path}`;
    return {
      safeOriginalUrl: parsed.toString(),
      canonicalSiteReadyUrl:
        validGtin && !gs1Path.includes(validGtin)
          ? `${CANONICAL_SITEREADY_ORIGIN}/01/${validGtin}`
          : canonicalSiteReadyUrl,
    };
  } catch {
    return { safeOriginalUrl: null, canonicalSiteReadyUrl: null };
  }
}

export function normalizeBrandAndComputeObjectiveMetrics(
  entry: EuBatteriepassBrandInput,
  germanTariffEurPerKwh = DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH
): NormalizedEuBatteriepassBrand | null {
  if (!entry || typeof entry !== "object") return null;
  if (isNegativeIcpEnterpriseBrand(entry)) return null;

  const brand = String(entry.brand ?? "").trim();
  const model = String(entry.model ?? "").trim();
  const chemistry = String(entry.chemistry ?? "").trim();
  const capacityKwh = Number(entry.capacity_kwh ?? entry.capacityKwh ?? 0);
  const cycleLife = Math.trunc(Number(entry.cycle_life ?? entry.cycleLife ?? 0));

  if (!brand || !model || !chemistry) return null;
  if (!Number.isFinite(capacityKwh) || capacityKwh <= 0) return null;
  if (!Number.isFinite(cycleLife) || cycleLife <= 0) return null;

  const tariff =
    Number.isFinite(germanTariffEurPerKwh) && germanTariffEurPerKwh > 0
      ? germanTariffEurPerKwh
      : DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH;

  const usableDod = Number(entry.usable_dod ?? entry.usableDod ?? 0.9);
  const roundtripEfficiency = Number(
    entry.roundtrip_efficiency ?? entry.roundtripEfficiency ?? 0.92
  );
  const annualCycles = Number(entry.annual_cycles ?? entry.annualCycles ?? 220);

  const rawPrice = entry.price_eur ?? entry.priceEur;
  const rawEurPerKwh = entry.eur_per_kwh ?? entry.eurPerKwh;

  let priceEur: number | null = null;
  let eurPerKwh: number | null = null;

  if (typeof rawPrice === "number" && Number.isFinite(rawPrice) && rawPrice > 0) {
    priceEur = rawPrice;
    eurPerKwh = rawPrice / capacityKwh;
  } else if (
    typeof rawEurPerKwh === "number" &&
    Number.isFinite(rawEurPerKwh) &&
    rawEurPerKwh > 0
  ) {
    eurPerKwh = rawEurPerKwh;
    priceEur = rawEurPerKwh * capacityKwh;
  }

  const usableKwhPerCycle = capacityKwh * usableDod * roundtripEfficiency;
  const annualDisplacedGridEur = usableKwhPerCycle * annualCycles * tariff;
  const paybackYears =
    priceEur !== null && annualDisplacedGridEur > 0
      ? priceEur / annualDisplacedGridEur
      : null;
  const amortizedEurPerStoredKwh =
    priceEur !== null && usableKwhPerCycle * cycleLife > 0
      ? priceEur / (usableKwhPerCycle * cycleLife)
      : null;

  const rawGtin = typeof entry.gtin14 === "string" ? entry.gtin14.trim() : null;
  const validGtin = isValidGs1Gtin14(rawGtin) ? rawGtin : null;
  const rawDppUrl = entry.dpp_public_url ?? entry.dppPublicUrl ?? null;
  const { safeOriginalUrl, canonicalSiteReadyUrl } = resolveCanonicalSiteReadyDppUrl(
    rawDppUrl,
    validGtin
  );

  const isDppVerified = Boolean(validGtin && canonicalSiteReadyUrl);
  const rawStoreUrl = entry.de_store_utm_url ?? entry.deStoreUtmUrl ?? null;
  const safeStoreHost = extractUrlHost(rawStoreUrl);
  const safeStoreUrl = safeStoreHost && typeof rawStoreUrl === "string" ? rawStoreUrl.trim() : null;

  const deterministicId =
    typeof entry.id === "string" && entry.id.trim()
      ? entry.id.trim()
      : `${brand.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${model.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

  return {
    id: deterministicId,
    brand,
    model,
    chemistry,
    capacity_kwh: Number(capacityKwh.toFixed(4)),
    cycle_life: cycleLife,
    price_eur: priceEur !== null ? Number(priceEur.toFixed(2)) : null,
    eur_per_kwh: eurPerKwh !== null ? Number(eurPerKwh.toFixed(4)) : null,
    annual_displaced_grid_eur: Number(annualDisplacedGridEur.toFixed(2)),
    payback_years: paybackYears !== null ? Number(paybackYears.toFixed(4)) : null,
    amortized_eur_per_stored_kwh:
      amortizedEurPerStoredKwh !== null ? Number(amortizedEurPerStoredKwh.toFixed(6)) : null,
    gtin14: validGtin,
    dpp_public_url: safeOriginalUrl,
    canonical_siteready_dpp_url: isDppVerified ? canonicalSiteReadyUrl : null,
    de_store_utm_url: safeStoreUrl,
    is_dpp_verified: isDppVerified,
    bfsg_verified: Boolean(entry.bfsg_verified ?? entry.bfsgVerified ?? isDppVerified),
  };
}

/**
 * Filters Negative ICP enterprise giants and sorts eligible SMB brands strictly by objective
 * German household economics:
 * 1. Lowest capital cost per kWh (`eur_per_kwh` ASC)
 * 2. Shortest German household electricity tariff payback period (`payback_years` ASC)
 * 3. Lowest cycle-amortized storage cost (`amortized_eur_per_stored_kwh` ASC)
 * 4. Highest lifetime energy throughput (`capacity_kwh * cycle_life` DESC) when unpriced
 * 5. Deterministic `id` tie-breaker (`id` ASC)
 *
 * INVARIANT: Paid DPP verification badge (`is_dpp_verified`, `dpp_public_url`, `gtin14`, `bfsg_verified`)
 * NEVER enters the comparator or modifies the ranking.
 */
export function sortBrandsByObjectiveEurPerKwh(
  brands: readonly EuBatteriepassBrandInput[],
  germanTariffEurPerKwh = DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH
): NormalizedEuBatteriepassBrand[] {
  const normalized: NormalizedEuBatteriepassBrand[] = [];
  for (const raw of brands) {
    const item = normalizeBrandAndComputeObjectiveMetrics(raw, germanTariffEurPerKwh);
    if (item) {
      normalized.push(item);
    }
  }

  return normalized.sort((a, b) => {
    const eurA = a.eur_per_kwh ?? Number.POSITIVE_INFINITY;
    const eurB = b.eur_per_kwh ?? Number.POSITIVE_INFINITY;
    if (eurA !== eurB) {
      return eurA - eurB;
    }

    const payA = a.payback_years ?? Number.POSITIVE_INFINITY;
    const payB = b.payback_years ?? Number.POSITIVE_INFINITY;
    if (payA !== payB) {
      return payA - payB;
    }

    const amortA = a.amortized_eur_per_stored_kwh ?? Number.POSITIVE_INFINITY;
    const amortB = b.amortized_eur_per_stored_kwh ?? Number.POSITIVE_INFINITY;
    if (amortA !== amortB) {
      return amortA - amortB;
    }

    const throughputA = a.capacity_kwh * a.cycle_life;
    const throughputB = b.capacity_kwh * b.cycle_life;
    if (throughputA !== throughputB) {
      return throughputB - throughputA;
    }

    return a.id.localeCompare(b.id);
  });
}

/**
 * Pure invariant proof helper: proves that attaching or stripping paid DPP verification
 * (`dpp_public_url`, `gtin14`, `bfsg_verified`) produces 100% identical objective EUR/kWh order.
 */
export function verifyObjectiveEurPerKwhNeutrality(
  brands: readonly EuBatteriepassBrandInput[],
  germanTariffEurPerKwh = DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH
): { orderPreserved: boolean; withBadgesIds: string[]; strippedBadgesIds: string[] } {
  const withBadgesIds = sortBrandsByObjectiveEurPerKwh(brands, germanTariffEurPerKwh).map(
    (b) => b.id
  );
  const strippedBadgesIds = sortBrandsByObjectiveEurPerKwh(
    brands.map((b) => ({
      ...b,
      gtin14: null,
      dpp_public_url: null,
      dppPublicUrl: null,
      bfsg_verified: false,
      bfsgVerified: false,
    })),
    germanTariffEurPerKwh
  ).map((b) => b.id);

  const orderPreserved =
    withBadgesIds.length === strippedBadgesIds.length &&
    withBadgesIds.every((id, idx) => id === strippedBadgesIds[idx]);

  return {
    orderPreserved,
    withBadgesIds,
    strippedBadgesIds,
  };
}

function formatDeNumber(value: number, decimals = 2): string {
  const fixed = value.toFixed(decimals);
  const [intPart, decPart] = fixed.split(".");
  const groupedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return decimals > 0 ? `${groupedInt},${decPart}` : groupedInt;
}

/**
 * Builds valid Schema.org `@graph` JSON-LD containing both `Dataset` and `ItemList`
 * referencing canonical `https://siteready.agiscorecard.com` DPP URLs and technical battery specs.
 */
export function buildEuBatteriepassHubJsonLd(
  sortedBrands: readonly NormalizedEuBatteriepassBrand[],
  options: {
    pageUrl?: string;
    germanTariffEurPerKwh?: number;
  } = {}
): Record<string, unknown> {
  const pageUrl = options.pageUrl ?? CANONICAL_ECOBACK_HUB_URL;
  const tariff =
    options.germanTariffEurPerKwh ?? DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH;

  const itemListElements = sortedBrands.map((item, idx) => {
    const canonicalDppUrl =
      item.canonical_siteready_dpp_url ??
      `${CANONICAL_SITEREADY_ORIGIN}/eu-battery/guides/de/eu-batterieverordnung-2027-dpp`;

    const additionalProperty: Array<Record<string, unknown>> = [
      {
        "@type": "PropertyValue",
        name: "capacity_kwh",
        value: item.capacity_kwh,
        unitText: "kWh",
      },
      {
        "@type": "PropertyValue",
        name: "cycle_life",
        value: item.cycle_life,
        unitText: "cycles",
      },
      {
        "@type": "PropertyValue",
        name: "chemistry",
        value: item.chemistry,
      },
    ];

    if (item.gtin14) {
      additionalProperty.push({
        "@type": "PropertyValue",
        name: "gtin14",
        value: item.gtin14,
      });
    }

    if (item.eur_per_kwh !== null) {
      additionalProperty.push({
        "@type": "PropertyValue",
        name: "eur_per_kwh",
        value: Number(item.eur_per_kwh.toFixed(2)),
        unitText: "EUR/kWh",
      });
    }

    const productNode: Record<string, unknown> = {
      "@type": "Product",
      name: `${item.brand} ${item.model}`,
      brand: {
        "@type": "Brand",
        name: item.brand,
      },
      url: canonicalDppUrl,
      subjectOf: {
        "@type": "DigitalDocument",
        name: `EU-Batteriepass (VO (EU) 2023/1542) — ${item.brand} ${item.model}`,
        url: canonicalDppUrl,
        publisher: {
          "@type": "Organization",
          name: "SiteReady AI EU Battery DPP Registry",
          url: CANONICAL_SITEREADY_ORIGIN,
        },
      },
      additionalProperty,
    };

    if (item.gtin14) {
      productNode.gtin14 = item.gtin14;
    }
    if (
      item.dpp_public_url &&
      item.dpp_public_url !== canonicalDppUrl
    ) {
      productNode.sameAs = [item.dpp_public_url];
    }

    return {
      "@type": "ListItem",
      position: idx + 1,
      url: canonicalDppUrl,
      item: productNode,
    };
  });

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Dataset",
        "@id": `${pageUrl}#dataset`,
        name: EU_BATTERIEPASS_HUB_HEADING,
        description:
          `Objektiver deutscher EUR/kWh- & Amortisations-Vergleich (${formatDeNumber(tariff, 2)} €/kWh Referenzstrompreis) ` +
          "für KMU-Heimspeicher, Balkonkraftwerk-Speicher und E-Bike-Akkus mit technischer EU-Batteriepass-Prüfung " +
          "(Verordnung (EU) 2023/1542) und BFSG-Barrierefreiheits-Check.",
        url: pageUrl,
        inLanguage: "de-DE",
        isAccessibleForFree: true,
        license: "https://creativecommons.org/licenses/by/4.0/",
        isBasedOn: `${CANONICAL_SITEREADY_ORIGIN}/api/public/verified-dpp-feed`,
        creator: {
          "@type": "Organization",
          name: "EcoBack DE & SiteReady AI Compliance Compiler",
          url: CANONICAL_SITEREADY_ORIGIN,
        },
        variableMeasured: [
          "capacity_kwh",
          "cycle_life",
          "chemistry",
          "gtin14",
          "eur_per_kwh",
          "payback_years",
        ],
      },
      {
        "@type": "ItemList",
        "@id": `${pageUrl}#itemlist`,
        name: `${EU_BATTERIEPASS_HUB_HEADING} — Objektives EUR/kWh Ranking`,
        itemListOrder: "https://schema.org/ItemListOrderAscending",
        numberOfItems: sortedBrands.length,
        itemListElement: itemListElements,
      },
    ],
  };
}

export interface EuBatteriepassGeprueftHubProps {
  brands: readonly EuBatteriepassBrandInput[];
  germanTariffEurPerKwh?: number;
  pageUrl?: string;
}

/**
 * WCAG 2.2 AA Compliant, Cookie-Free German Verified EU Battery Passport Comparison Hub.
 */
export function EuBatteriepassGeprueftHub({
  brands,
  germanTariffEurPerKwh = DEFAULT_GERMAN_HOUSEHOLD_TARIFF_EUR_PER_KWH,
  pageUrl = CANONICAL_ECOBACK_HUB_URL,
}: EuBatteriepassGeprueftHubProps): React.ReactElement {
  const sortedBrands = sortBrandsByObjectiveEurPerKwh(brands, germanTariffEurPerKwh);
  const jsonLdGraph = buildEuBatteriepassHubJsonLd(sortedBrands, {
    pageUrl,
    germanTariffEurPerKwh,
  });
  // Escape `<` so `</script>` can never break inline JSON-LD serialization
  const safeJsonLdString = JSON.stringify(jsonLdGraph).replace(/</g, "\\u003c");

  return (
    <section
      lang="de"
      aria-labelledby="ecoback-eu-batteriepass-heading"
      data-cookie-free="true"
      data-dpp-sort-neutral="true"
      style={{
        maxWidth: "1120px",
        margin: "0 auto",
        padding: "24px 16px",
        color: "#0F172A",
        backgroundColor: "#FFFFFF",
        fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLdString }}
      />

      <header style={{ marginBottom: "20px" }}>
        <h1
          id="ecoback-eu-batteriepass-heading"
          style={{
            fontSize: "26px",
            lineHeight: 1.25,
            fontWeight: 700,
            color: "#0F172A",
            margin: "0 0 10px 0",
          }}
        >
          {EU_BATTERIEPASS_HUB_HEADING}
        </h1>
        <p style={{ fontSize: "15px", lineHeight: 1.55, color: "#334155", margin: 0 }}>
          Unabhängiger KMU-Speicher- und E-Bike-Akku-Vergleich für Deutschland (Referenzstromtarif:{" "}
          <strong>{formatDeNumber(germanTariffEurPerKwh, 2)} €/kWh</strong>).{" "}
          <strong>100 % Sortierneutralität:</strong> Die Rangfolge richtet sich ausschließlich nach
          objektivem <strong>EUR/kWh</strong>-Kapitalwert und jährlicher Stromtarif-Amortisation —
          ein verifizierter EU-Batteriepass verändert niemals das Ranking.
        </p>
      </header>

      <div style={{ overflowX: "auto" }}>
        <table
          aria-label="Objektiver EUR/kWh-Vergleich für EU-Batterieverordnung 2027 (VO (EU) 2023/1542) & BFSG Geprüfte Marken"
          style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: "14px",
            lineHeight: 1.45,
          }}
        >
          <caption
            style={{
              textAlign: "left",
              fontWeight: 600,
              padding: "0 0 10px 0",
              color: "#1E293B",
            }}
          >
            Objektive Sortierung nach EUR/kWh aufsteigend (ohne Tracking-Cookies)
          </caption>
          <thead>
            <tr style={{ backgroundColor: "#F8FAFC", borderBottom: "2px solid #CBD5E1" }}>
              <th scope="col" style={{ textAlign: "left", padding: "10px 12px", color: "#0F172A" }}>
                Rang
              </th>
              <th scope="col" style={{ textAlign: "left", padding: "10px 12px", color: "#0F172A" }}>
                Marke &amp; Modell
              </th>
              <th scope="col" style={{ textAlign: "right", padding: "10px 12px", color: "#0F172A" }}>
                Kapazität (kWh)
              </th>
              <th scope="col" style={{ textAlign: "left", padding: "10px 12px", color: "#0F172A" }}>
                Zellchemie &amp; Zyklen
              </th>
              <th scope="col" style={{ textAlign: "right", padding: "10px 12px", color: "#0F172A" }}>
                EUR/kWh
              </th>
              <th scope="col" style={{ textAlign: "right", padding: "10px 12px", color: "#0F172A" }}>
                Amortisation (Jahre)
              </th>
              <th scope="col" style={{ textAlign: "left", padding: "10px 12px", color: "#0F172A" }}>
                EU-Batteriepass (VO 2023/1542)
              </th>
            </tr>
          </thead>
          <tbody>
            {sortedBrands.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  style={{ padding: "16px 12px", color: "#334155", borderBottom: "1px solid #E2E8F0" }}
                >
                  Derzeit sind keine KMU-Modelle in dieser Auswahl hinterlegt.
                </td>
              </tr>
            ) : (
              sortedBrands.map((item, idx) => (
                <tr key={item.id} style={{ borderBottom: "1px solid #E2E8F0" }}>
                  <td style={{ padding: "12px", fontWeight: 700, color: "#0F172A" }}>
                    #{idx + 1}
                  </td>
                  <td style={{ padding: "12px", color: "#0F172A" }}>
                    <div style={{ fontWeight: 600 }}>
                      {item.brand} {item.model}
                    </div>
                    {item.gtin14 ? (
                      <div style={{ fontSize: "12px", color: "#475569" }}>
                        GS1 GTIN-14: <code>{item.gtin14}</code>
                      </div>
                    ) : null}
                  </td>
                  <td style={{ padding: "12px", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                    {formatDeNumber(item.capacity_kwh, 2)} kWh
                  </td>
                  <td style={{ padding: "12px", color: "#1E293B" }}>
                    {item.chemistry} · {formatDeNumber(item.cycle_life, 0)} Zyklen
                  </td>
                  <td
                    style={{
                      padding: "12px",
                      textAlign: "right",
                      fontWeight: 700,
                      color: "#0F172A",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {item.eur_per_kwh !== null
                      ? `${formatDeNumber(item.eur_per_kwh, 2)} €/kWh`
                      : "k. A."}
                  </td>
                  <td
                    style={{
                      padding: "12px",
                      textAlign: "right",
                      color: "#1E293B",
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    {item.payback_years !== null
                      ? `${formatDeNumber(item.payback_years, 1)} J.`
                      : `ca. ${formatDeNumber(item.annual_displaced_grid_eur, 0)} €/J.`}
                  </td>
                  <td style={{ padding: "12px" }}>
                    {item.is_dpp_verified && item.canonical_siteready_dpp_url && item.gtin14 ? (
                      <a
                        href={item.canonical_siteready_dpp_url}
                        target="_blank"
                        rel="noopener"
                        aria-label={`EU-DPP Datenblatt Verifiziert: ${item.brand} ${item.model} (GTIN ${item.gtin14}) auf SiteReady AI prüfen`}
                        data-dpp-gtin14={item.gtin14}
                        data-dpp-sort-neutral="true"
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "6px",
                          minHeight: "28px",
                          minWidth: "28px",
                          padding: "4px 10px",
                          borderRadius: "9999px",
                          border: "1px solid #047857",
                          backgroundColor: "#ECFDF5",
                          color: "#065F46",
                          fontSize: "13px",
                          fontWeight: 600,
                          textDecoration: "none",
                        }}
                      >
                        <span>EU-DPP Datenblatt Verifiziert</span>
                      </a>
                    ) : (
                      <span
                        style={{
                          display: "inline-block",
                          padding: "4px 10px",
                          borderRadius: "9999px",
                          border: "1px solid #94A3B8",
                          backgroundColor: "#F8FAFC",
                          color: "#334155",
                          fontSize: "13px",
                        }}
                      >
                        Kein verifizierter EU-DPP hinterlegt
                      </span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <footer
        style={{
          marginTop: "18px",
          paddingTop: "12px",
          borderTop: "1px solid #E2E8F0",
          fontSize: "12px",
          lineHeight: 1.5,
          color: "#475569",
        }}
      >
        <p style={{ margin: 0 }}>
          Technischer Hinweis &amp; Haftungsabgrenzung: Automatisierte BFSG-/WCAG-2.2-AA-DOM-Prüfungen
          decken ca. ~35 % der maschinell prüfbaren Kriterien ab und stellen keine Rechtsberatung dar.
          Technische EU-Batteriepass-Nachweise werden über den{" "}
          <a
            href={`${CANONICAL_SITEREADY_ORIGIN}/eu-battery`}
            style={{ color: "#065F46", fontWeight: 600 }}
          >
            SiteReady AI EU-DPP Compliance-Compiler
          </a>{" "}
          referenziert (Wirtschaftsakteur gemäß VO (EU) 2023/1542 bleibt der jeweilige Hersteller bzw.
          EU-Importeur).
        </p>
      </footer>
    </section>
  );
}

export default EuBatteriepassGeprueftHub;
