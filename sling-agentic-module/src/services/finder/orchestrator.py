"""End-to-end /finder/recommend orchestration — v3 (2026-05-28).

Two-phase ranking per docs/finder/v0-ranking-spec.md:

  Phase A — Layer 1 hard-constraint Mongo filter. Survivors only.
            If 0 survivors, walk the relaxation hierarchy:
              budget +50% → seating +mixed → group ±2 → specialty broaden
            Area is NEVER relaxed.

  Phase B — Layer 2 trust + Layer 3 Indian-context scoring among survivors.
            If the top score can't clear the strict-mode floor, return
            a clean no_match with alternatives.

  Response — always carries `near_miss` (3 honourable mentions) and
             `relaxed` (which constraints were dropped).
"""
import asyncio
import logging
import os
import re
from typing import Any

from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase

from src.models.finder import (
    BookingUrls, NearMissCandidate, NoMatchPayload, RecommendRequest,
    RecommendResponse, RestaurantOut, StructuredQuery,
)
from src.services.finder.card_enrich import why_line, diverse_alternates, card_stamps
from src.services.finder.photos import hosted_or_raw_photos
from src.services.finder.confidence import (
    explain_no_match,
    has_acceptable_match,
    has_strict_signal,
)
from src.services.finder.explainer import explain
from src.services.finder.query_understanding import understand
from src.services.finder.scoring import (
    reset_first_party_cache, score_candidates, prefetch_first_party,
    prefetch_first_party_mongo,
)
from src.services.finder.dietary_gate import _dietary_clause, dietary_confirm
from src.services.finder.allergen_gate import _allergen_clause, allergen_confirm

import os as _os


def _pick_scorer():
    """Flag-select the ranking core. v1 stays default; FINDER_RANKING_V2=1 → v2."""
    if _os.environ.get("FINDER_RANKING_V2") == "1":
        from src.services.finder.ranking.score_v2 import score_candidates_v2
        return score_candidates_v2
    return score_candidates


log = logging.getLogger("finder.orchestrator")


async def _normalize_area(area):
    """Plan 6 L2 — resolve a typed area against the catalog (alias/typo) so 'bkc'
    / 'andehri' land on a real area. Unknown/ambiguous → returned unchanged so we
    never silently rewrite to the wrong place (Layer 3 asks to disambiguate)."""
    if not area:
        return area
    from src.services.finder import locations as _locations
    try:
        r = _locations.resolve_location(area, await _locations.known_areas())
    except Exception:
        return area
    return r["area"] if r.get("status") == "resolved" else area

_mongo_client: AsyncIOMotorClient | None = None


def _db():
    global _mongo_client
    if _mongo_client is None:
        # Use the shared settings (pydantic loads .env); reading os.environ
        # directly silently fell back to localhost:27017 and forcing TLS on it
        # hung every request. Mirror config/database.init_mongodb's TLS handling.
        from src.config.settings import settings

        kwargs = {"serverSelectionTimeoutMS": 5000}
        if getattr(settings, "mongodb_tls_skip_verify", False):
            kwargs["tlsAllowInvalidCertificates"] = True
        _mongo_client = AsyncIOMotorClient(settings.mongodb_uri, **kwargs)
    return _mongo_client.get_default_database()


# A2.3 — city-wide sentinels. When the parser captures one of these AS the
# area, it means "search all of Mumbai", not a specific neighbourhood. Note
# "navi mumbai"/"thane"/etc. are real regions and deliberately NOT here.
_CITY_WIDE_SENTINELS = {
    "mumbai", "bombay", "mumbai city", "bombay city",
    "all over mumbai", "across mumbai", "all of mumbai", "whole of mumbai",
    "anywhere in mumbai", "anywhere", "mmr",
}


def _clean_phone_for_tel(phone: str | None) -> str | None:
    """Convert a free-form phone string to a tel:-compatible value.

    Strips spaces, dashes, parens; keeps + and digits. Returns None for
    empty or junk input (length < 7 after cleaning).
    """
    if not phone or not isinstance(phone, str):
        return None
    cleaned = "".join(c for c in phone if c.isdigit() or c == "+")
    if len(cleaned) < 7:
        return None
    return cleaned


def _booking_urls(doc: dict) -> BookingUrls:
    """Build all action-sheet URLs from a doc's source data.

    Computed at query time — no Mongo backfill needed for the search-fallback
    URLs. The PWA renders each button only if the corresponding field is set.

    Direct URLs (high quality, ~10% coverage): zomato (from scrape)
    Search-fallback URLs (always present): zomato_search, eazydiner_search
    Coords-dependent: directions, google_maps
    Phone-dependent: tel
    """
    from urllib.parse import quote_plus

    sources = doc.get("sources") or {}
    google = sources.get("google") or {}
    zomato = sources.get("zomato") or {}
    eazydiner = sources.get("eazydiner") or {}

    name = doc.get("name", "")
    area = doc.get("area", "")
    finder_slug = doc.get("finderSlug", "")

    # ── Tap-to-call ────────────────────────────────────────────────
    tel = None
    phone_clean = _clean_phone_for_tel(google.get("phone"))
    if phone_clean:
        tel = f"tel:{phone_clean}"

    # ── Google Maps directions + plain place link ──────────────────
    directions = None
    google_maps = None
    geo = doc.get("geo") or {}
    coords = geo.get("coordinates") if isinstance(geo, dict) else None
    place_id = google.get("placeId")
    if coords and len(coords) == 2:
        lng, lat = coords
        # Directions deep link — opens Google Maps Navigation
        directions = f"https://www.google.com/maps/dir/?api=1&destination={lat},{lng}"
        if place_id:
            directions += f"&destination_place_id={place_id}"
        # Plain place link (for "view on map" type CTA)
        google_maps = f"https://www.google.com/maps/search/?api=1&query={lat},{lng}"
        if place_id:
            google_maps += f"&query_place_id={place_id}"
    elif place_id:
        # No coords but have placeId — search-by-placeId still works
        directions = f"https://www.google.com/maps/place/?q=place_id:{place_id}"
        google_maps = directions

    # ── Zomato direct (when scrape captured it) ────────────────────
    zomato_url = None
    z_rel = zomato.get("url")
    if z_rel:
        # Zomato's JSON-LD parser stored a relative path like
        # /mumbai/anant-ashram-1-vile-parle-west/info — prepend domain.
        zomato_url = f"https://www.zomato.com{z_rel}" if z_rel.startswith("/") else z_rel

    # ── EazyDiner direct (when match_eazydiner.py matched a page) ──
    eazydiner_url = None
    ed_rel = eazydiner.get("url")
    if ed_rel:
        eazydiner_url = (
            f"https://www.eazydiner.com{ed_rel}" if ed_rel.startswith("/") else ed_rel
        )

    # ── The place's own website (menu / booking) ───────────────────
    # The high-value universal link for the ~90% with no direct Zomato page.
    # Replaces the old confusing "Book on Zomato" search-redirect.
    website = None
    site = (google.get("website") or "").strip()
    if site.startswith("http"):
        website = site

    # ── Ground-truth order/reserve/menu links (Google `about` panel) ──
    # Captured by dedup into sources.google.{orderOnline,reservationLinks,menuLink}
    # (commits 4e7f011, e3a77dd). These supersede the website fallback for the
    # corresponding action; website stays as a fallback. None when absent → PWA hides.
    order_online = (google.get("orderOnline") or [None])[0]
    reserve = (google.get("reservationLinks") or [None])[0]
    menu = google.get("menuLink") or None

    # NOTE (2026-06-02): the Zomato/EazyDiner *search* fallbacks are GONE — they
    # dropped users on a search-results PAGE (bad UX). Places without a direct
    # Zomato/EazyDiner page now use Call + Directions + exact Google Maps + Website.
    # Real Zomato deep-links are a separate A1.2 backfill.
    zomato_search = None
    eazydiner_search = None

    # ── WhatsApp share — pre-filled with our finder deep link ──────
    whatsapp_share = None
    if name and finder_slug:
        # Cleaner to use a generic restrobomb.com/r/<slug> URL; the PWA can
        # also generate this on the client. Server-side version here is the
        # canonical one used in vibe-card share text.
        msg = quote_plus(
            f"Check this out on Restrobomb Finder: {name} ({area}) — "
            f"https://finder.restrobomb.com/r/{finder_slug}"
        )
        whatsapp_share = f"https://wa.me/?text={msg}"

    return BookingUrls(
        tel=tel,
        directions=directions,
        google_maps=google_maps,
        website=website,
        zomato=zomato_url,
        eazydiner=eazydiner_url,
        order_online=order_online,
        reserve=reserve,
        menu=menu,
        whatsapp_share=whatsapp_share,
        zomato_search=zomato_search,        # deprecated — always None now
        eazydiner_search=eazydiner_search,  # deprecated — always None now
    )


_TIER_TO_BAND = {"value": "value", "mid": "mid", "premium": "premium", "luxury": "premium"}

# Hero diversity — a broad query ("something in bandra") should NOT show the
# identical #1 to everyone, every time (the head place hogs traffic + feels
# stale). The hero rotates among the top NEAR-EQUAL matches, seeded by device +
# day: varied across people, fresh daily, stable within a device-day session. A
# query with one clear winner has a band of 1 → fully deterministic (no rotation).
DIVERSITY_BAND_FRAC = 0.62   # within ~40% of the top score (a high-volume leader
                             # runs away on review count alone — keep the band wide
                             # enough that comparably-excellent places still rotate)
DIVERSITY_BAND_MAX = 4
DIVERSITY_BAND_MAX_VAGUE = 7
DIVERSITY_BAND_FRAC_VAGUE = 0.55
GEM_ROTATE_N = 4  # vague-query gem rotation pool size
# Whole-city "areas" that should defer to the diner's precise coords when present.
_BROAD_CITY_AREAS = {"mumbai", "bombay", "navi mumbai", "mumbai mumbai", "mmr"}

# Tokens the parser can mistake for an area but which are NEVER one — "near me"
# fragments and their Hinglish equivalents. A junk area is catastrophic: its
# regex matches scraped area strings like "near Oriental College".
_JUNK_AREAS = {"near", "near me", "nearby", "me", "aas-paas", "aas paas", "paas",
               "yahan", "yaha", "idhar", "here"}

# v3 — specificity-aware rotation band (spec Task 7).
# DIVERSITY_BAND_FRAC (0.62) is the base (specificity=0.0 ≡ vibe-only query).
# At full specificity (named dish/cuisine, 1.0) the band tightens to 0.9,
# meaning rotation is restricted to candidates within 10% of the top score.
_ROTATION_BAND_MAX = 0.90   # band fraction at specificity=1.0


def rotation_band(specificity: float) -> float:
    """Return the near-equal band fraction for the given query specificity.

    Specificity interpretation (derived from parsed query fields, NOT a new
    parse axis — see _query_specificity() below):
      0.0 = vague (vibe-only, no food token)
      0.6 = category intent (cuisine_tokens but no named dish)
      1.0 = named dish / specialty cuisine

    Interpolates linearly from DIVERSITY_BAND_FRAC (at 0.0) to
    _ROTATION_BAND_MAX (at 1.0).

    When FINDER_RANKING_V3=0 the caller falls back to the existing
    constant DIVERSITY_BAND_FRAC — this function is not called at all.
    """
    s = max(0.0, min(1.0, specificity))
    return DIVERSITY_BAND_FRAC + s * (_ROTATION_BAND_MAX - DIVERSITY_BAND_FRAC)


def _query_specificity(q) -> float:
    """Derive specificity from existing parsed-query fields.

    No new parse logic added — we read what the parser already produces:
      - Named dish / specialty cuisine token  → 1.0  (hard specific ask)
      - Broad cuisine_tokens only             → 0.6  (category intent)
      - Vibe-only (none of the above)         → 0.0  (generic query)
    """
    if (getattr(q, "signature_dish_tokens", None)
            or getattr(q, "specialty_cuisine_token", None)):
        return 1.0
    if getattr(q, "cuisine_tokens", None):
        # A named cuisine ('seafood', 'chinese') is a specific ask — keep the
        # rotation band tight so the hero doesn't flicker among loosely-related
        # places (a sushi buffet creeping into a 'seafood' rotation).
        return 0.85
    return 0.0


