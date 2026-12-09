# Finder Ranking v2 — Plan 4: Diverse Slate (MMR) + vague-query variety

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop the same high-quality all-rounders repeating in the backups across unrelated queries — make the slate (hero + 3 backups) genuinely varied by facet, and give broad/vague asks more hero variety.

**Architecture:** A new `ranking/assemble.py` provides `mmr_diverse()` — greedy Maximal-Marginal-Relevance over a weighted multi-facet similarity (cuisine / price / vibe / area), measured against the hero AND already-chosen backups. It becomes the diversity **filler** inside the existing `fair_slate` / `premium_spread_slate` (which keep their gem-first and cheaper/splurge product guarantees) — selected only when `FINDER_RANKING_V2=1`, so v1 stays byte-identical. Separately, the hero-rotation band widens for vague queries so broad asks rotate among more near-equal places. Everything behind `FINDER_RANKING_V2`.

**Tech Stack:** Python 3.11, pytest. No new deps.

**Spec:** `docs/superpowers/specs/2026-06-08-finder-ranking-v2-design.md` §10 (Assemble — "Diverse slate (MMR): pick = top; backups = high score **but different facet** (cuisine/sub-area/price/vibe)… Fixes repeating backups").

**What this plan does NOT cover (deferred):** engine-generated NARROW/REFINE/RECOVER chips and crawl-mode routing (§10/§9) → concierge rework (Plan 6) + Plan 5. Honest no-match fallback already exists (`_no_match_response`). Sub-area is not a distinct doc field — coarse `area` is the locality facet here.

---

## Background the implementer needs (verified against the code)

- **Today's assembly** (`orchestrator.recommend()`, ~line 1248): `band = _diversity_band(ranked, floor_strict)` → hero rotates among the band by `_pick_hero_index(device, day, len)`. Then `backups = premium_spread_slate(...)` (experience query, no price intent) or `fair_slate(...)` (normal). Both live in `src/services/finder/card_enrich.py`.
- **`diverse_alternates(hero, candidates, k)`** (card_enrich.py:57) is the current diversity engine — single-axis vs hero only (cheaper / fancier / different-cuisine), tags `doc["_alt_reason"]`. **Both** `fair_slate` (line 121) and `premium_spread_slate` (line 153) call it to fill remaining slots after reserving the gem / cheaper / splurge.
- **`_diversity_band(ranked, floor_strict)`** (orchestrator.py:225): keeps `ranked[:DIVERSITY_BAND_MAX=4]` whose score `>= top*DIVERSITY_BAND_FRAC (0.62)` and passes `has_acceptable_match`.
- **Doc facet fields that actually exist:** `doc["cuisines"]` (list), `doc["area"]` (coarse str), `doc["attributes"]["price_tier"]` (`value|mid|premium|luxury`) with `doc["priceBand"]` fallback, `doc["attributes"]["ambience"]` (list — 33 usages, the "vibe"). `doc["_score"]["score"]` = the v2 relevance score already attached pre-assembly.
- **Price tier maps already in card_enrich.py:** `_PRICE_TIER_4` (`value→0, mid→1, premium→2, luxury→3`), `_PRICE_TIER` (3-tier `priceBand` fallback), and the `_tier(doc)` helper (line 139) — REUSE `_tier` for price.
- **`q` is a `StructuredQuery`.** There is NO `vagueness` field — derive vagueness from the absence of food/intent tokens. `src/services/finder/ranking/match.py` exposes `query_food_terms(q)` (structured food tokens; empty ⇒ no primary food axis). The implementer MUST open match.py to confirm its exact name/signature and use it.

---

## File Structure
- **Create:** `src/services/finder/ranking/assemble.py` — `mmr_diverse()`, `is_vague()`, facet + similarity helpers. Pure functions, no I/O.
- **Modify:** `src/services/finder/card_enrich.py` — route the diversity filler through `mmr_diverse` when `FINDER_RANKING_V2=1` (in `fair_slate` + `premium_spread_slate`).
- **Modify:** `src/services/finder/orchestrator.py` — `_diversity_band` widens for vague queries under the flag.
- **Test:** `tests/test_assemble_mmr.py`, `tests/test_diverse_slate_integration.py`.

