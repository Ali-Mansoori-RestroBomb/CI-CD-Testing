"""Pydantic models for Finder query, recommendation, feedback payloads."""
from typing import Optional, Literal
from pydantic import BaseModel, Field, model_validator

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
    strict_mode: bool = Field(
        default=False,
        description=(
            "True if the query has dish/activity/audience/specialty tokens — "
            "matcher must score those fields or refuse to return."
        ),
    )

class Context(BaseModel):
    lat: Optional[float] = None
    lng: Optional[float] = None
    area: Optional[str] = None
    groupSize: Optional[int] = None

class RecommendRequest(BaseModel):
    rawQuery: str = Field(..., min_length=1)
    context: Context = Field(default_factory=Context)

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

class NoMatchPayload(BaseModel):
    headline: str
    subline: str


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
    city: str
    phone: Optional[str] = None
    email: Optional[str] = None
    sourceQuery: Optional[str] = None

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
