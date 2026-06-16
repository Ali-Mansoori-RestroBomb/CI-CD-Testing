"""Deterministic ranking for v0 — no LLM in the scoring path.

v3 (2026-05-28): two-phase ranking per docs/finder/v0-ranking-spec.md.
Layer 1 (hard constraints) lives in the orchestrator's Mongo filter —
this module only scores the SURVIVORS. Layer 2 (trust) and Layer 3
(Indian context) are computed here as an additive sum, deliberately
small components so a single matching activity / specialty can move
a doc above the confidence floor.

Reads v3 fields from `doc["attributes"][...]` (NOT
`doc["attributes"]["enrichment"][...]`) — `attach_enrichment` writes
the full EnrichedAttributes dump at attributes top-level, with the
enrichment-metadata blob at attributes.enrichment.
"""
from datetime import date, datetime, timedelta, timezone
import math
import os
import re
import time

from src.models.finder import StructuredQuery
from src.services.finder.recency import recent_review_ratio

# ── v3 evidence-honest quality math ───────────────────────────────────────────
# Imported lazily inside the v3 branch (flag check at call time, same pattern
# as FINDER_RANKING_V2). The import is module-level for clarity but the branch
# only executes when FINDER_RANKING_V3=1 so there is zero cost for the v2 path.
try:
    from src.services.finder.evidence import (
        cohort_mean as _cohort_mean,
        shrunk_rating as _shrunk_rating,
        earned_gap_discount_from_summary as _earned_gap_discount_from_summary,
        negative_signal_factor_from_doc as _neg_signal_factor_from_doc,
    )
    _EVIDENCE_AVAILABLE = True
except ImportError:  # pragma: no cover — guard during partial installs
    _EVIDENCE_AVAILABLE = False


# "rooftop" isn't a structured enrichment attribute, but ~66 Mumbai docs carry
# it in the name/description. Match against that text so rooftop queries return
# actual rooftop venues instead of no_match (audit 2026-05-30 engine gap).
_ROOFTOP_QUERY_RE = re.compile(
    r"\b(?:rooftop|roof\s*top|terrace|al\s*fresco|open[\s-]*air|sky\s*bar|sky\s*lounge|sky\s*deck)\b",
    re.IGNORECASE,
)
_ROOFTOP_DOC_RE = re.compile(
    r"rooftop|roof\s*top|terrace|al\s*fresco|sky\s*(?:bar|lounge|deck|view)|"
    r"open[\s-]*air|skyline|panoramic",
    re.IGNORECASE,
)

# "spicy"/heat intent isn't a structured cuisine, so the parser drops it — a
# "spicy" ask then ranked identically to "creamy" (both fell through to trust,
# returning the same mild fine-dining pick). Map the intent to spice-forward
# cuisine families so it actually re-ranks (engine gap, Mira Road, 2026-05-30).
_SPICY_QUERY_RE = re.compile(
    r"\b(?:spicy|spice|spices|teekh[ai]|tikha|chatpata|masaledar|masala|fiery|"
    r"jhal|kara|kolhapuri|schezwan|szechuan|extra\s*hot)\b",
    re.IGNORECASE,
)
_SPICY_CUISINE_RE = re.compile(
    r"north\s*indian|punjabi|mughlai|mughal|andhra|chettinad|hyderabad|biryani|"
    r"tandoor|keba[bp]|dhaba|kolhapuri|malvani|sichuan|schezwan|szechuan|"
    r"chinese|thai|korean|mexican|tikka|chaat",
    re.IGNORECASE,
)

# "dessert/ice-cream/shake" intent isn't a cuisine either, so it was dropped and a
# sweet ask ranked like any other — returning a mild full-meal place. Mirror the
# spicy boost: a sweet intent lifts dessert-forward venues. (Catalog dessert
# coverage backfilled 2026-05-31.)
_SWEET_QUERY_RE = re.compile(
    r"\b(?:dessert|ice[\s-]*cream|icecream|gelato|falooda|kulfi|sundae|"
    r"thick\s*shake|milk\s*shake|shake|sweet|mithai|frozen\s*yog[hu]rt|froyo|"
    r"pastry|cake|waffle|brownie|cheesecake|crepe|donut|doughnut|sweet\s*tooth)\b",
    re.IGNORECASE,
)
_SWEET_CUISINE_RE = re.compile(
    r"ice[\s-]*cream|dessert|gelato|falooda|kulfi|bakery|cake|pastry|patisserie|"
    r"\bcafe\b|café|sweet|mithai|frozen|waffle|juice|shake|confection|creamery|"
    r"chocolate|donut",
    re.IGNORECASE,
)

# ── P4 (2026-06-01) — Experience-intent detection ──────────────────────────
# Fires when the query expresses fine-dining / romantic / occasion intent.
# Mirrors _SWEET_QUERY_RE: a regex over q.raw + an occasion-check fallback.
_EXPERIENCE_QUERY_RE = re.compile(
    r"\b(?:fine[\s-]*dining|fine[\s-]*dine|romantic|date[\s-]*night|anniversary|"
    r"special occasion|intimate dinner|candlelight|tasting menu|chef'?s table|upscale)\b",
    re.IGNORECASE,
)
_EXPERIENCE_SERVES = {"fine_dining", "date_night", "special_occasion"}
_ROMANTIC_AMBIENCE = {"romantic", "classy", "cozy", "intimate", "quiet"}
_PRICE_ORDINAL = {"value": 0, "mid": 1, "premium": 2, "luxury": 3}


def _rooftop_boost(doc: dict, q: StructuredQuery) -> float:
    if not (q.raw and _ROOFTOP_QUERY_RE.search(q.raw)):
        return 0.0
    g = (doc.get("sources") or {}).get("google") or {}
    hay = f"{doc.get('name', '')} {g.get('description', '')}"
    if _ROOFTOP_DOC_RE.search(hay):
        return 2.5  # explicit rooftop ask + this place reads as one
    if (doc.get("attributes") or {}).get("outdoor"):
        return 0.8  # outdoor is a weak proxy
    return 0.0


def _flavor_boost(doc: dict, q: StructuredQuery) -> float:
    """Spice-intent boost. A 'spicy' ask lifts spice-forward cuisines (North
    Indian / Punjabi / Mughlai / Andhra / Indo-Chinese / biryani / tandoor) over
    mild fine-dining or cafes that otherwise win on trust alone. Big enough (2.0)
    to clear a typical trust gap so the refinement actually changes the pick."""
    if not (q.raw and _SPICY_QUERY_RE.search(q.raw)):
        return 0.0
    cuisines = " ".join(doc.get("cuisines") or [])
    g = (doc.get("sources") or {}).get("google") or {}
    hay = f"{cuisines} {doc.get('name', '')} {g.get('description', '')}"
    return 2.0 if _SPICY_CUISINE_RE.search(hay) else 0.0


# Dessert sub-types: (query-word regex, matching-cuisine regex). When the diner
# names a sub-type, venues of THAT exact cuisine get an extra lift so "ice cream"
# returns an ice-cream shop, not just any dessert place that wins on trust.
_SWEET_SUBTYPES = [
    (re.compile(r"ice[\s-]*cream|icecream|gelato|kulfi|sundae", re.IGNORECASE),
     re.compile(r"ice[\s-]?cream|gelato|kulfi|creamery|frozen", re.IGNORECASE)),
    (re.compile(r"falooda", re.IGNORECASE),
     re.compile(r"falooda|kulfi|ice[\s-]?cream", re.IGNORECASE)),
    (re.compile(r"milk\s*shake|milkshake|thick\s*shake|\bshake\b", re.IGNORECASE),
     re.compile(r"shake|juice|smoothie|ice[\s-]?cream", re.IGNORECASE)),
    (re.compile(r"\bcake\b|pastry|bakery|brownie|cheesecake", re.IGNORECASE),
     re.compile(r"bakery|cake|pastry|patisserie", re.IGNORECASE)),
]