**Test env:** `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <path> -v` (from `sling-agentic-module/`).

---

## Task 1: `ranking/assemble.py` — MMR core (pure functions, TDD)

**Files:**
- Create: `src/services/finder/ranking/assemble.py`
- Test: `tests/test_assemble_mmr.py`

- [ ] **Step 1: Write the failing test** — `tests/test_assemble_mmr.py`:

```python
from src.services.finder.ranking.assemble import (
    _facets, _facet_sim, mmr_diverse, _jaccard,
)


def _doc(slug, cuisines, area, price_tier, vibe, score):
    return {
        "finderSlug": slug, "name": slug, "cuisines": cuisines, "area": area,
        "attributes": {"price_tier": price_tier, "ambience": vibe},
        "_score": {"score": score},
    }


def test_jaccard():
    assert _jaccard(set(), set()) == 0.0
    assert _jaccard({"a"}, {"a"}) == 1.0
    assert _jaccard({"a", "b"}, {"b", "c"}) == 1 / 3


def test_facet_sim_identical_is_one():
    a = _facets(_doc("x", ["north indian"], "Bandra", "mid", ["cozy"], 1.0))
    assert _facet_sim(a, a) == 1.0


def test_facet_sim_fully_different_is_low():
    a = _facets(_doc("a", ["north indian"], "Bandra", "value", ["cozy"], 1.0))
    b = _facets(_doc("b", ["sushi"], "Andheri", "luxury", ["lively"], 1.0))
    # different cuisine, area, vibe, and 3 price tiers apart → similarity ~0
    assert _facet_sim(a, b) < 0.05


def test_mmr_prefers_a_different_facet_over_a_near_clone_of_the_hero():
    hero = _doc("hero", ["north indian"], "Bandra", "mid", ["cozy"], 1.0)
    clone = _doc("clone", ["north indian"], "Bandra", "mid", ["cozy"], 0.98)  # high rel, but ~hero
    other = _doc("other", ["sushi"], "Andheri", "luxury", ["lively"], 0.90)   # lower rel, very different
    picks = mmr_diverse(hero, [clone, other], k=1)
    assert [p["finderSlug"] for p in picks] == ["other"]


def test_mmr_excludes_hero_and_caps_at_k():
    hero = _doc("hero", ["north indian"], "Bandra", "mid", ["cozy"], 1.0)
    pool = [hero] + [_doc(f"c{i}", ["thai"], "Worli", "premium", ["chic"], 0.9 - i * 0.1) for i in range(5)]
    picks = mmr_diverse(hero, pool, k=3)
    assert len(picks) == 3
    assert "hero" not in [p["finderSlug"] for p in picks]


def test_mmr_three_backups_are_mutually_diverse_when_pool_allows():
    hero = _doc("hero", ["north indian"], "Bandra", "mid", ["cozy"], 1.0)
    pool = [
        _doc("ni2", ["north indian"], "Bandra", "mid", ["cozy"], 0.95),  # ~hero
        _doc("sushi", ["sushi"], "Andheri", "luxury", ["lively"], 0.80),
        _doc("cafe", ["cafe"], "Worli", "value", ["chill"], 0.78),
        _doc("ni3", ["north indian"], "Bandra", "mid", ["cozy"], 0.93),  # ~hero again
    ]
    picks = mmr_diverse(hero, pool, k=3)
    slugs = [p["finderSlug"] for p in picks]
    # the two near-clones should not BOTH crowd out the diverse options
    assert "sushi" in slugs and "cafe" in slugs


def test_mmr_tags_alt_reason():
    hero = _doc("hero", ["north indian"], "Bandra", "luxury", ["cozy"], 1.0)
    cheaper = _doc("cheap", ["north indian"], "Bandra", "value", ["cozy"], 0.9)
    picks = mmr_diverse(hero, [cheaper], k=1)
    assert picks[0].get("_alt_reason")  # non-empty label for the card
```

- [ ] **Step 2: Run → FAIL** (module missing): `… -m pytest tests/test_assemble_mmr.py -v`

- [ ] **Step 3: Implement** — `src/services/finder/ranking/assemble.py`:

```python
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
```

