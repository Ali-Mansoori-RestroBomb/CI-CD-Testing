"""Confidence label calculator + matchmaker confidence floor.

v0: every restaurant gets 'public-only' unless we explicitly degrade
to 'low-match' (set upstream by loosen_and_retry).

Phase 1+: returns 'community-light' when w > 0 but < threshold,
'verified' when w >= threshold.

v2 (2026-05-28): adds the confidence FLOOR — if the matchmaker's top
pick can't beat a minimum score, the route returns a no_match shape
instead of a weak default. This is the "we don't always return
something" fix.
"""
from src.models.finder import StructuredQuery


# Score floors for the matchmaker. Tuned against the v2 score components
# in scoring.py — see SIGNATURE_DISH_HIT / ACTIVITY_HIT / etc.
#
# In strict mode (user asked for dish/activity/audience/specialty), a single
# matching activity (+3.0) easily clears 1.0. A doc with no v2 data but
# decent public quality might score 0.5–0.8 base — below the strict floor
# but above the loose floor, so it returns under "loose mode" queries.
#
# In loose mode (no explicit tokens), basically any positive score passes —
# we only reject when something has genuinely gone wrong upstream.
STRICT_MIN_SCORE = 1.0
LOOSE_MIN_SCORE = -2.0


def label_from_w(w: float) -> str:
    if w >= 0.6:
        return "verified"
    if w > 0:
        return "community-light"
    return "public-only"


def confidence_weight(stats: dict | None, occasion: str | None) -> float:
    """v0 stub: returns 0 always. Phase 1 reads finder_restaurant_stats."""
    return 0.0


def has_acceptable_match(top_score: float, strict_mode: bool) -> bool:
    """True iff the top-scoring doc clears the confidence floor for the mode.

    Strict mode (query has dish/activity/audience tokens): demand a real
    positive signal — empty signal means we'd be guessing.
    Loose mode (generic vibe query): allow weakly-positive matches — we have
    enough side channels (ambience, area, public quality) to pick something
    reasonable.
    """
    threshold = STRICT_MIN_SCORE if strict_mode else LOOSE_MIN_SCORE
    return top_score >= threshold


def has_strict_signal(doc: dict, q: StructuredQuery) -> bool:
    """Whether a candidate contains evidence for one of the query's strict axes."""
    attrs = doc.get("attributes") or {}
    dishes = {
        str(value).strip().lower()
        for value in (attrs.get("signature_dishes") or [])
    }
    activities = {
        str(value).strip().lower()
        for value in (attrs.get("activities") or [])
    }
    query_dishes = {str(value).strip().lower() for value in q.signature_dish_tokens or []}
    query_activities = {str(value).strip().lower() for value in q.activity_tokens or []}

    if dishes & query_dishes or activities & query_activities:
        return True

    specialty = q.specialty_cuisine_token
    if specialty:
        specialty = specialty.strip().lower()
        strengths = attrs.get("specialty_strength") or {}
        strength = strengths.get(specialty) if isinstance(strengths, dict) else None
        return (
            str(attrs.get("specialty_cuisine") or "").strip().lower() == specialty
            or isinstance(strength, (int, float)) and strength > 0
        )
    return False


def _humanise_token(t: str) -> str:
    """karaoke_night -> 'karaoke night'."""
    return t.replace("_", " ").strip()


def explain_no_match(q: StructuredQuery) -> dict[str, str]:
    """Generate an honest empty-state response with actionable next steps.

    Returns a dict with `headline` (what's missing) and `subline` (specific
    things the user can do — drop a filter, change area, etc.). The PWA
    renders these verbatim.

    v3.2c (A4.4) — the subline now names the specific constraint to relax
    rather than generic 'refine and try again' copy.
    """
    missing: list[str] = []

    if q.activity_tokens:
        labels = [_humanise_token(t) for t in q.activity_tokens]
        missing.append(", ".join(labels))
    if q.signature_dish_tokens:
        missing.append(", ".join(q.signature_dish_tokens))
    if q.specialty_cuisine_token:
        missing.append(f"{q.specialty_cuisine_token} cuisine")

    # Build the actionable subline based on what constraints are active.
    # Prioritise the most-likely-relaxable constraint first.
    suggestions: list[str] = []
    if q.budget_max_per_head_inr:
        suggestions.append(f"raise the budget above ₹{q.budget_max_per_head_inr}")
    if q.seating_required:
        seat_label = " or ".join(q.seating_required).replace("_", " ")
        suggestions.append(f"drop the {seat_label} filter")
    if q.dietary_strict:
        diet_label = " + ".join(t.replace("_", " ") for t in q.dietary_strict)
        suggestions.append(f"loosen the {diet_label} filter")
    if q.bar_required:
        suggestions.append("try a restaurant without a full bar")
    if q.area and (q.signature_dish_tokens or q.specialty_cuisine_token):
        suggestions.append(f"try a different area than {q.area}")
    if q.must_be_open_now:
        suggestions.append("try a different time of day")

    if missing:
        focus = " · ".join(missing)
        area_clause = f" in {q.area}" if q.area else " in this area"
        subline = (
            "try: " + " · ".join(suggestions[:2])
            if suggestions
            else "try a different area or drop a filter"
        )
        return {
            "headline": f"we don't have great {focus} data{area_clause} yet",
            "subline": subline,
        }

    # No specific missing-attribute story — fall back to constraint-driven copy
    if suggestions:
        return {
            "headline": "no great match for these exact constraints",
            "subline": "try: " + " · ".join(suggestions[:2]),
        }
    return {
        "headline": "no great match for this exact vibe",
        "subline": "try a different mood or area",
    }