def _sweet_boost(doc: dict, q: StructuredQuery) -> float:
    """Sweet-tooth boost. A dessert/ice-cream/shake ask lifts dessert-forward
    venues over full-meal places that win on trust alone. A SUB-TYPE match
    (e.g. 'ice cream' query + an ice-cream-shop cuisine) gets a bigger lift (3.5)
    than a generic dessert match (2.0), so the specific kind wins."""
    if not (q.raw and _SWEET_QUERY_RE.search(q.raw)):
        return 0.0
    # Match the CUISINE TAGS only — not the name — because dessert keywords leak
    # into names of non-dessert places ("Cafe Holiday" is a bar). Google tags real
    # dessert venues reliably ("Ice cream shop", "Dessert restaurant", "Bakery").
    cuisines = " ".join(doc.get("cuisines") or [])
    if not _SWEET_CUISINE_RE.search(cuisines):
        return 0.0
    for q_re, c_re in _SWEET_SUBTYPES:
        if q_re.search(q.raw) and c_re.search(cuisines):
            return 3.5
    return 2.0


# Bar/pub intent → rank a DEDICATED bar (Google tags it "Bar"/"Pub"/"Brewery"/
# "Lounge"/"Sports bar"/...) ABOVE a restaurant that merely also serves alcohol.
# The bar_required hard filter only gates "serves alcohol"; this is what makes a
# real bar win for "drink beer near beach". Cuisine-tag based so it needs no
# enrichment; enrichment serves_as="drinks_bar" is a softer fallback.
BAR_CUISINE_RE = re.compile(
    # a DRINKS bar — the bare 'bar' alt excludes food-bars (snack/juice/milk/
    # salad/hookah/tea/sandwich bar) via fixed-width negative lookbehinds, so
    # 'Shree Swami Samarth Snack bar' no longer satisfies a 'rooftop bar' ask.
    r"\b(?:pub|brewery|brew\s*pub|micro\s*brewery|gastro\s*pub|tap\s*room|"
    r"tavern|lounge|cocktail|speak\s*easy|sports\s*bar|wine\s*bar|beer\s*bar|"
    r"(?<!snack )(?<!juice )(?<!milk )(?<!salad )(?<!hookah )(?<!sandwich )(?<!tea )bar)\b",
    re.IGNORECASE,
)
BAR_FIT_WEIGHT = 3.0


def _bar_fit(doc: dict, q: StructuredQuery) -> float:
    """1.0 when the diner explicitly wants a bar/pub/drinks AND the doc's Google
    cuisines tag it as a dedicated bar; 0.6 for an enrichment-only drinks venue;
    0.0 otherwise (or when there's no bar intent). Gated on q.bar_required so
    non-bar queries are entirely unaffected."""
    if not getattr(q, "bar_required", False):
        return 0.0
    cuisines = " ".join(str(c) for c in (doc.get("cuisines") or []))
    if BAR_CUISINE_RE.search(cuisines):
        return 1.0
    serves = [str(s).lower() for s in ((doc.get("attributes") or {}).get("serves_as") or [])]
    if "drinks_bar" in serves:
        return 0.6
    return 0.0


# Category-type cuisine tokens — specific Google CATEGORIES a diner asks for by
# TYPE ("healthy/protein"→health food, "seafood", "bbq", "cafe", "bakery", …),
# distinct from broad cuisines (italian/chinese) the soft cuisine_match handles.
# When the ask is one of these TYPES, the relevance gate alone can't out-pull a
# popular GENERIC spot (e.g. "healthy near me" returned a Cafe & Bar over a 4.7★
# health-food restaurant). So lift the matching TYPE with a strong, ungated,
# post-confidence boost — the same shape as bar_fit. Cuisine-tag based → works
# with NO enrichment.
_CATEGORY_CUISINE_TOKENS = {
    "health food", "salad", "healthy", "vegan", "seafood", "barbecue", "grill",
    "bakery", "patisserie", "street food", "chaat", "fast food", "burger",
    "buffet", "cafe", "coffee",
}
CATEGORY_FIT_WEIGHT = 3.0


def _category_fit(doc: dict, q) -> float:
    """1.0 when the diner asked for a category TYPE and the doc's Google cuisine
    IS that type; 0.0 otherwise (or no category intent). Ungated."""
    q_cat = {c for c in (getattr(q, "cuisine_tokens", None) or []) if c in _CATEGORY_CUISINE_TOKENS}
    if not q_cat:
        return 0.0
    doc_cuis = " ".join(str(c) for c in (doc.get("cuisines") or [])).lower()
    return 1.0 if any(t in doc_cuis for t in q_cat) else 0.0


def _experience_fit(attrs: dict, q) -> float:
    """1.0 when the query wants a fine-dining/occasion experience and the doc's
    serves_as says it IS one; 0.5 on romantic-ambience-only match; 0.0 otherwise
    or when the query has no experience intent / doc un-enriched."""
    has_intent = bool(q.raw and _EXPERIENCE_QUERY_RE.search(q.raw)) or \
        getattr(q, "occasion", None) in ("date", "celebration")
    if not has_intent:
        return 0.0
    serves = {s for s in (attrs.get("serves_as") or [])}
    if serves & _EXPERIENCE_SERVES:
        return 1.0
    ambience = {a for a in (attrs.get("ambience") or [])}
    if ambience & _ROMANTIC_AMBIENCE:
        return 0.5
    return 0.0


def _price_fit(attrs: dict, q) -> float:
    """Bidirectional price match. +lift toward the user's price_intent, small
    demerit for the opposite extreme. 0.0 when no price_intent or no price_tier."""
    intent = getattr(q, "price_intent", None)
    tier = attrs.get("price_tier")
    if not intent or tier not in _PRICE_ORDINAL:
        return 0.0
    if intent == "cheap":
        # Gentle demerit: nudge expensive tiers down without sacrificing the
        # PRIMARY intent (e.g. "romantic" must still beat "cheap" — a cheap dosa
        # joint is not a romantic-date answer). Calibrate the exact balance with
        # real queries (TODO: weight sweep) rather than over-correcting blind.
        return {"value": 1.0, "mid": 0.5, "premium": -0.2, "luxury": -0.5}[tier]
    # premium
    return {"luxury": 1.0, "premium": 0.7, "mid": -0.2, "value": -0.5}[tier]


# Best Value (2026-06-03) — paisa-vasool. cheapness, NOT a price ordinal: value
# tier is maximally cheap (1.0), luxury is zero-value-per-rupee (0.0).
_VALUE_CHEAPNESS = {"value": 1.0, "mid": 0.6, "premium": 0.2, "luxury": 0.0}


def _value_fit(attrs: dict, q) -> float:
    """Most-loved-per-rupee. 0.0 unless value_intent; 0.0 without price_tier
    (neutral pre-v7-enrichment). love × cheapness — high love + cheap = high
    value. Distinct from _price_fit (which just lifts low price): this is
    quality-per-rupee, so a loved cheap place beats both a loved pricey place
    AND a meh cheap place."""
    if not getattr(q, "value_intent", False):
        return 0.0
    tier = (attrs or {}).get("price_tier")
    if not tier:
        return 0.0
    love = float((attrs or {}).get("genuine_love") or 0.0)
    return love * _VALUE_CHEAPNESS.get(tier, 0.0)


# P-vibe — a loud/party venue is WRONG for an intimate ask (date/solo/romantic).
# These places win on raw review volume (e.g. a 9k-review live-music lounge for a
# "romantic date" query), so a deliberate demerit is needed to let quieter,
# genuinely-intimate spots surface. Only fires for intimate intents; lively
# occasions (drinks/friends) WANT this energy and are untouched.
_INTIMATE_OCCASIONS = {"date", "solo"}
_LOUD_AMBIENCE = {"lively", "loud", "energetic", "party", "buzzing"}
_LOUD_CUISINE_RE = re.compile(
    r"night\s*club|nightclub|live music|event venue|sports bar|lounge bar|"
    r"\bclub\b|hookah|party|disco|brewery|microbrewery",
    re.IGNORECASE,
)


def _vibe_mismatch(attrs: dict, doc: dict, q) -> float:
    """1.0 when the diner wants an intimate vibe (occasion date/solo OR mood
    'romantic') but the place reads loud/party — noisy, DJ/live-music, or a
    club/lounge-bar/event-venue by its Google tags. 0.0 otherwise (and for
    lively occasions, which want the energy)."""
    occ = getattr(q, "occasion", None)
    moods = {m.lower() for m in (getattr(q, "mood", None) or [])}
    if occ not in _INTIMATE_OCCASIONS and "romantic" not in moods:
        return 0.0
    noise = (attrs.get("noise_level") or attrs.get("noiseLevel") or "").lower()
    amb = {a.lower() for a in (attrs.get("ambience") or [])}
    cuisines = " ".join(doc.get("cuisines") or [])
    loud = (
        noise in {"loud", "lively", "high"}
        or attrs.get("dj") or attrs.get("live_music") or attrs.get("liveMusic")
        or bool(amb & _LOUD_AMBIENCE)
        or bool(_LOUD_CUISINE_RE.search(cuisines))
    )
    return 1.0 if loud else 0.0