def _diversity_band(ranked: list, floor_strict: bool, q=None) -> list:
    """The top near-equal, floor-passing matches the hero may rotate among.
    Vague queries (no primary axis) widen the band under FINDER_RANKING_V2 so a
    broad ask shows real variety instead of always the single top place.

    v3 (FINDER_RANKING_V3=1): band fraction narrows with query specificity via
    rotation_band(specificity) — a dish-specific ask keeps rotation tight so a
    genuinely-best match isn't swapped out for a weaker one."""
    top_score = ranked[0]["_score"]["score"]
    if top_score <= 0:
        return [ranked[0]]
    band_max, band_frac = DIVERSITY_BAND_MAX, DIVERSITY_BAND_FRAC
    if q is not None and _os.environ.get("FINDER_RANKING_V2") == "1":
        from src.services.finder.ranking.assemble import is_vague
        if is_vague(q):
            band_max, band_frac = DIVERSITY_BAND_MAX_VAGUE, DIVERSITY_BAND_FRAC_VAGUE
    # v3 — tighten the rotation band based on query specificity.
    if q is not None and _os.environ.get("FINDER_RANKING_V3") == "1":
        spec = _query_specificity(q)
        band_frac = rotation_band(spec)
    band: list = []
    for r in ranked[:band_max]:
        s = r["_score"]["score"]
        if s >= top_score * band_frac and has_acceptable_match(s, floor_strict):
            band.append(r)
        else:
            break  # ranked is sorted desc — once below the band, stop
    return band or [ranked[0]]


def _today_ist() -> str:
    from src.services.finder.open_hours import IST
    from datetime import datetime as _dt
    return _dt.now(IST).date().isoformat()


def _pick_hero_index(device_id, day_str: str, band_size: int) -> int:
    """Deterministic hero index within the band, seeded by device + day."""
    if band_size <= 1:
        return 0
    import hashlib
    key = f"{device_id or 'anon'}:{day_str}".encode()
    return int(hashlib.md5(key).hexdigest()[:8], 16) % band_size


def _hero_for_band(ranked: list, band_index: int, device_id, day: str, seed: int):
    """Plan 6 L1 — return (hero, band_of_5) for the requested result band.
    Band 0: the hero rotates among the co-equal hero tier (salted by `seed` so
    re-asking shuffles); the band is the best 5. Deeper bands: shown in rank
    order (no rotation), transparently labelled by the caller."""
    from src.services.finder.ranking.assemble import hero_tier, result_band
    band = result_band(ranked, band_index)
    if not band:
        band = ranked[:5]
    if band_index == 0:
        tier = hero_tier(ranked)
        hero = tier[_pick_hero_index(f"{device_id}:{seed}", day, len(tier))]
        band = [hero] + [d for d in band if d is not hero][:4]
        return hero, band
    return band[0], band


def _to_out(doc: dict, q=None) -> RestaurantOut:
    g = (doc.get("sources") or {}).get("google") or {}
    photo_urls = hosted_or_raw_photos(g)
    attrs = doc.get("attributes") or {}
    dishes = [d for d in (attrs.get("signature_dishes") or []) if isinstance(d, str) and d.strip()][:3]
    # Distance is computed in the scorer (score_one) and stashed on doc["_score"]
    # for ranked docs; surface it to the card, rounded to 1 decimal. None when the
    # query had no GPS (anonymous / area-only) or for un-scored docs.
    dkm = (doc.get("_score") or {}).get("distance_km")
    # Prefer the ENRICHED price (attributes.price_tier / price_per_head_inr) over
    # the sparse top-level Google fields, so once v7 enrichment runs the card +
    # budget logic reflect a real price. luxury collapses to premium (the card
    # band is 3-tier); falls back to the Google price_band when un-enriched.
    _tier = attrs.get("price_tier")
    _per = attrs.get("price_per_head_inr")
    from src.services.finder.name_clean import clean_display_name
    return RestaurantOut(
        slug=doc["finderSlug"],
        name=clean_display_name(doc["name"]),
        area=doc.get("area", ""),
        cuisines=doc.get("cuisines", []),
        priceBand=_TIER_TO_BAND.get(_tier) or doc["priceBand"],
        perHeadInr=_per if isinstance(_per, (int, float)) else doc.get("perHeadInr"),
        rating=g.get("rating"),
        reviewCount=g.get("reviewCount"),
        photoUrl=photo_urls[0] if photo_urls else None,
        bookingUrls=_booking_urls(doc),
        signatureDishes=dishes,
        whyLine=why_line(doc, q),
        reason=doc.get("_alt_reason"),
        distanceKm=round(dkm, 1) if isinstance(dkm, (int, float)) else None,
        stamps=card_stamps(doc),
    )


# ── Layer 1 — base filter + relaxation hierarchy ──────────────────────


# v3.1 — Common Indian area-name spelling variants. Google Maps tags
# inconsistently (Bhayander vs Bhayandar, Bandstand vs Band Stand). When a
# user types one variant, the regex below matches either form by inserting
# alternation at the ambiguous character class.
# Mumbai sub-localities that the catalog tags under a PARENT area. Searching the
# sub-locality by name otherwise returns a near-empty pool. Keys lowercased.
_SUBLOCALITY_PARENT: dict[str, str] = {
    "versova": "andheri west", "lokhandwala": "andheri west",
    "four bungalows": "andheri west", "seven bungalows": "andheri west",
    "yari road": "andheri west", "jp road": "andheri west",
    "marol": "andheri east", "chakala": "andheri east", "midc": "andheri east",
    "carter road": "bandra west", "bandstand": "bandra west",
    "pali hill": "bandra west", "pali naka": "bandra west",
    "linking road": "bandra west", "hill road": "bandra west",
    "hiranandani": "powai", "chandivali": "powai",
    "juhu tara": "juhu", "gulmohar": "juhu",
    "carmichael road": "tardeo", "nepean sea road": "malabar hill",
    "shivaji park": "dadar west", "matunga east": "matunga",
    "khar danda": "khar west", "khar": "khar west",
    "lower parel": "lower parel", "kamala mills": "lower parel",
    "thane west": "thane", "hiranandani estate": "thane",
    # Famous food streets the catalog tags under a parent area.
    "mohammed ali road": "bhendi bazaar", "mohammad ali road": "bhendi bazaar",
    "mohd ali road": "bhendi bazaar", "minara masjid": "bhendi bazaar",
    "khau galli": "vile parle", "carter rd": "bandra west",
    # Kandivali sub-localities (the catalog tags them under 'Kandivali West/East'
    # — 'Mahavir Nagar' alone has 2 docs vs Kandivali's 1100+). Mahavir Nagar is
    # our launch street, so this matters.
    "mahavir nagar": "kandivali west", "charkop": "kandivali west",
    "poisar": "kandivali west", "thakur village": "kandivali east",
    "thakur complex": "kandivali east", "lokhandwala kandivali": "kandivali east",
}


def _area_spelling_pattern(area: str) -> str:
    """Return a regex that matches common Indian-area spelling variants.

    Examples:
      'mira bhayander' → 'mira\\s+bhayand[ae]r' (matches both 'bhayander'
       and 'bhayandar' since Google Maps + community use both)
      'bandstand'      → 'band\\s*stand' (matches both 'Bandstand' and
       'Band Stand')

    Falls through to a literal regex-escaped string when no known variant
    rule applies.
    """
    import re as _re
    s = area.lower().strip()

    # Apply variant substitutions on the lowercased input, then re-escape.
    # v3.2c — expanded to cover the common Mumbai naming inconsistencies.
    SUBSTITUTIONS = [
        # Mira-Bhayander cluster (Google tags both spellings inconsistently)
        (r"bhayand[ae]r|mira\s+(bhayand[ae]r|road)", r"(?:bhayand[ae]r|mira(?:\s+road)?)"),
        # Bandra family
        (r"bandra\s*kurla|bkc", r"(?:bkc|bandra[\s-]+kurla(?:\s+complex)?|bandra\s+east)"),
        (r"bandstand|band\s+stand", r"band\s*stand"),
        (r"bandra\s+west|bandra\s+w\b|bandra-west", r"bandra[\s\-]*west"),
        (r"bandra\s+east|bandra\s+e\b|bandra-east", r"bandra[\s\-]*east"),
        # Khar family
        (r"khar\s*danda|khardanda", r"khar[\s-]*danda"),
        (r"khar\s+west|khar\s+w\b|khar-west", r"khar[\s\-]*west"),
        (r"khar\s+east|khar\s+e\b|khar-east", r"khar[\s\-]*east"),
        # Vile Parle / Parle
        (r"vile\s+parle|parle(?:\s+east|\s+west)?", r"vile\s+parle"),
        # Bandra/Andheri W/E common abbreviations
        (r"andheri\s+west|andheri\s+w\b|andheri-west", r"andheri[\s\-]*west"),
        (r"andheri\s+east|andheri\s+e\b|andheri-east", r"andheri[\s\-]*east"),
        (r"borivali|borivli", r"boriv[ai]li"),
        (r"goregaon|gorgaon|goregaoun", r"goreg[ao]on"),
        # Lower Parel / Worli / Mahalakshmi typo variants
        (r"mahalaxmi|mahalakshmi", r"mahala[xks]+hmi"),
        # Lower Parel and Parel are DISTINCT neighbourhoods — never widen one
        # into the other (audit M12). Most-specific first; bare "parel" anchors
        # to the start of the area field so it won't substring-match "Lower
        # Parel". Area is never relaxed, so this separation must hold.
        (r"lower\s+parel|\blp\b", r"lower\s+parel"),
        (r"^parel\b", r"^parel"),
        # Powai variants
        (r"powai|hiranandani", r"(?:powai|hiranandani)"),
        # Versova/Juhu/JVPD/Lokhandwala
        (r"jvpd|juhu", r"(?:jvpd|juhu)"),
        (r"lokhandwala|lokhand", r"lokhand(?:wala)?"),
        (r"versova|7\s+bungalows|four\s+bungalows", r"(?:versova|[47]\s+bungalows)"),
        # Navi Mumbai
        (r"navi\s+mumbai|new\s+mumbai", r"navi\s+mumbai"),
        # NB: bare "kopar" substring-matched "GhatKOPAR" — leaked Vashi/Sanpada/
        # Kharkopar (Navi Mumbai) into Ghatkopar. Anchor to Kopar Khairane.
        (r"vashi|sanpada|kopar\s*khairane", r"(?:vashi|sanpada|kopar\s*khairane)"),
        # Marine Lines / Drive / Fort family
        (r"marine\s+(lines|drive)|m\s*lines", r"marine\s+(?:lines|drive)"),
        # Kemps Corner / Walkeshwar variants
        (r"kemps?\s+corner", r"kemps?\s+corner"),
        (r"colaba|cuffe\s+parade", r"(?:colaba|cuffe\s+parade)"),
        # Landmark → area-cluster aliases. Famous food streets that aren't a
        # catalog "area" — map to the suburbs their restaurants actually live in.
        # (Mohammed Ali Road biryani/kebab places are tagged Kalbadevi/Mandvi/
        # Masjid Bandar/Umerkhadi/Bhendi Bazaar, never "Mohammed Ali Road".)
        (r"mohamm?[ae]d\s+ali|minara\s+masjid|bhendi\s+baz|null\s+baz",
         r"(?:kalbadevi|mandvi|masjid\s*bandar|umerkhadi|bhendi\s*baz|minara|null\s+baz|mumbai\s+central)"),
        (r"linking\s+road|hill\s+road", r"bandra"),
        (r"carter\s+road", r"bandra"),
    ]
    # If input has a known ambiguous variant, return the alt pattern. Otherwise,
    # escape literally so unrelated regex chars don't blow up.
    # DIRECTION GUARD: a substitution like 'borivali' drops the 'west' the diner
    # typed, so 'Borivali West' would also match 'Borivali East' (live bug
    # 2026-06-13). Re-append an explicit direction the replacement lost — but NOT
    # for cluster/landmark replacements (a '|'-alternation that maps to several
    # suburbs, e.g. mohammed ali -> kalbadevi|mandvi|...).
    _dir = _re.search(r"\b(west|east|north|south)\b", s)
    for trigger, replacement in SUBSTITUTIONS:
        if _re.search(trigger, s):
            if (_dir and _dir.group(1) not in replacement
                    and "|" not in replacement):
                return rf"{replacement}[\s\-]*{_dir.group(1)}"
            return replacement
    return _re.escape(area)


# Umbrella mapping for specialty cuisines (used for relax_specialty).
# TODO(v0-launch): expand from real specialty cluster analysis in Task 59.
SPECIALTY_UMBRELLA = {
    "malvani": ["malvani", "goan", "mangalorean", "coastal-indian"],
    "goan": ["goan", "malvani", "coastal-indian"],
    "mangalorean": ["mangalorean", "malvani", "coastal-indian"],
    "mughlai": ["mughlai", "awadhi", "lucknowi"],
    "awadhi": ["awadhi", "mughlai", "lucknowi"],
    "bohri": ["bohri", "mughlai"],
    "iranian-cafe": ["iranian-cafe", "parsi"],
    "parsi": ["parsi", "iranian-cafe"],
    "south-indian": ["south-indian", "chettinad", "hyderabadi"],
    "chettinad": ["chettinad", "south-indian"],
    "punjabi-dhaba": ["punjabi-dhaba", "north-indian"],
}


