# Finder Plan 6 — Layer 1: Tiered ranking (hero tier of 6–7 · best-5 · transparent top-30 bands)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`).

**Goal (Layer 1 of Plan 6):** the engine stops crowning a single #1. It exposes a **hero tier of up to 7 co-equal top places** (the shown hero rotates among them by a session turn → re-asking the same thing shuffles), returns the **best 5** for a result band, and supports walking the **top 30 in transparent bands** (`our top 5` → `our top 10` → …). Foundation for the conversational concierge (Layers 2–4 consume it).

**Architecture:** new pure helpers in `ranking/assemble.py` (`hero_tier`, `result_band`, `tier_label`); `recommend()` uses them under `FINDER_RANKING_V2` to rotate the hero across the tier (salted by a new `rotateSeed`), slice the requested `resultBand`, show 4 backups (= best 5), and tag `tierLabel` + per-card `rank`. New request/response fields are additive (default 0 / None) so the home page + v1 are byte-identical.

**Tech Stack:** Python 3.11 + pytest.

**Spec:** `…/2026-06-09-finder-concierge-conversational-narrowing-design.md` → "Tiered results + transparent rotation". Builds on Plan 4 (`_diversity_band`, `_pick_hero_index`, gem rotation, MMR).

---

## Background (verified, orchestrator.py)
- Assembly (~line 1290): `band = _diversity_band(ranked, floor_strict, q=q)` → `pick = band[_pick_hero_index(device_id, _today_ist(), len(band))]` → `rest = [r for r in ranked if r is not pick]` → `backups = premium_spread_slate|fair_slate(pick, rest, k=3, gem_override=...)`.
- `_pick_hero_index(device_id, day_str, band_size)` (line 254): `md5(f"{device_id or 'anon'}:{day_str}") % band_size`. Salting the device_id string changes the index (Plan 4 used `f"{device_id}:gem"`).
- `_diversity_band(ranked, floor_strict, q=None)` (line ~225): MAX 4 / FRAC 0.62 (vague: 7 / 0.55) under the flag.
- Each ranked doc has `_score.score`. `RESULT` model: `RecommendRequest` (models/finder.py:168), `RestaurantOut` (210, has `rank`? NO — add it), `RecommendResponse` (255, has `backups`).
- `FINDER_RANKING_V2` read as `_os.environ.get("FINDER_RANKING_V2") == "1"`.

**Test env:** `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <p> -v` (from `sling-agentic-module/`).

---

## Task 1: `assemble.py` tier primitives (pure, TDD)

**Files:** Modify `src/services/finder/ranking/assemble.py`; Test `tests/test_assemble_tiers.py`.

- [ ] **Step 1: failing test** — `tests/test_assemble_tiers.py`:
```python
from src.services.finder.ranking.assemble import hero_tier, result_band, tier_label


def _r(slug, score):
    return {"finderSlug": slug, "name": slug, "_score": {"score": score}}


def test_hero_tier_groups_coequal_top_capped_at_7():
    ranked = [_r(f"a{i}", 1.0 - i * 0.01) for i in range(12)]  # all within 11% of top
    t = hero_tier(ranked)
    assert len(t) == 7                      # capped
    assert t[0]["finderSlug"] == "a0"


def test_hero_tier_excludes_far_below():
    ranked = [_r("top", 1.0), _r("near", 0.9), _r("far", 0.4), _r("farther", 0.2)]
    t = hero_tier(ranked)                    # frac 0.85 → only top + near
    assert [d["finderSlug"] for d in t] == ["top", "near"]


def test_hero_tier_handles_thin_pool():
    assert [d["finderSlug"] for d in hero_tier([_r("only", 1.0)])] == ["only"]
    assert hero_tier([]) == []


def test_result_band_slices_by_index():
    ranked = [_r(f"a{i}", 1.0 - i * 0.01) for i in range(30)]
    assert [d["finderSlug"] for d in result_band(ranked, 0)] == [f"a{i}" for i in range(5)]
    assert [d["finderSlug"] for d in result_band(ranked, 1)] == [f"a{i}" for i in range(5, 10)]
    assert [d["finderSlug"] for d in result_band(ranked, 5)] == [f"a{i}" for i in range(25, 30)]
    assert result_band(ranked, 6) == []      # past top-30


def test_tier_label_is_transparent():
    assert tier_label(0) == "our top 5"
    assert "10" in tier_label(1)
    assert "30" in tier_label(5)
```

