"""Deterministic card enrichment for the concierge — no LLM, no I/O.

`why_line()` composes a one-line 'why' from real structured fields only (never
asserts a dish/review the doc doesn't have). `diverse_alternates()` selects
backups that differ from the hero on one axis (cheaper / fancier / cuisine) so
the alternates feel meaningful rather than next-in-rank.
"""
import logging

log = logging.getLogger("finder.card_enrich")

_PRICE_TIER = {"value": 0, "mid": 1, "premium": 2}
_GEM_BAND_MIN = 30
_GEM_BAND_MAX = 500
_GEM_WHY_THRESHOLD = 0.6


def _clean_cuisine(cuisines: list[str]) -> str:
    """First usable cuisine label, with the generic Google ' restaurant'
    suffix stripped. Falls back to 'spot'."""
    for c in cuisines or []:
        c = (c or "").strip()
        if not c:
            continue
        label = c[: -len(" restaurant")] if c.lower().endswith(" restaurant") else c
        if label and label.strip().lower() not in ("", "restaurant", "food"):
            return label.strip()
    return "spot"


def why_line(doc: dict) -> str:
    """One-line 'why', composed only from fields the doc actually has. A
    high-gem pick is prefixed 'a local gem — ' so our judgement is transparent."""
    g = (doc.get("sources") or {}).get("google") or {}
    attrs = doc.get("attributes") or {}
    area = doc.get("area") or "Mumbai"
    rating = g.get("rating")
    price = doc.get("priceBand") or "mid"
    cuisine = _clean_cuisine(doc.get("cuisines") or [])
    dishes = [d for d in (attrs.get("signature_dishes") or []) if isinstance(d, str) and d.strip()]
    ambience = [a for a in (attrs.get("ambience") or []) if isinstance(a, str) and a.strip()]
    rating_bit = f", {rating}★" if rating else ""
    if dishes:
        base = f"known for {dishes[0]}{rating_bit} in {area}"
    elif ambience:
        base = f"{ambience[0]} {cuisine} in {area}{rating_bit}"
    elif rating:
        base = f"{cuisine} in {area}, {rating}★"
    else:
        base = f"{cuisine} in {area}, {price}-priced"
    if float(attrs.get("gem_signal") or 0.0) >= _GEM_WHY_THRESHOLD:
        return f"a local gem — {base}"
    return base


def diverse_alternates(hero: dict, candidates: list[dict], k: int = 3) -> list[dict]:
    """Pick up to k candidates that each differ from `hero` on one axis,
    tagging `doc['_alt_reason']`. Distinct reasons are preferred. Falls back to
    rank order ('also good') when nothing differs, logging that it did so the
    narrowing isn't silent."""
    hero_tier = _PRICE_TIER.get(hero.get("priceBand"), 1)
    hero_rating = ((hero.get("sources") or {}).get("google") or {}).get("rating") or 0
    hero_cuisines = {c.lower() for c in (hero.get("cuisines") or [])}

    chosen: list[dict] = []
    used: set[str] = set()
    for c in candidates:
        if len(chosen) >= k:
            break
        tier = _PRICE_TIER.get(c.get("priceBand"), 1)
        rating = ((c.get("sources") or {}).get("google") or {}).get("rating") or 0
        cuisines = {x.lower() for x in (c.get("cuisines") or [])}
        reason = None
        if tier < hero_tier:
            reason = "cheaper"
        elif tier > hero_tier and rating >= hero_rating:
            reason = "fancier"
        elif cuisines and not (cuisines & hero_cuisines):
            reason = _clean_cuisine(c.get("cuisines") or [])
        if reason and reason not in used:
            c["_alt_reason"] = reason
            used.add(reason)
            chosen.append(c)

    if len(chosen) < k:
        chosen_ids = {id(x) for x in chosen}
        for c in candidates:
            if len(chosen) >= k:
                break
            if id(c) in chosen_ids:
                continue
            c["_alt_reason"] = "also good"
            chosen.append(c)
            log.info("diverse_alternates fell back to rank order for %s", c.get("finderSlug"))
    return chosen[:k]


def _best_gem(hero: dict, candidates: list[dict]) -> dict | None:
    """Highest in-band gem_signal candidate (review count in [30,500],
    gem_signal > 0), excluding the hero. None if none qualify."""
    best, best_gem = None, 0.0
    for c in candidates:
        if c.get("finderSlug") == hero.get("finderSlug"):
            continue
        gem = float((c.get("attributes") or {}).get("gem_signal") or 0.0)
        count = ((c.get("sources") or {}).get("google") or {}).get("reviewCount") or 0
        if gem > best_gem and _GEM_BAND_MIN <= int(count or 0) <= _GEM_BAND_MAX:
            best, best_gem = c, gem
    return best


def _is_gem(doc: dict) -> bool:
    """True when the doc is itself an in-band hidden gem (gem_signal past the
    why-line threshold AND review count in the moderate band)."""
    gem = float((doc.get("attributes") or {}).get("gem_signal") or 0.0)
    count = ((doc.get("sources") or {}).get("google") or {}).get("reviewCount") or 0
    return gem >= _GEM_WHY_THRESHOLD and _GEM_BAND_MIN <= int(count or 0) <= _GEM_BAND_MAX


def fair_slate(hero: dict, candidates: list[dict], k: int = 3) -> list[dict]:
    """diverse_alternates, but guarantee one hidden gem in the slate. Picks the
    best in-band gem first (reason 'a local gem'), then fills the remaining
    slots with diverse_alternates over the rest. When no gem qualifies — OR the
    hero is itself a gem (the guarantee is already met) — this is exactly
    diverse_alternates, so the slate keeps its 'different angle' diversity
    instead of stacking a second gem."""
    if _is_gem(hero):
        return diverse_alternates(hero, candidates, k=k)
    gem = _best_gem(hero, candidates)
    if gem is None:
        return diverse_alternates(hero, candidates, k=k)
    gem["_alt_reason"] = "a local gem"
    rest = [c for c in candidates if c.get("finderSlug") != gem.get("finderSlug")]
    fillers = diverse_alternates(hero, rest, k=max(0, k - 1))
    return ([gem] + fillers)[:k]
