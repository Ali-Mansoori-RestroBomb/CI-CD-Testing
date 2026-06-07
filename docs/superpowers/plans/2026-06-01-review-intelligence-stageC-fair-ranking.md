# Review Intelligence — Stage C (Fair Ranking) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rework the finder's ranking to compose the Review-Intelligence signals Stage B produced — `genuine_love`, `gem_signal`, `sample_implied_rating` (+ Stage A's `reviewHistogram` + the already-captured `popularTimes` + existing `negative_signals`) — into a fair score that surfaces hidden gems, resists bought reviews, and gates on intent (`serves_as`), so "thick shake in Mira Road" stops returning a savory pav bakery and a genuine low-volume gem can win.

**Architecture:** Pure, independently-testable scoring helpers in `scoring.py` (Bayesian-capped rating, gap-test discount, distribution penalty, footfall lift), each defaulting to **neutral (0.0)** when its field is missing so un-re-enriched docs never crash and still rank on existing signals. `score_one` assembles them: LLM-judgment terms (`genuine_love`, `gem_bonus`) go inside the enrichment-confidence multiplier; deterministic fake-resistance terms (rating/gap/distribution/footfall) are added *after* the multiplier (like distance/festival), so a low-confidence enrichment can't dodge a discount. A `serves_as` **intent gate** in the orchestrator refines the candidate pool post-scoring (keeps un-enriched docs), and a **gem-guaranteed slate** in `card_enrich.py` ensures every answer carries one hidden gem.

**Tech Stack:** Python 3.10 · pytest (no LLM in the scoring path — all deterministic). **Spec:** `docs/superpowers/specs/2026-05-31-review-intelligence-fair-ranking-design.md` (Layer 2).

## Conventions
- `PYTEST` ≔ `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest`. Run with `-q -p no:cacheprovider`.
- All work in `sling-agentic-module/`. Branch `feat/restaurant-finder-v0`. Commit per task.
- Confirmed field paths (live v4 data): `attributes.genuine_love` (0–1), `attributes.gem_signal` (0–1), `attributes.sample_implied_rating` (1–5 or None), `attributes.serves_as` (list), `attributes.negative_signals` (list — the existing red-flags field, already wired as `negative_signal_count`), `doc["reviewHistogram"]` (top-level `{"1":n,...,"5":n}`), `sources.google.rating`, `sources.google.reviewCount`, `sources.google.popularTimes`.
- **Graceful degradation is a hard requirement:** every new term returns `0.0` when its input is absent. Test it explicitly.

---

## Task 1: Bayesian-shrunk, volume-capped rating

A quality floor where volume is a tiebreaker, not the driver — a 200-review gem must be able to outrank a 2,000-review chain.

**Files:** Modify `src/services/finder/scoring.py`; Test `tests/test_scoring_fair.py` (create).

- [ ] **Step 1: Failing test** — create `tests/test_scoring_fair.py`:
```python
from src.services.finder import scoring


def test_bayes_rating_shrinks_and_caps_volume():
    # A 200-review 4.6 gem vs a 2000-review 4.1 chain: the gem should score higher.
    gem = scoring._bayes_rating(4.6, 200)
    chain = scoring._bayes_rating(4.1, 2000)
    assert gem > chain
    # Normalised into 0..1 over the 3.0–5.0 band.
    assert 0.0 <= chain <= 1.0 and 0.0 <= gem <= 1.0


def test_bayes_rating_neutral_when_missing():
    assert scoring._bayes_rating(None, 0) == 0.0
    assert scoring._bayes_rating(0, 0) == 0.0
```

- [ ] **Step 2: Run, verify FAIL** (`PYTEST tests/test_scoring_fair.py -k bayes`). Expected: `AttributeError: _bayes_rating`.