# Strong dessert/ice-cream intent words (NOT bare "cake"/"sweet"/"shake", which
# are ambiguous). When present, restrict candidates to dessert-cuisine venues.
_SWEET_INTENT_RE = re.compile(
    r"\b(?:dessert|ice[\s-]*cream|icecream|gelato|falooda|kulfi|sundae|"
    r"thick\s*shake|milk\s*shake|milkshake|frozen\s*yog[hu]rt|froyo|mithai)\b",
    re.IGNORECASE,
)
# Matches Google's verbose dessert cuisine tags (Ice cream shop, Dessert
# restaurant, Bakery, Cafe, etc.). Applied to the `cuisines` array, never the name.
_SWEET_CUISINE_REGEX = (
    r"ice[\s-]?cream|dessert|gelato|falooda|kulfi|bakery|cake|pastry|patisserie|"
    r"\bcafe\b|café|sweet|mithai|frozen|waffle|creamery|chocolate|confection"
)

# Non-food / non-restaurant Google category markers. gosom/Google scrapes
# occasionally tag a place whose category is clearly NOT an eatery (real estate,
# gyms, salons, shops, banks, etc.). These docs pass the coarse cuisine pre-filter
# and rank in food results — e.g. "Real Estate Builders & Construction Company"
# ("What's Up Mumbai") ranked #2 for a pasta query. Exclude them.
#
# DANGER: this regex must NEVER catch a legit food category. Notes on the
# carefully-bounded tokens below:
#   - `store$` (anchored suffix) NOT bare `store` — so "Sweet shop", "Ice cream
#     shop", "Coffee shop" stay (they end in "shop", not "store"), while
#     "Hardware store"/"Electronics store" are caught. ("Grocery store"/
#     "Supermarket" are deliberately non-food for a restaurant finder.)
#   - `company$` (anchored) — catches "...Construction Company" but not a
#     hypothetical "Company Bar" prefix.
#   - `\bpark\b` word-boundary so "sparkling"/"parking" inside a name can't trip it.
#   - `pharmac` covers pharmacy/pharmaceutical; `jewell` covers jewellery/jeweller.
# Legit food markers (restaurant, cafe, bar, bakery, sweet, ice cream, dhaba,
# mess, tiffin, hotel, food, mithai, …) are intentionally absent here.
_NON_FOOD_CATEGORY_REGEX = (
    r"real estate|builders|construction|gym|fitness|salon|spa|hospital|clinic|"
    r"pharmac|chemist|bank|atm|school|college|hostel|pg |society|tower|apartment|"
    r"residency|hardware|electronic|mobile|garment|boutique|jewell|optic|store$|"
    r"supermarket|grocery|petrol|automobile|car repair|service center|temple|"
    r"church|mosque|park\b|stadium|office|coworking|company$|"
    r"pilates|yoga|fitness|wedding venue|meeting planning|conference"
)
_NON_FOOD_CATEGORY_RE = re.compile(_NON_FOOD_CATEGORY_REGEX, re.IGNORECASE)

# Non-RESTAURANT food SERVICES — they sell food but you can't go EAT there
# (tiffin/dabba meal subscriptions, caterers). For "I want to eat <X>" a tiffin
# service is the wrong answer — e.g. "gujarati thali" returned "Desi Savory
# tiffin services". Dropped only when EVERY cuisine is one of these (so a real
# "Gujarati restaurant" that ALSO lists "Tiffin center" still stays).
_NON_RESTAURANT_SERVICE_RE = re.compile(
    # tiffin/dabba/caterer + event venues: a banquet hall / party lawn sells
    # food but you can't walk in for dinner (live bug 2026-06-11: "Shree Balaji
    # Banquet", cuisines=['Banquet hall'], served as a cozy-solo-dinner pick).
    # Python-backstop ONLY — combos like "Fun Dining & Banquets" keep their
    # real eatery cuisine and survive.
    r"tif+ins?|dabba|\bcater(?:er|ing)|banquet|party (?:service|hall|lawn)|"
    r"wedding|event venue|event planner|event management|event organi|marriage|"
    r"meal delivery|home delivery|food producer|food manufactur|cloud kitchen|"
    r"tiffin service", re.IGNORECASE
)


# Inherently pure-veg community cuisines/dishes — a query naming one (with no
# non-veg word) should never surface a meat/seafood place.
_VEG_IMPLIED_RE = re.compile(
    r"\b(gujarati|gujju|kathiyawadi|kathiawadi|marwari|rajasthani|udupi|udipi|"
    r"swaminarayan|sattvic|satvik|jain|brahmin|undhiyu|dhokla|fafda|khaman|"
    r"thepla|farsan|khichu|sev\s*usal|handvo)\b", re.IGNORECASE)
_NONVEG_WORD_RE = re.compile(
    r"\b(non[\s-]?veg|chicken|mutton|kebab|kabab|seafood|fish|prawn|crab|meat|"
    r"egg|beef|pork|tandoori chicken|butter chicken|biryani|keema|kheema|"
    r"nihari|haleem|seekh)\b", re.IGNORECASE)


def _is_food_doc(doc: dict) -> bool:
    """Backstop guard: return False ONLY when a doc's cuisines are ALL non-eatery
    — every populated cuisine is either a clearly non-food category (real estate,
    gym, …) OR a non-restaurant food service (tiffin/caterer). True otherwise.

    Intentionally conservative — we keep on uncertainty:
      - Empty / missing cuisines → True (unknown; let other signals rank it).
      - Any cuisine that looks like a real eatery → True (mixed "Cafe, Hardware
        store" / "Gujarati restaurant, Tiffin" stays; the real food tag wins).
    Only a doc whose EVERY cuisine is non-food / non-restaurant is dropped.
    """
    # Name-level guard: tiffin/dabba/pilates/etc. in the NAME (not just cuisines)
    # — 'Swad Gharcha Tifins' / 'Ruchi's Pilates' have a generic 'Restaurant'
    # cuisine but are not dine-in eateries (live bug 2026-06-13).
    name = (doc.get("name") or "")
    if re.search(r"\btif+ins?\b|\bdabba|pilates|yoga studio|fitness|physiotherap|"
                 r"\bclinic\b|dental|diagnostic|pathology|\bhospital\b|"
                 # 'X & Banquet Hall' / 'Y Party Plot' — a venue you book, even
                 # when its only cuisine tag is a generic 'Family restaurant'.
                 r"banquet|party (?:hall|plot|lawn)|marriage hall|wedding lawn",
                 name, re.I):
        return False
    cuisines = doc.get("cuisines") or []
    cuisines = [c for c in cuisines if isinstance(c, str) and c.strip()]
    if not cuisines:
        return True  # unknown → don't over-exclude
    # Events-venue guard: a place tagging 2+ DISTINCT event/banquet/party types
    # ('Banquet hall, Event planner, Event venue, Party planner, Family
    # restaurant') is a venue you book, not a walk-in eatery — even though the
    # lone 'Family restaurant' tag would otherwise keep it (mutton curry @
    # Mahavir Nagar surfaced 'Flags Restaurant & Banquets').
    _VENUE_RE = re.compile(r"banquet|event venue|event planner|event management|"
                           r"party (planner|hall)|marriage|wedding|\blawn\b", re.I)
    if sum(1 for c in cuisines if _VENUE_RE.search(c)) >= 2:
        return False
    for c in cuisines:
        if not (_NON_FOOD_CATEGORY_RE.search(c) or _NON_RESTAURANT_SERVICE_RE.search(c)):
            return True  # a genuine eatery cuisine → keep
    return False  # every cuisine was non-food or a non-restaurant service → drop

# P3.2 — Premium experience intent words (separate from the price axis in P3.1).
# These signal a fine-dining/occasion venue request — NOT a price signal.
# The broad regex covers ALL premium/experience words and is used to TRIGGER
# the spread slate in recommend(). Only a subset (the narrow hard-gate below)
# is used to prune the candidate pool via the serves_as gate.
_PREMIUM_INTENT_RE = re.compile(
    r"\b(?:fine[\s-]*dining|fine[\s-]*dine|romantic|date[\s-]*night|anniversary|"
    r"special occasion|celebrat\w*|craft cocktail|cocktail bar|business dinner|"
    r"upscale|rooftop|tasting menu|chef'?s table|intimate dinner)\b",
    re.IGNORECASE,
)

# Only true "I want a fine-dining VENUE" words justify pruning the candidate
# pool via the serves_as gate. Soft vibe words (romantic, date night,
# anniversary, celebration) lift via the ranking's experience_fit/occasion_vibe
# terms (already in scoring.py) but must NOT exclude non-premium-tagged docs.
_FINE_DINING_GATE_RE = re.compile(
    r"\b(?:fine[\s-]*dining|fine[\s-]*dine|tasting menu|chef'?s table|upscale|degustation)\b",
    re.IGNORECASE,
)

# Stage C — intent → serves_as gate. Maps a query intent to the set of
# serves_as tags a candidate must overlap. A dessert ask excludes a place whose
# reviews say it's a savory bakery (serves_as=['bakery_savory']) even when its
# Google cuisine tag 'Bakery' passed the coarse cuisine pre-filter — the
# pav-bakery-for-dessert fix. Docs with NO serves_as (un-enriched) are kept.
_INTENT_SERVES_AS = {
    "dessert": {"dessert", "ice_cream", "bakery_sweet", "cafe", "drinks_bar"},
    # P3.2 — premium experience intent maps to fine-dining and occasion venues.
    # Includes cafe/drinks_bar because high-end cocktail bars and rooftop cafes
    # are legitimate results for "date night" / "romantic dinner" queries.
    "premium": {"fine_dining", "date_night", "special_occasion", "drinks_bar", "cafe"},
}


def intent_serves_as(q: StructuredQuery) -> set[str] | None:
    """Return the allowed serves_as set for the query's intent, or None when
    the query carries no gated intent.

    Dessert takes precedence over premium when both somehow match (a dessert
    place for a date is still a dessert venue first). Premium check is second.

    Hard/soft split for premium:
      HARD gate (_FINE_DINING_GATE_RE) — true venue-type words like "fine
      dining", "tasting menu", "chef's table". These prune the candidate pool
      to premium-tagged docs (un-enriched docs are kept).
      SOFT words (_PREMIUM_INTENT_RE minus the hard set) — "romantic",
      "date night", "anniversary", etc. These lift via the ranking's
      experience_fit/occasion_vibe terms but must NOT prune the pool; a
      "romantic dinner" should surface mid-tier gems, not only fine-dining
      venues with an explicit premium tag.
    """
    if q.raw and _SWEET_INTENT_RE.search(q.raw):
        return _INTENT_SERVES_AS["dessert"]
    # Use the narrow hard-gate regex — soft vibe words fall through → None.
    if q.raw and _FINE_DINING_GATE_RE.search(q.raw):
        return _INTENT_SERVES_AS["premium"]
    return None


def apply_serves_as_gate(ranked: list[dict], allowed: set[str] | None) -> list[dict]:
    """Drop candidates whose serves_as is present AND disjoint from `allowed`.
    Keeps docs with empty/missing serves_as (un-enriched → unknown intent, don't
    punish). No-op when `allowed` is None."""
    if not allowed:
        return ranked
    kept = []
    for d in ranked:
        sa = set((d.get("attributes") or {}).get("serves_as") or [])
        if not sa or (sa & allowed):
            kept.append(d)
    return kept


def _is_sweet_clause(clause: dict) -> bool:
    """Detect a $and element that was inserted by the sweet-intent filter.

    Old shape (pre-fix):  {"cuisines": {"$elemMatch": ...}}
    New shape (post-fix): {"$or": [{"cuisines": {"$elemMatch": ...}}, ...]}

    Both are dropped by relax_sweet — the caller wants to widen to all venues
    when a dessert-thin area has no results.
    """
    if not isinstance(clause, dict):
        return False
    # New shape: top-level $or whose first element is the cuisines $elemMatch
    if "$or" in clause and isinstance(clause.get("$or"), list):
        first = clause["$or"][0] if clause["$or"] else {}
        if isinstance(first.get("cuisines"), dict) and "$elemMatch" in first["cuisines"]:
            return True
    # Old shape (kept for forward-compat during any partial migration)
    if isinstance(clause.get("cuisines"), dict) and "$elemMatch" in clause["cuisines"]:
        return True
    return False


