import React from "react";
import {
  type Gs1IdentifierType,
  buildGs1DigitalLinkPath,
  validateAndNormalizeGtin,
  validateGs1Identifier,
} from "@/lib/dpp/gs1";
import {
  type D1DatabaseLike,
  type DppCloudflareEnv,
  type DppModelRow,
  type DppRepairerGrantRow,
  type DppTenantRow,
  type DppUnitRow,
  hmacSha256Hex,
  resolveDppEnv,
  timingSafeHexEqual,
} from "@/lib/dpp/runtime";
import {
  type AuthorityTierFields,
  type BatteryCategory,
  type BatteryPassportPayload,
  BatteryPassportSchema,
  type LegitimateInterestTierFields,
  type PassportStatus,
  type PublicTierFields,
  type RedactedPassportView,
  type RegulatoryMode,
  type VisibilityTier,
  redactPassportForViewer,
} from "@/lib/dpp/schema";
import {
  FROZEN_ARCHIVAL_MAINTENANCE_BANNER,
  type Gs1MaintenanceBanner,
  type Gs1PassportGraceMode,
  resolveGs1PassportGraceState,
} from "@/lib/dpp/registry-export-pack";
import {
  buildCookieFreeDppHeaders,
  extractEffectiveRequestHost,
  verifyTenantHostForGtin,
} from "@/lib/dpp/tenant-host";

export type SupportedDppLang = "EN" | "DE" | "FR" | "NL";

const SUPPORTED_LANGS = new Set<SupportedDppLang>(["EN", "DE", "FR", "NL"]);

interface UiStrings {
  langCode: string;
  skipToMain: string;
  regulationBadge: string;
  quickCardTitle: string;
  warrantyLinkLabel: string;
  compatibilityLabel: string;
  expectedLifetimeLabel: string;
  yearsUnit: string;
  collectionHeading: string;
  specsHeading: string;
  colParameter: string;
  colValue: string;
  colProvenance: string;
  statusConfirmed: string;
  statusMissing: string;
  notApplicable: string;
  carbonAndRecycledHeading: string;
  carbonFootprintLabel: string;
  carbonClassLabel: string;
  recycledContentLabel: string;
  cycleLifeLabel: string;
  conformityDocLink: string;
  repairerLockedHeading: string;
  repairerLockedBody: string;
  repairerUnlockedHeading: string;
  bomLabel: string;
  safetyDisassemblyLabel: string;
  partCatalogLabel: string;
  toolSequenceLabel: string;
  externalVaultLinkLabel: string;
  authorityHeading: string;
  authorityTestReportsLabel: string;
  unitIdentifierLabel: string;
  lifecycleStatusLabel: string;
  footerResidency: string;
  footerLiability: string;
  footerImpressumPrefix: string;
  fieldLabels: {
    manufacturer_identification: string;
    manufacturing_place_and_date: string;
    battery_mass_kg: string;
    rated_capacity_ah: string;
    energy_capacity_kwh: string;
    nominal_voltage_v: string;
    chemistry: string;
    hazardous_substances: string;
    extinguishing_agent: string;
    critical_raw_materials: string;
  };
}

const UI_DICTIONARY: Record<SupportedDppLang, UiStrings> = {
  EN: {
    langCode: "en",
    skipToMain: "Skip to battery passport main content",
    regulationBadge: "EU Digital Battery Passport · Regulation (EU) 2023/1542",
    quickCardTitle: "Consumer Quick Card — Warranty, Compatibility & Safe Return",
    warrantyLinkLabel: "Open Official Manufacturer Warranty & Support Terms",
    compatibilityLabel: "Compatible Inverters & Chargers",
    expectedLifetimeLabel: "Expected Service Lifetime",
    yearsUnit: "years",
    collectionHeading: "Statutory EU Waste-Battery Separate Collection & Return",
    specsHeading: "Annex VI & Annex XIII Public Technical Specifications",
    colParameter: "Statutory Parameter",
    colValue: "Declared Value",
    colProvenance: "Operator Sign-Off",
    statusConfirmed: "Verified by EU Economic Operator",
    statusMissing: "Not declared",
    notApplicable: "Not applicable / pending",
    carbonAndRecycledHeading: "Carbon Footprint, Recycled Raw Materials & Cycle Life",
    carbonFootprintLabel: "Lifecycle Carbon Footprint (kg CO2e / kWh)",
    carbonClassLabel: "Carbon Footprint Performance Class",
    recycledContentLabel: "Recycled Material Shares (Co / Pb / Li / Ni)",
    cycleLifeLabel: "Expected Cycle Life & Reference Test",
    conformityDocLink: "Download EU Declaration of Conformity (CE)",
    repairerLockedHeading: "Annex XIII Tier 2 — Independent Repairer & Remanufacturer Access",
    repairerLockedBody:
      "Detailed BOM, disassembly tool sequence, and spare-part schematics are protected under Article 77(4) legitimate-interest access. Independent EU repairers can unlock watermarked schematics via EU VIES VAT verification (/api/dpp/verify-repairer).",
    repairerUnlockedHeading:
      "Annex XIII Tier 2 Unlocked — Watermarked Independent Repairer Disassembly Package",
    bomLabel: "Detailed Cell & Pack Composition (BOM)",
    safetyDisassemblyLabel: "High-Voltage & Thermal Disassembly Safety Measures",
    partCatalogLabel: "Spare Parts Catalog Summary",
    toolSequenceLabel: "Required Disassembly Tool Sequence",
    externalVaultLinkLabel: "Open OEM External NDA Compliance Vault Document",
    authorityHeading: "Annex XIII Tier 3 — Market Surveillance Authority Compliance File",
    authorityTestReportsLabel: "UN 38.3 / IEC 62619 / Annex VIII Compliance Test Reports",
    unitIdentifierLabel: "GS1 Digital Link Identifier",
    lifecycleStatusLabel: "Battery Lifecycle Status",
    footerResidency:
      "EU Data Residency & Zero-Cookie Guarantee: Served strictly from Cloudflare EU-Central (D1 weur / R2 eu) with zero cookies, zero GA4/third-party trackers, and zero external font requests (GDPR Art. 5(1)(c)).",
    footerLiability:
      "Compiler Liability Notice: SiteReady AI operates strictly as a technical compliance compiler and BYOC edge mirror, NOT as the statutory 10-year EU Economic Operator or legal custodian under Regulation (EU) 2023/1542.",
    footerImpressumPrefix: "Statutory EU Economic Operator Impressum:",
    fieldLabels: {
      manufacturer_identification: "Manufacturer Identification",
      manufacturing_place_and_date: "Manufacturing Site & Date",
      battery_mass_kg: "Battery Mass (kg)",
      rated_capacity_ah: "Rated Capacity (Ah)",
      energy_capacity_kwh: "Total Energy Capacity (kWh)",
      nominal_voltage_v: "Nominal Voltage (V)",
      chemistry: "Electrochemical System / Chemistry",
      hazardous_substances: "Hazardous Substances (Art. 6 / Annex VI)",
      extinguishing_agent: "Usable Extinguishing Agent",
      critical_raw_materials: "Critical Raw Materials (>0.1% w/w)",
    },
  },
  DE: {
    langCode: "de",
    skipToMain: "Direkt zum Hauptinhalt des Batteriepasses springen",
    regulationBadge: "Digitaler EU-Batteriepass · Verordnung (EU) 2023/1542",
    quickCardTitle: "Verbraucher-Kurzübersicht — Garantie, Kompatibilität & Rückgabe",
    warrantyLinkLabel: "Offizielle Herstellergarantie- und Servicebedingungen öffnen",
    compatibilityLabel: "Kompatible Wechselrichter & Ladegeräte",
    expectedLifetimeLabel: "Erwartete Nutzungsdauer",
    yearsUnit: "Jahre",
    collectionHeading: "Gesetzliche getrennte Sammlung & Rücknahme von Altbatterien (BattG / EU)",
    specsHeading: "Öffentliche Technische Daten gemäß Anhang VI & Anhang XIII",
    colParameter: "Gesetzlicher Parameter",
    colValue: "Deklarierter Wert",
    colProvenance: "Freigabestatus",
    statusConfirmed: "Vom EU-Wirtschaftsakteur bestätigt",
    statusMissing: "Nicht angegeben",
    notApplicable: "Nicht zutreffend / ausstehend",
    carbonAndRecycledHeading: "CO2-Fußabdruck, Rezyklatanteile & Zyklenlebensdauer",
    carbonFootprintLabel: "CO2-Fußabdruck über den Lebenszyklus (kg CO2e / kWh)",
    carbonClassLabel: "CO2-Fußabdruck-Leistungsklasse",
    recycledContentLabel: "Rezyklatanteile (Co / Pb / Li / Ni)",
    cycleLifeLabel: "Erwartete Zyklenlebensdauer & Referenzprüfung",
    conformityDocLink: "EU-Konformitätserklärung herunterladen (CE)",
    repairerLockedHeading: "Anhang XIII Stufe 2 — Zugang für unabhängige Fachwerkstätten",
    repairerLockedBody:
      "Detaillierte Stücklisten (BOM), Demontageschritte und Ersatzteilzeichnungen unterliegen dem Zugang bei berechtigtem Interesse gemäß Artikel 77 Absatz 4. Unabhängige Werkstätten können wasserzeichengeschützte Unterlagen per EU-VIES-USt-IdNr. anfordern (/api/dpp/verify-repairer).",
    repairerUnlockedHeading:
      "Anhang XIII Stufe 2 Freigeschaltet — Wasserzeichengeschützte Demontageunterlagen",
    bomLabel: "Detaillierte Zell- und Modulzusammensetzung (Stückliste / BOM)",
    safetyDisassemblyLabel: "Sicherheitsmaßnahmen bei der Demontage",
    partCatalogLabel: "Ersatzteilkatalog-Übersicht",
    toolSequenceLabel: "Erforderliche Werkzeug- und Demontagereihenfolge",
    externalVaultLinkLabel: "Externes OEM-NDA-Tresordokument öffnen",
    authorityHeading: "Anhang XIII Stufe 3 — Prüfakte für Marktüberwachungsbehörden",
    authorityTestReportsLabel: "UN 38.3 / IEC 62619 / Anhang VIII Konformitätsprüfberichte",
    unitIdentifierLabel: "GS1 Digital Link Kennung",
    lifecycleStatusLabel: "Lebenszyklusstatus der Batterie",
    footerResidency:
      "EU-Datenhaltung & Cookie-Freiheit: Bereitgestellt über Cloudflare EU-Central (D1 weur / R2 eu) ohne Cookies, ohne GA4/Drittanbieter-Tracker und ohne externe Schriftarten (DSGVO Art. 5 Abs. 1 lit. c).",
    footerLiability:
      "Technischer Haftungshinweis: SiteReady AI agiert ausschließlich als technischer Compliance-Compiler und BYOC-Edge-Mirror, NICHT als gesetzlicher EU-Wirtschaftsakteur gemäß Verordnung (EU) 2023/1542.",
    footerImpressumPrefix: "Gesetzliches Impressum des EU-Wirtschaftsakteurs:",
    fieldLabels: {
      manufacturer_identification: "Herstelleridentifikation",
      manufacturing_place_and_date: "Herstellungsort und -datum",
      battery_mass_kg: "Batteriemasse (kg)",
      rated_capacity_ah: "Nennkapazität (Ah)",
      energy_capacity_kwh: "Nennenergieinhalt (kWh)",
      nominal_voltage_v: "Nennspannung (V)",
      chemistry: "Elektrochemisches System / Zellchemie",
      hazardous_substances: "Gefährliche Stoffe (Art. 6 / Anhang VI)",
      extinguishing_agent: "Geeignetes Löschmittel",
      critical_raw_materials: "Kritische Rohstoffe (>0,1 Massen-%)",
    },
  },
  FR: {
    langCode: "fr",
    skipToMain: "Aller directement au contenu principal du passeport batterie",
    regulationBadge: "Passeport Numérique Batterie UE · Règlement (UE) 2023/1542",
    quickCardTitle: "Fiche Rapide Consommateur — Garantie, Compatibilité & Collecte",
    warrantyLinkLabel: "Consulter les conditions officielles de garantie du fabricant",
    compatibilityLabel: "Onduleurs et chargeurs compatibles",
    expectedLifetimeLabel: "Durée de vie prévue",
    yearsUnit: "ans",
    collectionHeading: "Collecte séparée obligatoire et retour des déchets de batteries (UE)",
    specsHeading: "Spécifications Techniques Publiques (Annexe VI & Annexe XIII)",
    colParameter: "Paramètre réglementaire",
    colValue: "Valeur déclarée",
    colProvenance: "Validation opérateur",
    statusConfirmed: "Confirmé par l'opérateur économique UE",
    statusMissing: "Non déclaré",
    notApplicable: "Non applicable / en attente",
    carbonAndRecycledHeading: "Empreinte Carbone, Matières Recyclées & Durée de Vie en Cycles",
    carbonFootprintLabel: "Empreinte carbone du cycle de vie (kg CO2e / kWh)",
    carbonClassLabel: "Classe de performance d'empreinte carbone",
    recycledContentLabel: "Parts de matières recyclées (Co / Pb / Li / Ni)",
    cycleLifeLabel: "Nombre de cycles attendus & essai de référence",
    conformityDocLink: "Télécharger la Déclaration UE de Conformité (CE)",
    repairerLockedHeading: "Annexe XIII Niveau 2 — Accès Réparateurs Indépendants",
    repairerLockedBody:
      "La nomenclature détaillée (BOM) et les schémas de démontage sont réservés aux personnes justifiant d'un intérêt légitime (Article 77(4)) via vérification TVA VIES (/api/dpp/verify-repairer).",
    repairerUnlockedHeading:
      "Annexe XIII Niveau 2 Déverrouillé — Dossier de Démontage Filigrané",
    bomLabel: "Composition détaillée (Nomenclature / BOM)",
    safetyDisassemblyLabel: "Mesures de sécurité lors du démontage",
    partCatalogLabel: "Catalogue des pièces détachées",
    toolSequenceLabel: "Séquence d'outils de démontage requise",
    externalVaultLinkLabel: "Ouvrir le document externe sous coffre-fort NDA OEM",
    authorityHeading: "Annexe XIII Niveau 3 — Dossier Autorités de Surveillance du Marché",
    authorityTestReportsLabel: "Rapports d'essais de conformité UN 38.3 / IEC 62619",
    unitIdentifierLabel: "Identifiant GS1 Digital Link",
    lifecycleStatusLabel: "Statut du cycle de vie",
    footerResidency:
      "Résidence des données UE & Zéro Cookie : Servi depuis Cloudflare EU-Central (D1 weur / R2 eu) sans cookies, sans traceurs tiers et sans polices externes (RGPD Art. 5(1)(c)).",
    footerLiability:
      "Avis de responsabilité technique : SiteReady AI agit exclusivement comme compilateur technique et miroir BYOC, et NON comme opérateur économique UE au sens du Règlement (UE) 2023/1542.",
    footerImpressumPrefix: "Mentions légales (Impressum) de l'opérateur économique UE :",
    fieldLabels: {
      manufacturer_identification: "Identification du fabricant",
      manufacturing_place_and_date: "Lieu et date de fabrication",
      battery_mass_kg: "Masse de la batterie (kg)",
      rated_capacity_ah: "Capacité assignée (Ah)",
      energy_capacity_kwh: "Capacité énergétique totale (kWh)",
      nominal_voltage_v: "Tension nominale (V)",
      chemistry: "Système électrochimique / Chimie",
      hazardous_substances: "Substances dangereuses (Art. 6 / Annexe VI)",
      extinguishing_agent: "Agent extincteur utilisable",
      critical_raw_materials: "Matières premières critiques (>0,1 % m/m)",
    },
  },
  NL: {
    langCode: "nl",
    skipToMain: "Direct naar hoofdinhoud van het batterijpaspoort",
    regulationBadge: "EU Digitaal Batterijpaspoort · Verordening (EU) 2023/1542",
    quickCardTitle: "Consumentenoverzicht — Garantie, Compatibiliteit & Inzameling",
    warrantyLinkLabel: "Officiële garantievoorwaarden en ondersteuning van fabrikant openen",
    compatibilityLabel: "Compatibele omvormers en opladers",
    expectedLifetimeLabel: "Verwachte levensduur",
    yearsUnit: "jaar",
    collectionHeading: "Wettelijke gescheiden inzameling en retour van afgedankte batterijen (EU)",
    specsHeading: "Openbare Technische Specificaties (Bijlage VI & Bijlage XIII)",
    colParameter: "Wettelijke parameter",
    colValue: "Verklaarde waarde",
    colProvenance: "Status vrijgave",
    statusConfirmed: "Bevestigd door EU-marktdeelnemer",
    statusMissing: "Niet opgegeven",
    notApplicable: "Niet van toepassing / in behandeling",
    carbonAndRecycledHeading: "Koolstofvoetafdruk, Gerecyclede Grondstoffen & Cycluslevensduur",
    carbonFootprintLabel: "Koolstofvoetafdruk levenscyclus (kg CO2e / kWh)",
    carbonClassLabel: "Prestatieklasse koolstofvoetafdruk",
    recycledContentLabel: "Aandeel gerecyclede materialen (Co / Pb / Li / Ni)",
    cycleLifeLabel: "Verwachte cycluslevensduur & referentietest",
    conformityDocLink: "EU-conformiteitsverklaring downloaden (CE)",
    repairerLockedHeading: "Bijlage XIII Niveau 2 — Toegang voor Onafhankelijke Reparateurs",
    repairerLockedBody:
      "Gedetailleerde stuklijsten (BOM) en demontageschema's zijn beschermd onder Artikel 77(4) (rechtmatig belang) en toegankelijk via EU VIES btw-verificatie (/api/dpp/verify-repairer).",
    repairerUnlockedHeading:
      "Bijlage XIII Niveau 2 Ontgrendeld — Watermerk Demontagedossier",
    bomLabel: "Gedetailleerde samenstelling (Stuklijst / BOM)",
    safetyDisassemblyLabel: "Veiligheidsmaatregelen voor demontage",
    partCatalogLabel: "Overzicht reserveonderdelen",
    toolSequenceLabel: "Vereiste gereedschapsvolgorde voor demontage",
    externalVaultLinkLabel: "Extern OEM NDA-kluisdocument openen",
    authorityHeading: "Bijlage XIII Niveau 3 — Dossier Markttoezichtautoriteiten",
    authorityTestReportsLabel: "UN 38.3 / IEC 62619 Conformiteitstestrapporten",
    unitIdentifierLabel: "GS1 Digital Link Identificatie",
    lifecycleStatusLabel: "Levenscyclusstatus batterij",
    footerResidency:
      "EU-dataresidentie & Cookie-vrij: Geserveerd vanuit Cloudflare EU-Central (D1 weur / R2 eu) zonder cookies, zonder GA4-trackers en zonder externe lettertypen (AVG Art. 5(1)(c)).",
    footerLiability:
      "Technische aansprakelijkheidsverklaring: SiteReady AI fungeert uitsluitend als technische compliance-compiler en BYOC-mirror, NIET als wettelijke EU-marktdeelnemer onder Verordening (EU) 2023/1542.",
    footerImpressumPrefix: "Wettelijk Impressum van de EU-marktdeelnemer:",
    fieldLabels: {
      manufacturer_identification: "Identificatie van de fabrikant",
      manufacturing_place_and_date: "Productielocatie en -datum",
      battery_mass_kg: "Batterijmassa (kg)",
      rated_capacity_ah: "Nominale capaciteit (Ah)",
      energy_capacity_kwh: "Totale energiecapaciteit (kWh)",
      nominal_voltage_v: "Nominale spanning (V)",
      chemistry: "Elektrochemisch systeem / Celchemie",
      hazardous_substances: "Gevaarlijke stoffen (Art. 6 / Bijlage VI)",
      extinguishing_agent: "Geschikt blusmiddel",
      critical_raw_materials: "Kritieke grondstoffen (>0,1% m/m)",
    },
  },
};

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Resolves HMAC secret for Magic Links, One-Click Revocation, and Authority tokens.
 */