- [ ] **Step 4: Run → PASS:** `… -m pytest tests/test_assemble_mmr.py -v`. Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/ranking/assemble.py tests/test_assemble_mmr.py
git commit -m "feat(finder): ranking/assemble.py — multi-facet MMR diverse-slate core"
```

---

## Task 2: route the diversity filler through MMR under the flag

**Files:**
- Modify: `src/services/finder/card_enrich.py`
- Test: `tests/test_diverse_slate_integration.py`

The gem-first / cheaper / splurge **reservation** logic in `fair_slate` + `premium_spread_slate` stays. Only the "fill remaining slots with diversity" step upgrades: `diverse_alternates` → `mmr_diverse` when `FINDER_RANKING_V2=1`.

- [ ] **Step 1: Write the failing test** — `tests/test_diverse_slate_integration.py`:

```python
import os
import importlib

from src.services.finder import card_enrich


def _doc(slug, cuisines, area, price_tier, vibe, score, rating=4.3, reviews=200, gem=0.0):
    return {
        "finderSlug": slug, "name": slug, "cuisines": cuisines, "area": area,
        "priceBand": "mid",
        "attributes": {"price_tier": price_tier, "ambience": vibe, "gem_signal": gem},
        "sources": {"google": {"rating": rating, "reviewCount": reviews}},
        "_score": {"score": score},
    }