def relax_sweet(filt: dict[str, Any]) -> dict[str, Any]:
    """Drop the dessert-cuisine restriction — fallback for dessert-thin areas so
    the engine widens rather than returning no_match."""
    new_f = _deepcopy_filter(filt)
    new_and = [c for c in new_f.get("$and", []) if not _is_sweet_clause(c)]
    if new_and:
        new_f["$and"] = new_and
    elif "$and" in new_f:
        del new_f["$and"]
    return new_f


def build_base_filter(
    q: StructuredQuery,
    user_lat: float | None = None,
    user_lng: float | None = None,
) -> dict[str, Any]:
    """Translate the StructuredQuery into a Mongo filter that enforces
    Layer 1 hard constraints. Soft signals (mood, cuisine, audience) are
    scored later — they DON'T filter here.

    v3.2b: When the query is AREA-LESS and the request supplies user
    lat/lng, add a bounding-box filter so the candidate pool only
    includes places within ~8km. This prevents "biryani near me" at
    Borivali from returning Thane (the soft distance penalty alone
    can't beat very-high-trust far places)."""
    f: dict[str, Any] = {"city": "mumbai", "status": "active"}

    # Non-food exclusion — never surface real-estate / gym / salon / shop docs in
    # food results. A doc is dropped only if its cuisines array contains a clearly
    # non-food category (the `_is_food_doc` Python backstop additionally requires
    # that NO food category be present before dropping — Mongo can't express that
    # cheaply, so this clause is the cheap first cut and `_is_food_doc` is the
    # precise post-query guard). NEVER relaxed.
    f["$and"] = f.get("$and", []) + [{
        "cuisines": {"$not": {"$elemMatch": {
            "$regex": _NON_FOOD_CATEGORY_REGEX, "$options": "i",
        }}}
    }]

    # Area — case-insensitive substring on area or subArea. NEVER relaxed.
    # v3.1: Indian area names have common spelling variants that Google Maps
    # tags inconsistently. Normalise to a pattern that matches both.
    if q.area:
        area_pattern = _area_spelling_pattern(q.area)
        # Push the area OR-clause into $and rather than a top-level $or, so a
        # second top-level $or added later (e.g. the area-less attr narrowing)
        # can never silently clobber the area constraint (audit M13). Area is
        # NEVER relaxed.
        _area_or = [
            {"area": {"$regex": area_pattern, "$options": "i"}},
            {"subArea": {"$regex": area_pattern, "$options": "i"}},
        ]
        # Sub-locality → parent: many Mumbai sub-localities (Versova, Carter
        # Road, Lokhandwala…) are tagged in the catalog under their PARENT area
        # (Versova places -> 'Andheri West'). A bare-name search for the
        # sub-locality otherwise returns a near-empty pool (10 Versova docs, 0
        # seafood) while the parent has 954. Also match the parent so the famous
        # spots surface; distance/ranking keep it locally sensible.
        _parent = _SUBLOCALITY_PARENT.get(q.area.strip().lower())
        if _parent:
            _area_or.append({"area": {"$regex": _parent, "$options": "i"}})
        f["$and"] = f.get("$and", []) + [{"$or": _area_or}]

    # Budget — perHeadInr ≤ budget × 1.2 tolerance. Allow docs with no perHeadInr
    # through (data-coverage gap shouldn't drop everything).
    if q.budget_max_per_head_inr:
        ceiling = int(q.budget_max_per_head_inr * 1.2)
        f["$and"] = f.get("$and", []) + [{
            "$or": [
                {"perHeadInr": {"$lte": ceiling}},
                {"perHeadInr": {"$exists": False}},
                {"perHeadInr": None},
            ]
        }]
    # Budget FLOOR — "above ₹X / premium-only" minimum. Relaxable: docs with no
    # perHeadInr still pass (coverage gap). Real premium enforcement is the
    # Phase-4 price_fit ranking term; this only bites for docs that have a price.
    if q.budget_min_per_head_inr:
        floor = int(q.budget_min_per_head_inr * 0.8)  # 20% tolerance, mirrors ceiling's 1.2
        f["$and"] = f.get("$and", []) + [{
            "$or": [
                {"perHeadInr": {"$gte": floor}},
                {"perHeadInr": {"$exists": False}},
                {"perHeadInr": None},
            ]
        }]

    # Seating — split "sea_facing" (dedicated bool field) from other seating
    # tags (seating_type enum). The old approach of putting "sea_facing" into
    # the seating_type $in never matched anything — seating_type only carries
    # table|bar|lounge|mixed|null. Fix: route sea_facing to its own bool field
    # (relaxable — nulls/missing pass through for pre-enrichment docs), and
    # keep the remaining tags on the original seating_type $in path.
    if q.seating_required:
        rest = [t for t in q.seating_required if t != "sea_facing"]
        if rest:
            f["$and"] = f.get("$and", []) + [{
                "$or": [
                    {"attributes.seating_type": {"$in": rest}},
                    {"attributes.seating_type": {"$exists": False}},
                    {"attributes.seating_type": None},
                ]
            }]
        if "sea_facing" in q.seating_required:
            f["$and"] = f.get("$and", []) + [{
                "$or": [
                    {"attributes.sea_facing": True},
                    {"attributes.sea_facing": {"$exists": False}},
                ]
            }]

    # Dietary strict. v2: asymmetric union gate (LLM + derived + cuisine + name)
    # so sparse diets (jain 2%) don't no_match everywhere and a non-veg place is
    # never matched as veg. v1: the original hard dietary_nuance $all (unchanged).
    # SAFETY (2026-06-13): fire on the SOFT dietary signal too — 'veg
    # restaurant' parses to dietary=['veg'] with empty dietary_strict and was
    # leaking non-veg places. _dietary_clause maps the soft signal onto the
    # strict gate; apply whenever either is present.
    # Veg-implication: some community cuisines/dishes are inherently pure-veg
    # (Gujarati/Marwari/Rajasthani/Udupi/Swaminarayan/Jain farsan). Without this,
    # "marwari thali" / "udupi" leaked a SEAFOOD or non-veg place (a dietary
    # error + a community-keyword miss). If the ask names one AND carries no
    # non-veg word, apply the pure-veg gate. v3-gated.
    if (_os.environ.get("FINDER_RANKING_V3") == "1" and q.raw
            and _VEG_IMPLIED_RE.search(q.raw) and not _NONVEG_WORD_RE.search(q.raw)
            and "veg" not in {d.lower() for d in (q.dietary or [])}):
        q.dietary = list(q.dietary or []) + ["veg"]

    _soft_veg = bool({"veg", "vegan", "jain"} & {d.lower() for d in (q.dietary or [])})
    if q.dietary_strict or _soft_veg:
        if _os.environ.get("FINDER_RANKING_V2") == "1":
            _clause = _dietary_clause(q)
            if _clause:
                f["$and"] = f.get("$and", []) + [_clause]
        elif q.dietary_strict:
            f["attributes.dietary_nuance"] = {"$all": q.dietary_strict}

    # Allergen avoid (medical, v2 only). Exclude places that COMMONLY USE an
    # avoided allergen; docs with no allergen data still pass (flagged at the
    # response). Never relaxed.
    if _os.environ.get("FINDER_RANKING_V2") == "1":
        _ac = _allergen_clause(q)
        if _ac:
            f["$and"] = f.get("$and", []) + [_ac]

    # Group size — doc.group_size_max ≥ requested. TODO(v0-launch): no such field
    # exists on attributes today; treat as advisory. When schema gains it, switch
    # to a hard filter.
    # if q.group_size_exact:
    #     f["attributes.group_size_max"] = {"$gte": q.group_size_exact}

    # v3.1 — bar_required. Hard filter to venues that ARE a bar: either the
    # enrichment flag attributes.bar=True, OR Google itself tags the cuisines as
    # a bar/pub/brewery/lounge/... (so a real bar that isn't enriched still
    # qualifies). NEVER relaxed — pub queries must return pub-type venues. The
    # bar_fit SCORING term then ranks the dedicated bars first within this pool.
    # Explicit CHEAP intent ('cheap eats', 'sasta khana') — drop the explicitly
    # premium/luxury places so a 5.0 sushi spot can't be a 'cheap eats' pick
    # (live bug 2026-06-13). Un-priced docs (most) pass; only the clearly
    # expensive are excluded. v3-gated.
    if (_os.environ.get("FINDER_RANKING_V3") == "1"
            and getattr(q, "price_intent", None) == "cheap"):
        f.setdefault("$and", []).append(
            {"attributes.price_tier": {"$nin": ["premium", "luxury"]}}
        )

    if q.bar_required:
        from src.services.finder.scoring import BAR_CUISINE_RE
        f.setdefault("$and", []).append({"$or": [
            {"attributes.bar": True},
            {"cuisines": {"$elemMatch": {"$regex": BAR_CUISINE_RE.pattern, "$options": "i"}}},
        ]})

    # Dessert/ice-cream intent → hard-filter the candidate pool to dessert-cuisine
    # venues (matched against Google's verbose tags by regex — the parser's
    # normalised 'Desserts' label never $in-matches 'Ice cream shop'). Without this,
    # "ice cream in X" returns a high-trust bar/restaurant that happens to be nearby.
    # Relaxable via relax_sweet so a dessert-thin area falls back instead of no_match.
    #
    # UK14-class fix: places whose Google cuisine is generic ['Restaurant'] but
    # whose enrichment (serves_as / derived.categories) marks them as a dessert
    # or ice-cream venue were excluded before scoring. Extend with an $or so any of
    # the three signals (cuisines regex, serves_as, derived.categories, or name
    # keyword) qualifies a place as a dessert candidate.
    #
    # v3 (FINDER_RANKING_V3=1): the sweet intent is handled by the table below
    # so this block runs only in v2 mode (or when v3 flag is off).
    if q.raw and _SWEET_INTENT_RE.search(q.raw) and _os.environ.get("FINDER_RANKING_V3") != "1":
        f["$and"] = f.get("$and", []) + [{
            "$or": [
                {"cuisines": {"$elemMatch": {"$regex": _SWEET_CUISINE_REGEX, "$options": "i"}}},
                {"attributes.serves_as": {"$in": ["ice_cream", "dessert", "bakery_sweet"]}},
                {"attributes.derived.categories": {"$in": ["ice cream", "dessert", "kulfi", "gelato", "falooda"]}},
                {"name": {"$regex": r"ice\s*cream|gelato|kulfi|falooda", "$options": "i"}},
            ]
        }]

    # v3 — Enrichment-aware retrieval for ALL category intents (spec §3.2).
    # Generalizes the UK14-class fix to every category intent in the query parser.
    # Each intent maps to a $or over 4 evidence fields (cuisines regex / serves_as /
    # derived.categories / name). This ensures places with a generic Google cuisine
    # ['Restaurant'] but correct enrichment tags are not silently excluded.
    # Behind FINDER_RANKING_V3=1 only; otherwise the existing v2 behavior is unchanged.
    if _os.environ.get("FINDER_RANKING_V3") == "1" and q.cuisine_tokens:
        from src.services.finder.retrieval_map import enrichment_or_clause, clause_from_raw
        for token in q.cuisine_tokens:
            clause = enrichment_or_clause(token)
            if clause is not None:
                # Apply the first matching token only — avoid intersecting multiple
                # category filters (e.g. "healthy cafe" would need OR, not AND).
                # The scoring layer handles multi-token relevance.
                f["$and"] = f.get("$and", []) + [clause]
                break
        else:
            # No cuisine-token clause matched — try a strong raw-query keyword
            # (seafood/gujarati/thali/biryani) so a dropped token doesn't let
            # off-cuisine high-rated places flood the pool (parse-variance fix).
            _raw_clause = clause_from_raw(q.raw)
            if _raw_clause is not None:
                f["$and"] = f.get("$and", []) + [_raw_clause]
            # No table entry found — check if this is a sweet intent and apply it.
            elif q.raw and _SWEET_INTENT_RE.search(q.raw):
                f["$and"] = f.get("$and", []) + [{
                    "$or": [
                        {"cuisines": {"$elemMatch": {"$regex": _SWEET_CUISINE_REGEX, "$options": "i"}}},
                        {"attributes.serves_as": {"$in": ["ice_cream", "dessert", "bakery_sweet"]}},
                        {"attributes.derived.categories": {"$in": ["ice cream", "dessert", "kulfi", "gelato", "falooda"]}},
                        {"name": {"$regex": r"ice\s*cream|gelato|kulfi|falooda", "$options": "i"}},
                    ]
                }]
    elif _os.environ.get("FINDER_RANKING_V3") == "1" and q.raw:
        # No cuisine_tokens at all (LLM parse dropped them) — still pin a strong
        # raw-query keyword clause (seafood/gujarati/thali/...) so e.g. "seafood"
        # @ Versova never floods the pool with Pan-Asian. Sweet intent second.
        from src.services.finder.retrieval_map import enrichment_or_clause, clause_from_raw
        _raw_clause = clause_from_raw(q.raw)
        if _raw_clause is not None:
            f["$and"] = f.get("$and", []) + [_raw_clause]
        elif _SWEET_INTENT_RE.search(q.raw):
            sweet_tokens = ["ice cream", "dessert", "gelato"]
            for tok in sweet_tokens:
                clause = enrichment_or_clause(tok)
                if clause is not None:
                    f["$and"] = f.get("$and", []) + [clause]
                    break

    # v3.2 — When query is area-less but has specific dish/activity/specialty
    # tokens, narrow the candidate pool at Mongo level. Otherwise the limit=100
    # returns 100 random docs and the scorer can't find the actual matches
    # buried elsewhere in the catalog. With area present, the area filter
    # already does this narrowing implicitly.
    if not q.area:
        attr_or_clauses: list[dict] = []
        if q.signature_dish_tokens:
            attr_or_clauses.append(
                {"attributes.signature_dishes": {"$in": q.signature_dish_tokens}}
            )
        if q.activity_tokens:
            attr_or_clauses.append(
                {"attributes.activities": {"$in": q.activity_tokens}}
            )
        if q.specialty_cuisine_token:
            attr_or_clauses.append(
                {"attributes.specialty_cuisine": q.specialty_cuisine_token}
            )
        if attr_or_clauses:
            # Match docs that satisfy ANY of these specific-attribute filters.
            # Use $and to combine with existing $or area patterns cleanly.
            f["$and"] = f.get("$and", []) + [{"$or": attr_or_clauses}]

        # v3.2b — area-less + user location → hard radius cutoff at 8km.
        # Without this, very-high-trust far places (e.g. Thane biryani)
        # beat closer mediocre places when the user explicitly asked for
        # "near me". The soft distance penalty can't fight raw trust score.
        if user_lat is not None and user_lng is not None:
            from src.services.finder.scoring import DISTANCE_HARD_RADIUS_KM
            # Approximate bounding box for ~8km at Mumbai's latitude.
            # 1° lat = 111 km. 1° lng at 19°N = ~105 km.
            lat_delta = DISTANCE_HARD_RADIUS_KM / 111.0
            import math as _math
            lng_delta = DISTANCE_HARD_RADIUS_KM / (111.0 * _math.cos(_math.radians(user_lat)))
            # geo.coordinates is GeoJSON ordering: [lng, lat]
            f["$and"] = f.get("$and", []) + [{
                "geo.coordinates.0": {  # longitude
                    "$gte": user_lng - lng_delta,
                    "$lte": user_lng + lng_delta,
                },
                "geo.coordinates.1": {  # latitude
                    "$gte": user_lat - lat_delta,
                    "$lte": user_lat + lat_delta,
                },
            }]

    return f


