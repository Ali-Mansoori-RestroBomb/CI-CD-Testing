"""Pydantic models for Finder query, recommendation, feedback payloads."""
from typing import Optional, Literal, get_args
import re as _re
from pydantic import BaseModel, Field, model_validator, field_validator
print(11)
Occasion = Literal["date", "friends", "family", "solo", "drinks", "celebration"]
PriceBand = Literal["value", "mid", "premium"]
Dietary = Literal["veg", "non-veg", "jain", "vegan"]
Confidence = Literal["verified", "community-light", "public-only", "low-match", "no_match"]

class StructuredQuery(BaseModel):
    raw: str
    language: str = "en"
    mood: list[str] = Field(default_factory=list)
    cuisine: list[str] = Field(default_factory=list)
    budget_band: PriceBand = "mid"
    occasion: Optional[Occasion] = None
    area: Optional[str] = None
    # A specific restaurant the diner referenced BY NAME (any phrasing) — drives
    # the named-venue lookup (resolve against the catalog, answer about THAT
    # place). Null for cuisines/dishes/vibes/areas. The LLM parser fills it.
    named_place: Optional[str] = None
    radius_km: float = 3.0
    group_size: Optional[int] = None
    dietary: list[Dietary] = Field(default_factory=list)
    # v2 — deeper signal extracted from query, matched against enrichment.v2 fields
    signature_dish_tokens: list[str] = Field(
        default_factory=list,
        description=(
            "Specific dish names mentioned in the query, lowercased. "
            "E.g. ['dal makhani', 'sooya chaap']."
        ),
    )
    activity_tokens: list[str] = Field(
        default_factory=list,
        description=(
            "Activity tags from query — closed vocab matching enrichment.activities[]."
        ),
    )
    audience_tokens: list[str] = Field(
        default_factory=list,
        description=(
            "Audience tags from query — closed vocab matching enrichment.audience[]."
        ),
    )
    specialty_cuisine_token: Optional[str] = Field(
        default=None,
        description=(
            "Granular cuisine if user explicitly named one (e.g. 'malvani', 'mughlai')."
        ),
    )
    cuisine_tokens: list[str] = Field(
        default_factory=list,
        description=(
            "Broad cuisine intent (italian/chinese/north indian/...) — drives "
            "the relevance gate. Populated from explicit cuisine mentions, food "
            "descriptor expansion (cheesy→italian), and the LLM `cuisine` output."
        ),
    )
    strict_mode: bool = Field(
        default=False,
        description=(
            "True if the query has dish/activity/audience/specialty tokens — "
            "matcher must score those fields or refuse to return."
        ),
    )
    # ── taste memory (soft nudge; set only on vague queries) ──────────────
    prefer_cuisines: list[str] = Field(
        default_factory=list,
        description="Remembered cuisine lean — ranking tiebreaker on vague queries only.",
    )
    budget_lean: Optional[PriceBand] = Field(
        default=None,
        description="Remembered budget lean — ranking tiebreaker on vague queries only.",
    )
    # ── v3 additions (2026-05-28) — Layer 1 hard constraints + Indian context ──
    # See docs/finder/v0-ranking-spec.md.
    budget_max_per_head_inr: Optional[int] = Field(
        default=None,
        description=(
            "Hard upper bound on per-head price in INR. Applied as Mongo "
            "filter with +20% tolerance. E.g. 'under 1000' → 1000."
        ),
    )
    budget_min_per_head_inr: Optional[int] = Field(
        default=None,
        description="Hard lower bound on per-head price in INR.",
    )
    seating_required: list[str] = Field(
        default_factory=list,
        description=(
            "Closed vocab — pick zero or more of: indoor, outdoor, rooftop, "
            "al_fresco, garden, sea_facing. Filter at Layer 1."
        ),
    )
    group_size_exact: Optional[int] = Field(
        default=None,
        description=(
            "Hard group-size requirement (e.g. 'for 6 people' → 6). Distinct "
            "from the existing soft `group_size` field."
        ),
    )
    dietary_strict: list[str] = Field(
        default_factory=list,
        description=(
            "Closed vocab matching enrichment.dietary_nuance: pure_veg, "
            "jain_available, halal_certified, sattvic, no_onion_garlic, "
            "eggless_desserts, vegan_options."
        ),
    )
    avoid_allergens: list[str] = Field(
        default_factory=list,
        description="Allergens to AVOID (nuts/shellfish/dairy/gluten/egg/soy) — "
                    "matched against enrichment.allergen_signals ('commonly uses X').",
    )
    indian_occasion: Optional[str] = Field(
        default=None,
        description=(
            "One of the 14 indian_occasions vocab values (family_with_elders, "
            "office_lunch, first_date, anniversary_couple, kids_birthday, "
            "late_night_solo, cricket_match_screening, etc.)."
        ),
    )
    must_be_open_now: bool = Field(
        default=False,
        description="True if query implies 'right now / tonight / open now'.",
    )
    # ── v3.1 (2026-05-29) — drinking + non-veg + group-of-friends gaps ──
    bar_required: bool = Field(
        default=False,
        description=(
            "True when the query asks for a pub / bar / cocktails / drinks / "
            "lounge / sports-bar venue. Hard-filtered on attributes.bar=True at "
            "Layer 1 (never relaxed)."
        ),
    )
    # ── v3.2b (2026-05-29) — festival/season awareness ──
    festival_token: Optional[str] = Field(
        default=None,
        description=(
            "Festival mentioned in the query (e.g. 'diwali', 'eid_ramzan', "
            "'holi', 'christmas'). When set, the scorer applies a +0.6 to "
            "+1.5 boost to docs whose enrichment matches the festival's "
            "associated cuisine/dish/dietary attributes. See "
            "services/finder/calendar.py for the mapping."
        ),
    )
    # ── P3.1 (2026-06-01) — bidirectional price intent ──
    # Parsed independently from experience/occasion words (the dual-axis rule):
    # 'fine dining' alone is an EXPERIENCE, not a price; price_intent stays None
    # so the engine shows a spread. Only explicit price language (cheap/splurge/
    # luxury/budget/etc.) or a low numeric ceiling (≤400) sets this field.
    price_intent: Optional[Literal["cheap", "premium"]] = Field(
        default=None,
        description=(
            "Explicit price-direction signal. 'cheap' for budget/affordable "
            "queries; 'premium' for splurge/luxury queries. None when the user "
            "gave no price signal (e.g. bare 'fine dining') — engine shows a "
            "spread across price bands. Distinct from budget_band (vibes) and "
            "budget_max_per_head_inr (hard INR cap)."
        ),
    )
    # ── Best Value (2026-06-03) — paisa-vasool intent ──
    value_intent: bool = Field(
        default=False,
        description=(
            "Best-value / paisa-vasool intent — rank most-loved-per-rupee "
            "(distinct from plain 'cheap')."
        ),
    )