- [ ] **Step 3: Implement.** In `scoring.py`, after the `DISTANCE_*` constants block (around line 176), add the Stage-C constants:
```python
# ── Stage C (2026-06-01) — Fair-ranking / Review-Intelligence weights ──
GENUINE_LOVE_WEIGHT = 4.0          # heaviest QUALITY term — replaces naive stars
GEM_BONUS_WEIGHT = 2.5             # gated to the moderate review band
FOOTFALL_WEIGHT = 1.0             # real busyness (review-independent)
BAYES_RATING_WEIGHT = 2.0          # quality floor; volume is a tiebreaker
GAP_DISCOUNT_WEIGHT = -3.0         # gap test (inflated headline)
DISTRIBUTION_PENALTY_WEIGHT = -2.0 # manufactured (no complainer tail)

BAYES_PRIOR_MEAN = 4.0             # m — the catalog's rough average
BAYES_PRIOR_COUNT = 50             # C — shrink strength (caps volume's pull)
GEM_BAND_MIN = 30                  # gem bonus only where the read sample IS
GEM_BAND_MAX = 500                 #   most of the reviews (hard to fully fake)
GAP_TEST_THRESHOLD = 0.3           # aggregate − sample_implied beyond this discounts
DISTRIBUTION_MIN_VOLUME = 200      # distribution shape only meaningful at volume
DISTRIBUTION_CLEAN_PCT = 0.02      # <2% low-star on a busy place = manufactured
```
Then add the helper (near the other module-level helpers, e.g. before `_score_components`):
```python
def _bayes_rating(rating, count) -> float:
    """Bayesian-shrunk rating, normalised to 0..1 over the meaningful 3.0–5.0
    band. Shrinking toward (m, C) caps how much raw volume can add: past ~C
    reviews the score barely moves toward the raw rating, so a high-volume
    chain can't bulldoze a strong moderate-volume gem. Neutral (0.0) when the
    place has no rating."""
    try:
        r = float(rating or 0.0)
    except (TypeError, ValueError):
        return 0.0
    if r <= 0:
        return 0.0
    n = int(count or 0)
    bayes = (BAYES_PRIOR_COUNT * BAYES_PRIOR_MEAN + n * r) / (BAYES_PRIOR_COUNT + n)
    return max(0.0, min(1.0, (bayes - 3.0) / 2.0))
```

- [ ] **Step 4: Run, verify PASS** (`PYTEST tests/test_scoring_fair.py -k bayes`).

- [ ] **Step 5: Commit:** `git add src/services/finder/scoring.py tests/test_scoring_fair.py && git commit -m "feat(finder): Bayesian-shrunk volume-capped rating (Stage C)"`.

---

## Task 2: Gap-test discount (inflated-headline detector)

`gap = aggregate_rating − sample_implied_rating`. **Direction note (critical):** our `diverse_review_sample` deliberately keeps the critical 1–2★ reviews, so `sample_implied_rating` reads *lower* than a cherry-picked public face. A headline rating much **higher** than what the actual review texts imply = inflated/bought stars → discount. (This intentionally inverts the spec's `sample − aggregate` formula, which assumed a rosy visible sample; our sampler isn't rosy.)

**Files:** Modify `src/services/finder/scoring.py`; Test `tests/test_scoring_fair.py`.

- [ ] **Step 1: Failing test** (append):
```python
def test_gap_discount_flags_inflated_headline():
    # Headline 4.1 but the read reviews imply 2.2 (Kansar-style) → big discount.
    attrs = {"sample_implied_rating": 2.2}
    sources = {"google": {"rating": 4.1}}
    assert scoring._gap_discount(attrs, sources) > 0.5


def test_gap_discount_zero_when_aligned_or_missing():
    # Sample agrees with (or beats) the headline → no discount.
    assert scoring._gap_discount({"sample_implied_rating": 4.4}, {"google": {"rating": 4.3}}) == 0.0
    # Missing either side → neutral.
    assert scoring._gap_discount({}, {"google": {"rating": 4.3}}) == 0.0
    assert scoring._gap_discount({"sample_implied_rating": 3.0}, {"google": {}}) == 0.0
```

- [ ] **Step 2: Run, verify FAIL** (`PYTEST tests/test_scoring_fair.py -k gap`).