export function getDppHmacSecret(env: DppCloudflareEnv): string {
  const candidate =
    env.DPP_MAGIC_LINK_SECRET?.trim() ||
    env.CREEM_WEBHOOK_SECRET?.trim() ||
    "siteready-dpp-local-hmac-secret";
  return candidate;
}

/**
 * Masks repairer email for inline SVG watermark attribution:
 * e.g. `meister@t-online.de` -> `m***@t-online.de`
 */
export function maskRepairerEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.indexOf("@");
  if (atIndex <= 0) return "***@redacted.eu";
  const firstChar = trimmed.charAt(0);
  const domain = trimmed.slice(atIndex + 1);
  return `${firstChar}***@${domain}`;
}

export interface WatermarkedDisassemblySvgParams {
  vatId: string | null | undefined;
  email: string;
  timestampIso: string;
  diagramTitle: string;
  partSummary: string;
  toolSequence?: string;
}

/**
 * Produces a server-rendered inline `<svg>` disassembly schematic overlaid with a repeating
 * diagonal `<pattern patternTransform="rotate(-32)">` forensic watermark:
 * `VAT_ID | m***@t-online.de | UTC_Timestamp`
 */
export function renderWatermarkedDisassemblySvg(params: WatermarkedDisassemblySvgParams): string {
  const cleanVat = (params.vatId?.trim() || "PROVISIONAL-NO-VAT").toUpperCase();
  const maskedEmail = maskRepairerEmail(params.email);
  const watermarkStamp = `${cleanVat} | ${maskedEmail} | ${params.timestampIso}`;

  const escStamp = escapeHtml(watermarkStamp);
  const escTitle = escapeHtml(params.diagramTitle);
  const escParts = escapeHtml(params.partSummary);
  const escTools = escapeHtml(
    params.toolSequence ?? "1. HV Isolation -> 2. BMS Busbar Torx T20 -> 3. Cell Module Extraction"
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 400" width="100%" role="img" aria-label="Watermarked Battery Disassembly Schematic: ${escTitle}">`,
    `<title>Disassembly Schematic — ${escTitle}</title>`,
    `<desc>Legitimate-interest repairer schematic watermarked for ${escStamp}</desc>`,
    `<defs>`,
    `<pattern id="dpp-diagonal-watermark" width="420" height="110" patternUnits="userSpaceOnUse" patternTransform="rotate(-32)">`,
    `<text x="12" y="48" fill="#991b1b" fill-opacity="0.22" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="13" font-weight="700">${escStamp}</text>`,
    `<text x="48" y="96" fill="#1e293b" fill-opacity="0.16" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="12" font-weight="600">ANNEX XIII ART. 77(4) · DO NOT REDISTRIBUTE · ${escStamp}</text>`,
    `</pattern>`,
    `</defs>`,
    `<rect x="0" y="0" width="760" height="400" rx="10" fill="#f8fafc" stroke="#334155" stroke-width="2" />`,
    `<text x="24" y="36" fill="#0f172a" font-family="system-ui, -apple-system, sans-serif" font-size="17" font-weight="700">${escTitle}</text>`,
    `<rect x="24" y="56" width="712" height="230" rx="8" fill="#ffffff" stroke="#64748b" stroke-width="1.5" />`,
    `<rect x="48" y="84" width="190" height="174" rx="6" fill="#eff6ff" stroke="#1d4ed8" stroke-width="1.5" />`,
    `<text x="62" y="114" fill="#1e3a8a" font-family="system-ui, sans-serif" font-size="14" font-weight="700">Step 1 · HV Isolation</text>`,
    `<text x="62" y="138" fill="#1e293b" font-family="system-ui, sans-serif" font-size="12">Disconnect MSD &amp; verify 0V</text>`,
    `<text x="62" y="160" fill="#1e293b" font-family="system-ui, sans-serif" font-size="12">at main terminal busbars.</text>`,
    `<rect x="278" y="84" width="204" height="174" rx="6" fill="#ecfdf5" stroke="#047857" stroke-width="1.5" />`,
    `<text x="292" y="114" fill="#065f46" font-family="system-ui, sans-serif" font-size="14" font-weight="700">Step 2 · BMS &amp; Harness</text>`,
    `<text x="292" y="138" fill="#1e293b" font-family="system-ui, sans-serif" font-size="12">Unclip NTC &amp; balance leads</text>`,
    `<text x="292" y="160" fill="#1e293b" font-family="system-ui, sans-serif" font-size="12">before unbolting BMS tray.</text>`,
    `<rect x="522" y="84" width="190" height="174" rx="6" fill="#fff7ed" stroke="#c2410c" stroke-width="1.5" />`,
    `<text x="536" y="114" fill="#7c2d12" font-family="system-ui, sans-serif" font-size="14" font-weight="700">Step 3 · Cell Modules</text>`,
    `<text x="536" y="138" fill="#1e293b" font-family="system-ui, sans-serif" font-size="12">Release M6 tie-rods &amp; lift</text>`,
    `<text x="536" y="160" fill="#1e293b" font-family="system-ui, sans-serif" font-size="12">sub-packs with insulated tool.</text>`,
    `<text x="24" y="316" fill="#0f172a" font-family="system-ui, sans-serif" font-size="13" font-weight="600">Parts: ${escParts}</text>`,
    `<text x="24" y="342" fill="#334155" font-family="system-ui, sans-serif" font-size="12">Tools: ${escTools}</text>`,
    `<text x="24" y="374" fill="#7f1d1d" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11" font-weight="700">Forensic Trace: ${escStamp}</text>`,
    `<rect x="0" y="0" width="760" height="400" rx="10" fill="url(#dpp-diagonal-watermark)" pointer-events="none" />`,
    `</svg>`,
  ].join("");
}

