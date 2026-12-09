"""Multi-dimensional relevance gate + deterministic ranking + freshness.

Cuisine is the hard gate (when expressed). Vibe (mood/ambience/occasion/audience) is
a strong RANKING signal rather than a hard gate — the enrichment tags cover ~1/3 of
the catalog, so gating on them would wrongly empty out results; instead a genuine vibe
match outranks raw proximity, so a cozy/romantic spot a bit further beats a closer
generic one, while places with no tags stay eligible as fallback.
"""
import re
from src.services.finder.engine.types import RankResult

# Dessert/bakery VENUE types (matched on `cuisines`, which reliably encodes venue type).
# A place whose EVERY cuisine is one of these is a dessert-only shop — the wrong HERO for
# a meal/date unless dessert was actually asked. Deliberately NOT juice/falooda: a juice
# centre can be a famous savoury spot (e.g. pav bhaji), and the dish match exempts it anyway.
_DESSERT_RE = re.compile(
    r"cake|bakery|bake shop|patisserie|pastr|dessert|ice ?cream|gelato|frozen yogurt|"
    r"sweet shop|mithai|chocolat|candy shop|confection|donut|doughnut|creamery|cupcake|waffle|cookie",
    re.IGNORECASE,
)


def _dish_score(doc, intent) -> float:
    """How well a place matches the diner's LITERAL dish. signature_dishes (the
    enrichment's name-independent record of what a place is known for) is the strong
    signal — and the EARLIER the dish sits in that list, the more the place is known for
    it (1.0 if it leads, 0.8 if it's listed but buried). The dish in the NAME is weaker
    (often a generic 'X Junction'). 0 if no dish asked or no match."""
    dishes = [str(d).lower() for d in (getattr(intent, "dish_terms", None) or []) if str(d).strip()]
    if not dishes:
        return 0.0
    attrs = doc.get("attributes") or {}
    # a cuisine-style term ('korean', 'seafood') that IS the place's cuisine is a specialist
    cuis = [str(c).lower() for c in (doc.get("cuisines") or [])]
    if any(d in c for d in dishes for c in cuis):
        return 1.0
    sig = [str(x).lower() for x in (doc.get("signatureDishes") or attrs.get("signature_dishes") or [])]
    for idx, s in enumerate(sig):
        if any(d in s for d in dishes):
            return 1.0 if idx < 3 else 0.8        # prominent vs merely-listed
    if any(d in (doc.get("name") or "").lower() for d in dishes):
        return 0.6
    return 0.0


def _dessert_only(doc) -> bool:
    cuisines = [c for c in (doc.get("cuisines") or []) if isinstance(c, str) and c.strip()]
    if not cuisines:
        return False
    return all(_DESSERT_RE.search(c) for c in cuisines)


def _wants_dessert(intent) -> bool:
    terms = [str(t).lower() for t in
             (intent.categories or []) + (getattr(intent, "dish_terms", None) or [])]
    return any(_DESSERT_RE.search(t) for t in terms)


# Quick-eats signals — a place carrying ANY of these (even alongside a 'restaurant' tag)
# is not a sit-down DATE venue: you don't take a date to a bhelpuri stall or a fast-food
# counter. Fine for a craving; kept off the HERO only for a romantic occasion. (ANY-match,
# unlike dessert's ALL-match, because one 'Snack bar' tag already disqualifies a date spot.)
_QUICK_RE = re.compile(
    r"snack bar|fast food|food stall|street food|food court|\bstall\b|kiosk|juice|"
    + _DESSERT_RE.pattern, re.IGNORECASE)


# Google often mislabels a sweet/snack stall as a plain 'Restaurant', so for venue-type
# (NOT dishes) the NAME is a fair backstop: a place called '… Sweet & Farshan', 'Ravi
# Sandwich', 'Dabeli Corner' is not a date venue whatever its cuisine tag says.
_QUICK_NAME_RE = re.compile(
    r"sweet|mithai|farsan|farshan|\bsandwich\b|dabeli|vada ?pav|\bjuice\b|\bsnacks?\b|"
    r"fast food|\bchaat\b|\bbhel\b|\bmisal\b|\bfrankie?\b|\bfranky\b",
    re.IGNORECASE)


def _has_quick_signal(doc) -> bool:
    if any(_QUICK_RE.search(c) for c in (doc.get("cuisines") or []) if isinstance(c, str)):
        return True
    return bool(_QUICK_NAME_RE.search(doc.get("name") or ""))


def _romantic_occasion(intent) -> bool:
    occ = (intent.occasion or "").lower()
    amb = " ".join(intent.ambience or []).lower()
    aud = " ".join(intent.audience or []).lower()
    return (any(k in occ for k in ("date", "couple", "anniversary", "romantic"))
            or "romantic" in amb or "couple" in aud)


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
    # cuisine / dish is the only HARD gate (vibe is sparse -> ranked, not gated). A place
    # passes if it matches the grounded category bucket OR carries the literal dish —
    # so a pav-bhaji specialist filed under plain 'Restaurant' still clears the gate.
    cats = [c.lower() for c in (intent.categories or [])]
    dishes = [str(d).lower() for d in (getattr(intent, "dish_terms", None) or [])]
    if cats or dishes:
        return any(c in hay for c in cats) or any(d in hay for d in dishes)
    return True   # pure-discovery or vibe-only: eligible; vibe_score sorts the slate


def score_one(cand, intent) -> float:
    doc = cand.doc
    proximity = 1.0 / (1.0 + cand.distance_km)                 # nearer is higher
    rating = float((doc.get("google") or {}).get("rating") or doc.get("rating") or 0.0)
    quality = rating / 5.0
    dish = _dish_score(doc, intent)
    if _vibe_expressed(intent):
        # vibe-led: a real vibe match outranks raw proximity; proximity/quality break ties
        base = 0.5 * vibe_score(doc, intent) + 0.32 * proximity + 0.18 * quality
    else:
        # discovery: nearest well-loved
        base = 0.62 * proximity + 0.30 * quality + 0.08 * vibe_score(doc, intent)
    # Dish precision: a genuine signature-dish match (0.6) outranks a nearer place that
    # only shares the broad bucket — so 'pav bhaji' surfaces Sai Pavbhaji, not the closest
    # bhelpuri house. Weighted to dominate proximity without overriding a strong vibe match.
    score = base + 0.6 * dish
    # Venue-type vs occasion guards (skipped when the diner asked for that food, or THIS
    # place is the dish match — e.g. a juice centre famous for pav bhaji):
    if dish == 0.0 and not _wants_dessert(intent):
        if _dessert_only(doc):
            score *= 0.25                     # a dessert shop is never a meal HERO
        elif _romantic_occasion(intent) and _has_quick_signal(doc):
            score *= 0.25                     # a snack/fast-food counter is not a date HERO
    return round(score, 6)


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
