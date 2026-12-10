"""Deterministic card enrichment for the concierge — no LLM, no I/O.

`why_line()` composes a one-line 'why' from real structured fields only (never
asserts a dish/review the doc doesn't have). `diverse_alternates()` selects
backups that differ from the hero on one axis (cheaper / fancier / cuisine) so
the alternates feel meaningful rather than next-in-rank.
"""
import logging
import os

log = logging.getLogger("finder.card_enrich")

_PRICE_TIER = {"value": 0, "mid": 1, "premium": 2}
_PRICE_TIER_4 = {"value": 0, "mid": 1, "premium": 2, "luxury": 3}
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


# Occasion tag → the phrase the card should lead with for a vibe ask.
_OCCASION_PHRASE = {
    "anniversary_couple": "great for a date",
    "first_date": "great for a first date",
    "family_with_elders": "good for a family meal",
    "sunday_brunch_family": "good for a family brunch",
    "casual_friends_catchup": "good for a hangout with friends",
    "kids_birthday": "good for a kids' celebration",
    "office_lunch": "handy for a work lunch",
    "pre_wedding_family_meet": "good for a family get-together",
}
_SERVES_PHRASE = {
    "date_night": "great for a date night",
    "fine_dining": "a proper fine-dining spot",
}


def _vibe_reason(doc: dict, q) -> str | None:
    """For an experiential (vibe/occasion) ask, a reason that leads with the
    AMBIENCE/OCCASION the diner wanted — not the signature dish. Returns None
    when the ask isn't experiential or the doc has no vibe evidence (so the
    normal dish/rating reason is used)."""
    try:
        from src.services.finder.ranking.vibe import is_experiential
    except Exception:
        return None
    if q is None or not is_experiential(q):
        return None
    attrs = doc.get("attributes") or {}
    g = (doc.get("sources") or {}).get("google") or {}
    area = doc.get("area") or "Mumbai"
    rating = g.get("rating")
    rating_bit = f", {rating}★" if rating else ""
    amb = [a for a in (attrs.get("ambience") or []) if isinstance(a, str) and a.strip()]
    serves = [str(s).lower() for s in (attrs.get("serves_as") or [])]
    occ = [str(o).lower() for o in (attrs.get("indian_occasions") or [])]
    # Prefer an explicit serves_as date/fine-dining phrase, then an occasion,
    # then the ambience adjectives.
    for s in serves:
        if s in _SERVES_PHRASE:
            amb_bit = f" — {', '.join(amb[:2])}" if amb else ""
            return f"{_SERVES_PHRASE[s]}{amb_bit} in {area}{rating_bit}"
    for o in occ:
        if o in _OCCASION_PHRASE:
            amb_bit = f"{amb[0]}, " if amb else ""
            return f"{amb_bit}{_OCCASION_PHRASE[o]} in {area}{rating_bit}"
    if amb:
        return f"{', '.join(amb[:2])} vibe in {area}{rating_bit}"
    return None


def why_line(doc: dict, q=None) -> str:
    """One-line 'why', composed only from fields the doc actually has. A
    high-gem pick is prefixed 'a local gem — ' so our judgement is transparent.
    When `q` is an experiential (vibe/occasion) ask, lead with the vibe reason
    instead of the signature dish (a 'romantic date' ask shouldn't read
    'known for butter chicken')."""
    g = (doc.get("sources") or {}).get("google") or {}
    attrs = doc.get("attributes") or {}
    area = doc.get("area") or "Mumbai"
    rating = g.get("rating")
    price = doc.get("priceBand") or "mid"
    cuisine = _clean_cuisine(doc.get("cuisines") or [])
    dishes = [d for d in (attrs.get("signature_dishes") or []) if isinstance(d, str) and d.strip()]
    ambience = [a for a in (attrs.get("ambience") or []) if isinstance(a, str) and a.strip()]
    rating_bit = f", {rating}★" if rating else ""
    _vibe = _vibe_reason(doc, q)
    if _vibe:
        base = _vibe
    elif dishes:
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