- [ ] **Step 2: run → FAIL** (helpers missing).

- [ ] **Step 3: implement** — append to `src/services/finder/ranking/assemble.py`:
```python
# ── Plan 6 Layer 1 — tiered results ────────────────────────────────────────
HERO_TIER_MAX = 7      # the co-equal "any of these is hero-worthy" tier
HERO_TIER_FRAC = 0.85  # within 15% of the #1 score (quality-first per user)
RESULT_BAND_SIZE = 5   # show the best 5
RESULT_TOP_N = 30      # rotation/band-walk pool


def _score_of(d: dict) -> float:
    return float((d.get("_score") or {}).get("score") or 0.0)


def hero_tier(ranked: list, max_n: int = HERO_TIER_MAX, frac: float = HERO_TIER_FRAC) -> list:
    """The co-equal top places (score within `frac` of #1), capped at `max_n` —
    all hero-worthy; the shown hero rotates among them."""
    if not ranked:
        return []
    top = _score_of(ranked[0])
    if top <= 0:
        return ranked[:1]
    out: list = []
    for r in ranked[:max_n]:
        if _score_of(r) >= top * frac:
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
```

- [ ] **Step 4: run → PASS:** `… -m pytest tests/test_assemble_tiers.py -v`.
- [ ] **Step 5: commit**
```bash
git add src/services/finder/ranking/assemble.py tests/test_assemble_tiers.py
git commit -m "feat(finder): assemble tier primitives — hero_tier(6-7) + result_band + tier_label"
```

---

## Task 2: model fields (request band/seed, response tierLabel, per-card rank)

**Files:** Modify `src/models/finder.py`; Test `tests/test_tier_models.py`.

- [ ] **Step 1: failing test** — `tests/test_tier_models.py`:
```python
from src.models.finder import RecommendRequest, RecommendResponse, RestaurantOut


def test_request_band_and_seed_default_zero():
    r = RecommendRequest(rawQuery="x")
    assert r.resultBand == 0 and r.rotateSeed == 0


def test_request_accepts_band_and_seed():
    r = RecommendRequest(rawQuery="x", resultBand=2, rotateSeed=3)
    assert r.resultBand == 2 and r.rotateSeed == 3


def test_response_has_tier_label_and_card_rank():
    out = RestaurantOut(slug="s", name="n", area="a", rank=12)
    resp = RecommendResponse(pick=out, backups=[], tierLabel="our top 5")
    assert resp.tierLabel == "our top 5" and resp.pick.rank == 12
```
(Adjust the `RestaurantOut(...)` minimal kwargs to whatever fields are actually REQUIRED — read the model; `slug`/`name` likely required, the rest optional.)

- [ ] **Step 2: run → FAIL** (fields missing).

- [ ] **Step 3: implement** in `src/models/finder.py`:
- In `RecommendRequest` (after `sessionId`/the Plan-C3 fields):
```python
    # Plan 6 L1 — tiered results: which band of 5 to return (0 = best 5) +
    # a rotation seed so re-asking the same intent shuffles the hero.
    resultBand: int = 0
    rotateSeed: int = 0
```
- In `RestaurantOut` (with the other optionals):
```python
    rank: Optional[int] = None          # 1-based position in the full ranking (transparency)
```
- In `RecommendResponse`:
```python
    tierLabel: Optional[str] = None     # e.g. "our top 5" / "more — our top 15"
```

