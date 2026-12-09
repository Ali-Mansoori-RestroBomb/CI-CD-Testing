"""Plan 4 — diverse slate (MMR). Pure assembly helpers: given the ranked pool
(each doc carrying its v2 `_score`), choose k backups that are individually
relevant yet collectively varied across cuisine / price / vibe / area, measured
against the hero and the already-chosen backups. Flag-gated by the caller."""
from __future__ import annotations

from src.services.finder.card_enrich import _tier  # 4-tier price (value0..luxury3), priceBand fallback

# Facet weights sum to 1.0 → _facet_sim ∈ [0,1]. Calibration constants (spec §16).
FACET_WEIGHTS = {"cuisine": 0.40, "price": 0.25, "vibe": 0.20, "area": 0.15}
MMR_LAMBDA = 0.70  # relevance vs diversity; >0.5 keeps backups relevant first


def _jaccard(a: set, b: set) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    union = len(a | b)
    return inter / union if union else 0.0


def _norm_cuisines(doc: dict) -> set:
    return {
        c.lower().replace(" restaurant", "").strip()
        for c in (doc.get("cuisines") or []) if c and str(c).strip()
    }


def _facets(doc: dict) -> dict:
    attrs = doc.get("attributes") or {}
    vibe = {str(v).lower().strip() for v in (attrs.get("ambience") or []) if v}
    return {
        "cuisine": _norm_cuisines(doc),
        "price": _tier(doc),  # int 0..3
        "vibe": vibe,
        "area": (doc.get("area") or "").lower().strip(),
    }


def _facet_sim(a: dict, b: dict) -> float:
    """Weighted facet similarity ∈ [0,1]. 1.0 = same on every facet."""
    sim = FACET_WEIGHTS["cuisine"] * _jaccard(a["cuisine"], b["cuisine"])
    pd = abs((a["price"] if a["price"] is not None else 1) - (b["price"] if b["price"] is not None else 1))
    sim += FACET_WEIGHTS["price"] * max(0.0, 1.0 - pd / 3.0)
    sim += FACET_WEIGHTS["vibe"] * _jaccard(a["vibe"], b["vibe"])
    sim += FACET_WEIGHTS["area"] * (1.0 if a["area"] and a["area"] == b["area"] else 0.0)
    return sim


def _rel(doc: dict) -> float:
    return float((doc.get("_score") or {}).get("score") or 0.0)


def _diff_reason(hero_f: dict, cand: dict, cand_f: dict) -> str:
    """Human label for WHY this backup is on the slate — the facet it differs
    from the hero on most. Mirrors diverse_alternates' vocabulary."""
    hp, cp = hero_f["price"], cand_f["price"]
    if cp is not None and hp is not None and cp < hp:
        return "cheaper"
    if cp is not None and hp is not None and cp > hp:
        return "splurge"
    diff_cuis = cand_f["cuisine"] - hero_f["cuisine"]
    if diff_cuis:
        label = sorted(diff_cuis)[0]
        return label or "also good"
    if cand_f["vibe"] and not (cand_f["vibe"] & hero_f["vibe"]):
        return sorted(cand_f["vibe"])[0]
    if cand_f["area"] and cand_f["area"] != hero_f["area"]:
        return f"in {cand.get('area')}"
    return "also good"


def is_vague(q) -> bool:
    """No primary food/intent axis ⇒ a broad ask where variety (not tight
    relevance) should drive the hero. Uses the same food-term signal the
    scorer uses, plus the explicit intent fields.

    NOTE: we check STRUCTURED tokens only (mirrors `has_food` in match_strength),
    not raw-mined words — location names and stop-word neighbours would otherwise
    false-positive and suppress diversity on genuinely vague queries like
    'good place in Bandra'."""
    # Structured food tokens: the exact signal match_strength uses for has_food.
    # (Raw-mined words would include location names like Bandra/Andheri, which are
    # not food signals — so we gate on the structured subset, not query_food_terms.)
    structured_food = bool(
        getattr(q, "signature_dish_tokens", None)
        or getattr(q, "cuisine_tokens", None)
        or getattr(q, "specialty_cuisine_token", None)
    )
    if structured_food:
        return False
    for attr in ("activity_tokens", "dietary_strict"):
        if getattr(q, attr, None):
            return False
    return True


def mmr_diverse(hero: dict, candidates: list[dict], k: int = 3, lambda_: float = MMR_LAMBDA) -> list[dict]:
    """Greedy MMR backups. Each step picks the candidate maximizing
    `λ·rel_norm − (1−λ)·max_sim_to(hero ∪ chosen)`. Hero-excluded, slug-deduped,
    each result tagged `_alt_reason`."""
    hero_slug = hero.get("finderSlug")
    seen: set = {hero_slug}
    pool: list[dict] = []
    for c in candidates:
        s = c.get("finderSlug")
        if s in seen:
            continue
        seen.add(s)
        pool.append(c)
    if not pool:
        return []

    smax = max((_rel(c) for c in pool), default=0.0) or 1.0
    hero_f = _facets(hero)
    chosen: list[dict] = []
    chosen_f: list[dict] = [hero_f]
    remaining = list(pool)

    while remaining and len(chosen) < k:
        best, best_mmr, best_f = None, None, None
        for c in remaining:
            cf = _facets(c)
            max_sim = max((_facet_sim(cf, f) for f in chosen_f), default=0.0)
            mmr = lambda_ * (_rel(c) / smax) - (1.0 - lambda_) * max_sim
            if best_mmr is None or mmr > best_mmr:
                best, best_mmr, best_f = c, mmr, cf
        best["_alt_reason"] = _diff_reason(hero_f, best, best_f)
        chosen.append(best)
        chosen_f.append(best_f)
        remaining.remove(best)
    return chosen[:k]


# ── Plan 6 Layer 1 — tiered results ────────────────────────────────────────
HERO_TIER_MAX = 7      # the co-equal "any of these is hero-worthy" tier
HERO_TIER_FRAC = 0.85  # within 15% of the #1 score (quality-first per user)
RESULT_BAND_SIZE = 5   # show the best 5
RESULT_TOP_N = 30      # rotation/band-walk pool


def hero_tier(ranked: list, max_n: int = HERO_TIER_MAX, frac: float = HERO_TIER_FRAC) -> list:
    """The co-equal top places (score within `frac` of #1), capped at `max_n` —
    all hero-worthy; the shown hero rotates among them."""
    if not ranked:
        return []
    top = _rel(ranked[0])
    if top <= 0:
        return ranked[:1]
    out: list = []
    for r in ranked[:max_n]:
        if _rel(r) >= top * frac:
            out.append(r)
        else:
            break
    return out or ranked[:1]


def result_band(ranked: list, band_index: int, size: int = RESULT_BAND_SIZE,
                top_n: int = RESULT_TOP_N) -> list:
    """The `size` docs for band `band_index` (ranks band*size .. +size), within top_n."""
    start = band_index * size
    if start >= min(len(ranked), top_n):
        return []
    return ranked[start:min(start + size, top_n)]


def tier_label(band_index: int, size: int = RESULT_BAND_SIZE) -> str:
    """Transparent label: 0→'our top 5', 1→'more — our top 10', … so the diner
    always knows how deep a suggestion sits in the ranking."""
    upper = (band_index + 1) * size
    return f"our top {upper}" if band_index == 0 else f"more — our top {upper}"
