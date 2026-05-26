"""Deterministic ranking for v0 — no LLM in the scoring path."""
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


def score_one(doc: dict, q: StructuredQuery) -> dict:
    """Compute the full score for one restaurant doc against a query.

    v0 ranking: fit × quality × (1 + 0 + 0) — personalization + social = 0.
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
    score = fit * quality * (1 + personal + social)
    return {
        "score": score,
        "fit": fit,
        "quality": quality,
        "public_q": public_q,
        "enrichment_conf": enrich_conf,
    }


def score_candidates(docs: list[dict], q: StructuredQuery) -> list[dict]:
    """Score every candidate and return sorted descending."""
    enriched = []
    for d in docs:
        s = score_one(d, q)
        enriched.append({**d, "_score": s})
    enriched.sort(key=lambda d: d["_score"]["score"], reverse=True)
    return enriched