def relax_budget(filt: dict[str, Any], factor: float = 1.5) -> dict[str, Any]:
    """Expand every budget ceiling clause by `factor` (default 1.5 → +50%)."""
    new_f = _deepcopy_filter(filt)
    for clause in new_f.get("$and", []):
        if not (isinstance(clause, dict) and clause.get("$or")):
            continue
        for sub in clause["$or"]:
            ph = sub.get("perHeadInr") if isinstance(sub, dict) else None
            if isinstance(ph, dict) and "$lte" in ph:
                sub["perHeadInr"] = {"$lte": int(ph["$lte"] * factor)}
    return new_f


def relax_seating(filt: dict[str, Any]) -> dict[str, Any]:
    """Add 'mixed' to the accepted seating_type values."""
    new_f = _deepcopy_filter(filt)
    new_and: list[dict[str, Any]] = []
    for clause in new_f.get("$and", []):
        if isinstance(clause, dict) and clause.get("$or"):
            for sub in clause["$or"]:
                st = sub.get("attributes.seating_type") if isinstance(sub, dict) else None
                if isinstance(st, dict) and "$in" in st:
                    if "mixed" not in st["$in"]:
                        st["$in"] = list(st["$in"]) + ["mixed"]
        new_and.append(clause)
    if new_and:
        new_f["$and"] = new_and
    return new_f


def relax_group_size(filt: dict[str, Any]) -> dict[str, Any]:
    """Group size isn't a hard filter today; this is a no-op placeholder
    so the relaxation hierarchy still reports the step when it's tried."""
    # TODO(v0-launch): once attributes.group_size_max exists, expand the $gte by 2.
    return _deepcopy_filter(filt)


def relax_specialty(filt: dict[str, Any], q: StructuredQuery) -> dict[str, Any]:
    """Broaden specialty_cuisine to the umbrella set (malvani → coastal-indian).

    The base filter doesn't gate on specialty_cuisine today (it's a soft
    signal in scoring) so this is also mostly a no-op for filter purposes —
    we add it explicitly to widen the candidate pool when other relaxations
    haven't helped.
    """
    new_f = _deepcopy_filter(filt)
    if q.specialty_cuisine_token:
        umbrella = SPECIALTY_UMBRELLA.get(q.specialty_cuisine_token, [q.specialty_cuisine_token])
        # Add as a positive widener: docs whose specialty_cuisine ∈ umbrella OR null.
        new_f["$and"] = new_f.get("$and", []) + [{
            "$or": [
                {"attributes.specialty_cuisine": {"$in": umbrella}},
                {"attributes.specialty_cuisine": {"$exists": False}},
                {"attributes.specialty_cuisine": None},
            ]
        }]
    return new_f


def _sort_by_distance(docs: list, lat: float, lng: float) -> list:
    """Nearest-first by geo.coordinates ([lng,lat]). Docs without coords sink to
    the end. Pure + total — never raises."""
    import math
    def _d(doc):
        c = (doc.get("geo") or {}).get("coordinates") or [None, None]
        if c[0] is None or c[1] is None:
            return float("inf")
        dlat = math.radians(c[1] - lat); dlon = math.radians(c[0] - lng)
        h = (math.sin(dlat/2)**2
             + math.cos(math.radians(lat)) * math.cos(math.radians(c[1])) * math.sin(dlon/2)**2)
        return 2 * 6371 * math.asin(math.sqrt(h))
    return sorted(docs, key=_d)


def relax_distance(
    filt: dict[str, Any],
    user_lat: float | None,
    user_lng: float | None,
    radius_km: float = 15.0,
) -> dict[str, Any]:
    """Widen the area-less near-me bounding box from the hard 8km cutoff to
    `radius_km` (audit M10 / A4.3). NEVER relaxes a named area — this only
    touches the geo bounding-box clause that build_base_filter adds for
    AREA-LESS queries with user lat/lng. The soft distance penalty in scoring
    still applies, so widening just lets 8–15km places into the pool to be
    ranked (and penalised) rather than hard-excluded."""
    new_f = _deepcopy_filter(filt)
    if user_lat is None or user_lng is None:
        return new_f
    import math as _math
    lat_delta = radius_km / 111.0
    lng_delta = radius_km / (111.0 * _math.cos(_math.radians(user_lat)))
    for clause in new_f.get("$and", []):
        if isinstance(clause, dict) and "geo.coordinates.0" in clause:
            clause["geo.coordinates.0"] = {
                "$gte": user_lng - lng_delta, "$lte": user_lng + lng_delta,
            }
            clause["geo.coordinates.1"] = {
                "$gte": user_lat - lat_delta, "$lte": user_lat + lat_delta,
            }
    return new_f


def _strip_area_clause(filt: dict[str, Any]) -> dict[str, Any]:
    """Remove the named-area $or clause (legs only area/subArea) from a COPY of
    the filter — the widen=1 trip-tier re-query needs the geo constraint gone.
    Other $or clauses (the enrichment retrieval table's, dietary gates) have
    different leg keys and are untouched."""
    new_f = _deepcopy_filter(filt)
    kept: list = []
    for clause in new_f.get("$and", []):
        legs = clause.get("$or") if isinstance(clause, dict) else None
        if (isinstance(legs, list) and legs
                and all(isinstance(l, dict) and set(l.keys()) <= {"area", "subArea"}
                        for l in legs)):
            continue
        kept.append(clause)
    if kept:
        new_f["$and"] = kept
    else:
        new_f.pop("$and", None)
    return new_f


async def _fetch_trip_tier(db, q, base_filter: dict[str, Any], req, local_slugs: set):
    """widen=1 (spec §5.2): the local pool is geo-capped at RETRIEVAL (named-area
    clause, or the 8km near-me bbox), so a real 'worth the trip' rail must
    re-query with the geo constraint relaxed. Returns scored, relevance-gated
    far candidates (best first, capped), excluding the local pool; [] if none."""
    TRIP_RADIUS_KM = 25.0
    TRIP_CAP = 8
    if q.area:
        widened = _strip_area_clause(base_filter)
    elif req.context.lat is not None and req.context.lng is not None:
        widened = relax_distance(base_filter, req.context.lat, req.context.lng, TRIP_RADIUS_KM)
    else:
        return []
    docs = await _find_with_filter(db, widened, limit=100,
                                   prioritize_clause=_prioritize_clause(q))
    docs = [d for d in docs
            if _is_food_doc(d) and d.get("finderSlug") not in local_slugs]
    if not docs:
        return []
    _fp_slugs = [d.get("finderSlug") for d in docs]
    if _os.environ.get("FINDER_ANALYTICS_STORE", "mongo").strip().lower() == "mongo":
        await prefetch_first_party_mongo(_fp_slugs)
    else:
        await asyncio.to_thread(prefetch_first_party, _fp_slugs)
    ranked_far = _pick_scorer()(docs, q,
                                user_lat=req.context.lat, user_lng=req.context.lng)
    # Same relevance gate as the main path — only places that genuinely match
    # the asked food are worth a trip; fame alone doesn't qualify.
    if q.signature_dish_tokens or q.cuisine_tokens or q.specialty_cuisine_token:
        ranked_far = [d for d in ranked_far
                      if d["_score"].get("match_strength", 0.0) >= 0.30]
    return ranked_far[:TRIP_CAP]


def _exclude_seen(f: dict, slugs: list[str]) -> dict:
    """Return a copy of the filter that also excludes already-shown slugs
    (`finderSlug $nin`). No-op when slugs is empty. Pure — never mutates `f`."""
    if not slugs:
        return f
    g = dict(f)
    g["$and"] = list(g.get("$and") or []) + [{"finderSlug": {"$nin": slugs}}]
    return g


def _deepcopy_filter(f: dict[str, Any]) -> dict[str, Any]:
    """Cheap deep copy for our filter dicts (small, JSON-shaped)."""
    import copy
    return copy.deepcopy(f)


def _prioritize_clause(q: StructuredQuery) -> dict[str, Any] | None:
    """A Mongo $or that matches docs relevant to the query's food intent —
    Google cuisines, the cost-free derived categories (chaat/street-food, which
    Google barely tags), signature dishes (v7 + derived), and vibe/occasion
    signals (serves_as/ambience/activities/indian_occasions). None for a truly
    vague query (no food intent, no occasion, no mood, no activity). Used to
    GUARANTEE relevant docs are in the candidate pool (the cuisine-first fetch)
    instead of buried past the natural-order cap."""
    cuis = [c for c in (q.cuisine_tokens or []) if c]
    dishes = [d for d in (q.signature_dish_tokens or []) if d]
    ors: list[dict] = []
    if cuis:
        pat = "|".join(re.escape(c) for c in cuis)
        ors.append({"cuisines": {"$elemMatch": {"$regex": pat, "$options": "i"}}})
        ors.append({"attributes.derived.categories": {"$in": cuis}})
    if dishes:
        ors.append({"attributes.signature_dishes": {"$in": dishes}})
        ors.append({"attributes.derived.signature_dishes": {"$in": dishes}})
    # Plan 5 — surface experiential matches into the candidate pool so a vibe
    # query isn't capped out by generic high-rated places.
    if getattr(q, "occasion", None):
        ors.append({"attributes.serves_as": {"$exists": True, "$ne": []}})
        ors.append({"attributes.ambience": {"$exists": True, "$ne": []}})
    if getattr(q, "mood", None):
        ors.append({"attributes.ambience": {"$in": list(q.mood)}})
        ors.append({"attributes.good_for_mood": {"$in": list(q.mood)}})
    if getattr(q, "activity_tokens", None):
        ors.append({"attributes.activities": {"$in": list(q.activity_tokens)}})
    if getattr(q, "indian_occasion", None):
        ors.append({"attributes.indian_occasions": q.indian_occasion})
    return {"$or": ors} if ors else None


