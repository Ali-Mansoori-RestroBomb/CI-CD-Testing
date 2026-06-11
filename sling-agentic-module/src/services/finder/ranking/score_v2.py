"""score_v2 — compose the v2 law and rank.
    score = match_strength × quality_modifier + situational
Returns the same doc dict augmented with `_score` (compat with the v1 consumer
in orchestrator: it reads d["_score"]["score"] and d["_score"]["breakdown"])."""
from src.models.finder import StructuredQuery
from src.services.finder.ranking.match import match_strength
from src.services.finder.ranking.quality import quality_modifier
from src.services.finder.ranking.situational import situational
from src.services.finder.scoring import _distance_factor


def score_one_v2(doc: dict, q: StructuredQuery,
                 user_lat: float | None = None, user_lng: float | None = None) -> dict:
    ms = match_strength(doc, q)
    qm = quality_modifier(doc)
    sit = situational(doc, q, user_lat, user_lng)
    score = ms * qm + sit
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