- [ ] **Step 4: run → PASS:** `… -m pytest tests/test_tier_models.py -v`.
- [ ] **Step 5: commit**
```bash
git add src/models/finder.py tests/test_tier_models.py
git commit -m "feat(finder): tier model fields — resultBand/rotateSeed (req), tierLabel (resp), rank (card)"
```

---

## Task 3: wire tiers into `recommend()` (flag-gated; best-5 + hero-tier rotation + band + labels)

**Files:** Modify `src/services/finder/orchestrator.py`; Test `tests/test_recommend_tiers.py`.

The new behavior runs ONLY under `FINDER_RANKING_V2=1`. v1 path = today exactly.

- [ ] **Step 1: failing test** — `tests/test_recommend_tiers.py` (calls `_to_out` + the small pure helper we add; the full async `recommend` needs a DB, so test the seam):
```python
import os
from src.services.finder.orchestrator import _hero_for_band


def _r(slug, score):
    return {"finderSlug": slug, "name": slug, "area": "Bandra", "cuisines": ["x"],
            "_score": {"score": score}, "attributes": {}, "sources": {"google": {}}}


def test_band0_hero_rotates_with_seed(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    ranked = [_r(f"a{i}", 1.0 - i * 0.01) for i in range(12)]  # 7-deep coequal tier
    h0, _ = _hero_for_band(ranked, band_index=0, device_id="dev", day="2026-06-09", seed=0)
    h1, _ = _hero_for_band(ranked, band_index=0, device_id="dev", day="2026-06-09", seed=1)
    h2, _ = _hero_for_band(ranked, band_index=0, device_id="dev", day="2026-06-09", seed=2)
    picks = {h0["finderSlug"], h1["finderSlug"], h2["finderSlug"]}
    assert len(picks) >= 2                  # seeds shuffle the hero across the tier
    assert all(s.startswith("a") for s in picks)


def test_deeper_band_is_in_order_no_rotation(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    ranked = [_r(f"a{i}", 1.0 - i * 0.05) for i in range(30)]
    hero, band = _hero_for_band(ranked, band_index=1, device_id="dev", day="d", seed=0)
    assert hero["finderSlug"] == "a5"       # band 1 starts at rank 6 (index 5)
    assert [d["finderSlug"] for d in band] == [f"a{i}" for i in range(5, 10)]


def test_band0_band_is_best5(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    ranked = [_r(f"a{i}", 1.0 - i * 0.05) for i in range(30)]
    hero, band = _hero_for_band(ranked, band_index=0, device_id="dev", day="d", seed=0)
    assert len(band) == 5
    assert hero in band
```

- [ ] **Step 2: run → FAIL** (`_hero_for_band` missing).