def _diversity_fill(hero: dict, candidates: list[dict], k: int) -> list[dict]:
    """Plan 4: multi-facet MMR diversity when FINDER_RANKING_V2 is on, else the
    legacy single-axis diverse_alternates. Imported lazily to avoid an import
    cycle (assemble.py imports _tier from this module)."""
    if k <= 0:
        return []
    if os.environ.get("FINDER_RANKING_V2") == "1":
        from src.services.finder.ranking.assemble import mmr_diverse
        return mmr_diverse(hero, candidates, k=k)
    return diverse_alternates(hero, candidates, k=k)


def top_gems(hero: dict, candidates: list[dict], n: int = 4) -> list[dict]:
    """The top-n in-band hidden gems (gem_signal > 0, review count in band),
    hero-excluded, sorted by gem_signal desc — the rotation pool for the gem
    backup slot on vague queries."""
    scored: list[tuple[float, dict]] = []
    for c in candidates:
        if c.get("finderSlug") == hero.get("finderSlug"):
            continue
        gem = float((c.get("attributes") or {}).get("gem_signal") or 0.0)
        count = int(((c.get("sources") or {}).get("google") or {}).get("reviewCount") or 0)
        if gem > 0.0 and _GEM_BAND_MIN <= count <= _GEM_BAND_MAX:
            scored.append((gem, c))
    scored.sort(key=lambda t: t[0], reverse=True)
    return [c for _, c in scored[:n]]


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


def fair_slate(hero: dict, candidates: list[dict], k: int = 3, gem_override: dict | None = None) -> list[dict]:
    """diverse_alternates, but guarantee one hidden gem in the slate. Picks the
    best in-band gem first (reason 'a local gem'), then fills the remaining
    slots with diverse_alternates over the rest. When no gem qualifies — OR the
    hero is itself a gem (the guarantee is already met) — this is exactly
    diverse_alternates, so the slate keeps its 'different angle' diversity
    instead of stacking a second gem.

    gem_override: when provided, use this doc as the gem slot instead of calling
    _best_gem — allows the caller (orchestrator) to rotate the gem across vague
    queries rather than always pinning the single top gem."""
    if _is_gem(hero):
        return _diversity_fill(hero, candidates, k=k)
    gem = gem_override if gem_override is not None else _best_gem(hero, candidates)
    if gem is None:
        return _diversity_fill(hero, candidates, k=k)
    gem["_alt_reason"] = "a local gem"
    rest = [c for c in candidates if c.get("finderSlug") != gem.get("finderSlug")]
    fillers = _diversity_fill(hero, rest, k=max(0, k - 1))
    return ([gem] + fillers)[:k]


_CROWD_FAV_LOVE = 0.7   # genuine_love at/above this = a crowd favorite


def card_stamps(doc: dict) -> list[str]:
    """Short 'stamp' badges for a result card, from the doc's own enrichment —
    so the gem signal, a signature dish, and crowd love show as badges instead
    of needing a dedicated slate slot. Ordered by salience, capped at 3."""
    from src.ingest.derive_tags import enriched_or_derived  # match.py's import path
    a = doc.get("attributes") or {}
    g = (doc.get("sources") or {}).get("google") or {}
    stamps: list[str] = []
    if _is_gem(doc):
        stamps.append("💎 hidden gem")
    must = enriched_or_derived(doc, "must_try_dish")
    if must and str(must).strip():
        stamps.append(f"🔥 famous for {str(must).strip()}")
    love = float(a.get("genuine_love") or 0.0)
    rating = float(g.get("rating") or 0.0)
    rc = int(g.get("reviewCount") or 0)
    if love >= _CROWD_FAV_LOVE or (rating >= 4.5 and rc >= 500):
        stamps.append("❤️ crowd favorite")
    return stamps[:3]


