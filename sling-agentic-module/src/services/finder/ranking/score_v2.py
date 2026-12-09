"""score_v2 — compose the v2 law and rank.
    score = match_strength × quality_modifier + situational
Returns the same doc dict augmented with `_score` (compat with the v1 consumer
in orchestrator: it reads d["_score"]["score"] and d["_score"]["breakdown"])."""
import os as _os

from src.models.finder import StructuredQuery
from src.services.finder.ranking.match import match_strength, dish_centrality
from src.services.finder.ranking.quality import quality_modifier
from src.services.finder.ranking.situational import situational
from src.services.finder.scoring import _distance_factor

# v3 IDENTITY-specialist bonus. The recurring launch bug: a generic multi-cuisine
# high-trust place (a Gastropub that lists biryani, an Asian deli, a cafe with a
# burger) beats the DEDICATED specialist because everyone's match_strength
# saturates and review-count decides. A place whose IDENTITY is the asked thing —
# the dish/cuisine is in its NAME, or is its PRIMARY (first) Google cuisine, or
# is its MUST-TRY — should win. These signals stack (capped) so 'Biryani By Kilo'
# / 'Kake Da Hotel' beat 'Hotel Sudarshan Gastropub' for biryani.
_BONUS_MUST_TRY = 0.20      # asked dish is the place's signature must-try
_BONUS_NAME = 0.22          # the dish/cuisine is in the place's NAME
_BONUS_PRIMARY_CUIS = 0.18  # the dish/cuisine is the place's primary cuisine
_BONUS_CAP = 0.45

_TASTE_CUISINE_BONUS = 0.03   # tiebreaker only — must stay below specialist/quality terms
_TASTE_BUDGET_BONUS = 0.02


def _specialist_bonus(doc: dict, q: StructuredQuery) -> float:
    if _os.environ.get("FINDER_RANKING_V3") != "1":
        return 0.0
    intent = {t.lower() for t in (q.signature_dish_tokens or []) if t}
    intent |= {t.lower() for t in (q.cuisine_tokens or []) if t}
    if q.specialty_cuisine_token:
        intent.add(q.specialty_cuisine_token.lower())
    if not intent:
        return 0.0
    bonus = 0.0
    if q.signature_dish_tokens:
        dish_terms = {t.lower() for t in q.signature_dish_tokens if t}
        if dish_centrality(doc, dish_terms) >= 1.0:
            bonus += _BONUS_MUST_TRY
    name = (doc.get("name") or "").lower()
    if any(t in name for t in intent):
        bonus += _BONUS_NAME
    cuisines = [str(c).lower() for c in (doc.get("cuisines") or []) if c]
    if cuisines and any(t in cuisines[0] for t in intent):
        bonus += _BONUS_PRIMARY_CUIS
    return min(bonus, _BONUS_CAP)


_FINE_DINING_RE = __import__("re").compile(r"fine\s*din|fine\s*dine", __import__("re").IGNORECASE)
_BAR_ONLY_PENALTY = 0.5


def _fine_dining_adjust(doc: dict, q: StructuredQuery) -> float:
    """A 'fine dining' ask wants a fine-dining RESTAURANT. Penalize a pure
    cocktail bar / lounge (Punchline for 'fine dining'); reward the explicit
    fine_dining serves_as tag. v3-gated; only when the diner did NOT ask for a
    bar. (NOTE: ~47% of docs are un-enriched, so a genuinely fine restaurant
    with no tag — e.g. Copper Chimney — can't be rewarded; that's a data gap.)"""
    if _os.environ.get("FINDER_RANKING_V3") != "1" or q.bar_required:
        return 0.0
    if not _FINE_DINING_RE.search(q.raw or ""):
        return 0.0
    a = doc.get("attributes") or {}
    serves = [str(x).lower() for x in (a.get("serves_as") or [])]
    if "fine_dining" in serves:
        return 0.4
    from src.services.finder.scoring import BAR_CUISINE_RE
    cuis = [str(c).lower() for c in (doc.get("cuisines") or [])]
    is_bar = any(BAR_CUISINE_RE.search(c) for c in cuis)
    has_restaurant = any("restaurant" in c or "dining" in c or "bistro" in c for c in cuis)
    return -_BAR_ONLY_PENALTY if (is_bar and not has_restaurant) else 0.0


def _taste_tiebreak(doc: dict, q: StructuredQuery) -> float:
    pref = getattr(q, "prefer_cuisines", None) or []
    lean = getattr(q, "budget_lean", None)
    if not pref and not lean:
        return 0.0
    bonus = 0.0
    if pref:
        hay = " ".join(doc.get("cuisines") or []).lower()
        if any(c in hay for c in pref):
            bonus += _TASTE_CUISINE_BONUS
    if lean and (doc.get("priceBand") or doc.get("price_band")) == lean:
        bonus += _TASTE_BUDGET_BONUS
    return bonus


def score_one_v2(doc: dict, q: StructuredQuery,
                 user_lat: float | None = None, user_lng: float | None = None) -> dict:
    ms = match_strength(doc, q)
    qm = quality_modifier(doc)
    sit = situational(doc, q, user_lat, user_lng)
    score = (ms * qm + sit + _specialist_bonus(doc, q)
             + _fine_dining_adjust(doc, q))
    score += _taste_tiebreak(doc, q)
    # Surface the raw km too (situational discards it): the card shows it
    # ("1.6 km") and the v3 tier layer reads it for GPS-relative tiering —
    # without it every near-me result tier-bucketed as unknown/'trip'.
    _, dkm = _distance_factor(doc, user_lat, user_lng)
    v2 = {"score": score, "match_strength": ms, "quality_modifier": qm, "situational": sit}
    # Mirror the v1 _score contract so orchestrator/_to_out/derive_confidence work
    # unchanged. `breakdown` carries match_strength so the no-match floor can read it.
    return {
        "score": score,
        "match_strength": ms,
        "relevance_factor": ms,            # alias used by derive_confidence
        "distance_factor": sit,
        "distance_km": dkm,
        "breakdown": {"match_strength": ms, "quality_modifier": qm, "situational": sit},
        "_v2": v2,
    }


def score_candidates_v2(docs: list[dict], q: StructuredQuery,
                        user_lat: float | None = None, user_lng: float | None = None) -> list[dict]:
    enriched = [{**d, "_score": score_one_v2(d, q, user_lat, user_lng)} for d in docs]
    enriched.sort(key=lambda d: d["_score"]["score"], reverse=True)
    return enriched
