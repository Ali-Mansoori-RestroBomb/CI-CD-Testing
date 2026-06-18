"""Multi-dimensional relevance gate + deterministic ranking + freshness.

Cuisine is the hard gate (when expressed). Vibe (mood/ambience/occasion/audience) is
a strong RANKING signal rather than a hard gate — the enrichment tags cover ~1/3 of
the catalog, so gating on them would wrongly empty out results; instead a genuine vibe
match outranks raw proximity, so a cozy/romantic spot a bit further beats a closer
generic one, while places with no tags stay eligible as fallback.
"""
from src.services.finder.engine.types import RankResult


def _lower_set(xs) -> set:
    return {str(x).lower() for x in (xs or []) if str(x).strip()}


def _text(doc) -> str:
    attrs = doc.get("attributes") or {}
    parts = [doc.get("name") or "", " ".join(doc.get("cuisines") or []),
             " ".join(attrs.get("ambience") or []), " ".join(attrs.get("audience") or []),
             " ".join(attrs.get("indian_occasions") or []),
             " ".join(doc.get("signatureDishes") or attrs.get("signature_dishes") or [])]
    return " ".join(parts).lower()


def vibe_score(doc, intent) -> float:
    """0..1 overlap of the diner's vibe tags with the doc's enrichment tags. Averaged
    across the dimensions the diner actually expressed (ambience, occasion, audience)."""
    attrs = doc.get("attributes") or {}
    d_amb, d_aud = _lower_set(attrs.get("ambience")), _lower_set(attrs.get("audience"))
    d_occ = _lower_set(attrs.get("indian_occasions"))
    i_amb = _lower_set((intent.ambience or []) + (intent.mood or []))
    i_aud = _lower_set(intent.audience)
    i_occ = {intent.occasion.lower()} if intent.occasion else set()
    total = 0.0
    dims = 0
    if i_amb:
        dims += 1
        total += len(i_amb & d_amb) / len(i_amb)
    if i_occ:
        dims += 1
        total += 1.0 if (i_occ & d_occ) else 0.0
    if i_aud:
        dims += 1
        total += len(i_aud & d_aud) / len(i_aud)
    return (total / dims) if dims else 0.0


def _vibe_expressed(intent) -> bool:
    return bool(intent.ambience or intent.mood or intent.audience or intent.occasion)


def relevant(cand, intent) -> bool:
    doc = cand.doc
    hay = _text(doc)
    # cuisine / dish is the only HARD gate (vibe is sparse -> ranked, not gated)
    cats = [c.lower() for c in (intent.categories or [])]
    if cats:
        return any(c in hay for c in cats)
    return True   # pure-discovery or vibe-only: eligible; vibe_score sorts the slate


def score_one(cand, intent) -> float:
    doc = cand.doc
    proximity = 1.0 / (1.0 + cand.distance_km)                 # nearer is higher
    rating = float((doc.get("google") or {}).get("rating") or doc.get("rating") or 0.0)
    quality = rating / 5.0
    if _vibe_expressed(intent):
        # vibe-led: a real vibe match outranks raw proximity; proximity/quality break ties
        vs = vibe_score(doc, intent)
        return round(0.5 * vs + 0.32 * proximity + 0.18 * quality, 6)
    # discovery: nearest well-loved
    return round(0.62 * proximity + 0.30 * quality + 0.08 * vibe_score(doc, intent), 6)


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
