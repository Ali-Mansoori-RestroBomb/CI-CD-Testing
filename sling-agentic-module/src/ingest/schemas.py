from datetime import datetime
from typing import Optional, Literal
from pydantic import BaseModel, Field, computed_field
import re


def _slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9-]", "", re.sub(r"\s+", "-", s.lower())).strip("-")


class EnrichmentMeta(BaseModel):
    source: str = ""
    confidence: float = 0.0
    sampled_review_ids: list[str] = Field(default_factory=list)
    enriched_at: Optional[datetime] = None
    schema_version: str = "v3"


class EnrichedAttributes(BaseModel):
    ambience: list[str] = Field(default_factory=list)
    dj: bool = False
    live_music: bool = False
    bar: bool = False
    outdoor: bool = False
    sea_facing: bool = False
    seating_type: Optional[str] = None
    noise_level: Literal["quiet", "moderate", "lively"] = "moderate"
    group_friendly: bool = False
    # ── v2 additions (2026-05-28) — deeper signal for the matchmaker ────────
    signature_dishes: list[str] = Field(
        default_factory=list,
        description=(
            "Dishes the place is specifically known for, mined from review text. "
            "Lowercase, normalised. E.g. ['dal makhani', 'butter chicken', "
            "'sooya chaap']. Empty if no clear signature item emerges. Max 6."
        ),
    )
    activities: list[str] = Field(
        default_factory=list,
        description=(
            "Recurring activities/events the place hosts. CLOSED vocabulary — "
            "pick zero or more of: karaoke_night, live_music, sports_screening, "
            "quiz_night, open_mic, comedy_night, dj_night, ladies_night, "
            "themed_night. Do NOT invent values."
        ),
    )
    audience: list[str] = Field(
        default_factory=list,
        description=(
            "Who the place attracts. CLOSED vocabulary — pick zero or more of: "
            "young_professionals, families, couples, students, expats, "
            "large_groups, after_office_crowd, networking_crowd, tourists. "
            "Max 4 entries."
        ),
    )
    specialty_cuisine: Optional[str] = Field(
        default=None,
        description=(
            "Granular cuisine beyond high-level Google category. E.g. 'malvani', "
            "'south-indian', 'mughlai', 'goan', 'iranian-cafe', 'bohri', "
            "'punjabi-dhaba'. Null if no clear specialty."
        ),
    )
    # ── v3 additions (2026-05-28) — Indian context layer for fair ranking ──
    # The matchmaker uses these to rank by Indian-specific signals that
    # globally-trained LLMs and Google's algorithm both miss. See
    # docs/finder/v0-ranking-spec.md for the full algorithm and weights.
    dietary_nuance: list[str] = Field(
        default_factory=list,
        description=(
            "Indian dietary attributes. CLOSED vocabulary — pick zero or more of: "
            "pure_veg, jain_available, halal_certified, sattvic, no_onion_garlic, "
            "eggless_desserts, vegan_options, lacto_vegetarian, brahmin_style, "
            "has_meat_options. Default empty — only tag what reviews verify."
        ),
    )
    indian_occasions: list[str] = Field(
        default_factory=list,
        description=(
            "Indian dining occasions this place fits well. CLOSED vocabulary — "
            "pick zero or more of: family_with_elders, brother_sister_hangout, "
            "office_lunch, bachelor_bachelorette, pre_wedding_family_meet, "
            "kids_birthday, anniversary_couple, first_date, late_night_solo, "
            "post_clubbing, casual_friends_catchup, cricket_match_screening, "
            "sunday_brunch_family, ladies_lunch_only. Max 5 entries."
        ),
    )
    negative_signals: list[str] = Field(
        default_factory=list,
        description=(
            "Issues reviews complain about. CLOSED vocabulary — pick zero or more "
            "of: slow_service, expensive_for_quality, stomach_upset_reports, "
            "rude_staff, no_parking, too_loud_for_conversation, crowded_weekends, "
            "inconsistent_quality, owner_changed_decline, closed_unannounced, "
            "hygiene_concerns. Only tag if MULTIPLE reviews independently mention "
            "the issue — single-reviewer gripes don't count."
        ),
    )
    specialty_strength: dict[str, float] = Field(
        default_factory=dict,
        description=(
            "Confidence per claimed cuisine, 0.0-1.0. Mined from how specifically "
            "reviews praise that cuisine. E.g. {'malvani': 0.92, 'chinese': 0.31} "
            "means reviews strongly verify the Malvani but barely mention Chinese. "
            "Defaults to empty when reviews don't mention specific cuisines."
        ),
    )
    reviewer_cohort_quality: float = Field(
        default=0.5,
        ge=0.0,
        le=1.0,
        description=(
            "Fraction of reviews from trusted reviewer cohorts (Zomato Foodie "
            "Level 7+, Google Local Guide tier 5+, verified critics) vs first-time "
            "reviewers. Anti-review-farming signal. 0.5 default = mixed/unknown."
        ),
    )
    # Review-Intelligence (Layer 1, 2026-06-01) — extracted from review TEXT.
    genuine_love: float = Field(
        default=0.0,
        description="0-1: depth/authenticity of praise (specific dish-named, "
        "emotional raving high; flat 'good food' low). Quality, not star count.",
    )
    gem_signal: float = Field(
        default=0.0,
        description="0-1: hidden-gem-ness — reviewers calling it underrated / "
        "chhupa rustam / hole-in-the-wall + love disproportionate to fame.",
    )
    serves_as: list[str] = Field(
        default_factory=list,
        description="CLOSED vocab of what people actually go there FOR: dessert, "
        "ice_cream, savory_snack, street_food, full_meal, cafe, drinks_bar, "
        "bakery_sweet, bakery_savory. The intent gate (a pav bakery is bakery_savory, not dessert).",
    )
    sample_implied_rating: Optional[float] = Field(
        default=None,
        description="1-5: the rating the SAMPLED reviews imply — for the gap test "
        "(if much higher than the true average, the visible reviews are cherry-picked).",
    )
    # ── v5 additions (2026-06-01) — premium/luxury pricing layer ────────────
    price_tier: Optional[Literal["value", "mid", "premium", "luxury"]] = Field(
        default=None,
        description=(
            "Inferred price tier from review language: value / mid / premium / luxury. "
            "Null if reviews say nothing about price."
        ),
    )
    price_per_head_inr: Optional[int] = Field(
        default=None,
        description=(
            "Estimated spend per person in INR, derived from review price mentions "
            "('₹2000 for two' → 1000). Null if no price signal in reviews."
        ),
    )
    # ── v6 additions (2026-06-02) — allergen, health, must-try, mood signals ─
    allergen_signals: list[str] = Field(
        default_factory=list,
        description=(
            "Common allergens this place likely COOKS WITH, inferred from cuisine/dishes. "
            "CLOSED vocabulary: nuts, dairy, gluten, shellfish, egg, soy. "
            "This is a 'confirm with staff' flag — NOT a safety guarantee and NOT a claim "
            "the place is free of anything."
        ),
    )
    health_signals: list[str] = Field(
        default_factory=list,
        description=(
            "Health-conscious dining signals present on the menu. "
            "CLOSED vocabulary: high_protein, grilled_not_fried, salad_bowl, "
            "low_carb_friendly, healthy_options, light_meal. Empty if purely indulgent."
        ),
    )
    must_try_dish: Optional[str] = Field(
        default=None,
        description=(
            "The single dish reviewers rave about most — the consensus signature item. "
            "One short dish name, or null if no clear standout. "
            "Sharper and more specific than signature_dishes."
        ),
    )
    good_for_mood: list[str] = Field(
        default_factory=list,
        description=(
            "Emotional/social moods this place suits. "
            "CLOSED vocabulary: comfort_food, celebratory, casual_hang, "
            "work_friendly, quiet_conversation."
        ),
    )
    # ── v7 addition (2026-06-02) — deep-dive review synthesis (Phase 3 fold) ─
    review_synthesis: Optional[dict] = Field(
        default=None,
        description="Deep-dive synthesis distilled from reviews: {what_people_say, what_to_order:[{dish,why}], heads_up:[str], based_on_review_count}. PII-free.",
    )
    enrichment: EnrichmentMeta = Field(default_factory=EnrichmentMeta)


class IngestedRestaurant(BaseModel):
    name: str
    area: str
    sub_area: Optional[str] = None
    city: str = "mumbai"
    lat: float
    lng: float
    cuisines: list[str] = Field(default_factory=list)
    price_band: Literal["value", "mid", "premium"] = "mid"
    per_head_inr: Optional[int] = None
    dietary: list[str] = Field(default_factory=list)
    rating: Optional[float] = None
    review_count: Optional[int] = None
    source: Literal["osm", "google", "zomato", "swiggy"]
    source_id: str
    raw: dict = Field(default_factory=dict)

    @computed_field
    @property
    def geo(self) -> dict:
        return {"type": "Point", "coordinates": [self.lng, self.lat]}

    @computed_field
    @property
    def finder_slug(self) -> str:
        return f"{_slugify(self.name)}-{_slugify(self.area)}-{self.source_id[:6]}"