/**
 * Signs an HMAC-SHA256 Magic Link token bound to `grant_id`, `model_id`, `verification_mode`, and `expires_at`.
 */
export async function createRepairerGrantToken(
  grant: Pick<DppRepairerGrantRow, "grant_id" | "model_id" | "verification_mode" | "expires_at">,
  secret: string
): Promise<string> {
  const payload = `grant:${grant.grant_id}:${grant.model_id}:${grant.verification_mode}:${grant.expires_at}`;
  const sig = await hmacSha256Hex(secret, payload);
  return `${grant.grant_id}.${sig}`;
}

export type GrantVerificationResult =
  | {
      valid: true;
      grant: DppRepairerGrantRow;
    }
  | {
      valid: false;
      reason:
        | "MALFORMED_TOKEN"
        | "GRANT_NOT_FOUND"
        | "MODEL_MISMATCH"
        | "SIGNATURE_MISMATCH"
        | "GRANT_REVOKED"
        | "GRANT_EXPIRED";
    };

/**
 * Verifies a `?grant_token=...` HMAC Magic Link against `dpp_repairer_grants` in `DB_EU`.
 */
export async function verifyRepairerGrantToken(params: {
  db: D1DatabaseLike;
  token: string;
  expectedModelId: string;
  secret: string;
  nowMs?: number;
}): Promise<GrantVerificationResult> {
  const dotIdx = params.token.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === params.token.length - 1) {
    return { valid: false, reason: "MALFORMED_TOKEN" };
  }
  const grantId = params.token.slice(0, dotIdx);
  const providedSig = params.token.slice(dotIdx + 1).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedSig)) {
    return { valid: false, reason: "MALFORMED_TOKEN" };
  }

  const grant = await params.db
    .prepare("SELECT * FROM dpp_repairer_grants WHERE grant_id = ?")
    .bind(grantId)
    .first<DppRepairerGrantRow>();

  if (!grant) {
    return { valid: false, reason: "GRANT_NOT_FOUND" };
  }

  if (grant.model_id !== params.expectedModelId) {
    return { valid: false, reason: "MODEL_MISMATCH" };
  }

  const expectedPayload = `grant:${grant.grant_id}:${grant.model_id}:${grant.verification_mode}:${grant.expires_at}`;
  const expectedSig = await hmacSha256Hex(params.secret, expectedPayload);
  if (!timingSafeHexEqual(providedSig, expectedSig)) {
    return { valid: false, reason: "SIGNATURE_MISMATCH" };
  }

  if (Number(grant.revoked) !== 0) {
    return { valid: false, reason: "GRANT_REVOKED" };
  }

  const expiresMs = Date.parse(grant.expires_at);
  const nowMs = params.nowMs ?? Date.now();
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    return { valid: false, reason: "GRANT_EXPIRED" };
  }

  return { valid: true, grant };
}

/**
 * Signs a one-click revocation signature for `?action=revoke&grant_id=...&sig=...`.
 */
export async function createRepairerRevokeSignature(
  grantId: string,
  secret: string
): Promise<string> {
  return hmacSha256Hex(secret, `revoke:${grantId}`);
}

export async function verifyRepairerRevokeSignature(
  grantId: string,
  providedSig: string | null | undefined,
  secret: string
): Promise<boolean> {
  if (!providedSig || !/^[0-9a-f]{64}$/i.test(providedSig.trim())) {
    return false;
  }
  const expected = await createRepairerRevokeSignature(grantId, secret);
  return timingSafeHexEqual(providedSig.trim().toLowerCase(), expected);
}

/**
 * Signs a Market Surveillance Authority (`AUTHORITY` tier) token (`?authority_token=...`).
 * Never issued to public or repairer endpoints; strictly requires server secret signature.
 */
export async function createAuthorityAccessToken(params: {
  modelId: string;
  authorityId: string;
  expiresAtIso: string;
  secret: string;
}): Promise<string> {
  const cleanAuth = params.authorityId.replace(/[^A-Za-z0-9_-]/g, "_");
  const expiresEpoch = Math.floor(Date.parse(params.expiresAtIso) / 1000);
  const prefix = `${cleanAuth}.${expiresEpoch}`;
  const sig = await hmacSha256Hex(
    params.secret,
    `authority:${params.modelId}:${cleanAuth}:${expiresEpoch}`
  );
  return `${prefix}.${sig}`;
}

export async function verifyAuthorityAccessToken(params: {
  token: string;
  expectedModelId: string;
  secret: string;
  nowMs?: number;
}): Promise<boolean> {
  const parts = params.token.split(".");
  if (parts.length !== 3) return false;
  const [authorityId, expiresEpochRaw, sig] = parts;
  if (!authorityId || !expiresEpochRaw || !sig || !/^[0-9a-f]{64}$/i.test(sig)) {
    return false;
  }
  const expiresEpoch = Number(expiresEpochRaw);
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  if (!Number.isFinite(expiresEpoch) || expiresEpoch <= nowSec) {
    return false;
  }
  const expectedSig = await hmacSha256Hex(
    params.secret,
    `authority:${params.expectedModelId}:${authorityId}:${expiresEpoch}`
  );
  return timingSafeHexEqual(sig.toLowerCase(), expectedSig);
}

/**
 * Resolves one of the 4 supported EU languages (`EN`, `DE`, `FR`, `NL`) from `?lang=` or `Accept-Language`.
 */
export function resolveDppLanguage(
  langParam: string | null | undefined,
  acceptLanguageHeader: string | null | undefined
): SupportedDppLang {
  if (typeof langParam === "string" && langParam.trim().length > 0) {
    const upper = langParam.trim().slice(0, 2).toUpperCase() as SupportedDppLang;
    if (SUPPORTED_LANGS.has(upper)) {
      return upper;
    }
  }

  if (typeof acceptLanguageHeader === "string" && acceptLanguageHeader.trim().length > 0) {
    const candidates = acceptLanguageHeader
      .split(",")
      .map((part, idx) => {
        const [tagPart, ...params] = part.trim().split(";");
        const primary = (tagPart ?? "").trim().slice(0, 2).toUpperCase();
        let q = 1;
        for (const p of params) {
          const [k, v] = p.trim().split("=");
          if (k?.toLowerCase() === "q" && v !== undefined) {
            const parsed = Number.parseFloat(v);
            if (Number.isFinite(parsed)) q = parsed;
          }
        }
        return { primary, q, idx };
      })
      .filter((c) => c.q > 0 && SUPPORTED_LANGS.has(c.primary as SupportedDppLang))
      .sort((a, b) => (b.q !== a.q ? b.q - a.q : a.idx - b.idx));

    if (candidates[0]) {
      return candidates[0].primary as SupportedDppLang;
    }
  }

  return "EN";
}

/**
 * Checks whether an HTTP `Accept` header prefers `application/ld+json` over `text/html`.
 */
export function prefersJsonLdContent(acceptHeader: string | null | undefined): boolean {
  if (!acceptHeader) return false;
  const ranges = acceptHeader.split(",").map((entry) => {
    const [mediaRaw, ...params] = entry.trim().split(";");
    const media = (mediaRaw ?? "").trim().toLowerCase();
    let q = 1;
    for (const p of params) {
      const [k, v] = p.trim().split("=");
      if (k?.toLowerCase() === "q" && v !== undefined) {
        const parsed = Number.parseFloat(v);
        if (Number.isFinite(parsed)) q = parsed;
      }
    }
    return { media, q };
  });

  const jsonLdEntry = ranges.find((r) => r.media === "application/ld+json");
  if (!jsonLdEntry || jsonLdEntry.q <= 0) return false;

  const htmlEntry = ranges.find(
    (r) => r.media === "text/html" || r.media === "application/xhtml+xml"
  );
  if (!htmlEntry) return true;
  return jsonLdEntry.q >= htmlEntry.q;
}

function emptySlot<T>(
  tier: VisibilityTier,
  fallbackReason = "Pending pre-shipment declaration"
): {
  value: T | null;
  visibility_tier: typeof tier;
  confidence_score: number | null;
  missing_reason: string | null;
  operator_confirmed: boolean;
} {
  return {
    value: null,
    visibility_tier: tier,
    confidence_score: null,
    missing_reason: fallbackReason,
    operator_confirmed: false,
  };
}

function safeParseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw || typeof raw !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Ignore malformed JSON fallback
  }
  return {};
}

function coerceSlot<T>(
  rawSlot: unknown,
  tier: VisibilityTier,
  fallbackReason = "Pending operator confirmation"
) {
  if (rawSlot && typeof rawSlot === "object" && "visibility_tier" in (rawSlot as object)) {
    const s = rawSlot as Record<string, unknown>;
    const base: Record<string, unknown> = {
      value: s.value ?? null,
      visibility_tier: tier,
      confidence_score: typeof s.confidence_score === "number" ? s.confidence_score : null,
      missing_reason:
        typeof s.missing_reason === "string" && s.missing_reason.trim().length > 0
          ? s.missing_reason
          : s.value === null || s.value === undefined
            ? fallbackReason
            : null,
      operator_confirmed: Boolean(s.operator_confirmed),
    };
    if (tier !== "PUBLIC" && typeof s.external_vault_url === "string") {
      base.external_vault_url = s.external_vault_url;
    }
    return base;
  }
  return emptySlot<T>(tier, fallbackReason);
}

/**
 * Reconstructs a normalized `BatteryPassportPayload` from joined `dpp_models` + `dpp_tenants` rows.
 * Supports both full-payload storage in `public_json` and 3-column split storage (`public_json`,
 * `restricted_json`, `authority_json`), as well as minimal `$79 LOCKED_PRE_SHIPMENT` reservations.
 */
