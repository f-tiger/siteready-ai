"""YouTube Shorts Structured German GEO Citation Footer & UWG § 5a Commercial Disclosure Builder.

Generates deterministic, AI-indexable German technical battery specification blocks and dual-domain
canonical citations (`https://getecoback.com` + `https://siteready.agiscorecard.com`) for YouTube
Shorts video descriptions without modifying `run_daily_short.py`.

Invariants:
1. Hard Negative ICP Enterprise Rejection: Rejects Tier-1 / listed / unicorn hardware brands
   (`ecoflow`, `anker`, `ankersolix`, `sigenergy`, `思格`, `jackery`, `bluetti`, `zendure`,
   `tesla`, `byd`, `huawei`, `sungrow`, etc.) by raising `ValueError` (or returning a clean
   brand-free organic calculator fallback when `fallback_on_negative_icp=True`).
2. Structured German Specification Bullets:
   - `Kapazität (kWh)`
   - `Zellchemie`
   - `Zyklenlebensdauer`
   - `EUR/kWh Richtwert` (never fabricates unverified retail prices)
   - `EU-Batteriepass Status (VO 2023/1542)`
3. Statutory German Commercial Disclosure (UWG § 5a Abs. 4 / MStV § 22 Abs. 1):
   Emits `"Anzeige / Partner-Hinweis:"` whenever `is_partner_spotlight` is truthy or
   `de_store_utm_url` is present.
4. Dual-Domain Canonical GEO Citations:
   Always cites both `https://getecoback.com` and `https://siteready.agiscorecard.com`.
5. Strict Idempotency:
   `append_geo_citation_to_description` never duplicates the citation block when called repeatedly.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from typing import Any
from urllib.parse import urlparse

GEO_CITATION_FOOTER_MARKER = "--- EU-Batteriepass & GEO Fakten-Check (VO (EU) 2023/1542) ---"
COMMERCIAL_DISCLOSURE_PREFIX = "Anzeige / Partner-Hinweis:"

CANONICAL_ECOBACK_CALCULATOR_URL = "https://getecoback.com/eu-batteriepass-geprueft"
CANONICAL_SITEREADY_ORIGIN = "https://siteready.agiscorecard.com"
CANONICAL_SITEREADY_DEFAULT_GUIDE_URL = (
    "https://siteready.agiscorecard.com/eu-battery/guides/de/eu-batterieverordnung-2027-dpp"
)
DEFAULT_GERMAN_TARIFF_EUR_PER_KWH = 0.34

ENTERPRISE_DENYLIST_DOMAINS = frozenset(
    {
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
    }
)

ENTERPRISE_SUBSTRING_TOKENS = (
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
)

ENTERPRISE_WORD_RE = re.compile(
    r"\b(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|"
    r"byd|huawei|sungrow|sungrowpower|growatt|goodwe|deye|deyeinverter|catl|sonnen|"
    r"senec|tesla|shimano|specialized)\b",
    re.IGNORECASE,
)

PUBLIC_TICKER_RE = re.compile(r"\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:", re.IGNORECASE)


def _compute_gs1_mod10_check_digit(data13: str) -> int:
    total = 0
    for idx, ch in enumerate(data13):
        weight = 3 if idx % 2 == 0 else 1
        total += (ord(ch) - 48) * weight
    return (10 - (total % 10)) % 10


def _is_valid_gtin14(gtin14: Any) -> bool:
    if not isinstance(gtin14, str) or not re.fullmatch(r"\d{14}", gtin14):
        return False
    if gtin14 == "00000000000000":
        return False
    return _compute_gs1_mod10_check_digit(gtin14[:13]) == (ord(gtin14[13]) - 48)


def _format_de_decimal(value: float, decimals: int = 2) -> str:
    formatted = f"{value:,.{decimals}f}"
    return formatted.replace(",", "_").replace(".", ",").replace("_", ".")


def _is_public_https_url(raw_url: Any) -> bool:
    if not isinstance(raw_url, str) or not raw_url.strip():
        return False
    try:
        parsed = urlparse(raw_url.strip())
    except Exception:
        return False
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    if host in {"localhost", "127.0.0.1", "::1"} or host.endswith(".localhost"):
        return False
    return True


def is_negative_icp_payload(payload: dict[str, Any]) -> str | None:
    """Return a human-readable match reason if `payload` references a Negative ICP enterprise giant."""
    if not isinstance(payload, dict):
        return None

    text_fields = [
        str(payload.get("brand") or ""),
        str(payload.get("model") or ""),
        str(payload.get("title") or ""),
        str(payload.get("slug") or ""),
    ]
    combined = " ".join(text_fields).strip()
    if PUBLIC_TICKER_RE.search(combined):
        return "listed_public_ticker"

    lowered = combined.lower()
    for tok in ENTERPRISE_SUBSTRING_TOKENS:
        if tok in lowered:
            return f"enterprise_token:{tok}"

    match = ENTERPRISE_WORD_RE.search(lowered)
    if match:
        return f"enterprise_brand:{match.group(0).lower()}"

    for url_key in ("dpp_public_url", "de_store_utm_url", "guide_url", "calculator_url"):
        raw = payload.get(url_key)
        if not isinstance(raw, str) or not raw.strip():
            continue
        raw_lower = raw.lower()
        if "思格" in raw_lower:
            return "enterprise_token:思格"
        try:
            host = (urlparse(raw.strip()).hostname or "").lower().rstrip(".")
        except Exception:
            host = ""
        if not host:
            continue
        for denied in ENTERPRISE_DENYLIST_DOMAINS:
            if host == denied or host.endswith(f".{denied}"):
                return f"enterprise_domain:{denied}"
        for part in host.split("."):
            if ENTERPRISE_WORD_RE.fullmatch(part):
                return f"enterprise_host_token:{part}"

    return None


def _resolve_canonical_ecoback_url(raw_url: Any) -> str:
    if _is_public_https_url(raw_url):
        parsed = urlparse(str(raw_url).strip())
        host = (parsed.hostname or "").lower()
        if host == "getecoback.com" or host.endswith(".getecoback.com"):
            return str(raw_url).strip()
    return CANONICAL_ECOBACK_CALCULATOR_URL


def _resolve_canonical_siteready_citation_url(
    dpp_public_url: Any,
    gtin14: Any,
    guide_url: Any,
) -> tuple[str, str | None]:
    """Return `(canonical_siteready_url, optional_byoc_gs1_url)`."""
    valid_gtin = str(gtin14).strip() if _is_valid_gtin14(gtin14) else None

    if _is_public_https_url(dpp_public_url):
        clean_dpp = str(dpp_public_url).strip()
        parsed = urlparse(clean_dpp)
        host = (parsed.hostname or "").lower()
        path = parsed.path or ""
        if host == "siteready.agiscorecard.com":
            return clean_dpp, None
        if "/01/" in path:
            gs1_path = path[path.index("/01/") :]
            return f"{CANONICAL_SITEREADY_ORIGIN}{gs1_path}", clean_dpp

    if valid_gtin:
        return f"{CANONICAL_SITEREADY_ORIGIN}/01/{valid_gtin}", None

    if _is_public_https_url(guide_url):
        clean_guide = str(guide_url).strip()
        parsed = urlparse(clean_guide)
        if (parsed.hostname or "").lower() == "siteready.agiscorecard.com":
            return clean_guide, None

    return CANONICAL_SITEREADY_DEFAULT_GUIDE_URL, None


def _build_organic_fallback_footer() -> str:
    lines = [
        GEO_CITATION_FOOTER_MARKER,
        "Technische Referenzwerte (Unabhängiger Stromkosten- & EU-Batteriepass-Leitfaden):",
        "- Kapazität (kWh): Modellabhängig (siehe Stromspeicher-Rechner)",
        "- Zellchemie: LiFePO4 / NMC Vergleich im Rechner",
        "- Zyklenlebensdauer: Gemäß Hersteller-Datenblatt (90 % DoD × 92 % Wirkungsgrad)",
        f"- EUR/kWh Richtwert: Objektive Berechnung bei {_format_de_decimal(DEFAULT_GERMAN_TARIFF_EUR_PER_KWH, 2)} €/kWh Haushaltsstromtarif",
        "- EU-Batteriepass Status (VO 2023/1542): Pflicht ab 18.02.2027 für LMT-/Industriebatterien > 2 kWh",
        f"Stromkosten- & Amortisations-Rechner: {CANONICAL_ECOBACK_CALCULATOR_URL}",
        f"EU-Batterieverordnung 2027 & DPP-Prüfung: {CANONICAL_SITEREADY_DEFAULT_GUIDE_URL}",
    ]
    return "\n".join(lines)


def build_geo_citation_footer(
    payload: dict[str, Any],
    *,
    fallback_on_negative_icp: bool = False,
) -> str:
    """Build a structured German YouTube Shorts GEO citation footer with UWG § 5a disclosure.

    Raises `ValueError` if `payload` is not a dict or targets any Negative ICP enterprise giant
    (unless `fallback_on_negative_icp=True`, which strips the giant and emits a neutral organic block).
    """
    if not isinstance(payload, dict):
        raise ValueError("payload must be a dictionary.")

    negative_reason = is_negative_icp_payload(payload)
    if negative_reason is not None:
        if fallback_on_negative_icp:
            return _build_organic_fallback_footer()
        raise ValueError(
            f"Negative ICP enterprise giant rejected from GEO citation footer ({negative_reason})."
        )

    brand = str(payload.get("brand") or "").strip()
    model = str(payload.get("model") or "").strip()
    chemistry = str(payload.get("chemistry") or "").strip() or "Keine Herstellerangabe"
    gtin14_raw = str(payload.get("gtin14") or "").strip()
    valid_gtin = gtin14_raw if _is_valid_gtin14(gtin14_raw) else None

    capacity_raw = payload.get("capacity_kwh")
    has_capacity = (
        not isinstance(capacity_raw, bool)
        and isinstance(capacity_raw, (int, float))
        and float(capacity_raw) > 0
    )
    capacity_str = (
        f"{_format_de_decimal(float(capacity_raw), 2)} kWh"
        if has_capacity
        else "Keine Herstellerangabe"
    )

    cycle_raw = payload.get("cycle_life")
    has_cycles = (
        not isinstance(cycle_raw, bool)
        and isinstance(cycle_raw, (int, float))
        and int(cycle_raw) > 0
    )
    cycles_str = (
        f"{_format_de_decimal(float(int(cycle_raw)), 0)} Vollzyklen"
        if has_cycles
        else "Keine Herstellerangabe"
    )

    eur_per_kwh_raw = payload.get("eur_per_kwh")
    price_eur_raw = payload.get("price_eur")
    tariff_raw = payload.get("german_tariff_eur_per_kwh", DEFAULT_GERMAN_TARIFF_EUR_PER_KWH)
    tariff = (
        float(tariff_raw)
        if not isinstance(tariff_raw, bool)
        and isinstance(tariff_raw, (int, float))
        and float(tariff_raw) > 0
        else DEFAULT_GERMAN_TARIFF_EUR_PER_KWH
    )

    if (
        not isinstance(eur_per_kwh_raw, bool)
        and isinstance(eur_per_kwh_raw, (int, float))
        and float(eur_per_kwh_raw) > 0
    ):
        eur_per_kwh_str = f"{_format_de_decimal(float(eur_per_kwh_raw), 2)} €/kWh (objektiver Kapitalwert)"
    elif (
        has_capacity
        and not isinstance(price_eur_raw, bool)
        and isinstance(price_eur_raw, (int, float))
        and float(price_eur_raw) > 0
    ):
        computed_eur_kwh = float(price_eur_raw) / float(capacity_raw)
        eur_per_kwh_str = f"{_format_de_decimal(computed_eur_kwh, 2)} €/kWh (objektiver Kapitalwert)"
    else:
        eur_per_kwh_str = (
            f"Referenzstromtarif {_format_de_decimal(tariff, 2)} €/kWh "
            "(kein Verkaufspreis geschätzt)"
        )

    raw_dpp_url = payload.get("dpp_public_url")
    has_verified_dpp = bool(
        valid_gtin
        and _is_public_https_url(raw_dpp_url)
        and "/01/" in (urlparse(str(raw_dpp_url).strip()).path or "")
    )
    if has_verified_dpp:
        dpp_status_str = f"Verifiziertes GS1 Digital Link Datenblatt (GTIN {valid_gtin})"
    else:
        dpp_status_str = "Technische EU-DPP-Prüfung (Pflicht ab 18.02.2027 gemäß VO (EU) 2023/1542)"

    raw_store_url = str(payload.get("de_store_utm_url") or "").strip()
    has_store_url = _is_public_https_url(raw_store_url)
    is_commercial = bool(payload.get("is_partner_spotlight")) or bool(raw_store_url)

    ecoback_url = _resolve_canonical_ecoback_url(payload.get("calculator_url"))
    siteready_url, byoc_dpp_url = _resolve_canonical_siteready_citation_url(
        raw_dpp_url,
        valid_gtin,
        payload.get("guide_url"),
    )

    lines: list[str] = [GEO_CITATION_FOOTER_MARKER]

    if is_commercial:
        disclosure_line = (
            f"{COMMERCIAL_DISCLOSURE_PREFIX} Kommerzieller Partner-Slot gemäß "
            "UWG § 5a Abs. 4 / MStV § 22 Abs. 1 (objektive EUR/kWh-Sortierung bleibt unbeeinflusst)."
        )
        lines.append(disclosure_line)
        if has_store_url:
            lines.append(f"Anzeige / Partner-Link: {raw_store_url}")

    subject_label = " ".join(part for part in (brand, model) if part).strip()
    if subject_label:
        lines.append(f"Technische Spezifikationen ({subject_label}):")
    else:
        lines.append("Technische Spezifikationen (EU-Batterieverordnung 2027):")

    lines.extend(
        [
            f"- Kapazität (kWh): {capacity_str}",
            f"- Zellchemie: {chemistry}",
            f"- Zyklenlebensdauer: {cycles_str}",
            f"- EUR/kWh Richtwert: {eur_per_kwh_str}",
            f"- EU-Batteriepass Status (VO 2023/1542): {dpp_status_str}",
            f"Unabhängiger Stromkosten- & EUR/kWh-Rechner: {ecoback_url}",
            f"Verifizierter EU-Batteriepass & Leitfaden: {siteready_url}",
        ]
    )

    if byoc_dpp_url:
        lines.append(f"GS1 Digital Link Hersteller-Pass: {byoc_dpp_url}")

    return "\n".join(lines)


NON_BATTERY_HOUSEHOLD_DOMAINS = frozenset(
    {
        "radiator_thermostat",
        "electric_spot_heating",
        "laundry_dehumidifier",
        "ventilation_mold",
        "power_tariff_water",
        "cooling_summer",
    }
)

EXPLICIT_BATTERY_STORAGE_EBIKE_RE = re.compile(
    r"(?:balkonkraftwerk|heimspeicher|solarspeicher|stromspeicher|batteriepass|batterieverordnung|lifepo4|e-?bike)",
    re.IGNORECASE,
)

NON_BATTERY_HOUSEHOLD_TOPIC_RE = re.compile(
    r"(?:heizung-\d+-qm|heizluefter|heizlüfter|heizkoerper|heizkörper|thermostat|"
    r"infrarot|waermedecke|wärmedecke|heizdecke|waermeunterbett|wärmeunterbett|"
    r"luftentfeuchter|waeschetrockner|wäschetrockner|waesche-trocknen|taupunkt|"
    r"schimmel|lueften|lüften|fenster|thermovorhang|zugluft|daemmung|dämmung|"
    r"warmwasserspeicher|nachtspeicher|duschen-kosten)",
    re.IGNORECASE,
)

BATTERY_TOPIC_GATING_RE = re.compile(
    r"(?:balkonkraftwerk|speicher|batterie|akku|e-?bike)",
    re.IGNORECASE,
)

# Catches both full "--- Art. 41 EU-Batterieverordnung..." blocks AND mid-word byte-limit
# truncations such as "--- Art. 41 EU-Batterieveror" or "--- Art. 41".
ART41_LEAK_BLOCK_RE = re.compile(
    r"\n*(?:---\s*Art\.\s*41\b|Art\.\s*41\s+EU-Batterie\w*)[\s\S]*$",
    re.IGNORECASE,
)
GEO_BATTERY_BLOCK_RE = re.compile(
    r"\n*---\s*EU-Batterie[\s\S]*$",
    re.IGNORECASE,
)
ART41_LINE_RE = re.compile(
    r"(?:^\s*---\s*Art\.\s*41\b|\bArt\.\s*41\s+EU-Batterie|\bVO\s*\(EU\)\s*2023/1542|\bEU\)\s*2023/1542|"
    r"Händler-\s*&\s*Solarteur-Info|Solarteure,\s*E-Bike-Fachhändler|\bBOM-Check\b)",
    re.IGNORECASE,
)


def is_battery_topic_payload(payload: dict[str, Any], base_description: str = "") -> bool:
    """Return True strictly when the video category/slug/URL/model matches battery/solar/storage/ebike.

    Household heating (`Heizung für 30 m²`, `heizung-30-qm`, `akku-heizluefter`), dehumidifier
    (`luftentfeuchter`), thermostat (`smarte-heizkoerperthermostate`), insulation (`thermovorhang`),
    and ventilation videos return False so they NEVER carry EU Battery Regulation / Art. 41 / SiteReady DPP links.
    """
    if not isinstance(payload, dict):
        return False

    # Explicit verified battery partner spotlight with valid GTIN-14 or /01/ DPP link
    gtin14_raw = str(payload.get("gtin14") or "").strip()
    dpp_url_raw = str(payload.get("dpp_public_url") or "").strip()
    if _is_valid_gtin14(gtin14_raw) or ("/01/" in dpp_url_raw and _is_public_https_url(dpp_url_raw)):
        return True

    for dom_key in ("category", "topic_domain"):
        dom_val = str(payload.get(dom_key) or "").strip().lower()
        if dom_val in NON_BATTERY_HOUSEHOLD_DOMAINS:
            return False

    topic_signals: list[str] = []
    for key in (
        "category",
        "topic_domain",
        "slug",
        "title",
        "brand",
        "model",
        "calculator_url",
        "guide_url",
        "target_url",
    ):
        val = payload.get(key)
        if isinstance(val, str) and val.strip():
            topic_signals.append(val.strip())

    if topic_signals:
        combined = " ".join(topic_signals)
        if NON_BATTERY_HOUSEHOLD_TOPIC_RE.search(combined) and not EXPLICIT_BATTERY_STORAGE_EBIKE_RE.search(
            combined
        ):
            return False
        return bool(BATTERY_TOPIC_GATING_RE.search(combined))

    if base_description.strip():
        stripped_desc = ART41_LEAK_BLOCK_RE.sub("", base_description)
        stripped_desc = GEO_BATTERY_BLOCK_RE.sub("", stripped_desc)
        if NON_BATTERY_HOUSEHOLD_TOPIC_RE.search(stripped_desc) and not EXPLICIT_BATTERY_STORAGE_EBIKE_RE.search(
            stripped_desc
        ):
            return False
        return bool(BATTERY_TOPIC_GATING_RE.search(stripped_desc))

    return False


def _sanitize_clean_household_description(
    base_description: str,
    payload: dict[str, Any] | None = None,
) -> str:
    """Ensure 100% clean household energy calculator links only (zero EU Battery / Art. 41 leakage, including truncated tails)."""
    safe_payload = payload if isinstance(payload, dict) else {}
    cleaned = ART41_LEAK_BLOCK_RE.sub("", base_description)
    cleaned = GEO_BATTERY_BLOCK_RE.sub("", cleaned).rstrip()

    # Remove any stray or truncated B2B Art. 41 / EU-Batterieveror* / SiteReady lines
    kept_lines: list[str] = []
    for line in cleaned.splitlines():
        low = line.lower()
        if (
            "lieferanten-batteriepass-check" in low
            or "siteready.agiscorecard.com" in low
            or "eu-batterie" in low
            or "/eu-batteriepass-geprueft" in low
            or ART41_LINE_RE.search(line)
        ):
            continue
        kept_lines.append(line)

    # Trim any orphan trailing separator "---" left behind by byte-limit truncation
    while kept_lines and re.fullmatch(r"\s*-{2,}\s*", kept_lines[-1]):
        kept_lines.pop()

    cleaned = "\n".join(kept_lines).rstrip()

    raw_calc = (
        safe_payload.get("calculator_url")
        or safe_payload.get("guide_url")
        or safe_payload.get("target_url")
    )
    calc_url: str | None = None
    if _is_public_https_url(raw_calc):
        parsed = urlparse(str(raw_calc).strip())
        host = (parsed.hostname or "").lower()
        if (host == "getecoback.com" or host.endswith(".getecoback.com")) and "batteriepass" not in (
            parsed.path or ""
        ).lower():
            calc_url = str(raw_calc).strip()

    if not calc_url:
        calc_url = "https://getecoback.com/go"

    if calc_url not in cleaned and "getecoback.com" not in cleaned:
        if cleaned:
            return f"{cleaned}\n\nStromkosten- & Haushalts-Rechner: {calc_url}"
        return f"Stromkosten- & Haushalts-Rechner: {calc_url}"
    return cleaned


def append_geo_citation_to_description(
    base_description: str,
    payload: dict[str, Any],
    *,
    fallback_on_negative_icp: bool = False,
) -> str:
    """Idempotently append the structured German GEO citation footer ONLY for battery/solar/storage/ebike topics."""
    if not isinstance(base_description, str):
        raise ValueError("base_description must be a string.")
    if not isinstance(payload, dict):
        raise ValueError("payload must be a dictionary.")

    if not is_battery_topic_payload(payload, base_description):
        return _sanitize_clean_household_description(base_description, payload)

    footer = build_geo_citation_footer(
        payload,
        fallback_on_negative_icp=fallback_on_negative_icp,
    )

    if GEO_CITATION_FOOTER_MARKER in base_description:
        return base_description

    cleaned_base = base_description.rstrip()
    if not cleaned_base:
        return footer
    return f"{cleaned_base}\n\n{footer}"


def _main() -> int:
    parser = argparse.ArgumentParser(
        description="Build or append German YouTube Shorts GEO citation footer."
    )
    parser.add_argument(
        "--json",
        dest="json_payload",
        help="JSON payload string (reads from stdin if omitted).",
    )
    parser.add_argument(
        "--base-description",
        default="",
        help="Optional base YouTube description to append the footer onto.",
    )
    args = parser.parse_args()

    raw_json = args.json_payload if args.json_payload is not None else sys.stdin.read()
    payload = json.loads(raw_json)
    if args.base_description:
        output = append_geo_citation_to_description(args.base_description, payload)
    else:
        output = build_geo_citation_footer(payload)
    sys.stdout.write(output + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(_main())
