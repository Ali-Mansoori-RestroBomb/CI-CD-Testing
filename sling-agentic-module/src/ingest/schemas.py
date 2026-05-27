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
    schema_version: str = "v2"


class EnrichedAttributes(BaseModel):
    ambience: list[str] = Field(default_factory=list)
    dj: bool = False
    live_music: bool = False
    bar: bool = False
    outdoor: bool = False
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