export function hydrateBatteryPassportPayload(
  model: DppModelRow,
  tenant: Pick<
    DppTenantRow,
    "tenant_id" | "eu_operator_name" | "eu_operator_impressum_url" | "custom_hostname"
  >
): BatteryPassportPayload {
  const pubObj = safeParseJsonObject(model.public_json);
  const restObj = safeParseJsonObject(model.restricted_json);
  const authObj = safeParseJsonObject(model.authority_json);

  const pubFieldsRaw =
    pubObj.public_fields && typeof pubObj.public_fields === "object"
      ? (pubObj.public_fields as Record<string, unknown>)
      : pubObj;

  const restFieldsRaw =
    restObj.legitimate_interest_fields && typeof restObj.legitimate_interest_fields === "object"
      ? (restObj.legitimate_interest_fields as Record<string, unknown>)
      : pubObj.legitimate_interest_fields &&
          typeof pubObj.legitimate_interest_fields === "object"
        ? (pubObj.legitimate_interest_fields as Record<string, unknown>)
        : restObj;

  const authFieldsRaw =
    authObj.authority_fields && typeof authObj.authority_fields === "object"
      ? (authObj.authority_fields as Record<string, unknown>)
      : pubObj.authority_fields && typeof pubObj.authority_fields === "object"
        ? (pubObj.authority_fields as Record<string, unknown>)
        : authObj;

  const defaultReason =
    model.status === "LOCKED_PRE_SHIPMENT"
      ? "Pre-shipment GTIN reservation active; technical dataset locked pending EU arrival."
      : "Not applicable or pending declaration";

  const candidate = {
    schema_version: "eu-2023-1542-v1" as const,
    model_id: model.model_id,
    tenant_id: model.tenant_id,
    gtin14: model.gtin14,
    regulatory_mode: model.regulatory_mode as RegulatoryMode,
    battery_category:
      typeof pubObj.battery_category === "string" &&
      ["LMT_EBIKE", "INDUSTRIAL_OVER_2KWH", "PORTABLE_UNDER_2KWH", "SLI"].includes(
        pubObj.battery_category
      )
        ? (pubObj.battery_category as BatteryCategory)
        : model.regulatory_mode === "ITEM_DPP"
          ? ("INDUSTRIAL_OVER_2KWH" as const)
          : ("PORTABLE_UNDER_2KWH" as const),
    status: model.status as PassportStatus,
    brand_name:
      typeof pubObj.brand_name === "string" && pubObj.brand_name.trim().length > 0
        ? pubObj.brand_name.trim()
        : tenant.eu_operator_name,
    model_name:
      typeof pubObj.model_name === "string" && pubObj.model_name.trim().length > 0
        ? pubObj.model_name.trim()
        : `Model ${model.model_id}`,
    eu_operator_name:
      typeof pubObj.eu_operator_name === "string" && pubObj.eu_operator_name.trim().length > 0
        ? pubObj.eu_operator_name.trim()
        : tenant.eu_operator_name,
    eu_operator_address:
      typeof pubObj.eu_operator_address === "string" && pubObj.eu_operator_address.trim().length > 0
        ? pubObj.eu_operator_address.trim()
        : "Registered EU Economic Operator Address on file (see Impressum)",
    eu_operator_impressum_url:
      typeof pubObj.eu_operator_impressum_url === "string" &&
      pubObj.eu_operator_impressum_url.startsWith("http")
        ? pubObj.eu_operator_impressum_url
        : tenant.eu_operator_impressum_url,
    de_store_utm_url:
      typeof pubObj.de_store_utm_url === "string" ? pubObj.de_store_utm_url : null,
    operator_confirmed: Number(model.operator_confirmed) === 1 || pubObj.operator_confirmed === true,
    economic_operator_tos_accepted: Boolean(pubObj.economic_operator_tos_accepted),
    public_fields: {
      manufacturer_identification: coerceSlot(
        pubFieldsRaw.manufacturer_identification,
        "PUBLIC",
        defaultReason
      ),
      manufacturing_place_and_date: coerceSlot(
        pubFieldsRaw.manufacturing_place_and_date,
        "PUBLIC",
        defaultReason
      ),
      battery_mass_kg: coerceSlot(pubFieldsRaw.battery_mass_kg, "PUBLIC", defaultReason),
      rated_capacity_ah: coerceSlot(pubFieldsRaw.rated_capacity_ah, "PUBLIC", defaultReason),
      energy_capacity_kwh: coerceSlot(pubFieldsRaw.energy_capacity_kwh, "PUBLIC", defaultReason),
      nominal_voltage_v: coerceSlot(pubFieldsRaw.nominal_voltage_v, "PUBLIC", defaultReason),
      chemistry: coerceSlot(pubFieldsRaw.chemistry, "PUBLIC", defaultReason),
      hazardous_substances: coerceSlot(pubFieldsRaw.hazardous_substances, "PUBLIC", defaultReason),
      extinguishing_agent: coerceSlot(pubFieldsRaw.extinguishing_agent, "PUBLIC", defaultReason),
      critical_raw_materials: coerceSlot(
        pubFieldsRaw.critical_raw_materials,
        "PUBLIC",
        defaultReason
      ),
      separate_collection_and_return_info: coerceSlot(
        pubFieldsRaw.separate_collection_and_return_info,
        "PUBLIC",
        defaultReason
      ),
      warranty_and_compatibility_summary: coerceSlot(
        pubFieldsRaw.warranty_and_compatibility_summary,
        "PUBLIC",
        defaultReason
      ),
      eu_declaration_of_conformity_url: coerceSlot(
        pubFieldsRaw.eu_declaration_of_conformity_url,
        "PUBLIC",
        defaultReason
      ),
      carbon_footprint_kg_co2e_per_kwh: coerceSlot(
        pubFieldsRaw.carbon_footprint_kg_co2e_per_kwh,
        "PUBLIC",
        defaultReason
      ),
      carbon_footprint_performance_class: coerceSlot(
        pubFieldsRaw.carbon_footprint_performance_class,
        "PUBLIC",
        defaultReason
      ),
      recycled_content_shares_pct: coerceSlot(
        pubFieldsRaw.recycled_content_shares_pct,
        "PUBLIC",
        defaultReason
      ),
      expected_cycle_life: coerceSlot(pubFieldsRaw.expected_cycle_life, "PUBLIC", defaultReason),
    } as PublicTierFields,
    legitimate_interest_fields: {
      detailed_composition_bom: coerceSlot(
        restFieldsRaw.detailed_composition_bom,
        "LEGITIMATE_INTEREST",
        defaultReason
      ),
      disassembly_and_part_numbers: coerceSlot(
        restFieldsRaw.disassembly_and_part_numbers,
        "LEGITIMATE_INTEREST",
        defaultReason
      ),
      safety_measures_for_disassembly: coerceSlot(
        restFieldsRaw.safety_measures_for_disassembly,
        "LEGITIMATE_INTEREST",
        defaultReason
      ),
    } as LegitimateInterestTierFields,
    authority_fields: {
      test_reports_compliance_proof: coerceSlot(
        authFieldsRaw.test_reports_compliance_proof,
        "AUTHORITY",
        defaultReason
      ),
    } as AuthorityTierFields,
  };

  const validated = BatteryPassportSchema.safeParse(candidate);
  if (validated.success) {
    return validated.data;
  }
  return candidate;
}

export interface DppPassportViewModel {
  canonicalPath: string;
  gtin14: string;
  identifierType: Gs1IdentifierType;
  identifierValue: string;
  lifecycleStatus: string;
  lang: SupportedDppLang;
  ui: UiStrings;
  redacted: RedactedPassportView;
  watermarkedDisassemblySvg: string | null;
  grantSummary: {
    verificationMode: DppRepairerGrantRow["verification_mode"];
    maskedEmail: string;
    vatId: string | null;
    expiresAt: string;
  } | null;
  tokenError: string | null;
  renderedAtIso: string;
  graceMode?: Gs1PassportGraceMode;
  maintenanceBanner?: Gs1MaintenanceBanner | null;
}

export type ResolvePassportOutcome =
  | {
      kind: "OK";
      status: 200;
      cacheControl: string;
      viewModel: DppPassportViewModel;
    }
  | {
      kind: "FORBIDDEN_TOKEN";
      status: 403;
      cacheControl: "private, no-store";
      reason: string;
      viewModel: DppPassportViewModel;
    }
  | {
      kind: "NOT_FOUND";
      status: 404;
      reason: string;
    };

interface JoinedModelAndTenantRow extends DppModelRow {
  license_key_hash: string;
  tier: DppTenantRow["tier"];
  custom_hostname: string | null;
  eu_operator_name: string;
  eu_operator_impressum_url: string;
}

/**
 * Core resolver shared identically by:
 * - Next.js App Router pages `/01/[gtin]/21/[serial]/page.tsx` and `/01/[gtin]/10/[batch]/page.tsx`
 * - Content-negotiated HTTP handler `handleGs1PassportRequest` & `/01/[gtin]/jsonld/route.ts`
 * - Bilingual Importer Readiness Sheet `/api/dpp/importer-sheet`
 */
export async function resolveGs1PassportViewModel(params: {
  gtin: string;
  identifierType: Gs1IdentifierType;
  identifierValue: string;
  hostHeader: string | null | undefined;
  langParam?: string | null;
  acceptLanguageHeader?: string | null;
  grantToken?: string | null;
  authorityToken?: string | null;
  env?: Partial<DppCloudflareEnv>;
}): Promise<ResolvePassportOutcome> {
  const gtinCheck = validateAndNormalizeGtin(params.gtin);
  if (!gtinCheck.valid || !gtinCheck.gtin14) {
    return { kind: "NOT_FOUND", status: 404, reason: gtinCheck.error ?? "INVALID_GTIN" };
  }

  const idCheck = validateGs1Identifier(params.identifierValue);
  if (!idCheck.valid || !idCheck.decoded) {
    return { kind: "NOT_FOUND", status: 404, reason: idCheck.error ?? "INVALID_GS1_IDENTIFIER" };
  }

  const env = await resolveDppEnv(params.env);
  const hostCheck = await verifyTenantHostForGtin(env.DB_EU, gtinCheck.gtin14, params.hostHeader);
  if (!hostCheck.allowed) {
    return { kind: "NOT_FOUND", status: 404, reason: hostCheck.reason };
  }

  const row = await env.DB_EU.prepare(
    `SELECT m.*, t.license_key_hash, t.tier, t.custom_hostname, t.eu_operator_name, t.eu_operator_impressum_url
     FROM dpp_models m
     JOIN dpp_tenants t ON t.tenant_id = m.tenant_id
     WHERE m.gtin14 = ?`
  )
    .bind(gtinCheck.gtin14)
    .first<JoinedModelAndTenantRow>();

  if (!row) {
    return { kind: "NOT_FOUND", status: 404, reason: "GTIN_NOT_FOUND" };
  }

  const [unitRow, rawLicenseJson] = await Promise.all([
    env.DB_EU.prepare(
      `SELECT * FROM dpp_units WHERE gtin14 = ? AND identifier_type = ? AND identifier_value = ?`
    )
      .bind(gtinCheck.gtin14, params.identifierType, idCheck.decoded)
      .first<DppUnitRow>(),
    row.license_key_hash
      ? env.KV_LICENSES.get(`license:${row.license_key_hash}`).catch(() => null)
      : Promise.resolve(null),
  ]);

  let kvLicenseStatus: string | null = null;
  let kvSubscriptionStatus: string | null = null;
  let kvExpiresAtIso: string | null = null;
  if (rawLicenseJson) {
    try {
      const parsedLic = JSON.parse(rawLicenseJson) as Record<string, unknown>;
      if (typeof parsedLic.status === "string") kvLicenseStatus = parsedLic.status;
      if (typeof parsedLic.subscription_status === "string") {
        kvSubscriptionStatus = parsedLic.subscription_status;
      }
      if (typeof parsedLic.expires_at === "string") {
        kvExpiresAtIso = parsedLic.expires_at;
      }
    } catch {
      // keep active default on malformed KV entry
    }
  }

  const lifecycleStatus = unitRow?.lifecycle_status ?? "ORIGINAL";
  const fullPassport = hydrateBatteryPassportPayload(row, row);
  const lang = resolveDppLanguage(params.langParam, params.acceptLanguageHeader);
  const ui = UI_DICTIONARY[lang];
  const canonicalPath = buildGs1DigitalLinkPath({
    gtin: gtinCheck.gtin14,
    identifierType: params.identifierType,
    identifierValue: idCheck.decoded,
  });

  const secret = getDppHmacSecret(env);
  const renderedAtIso = new Date().toISOString();

  // Physical printed battery cartons NEVER return HTTP 404 when a subscription lapses:
  // enforce `frozenGraceEnabled: 1` on public GS1 `/01/*` views (`FROZEN_ARCHIVAL_READONLY`).
  const graceResolution = resolveGs1PassportGraceState({
    modelStatus: fullPassport.status,
    tenantTier: row.tier,
    licenseStatus: kvLicenseStatus,
    subscriptionStatus: kvSubscriptionStatus,
    expiresAtIso: kvExpiresAtIso,
    nowIso: renderedAtIso,
    frozenGraceEnabled: 1,
  });

  // Verify explicit authority or repairer tokens if presented
  let viewerTier: VisibilityTier = "PUBLIC";
  let watermarkedDisassemblySvg: string | null = null;
  let grantSummary: DppPassportViewModel["grantSummary"] = null;

  if (params.authorityToken && params.authorityToken.trim().length > 0) {
    const authOk = await verifyAuthorityAccessToken({
      token: params.authorityToken.trim(),
      expectedModelId: row.model_id,
      secret,
    });
    if (!authOk) {
      const publicRedacted = redactPassportForViewer(fullPassport, "PUBLIC");
      return {
        kind: "FORBIDDEN_TOKEN",
        status: 403,
        cacheControl: "private, no-store",
        reason: "INVALID_OR_EXPIRED_AUTHORITY_TOKEN",
        viewModel: {
          canonicalPath,
          gtin14: gtinCheck.gtin14,
          identifierType: params.identifierType,
          identifierValue: idCheck.decoded,
          lifecycleStatus,
          lang,
          ui,
          redacted: publicRedacted,
          watermarkedDisassemblySvg: null,
          grantSummary: null,
          tokenError: "INVALID_OR_EXPIRED_AUTHORITY_TOKEN",
          renderedAtIso,
          graceMode: graceResolution.mode,
          maintenanceBanner: graceResolution.maintenanceBanner,
        },
      };
    }
    viewerTier = "AUTHORITY";
  } else if (params.grantToken && params.grantToken.trim().length > 0) {
    const grantResult = await verifyRepairerGrantToken({
      db: env.DB_EU,
      token: params.grantToken.trim(),
      expectedModelId: row.model_id,
      secret,
    });

    if (!grantResult.valid) {
      const publicRedacted = redactPassportForViewer(fullPassport, "PUBLIC");
      return {
        kind: "FORBIDDEN_TOKEN",
        status: 403,
        cacheControl: "private, no-store",
        reason: grantResult.reason,
        viewModel: {
          canonicalPath,
          gtin14: gtinCheck.gtin14,
          identifierType: params.identifierType,
          identifierValue: idCheck.decoded,
          lifecycleStatus,
          lang,
          ui,
          redacted: publicRedacted,
          watermarkedDisassemblySvg: null,
          grantSummary: null,
          tokenError: grantResult.reason,
          renderedAtIso,
          graceMode: graceResolution.mode,
          maintenanceBanner: graceResolution.maintenanceBanner,
        },
      };
    }

    // Even with a valid grant token, LOCKED_PRE_SHIPMENT models do not expose unpublished technical disassembly
    if (fullPassport.status === "PUBLISHED") {
      viewerTier = "LEGITIMATE_INTEREST";
      const disassemblyVal =
        fullPassport.legitimate_interest_fields.disassembly_and_part_numbers.value;
      watermarkedDisassemblySvg = renderWatermarkedDisassemblySvg({
        vatId: grantResult.grant.vat_id,
        email: grantResult.grant.requester_email,
        timestampIso: renderedAtIso,
        diagramTitle: `${fullPassport.brand_name} ${fullPassport.model_name} (${fullPassport.gtin14})`,
        partSummary:
          disassemblyVal?.part_catalog_summary ??
          "See OEM NDA External Vault / Spare Parts Catalog",
        toolSequence:
          disassemblyVal?.tool_sequence ??
          "Insulated Torx T20 -> BMS Disconnect -> Cell Module Lift",
      });
      grantSummary = {
        verificationMode: grantResult.grant.verification_mode,
        maskedEmail: maskRepairerEmail(grantResult.grant.requester_email),
        vatId: grantResult.grant.vat_id,
        expiresAt: grantResult.grant.expires_at,
      };
    }
  }

  const redacted = redactPassportForViewer(fullPassport, viewerTier);
  const cacheControl =
    viewerTier === "PUBLIC"
      ? "public, max-age=60, must-revalidate"
      : "private, no-store";

  return {
    kind: "OK",
    status: 200,
    cacheControl,
    viewModel: {
      canonicalPath,
      gtin14: gtinCheck.gtin14,
      identifierType: params.identifierType,
      identifierValue: idCheck.decoded,
      lifecycleStatus,
      lang,
      ui,
      redacted,
      watermarkedDisassemblySvg,
      grantSummary,
      tokenError: null,
      renderedAtIso,
      graceMode: graceResolution.mode,
      maintenanceBanner: graceResolution.maintenanceBanner,
    },
  };
}

