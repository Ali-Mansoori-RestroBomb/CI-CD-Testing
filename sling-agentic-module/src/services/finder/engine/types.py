from dataclasses import dataclass, field

@dataclass
class Intent:
    categories: list[str] = field(default_factory=list)
    dish_terms: list[str] = field(default_factory=list)   # LITERAL dishes named ('pav bhaji') — verbatim, separate from grounded `categories`; drives signature_dishes precision
    mood: list[str] = field(default_factory=list)
    ambience: list[str] = field(default_factory=list)   # catalog ambience tags (cozy/romantic/lively/...)
    occasion: str | None = None                          # catalog occasion tag (first_date/family_with_elders/...)
    audience: list[str] = field(default_factory=list)    # catalog audience tags (couples/families/large_groups/...)
    group_size: int | None = None
    budget_lean: str | None = None
    budget_max_inr: int | None = None
    dietary: list[str] = field(default_factory=list)
    open_now: bool = False
    open_after: str | None = None
    plan_day: str | None = None     # today|tomorrow|day_after|monday..sunday — a FUTURE plan
    plan_time: str | None = None    # 'HH:MM' | lunch|evening|dinner|night|morning

@dataclass
class LocationFrame:
    mode: str = "unspecified"          # here | there | unspecified
    place_name: str | None = None
    place_kind: str | None = None      # area | landmark | landmark_category

@dataclass
class TurnUnderstanding:
    turn_type: str                     # new_search|refine|more|widen|place_question|chit_chat|clarify|explain
    intent: Intent
    location: LocationFrame
    place_query: dict | None = None    # {name, sub_question}
    clarify: dict | None = None        # {question, chips:[...]} when turn_type == clarify
    language: str = "en"

@dataclass
class SearchAnchor:
    lat: float | None
    lng: float | None
    mode: str                          # here | there
    start_radius_km: float
    max_radius_km: float
    label: str | None = None

@dataclass
class Candidate:
    doc: dict
    distance_km: float

@dataclass
class RankResult:
    pick: dict | None = None
    alternatives: list[dict] = field(default_factory=list)
    radius_used: float = 0.0
    no_match: bool = False
    reason: str | None = None