OCCASION_WEIGHTS = {
    "date":        {"ambience": 0.50, "music": 0.05, "bar": 0.10, "outdoor": 0.15, "quiet": 0.20, "group": 0.00},
    "drinks":      {"ambience": 0.15, "music": 0.20, "bar": 0.40, "outdoor": 0.10, "quiet": 0.00, "group": 0.15},
    "friends":     {"ambience": 0.25, "music": 0.20, "bar": 0.15, "outdoor": 0.10, "quiet": 0.00, "group": 0.30},
    "family":      {"ambience": 0.30, "music": 0.00, "bar": 0.00, "outdoor": 0.10, "quiet": 0.20, "group": 0.40},
    "solo":        {"ambience": 0.40, "music": 0.00, "bar": 0.05, "outdoor": 0.15, "quiet": 0.30, "group": 0.10},
    "celebration": {"ambience": 0.35, "music": 0.15, "bar": 0.15, "outdoor": 0.10, "quiet": 0.00, "group": 0.25},
}

NICE_AMBIENCE = {"cozy", "aesthetic", "romantic", "classy", "chill"}

# ── Layer 2 — Trust scoring weights (per spec) ─────────────────────────
DISH_MATCH_WEIGHT = 3.0
SPECIALTY_MATCH_WEIGHT = 2.5
# Broad-cuisine match (italian/chinese/north indian/…) — additive REWARD that
# complements the multiplicative relevance gate below. Substring match of a
# query cuisine_token against the doc's Google category string ("Italian
# restaurant"). Part B (2026-06-03 relevance-gate fix).
CUISINE_MATCH_WEIGHT = 2.5
REVIEW_SPECIFICITY_WEIGHT = 2.0
CROSS_SOURCE_CONSENSUS_WEIGHT = 1.5
ORGANIC_BUZZ_WEIGHT = 1.5
RECENCY_FACTOR_WEIGHT = 1.0
FIRST_PARTY_LIFT_WEIGHT = 2.0
PROMO_PENALTY = -2.0
GENERIC_REVIEWS_PENALTY = -1.0
SINGLE_SOURCE_PENALTY = -0.5

# ── Part B (2026-06-03) — multiplicative RELEVANCE GATE ────────────────
# Relevance must GATE quality, not just add to it. The flat additive sum is
# dominated by ~14–16 of always-on quality weight (genuine_love, bayes,
# footfall, review_specificity, first_party…), so on a food/cuisine ask the
# winner was decided by quality alone and could be entirely off-cuisine (a
# North Indian place winning a "cheesy"/"italian" query). _relevance_factor
# multiplies the quality/relevance composite: 1.0 when the doc matches the
# food intent (or the query carries NO food intent — vague/value/premium are
# untouched), REL_GATE_FLOOR when there IS food intent and the doc misses it.
REL_GATE_FLOOR = 0.35

# DEDICATED dessert/sweet venues (NOT "cafe"/"coffee" — those serve savoury too).
# A savoury dish asked at one of these is an incidental match (bakery lists a
# burger) and gets demoted below dedicated savoury spots.
_DESSERT_ONLY_RE = re.compile(
    r"\bbakery\b|cake\s*shop|\bcake\b|patisserie|ice[\s-]*cream|gelato|"
    r"dessert\s*(?:shop|restaurant|parlou?r)|sweet\s*shop|mithai|confectioner|"
    r"creamery|frozen\s*yog[hu]rt|froyo|chocolate\s*shop|donut|doughnut",
    re.IGNORECASE,
)
_DESSERT_MISMATCH_FACTOR = 0.18  # below REL_GATE_FLOOR — a savoury ask at a bakery is wrong

# ── Layer 3 — Indian context weights (per spec) ────────────────────────
OCCASION_FIT_WEIGHT = 1.5
DIETARY_FIT_WEIGHT = 1.0
COHORT_QUALITY_WEIGHT = 1.0
SPECIALTY_STRENGTH_WEIGHT = 1.5
NEGATIVE_SIGNAL_PENALTY = -1.5

# ── v3.2 (2026-05-29) — Near-me location-aware weighting ───────────────
# In Mumbai, 5km = 1 hour in traffic. Users care a lot about proximity.
# Formula (within the hard radius — beyond 8km docs are HARD-EXCLUDED at
# the Mongo filter level by build_base_filter, not penalised here):
#   within 1km          → +1.0 (strong boost — walk-friendly)
#   1 to 3km            → 0    (neutral — short ride)
#   3 to 8km            → -1.0 × (distance_km - 3)  (steeper than v3.2a)
#   beyond 8km          → soft penalty for area-named queries (not relaxed)
# Calibration note (v3.2b): v3.2a had per-km -0.5 with -3.5 cap which let
# high-trust far places (Thane biryani) beat close mediocre places when
# user was at Borivali. Steepened to -1.0/km AND added hard radius cutoff
# in orchestrator.build_base_filter for area-less queries.
DISTANCE_NEAR_BOOST = 1.0       # within 1km (legacy; superseded by _PROXIMITY_BANDS)
DISTANCE_NEUTRAL_KM = 3.0       # tolerance — no penalty under this
DISTANCE_FAR_PENALTY_PER_KM = -1.0
DISTANCE_MAX_PENALTY = -6.0     # cap so distance can't dominate quality
DISTANCE_HARD_RADIUS_KM = 8.0   # area-less queries hard-exclude beyond this

# Graduated near-me proximity preference (hotfix 2026-06-14). For area-LESS
# "near me" queries the old code gave a FLAT +1.0 to everything within 1km, so
# a place 5 m away and one 900 m away scored identically — quality alone broke
# the tie and the truly-nearest spot rarely won. Now the closest band scores
# highest and quality only breaks ties WITHIN a band. Bands in km, descending:
# 5 m → 30 m → 70 m → 100 m → 150 m → 200 m → (taper to 1 km). The boost ladder
# is wide enough to dominate the typical quality spread among nearby places, so
# proximity leads for near-me. Only applies when the diner shared coords AND did
# not name an area (situational.py zeros it for named-area queries).
_PROXIMITY_BANDS = (
    (0.005, 3.0),   # ≤ 5 m   — you're at the door
    (0.030, 2.5),   # ≤ 30 m
    (0.070, 2.0),   # ≤ 70 m
    (0.100, 1.6),   # ≤ 100 m
    (0.150, 1.3),   # ≤ 150 m
    (0.200, 1.0),   # ≤ 200 m
    (1.000, 0.5),   # ≤ 1 km  — taper for "still nearby"
)


# Fine close-range bands (the diner's spec) + coarse ~200m buckets onwards, so
# near-me stays nearest-first across the WHOLE range (never a 2.8km pick above a
# 1.1km one) while quality only breaks ties WITHIN a band.
_SORT_FINE_BANDS_KM = (0.005, 0.030, 0.070, 0.100, 0.150, 0.200)
_SORT_COARSE_BUCKET_KM = 0.200  # ~200m buckets beyond the fine range


def proximity_band_index(distance_km: float | None) -> int:
    """Lower = closer. ≤5m=0, ≤30m=1, ≤70m=2, ≤100m=3, ≤150m=4, ≤200m=5, then
    ~200m buckets onwards (continuous nearest-first); unknown distance sorts
    last. Used to sort area-less 'near me' results nearest-band-first."""
    if distance_km is None:
        return 10_000
    for i, radius_km in enumerate(_SORT_FINE_BANDS_KM):
        if distance_km < radius_km:
            return i
    return len(_SORT_FINE_BANDS_KM) + int(distance_km / _SORT_COARSE_BUCKET_KM)

# ── P0.2 (2026-06-01) — Occasion vibe fit weight ──────────────────────────────
# Additive post-confidence term keyed on q.occasion (the "date"/"celebration"/
# etc. vibe axis) — distinct from comps["occasion_fit"] which keys on
# q.indian_occasion membership.  Neutral (0.0) when q.occasion is None.
OCCASION_VIBE_WEIGHT = 1.5