/**
 * Builds the JSON-LD representation (`application/ld+json`) of the RBAC-redacted EU Battery Passport.
 * Strictly preserves 3-Tier RBAC: `PUBLIC` never contains `legitimate_interest_fields` or `authority_fields`,
 * and `LEGITIMATE_INTEREST` never contains `authority_fields`.
 */
export function buildPassportJsonLdDocument(vm: DppPassportViewModel): Record<string, unknown> {
  const { redacted } = vm;
  const isLocked = redacted.status === "LOCKED_PRE_SHIPMENT";

  const baseDoc: Record<string, unknown> = {
    "@context": [
      "https://schema.org/",
      {
        gs1: "https://gs1.org/voc/",
        dpp: "https://siteready.agiscorecard.com/ns/eu-battery-dpp/v1#",
      },
    ],
    "@type": ["Product", "gs1:Product", "dpp:BatteryPassport"],
    "@id": vm.canonicalPath,
    schema_version: redacted.schema_version,
    inLanguage: vm.ui.langCode,
    gtin14: vm.gtin14,
    "gs1:gtin": vm.gtin14,
    identifier_type: vm.identifierType,
    identifier_value: vm.identifierValue,
    lifecycle_status: vm.lifecycleStatus,
    regulatory_mode: redacted.regulatory_mode,
    battery_category: redacted.battery_category,
    status: redacted.status,
    viewer_tier: redacted.viewer_tier,
    brand: {
      "@type": "Brand",
      name: redacted.brand_name,
    },
    name: `${redacted.brand_name} ${redacted.model_name}`,
    model: redacted.model_name,
    eu_economic_operator: {
      "@type": "Organization",
      name: redacted.eu_operator_name,
      address: redacted.eu_operator_address,
      impressum_url: redacted.eu_operator_impressum_url,
    },
    data_residency: {
      d1_jurisdiction: "weur",
      r2_jurisdiction: "eu",
      cookies: "none",
      analytics: "none",
    },
    grace_mode: vm.graceMode ?? (isLocked ? "LOCKED_PRE_SHIPMENT" : "ACTIVE"),
  };

  if (vm.graceMode === "FROZEN_ARCHIVAL_READONLY") {
    baseDoc.archival_maintenance_notice =
      vm.maintenanceBanner ?? FROZEN_ARCHIVAL_MAINTENANCE_BANNER;
  }

  if (isLocked) {
    baseDoc.pre_shipment_reservation = {
      status: "LOCKED_PRE_SHIPMENT",
      manufacturer:
        redacted.public_fields.manufacturer_identification.value ?? redacted.brand_name,
      eu_operator_name: redacted.eu_operator_name,
      eu_operator_impressum_url: redacted.eu_operator_impressum_url,
      gtin14: vm.gtin14,
      notice_en:
        "Pre-shipment EU Battery Passport reservation under Regulation (EU) 2023/1542. Full technical dataset unlocks upon EU customs release and operator confirmation.",
      notice_de:
        "Vorab-Reservierung des digitalen EU-Batteriepasses gemäß Verordnung (EU) 2023/1542. Vollständige technische Prüfdaten werden nach EU-Zollfreigabe veröffentlicht.",
      notice_fr:
        "Réservation préalable du passeport batterie UE conformément au Règlement (UE) 2023/1542. Les données techniques complètes seront publiées après dédouanement UE.",
    };
    return baseDoc;
  }

  baseDoc.public_fields = redacted.public_fields;

  if (
    (redacted.viewer_tier === "LEGITIMATE_INTEREST" || redacted.viewer_tier === "AUTHORITY") &&
    redacted.legitimate_interest_fields
  ) {
    baseDoc.legitimate_interest_fields = redacted.legitimate_interest_fields;
    if (vm.watermarkedDisassemblySvg) {
      baseDoc.watermarked_disassembly_svg = vm.watermarkedDisassemblySvg;
    }
    if (vm.grantSummary) {
      baseDoc.repairer_grant = vm.grantSummary;
    }
  }

  if (redacted.viewer_tier === "AUTHORITY" && redacted.authority_fields) {
    baseDoc.authority_fields = redacted.authority_fields;
  }

  return baseDoc;
}

const DPP_WCAG_INLINE_STYLES = `
  .dpp-root { max-width: 960px; margin: 0 auto; padding: 24px 16px 48px; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #ffffff; line-height: 1.55; }
  .dpp-skip-link { position: absolute; left: -9999px; top: 8px; z-index: 50; padding: 10px 16px; min-height: 28px; min-width: 28px; background: #1e3a8a; color: #ffffff; font-weight: 700; border-radius: 6px; text-decoration: underline; }
  .dpp-skip-link:focus, .dpp-skip-link:focus-visible { left: 16px; outline: 3px solid #1d4ed8; outline-offset: 2px; }
  .dpp-root a, .dpp-root button { min-height: 28px; min-width: 28px; display: inline-flex; align-items: center; color: #1e3a8a; text-decoration: underline; font-weight: 600; border-radius: 4px; }
  .dpp-root a:focus-visible, .dpp-root button:focus-visible { outline: 3px solid #1d4ed8; outline-offset: 2px; background-color: #eff6ff; }
  .dpp-header { border-bottom: 2px solid #cbd5e1; padding-bottom: 16px; margin-bottom: 24px; }
  .dpp-badge { display: inline-block; padding: 4px 10px; border-radius: 9999px; font-size: 0.8125rem; font-weight: 700; background: #eff6ff; color: #1e3a8a; border: 1px solid #93c5fd; }
  .dpp-lang-nav { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
  .dpp-lang-link { padding: 4px 12px; border: 1px solid #64748b; border-radius: 6px; text-decoration: none; font-size: 0.875rem; color: #0f172a; background: #f8fafc; }
  .dpp-lang-link[aria-current="page"] { background: #1e3a8a; color: #ffffff; border-color: #1e3a8a; }
  .dpp-card { border: 1.5px solid #94a3b8; border-radius: 10px; padding: 20px; margin-bottom: 24px; background: #f8fafc; }
  .dpp-card-quick { border-color: #047857; background: #ecfdf5; }
  .dpp-card-locked { border-color: #b45309; background: #fffbeb; }
  .dpp-card-repairer { border-color: #1d4ed8; background: #ffffff; }
  .dpp-table { width: 100%; border-collapse: collapse; margin-top: 12px; background: #ffffff; }
  .dpp-table th, .dpp-table td { border: 1px solid #cbd5e1; padding: 10px 12px; text-align: left; vertical-align: top; font-size: 0.9375rem; }
  .dpp-table th { background: #f1f5f9; color: #0f172a; font-weight: 700; }
  .dpp-footer { border-top: 2px solid #cbd5e1; padding-top: 20px; margin-top: 32px; font-size: 0.875rem; color: #334155; }
  .dpp-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
`;

/**
 * WCAG 2.2 AA React Server Component rendered identically by `/01/[gtin]/21/[serial]/page.tsx`
 * and `/01/[gtin]/10/[batch]/page.tsx`.
 */