def _tier(doc: dict) -> int:
    """Numeric price tier for `doc`. Prefers the 4-tier `attributes.price_tier`
    field (value=0, mid=1, premium=2, luxury=3); falls back to the top-level
    `priceBand` via the 3-tier `_PRICE_TIER` map; defaults to 1 (mid)."""
    attrs = doc.get("attributes") or {}
    tier4 = attrs.get("price_tier")
    if tier4 is not None:
        val = _PRICE_TIER_4.get(str(tier4).lower())
        if val is not None:
            return val
    # Fall back to top-level priceBand (3-tier)
    return _PRICE_TIER.get((doc.get("priceBand") or "").lower(), 1)


def premium_spread_slate(hero: dict, candidates: list[dict], q: object, k: int = 3, gem_override: dict | None = None) -> list[dict]:
    """Return a k-slate of backup candidates. When `q.price_intent` is set, the
    user has stated a price preference — delegate to `fair_slate` unchanged.

    When `price_intent` is None (user expressed an experience with no price
    signal, e.g. "fine dining in Bandra"), guarantee a SPREAD: the slate will
    contain at least one candidate cheaper than the hero AND at least one
    premium/luxury candidate (tier ≥ 2), so the user sees the range and can
    refine their intent.

    Gem guarantee: when a hidden gem exists in the pool, it is reserved first
    (tagged "a local gem") so the cheaper/splurge slots cannot consume it with
    a different reason. Remaining slots after the gem + cheaper + splurge are
    filled by `diverse_alternates`. All results are hero-excluded and
    slug-deduped.

    gem_override: forwarded to fair_slate (price_intent path) and used in the
    gem-reservation block (no-price-intent path) instead of _best_gem, so a
    rotated gem from the orchestrator is honoured in both code paths."""
    if getattr(q, "price_intent", None) is not None:
        return fair_slate(hero, candidates, k=k, gem_override=gem_override)

    hero_tier = _tier(hero)
    hero_slug = hero.get("finderSlug")

    def _rating(doc: dict) -> float:
        return float(((doc.get("sources") or {}).get("google") or {}).get("rating") or 0.0)

    # All candidates excluding the hero
    pool = [c for c in candidates if c.get("finderSlug") != hero_slug]

    chosen: list[dict] = []
    chosen_slugs: set[str] = set()

    def _add(doc: dict, reason: str) -> None:
        slug = doc.get("finderSlug")
        if slug not in chosen_slugs:
            doc["_alt_reason"] = reason
            chosen.append(doc)
            chosen_slugs.add(slug)

    # Gem slot: reserve the best in-band gem before cheaper/splurge allocation
    # so it doesn't get consumed with a different reason (mirrors fair_slate's
    # gem-first approach). Skip when the hero is already a gem.
    if not _is_gem(hero):
        gem = gem_override if gem_override is not None else _best_gem(hero, pool)
        if gem is not None:
            _add(gem, "a local gem")

    # Slot: best cheaper-tier candidate (highest rating) not already chosen
    cheaper_pool = [c for c in pool if _tier(c) < hero_tier and c.get("finderSlug") not in chosen_slugs]
    if cheaper_pool:
        best_cheaper = max(cheaper_pool, key=_rating)
        _add(best_cheaper, "cheaper")

    # Slot: best premium/luxury candidate not already chosen
    splurge_pool = [c for c in pool if _tier(c) >= 2 and c.get("finderSlug") not in chosen_slugs]
    if splurge_pool:
        best_splurge = max(splurge_pool, key=_rating)
        _add(best_splurge, "splurge")

    # Fill remaining slots with diversity filler over the rest
    remaining_k = max(0, k - len(chosen))
    if remaining_k > 0:
        rest = [c for c in pool if c.get("finderSlug") not in chosen_slugs]
        fillers = _diversity_fill(hero, rest, k=remaining_k)
        for f in fillers:
            _add(f, f.get("_alt_reason", "also good"))

    return chosen[:k]