# ── P4 (2026-06-01) — Dual-axis ranking weights ────────────────────────────
# Both are post-confidence additive boosts (mirror _sweet_boost/_flavor_boost).
# Both are zero-by-default for plain value-segment / no-intent queries.
EXPERIENCE_FIT_WEIGHT = 3.0   # fine-dining / occasion / romantic intent
PRICE_FIT_WEIGHT = 2.5        # bidirectional: cheap → lifts value/mid; premium → lifts luxury/premium
VALUE_FIT_WEIGHT = 3.0        # paisa-vasool: love × cheapness, intent-gated — peer of dish/genuine_love, reorders value queries without dominating
VIBE_MISMATCH_WEIGHT = -3.5   # intimate ask × loud/party venue — strong enough to sink a high-volume party bar

# ── Stage C (2026-06-01) — Fair-ranking / Review-Intelligence weights ──
GENUINE_LOVE_WEIGHT = 4.0          # heaviest QUALITY term — replaces naive stars
GEM_BONUS_WEIGHT = 2.5             # gated to the moderate review band
FOOTFALL_WEIGHT = 1.0             # real busyness (review-independent)
BAYES_RATING_WEIGHT = 2.0          # quality floor; volume is a tiebreaker
GAP_DISCOUNT_WEIGHT = -3.0         # gap test (inflated headline)
DISTRIBUTION_PENALTY_WEIGHT = -2.0 # manufactured (no complainer tail)

BAYES_PRIOR_MEAN = 4.0             # m — the catalog's rough average
BAYES_PRIOR_COUNT = 50             # C — shrink strength (caps volume's pull)
# Volume-confidence prior for the text-love terms (genuine_love + gem_signal).
# These are read raw from a handful of reviews, so a tiny inflated place
# (e.g. 4.9★/42 reviews, genuine_love 0.72) used to dominate. Multiply both by
# count/(count+VOLUME_CONF_PRIOR) so low-review text-love is discounted while
# high-volume keeps near-full credit: 15→0.16, 42→0.34, 200→0.71, 2000→0.96.
VOLUME_CONF_PRIOR = 80             # fraud guard — shrink-strength for text-love volume confidence
GEM_BAND_MIN = 30                  # gem bonus only where the read sample IS
GEM_BAND_MAX = 500                 #   most of the reviews (hard to fully fake)
GAP_TEST_THRESHOLD = 0.3           # aggregate − sample_implied beyond this discounts
DISTRIBUTION_MIN_VOLUME = 200      # distribution shape only meaningful at volume
DISTRIBUTION_CLEAN_PCT = 0.02      # <2% low-star on a busy place = manufactured

# ── First-party signal (Supabase), distinct taggers per restaurant 0..3.0 ──
# LAUNCH PERF (2026-05-30): this used to do a SYNCHRONOUS Supabase round-trip
# PER candidate (up to 100) inside the scoring loop, on the event loop — that's
# seconds of blocking per /recommend and a guaranteed meltdown at launch scale.
# Now: ONE batched query per request (prefetch_first_party), via a singleton
# client, behind a TTL cache shared across requests; the orchestrator runs the
# prefetch in a thread BEFORE scoring, and _first_party_lift is a pure cache
# read in the hot loop.
#
# DISTINCT users (not raw events): the device-id is client-controlled/spoofable,
# so counting raw events let an attacker rotate the header to push any place to
# #1 (audit C2). Distinct users + the Node IP rate-limiter bound this.
_FP_TTL_SECONDS = float(os.environ.get("FINDER_FP_TTL", "300"))
_fp_cache: dict[str, tuple[float, float]] = {}  # slug -> (value, expires_at)
_sb_singleton = None


def _sb_client():
    global _sb_singleton
    if _sb_singleton is None:
        sb_url = os.environ.get("SUPABASE_URL")
        sb_key = os.environ.get("SUPABASE_SERVICE_KEY")
        if not (sb_url and sb_key):
            return None
        from supabase import create_client
        _sb_singleton = create_client(sb_url, sb_key)
    return _sb_singleton


def reset_first_party_cache() -> None:
    """Compat no-op — the first-party cache is now TTL-based and shared across
    requests, so it needs no per-request clearing. Kept because the orchestrator
    still calls it."""
    return


def prefetch_first_party(slugs: list[str]) -> None:
    """Populate the first-party cache for all candidate slugs in ONE batched
    Supabase query (distinct taggers per restaurant), for stale/missing slugs
    only. Best-effort — never raises. The orchestrator calls this via
    asyncio.to_thread BEFORE scoring so it never blocks the event loop."""
    now = time.time()
    want = [s for s in set(slugs) if s and _fp_cache.get(s, (0.0, 0.0))[1] <= now]
    if not want:
        return
    sb = _sb_client()
    if sb is None:
        for s in want:
            _fp_cache[s] = (0.0, now + _FP_TTL_SECONDS)
        return
    try:
        res = (
            sb.table("finder_feedback_events")
            .select("restaurant_id, auth_user_id")
            .in_("restaurant_id", want)
            .filter("auth_user_id", "not.is", "null")
            .limit(20000)
            .execute()
        )
        users: dict[str, set] = {}
        for row in (res.data or []):
            rid = row.get("restaurant_id")
            uid = row.get("auth_user_id")
            # Python-side guard: skip any nulls that slipped through
            if rid and uid:
                users.setdefault(rid, set()).add(uid)
        for s in want:
            _fp_cache[s] = (min(3.0, len(users.get(s, ())) / 10.0), now + _FP_TTL_SECONDS)
    except Exception:
        # Network / RLS / schema miss — cache 0 briefly so we don't hammer it.
        for s in want:
            _fp_cache[s] = (0.0, now + 30.0)


async def prefetch_first_party_mongo(slugs: list[str]) -> None:
    """Mongo-backed first-party prefetch (analytics-store-on-Mongo path). Same
    cache + same value formula (min(3.0, distinct_users/10)) as the Supabase
    prefetch, so ranking is identical given the same data. Best-effort."""
    now = time.time()
    want = [s for s in set(slugs) if s and _fp_cache.get(s, (0.0, 0.0))[1] <= now]
    if not want:
        return
    try:
        from src.services.finder import analytics_store
        counts = await analytics_store.first_party_distinct_users(want)
        for s in want:
            _fp_cache[s] = (min(3.0, counts.get(s, 0) / 10.0), now + _FP_TTL_SECONDS)
    except Exception:
        for s in want:
            _fp_cache[s] = (0.0, now + 30.0)


def _first_party_lift(slug: str) -> float:
    """Pure cache read in the scoring hot loop (no network). Returns the
    prefetched distinct-tagger lift, or 0.0 if not prefetched/expired."""
    v = _fp_cache.get(slug)
    return v[0] if v and v[1] > time.time() else 0.0


def _occasion_vibe_factor(attrs: dict, q) -> float:
    """Revive the dead occasion_fit vibe scorer into the live path.

    Keyed on q.occasion (date/friends/family/solo/drinks/celebration).
    Neutral (0.0) when q.occasion is None.

    Doc attrs in v4 use snake_case keys; occasion_fit reads camelCase, so
    we adapt before delegating.  This is the ONLY place that should bridge
    the two key-conventions — do not duplicate the mapping elsewhere.
    """
    occ = getattr(q, "occasion", None)
    if not occ:
        return 0.0
    adapted = {
        "ambience":      attrs.get("ambience"),
        "dj":            attrs.get("dj"),
        "liveMusic":     attrs.get("live_music") or attrs.get("liveMusic"),
        "bar":           attrs.get("bar"),
        "outdoor":       attrs.get("outdoor"),
        "noiseLevel":    attrs.get("noise_level") or attrs.get("noiseLevel"),
        "groupFriendly": attrs.get("group_friendly") or attrs.get("groupFriendly"),
    }
    return occasion_fit(adapted, occ)