class Context(BaseModel):
    lat: Optional[float] = None
    lng: Optional[float] = None
    area: Optional[str] = None
    groupSize: Optional[int] = None
    # Concierge v2 — the card already on screen, so the model can answer "is IT
    # good for kids?" via restaurant_details(slug) instead of re-searching.
    # Shape: {"slug": str, "name": str}. Ignored by the recommend engine.
    lastPick: Optional[dict] = None
    # Plan 6 — all restaurants on the last result card (pick + backups), so "what's
    # good at <name>?" can answer about ANY of the shown places, not just the hero.
    # Shape: [{"slug": str, "name": str}, ...].
    shownPicks: list[dict] = Field(default_factory=list)
    # Plan 6 L4 — the remembered Plate profile, carried into the concierge so the
    # in-chat search honors veg/Jain/allergens.
    dietary: list[str] = Field(default_factory=list)
    avoidAllergens: list[str] = Field(default_factory=list)

class RecommendRequest(BaseModel):
    rawQuery: str = Field(..., min_length=1, max_length=300)
    context: Context = Field(default_factory=Context)
    sessionId: Optional[str] = Field(
        default=None,
        description=(
            "Optional session identifier. When provided, the server tracks the "
            "last N queries in finder_sessions and merges follow-up intents "
            "('cheaper', 'in Lower Parel instead', 'different one') with the "
            "previous query. Generated client-side; server doesn't validate it."
        ),
    )
    # Plan C3 — remembered Plate profile, injected by the PWA so dietary/allergen
    # prefs apply on EVERY search even when the query text didn't mention them.
    dietary: list[str] = Field(default_factory=list)
    avoidAllergens: list[str] = Field(default_factory=list)
    # Plan 6 L1 — tiered results: which band of 5 to return (0 = best 5) +
    # a rotation seed so re-asking the same intent shuffles the hero.
    resultBand: int = 0
    rotateSeed: int = 0
    # v3 — "show more" pagination: slugs already on the diner's rail; the
    # filter excludes them so the next page is genuinely new places.
    excludeSlugs: list[str] = Field(default_factory=list, max_length=30)
    # v3 — widen=1: caller requests trip-tier results (beyond nearby_km).
    # Only honoured when FINDER_RANKING_V3=1; ignored otherwise.
    widen: int = Field(
        default=0,
        description=(
            "Set to 1 to return trip-tier results (beyond 8 km) when the local "
            "pool is thin. Requires FINDER_RANKING_V3=1; ignored otherwise."
        ),
    )

