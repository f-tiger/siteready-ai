"""B2B Art. 41 EU Battery Regulation Dealer & Solar Installer Hook Rotator for @ecobackde Shorts.

Rotates every Nth organic `@ecobackde` YouTube Short (`cadence` bounded `[2..5]`, default `3`) to an
objective German regulatory alert on EU Battery Regulation (EU) 2023/1542 Article 41 distributor,
solar installer, and E-bike dealer verification duties effective 18 February 2027.

Editorial & Legal Invariants:
1. Partner Spotlight Non-Collision: NEVER fires on a commercial `"Anzeige"` partner spotlight slot
   (`is_partner_slot=True` always yields `False`).
2. Bounded Cadence: `clamp_b2b_shorts_cadence` strictly clamps any cadence input to `[2..5]`.
3. Zero Marketplace Affiliate Links: Contains zero third-party retail or marketplace tracking parameters.
4. Hard Negative ICP Enterprise Guard: Rejects Tier-1 / listed hardware enterprise origins and never
   mentions enterprise brands in generated scripts, headlines, or pinned comments.
"""
from __future__ import annotations

import re
from typing import Any
from urllib.parse import urlparse

DEFAULT_B2B_SHORTS_CADENCE = 3
MIN_B2B_SHORTS_CADENCE = 2
MAX_B2B_SHORTS_CADENCE = 5

CANONICAL_SITEREADY_BASE_URL = "https://siteready.agiscorecard.com"
CANONICAL_ECOBACK_BASE_URL = "https://getecoback.com"
B2B_DEALER_CHECK_PATH = "/de/lieferanten-batteriepass-check"
B2B_SHORTS_UTM_QUERY = (
    "utm_source=youtube_shorts&utm_medium=pinned_comment&utm_campaign=ecobackde_b2b_art41"
)