def occasion_fit(attrs: dict, occasion: str | None) -> float:
    """Return a 0..1 fit score for a restaurant given the occasion.

    Inputs use camelCase keys from Mongo (noiseLevel, groupFriendly).
    Kept for legacy callers that score base vibe outside the v3 trust
    layer — the orchestrator no longer multiplies by this.
    """
    if not occasion:
        occasion = "friends"  # neutral default
    w = OCCASION_WEIGHTS[occasion]
    ambience = attrs.get("ambience") or []
    amb_score = 1.0 if any(a in NICE_AMBIENCE for a in ambience) else 0.5
    music_score = 1.0 if (attrs.get("dj") or attrs.get("liveMusic")) else 0.3
    bar_score = 1.0 if attrs.get("bar") else 0.2
    outdoor_score = 1.0 if attrs.get("outdoor") else 0.5
    noise = attrs.get("noiseLevel")
    quiet_score = 1.0 if noise == "quiet" else (0.5 if noise == "moderate" else 0.2)
    group_score = 1.0 if attrs.get("groupFriendly") else 0.3

    return (
        w["ambience"] * amb_score
        + w["music"] * music_score
        + w["bar"] * bar_score
        + w["outdoor"] * outdoor_score
        + w["quiet"] * quiet_score
        + w["group"] * group_score
    )


def blended_public_quality(sources: dict) -> float:
    """Weighted mean public-quality score across google/zomato/swiggy.

    Kept for diagnostic / legacy reasons — v3 no longer multiplies the
    final score by this; quality enters via review_specificity and
    cross_source_consensus instead.
    """
    contribs = []
    weights = []
    for src in ("google", "zomato", "swiggy"):
        s = sources.get(src) or {}
        rating = s.get("rating")
        rc = s.get("reviewCount") or 0
        if not rating or rating <= 0:
            continue
        norm = max(0.0, min(1.0, rating / 5.0))
        w = math.log1p(rc)
        if w == 0:
            continue
        sat = min(1.0, math.log1p(rc) / math.log1p(1000))
        contribs.append(norm * sat)
        weights.append(w)
    if not weights:
        return 0.0
    return sum(c * w for c, w in zip(contribs, weights)) / sum(weights)


def _count_sources_with_data(sources: dict) -> int:
    """Return how many of {google, zomato, instagram} have meaningful data."""
    n = 0
    for src in ("google", "zomato", "instagram"):
        s = sources.get(src) or {}
        if not s:
            continue
        # Any of these signals: rating, reviewCount > 0, mentions
        if (
            s.get("rating")
            or (s.get("reviewCount") or 0) > 0
            or (s.get("mentions") or 0) > 0
            or s.get("organic_mentions_90d")
        ):
            n += 1
    return n


def _recency_factor(sources: dict) -> float:
    """Recency factor in [0.5, 1.0].

    REAL recency: the fraction of sampled Google reviews whose `when` timestamp
    falls within the last 180 days, mapped onto the same [0.5, 1.0] band the old
    fetchedAt heuristic produced — `0.5 + 0.5 * ratio` (ratio 0 -> 0.5 "stale",
    ratio 1 -> 1.0 "fresh"). When no review `when` values are parseable we FALL
    BACK to the original fetchedAt-of-the-scrape heuristic (1.0 if scraped within
    180 days, else 0.5).
    """
    g = sources.get("google") or {}

    # Prefer REAL per-review recency when any `when` is parseable.
    reviews = g.get("reviews") or []
    if reviews:
        # Cap the sample for perf on large review lists.
        sample = reviews[:30] if len(reviews) > 30 else reviews
        ratio = recent_review_ratio(sample, now=date.today(), window_days=180)
        if ratio is not None:
            return 0.5 + 0.5 * ratio

    # Fallback: scrape-time freshness (unchanged legacy behaviour).
    fetched = g.get("fetchedAt")
    if not fetched:
        return 0.5
    try:
        # MongoDB BSON datetime comes back as a datetime; ISO string also possible.
        if isinstance(fetched, str):
            # Trim trailing 'Z' / fractional seconds for fromisoformat
            s = fetched.replace("Z", "+00:00")
            dt = datetime.fromisoformat(s)
        elif isinstance(fetched, datetime):
            dt = fetched
        else:
            return 0.5
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        age = datetime.now(timezone.utc) - dt
        return 1.0 if age <= timedelta(days=180) else 0.5
    except Exception:
        return 0.5


def _bayes_rating(rating, count) -> float:
    """Bayesian-shrunk rating, normalised to 0..1 over the meaningful 3.0–5.0
    band. Shrinking toward (m, C) caps how much raw volume can add: past ~C
    reviews the score barely moves toward the raw rating, so a high-volume
    chain can't bulldoze a strong moderate-volume gem. Neutral (0.0) when the
    place has no rating."""
    try:
        r = float(rating or 0.0)
    except (TypeError, ValueError):
        return 0.0
    if r <= 0:
        return 0.0
    n = int(count or 0)
    bayes = (BAYES_PRIOR_COUNT * BAYES_PRIOR_MEAN + n * r) / (BAYES_PRIOR_COUNT + n)
    return max(0.0, min(1.0, (bayes - 3.0) / 2.0))


def _volume_confidence(count) -> float:
    """Volume-confidence multiplier in [0, 1] for the text-love terms.

    genuine_love / gem_signal are read raw off a handful of reviews, so a tiny
    inflated place can manufacture a high text-love and — because genuine_love
    is the heaviest term — bulldoze real venues (fraud backdoor). Shrinking by
    count/(count+VOLUME_CONF_PRIOR) discounts low-review text-love while leaving
    high-volume places near full credit. None/0 → ~0 (an unreviewed place keeps
    no text-love)."""
    try:
        n = int(count or 0)
    except (TypeError, ValueError):
        return 0.0
    if n <= 0:
        return 0.0
    return n / (n + VOLUME_CONF_PRIOR)


def _distribution_penalty(doc: dict) -> float:
    """1.0 when a high-volume place's 1–5★ histogram is implausibly clean
    (almost no low-star tail) — the manufactured-review signature. 0.0 below
    the volume floor or when the histogram is healthy/absent. Computed over
    ALL reviews (the histogram counts the full set, not our sample)."""
    hist = doc.get("reviewHistogram") or {}
    try:
        counts = {k: int(v) for k, v in hist.items()}
    except (TypeError, ValueError):
        return 0.0
    total = sum(counts.values())
    if total < DISTRIBUTION_MIN_VOLUME:
        return 0.0
    low = counts.get("1", 0) + counts.get("2", 0)
    return 1.0 if (low / total) < DISTRIBUTION_CLEAN_PCT else 0.0


def _gap_discount(attrs: dict, sources: dict) -> float:
    """0..1 discount magnitude. gap = aggregate − sample_implied; when the
    headline rating is materially rosier than what the (critically-sampled)
    review texts imply, the unseen reviews drag it down — hidden
    dissatisfaction the star number hides. Scaled, capped at 1.0. Neutral
    when either side is absent."""
    implied = attrs.get("sample_implied_rating")
    agg = (sources.get("google") or {}).get("rating")
    if implied is None or not agg:
        return 0.0
    try:
        gap = float(agg) - float(implied)
    except (TypeError, ValueError):
        return 0.0
    if gap <= GAP_TEST_THRESHOLD:
        return 0.0
    return min(1.0, (gap - GAP_TEST_THRESHOLD) / 1.5)


def _footfall_lift(sources: dict) -> float:
    """0..1 from Google popularTimes — the mean of each day's peak busyness,
    normalised over 0..100. Review-independent: a place that's actually packed
    can't fake the crowd. Neutral (0.0) when popularTimes is absent (new/small
    places lack it — never penalised)."""
    pt = (sources.get("google") or {}).get("popularTimes") or {}
    if not isinstance(pt, dict) or not pt:
        return 0.0
    peaks = []
    for _day, hours in pt.items():
        if isinstance(hours, dict):
            hours = list(hours.values())
        if isinstance(hours, list):
            nums = [h for h in hours if isinstance(h, (int, float))]
            if nums:
                peaks.append(max(nums))
    if not peaks:
        return 0.0
    return max(0.0, min(1.0, (sum(peaks) / len(peaks)) / 100.0))