async def _find_with_filter(
    db: AsyncIOMotorDatabase, filt: dict[str, Any], limit: int = 100,
    prioritize_cuisines: list[str] | None = None,
    prioritize_clause: dict[str, Any] | None = None,
) -> list[dict]:
    """Fetch up to `limit` candidate docs. When a prioritize signal is given,
    FIRST fetch the docs that match it (guaranteed in the pool), then fill with
    the general fetch. `prioritize_clause` (a prebuilt $or over cuisines/derived
    categories/dishes) takes precedence; `prioritize_cuisines` stays for callers
    that only have cuisine tokens."""
    clause = prioritize_clause
    if clause is None and prioritize_cuisines:
        pat = "|".join(re.escape(c) for c in prioritize_cuisines if c)
        clause = {"cuisines": {"$elemMatch": {"$regex": pat, "$options": "i"}}}
    if clause:
        cfilt = _deepcopy_filter(filt)
        cfilt["$and"] = cfilt.get("$and", []) + [clause]
        matched = await db.finderrestaurants.find(cfilt).limit(limit).to_list(length=limit)
        # Dedup by finderSlug (the stable business identity, always present)
        # rather than _id — robust to docs/mocks without an _id, and matches the
        # slug-based identity used everywhere else (exclusion, scoring, session).
        seen = {d.get("finderSlug") for d in matched}
        general = await db.finderrestaurants.find(filt).limit(limit).to_list(length=limit)
        return matched + [d for d in general if d.get("finderSlug") not in seen]
    cursor = db.finderrestaurants.find(filt).limit(limit)
    return await cursor.to_list(length=limit)


# ── Confidence label derivation ────────────────────────────────────────


def derive_confidence(score_breakdown: dict, relaxed_steps: list[str]) -> str:
    """Pick one of: high-trust-multi-source | high-trust-single-source |
    low-match | no_match | verified | community-light | public-only.

    v3 confidence labels per spec — but we keep the existing Confidence Literal
    in models/finder.py for backward compat, so callers map to one of:
      verified | community-light | public-only | low-match | no_match
    """
    if relaxed_steps:
        return "low-match"
    # Heuristic: cross_source_consensus ≥ 0.66 (≥2 sources) + first_party_lift > 0
    # → 'verified' (our closest analogue to high-trust-multi-source).
    comps = score_breakdown.get("breakdown", {})
    consensus = comps.get("cross_source_consensus", 0.0)
    first_party = comps.get("first_party_lift", 0.0)
    if consensus >= 0.66 and first_party > 0:
        return "verified"
    if consensus >= 0.66:
        return "community-light"
    return "public-only"


def explain_why_not_top(rec: dict, top: dict, q: StructuredQuery) -> str:
    """One-liner explaining the gap between this near-miss and the chosen top."""
    bits: list[str] = []
    rec_attrs = rec.get("attributes") or {}
    top_attrs = top.get("attributes") or {}
    rec_breakdown = (rec.get("_score") or {}).get("breakdown", {})
    top_breakdown = (top.get("_score") or {}).get("breakdown", {})

    # Budget — would be relaxable
    rec_phi = rec.get("perHeadInr")
    if q.budget_max_per_head_inr and rec_phi and rec_phi > int(q.budget_max_per_head_inr * 1.2):
        bits.append(f"budget ≤ ₹{rec_phi}")

    # Specialty
    if (
        q.specialty_cuisine_token
        and rec_attrs.get("specialty_cuisine") != q.specialty_cuisine_token
    ):
        rec_spec = rec_attrs.get("specialty_cuisine") or "no specialty tag"
        bits.append(f"specialty is {rec_spec}, you asked for {q.specialty_cuisine_token}")

    # Dish coverage diff
    rec_dm = rec_breakdown.get("dish_match", 0.0)
    top_dm = top_breakdown.get("dish_match", 0.0)
    if rec_dm < top_dm:
        bits.append("fewer dish matches than the top pick")

    # Negative signals
    rec_neg = rec_breakdown.get("negative_signal_count", 0.0)
    if rec_neg >= 2:
        bits.append("multiple negative reviews flagged")

    if not bits:
        return "close but lower trust score"
    return "; ".join(bits)


# ── Supabase logging (singleton client + offloaded to a worker thread) ──
# LAUNCH PERF: this used to create_client + insert SYNCHRONOUSLY on the event
# loop every request — under concurrency it serialized all requests (seconds of
# blocking). Now a reused singleton client and one asyncio.to_thread call keep
# it off the loop. The recId is still awaited (the response needs it).
_orch_sb = None


def _orch_sb_client():
    global _orch_sb
    if _orch_sb is None:
        sb_url = os.environ.get("SUPABASE_URL")
        sb_key = os.environ.get("SUPABASE_SERVICE_KEY")
        if not (sb_url and sb_key):
            return None
        from supabase import create_client
        _orch_sb = create_client(sb_url, sb_key)
    return _orch_sb


def _log_recommendation_sync(device_id: str, payload: dict) -> int:
    """All-synchronous Supabase work (reused client). Runs in a thread."""
    sb = _orch_sb_client()
    if sb is None:
        return 0
    try:
        sel = sb.table("finder_users").select("id").eq("device_id", device_id).limit(1).execute()
        if sel.data:
            user_id = sel.data[0]["id"]
        else:
            user_id = sb.table("finder_users").insert({"device_id": device_id}).execute().data[0]["id"]
        payload["user_id"] = user_id
        res = sb.table("finder_recommendation_log").insert(payload).execute()
        return res.data[0]["id"] if res.data else 0
    except Exception as e:
        log.warning("recommendation log write failed (%s) — returning recId=0", e)
        return 0


def _build_reclog_payload(device_id, session_id, q, candidates, pick_slug,
                          backup_slugs, scores, confidence, no_match=False):
    """Pure builder for the finder_recommendation_log row (testable, no I/O)."""
    payload = {
        "device_id": device_id,
        "session_id": session_id,
        "query_struct": q.model_dump(),
        "language": q.language,
        "raw_query": q.raw,
        "candidate_ids": [c["finderSlug"] for c in candidates],
        "chosen_id": pick_slug,
        "backup_ids": backup_slugs,
        "scores": scores,
        "confidence": confidence,
    }
    if no_match:
        payload["no_match"] = True
    return payload


def _reclog_to_mongo(p: dict) -> dict:
    return {
        "deviceId": p.get("device_id"), "sessionId": p.get("session_id"),
        "queryStruct": p.get("query_struct"), "language": p.get("language"),
        "rawQuery": p.get("raw_query"), "candidateIds": p.get("candidate_ids"),
        "chosenId": p.get("chosen_id"), "backupIds": p.get("backup_ids"),
        "scores": p.get("scores"), "confidence": p.get("confidence"),
        "noMatch": bool(p.get("no_match")),
    }


async def _log_recommendation(
    device_id: str,
    q: StructuredQuery,
    candidates: list[dict],
    pick_slug: str | None,
    backup_slugs: list[str],
    scores: dict,
    confidence: str,
    no_match: bool = False,
    session_id: str | None = None,
) -> int:
    """Write the recommendation event to finder_recommendation_log. Returns recId."""
    payload = _build_reclog_payload(
        device_id, session_id, q, candidates, pick_slug,
        backup_slugs, scores, confidence, no_match,
    )
    from src.services.finder import analytics_store
    if analytics_store.store_backend() == "mongo":
        return await analytics_store.log_recommendation(_reclog_to_mongo(payload))
    return await asyncio.to_thread(_log_recommendation_sync, device_id, payload)


def _no_match_response(
    q: StructuredQuery,
    rec_id: int,
    *,
    alternatives: list[dict] | None = None,
    relaxed: list[str] | None = None,
) -> RecommendResponse:
    """Build the no_match response shape (pick=null + payload)."""
    nm = explain_no_match(q)
    alts = alternatives or []
    return RecommendResponse(
        pick=None,
        backups=[],
        why="",
        confidence="no_match",  # type: ignore[arg-type]
        query_struct=q,
        recId=rec_id,
        no_match=NoMatchPayload(**nm),
        alternatives=[_to_out(a, q) for a in alts],
        near_miss=[],
        relaxed=relaxed or [],
    )


# ── Main entry ────────────────────────────────────────────────────────


def _merge_plate(q: StructuredQuery, req: RecommendRequest) -> None:
    """Union the device's remembered Plate profile (dietary + allergens) into the
    parsed query, so the gate applies them even when the text didn't say them."""
    if getattr(req, "dietary", None):
        q.dietary_strict = list(dict.fromkeys([*q.dietary_strict, *req.dietary]))
    if getattr(req, "avoidAllergens", None):
        q.avoid_allergens = list(dict.fromkeys([*q.avoid_allergens, *req.avoidAllergens]))


def _is_vague(q: StructuredQuery) -> bool:
    """A query is vague when it names no cuisine, dish, or specialty — e.g.
    'i'm hungry', 'suggest something'. 'something cheesy' is NOT vague (it
    carries cuisine_tokens). Area/location is handled separately by GPS and is
    irrelevant to vagueness here."""
    return not (
        (getattr(q, "cuisine_tokens", None) or [])
        or (getattr(q, "cuisine", None) or [])
        or (getattr(q, "signature_dish_tokens", None) or [])
        or getattr(q, "specialty_cuisine_token", None)
    )


def _merge_taste(q: StructuredQuery, nudge) -> StructuredQuery:
    """Set prefer_cuisines/budget_lean ONLY on vague queries. Never sets area —
    live GPS owns location."""
    if nudge is None or not _is_vague(q):
        return q
    updates = {}
    if getattr(nudge, "prefer_cuisines", None):
        updates["prefer_cuisines"] = list(nudge.prefer_cuisines)
    if getattr(nudge, "budget_lean", None):
        updates["budget_lean"] = nudge.budget_lean
    return q.model_copy(update=updates) if updates else q


async def _apply_taste(q: StructuredQuery, device_id: str) -> StructuredQuery:
    """Capture this turn + apply the soft nudge. Flag-gated, best-effort —
    returns q unchanged when disabled or on any error."""
    from src.services.finder import taste
    if not taste.taste_enabled():
        return q
    try:
        await taste.observe(device_id, q)
        nudge = taste.derive_nudge(await taste.load(device_id))
        return _merge_taste(q, nudge)
    except Exception as e:  # noqa: BLE001 — memory is never load-bearing
        log.warning("taste apply failed (ignored): %s", e)
        return q