_ENTERPRISE_DENYLIST_DOMAINS = frozenset(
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
        "sunsharetek.com",
        "sunsharetek.de",
        "sunsharetek.eu",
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

_B2B_HOOK_VARIANTS: tuple[dict[str, str], ...] = (
    {
        "variant_id": "art41_solarteur_heimspeicher_2027",
        "hook_headline_de": (
            "Pflicht ab 18.02.2027: Art. 41 EU-Batteriepass-Kontrolle für Solarteure & Heimspeicher >2 kWh"
        ),
        "overlay_badge_de": "Art. 41 Händler-Prüfpflicht 2027",
        "spoken_script_de": (
            "Wichtiger Hinweis für deutsche Solarteure und Speicher-Großhändler: Ab dem 18. Februar 2027 "
            "dürfen Sie stationäre Heimspeicher über zwei Kilowattstunden nach Artikel 41 der "
            "EU-Batterieverordnung nur noch vertreiben, wenn ein optisch lesbarer GS1-QR-Code nach "
            "Artikel 13 Absatz 6 und ein digitaler Batteriepass nach Artikel 77 vorliegen. "
            "Prüfen Sie bis zu zehn Lieferanten vor Ihrer Container-Bestellung kostenlos über den Link im Kommentar."
        ),
    },
    {
        "variant_id": "art41_ebike_lmt_fachhandel_2027",
        "hook_headline_de": (
            "E-Bike-Händler aufgepasst: LMT-Akku Verkaufsverbot ohne Art. 77 EU-Batteriepass ab Februar 2027"
        ),
        "overlay_badge_de": "LMT E-Bike Art. 41 BOM-Check",
        "spoken_script_de": (
            "Für E-Bike-Fachhändler und LMT-Importeure greift am 18. Februar 2027 die strenge "
            "Händler-Prüfpflicht nach Artikel 41 der Verordnung EU 2023/1542: Fehlt beim Hersteller der "
            "CMYK-echte GS1-QR-Code oder der cookie-freie digitale Batteriepass nach Anhang XIII, drohen "
            "Zollstopps und Verkaufsverbote. Testen Sie Ihre E-Bike-Lieferantenliste in 30 Sekunden kostenlos."
        ),
    },
    {
        "variant_id": "art41_importeur_po_rider_bfsg_2027",
        "hook_headline_de": (
            "2027 Container-Bestellung absichern: Art. 41 EU-Batterieverordnung & § 14 BFSG Lieferanten-Check"
        ),
        "overlay_badge_de": "Importeur PO-Check (1–10 Marken)",
        "spoken_script_de": (
            "Bevor Sie als EU-Importeur oder Fachhändler neue Batterie-Kontingente für 2027 bestellen: "
            "Artikel 41 der EU-Batterieverordnung und Paragraph 14 BFSG machen die Vorabprüfung von "
            "QR-Kennzeichnung, digitalem Batteriepass und Barrierefreiheit zur Händlerpflicht. "
            "Unser kostenloser Stücklisten-Check liefert sofort einen einseitigen PDF-Bestellzusatz für Ihr Werk."
        ),
    },
)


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

BATTERY_SOLAR_STORAGE_EBIKE_TOPIC_RE = re.compile(
    r"(?:balkonkraftwerk|speicher|batterie|akku|e-?bike)",
    re.IGNORECASE,
)


def is_battery_solar_storage_ebike_topic(*signals: Any) -> bool:
    """Return True strictly when category/slug/url explicitly matches battery/solar/storage/ebike."""
    cleaned_signals = [
        str(sig).strip() for sig in signals if sig is not None and str(sig).strip()
    ]
    if not cleaned_signals:
        return False
    for sig in cleaned_signals:
        if sig.lower() in NON_BATTERY_HOUSEHOLD_DOMAINS:
            return False
    combined = " ".join(cleaned_signals)
    if NON_BATTERY_HOUSEHOLD_TOPIC_RE.search(combined) and not EXPLICIT_BATTERY_STORAGE_EBIKE_RE.search(
        combined
    ):
        return False
    return bool(BATTERY_SOLAR_STORAGE_EBIKE_TOPIC_RE.search(combined))


def clamp_b2b_shorts_cadence(cadence: Any) -> int:
    """Clamp B2B dealer Short rotation cadence strictly into `[2..5]` (default `3`)."""
    if cadence is None or isinstance(cadence, bool):
        return DEFAULT_B2B_SHORTS_CADENCE
    try:
        parsed = int(cadence)
    except (TypeError, ValueError):
        return DEFAULT_B2B_SHORTS_CADENCE
    if parsed < MIN_B2B_SHORTS_CADENCE:
        return MIN_B2B_SHORTS_CADENCE
    if parsed > MAX_B2B_SHORTS_CADENCE:
        return MAX_B2B_SHORTS_CADENCE
    return parsed


def should_run_b2b_dealer_short(
    run_index: int,
    cadence: int = DEFAULT_B2B_SHORTS_CADENCE,
    *,
    is_partner_slot: bool = False,
    category: str | None = None,
    slug_or_url: str | None = None,
) -> bool:
    """Return True every Nth run (`cadence` clamped to `[2..5]`) ONLY on battery/solar/storage/ebike topics."""
    if bool(is_partner_slot):
        return False
    if isinstance(run_index, bool) or not isinstance(run_index, int):
        raise ValueError("run_index must be an integer.")
    if category is not None or slug_or_url is not None:
        if not is_battery_solar_storage_ebike_topic(category, slug_or_url):
            return False
    if run_index <= 0:
        return False
    effective_cadence = clamp_b2b_shorts_cadence(cadence)
    return (run_index % effective_cadence) == 0


def _normalize_and_validate_base_url(base_url: str) -> str:
    if not isinstance(base_url, str) or not base_url.strip():
        raise ValueError("base_url must be a non-empty HTTPS URL.")
    cleaned = base_url.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise ValueError("base_url must use https:// with a valid public hostname.")
    host = parsed.hostname.lower()
    if host in {"localhost", "127.0.0.1", "::1"} or host.endswith(".localhost"):
        raise ValueError("base_url must not target localhost or loopback addresses.")
    if re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", host):
        raise ValueError("base_url must not use a raw IPv4 literal.")
    for denied in _ENTERPRISE_DENYLIST_DOMAINS:
        if host == denied or host.endswith(f".{denied}"):
            raise ValueError(f"base_url domain '{host}' is blocked by Negative ICP governance.")
    return f"https://{parsed.netloc}"


def build_b2b_dealer_short_payload(
    run_index: int,
    *,
    base_url: str = CANONICAL_SITEREADY_BASE_URL,
    category: str | None = None,
    slug_or_url: str | None = None,
) -> dict[str, Any]:
    """Build deterministic German Art. 41 dealer/installer Short metadata & UTM-tagged pinned comment."""
    if isinstance(run_index, bool) or not isinstance(run_index, int) or run_index < 0:
        raise ValueError("run_index must be a non-negative integer.")
    if category is not None or slug_or_url is not None:
        if not is_battery_solar_storage_ebike_topic(category, slug_or_url):
            raise ValueError(
                "Cross-topic B2B Art. 41 battery footer is strictly blocked for non-battery household videos."
            )

    clean_base = _normalize_and_validate_base_url(base_url)
    target_url = f"{clean_base}{B2B_DEALER_CHECK_PATH}?{B2B_SHORTS_UTM_QUERY}"

    variant_idx = (run_index if run_index == 0 else max(0, run_index - 1)) % len(_B2B_HOOK_VARIANTS)
    variant = _B2B_HOOK_VARIANTS[variant_idx]

    pinned_comment = (
        "Für Solarteure, E-Bike-Händler & Importeure — Kostenloser Art. 41 EU-Batteriepass "
        "Lieferanten-BOM-Check (1–10 Marken ohne Login prüfen, inkl. PO-Bestellzusatz PDF): "
        f"{target_url}"
    )

    description_block_de = "\n".join(
        [
            "--- Art. 41 EU-Batterieverordnung (EU) 2023/1542 Händler- & Solarteur-Info ---",
            "• Stichtag: 18.02.2027 (Art. 13 Abs. 6 GS1-QR, Art. 77 Batteriepass, § 14 BFSG)",
            "• Zielgruppe: Solarteure, E-Bike-Fachhändler (LMT), Großhändler & EU-Importeure",
            f"• Kostenloser 1–10 Marken BOM-Check: {target_url}",
            f"• Objektiver Heimspeicher-Rechner: {CANONICAL_ECOBACK_BASE_URL}/eu-batteriepass-geprueft",
        ]
    )

    return {
        "slot_type": "B2B_DEALER_ART41_HOOK",
        "is_commercial_ad": False,
        "run_index": run_index,
        "variant_id": variant["variant_id"],
        "language": "de",
        "regulation": "Verordnung (EU) 2023/1542 Art. 41, Art. 13 Abs. 6, Art. 77 & § 14 BFSG",
        "effective_date": "2027-02-18",
        "hook_headline_de": variant["hook_headline_de"],
        "overlay_badge_de": variant["overlay_badge_de"],
        "spoken_script_de": variant["spoken_script_de"],
        "target_url": target_url,
        "pinned_comment": pinned_comment,
        "description_block_de": description_block_de,
    }