def _relevance_factor(doc: dict, q: StructuredQuery) -> float:
    """Multiplicative relevance gate in [REL_GATE_FLOOR, 1.0].

    1.0 (no gate) when the query carries NO food/cuisine/dish intent — vague,
    value ("paisa-vasool"), premium ("fine dining"), occasion, fraud-probe
    queries are UNTOUCHED so quality + vibe decide exactly as before.

    When the query DOES express food intent (a cuisine_token, a
    signature_dish_token, or an explicit specialty_cuisine_token):
      • 1.0 if the doc matches on ANY of dish / broad-cuisine / specialty
      • REL_GATE_FLOOR (0.35) otherwise — demoted but still present, so thin
        areas don't collapse to no_match.
    """
    dish_tokens = {d.lower() for d in (getattr(q, "signature_dish_tokens", None) or []) if d}
    cuis_tokens = {c.lower() for c in (getattr(q, "cuisine_tokens", None) or []) if c}
    specialty = getattr(q, "specialty_cuisine_token", None)
    has_food_intent = bool(dish_tokens or cuis_tokens or specialty)
    if not has_food_intent:
        return 1.0  # vague / value / premium / non-food query → no gate

    attrs = doc.get("attributes") or {}
    doc_dishes = {d.lower() for d in (attrs.get("signature_dishes") or []) if d}
    doc_cuis = " ".join(doc.get("cuisines") or []).lower()
    doc_specialty = attrs.get("specialty_cuisine")

    # A SAVOURY food ask at a DESSERT-ONLY venue (bakery/cake/ice-cream — NOT a
    # cafe, which serves savoury too) is wrong even when it "matches" on volume.
    # Push it BELOW the miss-floor so a dedicated savoury spot wins — even one
    # Google tags 'American restaurant'/'Bar & grill' rather than literally
    # 'burger'. Sweet asks (waffle, cake, ice cream) are untouched — a bakery IS
    # the right answer there.
    is_savoury = not (q.raw and _SWEET_QUERY_RE.search(q.raw))
    if is_savoury and _DESSERT_ONLY_RE.search(doc_cuis):
        return _DESSERT_MISMATCH_FACTOR

    dish_hit = bool(dish_tokens & doc_dishes)
    # substring match — "italian" in "italian restaurant", "pizza" in "pizza restaurant"
    cuis_hit = any(c in doc_cuis for c in cuis_tokens)
    spec_hit = bool(specialty and doc_specialty == specialty)
    if dish_hit or cuis_hit or spec_hit:
        return 1.0  # strong match
    return REL_GATE_FLOOR  # food intent present, doc misses → demoted to floor