async def recommend(req: RecommendRequest, device_id: str, no_llm: bool = False) -> RecommendResponse:
    # New request → clear the in-process first_party_lift cache
    reset_first_party_cache()

    # understand() does a blocking Anthropic call; run it off the event loop
    # so concurrent requests don't serialize behind a single sync round-trip.
    # When no_llm=True (X-Finder-No-LLM: 1 header from a user who declined AI
    # consent), force the rules-only parse path regardless of FINDER_LLM_PARSE.
    q = await asyncio.to_thread(understand, req.rawQuery, no_llm)
    _merge_plate(q, req)
    q = await _apply_taste(q, device_id)

    # A2.3 — city-wide search (audit finding H3). "best biryani in Mumbai"
    # parses "mumbai" AS the area, producing an unmatchable area:regex("mumbai")
    # filter (areas are suburbs like "Bandra West") → no_match. When the parsed
    # area IS the city itself, clear it so build_base_filter applies no area
    # constraint and ranks city-wide (distance penalty still applies if the
    # request carries lat/lng). Also skip the GPS-area fallback below so an
    # explicit "in Mumbai" intent isn't overridden by the user's location.
    city_wide = bool(q.area and q.area.strip().lower() in _CITY_WIDE_SENTINELS)
    if city_wide:
        q = q.model_copy(update={"area": None})

    if not city_wide and not q.area and req.context.area:
        q = q.model_copy(update={"area": req.context.area})

    # v3.2b — A3.1 session memory + follow-up merge.
    # When sessionId is provided and the raw query reads like a refinement
    # ("cheaper", "in X instead", "different one"), merge it with the
    # previous turn's parsed query. Fresh queries pass through unchanged.
    followup_seen: list[str] = []
    followup_radius_km: float | None = None
    if req.sessionId:
        from src.services.finder.session import (
            detect_followup_signals, is_followup, merge_with_previous,
            get_last_query, get_recent_picks,
        )
        signals = detect_followup_signals(req.rawQuery)
        if is_followup(req.rawQuery, signals):
            previous = await get_last_query(req.sessionId)
            if previous:
                q = merge_with_previous(q, previous, signals)
                log.info(
                    "session follow-up sid=%s signals=%s area=%s dish=%s budget=%s",
                    req.sessionId[:8], signals, q.area,
                    q.signature_dish_tokens, q.budget_max_per_head_inr,
                )
        # "different / more options" → don't repeat what we've shown, and for an
        # area-less near-me ask, widen the radius each time so there's fresh range.
        if signals.get("different"):
            followup_seen = await get_recent_picks(req.sessionId, n=5)
            if q.area is None and req.context.lat is not None and req.context.lng is not None:
                followup_radius_km = min(8.0 + 7.0 * max(1, len(followup_seen)), 30.0)

    db = _db()
    relaxed_steps: list[str] = []

    # Plan 6 L2 — resolve typed area (alias/typo) before building the Mongo filter.
    # Unknown/ambiguous areas pass through unchanged; Layer 3 (concierge) handles disambiguation.
    if _os.environ.get("FINDER_RANKING_V2") == "1":
        q.area = await _normalize_area(q.area)
        # recover a BARE area name the parser dropped (a tapped area / short query
        # like "marine lines" parses to area=None → would lose the area filter).
        if not q.area:
            from src.services.finder import locations as _loc
            try:
                _rm = _loc.resolve_location(req.rawQuery, await _loc.known_areas())
                if _rm.get("status") == "resolved":
                    q.area = _rm["area"]
            except Exception:
                pass

    # Junk-area guard (live bug 2026-06-11): "best sushi near me" parsed
    # area="near", whose regex then matched any catalog doc with "near" in its
    # scraped area string ("near Oriental College", 15km away) — the diner got
    # a random far place labeled as local. These tokens are NEVER an area.
    if (q.area or "").strip().lower() in _JUNK_AREAS:
        q.area = None

    # Location-first: if the diner shared precise coords and the only "area" is the
    # whole city (e.g. "in mumbai" / "surprise me in mumbai"), drop it so the search
    # uses their location (8km proximity) instead of a city-wide pick 40km away.
    if (req.context.lat is not None and req.context.lng is not None
            and (q.area or "").strip().lower() in _BROAD_CITY_AREAS):
        q.area = None

    # Phase A — hard filter pass. Pass user lat/lng so area-less queries hard-cut at 8km.
    base_filter = build_base_filter(q, user_lat=req.context.lat, user_lng=req.context.lng)
    # "Show more" pagination: drop the slugs already on the diner's rail so the
    # next page is genuinely new places (same intent, same filters).
    if getattr(req, "excludeSlugs", None):
        base_filter = _exclude_seen(base_filter, [s for s in req.excludeSlugs
                                                  if isinstance(s, str)][:30])
    if followup_radius_km is not None:
        base_filter = relax_distance(base_filter, req.context.lat, req.context.lng, followup_radius_km)
        relaxed_steps.append(f"search widened to {int(followup_radius_km)}km")
    search_filter = _exclude_seen(base_filter, followup_seen)
    _prio = _prioritize_clause(q)
    # Vague near-me ("good food near me" — no cuisine/dish, so no prioritize
    # clause): the 100-doc natural-order fetch over the 8km box (~6k docs in
    # dense Kandivali) missed the actually-nearest places, so the proximity sort
    # had nothing close to order (hotfix 2026-06-14). Tighten the box to 2.5km
    # and fetch the FULL nearby pool so the truly-closest spot can lead. Cuisine
    # near-me is unaffected (its prioritize clause already pulls matches in).
    _fetch_limit = 100
    if (_prio is None and not q.area
            and req.context.lat is not None and req.context.lng is not None):
        search_filter = relax_distance(search_filter, req.context.lat, req.context.lng, 2.5)
        _fetch_limit = 2000
    _has_geo = req.context.lat is not None and req.context.lng is not None
    if _has_geo:
        _fetch_limit = max(_fetch_limit, 400)     # pull enough that nearby matches survive the cap
    docs = await _find_with_filter(
        db, search_filter, limit=_fetch_limit, prioritize_clause=_prio,
    )
    if _has_geo:
        docs = _sort_by_distance(docs, req.context.lat, req.context.lng)
    docs = [d for d in docs if _is_food_doc(d)]
    # If excluding everything we've shown empties the pool, allow repeats rather
    # than a false no_match (small area, all gems already surfaced).
    if not docs and followup_seen:
        docs = await _find_with_filter(
            db, base_filter, limit=100, prioritize_clause=_prioritize_clause(q),
        )
        docs = [d for d in docs if _is_food_doc(d)]

    if not docs:
        # Walk the relaxation hierarchy. Drop ONE constraint at a time.
        relaxations: list[tuple[str, dict[str, Any]]] = []
        if q.budget_max_per_head_inr:
            relaxations.append(("budget +50%", relax_budget(base_filter, factor=1.5)))
        # A4.3 (audit M10) — for area-less near-me queries that hard-cut at 8km
        # and found nothing, widen to 15km BEFORE loosening softer constraints.
        # Never triggers for area-named queries (no geo bbox clause to widen).
        if q.area is None and req.context.lat is not None and req.context.lng is not None:
            relaxations.append((
                "distance widened to 15km",
                relax_distance(base_filter, req.context.lat, req.context.lng, 15.0),
            ))
        if q.seating_required:
            relaxations.append(("seating += mixed", relax_seating(base_filter)))
        if q.group_size_exact:
            relaxations.append(("group ±2", relax_group_size(base_filter)))
        if q.specialty_cuisine_token:
            relaxations.append(("specialty broadened", relax_specialty(base_filter, q)))
        if q.raw and _SWEET_INTENT_RE.search(q.raw):
            relaxations.append(("dessert broadened", relax_sweet(base_filter)))

        for step_name, relaxed_filter in relaxations:
            docs = await _find_with_filter(db, relaxed_filter, limit=100)
            docs = [d for d in docs if _is_food_doc(d)]
            if docs:
                relaxed_steps.append(step_name)
                break

    if not docs:
        # Honest empty state — no candidates even after relaxation.
        rec_id = await _log_recommendation(
            device_id, q, [], None, [], {}, "no_match", no_match=True,
            session_id=req.sessionId,
        )
        return _no_match_response(q, rec_id, alternatives=[], relaxed=relaxed_steps)

    # Batch-prefetch first-party signal for ALL candidates in ONE Supabase
    # query, off the event loop, before scoring (was up to 100 blocking
    # per-doc round-trips on the loop — the real latency/throughput killer).
    _fp_slugs = [d.get("finderSlug") for d in docs]
    if _os.environ.get("FINDER_ANALYTICS_STORE", "mongo").strip().lower() == "mongo":
        await prefetch_first_party_mongo(_fp_slugs)
    else:
        await asyncio.to_thread(prefetch_first_party, _fp_slugs)

    # Phase B — trust + Indian context scoring among survivors.
    # v3.2: pass user lat/lng so near-me boost / distance penalty kick in
    # when the PWA sends device location. Anonymous queries (no location)
    # get a 0 distance factor — no behavioural change.
    ranked = _pick_scorer()(
        docs, q,
        user_lat=req.context.lat,
        user_lng=req.context.lng,
    )

    # v2 relevance gate: for a food/cuisine query the PICK must come from the
    # RELEVANT set (match_strength ≥ floor). situational (proximity/festival) is
    # additive and ungated, so it can lift an irrelevant NEARBY place to the top
    # score — but a bagel shop next door is not a "biryani" answer. Restrict the
    # slate to relevant docs (situational then only orders WITHIN them — nearest
    # biryani wins); honest no_match only when nothing matches the asked food.
    if _os.environ.get("FINDER_RANKING_V2") == "1" and ranked:
        _is_food = bool(q.signature_dish_tokens or q.cuisine_tokens or q.specialty_cuisine_token)
        if _is_food:
            _relevant = [d for d in ranked if d["_score"].get("match_strength", 0.0) >= 0.30]
            if _relevant:
                ranked = _relevant
            else:
                # HARDENING (rare-dish no_match → relax). A specific dish/cuisine
                # with zero in-area matches — a rare dish the catalog doesn't tag
                # ("kande pohe", "haleem") or a cuisine absent here — must NOT
                # dead-end with a blank no_match. Degrade gracefully:
                #   1. a lower relevance floor (catch weak/related matches), then
                #   2. the AREA's best places (flagged dish_unavailable), so the
                #      diner on the street always gets a usable nearby answer.
                _weak = [d for d in ranked if d["_score"].get("match_strength", 0.0) >= 0.12]
                _has_locale = bool(getattr(q, "area", None) or req.context.lat)
                if _weak:
                    relaxed_steps = relaxed_steps + ["low_relevance"]
                    ranked = _weak
                elif ranked and _has_locale:
                    # the dish isn't in this area's catalog → show its best spots
                    relaxed_steps = relaxed_steps + ["dish_unavailable"]
                    ranked = ranked[:20]
                else:
                    rec_id = await _log_recommendation(
                        device_id, q, ranked, None, [], {}, "no_match", no_match=True,
                        session_id=req.sessionId,
                    )
                    return _no_match_response(q, rec_id, alternatives=[], relaxed=relaxed_steps)

    # Stage C — serves_as intent gate. Refines the pool to places reviewers say
    # are actually for this intent (kills the savory-bakery-for-dessert class).
    # Relax (skip the gate) rather than return no_match if it empties the slate.
    _allowed = intent_serves_as(q)
    if _allowed:
        gated = apply_serves_as_gate(ranked, _allowed)
        if gated:
            ranked = gated
        else:
            relaxed_steps.append("serves_as relaxed")

    # v3.2 — Open-now post-filter (A2.2). When user said "tonight", "right
    # now", "open now", "1 am", etc., we drop ranked picks that are
    # explicitly closed. Docs with missing/unparseable hours stay (better to
    # show a "maybe open" place than to drop 7% of the catalog).
    if q.must_be_open_now:
        from src.services.finder.open_hours import is_open_at
        kept: list[dict] = []
        for r in ranked:
            hours = (r.get("sources") or {}).get("google", {}).get("openHours")
            open_status = is_open_at(hours)
            if open_status is False:
                continue   # explicitly closed — drop
            kept.append(r)  # True or None — keep
        ranked = kept
        if not ranked:
            # Everything in the candidate pool is closed right now.
            rec_id = await _log_recommendation(
                device_id, q, [], None, [], {}, "no_match", no_match=True,
                session_id=req.sessionId,
            )
            return _no_match_response(q, rec_id, alternatives=[], relaxed=relaxed_steps + ["open_now"])

    # v3 — Geo tiers: split the scored pool into here / nearby / trip before
    # hero selection. The served list comes from the highest non-empty tier;
    # trip fills only if local pool is thin AND caller requested widen=1.
    # When v3 is off these variables stay None so the response fields are absent.
    _tier_info: dict | None = None
    _thin: bool | None = None
    _widen_available: bool | None = None
    if _os.environ.get("FINDER_RANKING_V3") == "1":
        from src.services.finder.tiers import (
            build_tiers, serve_from_tiers, fill_tier_distances,
        )
        # Reference frame: when the diner NAMES an area, tiers are relative to
        # THAT area (their chosen frame) — even when GPS coords exist. A
        # 'sushi in Bhayandar West' asked from across town must label the
        # honest locals "here in Bhayandar West", not "worth the trip"; the
        # card still shows the GPS distance (_score.distance_km untouched).
        # Docs with no coords in an area pool are IN the named area (the
        # filter guarantees it) -> "nearby", never "trip". GPS-relative
        # tiering applies only to area-less near-me queries.
        _area_pool = bool(q.area)
        if _area_pool:
            fill_tier_distances(ranked)
            _tiers = build_tiers(ranked, unknown_to="nearby", key="tier_distance_km")
        else:
            _tiers = build_tiers(ranked)
        _thin = _tiers["thin"]
        _local_slugs = {d.get("finderSlug") for d in _tiers["here"] + _tiers["nearby"]}
        # A widen tap is honest whenever the local pool is thin AND far
        # candidates can exist: already in the pool (trip bucket) or reachable
        # by the widen=1 re-query (a named area to strip, or coords to un-cap —
        # the local pool is geo-capped at RETRIEVAL, so trip is usually empty
        # until that re-query runs).
        _widen_available = _tiers["thin"] and (
            bool(_tiers["trip"]) or bool(q.area)
            or (req.context.lat is not None and req.context.lng is not None)
        )
        if getattr(req, "widen", 0) == 1:
            trip_ranked = _tiers["trip"] or await _fetch_trip_tier(
                db, q, base_filter, req, _local_slugs,
            )
            if trip_ranked:
                ranked = trip_ranked
                _hero_tier_name = "trip"
            else:
                served_ranked, _hero_tier_name = serve_from_tiers(_tiers, min_hero_size=5)
                if served_ranked:
                    ranked = served_ranked
        else:
            served_ranked, _hero_tier_name = serve_from_tiers(_tiers, min_hero_size=5)
            if served_ranked:
                ranked = served_ranked
        _tier_info = {"tier": _hero_tier_name, "area": q.area}

    # v3 — LLM judge (spec §3.6): may only REORDER the served tier's top-10 and
    # pick the hero; raced with a hard 600ms deadline; late/invalid/down -> the
    # deterministic order ships untouched. Skipped under no_llm (golden harness
    # stays free + deterministic). Gated on FINDER_JUDGE=1 on top of v3.
    _judge_reasons: dict | None = None
    if (_os.environ.get("FINDER_RANKING_V3") == "1"
            and _os.environ.get("FINDER_JUDGE") == "1"
            and not no_llm and ranked):
        from src.services.finder.judge import judge_rerank
        _digest_cands = [{
            "score": round((r.get("_score") or {}).get("score") or 0.0, 3),
            "distance_km": (r.get("_score") or {}).get("distance_km"),
            "tags": (((r.get("attributes") or {}).get("derived") or {}).get("categories")
                     or (r.get("attributes") or {}).get("serves_as") or []),
            "rating": ((r.get("sources") or {}).get("google") or {}).get("rating"),
            "reviews": ((r.get("sources") or {}).get("google") or {}).get("reviewCount"),
            "price_tier": (r.get("attributes") or {}).get("price_tier"),
        } for r in ranked[:10]]
        _intent_summary = {"raw": q.raw, "area": q.area,
                           "cuisines": q.cuisine_tokens or [],
                           "dishes": q.signature_dish_tokens or []}
        # JUDGE_MODE (default "background"): serve the deterministic order NOW
        # and warm the day-cache off the request path — the next identical ask
        # gets the judged order instantly; nobody waits on the model. "race"
        # restores the old await-with-deadline behaviour (JUDGE_DEADLINE_S).
        if _os.environ.get("JUDGE_MODE", "background") == "race":
            _verdict = await judge_rerank(_intent_summary, _digest_cands)
        else:
            from src.services.finder.judge import cached_verdict, warm_judge
            _verdict = cached_verdict(_intent_summary, _digest_cands)
            if _verdict is None:
                asyncio.create_task(warm_judge(_intent_summary, _digest_cands))
        log.info("judge mode=%s landed=%s",
                 _os.environ.get("JUDGE_MODE", "background"), bool(_verdict))
        if _verdict:
            # Verdict uses 1-based candidate ids (token-lean contract) — map
            # back to the docs, hero first; reasons re-keyed by slug for the
            # response/receipts.
            _top = ranked[:10]
            _ids = [int(x) for x in _verdict["order"]]
            _judged = [_top[i - 1] for i in _ids if 1 <= i <= len(_top)]
            _hero_doc = _top[int(_verdict["hero"]) - 1]
            _judged = [_hero_doc] + [d for d in _judged if d is not _hero_doc]
            ranked = _judged + ranked[10:]
            _reasons_by_slug = {
                _top[int(k) - 1].get("finderSlug"): str(v)
                for k, v in (_verdict.get("reasons") or {}).items()
                if str(k).isdigit() and 1 <= int(k) <= len(_top)
            }
            _judge_reasons = _reasons_by_slug or None

    # Near-me proximity ordering (hotfix 2026-06-14): for an AREA-LESS query with
    # coords, the diner asked for what's NEAREST — order the served list by
    # proximity BAND first (5m → 30m → 70m → 100m → 150m → 200m → onwards) with
    # quality breaking ties WITHIN a band. Runs AFTER the judge so proximity is
    # authoritative for near-me; named-area queries are untouched (they rank by
    # quality/relevance within the chosen area). Stable on score as tiebreak.
    if (_os.environ.get("FINDER_RANKING_V3") == "1" and not q.area
            and req.context.lat is not None and req.context.lng is not None and ranked):
        from src.services.finder.scoring import proximity_band_index
        ranked.sort(key=lambda d: (
            proximity_band_index((d.get("_score") or {}).get("distance_km")),
            -((d.get("_score") or {}).get("score") or 0.0),
        ))

    # Confidence floor — demand a real positive signal ONLY for SOFT asks
    # (dish/specialty/activity are soft-scored, so a no-signal top pick would be
    # a guess). Hard-filter asks (bar/seating/dietary) already guarantee every
    # survivor matches, so a "bar in Worli" should return the best bar, not
    # no_match (audit 2026-05-30 — bar-only queries were over-rejecting).
    floor_strict = bool(
        q.signature_dish_tokens or q.specialty_cuisine_token or q.activity_tokens
    )
    use_score_floor = _os.environ.get("FINDER_RANKING_V2") != "1"
    strict_signal_found = (
        not floor_strict
        or not use_score_floor
        or any(has_strict_signal(candidate, q) for candidate in ranked)
    )
    if use_score_floor and strict_signal_found and floor_strict:
        ranked = [candidate for candidate in ranked if has_strict_signal(candidate, q)]

    top = ranked[0]
    top_score_val = top["_score"]["score"]

    scores_summary = {r["finderSlug"]: r["_score"] for r in ranked[:10]}

    # v2 owns its no_match decision via the relevance-set gate above; the v1
    # score-magnitude floor (STRICT_MIN_SCORE) is calibrated for v1's additive
    # scale and would wrongly reject v2's relevant-but-modest-score picks.
    if use_score_floor and (
        not strict_signal_found or not has_acceptable_match(top_score_val, floor_strict)
    ):
        alternatives = ranked[:3]
        rec_id = await _log_recommendation(
            device_id, q, ranked, None,
            [a["finderSlug"] for a in alternatives],
            scores_summary, "no_match", no_match=True,
            session_id=req.sessionId,
        )
        return _no_match_response(
            q, rec_id, alternatives=alternatives, relaxed=relaxed_steps,
        )

    # Hero diversity — rotate the hero among the top near-equal matches (seeded
    # by device + day) so a broad query doesn't show the same place to everyone.
    # BUT a SPECIFIC dish/cuisine ask ('biryani in andheri', 'shawarma') wants
    # the BEST match deterministically — rotation was demoting the retrieved
    # specialist (Biryani By Kilo) out of #1 in favour of a near-equal
    # generalist, the exact 'right answer sitting in backup' launch bug
    # (2026-06-13). For high-specificity v3 queries on the first band, the hero
    # is ranked[0] (the identity-specialist the scorer already lifted).
    _deterministic_hero = (
        _os.environ.get("FINDER_RANKING_V3") == "1"
        and req.resultBand == 0
        and _query_specificity(q) >= 0.85
    )
    # Near-me (area-less + coords): the served list is already proximity-sorted
    # (nearest-band first). Take it AS-IS — hero = nearest, backups = next
    # nearest — no rotation/diversity, which would scramble the proximity order
    # the diner explicitly asked for (hotfix 2026-06-14).
    _nearme_order = (
        _os.environ.get("FINDER_RANKING_V3") == "1"
        and req.resultBand == 0
        and not q.area
        and req.context.lat is not None and req.context.lng is not None
    )
    if _os.environ.get("FINDER_RANKING_V2") == "1":
        from src.services.finder.ranking.assemble import tier_label
        if _deterministic_hero or _nearme_order:
            pick = ranked[0]
            _shown5 = ranked[:5]
        else:
            pick, _shown5 = _hero_for_band(ranked, req.resultBand, device_id, _today_ist(), req.rotateSeed)
        _tier_label = tier_label(req.resultBand)
    else:
        band = _diversity_band(ranked, floor_strict, q=q)
        pick = band[_pick_hero_index(device_id, _today_ist(), len(band))]
        _tier_label = None
    rest = [r for r in ranked if r is not pick]
    from src.services.finder.card_enrich import fair_slate, premium_spread_slate
    # Spread the slate across price tiers when the user expressed an experience
    # but no explicit price (so they see the range); else the normal fair slate.
    # Broadened trigger: soft experience words (_PREMIUM_INTENT_RE) or an
    # occasion field trigger the spread even when intent_serves_as returns None
    # (those soft words don't prune but should still show the price range).
    _experience_q = bool(
        (q.raw and _PREMIUM_INTENT_RE.search(q.raw))
        or getattr(q, "occasion", None)
        or intent_serves_as(q)
    )
    # Plan 4 — rotate the hidden-gem backup slot for VAGUE queries so a broad ask
    # doesn't pin the same gem every time. Seeded by device+day (salted ":gem" so
    # it doesn't lockstep with the hero index). Flag-gated; None elsewhere = today.
    gem_override = None
    if _os.environ.get("FINDER_RANKING_V2") == "1":
        from src.services.finder.ranking.assemble import is_vague
        if is_vague(q):
            from src.services.finder.card_enrich import top_gems
            gems = top_gems(pick, rest, n=GEM_ROTATE_N)
            if gems:
                gi = _pick_hero_index(f"{device_id}:gem", _today_ist(), len(gems))
                gem_override = gems[gi]
    _backup_k = 4 if _os.environ.get("FINDER_RANKING_V2") == "1" else 3
    if _os.environ.get("FINDER_RANKING_V2") == "1":
        # Plan 6 — the shown set IS the literal result band ("our top N"), so the
        # bands stay transparent and "best 5" means the actual top 5. _shown5 = the
        # rotated hero + the band's next 4 (supersedes the Plan-4 diverse slate /
        # gem slot for the v2 answer; the band rotation now spreads footfall).
        backups = [b for b in _shown5 if b is not pick][:_backup_k]
    elif getattr(q, "price_intent", None) is None and _experience_q:
        backups = premium_spread_slate(pick, rest, q, k=_backup_k, gem_override=gem_override)
    else:
        backups = fair_slate(pick, rest, k=_backup_k, gem_override=gem_override)
    # near_miss = honourable mentions NOT already shown as backups. diverse_alternates
    # can reach past ranked[3], so a fixed ranked[3:6] slice could repeat a backup on
    # the /finder results page — exclude the chosen backups by identity.
    backup_ids = {id(b) for b in backups}
    near_miss = [
        NearMissCandidate(
            slug=r["finderSlug"],
            name=r["name"],
            area=r.get("area", ""),
            would_match_if=explain_why_not_top(r, pick, q),
            score=r["_score"]["score"],
        )
        for r in rest if id(r) not in backup_ids
    ][:3]  # 3 honourable mentions below the pick, disjoint from backups

    confidence = derive_confidence(pick["_score"], relaxed_steps)
    # explain() also does a blocking Anthropic call — offload it too.
    why = await asyncio.to_thread(explain, pick, q)

    rec_id = await _log_recommendation(
        device_id, q, ranked,
        pick["finderSlug"],
        [b["finderSlug"] for b in backups],
        scores_summary, confidence,
        session_id=req.sessionId,
    )

    # v3.2b — write back to session (A3.1) so follow-up queries can refer
    # back to the previous turn. Fails silently on Mongo error — session
    # memory is a nice-to-have, never block scoring.
    if req.sessionId:
        from src.services.finder.session import append_to_session
        await append_to_session(
            req.sessionId, device_id, req.rawQuery, q, pick["finderSlug"],
        )

    _allergen_msg = allergen_confirm(q)
    _rank_of = {d["finderSlug"]: i + 1 for i, d in enumerate(ranked)}
    pick_out = _to_out(pick, q)
    pick_out.rank = _rank_of.get(pick.get("finderSlug"))
    pick_out.confirmDietary = dietary_confirm(pick, q)
    pick_out.allergenConfirm = _allergen_msg
    backups_out = []
    for b in backups:
        bo = _to_out(b, q)
        bo.rank = _rank_of.get(b.get("finderSlug"))
        bo.confirmDietary = dietary_confirm(b, q)
        bo.allergenConfirm = _allergen_msg
        backups_out.append(bo)
    return RecommendResponse(
        pick=pick_out,
        backups=backups_out,
        why=why,
        confidence=confidence,  # type: ignore[arg-type]
        query_struct=q,
        recId=rec_id,
        near_miss=near_miss,
        relaxed=relaxed_steps,
        tierLabel=_tier_label,
        tierInfo=_tier_info,
        thin=_thin,
        widenAvailable=_widen_available,
        judgeReasons=_judge_reasons,
    )
