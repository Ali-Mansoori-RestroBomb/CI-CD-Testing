"""situational(doc, q, lat, lng) — additive, ungated, BOUNDED reasons to surface
a place regardless of cuisine fit: proximity, festival, first-party lift.
(crowd / open-now land in a later plan.) Reuses scoring.py helpers. Spec §7.3."""
from src.models.finder import StructuredQuery
from src.services.finder.scoring import _distance_factor, _first_party_lift
from src.services.finder.calendar import current_festival, festival_boost_for_doc

SITUATIONAL_CAP = 2.0  # keep situational a nudge, never a dominator (conservative
#                        pre-shadow default; re-tune against real traffic)


def situational(doc: dict, q: StructuredQuery, lat: float | None, lng: float | None) -> float:
    a = doc.get("attributes") or {}

    dist, _km = _distance_factor(doc, lat, lng)
    if q.area:
        # user NAMED an area → rank by quality/relevance, not GPS proximity WITHIN
        # it. The +1km proximity boost is for area-LESS "near me" queries only;
        # otherwise a place 200m away dominates every vague/price/vibe query for
        # that user (e.g. "mehenga fancy dinner in bandra" → the nearest cafe).
        dist = 0.0

    festival_key = q.festival_token or current_festival()
    fest = festival_boost_for_doc(festival_key, a)

    fp = _first_party_lift(doc.get("finderSlug") or "")

    total = dist + fest + fp
    return max(-SITUATIONAL_CAP, min(SITUATIONAL_CAP, total))