def _score_components(
    attrs: dict,
    sources: dict,
    q: StructuredQuery,
    slug: str,
    doc: dict,
    cohort: float | None = None,
) -> dict[str, float]:
    """Compute the raw component dict for one doc.

    cohort: when not None AND FINDER_RANKING_V3=1 is active, the pool's cohort
    mean rating (computed once in score_candidates) is used for the three
    evidence-honest overrides:
      (a) negative_signal_count → replaced by negative_signal_factor_from_doc
          (gated: each signal in the list is already earned; factor applied in
          the indian_context sum in score_one)
      (b) gap_discount → earned_gap_discount_from_summary (requires ≥25 reviews)
      (c) bayes_rating → shrunk_rating(headline, reviews, cohort) mapped to
          the same 0..1 normalised scale as the v2 _bayes_rating
    v2 paths are UNCHANGED when cohort is None (flag off or missing).
    """
    comps: dict[str, float] = {}

    # Layer 2 — Trust ─────────────────────────────────────────────────
    doc_dishes = {d.lower() for d in (attrs.get("signature_dishes") or []) if d}
    query_dishes = {d.lower() for d in (q.signature_dish_tokens or []) if d}
    comps["dish_match"] = float(len(doc_dishes & query_dishes))

    doc_specialty = attrs.get("specialty_cuisine")
    comps["specialty_match"] = 1.0 if (
        q.specialty_cuisine_token and doc_specialty == q.specialty_cuisine_token
    ) else 0.0

    # Part B — broad-cuisine match. Substring match of any query cuisine_token
    # against the doc's Google category string ("Italian restaurant"). Additive
    # REWARD that complements the multiplicative relevance gate.
    q_cuis = {c.lower() for c in (q.cuisine_tokens or []) if c}
    doc_cuis_str = " ".join(doc.get("cuisines") or []).lower()
    comps["cuisine_match"] = 1.0 if any(c in doc_cuis_str for c in q_cuis) else 0.0

    # review_specificity — the spec wants "% of reviews that name a signature
    # dish", which needs review-text mining (roadmap A1.4, not yet built).
    # Until then we use signature-dish DENSITY as a monotonic proxy: a place
    # known for several specific dishes is more "specific" than one with none.
    # NOTE (audit 2026-05-30): the previous formula was `min(1, sig/rc * 100)`
    # which divided by reviewCount and so INVERTED the signal — it rewarded
    # obscure low-review places and penalised popular ones, and made the
    # generic_reviews anti-SEO penalty effectively dead. Replaced with a
    # review-count-independent density proxy. This shifts ranking slightly;
    # re-run the smoke test after this change.
    g = sources.get("google") or {}
    rc = g.get("reviewCount") or 0
    sig_count = len(doc_dishes)
    review_spec = min(1.0, sig_count / 5.0)
    comps["review_specificity"] = review_spec

    # cross_source_consensus — sources / 3
    src_count = _count_sources_with_data(sources)
    comps["cross_source_consensus"] = min(src_count, 3) / 3.0

    # organic_buzz — instagram organic mentions (placeholder, Task 55 lands data)
    insta = (sources.get("instagram") or {})
    organic_mentions = insta.get("organic_mentions_90d") or 0
    comps["organic_buzz"] = math.log1p(organic_mentions) if organic_mentions else 0.0

    # recency_factor — within 180 days = 1.0, else 0.5
    comps["recency_factor"] = _recency_factor(sources)

    # first_party_lift — Supabase finder_feedback_events count / 10, capped at 3
    comps["first_party_lift"] = _first_party_lift(slug)

    # Penalties
    g_is_sponsored = bool(g.get("is_sponsored"))
    z_is_promoted = bool((sources.get("zomato") or {}).get("is_promoted"))
    comps["promo_penalty"] = 1.0 if (g_is_sponsored or z_is_promoted) else 0.0

    # generic_reviews — the SEO-farm pattern: lots of reviews, zero identifiable
    # signature dishes. (Re-derived alongside the review_specificity fix above.)
    comps["generic_reviews"] = 1.0 if (rc > 1000 and sig_count == 0) else 0.0

    comps["single_source_only"] = 1.0 if src_count == 1 else 0.0

    # Layer 3 — Indian context ────────────────────────────────────────
    doc_occ = attrs.get("indian_occasions") or []
    comps["occasion_fit"] = 1.0 if (q.indian_occasion and q.indian_occasion in doc_occ) else 0.0

    # v3.1 — Activity match bonus. When the query mentions a specific
    # activity (cricket/karaoke/live music), docs whose enrichment tagged
    # them with that activity should outrank generic ones. This is what
    # closes the Worli-cricket gap — TAP Resto Bar has activities=
    # ['sports_screening'], a generic Asian restaurant doesn't.
    doc_acts = set(attrs.get("activities") or [])
    qa = set(q.activity_tokens or [])
    comps["activity_match"] = float(len(qa & doc_acts))

    doc_diet = set(attrs.get("dietary_nuance") or [])
    qd = set(q.dietary_strict or [])
    comps["dietary_fit"] = 1.0 if (qd and qd.issubset(doc_diet)) else 0.0

    cohort_q = attrs.get("reviewer_cohort_quality")
    comps["cohort_quality"] = float(cohort_q) if cohort_q is not None else 0.5

    # specialty_strength keyed on the queried specialty (0..1)
    strength_map = attrs.get("specialty_strength") or {}
    if q.specialty_cuisine_token and isinstance(strength_map, dict):
        comps["specialty_strength"] = float(strength_map.get(q.specialty_cuisine_token, 0.0))
    else:
        comps["specialty_strength"] = 0.0

    # negative_signal_count — cap at 3 so one disastrous place doesn't dominate.
    # v3 override: negative_signal_factor_from_doc (gated ≥3-mentions already
    # applied by the LLM; each listed signal = fired). Stored as a RAW COUNT here
    # so the v2 NEGATIVE_SIGNAL_PENALTY weight applies in score_one.  The v3
    # multiplicative factor is applied separately in score_one.
    neg = attrs.get("negative_signals") or []
    comps["negative_signal_count"] = float(min(len(neg), 3))
    # v3 extra: store the multiplicative factor so score_one can use it.
    _v3_on = os.environ.get("FINDER_RANKING_V3") == "1" and _EVIDENCE_AVAILABLE
    comps["neg_signal_factor_v3"] = (
        _neg_signal_factor_from_doc(doc) if _v3_on else 1.0
    )

    # ── Stage C — Review-Intelligence terms ───────────────────────────
    count = (sources.get("google") or {}).get("reviewCount") or 0
    # Fraud guard — volume-gate the raw text-love terms so a tiny inflated place
    # (few enthusiastic reviews) can't bulldoze real venues via the heaviest
    # term. A 0.72 from 42 reviews → ~0.24; a 0.72 from 2000 reviews stays ~0.69.
    vol_conf = _volume_confidence(count)
    comps["genuine_love"] = float(attrs.get("genuine_love") or 0.0) * vol_conf
    gem = float(attrs.get("gem_signal") or 0.0) * vol_conf
    comps["gem_bonus"] = gem if (GEM_BAND_MIN <= int(count or 0) <= GEM_BAND_MAX) else 0.0

    # (c) bayes_rating: v3 uses shrunk_rating toward cohort (thin evidence shrinks
    # to cohort; never punishes missing data). v2 uses the existing _bayes_rating.
    g_rating = (sources.get("google") or {}).get("rating")
    if _v3_on and cohort is not None:
        # shrunk_rating returns a value in [cohort, 5.0] (or exactly cohort for
        # missing data). Normalise to [0,1] over the 3.0–5.0 meaningful band,
        # matching the v2 scale so weights are unchanged.
        shrunk = _shrunk_rating(g_rating, count, cohort=cohort)
        comps["bayes_rating"] = max(0.0, min(1.0, (shrunk - 3.0) / 2.0))
    else:
        comps["bayes_rating"] = _bayes_rating(g_rating, count)

    comps["footfall"] = _footfall_lift(sources)

    # (b) gap_discount: v3 uses earned_gap_discount_from_summary (requires ≥25
    # reviews ACTUALLY SAMPLED before firing; avoids the UK14 false accusation
    # (7-review sample reading 2.1, headline 4.5/801).
    # v2 uses the existing _gap_discount (fires on any gap, no sample-size guard).
    #
    # sample_n selection (most honest approach):
    #   1. attrs.review_synthesis.based_on_review_count — the LLM reported exactly
    #      how many reviews it actually read. BEST signal; 7 for UK14 → no fire.
    #   2. ASSUMED_SAMPLE_N (12) — conservative fallback when not stored.
    #   We do NOT use the Google reviewCount (headline review total) as sample_n:
    #   that is the full corpus, not the sample fed to the LLM.
    if _v3_on:
        sample_implied = attrs.get("sample_implied_rating")
        if sample_implied is not None and g_rating:
            rs = attrs.get("review_synthesis") or {}
            brc = rs.get("based_on_review_count") if isinstance(rs, dict) else None
            from src.services.finder.evidence import ASSUMED_SAMPLE_N
            sample_n = int(brc) if (brc and int(brc) > 0) else ASSUMED_SAMPLE_N
            raw_discount = _earned_gap_discount_from_summary(
                headline_rating=g_rating,
                sample_implied_mean=float(sample_implied),
                sample_n=sample_n,
            )
            # Convert multiplier → v2 magnitude convention.
            # raw_discount ∈ [0.6, 1.0] → gap_discount = (1.0 - raw_discount) / 0.4
            # → 0.0 when raw=1.0 (no penalty), 1.0 when raw=0.6 (full earned).
            comps["gap_discount"] = (1.0 - raw_discount) / 0.4
        else:
            comps["gap_discount"] = 0.0
    else:
        comps["gap_discount"] = _gap_discount(attrs, sources)

    comps["distribution_penalty"] = _distribution_penalty(doc)

    # P4 — dual-axis ranking: raw (pre-weight) values stored in breakdown
    # so callers can read breakdown["experience_fit"] / breakdown["price_fit"].
    comps["experience_fit"] = _experience_fit(attrs, q)
    comps["price_fit"] = _price_fit(attrs, q)
    comps["value_fit"] = _value_fit(attrs, q)
    comps["vibe_mismatch"] = _vibe_mismatch(attrs, doc, q)

    return comps


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance between two lat/lng points in kilometres."""
    R = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * R * math.asin(math.sqrt(a))


def _distance_factor(doc: dict, user_lat: float | None, user_lng: float | None) -> tuple[float, float | None]:
    """v3.2 — distance-based score adjustment when user location is known.

    Returns (factor_value, distance_km) where factor_value is the additive
    score component (positive = boost, negative = penalty) and distance_km
    is the haversine distance (or None when unknown).

    Formula (2026-06-14 graduated near-me — see _PROXIMITY_BANDS above):
      d < 5m/30m/70m/100m/150m/200m → +3.0/2.5/2.0/1.6/1.3/1.0 (closest wins)
      200m <= d < 1km → +0.5   (still nearby, tapered)
      1 <= d < 3km    → 0       (within DISTANCE_NEUTRAL_KM)
      3 <= d         → -1.0 × (d - 3), capped at -6.0  (DISTANCE_MAX_PENALTY)
    Area-less queries also hard-exclude beyond 8km at the Mongo-filter level.
    """
    if user_lat is None or user_lng is None:
        return 0.0, None

    geo = doc.get("geo") or {}
    coords = geo.get("coordinates") if isinstance(geo, dict) else None
    if not coords or len(coords) != 2:
        return 0.0, None

    lng, lat = coords  # GeoJSON ordering
    if not (isinstance(lat, (int, float)) and isinstance(lng, (int, float))):
        return 0.0, None
    if lat == 0.0 or lng == 0.0:
        # Zomato-only docs (with lat=0 from JSON-LD parser) — skip distance
        return 0.0, None

    d_km = _haversine_km(user_lat, user_lng, lat, lng)

    for radius_km, boost in _PROXIMITY_BANDS:
        if d_km < radius_km:
            return boost, d_km
    if d_km < DISTANCE_NEUTRAL_KM:
        return 0.0, d_km
    raw_penalty = DISTANCE_FAR_PENALTY_PER_KM * (d_km - DISTANCE_NEUTRAL_KM)
    return max(DISTANCE_MAX_PENALTY, raw_penalty), d_km


def score_one(
    doc: dict,
    q: StructuredQuery,
    user_lat: float | None = None,
    user_lng: float | None = None,
    cohort: float | None = None,
) -> dict:
    """v3 trust + Indian context scorer (v3.2 adds distance factor).

    Returns {"score": float, "breakdown": {component_name: raw_value, ...}}
    plus weighted partials for explainability.

    Distance factor only applies when the query is AREA-LESS (user said
    "near me" / "best biryani" without an area). When the user explicitly
    named an area ("biryani in andheri"), they've already accepted the
    distance — penalising it would create no_match for legitimate
    cross-area queries. Boost still applies (within 1km is always a win).

    cohort: pool mean rating, computed once in score_candidates when
    FINDER_RANKING_V3=1. None (default) → v2 path unchanged.
    """
    attrs = doc.get("attributes") or {}
    sources = doc.get("sources") or {}
    slug = doc.get("finderSlug") or ""

    comps = _score_components(attrs, sources, q, slug, doc, cohort=cohort)

    # v3.2 distance factor:
    # - If user named an area → only the +1km boost applies (no penalty)
    # - If query is area-less → full +1km boost / -0.5/km penalty applies
    dist_factor, distance_km = _distance_factor(doc, user_lat, user_lng)
    if q.area and dist_factor < 0:
        # User explicitly chose this area — don't penalise distance.
        dist_factor = 0.0
    comps["distance_factor"] = dist_factor
    comps["distance_km"] = distance_km

    # v3.2b — festival boost. When user explicitly named a festival OR
    # we're currently inside a festival window, boost matching docs.
    # Explicit query festival takes precedence; falls back to the active
    # window otherwise.
    from src.services.finder.calendar import current_festival, festival_boost_for_doc
    festival_key = q.festival_token or current_festival()
    festival_factor = festival_boost_for_doc(festival_key, attrs)
    comps["festival_boost"] = festival_factor
    comps["festival_key"] = festival_key

    trust = (
        DISH_MATCH_WEIGHT * comps["dish_match"]
        + SPECIALTY_MATCH_WEIGHT * comps["specialty_match"]
        + CUISINE_MATCH_WEIGHT * comps["cuisine_match"]
        + REVIEW_SPECIFICITY_WEIGHT * comps["review_specificity"]
        + CROSS_SOURCE_CONSENSUS_WEIGHT * comps["cross_source_consensus"]
        + ORGANIC_BUZZ_WEIGHT * comps["organic_buzz"]
        + RECENCY_FACTOR_WEIGHT * comps["recency_factor"]
        + FIRST_PARTY_LIFT_WEIGHT * comps["first_party_lift"]
        + PROMO_PENALTY * comps["promo_penalty"]
        + GENERIC_REVIEWS_PENALTY * comps["generic_reviews"]
        + SINGLE_SOURCE_PENALTY * comps["single_source_only"]
    )

    # v3 path: NEGATIVE_SIGNAL_PENALTY additive term is replaced by a
    # multiplicative factor on raw_score (applied below). Keep it out of the
    # indian_context sum when v3 is on so we don't double-penalise.
    _v3_on_score = os.environ.get("FINDER_RANKING_V3") == "1" and _EVIDENCE_AVAILABLE
    indian_context = (
        OCCASION_FIT_WEIGHT * comps["occasion_fit"]
        + DIETARY_FIT_WEIGHT * comps["dietary_fit"]
        + COHORT_QUALITY_WEIGHT * comps["cohort_quality"]
        + SPECIALTY_STRENGTH_WEIGHT * comps["specialty_strength"]
        + (0.0 if _v3_on_score else NEGATIVE_SIGNAL_PENALTY * comps["negative_signal_count"])
        # v3.1 — heavy bonus for activity match. Same weight as dish match
        # because "cricket screening" is as specific an ask as "dal makhani".
        + 3.0 * comps["activity_match"]
        + GENUINE_LOVE_WEIGHT * comps["genuine_love"]
        + GEM_BONUS_WEIGHT * comps["gem_bonus"]
    )

    raw_score = trust + indian_context

    # v3 — (a) negative signals: multiplicative factor in [0.75, 1.0]. Applied
    # BEFORE the enrichment confidence multiplier so noisy enrichments don't
    # amplify the penalty. The factor is 1.0 when there are no signals (never
    # punishes). Floor 0.75 so even the most flagged place isn't zeroed out.
    if _v3_on_score:
        raw_score *= comps["neg_signal_factor_v3"]

    # Apply enrichment confidence multiplier — noisy enrichments dampen.
    enrich_conf = (attrs.get("enrichment") or {}).get("confidence", 0.5)
    composite = raw_score * max(0.3, float(enrich_conf or 0.5))

    # Rooftop ask → boost venues that read as rooftop (post-confidence).
    rooftop_factor = _rooftop_boost(doc, q)
    composite += rooftop_factor

    # Spicy ask → boost spice-forward cuisines (post-confidence). Lets a flavour
    # refinement ('spicy') actually move the ranking instead of being dropped.
    flavor_factor = _flavor_boost(doc, q)
    composite += flavor_factor

    # Sweet ask → boost dessert-forward venues (post-confidence). Mirrors the
    # spicy boost for sweet intents like "ice cream" or "dessert".
    sweet_factor = _sweet_boost(doc, q)
    composite += sweet_factor

    # P0.2 — occasion vibe fit (post-confidence). Revives the dead occasion_fit()
    # vibe scorer into the live path, keyed on q.occasion (date/friends/etc.).
    # Distinct from comps["occasion_fit"] which keys on q.indian_occasion.
    # Neutral when q.occasion is None; weight 1.5.
    occasion_vibe_factor = OCCASION_VIBE_WEIGHT * _occasion_vibe_factor(attrs, q)
    composite += occasion_vibe_factor

    # P4 — dual-axis ranking (post-confidence). Two independent axes:
    # - experience_fit: fine-dining/occasion/romantic intent × doc serves_as/ambience
    # - price_fit: bidirectional cheap/premium intent × doc price_tier
    # Raw values already stored in comps (breakdown); weighted deltas added to score.
    experience_factor = EXPERIENCE_FIT_WEIGHT * comps["experience_fit"]
    price_factor = PRICE_FIT_WEIGHT * comps["price_fit"]
    # Best Value — quality-per-rupee, intent-gated (0 unless q.value_intent) so
    # non-value queries are entirely unaffected.
    value_factor = VALUE_FIT_WEIGHT * comps["value_fit"]
    vibe_mismatch_factor = VIBE_MISMATCH_WEIGHT * comps["vibe_mismatch"]
    composite += experience_factor + price_factor + value_factor + vibe_mismatch_factor

    # Stage C deterministic fake-resistance + quality floor — added AFTER the
    # confidence multiplier (like distance/festival): these come from rating,
    # histogram, and popularTimes, not the LLM's vibe read, so a low-confidence
    # enrichment must not let an inflated place dodge its discount.
    ri_factor = (
        BAYES_RATING_WEIGHT * comps["bayes_rating"]
        + FOOTFALL_WEIGHT * comps["footfall"]
        + GAP_DISCOUNT_WEIGHT * comps["gap_discount"]
        + DISTRIBUTION_PENALTY_WEIGHT * comps["distribution_penalty"]
    )
    composite += ri_factor

    # Part B — multiplicative RELEVANCE GATE. The composite above is the
    # "how good + how matching" sum (trust + indian_context + rooftop/flavor/
    # sweet/occasion-vibe/dual-axis + review_intelligence). On a food/cuisine
    # ask, gate it: a doc that misses the cuisine/dish intent is multiplied by
    # REL_GATE_FLOOR (0.35), so an irrelevant-but-high-quality place can no
    # longer bulldoze a relevant moderate one. Vague / value / premium / fraud
    # queries carry no food intent → rel == 1.0 → composite is UNCHANGED.
    rel = _relevance_factor(doc, q)
    comps["relevance_factor"] = rel
    score = rel * composite

    # v3.2 — distance factor added AFTER the gate (and confidence multiplier):
    # proximity is situational, not a quality/relevance signal — being 500m
    # away is a strong reason to surface a place regardless of cuisine fit, so
    # it must not be gated down to the floor.
    score += dist_factor

    # v3.2b — festival boost also stays UNGATED and post-confidence. A
    # calendar-aware signal is real, situational signal, independent of how
    # well the doc matches the food/cuisine intent.
    score += festival_factor

    # Bar intent → lift dedicated bars to the top. Ungated (an explicit "I want
    # a bar" is its own relevance) and post-confidence; neutral without bar intent.
    bar_factor = BAR_FIT_WEIGHT * _bar_fit(doc, q)
    score += bar_factor

    # Category-TYPE intent (healthy/seafood/bbq/cafe/…) → lift the matching type
    # above generic high-trust places. Ungated, post-confidence; 0 without it.
    category_factor = CATEGORY_FIT_WEIGHT * _category_fit(doc, q)
    score += category_factor

    return {
        "score": score,
        "trust": trust,
        "indian_context": indian_context,
        "relevance_factor": rel,
        "distance_factor": dist_factor,
        "distance_km": distance_km,
        "festival_boost": festival_factor,
        "festival_key": festival_key,
        "rooftop_boost": rooftop_factor,
        "flavor_boost": flavor_factor,
        "sweet_boost": sweet_factor,
        "occasion_vibe_fit": occasion_vibe_factor,
        "experience_fit": experience_factor,
        "price_fit": price_factor,
        "value_fit": value_factor,
        "bar_fit": bar_factor,
        "category_fit": category_factor,
        "vibe_mismatch": vibe_mismatch_factor,
        "review_intelligence": ri_factor,
        "enrichment_conf": enrich_conf,
        "breakdown": comps,
    }


def score_candidates(
    docs: list[dict],
    q: StructuredQuery,
    user_lat: float | None = None,
    user_lng: float | None = None,
) -> list[dict]:
    """Score every candidate and return sorted descending.

    user_lat/user_lng come from the RecommendRequest.context — when present,
    proximity boosts apply.

    When FINDER_RANKING_V3=1, computes the pool cohort mean ONCE here and
    threads it into score_one so thin-evidence shrinkage has a stable anchor.
    Flag off → cohort=None → score_one is byte-identical to v2.
    """
    # v3: compute cohort mean ONCE per request before the scoring loop.
    cohort: float | None = None
    if os.environ.get("FINDER_RANKING_V3") == "1" and _EVIDENCE_AVAILABLE:
        cohort = _cohort_mean(docs)

    enriched = []
    for d in docs:
        s = score_one(d, q, user_lat=user_lat, user_lng=user_lng, cohort=cohort)
        enriched.append({**d, "_score": s})
    enriched.sort(key=lambda d: d["_score"]["score"], reverse=True)
    return enriched