export function DppPassportView({ viewModel }: { viewModel: DppPassportViewModel }) {
  const { redacted, ui } = viewModel;
  const pf = redacted.public_fields;
  const isLocked = redacted.status === "LOCKED_PRE_SHIPMENT";
  const quickCard = pf.warranty_and_compatibility_summary.value;
  const collectionInfo = pf.separate_collection_and_return_info.value;
  const aiCode = viewModel.identifierType === "SERIAL" ? "21" : "10";

  const specRows: Array<{
    label: string;
    value: string | number | null;
    missingReason: string | null;
    confirmed: boolean;
  }> = [
    {
      label: ui.fieldLabels.manufacturer_identification,
      value: pf.manufacturer_identification.value,
      missingReason: pf.manufacturer_identification.missing_reason,
      confirmed: pf.manufacturer_identification.operator_confirmed,
    },
    {
      label: ui.fieldLabels.manufacturing_place_and_date,
      value: pf.manufacturing_place_and_date.value,
      missingReason: pf.manufacturing_place_and_date.missing_reason,
      confirmed: pf.manufacturing_place_and_date.operator_confirmed,
    },
    {
      label: ui.fieldLabels.battery_mass_kg,
      value: pf.battery_mass_kg.value !== null ? `${pf.battery_mass_kg.value} kg` : null,
      missingReason: pf.battery_mass_kg.missing_reason,
      confirmed: pf.battery_mass_kg.operator_confirmed,
    },
    {
      label: ui.fieldLabels.rated_capacity_ah,
      value: pf.rated_capacity_ah.value !== null ? `${pf.rated_capacity_ah.value} Ah` : null,
      missingReason: pf.rated_capacity_ah.missing_reason,
      confirmed: pf.rated_capacity_ah.operator_confirmed,
    },
    {
      label: ui.fieldLabels.energy_capacity_kwh,
      value:
        pf.energy_capacity_kwh.value !== null ? `${pf.energy_capacity_kwh.value} kWh` : null,
      missingReason: pf.energy_capacity_kwh.missing_reason,
      confirmed: pf.energy_capacity_kwh.operator_confirmed,
    },
    {
      label: ui.fieldLabels.nominal_voltage_v,
      value: pf.nominal_voltage_v.value !== null ? `${pf.nominal_voltage_v.value} V` : null,
      missingReason: pf.nominal_voltage_v.missing_reason,
      confirmed: pf.nominal_voltage_v.operator_confirmed,
    },
    {
      label: ui.fieldLabels.chemistry,
      value: pf.chemistry.value,
      missingReason: pf.chemistry.missing_reason,
      confirmed: pf.chemistry.operator_confirmed,
    },
    {
      label: ui.fieldLabels.hazardous_substances,
      value: pf.hazardous_substances.value,
      missingReason: pf.hazardous_substances.missing_reason,
      confirmed: pf.hazardous_substances.operator_confirmed,
    },
    {
      label: ui.fieldLabels.extinguishing_agent,
      value: pf.extinguishing_agent.value,
      missingReason: pf.extinguishing_agent.missing_reason,
      confirmed: pf.extinguishing_agent.operator_confirmed,
    },
    {
      label: ui.fieldLabels.critical_raw_materials,
      value: pf.critical_raw_materials.value,
      missingReason: pf.critical_raw_materials.missing_reason,
      confirmed: pf.critical_raw_materials.operator_confirmed,
    },
  ];

  const recycled = pf.recycled_content_shares_pct.value;
  const cycleLife = pf.expected_cycle_life.value;

  return (
    <div className="dpp-root" lang={ui.langCode}>
      <style dangerouslySetInnerHTML={{ __html: DPP_WCAG_INLINE_STYLES }} />
      <a href="#dpp-main-content" className="dpp-skip-link">
        {ui.skipToMain}
      </a>

      <header className="dpp-header">
        <span className="dpp-badge">{ui.regulationBadge}</span>
        <h1 style={{ fontSize: "1.75rem", fontWeight: 800, marginTop: "10px", marginBottom: "6px" }}>
          {redacted.brand_name} — {redacted.model_name}
        </h1>
        <p className="dpp-mono" style={{ fontSize: "0.9375rem", color: "#334155", margin: 0 }}>
          {ui.unitIdentifierLabel}: (01) {viewModel.gtin14} ({aiCode}) {viewModel.identifierValue} ·{" "}
          {ui.lifecycleStatusLabel}: {viewModel.lifecycleStatus} · Tier: {redacted.viewer_tier}
        </p>

        <nav className="dpp-lang-nav" aria-label="EU Passport Language Selection">
          {(["EN", "DE", "FR", "NL"] as const).map((code) => (
            <a
              key={code}
              href={`${viewModel.canonicalPath}?lang=${code.toLowerCase()}`}
              className="dpp-lang-link"
              aria-current={viewModel.lang === code ? "page" : undefined}
              aria-label={`Switch passport language to ${code}`}
            >
              {code}
            </a>
          ))}
        </nav>
      </header>

      <main id="dpp-main-content">
        {viewModel.tokenError ? (
          <section
            className="dpp-card"
            aria-labelledby="dpp-token-error-heading"
            style={{ borderColor: "#b91c1c", background: "#fef2f2" }}
          >
            <h2 id="dpp-token-error-heading" style={{ color: "#7f1d1d", marginTop: 0 }}>
              403 — Restricted Access Token Rejected ({viewModel.tokenError})
            </h2>
            <p style={{ color: "#7f1d1d", marginBottom: 0 }}>
              The presented Magic Link or authority token is revoked, expired, or invalid. Only statutory public fields are shown.
            </p>
          </section>
        ) : null}

        {viewModel.graceMode === "FROZEN_ARCHIVAL_READONLY" ? (
          <section
            className="dpp-card"
            data-dpp-grace-mode="FROZEN_ARCHIVAL_READONLY"
            aria-labelledby="dpp-frozen-archival-heading"
            style={{ borderColor: "#475569", background: "#f1f5f9" }}
          >
            <h2
              id="dpp-frozen-archival-heading"
              style={{ color: "#0f172a", fontSize: "1.05rem", marginTop: 0 }}
            >
              FROZEN_ARCHIVAL_READONLY · Statutory GS1 Archival Continuity Mode
            </h2>
            <p style={{ color: "#1e293b", marginBottom: 0 }}>
              {(viewModel.maintenanceBanner ?? FROZEN_ARCHIVAL_MAINTENANCE_BANNER)[
                viewModel.lang.toLowerCase() as keyof Gs1MaintenanceBanner
              ] ?? FROZEN_ARCHIVAL_MAINTENANCE_BANNER.en}
            </p>
          </section>
        ) : null}

        {isLocked ? (
          <section className="dpp-card dpp-card-locked" aria-labelledby="dpp-preshipment-heading">
            <h2 id="dpp-preshipment-heading" style={{ color: "#78350f", marginTop: 0 }}>
              LOCKED_PRE_SHIPMENT · Pre-Release Customs &amp; Transit Compliance Reservation
            </h2>
            <p lang="en">
              <strong>EN:</strong> Pre-shipment EU Digital Battery Passport reservation under Regulation (EU) 2023/1542. Canonical GS1 GTIN-14 and EU Economic Operator custody are verified; full Annex VI &amp; Annex XIII laboratory test values unlock upon EU customs arrival and Economic Operator sign-off.
            </p>
            <p lang="de">
              <strong>DE:</strong> Vorab-Reservierung des digitalen EU-Batteriepasses gemäß Verordnung (EU) 2023/1542 während des Transports. Kanonische GS1 GTIN-14 und der EU-Wirtschaftsakteur sind registriert; die vollständigen technischen Prüfwerte werden nach Zollfreigabe und Freigabe durch den Wirtschaftsakteur veröffentlicht.
            </p>
            <p lang="fr">
              <strong>FR:</strong> Réservation préalable du Passeport Numérique Batterie UE conformément au Règlement (UE) 2023/1542 durant le transit maritime. Le code GS1 GTIN-14 canonique et l&apos;opérateur économique UE sont vérifiés ; les données complètes d&apos;essais seront publiées dès la mise sur le marché UE.
            </p>
            <table className="dpp-table">
              <caption>Verified Pre-Shipment GS1 &amp; EU Economic Operator Metadata</caption>
              <thead>
                <tr>
                  <th scope="col">Reservation Field</th>
                  <th scope="col">Registered Value</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Verified Manufacturer</td>
                  <td>{pf.manufacturer_identification.value ?? redacted.brand_name}</td>
                </tr>
                <tr>
                  <td>EU Economic Operator</td>
                  <td>
                    {redacted.eu_operator_name} ({redacted.eu_operator_address})
                  </td>
                </tr>
                <tr>
                  <td>Canonical GS1 GTIN-14</td>
                  <td className="dpp-mono">{viewModel.gtin14}</td>
                </tr>
                <tr>
                  <td>GS1 Identifier ({viewModel.identifierType})</td>
                  <td className="dpp-mono">{viewModel.identifierValue}</td>
                </tr>
              </tbody>
            </table>
          </section>
        ) : (
          <>
            <section className="dpp-card dpp-card-quick" aria-labelledby="dpp-quick-card-heading">
              <h2 id="dpp-quick-card-heading" style={{ color: "#064e3b", marginTop: 0 }}>
                {ui.quickCardTitle}
              </h2>
              <dl style={{ margin: "0 0 16px 0" }}>
                <dt style={{ fontWeight: 700 }}>{ui.compatibilityLabel}</dt>
                <dd style={{ marginLeft: 0, marginBottom: "8px" }}>
                  {quickCard?.compatible_inverters_or_chargers ?? ui.notApplicable}
                </dd>
                <dt style={{ fontWeight: 700 }}>{ui.expectedLifetimeLabel}</dt>
                <dd style={{ marginLeft: 0, marginBottom: "8px" }}>
                  {quickCard?.expected_lifetime_years
                    ? `${quickCard.expected_lifetime_years} ${ui.yearsUnit}`
                    : ui.notApplicable}
                </dd>
              </dl>
              {quickCard?.warranty_url ? (
                <p style={{ margin: "0 0 16px 0" }}>
                  <a href={quickCard.warranty_url} rel="noopener noreferrer">
                    {ui.warrantyLinkLabel}
                  </a>
                </p>
              ) : null}
              <h3 style={{ fontSize: "1.05rem", color: "#064e3b", marginBottom: "6px" }}>
                {ui.collectionHeading}
              </h3>
              <div style={{ display: "flex", gap: "12px", alignItems: "flex-start" }}>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  width="40"
                  height="40"
                  role="img"
                  aria-label="EU Crossed-Out Wheeled Bin Separate Waste Battery Collection Symbol"
                >
                  <title>EU Separate Collection Symbol</title>
                  <rect x="2" y="2" width="44" height="44" rx="6" fill="#ffffff" stroke="#0f172a" strokeWidth="2" />
                  <rect x="15" y="13" width="18" height="22" fill="none" stroke="#0f172a" strokeWidth="2" />
                  <line x1="12" y1="13" x2="36" y2="13" stroke="#0f172a" strokeWidth="2.5" />
                  <circle cx="29" cy="37" r="3" fill="#0f172a" />
                  <line x1="8" y1="8" x2="40" y2="40" stroke="#b91c1c" strokeWidth="3" />
                  <line x1="40" y1="8" x2="8" y2="40" stroke="#b91c1c" strokeWidth="3" />
                </svg>
                <p style={{ margin: 0 }}>
                  {collectionInfo ??
                    pf.separate_collection_and_return_info.missing_reason ??
                    ui.notApplicable}
                </p>
              </div>
            </section>

            <section className="dpp-card" aria-labelledby="dpp-specs-heading">
              <h2 id="dpp-specs-heading" style={{ marginTop: 0 }}>
                {ui.specsHeading}
              </h2>
              <table className="dpp-table">
                <caption>{ui.specsHeading}</caption>
                <thead>
                  <tr>
                    <th scope="col">{ui.colParameter}</th>
                    <th scope="col">{ui.colValue}</th>
                    <th scope="col">{ui.colProvenance}</th>
                  </tr>
                </thead>
                <tbody>
                  {specRows.map((item) => (
                    <tr key={item.label}>
                      <td>{item.label}</td>
                      <td>
                        {item.value !== null
                          ? String(item.value)
                          : `${ui.statusMissing} (${item.missingReason ?? ui.notApplicable})`}
                      </td>
                      <td>{item.confirmed ? ui.statusConfirmed : ui.notApplicable}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {pf.eu_declaration_of_conformity_url.value ? (
                <p style={{ marginTop: "16px", marginBottom: 0 }}>
                  <a
                    href={pf.eu_declaration_of_conformity_url.value}
                    rel="noopener noreferrer"
                  >
                    {ui.conformityDocLink}
                  </a>
                </p>
              ) : null}
            </section>

            <section className="dpp-card" aria-labelledby="dpp-carbon-heading">
              <h2 id="dpp-carbon-heading" style={{ marginTop: 0 }}>
                {ui.carbonAndRecycledHeading}
              </h2>
              <table className="dpp-table">
                <caption>{ui.carbonAndRecycledHeading}</caption>
                <thead>
                  <tr>
                    <th scope="col">{ui.colParameter}</th>
                    <th scope="col">{ui.colValue}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>{ui.carbonFootprintLabel}</td>
                    <td>
                      {pf.carbon_footprint_kg_co2e_per_kwh.value !== null
                        ? `${pf.carbon_footprint_kg_co2e_per_kwh.value} kg CO2e/kWh`
                        : pf.carbon_footprint_kg_co2e_per_kwh.missing_reason ?? ui.notApplicable}
                    </td>
                  </tr>
                  <tr>
                    <td>{ui.carbonClassLabel}</td>
                    <td>
                      {pf.carbon_footprint_performance_class.value ??
                        pf.carbon_footprint_performance_class.missing_reason ??
                        ui.notApplicable}
                    </td>
                  </tr>
                  <tr>
                    <td>{ui.recycledContentLabel}</td>
                    <td>
                      {recycled
                        ? `Co ${recycled.cobalt_pct}% · Pb ${recycled.lead_pct}% · Li ${recycled.lithium_pct}% · Ni ${recycled.nickel_pct}%`
                        : pf.recycled_content_shares_pct.missing_reason ?? ui.notApplicable}
                    </td>
                  </tr>
                  <tr>
                    <td>{ui.cycleLifeLabel}</td>
                    <td>
                      {cycleLife
                        ? `${cycleLife.cycles} cycles @ ${cycleLife.capacity_retention_pct}% SoH (${cycleLife.reference_test})`
                        : pf.expected_cycle_life.missing_reason ?? ui.notApplicable}
                    </td>
                  </tr>
                </tbody>
              </table>
            </section>

            {redacted.legitimate_interest_fields ? (
              <section
                className="dpp-card dpp-card-repairer"
                aria-labelledby="dpp-repairer-unlocked-heading"
              >
                <h2 id="dpp-repairer-unlocked-heading" style={{ color: "#1e3a8a", marginTop: 0 }}>
                  {ui.repairerUnlockedHeading}
                </h2>
                <dl>
                  <dt style={{ fontWeight: 700 }}>{ui.bomLabel}</dt>
                  <dd style={{ marginLeft: 0, marginBottom: "10px" }}>
                    {redacted.legitimate_interest_fields.detailed_composition_bom.value ??
                      redacted.legitimate_interest_fields.detailed_composition_bom.missing_reason ??
                      ui.notApplicable}
                    {redacted.legitimate_interest_fields.detailed_composition_bom
                      .external_vault_url ? (
                      <>
                        {" — "}
                        <a
                          href={
                            redacted.legitimate_interest_fields.detailed_composition_bom
                              .external_vault_url
                          }
                          rel="noopener noreferrer"
                        >
                          {ui.externalVaultLinkLabel} (BOM)
                        </a>
                      </>
                    ) : null}
                  </dd>
                  <dt style={{ fontWeight: 700 }}>{ui.safetyDisassemblyLabel}</dt>
                  <dd style={{ marginLeft: 0, marginBottom: "10px" }}>
                    {redacted.legitimate_interest_fields.safety_measures_for_disassembly.value ??
                      redacted.legitimate_interest_fields.safety_measures_for_disassembly
                        .missing_reason ??
                      ui.notApplicable}
                  </dd>
                  <dt style={{ fontWeight: 700 }}>{ui.partCatalogLabel}</dt>
                  <dd style={{ marginLeft: 0, marginBottom: "10px" }}>
                    {redacted.legitimate_interest_fields.disassembly_and_part_numbers.value
                      ?.part_catalog_summary ?? ui.notApplicable}
                  </dd>
                  <dt style={{ fontWeight: 700 }}>{ui.toolSequenceLabel}</dt>
                  <dd style={{ marginLeft: 0, marginBottom: "14px" }}>
                    {redacted.legitimate_interest_fields.disassembly_and_part_numbers.value
                      ?.tool_sequence ?? ui.notApplicable}
                  </dd>
                </dl>
                {viewModel.watermarkedDisassemblySvg ? (
                  <div
                    dangerouslySetInnerHTML={{ __html: viewModel.watermarkedDisassemblySvg }}
                  />
                ) : null}
              </section>
            ) : (
              <section className="dpp-card" aria-labelledby="dpp-repairer-locked-heading">
                <h2 id="dpp-repairer-locked-heading" style={{ marginTop: 0 }}>
                  {ui.repairerLockedHeading}
                </h2>
                <p style={{ marginBottom: 0 }}>{ui.repairerLockedBody}</p>
              </section>
            )}

            {redacted.viewer_tier === "AUTHORITY" && redacted.authority_fields ? (
              <section className="dpp-card" aria-labelledby="dpp-authority-heading">
                <h2 id="dpp-authority-heading" style={{ marginTop: 0 }}>
                  {ui.authorityHeading}
                </h2>
                <p style={{ marginBottom: 0 }}>
                  <strong>{ui.authorityTestReportsLabel}:</strong>{" "}
                  {redacted.authority_fields.test_reports_compliance_proof.value ??
                    redacted.authority_fields.test_reports_compliance_proof.missing_reason ??
                    ui.notApplicable}
                </p>
              </section>
            ) : null}
          </>
        )}
      </main>

      <footer className="dpp-footer">
        <p style={{ margin: "0 0 8px 0" }}>{ui.footerResidency}</p>
        <p style={{ margin: "0 0 8px 0" }}>{ui.footerLiability}</p>
        <p style={{ margin: 0 }}>
          {ui.footerImpressumPrefix}{" "}
          <a href={redacted.eu_operator_impressum_url} rel="noopener noreferrer">
            Impressum — {redacted.eu_operator_name}
          </a>{" "}
          ({redacted.eu_operator_address})
        </p>
      </footer>
    </div>
  );
}

/**
 * Pure-TS HTML document renderer matching `<DppPassportView />` without importing `react-dom/server`
 * (compatible with Next.js 15 App Router compiler rules and Cloudflare Workers Edge runtime).
 */
export function renderDppPassportHtmlDocument(vm: DppPassportViewModel): string {
  const { redacted, ui } = vm;
  const pf = redacted.public_fields;
  const isLocked = redacted.status === "LOCKED_PRE_SHIPMENT";
  const quickCard = pf.warranty_and_compatibility_summary.value;
  const collectionInfo = pf.separate_collection_and_return_info.value;
  const aiCode = vm.identifierType === "SERIAL" ? "21" : "10";
  const title = `${redacted.brand_name} ${redacted.model_name} (${vm.gtin14}) | EU Digital Battery Passport`;

  const langNav = (["EN", "DE", "FR", "NL"] as const)
    .map((code) => {
      const current = vm.lang === code ? ` aria-current="page"` : "";
      return `<a href="${escapeHtml(vm.canonicalPath)}?lang=${code.toLowerCase()}" class="dpp-lang-link"${current} aria-label="Switch passport language to ${code}">${code}</a>`;
    })
    .join("");

  const tokenErrorHtml = vm.tokenError
    ? `<section class="dpp-card" aria-labelledby="dpp-token-error-heading" style="border-color:#b91c1c;background:#fef2f2;">
        <h2 id="dpp-token-error-heading" style="color:#7f1d1d;margin-top:0;">403 — Restricted Access Token Rejected (${escapeHtml(vm.tokenError)})</h2>
        <p style="color:#7f1d1d;margin-bottom:0;">The presented Magic Link or authority token is revoked, expired, or invalid. Only statutory public fields are shown.</p>
      </section>`
    : "";

  let mainBodyHtml: string;

  if (isLocked) {
    const manufacturer = pf.manufacturer_identification.value ?? redacted.brand_name;
    mainBodyHtml = `
      <section class="dpp-card dpp-card-locked" aria-labelledby="dpp-preshipment-heading">
        <h2 id="dpp-preshipment-heading" style="color:#78350f;margin-top:0;">LOCKED_PRE_SHIPMENT · Pre-Release Customs &amp; Transit Compliance Reservation</h2>
        <p lang="en"><strong>EN:</strong> Pre-shipment EU Digital Battery Passport reservation under Regulation (EU) 2023/1542. Canonical GS1 GTIN-14 and EU Economic Operator custody are verified; full Annex VI &amp; Annex XIII laboratory test values unlock upon EU customs arrival and Economic Operator sign-off.</p>
        <p lang="de"><strong>DE:</strong> Vorab-Reservierung des digitalen EU-Batteriepasses gemäß Verordnung (EU) 2023/1542 während des Transports. Kanonische GS1 GTIN-14 und der EU-Wirtschaftsakteur sind registriert; die vollständigen technischen Prüfwerte werden nach Zollfreigabe und Freigabe durch den Wirtschaftsakteur veröffentlicht.</p>
        <p lang="fr"><strong>FR:</strong> Réservation préalable du Passeport Numérique Batterie UE conformément au Règlement (UE) 2023/1542 durant le transit maritime. Le code GS1 GTIN-14 canonique et l&#39;opérateur économique UE sont vérifiés ; les données complètes d&#39;essais seront publiées dès la mise sur le marché UE.</p>
        <table class="dpp-table">
          <caption>Verified Pre-Shipment GS1 &amp; EU Economic Operator Metadata</caption>
          <thead>
            <tr>
              <th scope="col">Reservation Field</th>
              <th scope="col">Registered Value</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Verified Manufacturer</td><td>${escapeHtml(manufacturer)}</td></tr>
            <tr><td>EU Economic Operator</td><td>${escapeHtml(redacted.eu_operator_name)} (${escapeHtml(redacted.eu_operator_address)})</td></tr>
            <tr><td>Canonical GS1 GTIN-14</td><td class="dpp-mono">${escapeHtml(vm.gtin14)}</td></tr>
            <tr><td>GS1 Identifier (${escapeHtml(vm.identifierType)})</td><td class="dpp-mono">${escapeHtml(vm.identifierValue)}</td></tr>
          </tbody>
        </table>
      </section>
    `;
  } else {
    const specEntries: Array<[string, string | null, string | null, boolean]> = [
      [
        ui.fieldLabels.manufacturer_identification,
        pf.manufacturer_identification.value,
        pf.manufacturer_identification.missing_reason,
        pf.manufacturer_identification.operator_confirmed,
      ],
      [
        ui.fieldLabels.manufacturing_place_and_date,
        pf.manufacturing_place_and_date.value,
        pf.manufacturing_place_and_date.missing_reason,
        pf.manufacturing_place_and_date.operator_confirmed,
      ],
      [
        ui.fieldLabels.battery_mass_kg,
        pf.battery_mass_kg.value !== null ? `${pf.battery_mass_kg.value} kg` : null,
        pf.battery_mass_kg.missing_reason,
        pf.battery_mass_kg.operator_confirmed,
      ],
      [
        ui.fieldLabels.rated_capacity_ah,
        pf.rated_capacity_ah.value !== null ? `${pf.rated_capacity_ah.value} Ah` : null,
        pf.rated_capacity_ah.missing_reason,
        pf.rated_capacity_ah.operator_confirmed,
      ],
      [
        ui.fieldLabels.energy_capacity_kwh,
        pf.energy_capacity_kwh.value !== null ? `${pf.energy_capacity_kwh.value} kWh` : null,
        pf.energy_capacity_kwh.missing_reason,
        pf.energy_capacity_kwh.operator_confirmed,
      ],
      [
        ui.fieldLabels.nominal_voltage_v,
        pf.nominal_voltage_v.value !== null ? `${pf.nominal_voltage_v.value} V` : null,
        pf.nominal_voltage_v.missing_reason,
        pf.nominal_voltage_v.operator_confirmed,
      ],
      [
        ui.fieldLabels.chemistry,
        pf.chemistry.value,
        pf.chemistry.missing_reason,
        pf.chemistry.operator_confirmed,
      ],
      [
        ui.fieldLabels.hazardous_substances,
        pf.hazardous_substances.value,
        pf.hazardous_substances.missing_reason,
        pf.hazardous_substances.operator_confirmed,
      ],
      [
        ui.fieldLabels.extinguishing_agent,
        pf.extinguishing_agent.value,
        pf.extinguishing_agent.missing_reason,
        pf.extinguishing_agent.operator_confirmed,
      ],
      [
        ui.fieldLabels.critical_raw_materials,
        pf.critical_raw_materials.value,
        pf.critical_raw_materials.missing_reason,
        pf.critical_raw_materials.operator_confirmed,
      ],
    ];

    const specRowsHtml = specEntries
      .map(([label, val, reason, confirmed]) => {
        const displayVal =
          val !== null
            ? escapeHtml(val)
            : `${escapeHtml(ui.statusMissing)} (${escapeHtml(reason ?? ui.notApplicable)})`;
        const prov = confirmed ? escapeHtml(ui.statusConfirmed) : escapeHtml(ui.notApplicable);
        return `<tr><td>${escapeHtml(label)}</td><td>${displayVal}</td><td>${prov}</td></tr>`;
      })
      .join("");

    const recycled = pf.recycled_content_shares_pct.value;
    const cycleLife = pf.expected_cycle_life.value;
    const warrantyHtml = quickCard?.warranty_url
      ? `<p><a href="${escapeHtml(quickCard.warranty_url)}" rel="noopener noreferrer">${escapeHtml(ui.warrantyLinkLabel)}</a></p>`
      : "";
    const conformityHtml = pf.eu_declaration_of_conformity_url.value
      ? `<p><a href="${escapeHtml(pf.eu_declaration_of_conformity_url.value)}" rel="noopener noreferrer">${escapeHtml(ui.conformityDocLink)}</a></p>`
      : "";

    const repairerHtml = redacted.legitimate_interest_fields
      ? `<section class="dpp-card dpp-card-repairer" aria-labelledby="dpp-repairer-unlocked-heading">
          <h2 id="dpp-repairer-unlocked-heading" style="color:#1e3a8a;margin-top:0;">${escapeHtml(ui.repairerUnlockedHeading)}</h2>
          <dl>
            <dt><strong>${escapeHtml(ui.bomLabel)}</strong></dt>
            <dd>${escapeHtml(
              redacted.legitimate_interest_fields.detailed_composition_bom.value ??
                redacted.legitimate_interest_fields.detailed_composition_bom.missing_reason ??
                ui.notApplicable
            )}${
              redacted.legitimate_interest_fields.detailed_composition_bom.external_vault_url
                ? ` — <a href="${escapeHtml(redacted.legitimate_interest_fields.detailed_composition_bom.external_vault_url)}" rel="noopener noreferrer">${escapeHtml(ui.externalVaultLinkLabel)} (BOM)</a>`
                : ""
            }</dd>
            <dt><strong>${escapeHtml(ui.safetyDisassemblyLabel)}</strong></dt>
            <dd>${escapeHtml(
              redacted.legitimate_interest_fields.safety_measures_for_disassembly.value ??
                redacted.legitimate_interest_fields.safety_measures_for_disassembly.missing_reason ??
                ui.notApplicable
            )}</dd>
            <dt><strong>${escapeHtml(ui.partCatalogLabel)}</strong></dt>
            <dd>${escapeHtml(
              redacted.legitimate_interest_fields.disassembly_and_part_numbers.value
                ?.part_catalog_summary ?? ui.notApplicable
            )}</dd>
            <dt><strong>${escapeHtml(ui.toolSequenceLabel)}</strong></dt>
            <dd>${escapeHtml(
              redacted.legitimate_interest_fields.disassembly_and_part_numbers.value
                ?.tool_sequence ?? ui.notApplicable
            )}</dd>
          </dl>
          ${vm.watermarkedDisassemblySvg ?? ""}
        </section>`
      : `<section class="dpp-card" aria-labelledby="dpp-repairer-locked-heading">
          <h2 id="dpp-repairer-locked-heading" style="margin-top:0;">${escapeHtml(ui.repairerLockedHeading)}</h2>
          <p style="margin-bottom:0;">${escapeHtml(ui.repairerLockedBody)}</p>
        </section>`;

    const authorityHtml =
      redacted.viewer_tier === "AUTHORITY" && redacted.authority_fields
        ? `<section class="dpp-card" aria-labelledby="dpp-authority-heading">
            <h2 id="dpp-authority-heading" style="margin-top:0;">${escapeHtml(ui.authorityHeading)}</h2>
            <p><strong>${escapeHtml(ui.authorityTestReportsLabel)}:</strong> ${escapeHtml(
              redacted.authority_fields.test_reports_compliance_proof.value ??
                redacted.authority_fields.test_reports_compliance_proof.missing_reason ??
                ui.notApplicable
            )}</p>
          </section>`
        : "";

    mainBodyHtml = `
      <section class="dpp-card dpp-card-quick" aria-labelledby="dpp-quick-card-heading">
        <h2 id="dpp-quick-card-heading" style="color:#064e3b;margin-top:0;">${escapeHtml(ui.quickCardTitle)}</h2>
        <dl>
          <dt><strong>${escapeHtml(ui.compatibilityLabel)}</strong></dt>
          <dd>${escapeHtml(quickCard?.compatible_inverters_or_chargers ?? ui.notApplicable)}</dd>
          <dt><strong>${escapeHtml(ui.expectedLifetimeLabel)}</strong></dt>
          <dd>${
            quickCard?.expected_lifetime_years
              ? `${quickCard.expected_lifetime_years} ${escapeHtml(ui.yearsUnit)}`
              : escapeHtml(ui.notApplicable)
          }</dd>
        </dl>
        ${warrantyHtml}
        <h3 style="font-size:1.05rem;color:#064e3b;">${escapeHtml(ui.collectionHeading)}</h3>
        <div style="display:flex;gap:12px;align-items:flex-start;">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="40" height="40" role="img" aria-label="EU Crossed-Out Wheeled Bin Separate Waste Battery Collection Symbol">
            <title>EU Separate Collection Symbol</title>
            <rect x="2" y="2" width="44" height="44" rx="6" fill="#ffffff" stroke="#0f172a" stroke-width="2" />
            <rect x="15" y="13" width="18" height="22" fill="none" stroke="#0f172a" stroke-width="2" />
            <line x1="12" y1="13" x2="36" y2="13" stroke="#0f172a" stroke-width="2.5" />
            <circle cx="29" cy="37" r="3" fill="#0f172a" />
            <line x1="8" y1="8" x2="40" y2="40" stroke="#b91c1c" stroke-width="3" />
            <line x1="40" y1="8" x2="8" y2="40" stroke="#b91c1c" stroke-width="3" />
          </svg>
          <p>${escapeHtml(
            collectionInfo ??
              pf.separate_collection_and_return_info.missing_reason ??
              ui.notApplicable
          )}</p>
        </div>
      </section>

      <section class="dpp-card" aria-labelledby="dpp-specs-heading">
        <h2 id="dpp-specs-heading" style="margin-top:0;">${escapeHtml(ui.specsHeading)}</h2>
        <table class="dpp-table">
          <caption>${escapeHtml(ui.specsHeading)}</caption>
          <thead>
            <tr>
              <th scope="col">${escapeHtml(ui.colParameter)}</th>
              <th scope="col">${escapeHtml(ui.colValue)}</th>
              <th scope="col">${escapeHtml(ui.colProvenance)}</th>
            </tr>
          </thead>
          <tbody>${specRowsHtml}</tbody>
        </table>
        ${conformityHtml}
      </section>

      <section class="dpp-card" aria-labelledby="dpp-carbon-heading">
        <h2 id="dpp-carbon-heading" style="margin-top:0;">${escapeHtml(ui.carbonAndRecycledHeading)}</h2>
        <table class="dpp-table">
          <caption>${escapeHtml(ui.carbonAndRecycledHeading)}</caption>
          <thead>
            <tr>
              <th scope="col">${escapeHtml(ui.colParameter)}</th>
              <th scope="col">${escapeHtml(ui.colValue)}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>${escapeHtml(ui.carbonFootprintLabel)}</td>
              <td>${escapeHtml(
                pf.carbon_footprint_kg_co2e_per_kwh.value !== null
                  ? `${pf.carbon_footprint_kg_co2e_per_kwh.value} kg CO2e/kWh`
                  : pf.carbon_footprint_kg_co2e_per_kwh.missing_reason ?? ui.notApplicable
              )}</td>
            </tr>
            <tr>
              <td>${escapeHtml(ui.carbonClassLabel)}</td>
              <td>${escapeHtml(
                pf.carbon_footprint_performance_class.value ??
                  pf.carbon_footprint_performance_class.missing_reason ??
                  ui.notApplicable
              )}</td>
            </tr>
            <tr>
              <td>${escapeHtml(ui.recycledContentLabel)}</td>
              <td>${escapeHtml(
                recycled
                  ? `Co ${recycled.cobalt_pct}% · Pb ${recycled.lead_pct}% · Li ${recycled.lithium_pct}% · Ni ${recycled.nickel_pct}%`
                  : pf.recycled_content_shares_pct.missing_reason ?? ui.notApplicable
              )}</td>
            </tr>
            <tr>
              <td>${escapeHtml(ui.cycleLifeLabel)}</td>
              <td>${escapeHtml(
                cycleLife
                  ? `${cycleLife.cycles} cycles @ ${cycleLife.capacity_retention_pct}% SoH (${cycleLife.reference_test})`
                  : pf.expected_cycle_life.missing_reason ?? ui.notApplicable
              )}</td>
            </tr>
          </tbody>
        </table>
      </section>

      ${repairerHtml}
      ${authorityHtml}
    `;
  }

  const frozenArchivalHtml =
    vm.graceMode === "FROZEN_ARCHIVAL_READONLY"
      ? `<section class="dpp-card" data-dpp-grace-mode="FROZEN_ARCHIVAL_READONLY" aria-labelledby="dpp-frozen-archival-heading" style="border-color:#475569;background:#f1f5f9;">
          <h2 id="dpp-frozen-archival-heading" style="color:#0f172a;font-size:1.05rem;margin-top:0;">FROZEN_ARCHIVAL_READONLY · Statutory GS1 Archival Continuity Mode</h2>
          <p style="color:#1e293b;margin-bottom:0;">${escapeHtml(
            (vm.maintenanceBanner ?? FROZEN_ARCHIVAL_MAINTENANCE_BANNER)[
              vm.lang.toLowerCase() as keyof Gs1MaintenanceBanner
            ] ?? FROZEN_ARCHIVAL_MAINTENANCE_BANNER.en
          )}</p>
        </section>`
      : "";

  return [
    `<!DOCTYPE html>`,
    `<html lang="${escapeHtml(ui.langCode)}">`,
    `<head>`,
    `<meta charset="utf-8" />`,
    `<meta name="viewport" content="width=device-width, initial-scale=1" />`,
    `<title>${escapeHtml(title)}</title>`,
    `<style>${DPP_WCAG_INLINE_STYLES}</style>`,
    `</head>`,
    `<body style="margin:0;background:#ffffff;color:#0f172a;">`,
    `<div class="dpp-root">`,
    `<a href="#dpp-main-content" class="dpp-skip-link">${escapeHtml(ui.skipToMain)}</a>`,
    `<header class="dpp-header">`,
    `<span class="dpp-badge">${escapeHtml(ui.regulationBadge)}</span>`,
    `<h1 style="font-size:1.75rem;font-weight:800;margin-top:10px;margin-bottom:6px;">${escapeHtml(redacted.brand_name)} — ${escapeHtml(redacted.model_name)}</h1>`,
    `<p class="dpp-mono" style="font-size:0.9375rem;color:#334155;margin:0;">${escapeHtml(ui.unitIdentifierLabel)}: (01) ${escapeHtml(vm.gtin14)} (${aiCode}) ${escapeHtml(vm.identifierValue)} · ${escapeHtml(ui.lifecycleStatusLabel)}: ${escapeHtml(vm.lifecycleStatus)} · Tier: ${escapeHtml(redacted.viewer_tier)}</p>`,
    `<nav class="dpp-lang-nav" aria-label="EU Passport Language Selection">${langNav}</nav>`,
    `</header>`,
    `<main id="dpp-main-content">`,
    tokenErrorHtml,
    frozenArchivalHtml,
    mainBodyHtml,
    `</main>`,
    `<footer class="dpp-footer">`,
    `<p>${escapeHtml(ui.footerResidency)}</p>`,
    `<p>${escapeHtml(ui.footerLiability)}</p>`,
    `<p>${escapeHtml(ui.footerImpressumPrefix)} <a href="${escapeHtml(redacted.eu_operator_impressum_url)}" rel="noopener noreferrer">Impressum — ${escapeHtml(redacted.eu_operator_name)}</a> (${escapeHtml(redacted.eu_operator_address)})</p>`,
    `</footer>`,
    `</div>`,
    `</body>`,
    `</html>`,
  ].join("");
}

/**
 * Shared GS1 Digital Link HTTP request handler supporting content negotiation:
 * - `Accept: application/ld+json` (or `?format=jsonld`) -> `application/ld+json`
 * - Default / Browser `Accept: text/html` -> mobile-first WCAG 2.2 AA HTML (`EN`, `DE`, `FR`, `NL`)
 * - Strict zero `Set-Cookie`, zero GA4/third-party trackers, Tenant Host Isolation, and 3-Tier RBAC.
 */
export async function handleGs1PassportRequest(
  req: Request,
  params: {
    gtin: string;
    identifierType: Gs1IdentifierType;
    identifierValue: string;
  },
  overrideEnv?: Partial<DppCloudflareEnv>
): Promise<Response> {
  const url = new URL(req.url);
  const hostHeader = extractEffectiveRequestHost(req);
  const langParam = url.searchParams.get("lang");
  const acceptHeader = req.headers.get("accept");
  const wantJsonLd =
    url.searchParams.get("format")?.toLowerCase() === "jsonld" ||
    prefersJsonLdContent(acceptHeader);

  const authHeader = req.headers.get("authorization");
  const bearerToken =
    authHeader && authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : null;

  const grantToken = url.searchParams.get("grant_token") ?? bearerToken;
  const authorityToken = url.searchParams.get("authority_token");

  const outcome = await resolveGs1PassportViewModel({
    gtin: params.gtin,
    identifierType: params.identifierType,
    identifierValue: params.identifierValue,
    hostHeader,
    langParam,
    acceptLanguageHeader: req.headers.get("accept-language"),
    grantToken,
    authorityToken,
    env: overrideEnv,
  });

  if (outcome.kind === "NOT_FOUND") {
    if (wantJsonLd) {
      return new Response(
        JSON.stringify({
          error: "NOT_FOUND",
          reason: outcome.reason,
        }),
        {
          status: 404,
          headers: buildCookieFreeDppHeaders({
            "Content-Type": "application/ld+json; charset=utf-8",
            "Cache-Control": "no-store",
            Vary: "Accept, Accept-Language, Host",
          }),
        }
      );
    }

    const notFoundHtml = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>404 — EU Battery Passport Not Found</title></head><body><main><h1>404 — EU Battery Passport Not Found</h1><p>The requested GS1 Digital Link identifier could not be verified on this host.</p></main></body></html>`;
    return new Response(notFoundHtml, {
      status: 404,
      headers: buildCookieFreeDppHeaders({
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        Vary: "Accept, Accept-Language, Host",
      }),
    });
  }

  if (outcome.kind === "FORBIDDEN_TOKEN") {
    if (wantJsonLd) {
      return new Response(
        JSON.stringify({
          error: "FORBIDDEN_ACCESS_TOKEN",
          reason: outcome.reason,
          viewer_tier: "PUBLIC",
        }),
        {
          status: 403,
          headers: buildCookieFreeDppHeaders({
            "Content-Type": "application/ld+json; charset=utf-8",
            "Cache-Control": "private, no-store",
            Vary: "Accept, Accept-Language, Host",
          }),
        }
      );
    }

    const forbiddenHtml = renderDppPassportHtmlDocument(outcome.viewModel);
    return new Response(forbiddenHtml, {
      status: 403,
      headers: buildCookieFreeDppHeaders({
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Language": outcome.viewModel.ui.langCode,
        Vary: "Accept, Accept-Language, Host",
      }),
    });
  }

  const graceHeaderValue =
    outcome.viewModel.graceMode ??
    (outcome.viewModel.redacted.status === "LOCKED_PRE_SHIPMENT"
      ? "LOCKED_PRE_SHIPMENT"
      : "ACTIVE");

  if (wantJsonLd) {
    const jsonLd = buildPassportJsonLdDocument(outcome.viewModel);
    return new Response(JSON.stringify(jsonLd, null, 2), {
      status: 200,
      headers: buildCookieFreeDppHeaders({
        "Content-Type": "application/ld+json; charset=utf-8",
        "Cache-Control": outcome.cacheControl,
        "Content-Language": outcome.viewModel.ui.langCode,
        "X-DPP-Grace-Mode": graceHeaderValue,
        Vary: "Accept, Accept-Language, Host",
      }),
    });
  }

  const html = renderDppPassportHtmlDocument(outcome.viewModel);
  return new Response(html, {
    status: 200,
    headers: buildCookieFreeDppHeaders({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": outcome.cacheControl,
      "Content-Language": outcome.viewModel.ui.langCode,
      "X-DPP-Grace-Mode": graceHeaderValue,
      Vary: "Accept, Accept-Language, Host",
    }),
  });
}
