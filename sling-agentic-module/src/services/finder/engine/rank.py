"""Multi-dimensional relevance gate + deterministic ranking + freshness."""
from src.services.finder.engine.types import RankResult


def _text(doc) -> str:
    attrs = doc.get("attributes") or {}
    parts = [doc.get("name") or "", " ".join(doc.get("cuisines") or []),
             " ".join(attrs.get("ambience") or []), " ".join(attrs.get("audience") or []),
             " ".join(attrs.get("indian_occasions") or []),
             " ".join(doc.get("signatureDishes") or attrs.get("signature_dishes") or [])]
    return " ".join(parts).lower()


def relevant(cand, intent) -> bool:
    doc = cand.doc
    hay = _text(doc)
    dims_expressed = False
    # cuisine / dish
    cats = [c.lower() for c in (intent.categories or [])]
    if cats:
        dims_expressed = True
        if not any(c in hay for c in cats):
            return False
    # vibe / mood / ambience / occasion
    vibe = [v.lower() for v in (intent.mood or []) + (intent.ambience or [])]
    if intent.occasion:
        vibe.append(intent.occasion.lower())
    if vibe:
        dims_expressed = True
        if not any(v in hay for v in vibe):
            return False
    # budget gate (price band lean) — soft, handled in score; a hard cap is in retrieve
    if not dims_expressed:
        # pure-discovery: any real eatery passes (non-food already excluded upstream)
        return True
    return True


def score_one(cand, intent) -> float:
    doc = cand.doc
    proximity = 1.0 / (1.0 + cand.distance_km)                 # nearer is higher
    rating = float((doc.get("google") or {}).get("rating") or doc.get("rating") or 0.0)
    quality = rating / 5.0
    # quality-over-volume: a small bump capped so famous high-volume don't dominate
    fit = 0.0
    hay = _text(doc)
    for v in (intent.mood or []) + (intent.ambience or []):
        if v.lower() in hay:
            fit += 0.1
    return round(0.6 * proximity + 0.3 * quality + min(fit, 0.3), 6)


def rank(candidates, intent, shown) -> RankResult:
    rel = [c for c in candidates if relevant(c, intent)]
    # exclude-shown keys on finderSlug (the catalog's stable identity; `slug` does not
    # exist on the raw doc) — this is what makes repeated asks surface NEW places
    rel = [c for c in rel if (c.doc.get("finderSlug") or c.doc.get("slug") or "").lower() not in shown]
    if not rel:
        return RankResult(no_match=True, reason="no relevant match in range")
    rel.sort(key=lambda c: score_one(c, intent), reverse=True)
    pick = rel[0].doc
    pick["distanceKm"] = rel[0].distance_km
    # diverse alternatives: prefer different cuisine from the pick
    pick_cuis = set((pick.get("cuisines") or [])[:1])
    alts, seen_cuis = [], set(pick_cuis)
    for c in rel[1:]:
        cu = (c.doc.get("cuisines") or ["?"])[0]
        if cu not in seen_cuis or len(alts) < 4:
            c.doc["distanceKm"] = c.distance_km
            alts.append(c.doc); seen_cuis.add(cu)
        if len(alts) >= 4:
            break
    return RankResult(pick=pick, alternatives=alts, radius_used=0.0)