class BookingUrls(BaseModel):
    """All action-sheet URLs the PWA needs to render Call/Book/Directions/
    Share buttons. Computed at query time from doc.sources data — no Mongo
    backfill needed for the search-fallback URLs.

    Fields are Optional so PWA can hide buttons whose URL is None.
    """
    tel: Optional[str] = None              # tel:+91xxxxxxxxxx (Call)
    directions: Optional[str] = None       # Google Maps directions deep link
    google_maps: Optional[str] = None      # exact-place Google Maps link (place_id) — universal, 100% coverage
    website: Optional[str] = None          # the place's own website (menu/booking) — ~34% coverage
    zomato: Optional[str] = None           # zomato.com/mumbai/<slug>/info — direct page (high quality, ~10%)
    eazydiner: Optional[str] = None        # eazydiner.com direct page (match_eazydiner.py) — high quality
    # Ground-truth links from Google's `about` panel (dedup commits 4e7f011, e3a77dd).
    # When present these supersede the website fallback for ordering/booking; website stays as fallback.
    order_online: Optional[str] = None     # Google "Order online" delivery link (Swiggy/Zomato/etc.) — ground truth
    reserve: Optional[str] = None          # Google reservation link — ground truth
    menu: Optional[str] = None             # Google menu link — ground truth
    whatsapp_share: Optional[str] = None   # wa.me/?text=... preformatted share link
    # DEPRECATED (2026-06-02): the *_search fields dumped users on a confusing
    # search-results page. No longer emitted — kept for response back-compat only.
    zomato_search: Optional[str] = None
    eazydiner_search: Optional[str] = None


class RestaurantOut(BaseModel):
    slug: str
    name: str
    area: str
    cuisines: list[str]
    priceBand: PriceBand
    perHeadInr: Optional[int] = None
    rating: Optional[float] = None
    reviewCount: Optional[int] = None
    photoUrl: Optional[str] = None
    # v3.2 (2026-05-29) — action-sheet URLs for Phase B1
    bookingUrls: Optional[BookingUrls] = None
    # Concierge v2 (2026-05-31) — rich-card real-data fields.
    signatureDishes: list[str] = Field(default_factory=list)
    whyLine: Optional[str] = None
    # Set only on alternates: one-word reason this differs from the hero
    # ("cheaper" / "fancier" / a cuisine). None on the hero pick.
    reason: Optional[str] = None
    # Concierge (2026-06-04) — haversine distance from the user in km, rounded to
    # 1 decimal, when the query carried GPS coords. None for anonymous / area-only
    # queries. Powers the card's "1.2 km away" line + near-me trust.
    distanceKm: Optional[float] = None
    # Plan 3 — set when a strict diet (Jain) was matched via a weak signal; the
    # PWA renders it as a 'confirm with staff' caption. None otherwise.
    confirmDietary: Optional[str] = None
    # Plan C2 — always set when the diner named an allergy; a 'tell staff, can't
    # guarantee' caption (medical, never an absolute promise). None otherwise.
    allergenConfirm: Optional[str] = None
    rank: Optional[int] = None          # 1-based position in the full ranking (transparency)
    stamps: list[str] = Field(default_factory=list)   # card badges: gem / famous-for / crowd-favorite

class NoMatchPayload(BaseModel):
    headline: str
    subline: str


class NearMissCandidate(BaseModel):
    """A doc that didn't make the top pick but is close — surfaced as an
    'honourable mention' alongside the pick. The PWA can render these as
    'also worth a look' cards."""
    slug: str
    name: str
    area: str
    would_match_if: str  # human-readable, e.g. "budget ≤ ₹1500"
    score: Optional[float] = None