- [ ] **Step 3: implement** in `orchestrator.py`:
(a) Add the seam helper near `_diversity_band`:
```python
def _hero_for_band(ranked: list, band_index: int, device_id, day: str, seed: int):
    """Plan 6 L1 — return (hero, band_of_5) for the requested result band.
    Band 0: the hero rotates among the co-equal hero tier (salted by `seed` so
    re-asking shuffles); the band is the best 5. Deeper bands: shown in rank
    order (no rotation), transparently labelled by the caller."""
    from src.services.finder.ranking.assemble import hero_tier, result_band
    band = result_band(ranked, band_index)
    if not band:
        band = ranked[:5]
    if band_index == 0:
        tier = hero_tier(ranked)
        hero = tier[_pick_hero_index(f"{device_id}:{seed}", day, len(tier))]
        # ensure the hero leads the shown 5
        band = [hero] + [d for d in band if d is not hero][:4]
        return hero, band
    return band[0], band
```
(b) In `recommend()`, REPLACE the current hero line:
```python
    band = _diversity_band(ranked, floor_strict, q=q)
    pick = band[_pick_hero_index(device_id, _today_ist(), len(band))]
    rest = [r for r in ranked if r is not pick]
```
with a flag switch that keeps v1 identical:
```python
    if _os.environ.get("FINDER_RANKING_V2") == "1":
        pick, _shown5 = _hero_for_band(ranked, req.resultBand, device_id, _today_ist(), req.rotateSeed)
        _tier_label = None
        from src.services.finder.ranking.assemble import tier_label
        _tier_label = tier_label(req.resultBand)
    else:
        band = _diversity_band(ranked, floor_strict, q=q)
        pick = band[_pick_hero_index(device_id, _today_ist(), len(band))]
        _tier_label = None
    rest = [r for r in ranked if r is not pick]
```
(c) Change the backups to **4** (so pick + 4 = best 5) — but ONLY under the flag (keep v1 at 3). At BOTH `premium_spread_slate(...)` and `fair_slate(...)` calls, use `k=(4 if _os.environ.get("FINDER_RANKING_V2") == "1" else 3)`.
(d) Tag per-card rank + the response tierLabel. After `pick_out = _to_out(pick)` (and the backups_out build), attach ranks from the full `ranked` order and set `tierLabel`. Read the response-build block (~1305-1335) and:
- build a slug→rank map: `_rank_of = {d["finderSlug"]: i + 1 for i, d in enumerate(ranked)}`
- `pick_out.rank = _rank_of.get(pick["finderSlug"])`; for each backup_out set `.rank`.
- on the `RecommendResponse(...)` construction add `tierLabel=_tier_label`.

(Leave near_miss, gem rotation, dietary/allergen captions, logging UNCHANGED.)

- [ ] **Step 4: run → PASS** + no regression:
```bash
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest \
  tests/test_recommend_tiers.py tests/test_assemble_tiers.py tests/test_tier_models.py \
  tests/test_ranking_orchestrator_flag.py tests/test_gem_rotation.py tests/test_diverse_slate_integration.py -q
```
Expected: all pass.

- [ ] **Step 5: commit**
```bash
git add src/services/finder/orchestrator.py tests/test_recommend_tiers.py
git commit -m "feat(finder): recommend serves best-5 with hero-tier rotation + result bands + tierLabel/rank (v2-gated)"
```

---

## Task 4: live check (controller, brain :8099, FINDER_RANKING_V2=1)
- [ ] Confirm via `/finder/recommend`:
  - "romantic dinner in bandra" with `rotateSeed` 0/1/2 → the hero **varies across seeds** (rotates the 6–7 tier), each a plausible romantic pick.
  - `resultBand` 0 vs 1 → band 0 = best 5; band 1 = the next 5 (deeper, distinct from band 0); `tierLabel` = "our top 5" vs "more — our top 10".
  - Pick + 4 backups (best 5) under the flag; each card carries a `rank`.
  - A food query ("biryani in bandra") still returns its correct hero (no regression).
- [ ] Record findings.

---

## Self-Review (completed)
- **Hero tier of 6–7** (Task 1 `hero_tier`, cap 7, frac 0.85 quality-first), **best 5** (Task 3c k=4), **rotation salted by rotateSeed** (Task 3a — re-ask shuffles), **transparent bands to 30** (Task 1 `result_band`/`tier_label`, Task 3d label + per-card rank). ✓
- **Flag safety:** all behavior changes gated on `FINDER_RANKING_V2`; new request/response fields default 0/None so the home page + v1 are byte-identical. ✓
- **Composes with Plan 4:** gem rotation + MMR slate still build the backups (now k=4); `_hero_for_band` replaces the single-band hero pick only under the flag. ✓
- **Layer boundary:** `resultBand`/`rotateSeed` default to 0 here; **Layer 3 (concierge)** drives them (band-walk on "more", rotate on re-ask). This layer just makes the engine honor them. ✓
- **Placeholder scan:** none. Names: `hero_tier`/`result_band`/`tier_label`/`_hero_for_band`/`resultBand`/`rotateSeed`/`tierLabel`/`rank`. ✓
