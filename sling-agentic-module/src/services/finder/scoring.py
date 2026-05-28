"""Deterministic ranking for v0 — no LLM in the scoring path.

v2 (2026-05-28): scores on enrichment.signature_dishes / activities /
audience / specialty_cuisine in addition to ambience/bar/etc. Strict
mode (set when query has dish/activity/audience tokens) applies
negative penalties when the doc clearly doesn't match the asked-for
signal — so the confidence floor can reject weak picks rather than
defaulting to "any place in this area".
"""
import math
from src.models.finder import StructuredQuery


OCCASION_WEIGHTS = {
    "date":        {"ambience": 0.50, "music": 0.05, "bar": 0.10, "outdoor": 0.15, "quiet": 0.20, "group": 0.00},
    "drinks":      {"ambience": 0.15, "music": 0.20, "bar": 0.40, "outdoor": 0.10, "quiet": 0.00, "group": 0.15},
    "friends":     {"ambience": 0.25, "music": 0.20, "bar": 0.15, "outdoor": 0.10, "quiet": 0.00, "group": 0.30},
    "family":      {"ambience": 0.30, "music": 0.00, "bar": 0.00, "outdoor": 0.10, "quiet": 0.20, "group": 0.40},
    "solo":        {"ambience": 0.40, "music": 0.00, "bar": 0.05, "outdoor": 0.15, "quiet": 0.30, "group": 0.10},
    "celebration": {"ambience": 0.35, "music": 0.15, "bar": 0.15, "outdoor": 0.10, "quiet": 0.00, "group": 0.25},
}

NICE_AMBIENCE = {"cozy", "aesthetic", "romantic", "classy", "chill"}

# v2 component weights — tuned for matchmaker confidence floor (see confidence.py).
# Bonuses are large enough that a single dish/activity hit pulls a doc above the
# strict-mode threshold; penalties are large enough that a strict-mode query against
# a doc with v2 data but no overlap nets negative and falls below the floor.
SIGNATURE_DISH_HIT = 2.5            # per overlapping dish
SIGNATURE_DISH_MISS_PENALTY = -1.0  # strict mode + doc has dishes but no overlap

ACTIVITY_HIT = 3.0                  # per overlapping activity
ACTIVITY_STRICT_MISS_PENALTY = -3.0 # strict mode + asked for activity, doc has none/different

AUDIENCE_HIT = 1.5                  # per overlapping audience (no penalty — softer signal)

SPECIALTY_HIT = 2.0                 # exact specialty match
SPECIALTY_STRICT_MISS_PENALTY = -1.5  # strict mode + asked for specialty, doc differs


def occasion_fit(attrs: dict, occasion: str | None) -> float:
    """Return a 0..1 fit score for a restaurant given the occasion.

    Inputs use camelCase keys from Mongo (noiseLevel, groupFriendly).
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

    Per-source contribution: rating_normalised × log-saturation(reviewCount).
    Weights are log(1+reviewCount). Returns 0..1.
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


def _vibe_components(enrichment: dict, q: StructuredQuery) -> dict[str, float]:
    """Score the v2 enrichment fields against query tokens. Empty/missing v1 docs
    contribute zero (no score, no penalty).

    Returns a dict of component_name -> signed score. Sum is added to the
    main score post-multiplier so a single strong signal can move a doc up.
    """
    components: dict[str, float] = {}

    # signature_dishes — set of lowercase dish strings
    if q.signature_dish_tokens:
        doc_dishes = {d.lower() for d in (enrichment.get("signature_dishes") or []) if d}
        query_dishes = {d.lower() for d in q.signature_dish_tokens if d}
        overlap = doc_dishes & query_dishes
        if overlap:
            components["signature_dish"] = SIGNATURE_DISH_HIT * len(overlap)
        elif doc_dishes and q.strict_mode:
            # Doc has dish data and none match → bad fit
            components["signature_dish"] = SIGNATURE_DISH_MISS_PENALTY
        # else: no doc data, no signal either way → 0 contribution

    # activities — closed vocab
    if q.activity_tokens:
        doc_acts = {a for a in (enrichment.get("activities") or []) if a}
        query_acts = set(q.activity_tokens)
        overlap = doc_acts & query_acts
        if overlap:
            components["activity"] = ACTIVITY_HIT * len(overlap)
        elif q.strict_mode:
            # In strict mode (user asked for karaoke), missing activities is fatal
            components["activity"] = ACTIVITY_STRICT_MISS_PENALTY

    # audience — closed vocab, softer signal
    if q.audience_tokens:
        doc_aud = {a for a in (enrichment.get("audience") or []) if a}
        query_aud = set(q.audience_tokens)
        overlap = doc_aud & query_aud
        if overlap:
            components["audience"] = AUDIENCE_HIT * len(overlap)
        # No penalty — audience tags are softer than activities

    # specialty_cuisine — single string
    if q.specialty_cuisine_token:
        doc_specialty = enrichment.get("specialty_cuisine")
        if doc_specialty == q.specialty_cuisine_token:
            components["specialty"] = SPECIALTY_HIT
        elif q.strict_mode and doc_specialty is not None:
            # Doc has a specialty but it doesn't match the ask
            components["specialty"] = SPECIALTY_STRICT_MISS_PENALTY

    return components


def score_one(doc: dict, q: StructuredQuery) -> dict:
    """Compute the full score for one restaurant doc against a query.

    v0 ranking: fit × quality × (1 + 0 + 0) — personalization + social = 0.
    v2 (additive): + sum(vibe_components) for explicit query-token matches.
    """
    attrs = doc.get("attributes") or {}
    enrichment = attrs.get("enrichment") or {}
    enrich_conf = enrichment.get("confidence", 0.5)
    # Fit is discounted by how confident the LLM was — noisy attrs don't dominate
    fit = occasion_fit(attrs, q.occasion) * enrich_conf
    public_q = blended_public_quality(doc.get("sources") or {})
    # v0: w = 0 → quality = public_q (no first-party signal yet)
    quality = public_q
    personal = 0
    social = 0
    base_score = fit * quality * (1 + personal + social)

    # v2 — explicit-token components are additive on top of the multiplicative base.
    # The new vibe fields (signature_dishes, activities, audience, specialty_cuisine)
    # live on attributes.* (alongside attributes.enrichment metadata), not inside
    # attributes.enrichment.* — so we pass attrs, not enrichment.
    vibe_components = _vibe_components(attrs, q)
    vibe_total = sum(vibe_components.values())

    score = base_score + vibe_total

    out = {
        "score": score,
        "base_score": base_score,
        "fit": fit,
        "quality": quality,
        "public_q": public_q,
        "enrichment_conf": enrich_conf,
        "vibe_total": vibe_total,
    }
    # Merge per-component breakdown — useful for debugging in recommendation_log
    for k, v in vibe_components.items():
        out[f"comp_{k}"] = v
    return out


def score_candidates(docs: list[dict], q: StructuredQuery) -> list[dict]:
    """Score every candidate and return sorted descending."""
    enriched = []
    for d in docs:
        s = score_one(d, q)
        enriched.append({**d, "_score": s})
    enriched.sort(key=lambda d: d["_score"]["score"], reverse=True)
    return enriched