class RecommendResponse(BaseModel):
    pick: Optional[RestaurantOut] = None
    backups: list[RestaurantOut] = Field(default_factory=list)
    why: str = ""
    confidence: Confidence
    query_struct: StructuredQuery
    recId: int
    # Populated only when matchmaker can't clear the confidence floor.
    no_match: Optional[NoMatchPayload] = None
    alternatives: list[RestaurantOut] = Field(default_factory=list)
    tierLabel: Optional[str] = None     # e.g. "our top 5" / "more — our top 15"
    # v3 — Layer 1 relaxation hierarchy reporting + honourable mentions.
    near_miss: list[NearMissCandidate] = Field(default_factory=list)
    relaxed: list[str] = Field(
        default_factory=list,
        description=(
            "What constraints had to be relaxed to find candidates. "
            "Examples: 'budget +50%', 'seating += mixed', 'group ±2', "
            "'specialty broadened'. Area is NEVER relaxed."
        ),
    )
    # v3 — geo-tier metadata. Set only when FINDER_RANKING_V3=1.
    # tierInfo: {"tier": "here"|"nearby"|"trip", "area": str | None}
    tierInfo: Optional[dict] = Field(
        default=None,
        description=(
            "Geo tier of the served results when FINDER_RANKING_V3=1. "
            'Shape: {"tier": "here"|"nearby"|"trip", "area": str | None}. '
            "None when v3 is off."
        ),
    )
    thin: Optional[bool] = Field(
        default=None,
        description=(
            "True when the local pool (here + nearby) has fewer than 3 "
            "candidates. Signals that the PWA may offer a 'widen search' chip. "
            "None when FINDER_RANKING_V3=0."
        ),
    )
    widenAvailable: Optional[bool] = Field(
        default=None,
        description=(
            "True when thin=True AND trip-tier results exist. "
            "None when FINDER_RANKING_V3=0."
        ),
    )
    judgeReasons: Optional[dict] = Field(
        default=None,
        description=(
            "LLM-judge one-line reasons keyed by finderSlug (top-3 only). "
            "Set only when FINDER_RANKING_V3=1, FINDER_JUDGE=1 and the judge "
            "verdict landed within its deadline; None otherwise."
        ),
    )

class FeedbackRequest(BaseModel):
    recId: Optional[int] = None
    restaurantId: str
    occasion: Occasion
    type: Literal["tag", "share", "return"]
    vibeTag: Optional[str] = None

class FeedbackResponse(BaseModel):
    ok: bool = True
    newScore: int

class ScoreResponse(BaseModel):
    score: int
    tagCount: int
    shareCount: int
    returnCount: int

class CoverageCheckRequest(BaseModel):
    lat: Optional[float] = None
    lng: Optional[float] = None
    cityHint: Optional[str] = None

    @model_validator(mode="after")
    def require_one(self):
        if self.lat is None and self.lng is None and not self.cityHint:
            raise ValueError("either (lat,lng) or cityHint is required")
        return self

class CoverageCheckResponse(BaseModel):
    city: str
    isLive: bool
    message: str

class WaitlistRequest(BaseModel):
    # phone is REQUIRED + validated — the entire point is a reachable number.
    # Junk ('+', '.', '0', '123') is rejected at the API, not just the form.
    phone: str
    city: Optional[str] = None
    email: Optional[str] = None
    sourceQuery: Optional[str] = Field(default=None, max_length=300)
    # location of the (out-of-area) user — so the list is segmentable by where
    # they actually are, even when reverse-geocoding couldn't name the city.
    lat: Optional[float] = None
    lng: Optional[float] = None

    @field_validator("phone")
    @classmethod
    def _valid_indian_mobile(cls, v: str) -> str:
        digits = _re.sub(r"\D", "", v or "")
        if len(digits) == 12 and digits.startswith("91"):
            digits = digits[2:]
        elif len(digits) == 11 and digits.startswith("0"):
            digits = digits[1:]
        if not _re.fullmatch(r"[6-9]\d{9}", digits):
            raise ValueError("Enter a valid 10-digit Indian mobile number")
        return digits

    @field_validator("email")
    @classmethod
    def _valid_email(cls, v):
        v = (v or "").strip()
        if not v:
            return None
        if not _re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", v) or len(v) > 254:
            raise ValueError("Enter a valid email")
        return v.lower()

    @field_validator("city")
    @classmethod
    def _clean_city(cls, v):
        v = (v or "").strip()
        # drop placeholder/garbage cities; treat as 'no city' (location still
        # captured via lat/lng below).
        if len(v) < 2 or v.lower() in {"unknown", "your city", "undefined", "null", "none"}:
            return None
        return v[:60]

    @model_validator(mode="after")
    def _need_a_location(self):
        # must know WHERE they are — a real city OR coordinates. Otherwise the
        # signup is useless for "we launched in your city" outreach.
        if not self.city and (self.lat is None or self.lng is None):
            raise ValueError("Location required — share your city or location")
        return self