def test_fair_slate_uses_mmr_filler_when_flag_on(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    hero = _doc("hero", ["north indian"], "Bandra", "mid", ["cozy"], 1.0)
    pool = [
        _doc("ni2", ["north indian"], "Bandra", "mid", ["cozy"], 0.95),   # ~hero
        _doc("sushi", ["sushi"], "Andheri", "luxury", ["lively"], 0.80),
        _doc("cafe", ["cafe"], "Worli", "value", ["chill"], 0.78),
        _doc("ni3", ["north indian"], "Bandra", "mid", ["cozy"], 0.93),   # ~hero
    ]
    slate = card_enrich.fair_slate(hero, pool, k=3)
    slugs = [d["finderSlug"] for d in slate]
    assert "hero" not in slugs
    # MMR should surface the diverse options, not stack the two near-clones
    assert "sushi" in slugs and "cafe" in slugs


def test_fair_slate_v1_path_unchanged_when_flag_off(monkeypatch):
    monkeypatch.delenv("FINDER_RANKING_V2", raising=False)
    hero = _doc("hero", ["north indian"], "Bandra", "mid", ["cozy"], 1.0)
    pool = [_doc(f"c{i}", ["thai"], "Worli", "premium", ["chic"], 0.9 - i * 0.05) for i in range(4)]
    slate = card_enrich.fair_slate(hero, pool, k=3)
    assert len(slate) == 3 and "hero" not in [d["finderSlug"] for d in slate]


def test_premium_spread_still_spans_tiers_with_mmr_filler(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")

    class Q:  # price_intent None → spread guarantee active
        price_intent = None
    hero = _doc("hero", ["italian"], "Bandra", "premium", ["chic"], 1.0)
    pool = [
        _doc("cheap", ["italian"], "Bandra", "value", ["casual"], 0.7),
        _doc("lux", ["french"], "Worli", "luxury", ["fine"], 0.75, rating=4.6),
        _doc("mid", ["cafe"], "Andheri", "mid", ["cozy"], 0.72),
    ]
    slate = card_enrich.premium_spread_slate(hero, pool, Q(), k=3)
    tiers = {card_enrich._tier(d) for d in slate}
    assert min(tiers) == 0          # a cheaper option present
    assert any(t >= 2 for t in tiers)  # a premium/luxury option present
```

- [ ] **Step 2: Run → FAIL** (MMR not wired): `… -m pytest tests/test_diverse_slate_integration.py -v`. The first/third tests fail because v1 single-axis filler may stack the near-clones / differ.

- [ ] **Step 3: Implement** — in `src/services/finder/card_enrich.py`:

Add an env import at the top if absent (`import os`) and a filler selector near `diverse_alternates`:

```python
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
```

Then replace the two filler call-sites:
- In `fair_slate` (the `return diverse_alternates(hero, candidates, k=k)` early returns AND the filler line `fillers = diverse_alternates(hero, rest, k=max(0, k - 1))`) → use `_diversity_fill(...)` instead of `diverse_alternates(...)`. (All three `diverse_alternates(` calls inside `fair_slate`.)
- In `premium_spread_slate`, the `getattr(q,...) is not None` early return `return fair_slate(...)` stays; the in-body filler `fillers = diverse_alternates(hero, rest, k=remaining_k)` → `_diversity_fill(hero, rest, k=remaining_k)`.

Leave `diverse_alternates` itself untouched (v1 path + the fallback inside it).

- [ ] **Step 4: Run → PASS:** `… -m pytest tests/test_diverse_slate_integration.py tests/test_assemble_mmr.py -v`.

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/card_enrich.py tests/test_diverse_slate_integration.py
git commit -m "feat(finder): route slate diversity through MMR under FINDER_RANKING_V2 (gem+spread guarantees kept)"
```

---

## Task 3: vague-query hero variety (wider rotation band under the flag)

**Files:**
- Modify: `src/services/finder/orchestrator.py`
- Test: `tests/test_diversity_band_vague.py`

Broad/vague asks ("good place in bandra") have no primary axis, so many top places are near-equal — widen the rotation band for them so the hero genuinely varies (more candidates admitted to `_pick_hero_index`). Specific asks keep the tight band (relevance matters). Flag-gated.

- [ ] **Step 1: Add `is_vague` to assemble.py + write the test**

In `src/services/finder/ranking/assemble.py` add:

```python
def is_vague(q) -> bool:
    """No primary food/intent axis ⇒ a broad ask where variety (not tight
    relevance) should drive the hero. Uses the same food-term signal the
    scorer uses, plus the explicit intent fields."""
    from src.services.finder.ranking.match import query_food_terms
    if query_food_terms(q):
        return False
    for attr in ("signature_dish_tokens", "specialty_cuisine_token",
                 "activity_tokens", "dietary_strict"):
        if getattr(q, attr, None):
            return False
    return True
```

> The implementer MUST open `ranking/match.py` and confirm `query_food_terms` exists with that signature; if its name/shape differs, adapt the import + call (the intent is "did the query name any dish/cuisine/food token").

Create `tests/test_diversity_band_vague.py`:

```python
import os
from src.services.finder.orchestrator import _diversity_band
from src.services.finder.ranking.assemble import is_vague
from src.models.finder import StructuredQuery


def _ranked(scores):
    return [{"finderSlug": f"s{i}", "_score": {"score": s}} for i, s in enumerate(scores)]


def test_is_vague_true_for_empty_query():
    assert is_vague(StructuredQuery(raw="good place in bandra")) is True


def test_is_vague_false_with_a_dish():
    q = StructuredQuery(raw="biryani", signature_dish_tokens=["biryani"])
    assert is_vague(q) is False


def test_vague_band_is_wider_under_flag(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    # 6 near-equal scores; tight band caps at 4, vague band admits more
    ranked = _ranked([1.0, 0.95, 0.92, 0.90, 0.88, 0.86])
    vague = StructuredQuery(raw="nice place")
    specific = StructuredQuery(raw="biryani", signature_dish_tokens=["biryani"])
    wide = _diversity_band(ranked, floor_strict=False, q=vague)
    tight = _diversity_band(ranked, floor_strict=False, q=specific)
    assert len(wide) > len(tight)


def test_band_v1_unchanged_when_flag_off(monkeypatch):
    monkeypatch.delenv("FINDER_RANKING_V2", raising=False)
    ranked = _ranked([1.0, 0.95, 0.92, 0.90, 0.88, 0.86])
    band = _diversity_band(ranked, floor_strict=False, q=StructuredQuery(raw="nice place"))
    assert len(band) <= 4  # legacy DIVERSITY_BAND_MAX
```

- [ ] **Step 2: Run → FAIL** (`_diversity_band` has no `q` param): `… -m pytest tests/test_diversity_band_vague.py -v`.

- [ ] **Step 3: Implement** — in `src/services/finder/orchestrator.py`, extend `_diversity_band` with an optional vagueness widening (keep the signature back-compatible — `q=None` reproduces today's behavior exactly):

```python
DIVERSITY_BAND_MAX_VAGUE = 7
DIVERSITY_BAND_FRAC_VAGUE = 0.55


def _diversity_band(ranked: list, floor_strict: bool, q=None) -> list:
    """The top near-equal, floor-passing matches the hero may rotate among.
    Vague queries (no primary axis) widen the band under FINDER_RANKING_V2 so a
    broad ask shows real variety instead of always the single top place."""
    top_score = ranked[0]["_score"]["score"]
    if top_score <= 0:
        return [ranked[0]]
    band_max, band_frac = DIVERSITY_BAND_MAX, DIVERSITY_BAND_FRAC
    if q is not None and _os.environ.get("FINDER_RANKING_V2") == "1":
        from src.services.finder.ranking.assemble import is_vague
        if is_vague(q):
            band_max, band_frac = DIVERSITY_BAND_MAX_VAGUE, DIVERSITY_BAND_FRAC_VAGUE
    band: list = []
    for r in ranked[:band_max]:
        s = r["_score"]["score"]
        if s >= top_score * band_frac and has_acceptable_match(s, floor_strict):
            band.append(r)
        else:
            break
    return band or [ranked[0]]
```

Then update the call site (~line 1250) to pass `q`:
```python
    band = _diversity_band(ranked, floor_strict, q=q)
```

- [ ] **Step 4: Run → PASS:** `… -m pytest tests/test_diversity_band_vague.py -v`.

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/orchestrator.py src/services/finder/ranking/assemble.py tests/test_diversity_band_vague.py
git commit -m "feat(finder): widen hero-rotation band for vague queries under FINDER_RANKING_V2"
```

---

## Task 4: regression sweep + live sanity

**Files:** none (verification only).

- [ ] **Step 1: Run the whole v2 finder suite** (exclude the two pre-existing broken-collection files):

```bash
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest \
  tests/test_assemble_mmr.py tests/test_diverse_slate_integration.py tests/test_diversity_band_vague.py \
  tests/test_ranking_orchestrator_flag.py tests/test_ranking_match.py tests/test_ranking_quality.py \
  tests/test_ranking_situational.py tests/test_ranking_score_v2.py tests/test_dietary_gate.py \
  tests/test_allergen_gate.py tests/test_plate_merge.py -q
```
Expected: all pass.

- [ ] **Step 2: Live diversity check (controller, with a real DB + `FINDER_RANKING_V2=1`):** run 3 broad queries in one area ("good place in bandra", "nice dinner in bandra", "where to eat in bandra") and confirm the **backups vary by facet** (not the same 3 places, mix of cuisines/price), and a specific query ("biryani in bandra") is unchanged vs Plan 2/3. Record findings.

---

## Self-Review (completed)
- **Spec coverage (§10 diverse slate):** MMR over cuisine/price/vibe/area (Task 1), wired as the filler keeping gem + price-spread guarantees (Task 2), vague-query hero variety (Task 3), regression + live (Task 4). Chips/crawl explicitly deferred. ✓
- **Placeholder scan:** none — every code step has full code. ✓
- **Type/name consistency:** `mmr_diverse`, `_facets`, `_facet_sim`, `_jaccard`, `is_vague`, `_diversity_fill`, `_diversity_band(…, q=None)`. Reuses existing `_tier` (price), `query_food_terms` (food signal), `has_acceptable_match`. Filler swap touches ALL `diverse_alternates(` call-sites inside `fair_slate`/`premium_spread_slate` only. ✓
- **Flag safety:** every behavior change reads `FINDER_RANKING_V2`; flag-off paths are byte-identical (filler selector returns `diverse_alternates`; band `q=None`/flag-off keeps `MAX=4, FRAC=0.62`). ✓
- **Honest scope:** MMR diversifies WITHIN a slate (and vs the now query-specific hero) — that's the spec's mechanism for "backups stop repeating." It does NOT globally ban a popular all-rounder across unrelated queries; the cross-query variety comes from v2's relevance-specific hero + this facet-diversity vs that hero. Tests assert the real property (mutually diverse backups; spread/gem kept), not an over-claim.
- **Constants** (`FACET_WEIGHTS`, `MMR_LAMBDA`, vague band `7`/`0.55`) are calibration values per spec §16 — sensible defaults, tunable.