- [ ] **Step 3: Implement** (add to `scoring.py`):
```python
def _gap_discount(attrs: dict, sources: dict) -> float:
    """0..1 discount magnitude. gap = aggregate − sample_implied; when the
    headline rating is materially rosier than what the (critically-sampled)
    review texts imply, the unseen reviews drag it down — hidden
    dissatisfaction the star number hides. Scaled, capped at 1.0. Neutral
    when either side is absent."""
    implied = attrs.get("sample_implied_rating")
    agg = (sources.get("google") or {}).get("rating")
    if implied is None or not agg:
        return 0.0
    try:
        gap = float(agg) - float(implied)
    except (TypeError, ValueError):
        return 0.0
    if gap <= GAP_TEST_THRESHOLD:
        return 0.0
    return min(1.0, (gap - GAP_TEST_THRESHOLD) / 1.5)
```

- [ ] **Step 4: Run, verify PASS** (`PYTEST tests/test_scoring_fair.py -k gap`).

- [ ] **Step 5: Commit:** `feat(finder): gap-test discount for inflated headline ratings (Stage C)`.

---

## Task 3: Distribution-shape penalty (manufactured-review detector)

A high-volume place with essentially no 1–2★ tail is statistically manufactured (real popular places carry a 5–20% complainer tail).

**Files:** Modify `src/services/finder/scoring.py`; Test `tests/test_scoring_fair.py`.

- [ ] **Step 1: Failing test** (append):
```python
def test_distribution_penalty_flags_too_clean_high_volume():
    # 3000 reviews, only 5 low-star (0.17%) → manufactured.
    clean = {"reviewHistogram": {"1": 2, "2": 3, "3": 20, "4": 900, "5": 2075}}
    assert scoring._distribution_penalty(clean) == 1.0


def test_distribution_penalty_zero_for_healthy_or_lowvolume():
    # Kansar-style healthy tail (11% low) → no penalty.
    healthy = {"reviewHistogram": {"1": 96, "2": 68, "3": 166, "4": 467, "5": 747}}
    assert scoring._distribution_penalty(healthy) == 0.0
    # Below the volume floor → never penalised (new/small places).
    assert scoring._distribution_penalty({"reviewHistogram": {"5": 40}}) == 0.0
    # No histogram → neutral.
    assert scoring._distribution_penalty({}) == 0.0
```

- [ ] **Step 2: Run, verify FAIL** (`PYTEST tests/test_scoring_fair.py -k distribution`).

- [ ] **Step 3: Implement** (add to `scoring.py`):
```python
def _distribution_penalty(doc: dict) -> float:
    """1.0 when a high-volume place's 1–5★ histogram is implausibly clean
    (almost no low-star tail) — the manufactured-review signature. 0.0 below
    the volume floor or when the histogram is healthy/absent. Computed over
    ALL reviews (the histogram counts the full set, not our sample)."""
    hist = doc.get("reviewHistogram") or {}
    try:
        counts = {k: int(v) for k, v in hist.items()}
    except (TypeError, ValueError):
        return 0.0
    total = sum(counts.values())
    if total < DISTRIBUTION_MIN_VOLUME:
        return 0.0
    low = counts.get("1", 0) + counts.get("2", 0)
    return 1.0 if (low / total) < DISTRIBUTION_CLEAN_PCT else 0.0
```

- [ ] **Step 4: Run, verify PASS** (`PYTEST tests/test_scoring_fair.py -k distribution`).

- [ ] **Step 5: Commit:** `feat(finder): distribution-shape penalty for manufactured reviews (Stage C)`.

---

## Task 4: Footfall lift (review-independent busyness)

You can buy reviews, not a crowded Tuesday. From `sources.google.popularTimes`. Absent = neutral (never penalised).

**Files:** Modify `src/services/finder/scoring.py`; Test `tests/test_scoring_fair.py`.

- [ ] **Step 1: Confirm the popularTimes shape FIRST.** Run:
```bash
cd sling-agentic-module
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -c "
from pymongo import MongoClient
from src.config.settings import settings
kw={'serverSelectionTimeoutMS':8000}
if getattr(settings,'mongodb_tls_skip_verify',False): kw['tlsAllowInvalidCertificates']=True
db=MongoClient(settings.mongodb_uri,**kw).get_default_database()
d=db.finderrestaurants.find_one({'sources.google.popularTimes':{'\$exists':True,'\$ne':{}}})
import json; print(json.dumps((d.get('sources',{}).get('google',{}) or {}).get('popularTimes'), default=str)[:600])
"
```
The helper below assumes `{day: [hourly ints]}` OR `{day: {hour: int}}`. **If the real shape differs, adapt `_footfall_lift`'s extraction to match what you see and update the fixture in Step 2 accordingly** — the contract (returns 0..1, neutral when absent) stays.