class WaitlistResponse(BaseModel):
    ok: bool = True
    position: int

class AuthLinkRequest(BaseModel):
    provider: Literal["google", "apple"]
    idToken: str

class AuthLinkResponse(BaseModel):
    userId: str
    score: int
    linkedAt: str


# ── Phase D1 — event stream ────────────────────────────────────────────
# Advisory/documentation only — NOT enforced at the API boundary. The event-type
# registry is open: known types validate cleanly, unknown types are accepted
# (never dropped) and tagged props.unknown_type=True by analytics_store.
EventType = Literal[
    "app_open", "session_start",
    "search_submitted", "quick_prompt_tapped", "voice_used", "structured_step",
    "search_known_item", "search_suggestion_tap",
    "recommend_shown", "no_match", "refine_used", "show_another",
    "backup_clicked", "alternative_clicked", "near_miss_clicked",
    "restaurant_viewed", "action_call", "action_directions", "action_zomato",
    "action_eazydiner", "action_whatsapp_share", "action_website", "action_google_reviews",
    "im_going", "i_went_here", "vibe_card_shared", "score_viewed",
    "story_share", "story_share_open",
    "trending_viewed", "trending_clicked",
    "coverage_miss", "waitlist_joined",
    "login_prompt_shown", "login_prompt_shown_gate", "login_completed",
    "concierge_opened", "concierge_message", "concierge_pick",
    "concierge_error", "concierge_retry", "concierge_reject", "concierge_new_chat",
    "concierge_voice_used", "concierge_near_me_located", "concierge_near_me_denied",
    # Group Decision (B3) funnel — front-door tap → created → joined/voted/solved/decided.
    "group_start", "group_created", "group_joined", "group_voted",
    "group_solved", "group_decided",
    # Demand receipts — search/poll attribution + lifecycle events.
    "search_impression", "poll_option_impression", "poll_vote", "poll_won",
    "detail_view", "share_card_generated", "deck_opened", "deck_swipe",
    "redemption_screen_shown", "claim_link_clicked",
    "profile_claim_started", "profile_claim_completed",
    # Rail interactions (v3 card rail) — rail_reject is a core miss signal.
    "rail_pick_tap", "rail_reject",
    # Check-in loop + "more like this" feedback.
    "checkin_yes", "checkin_skip", "tag_more_like_this",
    # Soft-ask + install funnels (were fired by the PWA but dropped here).
    "loc_softask_shown", "loc_softask_allow", "loc_softask_snooze", "loc_softask_never",
    "push_softask_shown", "push_softask_enable", "push_softask_snooze", "push_softask_never",
    "push_enable_attempt", "push_disabled",
    "pwa_install_prompt_shown", "pwa_install_choice", "pwa_install_dismissed", "pwa_installed",
    # Server-emitted: the LLM understanding layer degraded to rules — the raw
    # material of the miss-mining flywheel (each one is a candidate eval case).
    "parse_fallback",
]

# Canonical known-event set, derived from EventType. EventIn.type is a plain
# `str` so an out-of-date PWA can never 422 the whole batch; the /events route
# drops any event whose type isn't in this set — honouring the "closed
# taxonomy, drop unknowns" contract without coupling ingestion to a Literal.
KNOWN_EVENT_TYPES: frozenset[str] = frozenset(get_args(EventType))


class EventIn(BaseModel):
    type: str  # validated leniently; the /events route drops non-KNOWN_EVENT_TYPES
    sessionId: Optional[str] = None
    restaurantId: Optional[str] = None
    area: Optional[str] = None
    cuisines: Optional[list[str]] = None
    query: Optional[str] = Field(default=None, max_length=400)
    source: Optional[str] = None
    props: dict = Field(default_factory=dict)
    ts: Optional[int] = None  # client epoch ms (advisory)
    viewerId: Optional[str] = None
    pollId: Optional[str] = None
    resultPosition: Optional[int] = None


class EventBatch(BaseModel):
    # deviceId carried in the body so navigator.sendBeacon (no custom headers)
    # works; the route prefers the X-Finder-Device-Id header when present.
    deviceId: Optional[str] = None
    events: list[EventIn] = Field(default_factory=list, max_length=100)


class EventAck(BaseModel):
    ok: bool
    accepted: int


# ── Phase B2 — AI Concierge ───────────────────────────────────────────────
class ConciergeTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class ConciergeRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=600)
    sessionId: Optional[str] = None
    context: Context = Field(default_factory=Context)
    history: list[ConciergeTurn] = Field(default_factory=list, max_length=12)