- [ ] **Step 2: Failing test** (append — fixture matches the `{day: [hourly ints]}` shape; adjust to Step 1's reality if needed):
```python
def test_footfall_lift_from_popular_times():
    pt = {"Mon": [0, 0, 10, 80, 90, 40], "Tue": [0, 0, 20, 70, 100, 30]}
    val = scoring._footfall_lift({"google": {"popularTimes": pt}})
    assert 0.0 < val <= 1.0


def test_footfall_neutral_when_absent():
    assert scoring._footfall_lift({"google": {}}) == 0.0
    assert scoring._footfall_lift({}) == 0.0
```

- [ ] **Step 3: Run, verify FAIL** (`PYTEST tests/test_scoring_fair.py -k footfall`).

- [ ] **Step 4: Implement** (add to `scoring.py` — handle both list and dict hourly shapes defensively):
```python
def _footfall_lift(sources: dict) -> float:
    """0..1 from Google popularTimes — the mean of each day's peak busyness,
    normalised over 0..100. Review-independent: a place that's actually packed
    can't fake the crowd. Neutral (0.0) when popularTimes is absent (new/small
    places lack it — never penalised)."""
    pt = (sources.get("google") or {}).get("popularTimes") or {}
    if not isinstance(pt, dict) or not pt:
        return 0.0
    peaks = []
    for _day, hours in pt.items():
        if isinstance(hours, dict):
            hours = list(hours.values())
        if isinstance(hours, list):
            nums = [h for h in hours if isinstance(h, (int, float))]
            if nums:
                peaks.append(max(nums))
    if not peaks:
        return 0.0
    return max(0.0, min(1.0, (sum(peaks) / len(peaks)) / 100.0))
```

- [ ] **Step 5: Run, verify PASS** (`PYTEST tests/test_scoring_fair.py -k footfall`).

- [ ] **Step 6: Commit:** `feat(finder): footfall lift from popularTimes (Stage C)`.

---

## Task 5: Assemble Review-Intelligence into `score_one`

Wire `genuine_love` + `gem_bonus` (inside the confidence multiplier — they're LLM judgments) and `bayes_rating` + `footfall` + `gap_discount` + `distribution_penalty` (post-confidence — deterministic backstops). Integration test: a low-volume gem outranks a high-volume inflated chain.

**Files:** Modify `src/services/finder/scoring.py`; Test `tests/test_scoring_fair.py`.

- [ ] **Step 1: Failing integration test** (append):
```python
from src.models.finder import StructuredQuery


def _doc(slug, rating, count, love=0.0, gem=0.0, implied=None, hist=None, serves=None):
    return {
        "finderSlug": slug, "name": slug, "area": "Mira Road", "priceBand": "mid",
        "cuisines": ["Ice cream shop"], "geo": {},
        "reviewHistogram": hist or {},
        "attributes": {
            "genuine_love": love, "gem_signal": gem, "sample_implied_rating": implied,
            "serves_as": serves or [], "enrichment": {"confidence": 0.7},
        },
        "sources": {"google": {"rating": rating, "reviewCount": count, "fetchedAt": None}},
    }


def test_gem_outranks_inflated_chain():
    q = StructuredQuery(raw="ice cream in mira road")
    gem = _doc("gem", 4.6, 180, love=0.85, gem=0.8, implied=4.6)
    chain = _doc("chain", 4.1, 2200, love=0.1, gem=0.0, implied=2.2,
                 hist={"1": 2, "2": 3, "3": 20, "4": 900, "5": 1500})
    sg = scoring.score_one(gem, q)["score"]
    sc = scoring.score_one(chain, q)["score"]
    assert sg > sc


def test_review_intelligence_neutral_for_unenriched():
    # A doc with none of the v4 fields must still score without error.
    q = StructuredQuery(raw="dinner in bandra")
    bare = {"finderSlug": "x", "name": "X", "area": "Bandra", "priceBand": "mid",
            "cuisines": ["Restaurant"], "geo": {}, "attributes": {}, "sources": {"google": {}}}
    out = scoring.score_one(bare, q)
    assert isinstance(out["score"], float)
```

- [ ] **Step 2: Run, verify FAIL** (`PYTEST tests/test_scoring_fair.py -k "gem_outranks or neutral_for_unenriched"`).

- [ ] **Step 3a: Compute the terms in `_score_components`.** At the end of `_score_components` (just before `return comps`, around line 444), add:
```python
    # ── Stage C — Review-Intelligence terms ───────────────────────────
    comps["genuine_love"] = float(attrs.get("genuine_love") or 0.0)
    gem = float(attrs.get("gem_signal") or 0.0)
    count = (sources.get("google") or {}).get("reviewCount") or 0
    comps["gem_bonus"] = gem if (GEM_BAND_MIN <= int(count or 0) <= GEM_BAND_MAX) else 0.0
    comps["bayes_rating"] = _bayes_rating(
        (sources.get("google") or {}).get("rating"), count
    )
    comps["footfall"] = _footfall_lift(sources)
    comps["gap_discount"] = _gap_discount(attrs, sources)
    comps["distribution_penalty"] = _distribution_penalty(doc)
```
**Note:** `_score_components` currently takes `(attrs, sources, q, slug)` — it does NOT receive `doc`. Add `doc` as a parameter: change the signature to `def _score_components(attrs, sources, q, slug, doc):` and update the single call site in `score_one` (around line 518) to `comps = _score_components(attrs, sources, q, slug, doc)`. (`_distribution_penalty` needs the top-level `doc["reviewHistogram"]`.)

- [ ] **Step 3b: Add genuine_love + gem_bonus to the confidence-multiplied block.** In `score_one`, find the `indian_context = (...)` sum (around line 553) and add two terms inside it:
```python
        + GENUINE_LOVE_WEIGHT * comps["genuine_love"]
        + GEM_BONUS_WEIGHT * comps["gem_bonus"]
```
(These are LLM judgments, so they correctly get dampened by `enrich_conf`.)

- [ ] **Step 3c: Add the deterministic terms post-confidence.** In `score_one`, after the `sweet_factor` block (around line 591, just before the `return {`), add:
```python
    # Stage C deterministic fake-resistance + quality floor — added AFTER the
    # confidence multiplier (like distance/festival): these come from rating,
    # histogram, and popularTimes, not the LLM's vibe read, so a low-confidence
    # enrichment must not let an inflated place dodge its discount.
    ri_factor = (
        BAYES_RATING_WEIGHT * comps["bayes_rating"]
        + FOOTFALL_WEIGHT * comps["footfall"]
        + GAP_DISCOUNT_WEIGHT * comps["gap_discount"]
        + DISTRIBUTION_PENALTY_WEIGHT * comps["distribution_penalty"]
    )
    score += ri_factor
```
And add `"review_intelligence": ri_factor,` to the returned dict (alongside `"sweet_boost"`).

- [ ] **Step 4: Run the FULL file, verify PASS** (`PYTEST tests/test_scoring_fair.py`). Also run the existing scoring tests to confirm no regression: `PYTEST tests/ -k scoring`.

- [ ] **Step 5: Commit:** `feat(finder): assemble Review-Intelligence terms into score_one (Stage C)`.

---

## Task 6: `serves_as` intent gate (kills pav-bakery-for-dessert)

A post-scoring gate: for a dessert intent, drop ranked candidates whose `serves_as` is present AND disjoint from the dessert set. Docs with **no** `serves_as` (un-enriched) pass through. Relaxable when it empties the slate.

**Files:** Modify `src/services/finder/orchestrator.py`; Test `tests/test_serves_as_gate.py` (create).

- [ ] **Step 1: Failing test** — create `tests/test_serves_as_gate.py`:
```python
from src.services.finder.orchestrator import (
    intent_serves_as, apply_serves_as_gate,
)
from src.models.finder import StructuredQuery


def _d(slug, serves):
    return {"finderSlug": slug, "attributes": {"serves_as": serves}}


def test_intent_serves_as_dessert():
    allowed = intent_serves_as(StructuredQuery(raw="thick shake in mira road"))
    assert allowed and "ice_cream" in allowed and "dessert" in allowed
    assert intent_serves_as(StructuredQuery(raw="biryani in andheri")) is None


def test_gate_excludes_savory_bakery_keeps_unenriched():
    allowed = intent_serves_as(StructuredQuery(raw="dessert near me"))
    ranked = [
        _d("anand-pav", ["bakery_savory", "savory_snack"]),  # excluded
        _d("super-dairy", ["dessert", "ice_cream"]),          # kept
        _d("unknown", []),                                     # kept (un-enriched)
    ]
    kept = apply_serves_as_gate(ranked, allowed)
    slugs = {d["finderSlug"] for d in kept}
    assert "anand-pav" not in slugs
    assert {"super-dairy", "unknown"} <= slugs


def test_gate_noop_when_no_intent():
    ranked = [_d("a", ["full_meal"])]
    assert apply_serves_as_gate(ranked, None) == ranked
```

- [ ] **Step 2: Run, verify FAIL** (`PYTEST tests/test_serves_as_gate.py`). Expected: `ImportError`.

- [ ] **Step 3: Implement.** In `orchestrator.py`, near the `_SWEET_INTENT_RE` definition (around line 307), add:
```python
# Stage C — intent → serves_as gate. Maps a query intent to the set of
# serves_as tags a candidate must overlap. A dessert ask excludes a place whose
# reviews say it's a savory bakery (serves_as=['bakery_savory']) even when its
# Google cuisine tag 'Bakery' passed the coarse cuisine pre-filter — the
# pav-bakery-for-dessert fix. Docs with NO serves_as (un-enriched) are kept.
_INTENT_SERVES_AS = {
    "dessert": {"dessert", "ice_cream", "bakery_sweet", "cafe", "drinks_bar"},
}


def intent_serves_as(q: StructuredQuery) -> set[str] | None:
    """Return the allowed serves_as set for the query's intent, or None when
    the query carries no gated intent."""
    if q.raw and _SWEET_INTENT_RE.search(q.raw):
        return _INTENT_SERVES_AS["dessert"]
    return None


def apply_serves_as_gate(ranked: list[dict], allowed: set[str] | None) -> list[dict]:
    """Drop candidates whose serves_as is present AND disjoint from `allowed`.
    Keeps docs with empty/missing serves_as (un-enriched → unknown intent, don't
    punish). No-op when `allowed` is None."""
    if not allowed:
        return ranked
    kept = []
    for d in ranked:
        sa = set((d.get("attributes") or {}).get("serves_as") or [])
        if not sa or (sa & allowed):
            kept.append(d)
    return kept
```

- [ ] **Step 4: Run, verify PASS** (`PYTEST tests/test_serves_as_gate.py`).

- [ ] **Step 5: Wire into `recommend()`.** In `orchestrator.py`, immediately AFTER the `ranked = score_candidates(...)` block and BEFORE the `must_be_open_now` post-filter (around line 827), add:
```python
    # Stage C — serves_as intent gate. Refines the pool to places reviewers say
    # are actually for this intent (kills the savory-bakery-for-dessert class).
    # Relax (skip the gate) rather than return no_match if it empties the slate.
    _allowed = intent_serves_as(q)
    if _allowed:
        gated = apply_serves_as_gate(ranked, _allowed)
        if gated:
            ranked = gated
        else:
            relaxed_steps.append("serves_as relaxed")
```

- [ ] **Step 6: Confirm the module imports and existing orchestrator tests pass:** `PYTHONPATH=. <venv>/python -c "import src.services.finder.orchestrator; print('ok')"` and `PYTEST tests/ -k "orchestrator or recommend"`.

- [ ] **Step 7: Commit:** `feat(finder): serves_as intent gate in recommend (Stage C)`.

---

## Task 7: Gem-guaranteed fair slate

Every answer carries something Google's first screen wouldn't: extend the alternates to always include one hidden gem (highest in-band `gem_signal` not already shown).

**Files:** Modify `src/services/finder/card_enrich.py`; Test `tests/test_card_enrich.py` (create or append if it exists).

- [ ] **Step 1: Failing test** — append to `tests/test_card_enrich.py` (create if absent, with `from src.services.finder.card_enrich import fair_slate`):
```python
from src.services.finder.card_enrich import fair_slate


def _c(slug, tier="mid", rating=4.0, gem=0.0, count=120, cuisines=None):
    return {"finderSlug": slug, "priceBand": tier, "cuisines": cuisines or ["Cafe"],
            "attributes": {"gem_signal": gem},
            "sources": {"google": {"rating": rating, "reviewCount": count}}}


def test_fair_slate_guarantees_a_gem():
    hero = _c("hero", rating=4.5)
    cands = [_c("ok1", rating=4.3), _c("ok2", rating=4.2),
             _c("gemmy", rating=4.4, gem=0.8, count=150)]  # the in-band gem
    slate = fair_slate(hero, cands, k=3)
    assert any(d["finderSlug"] == "gemmy" for d in slate)
    assert any(d.get("_alt_reason") == "a local gem" for d in slate)


def test_fair_slate_gem_must_be_in_band():
    hero = _c("hero", rating=4.5)
    # High gem_signal but 4000 reviews → NOT in the moderate band → not forced.
    cands = [_c("famous", rating=4.4, gem=0.9, count=4000), _c("ok", rating=4.2)]
    slate = fair_slate(hero, cands, k=2)
    assert not any(d.get("_alt_reason") == "a local gem" for d in slate)
```

- [ ] **Step 2: Run, verify FAIL** (`PYTEST tests/test_card_enrich.py -k fair_slate`). Expected: `ImportError`.

- [ ] **Step 3: Implement.** In `card_enrich.py`, add the band constants (top of file, after `_PRICE_TIER`) and the function (after `diverse_alternates`):
```python
_GEM_BAND_MIN = 30
_GEM_BAND_MAX = 500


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


def fair_slate(hero: dict, candidates: list[dict], k: int = 3) -> list[dict]:
    """diverse_alternates, but guarantee one hidden gem in the slate. Picks the
    best in-band gem first (reason 'a local gem'), then fills the remaining
    slots with diverse_alternates over the rest. When no gem qualifies, this is
    exactly diverse_alternates."""
    gem = _best_gem(hero, candidates)
    if gem is None:
        return diverse_alternates(hero, candidates, k=k)
    gem["_alt_reason"] = "a local gem"
    rest = [c for c in candidates if c.get("finderSlug") != gem.get("finderSlug")]
    fillers = diverse_alternates(hero, rest, k=max(0, k - 1))
    return ([gem] + fillers)[:k]
```

- [ ] **Step 4: Run, verify PASS** (`PYTEST tests/test_card_enrich.py -k fair_slate`).

- [ ] **Step 5: Wire into `recommend()`.** In `orchestrator.py`, change the backups line (around line 874) from `backups = diverse_alternates(top, ranked[1:], k=3)` to:
```python
    from src.services.finder.card_enrich import fair_slate
    backups = fair_slate(top, ranked[1:], k=3)
```
(Leave the existing `from src.services.finder.card_enrich import why_line, diverse_alternates` import at line 29 as-is — `diverse_alternates` is still used as the fallback inside `fair_slate`.)

- [ ] **Step 6: Run, verify PASS** + imports: `PYTEST tests/test_card_enrich.py` and `PYTHONPATH=. <venv>/python -c "import src.services.finder.orchestrator; print('ok')"`.

- [ ] **Step 7: Commit:** `feat(finder): gem-guaranteed fair slate (Stage C)`.

---

## Task 8: Gem-aware `why_line` (transparent judgement)

When a pick is a hidden gem, say so honestly: "a local gem — …".

**Files:** Modify `src/services/finder/card_enrich.py`; Test `tests/test_card_enrich.py`.

- [ ] **Step 1: Failing test** (append):
```python
from src.services.finder.card_enrich import why_line


def test_why_line_names_gem():
    doc = {"area": "Mira Road", "priceBand": "value", "cuisines": ["Ice cream shop"],
           "attributes": {"gem_signal": 0.75, "signature_dishes": ["kulfi falooda"]},
           "sources": {"google": {"rating": 4.6}}}
    line = why_line(doc)
    assert line.lower().startswith("a local gem")
    assert "kulfi falooda" in line


def test_why_line_unchanged_for_non_gem():
    doc = {"area": "Bandra", "priceBand": "mid", "cuisines": ["Cafe"],
           "attributes": {"gem_signal": 0.1, "signature_dishes": ["cold coffee"]},
           "sources": {"google": {"rating": 4.2}}}
    assert not why_line(doc).lower().startswith("a local gem")
```

- [ ] **Step 2: Run, verify FAIL** (`PYTEST tests/test_card_enrich.py -k why_line`).

- [ ] **Step 3: Implement.** In `card_enrich.py`, add a constant `_GEM_WHY_THRESHOLD = 0.6` near the band constants, and at the START of `why_line` (after the `attrs = ...` line) prepend the gem prefix by wrapping the existing return value. Concretely, refactor `why_line` so its existing body computes a `base` string, then:
```python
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
```

- [ ] **Step 4: Run, verify PASS** (`PYTEST tests/test_card_enrich.py`).

- [ ] **Step 5: Commit:** `feat(finder): gem-aware why_line (Stage C)`.

---

## Task 9: Live validation on Mira-Bhayander (operational, no commit)

Verify the visible win on the 334 MMR docs we already have on v4.

**Files:** none (validation only).

- [ ] **Step 1: Start the brain** (in a separate shell): `cd sling-agentic-module && source .venv/bin/activate && uvicorn src.app:app --host 0.0.0.0 --port 8080 --reload`.

- [ ] **Step 2: The pav-bakery test** — the original bug. Run:
```bash
curl -s -X POST http://127.0.0.1:8080/finder/recommend \
  -H 'Content-Type: application/json' \
  -d '{"rawQuery":"thick shake in mira road","context":{},"sessionId":null}' \
  | /usr/bin/python3 -c "import sys,json; d=json.load(sys.stdin); p=d.get('pick') or {}; print('PICK:', p.get('name'), '|', p.get('whyLine')); print('BACKUPS:', [b.get('name') for b in d.get('alternatives',[])])"
```
**Expected:** the pick is a dessert/ice-cream/shake place (NOT Anand Bakery or any savory pav bakery). If a savory bakery still appears, check its `serves_as` was enriched (`bakery_savory`) — if it's un-enriched it legitimately passes the gate (re-enrich it).

- [ ] **Step 3: The gem test** — confirm a slate carries a gem. Run the same curl for `"best dessert in mira bhayandar"` and confirm at least one alternative has reason `"a local gem"` (or the pick's `whyLine` starts "a local gem"). If none qualifies in MMR's current v4 set, note it (gems are gated to the 30–500 band — thin areas may legitimately lack one).

- [ ] **Step 4: The inflated-chain sanity check** — confirm Kansar Kathiyawadi (rating 4.1, implied 2.2, 5 negative signals) does NOT win a generic "thali in mira road" over a genuinely-loved alternative. Note the result.

- [ ] **Step 5: No commit.** Record the three results (pick names + why-lines) in the PR description / session notes.

---

## Done criteria
- All unit tests pass (`PYTEST tests/test_scoring_fair.py tests/test_serves_as_gate.py tests/test_card_enrich.py`), existing scoring/orchestrator tests still green.
- Each new term degrades to neutral on un-enriched docs (explicitly tested).
- Live: "thick shake in mira road" no longer returns a savory pav bakery; a low-volume genuine gem can win and is labelled; an inflated high-volume place is discounted.
- `$20 Anthropic budget untouched` — Stage C is pure scoring code, no LLM calls.

## Notes / deferred
- **`consensus_dishes`** (spec Layer 1) was not added in Stage B and is not required for Stage C — `signature_dishes` + `genuine_love` cover the quality signal. Defer.
- **Weight calibration:** the constants (4.0 / 2.5 / -3.0 / -2.0 …) are first-cut. After Task 9, eyeball 8–10 MMR queries and adjust if gems over/under-surface — a follow-up, not a blocker.
- **Layer 3 (learning loop):** out of scope (spec §Cold-start). `first_party_lift` remains the seam.
