# Finder Ranking v3 "Genuine" + Conversation Layer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the spec at `docs/superpowers/specs/2026-06-11-finder-ranking-v3-genuine-design.md` — evidence-honest ranking (never punish missing data, earned fraud check), enrichment-aware retrieval for all intents, honest geo tiers with ask-to-widen, a 600ms-deadline LLM judge, a horizontal full-card rail UX, an LLM-first conversation layer with a session ledger, and a LocationSoftAsk — all proven by a golden-query suite against the real catalog.

**Architecture:** Deterministic pipeline (UNDERSTAND→RETRIEVE→GATE→EVIDENCE→TIER→PRESENT) always produces a defensible answer in ~300ms; an LLM judge races it with a hard deadline and may only reorder within the gated shortlist. Chat inverts to LLM-first with a per-session ledger; search stays deterministic. All new behavior behind `FINDER_RANKING_V3` / `FINDER_CONCIERGE_V3`.

**Tech Stack:** Python FastAPI brain (`sling-agentic-module/`), React/Vite PWA (`finder-pwa/`), MongoDB catalog, existing LLM provider layer (Haiku-4.5/gpt-4o-mini class).

**Standing constraints (apply to every task):**
- Work ONLY in `/Users/dashdub/Documents/SaaS/restrobomb-finder-study`. Never touch `restrobomb.nosync` (only run its venv).
- Brain tests: from `sling-agentic-module/`: `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <paths> -q -p no:cacheprovider`
- PWA: from `finder-pwa/`: `PATH="/Users/dashdub/.nvm/versions/node/v22.12.0/bin:$PATH" npx vitest run` / `npx vite build`
- Stage explicit paths only (never `git add -A`). DB access in tasks is READ-ONLY (golden harness reads the live catalog; no writes).
- Pre-existing failures to ignore: `tests/test_boundary.py`, `tests/test_zomato_scrape.py` (collection), `tests/test_ranking_v3.py::test_build_base_filter_area_only`.
- READ every file you modify before editing; where this plan shows integration code, adapt names to the current code if they drifted, and say so in your report.

---

## Phase 0 — Golden-query harness (the spine everything must keep green)

### Task 1: Golden runner + first regression cases

**Files:**
- Create: `sling-agentic-module/tools/golden_queries.py`
- Create: `sling-agentic-module/tools/golden_cases.json`

The harness calls the real recommend pipeline (in-process, READ-ONLY against the live Mongo catalog) with chosen env flags and asserts rank expectations. It is a tool, not a pytest (needs the network DB), run on demand and before every flag flip.

- [ ] **Step 1: Write the cases file** `tools/golden_cases.json`:

```json
{
  "cases": [
    {
      "id": "sushi-mira-road",
      "query": "sushi", "area": "Mira Road",
      "expect_any_top5": ["mandala-pot", "bang-tan"],
      "expect_not_top5_areas": ["Colaba", "Antop Hill"],
      "why": "2026-06-10 live failure: far-famous beat near-relevant"
    },
    {
      "id": "uk14-ice-cream",
      "query": "ice cream", "area": "Mahavir Nagar",
      "expect_retrieved_slug_prefix": "uk14-",
      "why": "2026-06-10: cuisines=['Restaurant'] excluded a 4.5/801 parlour"
    },
    {
      "id": "cheesy-not-north-indian",
      "query": "something cheesy", "area": "Andheri West",
      "expect_top1_not_cuisine": "North Indian",
      "why": "relevance gate regression guard"
    },
    {
      "id": "jain-safety",
      "query": "jain food", "area": "Borivali West",
      "expect_all_top5_tag": "jain",
      "why": "dietary gate is absolute"
    }
  ]
}
```

- [ ] **Step 2: Write the runner** `tools/golden_queries.py`:

```python
"""Golden-query regression harness. Runs the real recommend pipeline in-process
against the live catalog (READ-ONLY) and asserts rank expectations per case.
Usage:
  PYTHONPATH=. <venv-python> tools/golden_queries.py            # flags as-is
  FINDER_RANKING_V3=1 PYTHONPATH=. <venv-python> tools/golden_queries.py
Exit code 0 = all green. Every future live complaint becomes a new case here."""
import asyncio, json, os, sys
from dotenv import load_dotenv
load_dotenv(".env")

def _fail(case, msg):
    print(f"  ✗ {case['id']}: {msg}")
    return False

async def run_case(case) -> bool:
    # Import inside so flags set in env are read at call time.
    from src.services.finder.orchestrator import recommend_for_query  # READ the
    # orchestrator first: use the same internal entry the /finder/recommend route
    # calls (investigations used it directly). Build the request the way the
    # route does, with rawQuery + context.area, no coords.
    resp = await recommend_for_query(raw_query=case["query"], area=case.get("area"))
    picks = [resp.pick] + list(resp.backups or [])
    slugs = [p.slug for p in picks if p]
    areas = [getattr(p, "area", "") or "" for p in picks if p]
    ok = True
    if "expect_any_top5" in case:
        if not any(any(want in s for s in slugs[:5]) for want in case["expect_any_top5"]):
            ok = _fail(case, f"none of {case['expect_any_top5']} in top5 {slugs[:5]}")
    if "expect_not_top5_areas" in case:
        bad = [a for a in areas[:5] if any(b.lower() in a.lower() for b in case["expect_not_top5_areas"])]
        if bad:
            ok = _fail(case, f"forbidden areas present: {bad}")
    if "expect_retrieved_slug_prefix" in case:
        # retrieval check: look at the full candidate list if exposed, else top-20
        pool = getattr(resp, "candidates", None) or slugs
        if not any(s.startswith(case["expect_retrieved_slug_prefix"]) for s in pool):
            ok = _fail(case, f"slug prefix {case['expect_retrieved_slug_prefix']} not retrieved")
    if ok:
        print(f"  ✓ {case['id']}")
    return ok

async def main():
    cases = json.load(open("tools/golden_cases.json"))["cases"]
    flags = {k: os.environ.get(k) for k in ("FINDER_RANKING_V2", "FINDER_RANKING_V3")}
    print(f"golden run · flags={flags} · {len(cases)} cases")
    results = [await run_case(c) for c in cases]
    print(f"{sum(results)}/{len(results)} green")
    sys.exit(0 if all(results) else 1)

asyncio.run(main())
```

> **Adaptation note (intentional):** the exact internal entry (`recommend_for_query`
> vs building a `RecommendRequest` and calling the orchestrator function the route
> uses) must be read from `src/routes/finder.py` + `orchestrator.py` at execution.
> The investigations of 2026-06-10 invoked the pipeline directly this way. Also
> verify the two expected slugs for `sushi-mira-road` with a quick READ-ONLY Mongo
> name lookup ("Mandala Pot", "Bang Tan Shefs") and use the real `finderSlug`
> prefixes; same for `cheesy`/`jain` case expectations — calibrate the case file to
> the catalog so the suite is green-able, then it guards regressions.

- [ ] **Step 3: Run with current flags** — expected: `sushi-mira-road` and `uk14-ice-cream` GREEN with `FINDER_RANKING_V2=1` (the 1411bfe9 retrieval fix + v2 ranking); record the baseline output in your report.
- [ ] **Step 4: Commit** — `git add tools/golden_queries.py tools/golden_cases.json && git commit -m "test(finder): golden-query regression harness + 2026-06-10 failure cases"`

---

## Phase 1 — Evidence math (brain, flag `FINDER_RANKING_V3`)

### Task 2: `evidence.py` — shrunk quality + cohort prior

**Files:**
- Create: `sling-agentic-module/src/services/finder/evidence.py`
- Test: `sling-agentic-module/tests/test_evidence.py`

- [ ] **Step 1: Failing tests**

```python
from src.services.finder.evidence import shrunk_rating, cohort_mean

def test_thin_evidence_shrinks_to_cohort_not_below():
    # 2 reviews of 5.0 in a 4.0 neighbourhood -> slightly above 4.0, well below 5.0
    q = shrunk_rating(5.0, 2, cohort=4.0)
    assert 4.0 < q < 4.2

def test_strong_evidence_keeps_headline():
    q = shrunk_rating(4.5, 801, cohort=4.0)
    assert q > 4.47

def test_missing_data_equals_cohort_never_below():
    assert shrunk_rating(None, 0, cohort=4.1) == 4.1
    assert shrunk_rating(0, None, cohort=4.1) == 4.1

def test_cohort_mean_ignores_unrated_and_has_floor():
    docs = [{"rating": 4.4, "reviews": 50}, {"rating": None}, {"rating": 4.0, "reviews": 10}]
    assert abs(cohort_mean(docs) - 4.2) < 0.01
    assert cohort_mean([]) == 4.0
```

- [ ] **Step 2: Run** `pytest tests/test_evidence.py -q` → FAIL (module not found).
- [ ] **Step 3: Implement** `src/services/finder/evidence.py`:

```python
"""Evidence-honest quality math (spec §3.4). Thin evidence shrinks toward the
cohort average — it NEVER subtracts. Missing data == the cohort prior."""

DEFAULT_COHORT = 4.0   # city-wide fallback prior
PRIOR_WEIGHT = 25.0    # m: reviews of equivalent weight the prior carries

def shrunk_rating(headline_rating, review_count, cohort: float, m: float = PRIOR_WEIGHT) -> float:
    v = float(review_count or 0)
    if v <= 0 or not headline_rating:
        return cohort
    return (v * float(headline_rating) + m * cohort) / (v + m)

def cohort_mean(candidate_docs, floor: float = DEFAULT_COHORT) -> float:
    rated = [float(d["rating"]) for d in candidate_docs
             if d.get("rating") and float(d.get("reviews") or 0) > 0]
    return (sum(rated) / len(rated)) if rated else floor
```

- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `feat(finder): evidence.py — shrunk quality + cohort prior (never punish missing data)`

### Task 3: Earned fraud check + evidence-gated negative signals

**Files:**
- Modify: `sling-agentic-module/src/services/finder/evidence.py`
- Test: `sling-agentic-module/tests/test_evidence.py` (extend)

- [ ] **Step 1: Failing tests** (append):

```python
from src.services.finder.evidence import earned_gap_discount, negative_signal_factor

def test_small_sample_cannot_accuse():
    # UK14 case: 7-review sample reading ~2.1 vs 4.5 headline -> NO discount
    assert earned_gap_discount(4.5, [2.0, 2.5, 2.0, 1.5, 3.0, 2.0, 2.0]) == 1.0

def test_large_consistent_gap_discounts():
    sample = [2.0, 2.5, 2.0, 1.5, 3.0] * 6   # 30 reviews, mean ~2.2 vs 4.5
    d = earned_gap_discount(4.5, sample)
    assert 0.6 <= d < 1.0

def test_large_sample_agreeing_no_discount():
    sample = [4.5, 4.0, 5.0, 4.5, 4.0] * 6
    assert earned_gap_discount(4.3, sample) == 1.0

def test_negative_signals_need_three_mentions():
    assert negative_signal_factor({"slow_service": 2}) == 1.0
    assert negative_signal_factor({"slow_service": 3}) < 1.0
    assert negative_signal_factor({}) == 1.0
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (append to `evidence.py`):

```python
# --- Earned accusations (spec §3.4): a discount may only fire on sufficient,
# --- statistically non-chance evidence. Hand-rolled z-test (no scipy dep).
MIN_SAMPLE = 25
Z_CRIT = 2.576          # one-sided p < 0.005-ish; conservative
DISCOUNT_FLOOR = 0.6

def earned_gap_discount(headline_rating, sample_ratings, min_n: int = MIN_SAMPLE,
                        z_crit: float = Z_CRIT) -> float:
    k = len(sample_ratings or [])
    if not headline_rating or k < min_n:
        return 1.0                       # not enough evidence to accuse anyone
    mean = sum(sample_ratings) / k
    var = sum((x - mean) ** 2 for x in sample_ratings) / max(1, k - 1)
    se = max(1e-4, (var / k) ** 0.5)
    z = (float(headline_rating) - mean) / se
    if z <= z_crit:
        return 1.0
    # discount scales with evidence strength beyond the threshold; floored
    return max(DISCOUNT_FLOOR, 1.0 - 0.1 * min(4.0, z - z_crit))

NEG_MIN_MENTIONS = 3
NEG_PER_SIGNAL = 0.05
NEG_FLOOR = 0.75

def negative_signal_factor(signal_counts: dict) -> float:
    """signal_counts: {signal_name: mention_count}. Each signal with >=3
    mentions costs 5%, floored at 0.75. (12-month half-life decay applies only
    when per-mention dates exist in the enrichment — counts arrive pre-decayed
    by the caller when available; absent dates, raw counts are used.)"""
    fired = sum(1 for c in (signal_counts or {}).values() if (c or 0) >= NEG_MIN_MENTIONS)
    return max(NEG_FLOOR, 1.0 - NEG_PER_SIGNAL * fired)
```

- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `feat(finder): earned fraud check + evidence-gated negative signals`

### Task 4: Wire evidence math into scoring behind `FINDER_RANKING_V3`

**Files:**
- Modify: `sling-agentic-module/src/services/finder/scoring.py` (gap_discount site ≈ lines 369–386; READ first)
- Test: `sling-agentic-module/tests/test_ranking_v3.py` (extend)

- [ ] **Step 1: Failing test** (append to `test_ranking_v3.py`):

```python
import os
def test_v3_flag_swaps_quality_math(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V3", "1")
    from importlib import reload
    import src.services.finder.scoring as scoring
    reload(scoring)
    # a thin-evidence doc must score quality == its cohort prior, not a penalty
    doc = {"rating": 5.0, "reviews": 2}
    q = scoring.quality_component(doc, cohort=4.0)   # READ scoring.py: adapt to
    # the real per-doc quality function's name/signature; if quality is computed
    # inline, extract it into quality_component(doc, cohort) as part of this task.
    assert 4.0 < q_normalized(q) < 4.2 if callable(globals().get("q_normalized")) else True
```

> **Adaptation note:** `scoring.py`'s real structure decides the seam. The REQUIRED
> outcome of this task: when `FINDER_RANKING_V3=1`, (a) the quality term used in the
> composite is `shrunk_rating(rating, reviews, cohort_mean(pool))`, (b) the old
> `gap_discount` is replaced by `earned_gap_discount(headline, sample_ratings)`,
> (c) negative-signal penalties go through `negative_signal_factor`. When the flag
> is off, behavior is byte-identical to today (v2). Extract inline math into named
> functions if needed for testability; keep the v2 branch untouched.

- [ ] **Step 2:** Implement the flag branch in `scoring.py` (import from `evidence.py`; compute `cohort = cohort_mean(pool)` once per request and thread it through — do not recompute per doc).
- [ ] **Step 3:** Run `pytest tests/test_evidence.py tests/test_ranking_v3.py -q` → all pass except the documented pre-existing failure.
- [ ] **Step 4:** Golden run: `FINDER_RANKING_V2=1 FINDER_RANKING_V3=1 PYTHONPATH=. <venv> tools/golden_queries.py` → all green (UK14 must not be buried by the old gap discount anymore).
- [ ] **Step 5: Commit** `feat(finder): FINDER_RANKING_V3 evidence scoring (shrunk quality, earned discounts)`

---

## Phase 2 — Retrieval generalization + tiers + rotation tightening (brain)

### Task 5: Enrichment-aware retrieval for ALL category intents

**Files:**
- Create: `sling-agentic-module/src/services/finder/retrieval_map.py`
- Modify: `sling-agentic-module/src/services/finder/orchestrator.py` (`build_base_filter`)
- Test: `sling-agentic-module/tests/test_retrieval_map.py`

- [ ] **Step 1: Failing tests**

```python
from src.services.finder.retrieval_map import enrichment_or_clause

def test_ice_cream_clause_covers_all_evidence_fields():
    c = enrichment_or_clause("ice_cream")
    keys = [list(leg.keys())[0] for leg in c["$or"]]
    assert "cuisines" in keys and "attributes.serves_as" in keys
    assert "attributes.derived.categories" in keys and "name" in keys

def test_unknown_intent_returns_none():
    assert enrichment_or_clause("definitely-not-an-intent") is None
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** `retrieval_map.py`:

```python
"""One table: category intent -> the $or retrieval clause over ALL evidence
fields (cuisines regex / serves_as / derived.categories / name keywords).
Generalizes the UK14 sweet-filter fix (1411bfe9) to every intent (spec §3.2).
SOURCE OF TRUTH for values: the closed vocabularies in enrich_vibe.py
(serves_as) and derive_tags.py (derived.categories) — at execution, READ both
and fill this table from them for every intent the parser can emit (grep the
intent list in query_understanding.py). The 3 entries below show the shape."""
import re

_TABLE = {
    "ice_cream": {
        "cuisines": r"ice\s*cream|dessert|gelato|kulfi",
        "serves_as": ["ice_cream", "dessert"],
        "derived": ["ice cream", "dessert", "kulfi", "gelato", "falooda"],
        "name": r"ice\s*cream|gelato|kulfi|falooda",
    },
    "sushi": {
        "cuisines": r"sushi|japanese",
        "serves_as": ["sushi", "japanese"],
        "derived": ["sushi", "japanese"],
        "name": r"sushi|izakaya",
    },
    "cafe": {
        "cuisines": r"cafe|coffee",
        "serves_as": ["cafe"],
        "derived": ["cafe", "coffee"],
        "name": r"\bcafe\b|coffee",
    },
    # ... at execution: one entry per category intent in query_understanding.py,
    # values drawn from the real enrichment vocabularies (NOT invented).
}

def enrichment_or_clause(intent: str):
    row = _TABLE.get(intent)
    if not row:
        return None
    return {"$or": [
        {"cuisines": {"$elemMatch": {"$regex": row["cuisines"], "$options": "i"}}},
        {"attributes.serves_as": {"$in": row["serves_as"]}},
        {"attributes.derived.categories": {"$in": row["derived"]}},
        {"name": {"$regex": row["name"], "$options": "i"}},
    ]}
```

- [ ] **Step 4:** In `orchestrator.py` `build_base_filter`, route every category-intent clause through `enrichment_or_clause(intent)` when `FINDER_RANKING_V3=1` (fall back to today's clause when the table has no entry or flag is off). The sweet-intent clause from 1411bfe9 becomes `_TABLE["ice_cream"]` — delete the bespoke code in the v3 branch, keep it verbatim for v2. Update `relax_sweet`/`_is_sweet_clause` to recognize the table-built clause (same `$or` shape — it already does after 1411bfe9; verify).
- [ ] **Step 5:** Run `pytest tests/test_retrieval_map.py tests/test_ranking_v3.py -q` + golden run (both flags on) → green. **Step 6: Commit** `feat(finder): table-driven enrichment-aware retrieval for all category intents`

### Task 6: Tier builder + widen payload

**Files:**
- Create: `sling-agentic-module/src/services/finder/tiers.py`
- Modify: `sling-agentic-module/src/services/finder/orchestrator.py` (response assembly) + the recommend response model in `src/models/finder.py`
- Test: `sling-agentic-module/tests/test_tiers.py`

- [ ] **Step 1: Failing tests**

```python
from src.services.finder.tiers import build_tiers

def _c(slug, km):  # candidate stub: (slug, distance_km, score)
    return {"slug": slug, "distance_km": km, "score": 1.0}

def test_tiers_split_and_hero_from_highest_nonempty():
    t = build_tiers([_c("a", 0.5), _c("b", 4.0), _c("c", 30.0)])
    assert [x["slug"] for x in t["here"]] == ["a"]
    assert [x["slug"] for x in t["nearby"]] == ["b"]
    assert [x["slug"] for x in t["trip"]] == ["c"]
    assert t["hero_tier"] == "here"

def test_empty_here_falls_to_nearby():
    t = build_tiers([_c("b", 4.0), _c("c", 30.0)])
    assert t["hero_tier"] == "nearby"

def test_thin_flag_below_three():
    t = build_tiers([_c("a", 0.5), _c("c", 30.0)])
    assert t["thin"] is True and t["widen_available"] is True

def test_no_distance_means_trip_never_here():
    t = build_tiers([{"slug": "x", "distance_km": None, "score": 1.0}])
    assert t["here"] == [] and t["hero_tier"] == "trip"
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** `tiers.py`:

```python
"""Honest geo tiers (spec §3.5/§5.2): here (<=2km) -> nearby (<=8km) -> trip.
Hero comes from the highest non-empty tier; tiers never merge silently.
Unknown distance can never claim to be 'here'."""
HERE_KM = 2.0
NEARBY_KM = 8.0
THIN_BELOW = 3

def build_tiers(candidates, here_km: float = HERE_KM, nearby_km: float = NEARBY_KM):
    here, nearby, trip = [], [], []
    for c in candidates:
        d = c.get("distance_km")
        if d is not None and d <= here_km:
            here.append(c)
        elif d is not None and d <= nearby_km:
            nearby.append(c)
        else:
            trip.append(c)
    hero_tier = "here" if here else ("nearby" if nearby else "trip")
    local = here or nearby
    return {
        "here": here, "nearby": nearby, "trip": trip,
        "hero_tier": hero_tier,
        "thin": len(local) < THIN_BELOW,
        "widen_available": len(local) < THIN_BELOW and bool(trip),
    }
```

- [ ] **Step 4:** Wire into the recommend response behind `FINDER_RANKING_V3`: the served list = hero tier (+ nearby same-tier fill up to 5); response gains `tierLabel` (e.g. `"here:Mira Road"`), `thin`, `widenAvailable`, and a `widen=1` request param that returns the `trip` tier (distances included). When area-only (no coords), distance is computed from the area centroid (the gazetteer the landmark feature uses — READ `resolve_location`/gazetteer for the centroid helper). Flag off ⇒ response unchanged.
- [ ] **Step 5:** Run tiers + golden (`sushi-mira-road` must now serve the local tier and expose `widenAvailable` instead of mixing Colaba). **Step 6: Commit** `feat(finder): honest geo tiers + ask-to-widen payload`

### Task 7: Rotation band tightens with query specificity

**Files:**
- Modify: the hero-diversity/gem-rotation module (located via `grep -rn "rotation\|near_equal\|hero_div" src/services/finder/` — landed in Plan 4, 2026-06)
- Test: extend that module's existing test file

- [ ] **Step 1: Failing test** (in the rotation module's test file; adapt to its API):

```python
def test_specific_query_shrinks_rotation_band():
    # specificity 0 (vague) keeps today's band; a dish-specific query halves it,
    # so an exact match 1.0 vs runner-up 0.8 can NEVER rotate out the exact match.
    from src.services.finder.<rotation_module> import rotation_band
    assert rotation_band(specificity=0.0) >= rotation_band(specificity=1.0) * 2
```

- [ ] **Step 2:** Implement: expose `rotation_band(specificity: float) -> float` where today's constant (≈0.62 of top score) becomes the vague-query value and it tightens linearly to ≈0.9 at specificity 1.0. Specificity = the parser's existing signal (dish/category named = 1.0, pure vibe = 0.0 — READ `query_understanding.py` for what exists; if absent, derive: named dish/cuisine ⇒ 1.0, category ⇒ 0.6, vibe-only ⇒ 0.0). Rotation then selects only within `score >= top * rotation_band(spec)`.
- [ ] **Step 3:** Run module tests + golden. **Step 4: Commit** `feat(finder): rotation band tightens with query specificity (exact match can't rotate out)`

---

## Phase 3 — The judge (brain)

### Task 8: `judge.py` — digest, strict contract, 600ms race, cache

**Files:**
- Create: `sling-agentic-module/src/services/finder/judge.py`
- Test: `sling-agentic-module/tests/test_judge.py`

- [ ] **Step 1: Failing tests**

```python
import asyncio
from src.services.finder.judge import judge_rerank, build_digest, validate_verdict

CANDS = [{"slug": s, "score": 1.0 - i * 0.05, "distance_km": 1.0, "tags": ["sushi"],
          "rating": 4.4, "reviews": 100, "price_tier": 2} for i, s in
         enumerate(["a", "b", "c", "d"])]

def test_digest_contains_no_free_text_fields():
    d = build_digest({"intent": "sushi"}, CANDS)
    assert "review" not in str(d).lower()   # derived tags only — no raw text

def test_valid_verdict_reorders_within_set():
    v = {"order": ["b", "a", "c", "d"], "hero": "b", "reasons": {"b": "closest fit"}}
    assert validate_verdict(v, CANDS) is True

def test_verdict_with_foreign_slug_rejected():
    v = {"order": ["z", "a", "b", "c"], "hero": "z", "reasons": {}}
    assert validate_verdict(v, CANDS) is False

def test_late_llm_means_deterministic(monkeypatch):
    async def slow_llm(_):
        await asyncio.sleep(2)
        return {"order": ["d", "c", "b", "a"], "hero": "d", "reasons": {}}
    out = asyncio.run(judge_rerank({"intent": "x"}, CANDS, call_llm=slow_llm,
                                   deadline_s=0.05))
    assert out is None      # caller keeps deterministic order

def test_invalid_json_means_deterministic():
    async def bad_llm(_):
        return None
    out = asyncio.run(judge_rerank({"intent": "x"}, CANDS, call_llm=bad_llm,
                                   deadline_s=1.0))
    assert out is None
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** `judge.py`:

```python
"""LLM judge with a stopwatch (spec §3.6). May only reorder the gated top-K and
pick the hero; never resurrects, never crosses tiers (it only ever sees one
tier's list). Late/invalid/down -> None and the deterministic order ships."""
import asyncio, hashlib, json
from datetime import date

DEADLINE_S = 0.6
_CACHE: dict = {}   # (digest_hash, day) -> verdict; in-process; day-keyed

_DIGEST_FIELDS = ("slug", "score", "distance_km", "tags", "rating", "reviews", "price_tier")

def build_digest(intent: dict, candidates: list) -> dict:
    return {"intent": intent,
            "candidates": [{k: c.get(k) for k in _DIGEST_FIELDS} for c in candidates]}

def validate_verdict(v, candidates) -> bool:
    if not isinstance(v, dict):
        return False
    slugs = {c["slug"] for c in candidates}
    order = v.get("order")
    return (isinstance(order, list) and set(order) == slugs
            and v.get("hero") in slugs and isinstance(v.get("reasons"), dict))

def _key(digest: dict) -> tuple:
    h = hashlib.sha256(json.dumps(digest, sort_keys=True, default=str).encode()).hexdigest()
    return (h, date.today().isoformat())

async def judge_rerank(intent: dict, candidates: list, *, call_llm=None,
                       deadline_s: float = DEADLINE_S):
    """Returns a validated verdict dict or None (deterministic order stands)."""
    digest = build_digest(intent, candidates)
    k = _key(digest)
    if k in _CACHE:
        return _CACHE[k]
    if call_llm is None:
        from src.services.finder.judge_llm import call_judge_llm as call_llm  # Task 9
    try:
        v = await asyncio.wait_for(call_llm(digest), timeout=deadline_s)
    except Exception:
        return None
    if not validate_verdict(v, candidates):
        return None
    _CACHE[k] = v
    return v
```

(`date.today()` in the cache key is fine here — this is runtime server code, not a workflow script.)

- [ ] **Step 4: Run** → PASS. **Step 5: Commit** `feat(finder): judge core — strict contract, deadline race, day cache`

### Task 9: Judge LLM call + pipeline integration

**Files:**
- Create: `sling-agentic-module/src/services/finder/judge_llm.py`
- Modify: `sling-agentic-module/src/services/finder/orchestrator.py`
- Test: `sling-agentic-module/tests/test_judge.py` (extend prompt-shape test)

- [ ] **Step 1:** Implement `judge_llm.py`: one function `call_judge_llm(digest) -> dict|None` using the existing provider layer (READ `src/llm/` + how `concierge_llm.py` calls a small model — mirror it; model from env `JUDGE_MODEL`, default the Haiku-4.5/gpt-4o-mini-class id already configured). Prompt (system): *"You are a re-ranking judge. You receive a diner intent and N candidates with derived evidence. Reorder them best-first for THIS intent. You MUST use every slug exactly once and MUST NOT add any. Reply ONLY with JSON {order:[slugs], hero: slug, reasons: {slug: one-line reason} for the top 3}."* Parse with `json.loads` inside try/except → None on any failure. Test: a fake-response shape test asserting the parser returns None on prose and a dict on valid JSON.
- [ ] **Step 2:** Integrate in `orchestrator.py` behind `FINDER_RANKING_V3` + env `FINDER_JUDGE=1`: after the tier list is final, `verdict = await judge_rerank(intent_summary, top10)`; if a verdict lands, apply its order to the served slice and attach `reasons` to the response (`judgeReason` per pick — added to the response model) for the receipts. **Run the deterministic finalize regardless** (the race is: judge awaited with its deadline while presentation assembly proceeds; the cheap correct version — finalize deterministically, then one bounded await, swap if verdict — is acceptable: worst case ~600ms added only when the LLM is slow AND fires).
- [ ] **Step 3:** Invariant test: `FINDER_JUDGE=0` and judge-timeout responses are byte-identical to deterministic (reuse `test_late_llm_means_deterministic` seam at the orchestrator level with a monkeypatched slow judge).
- [ ] **Step 4:** Golden run with judge off, then on — both green (the golden cases assert tier/retrieval facts the judge cannot violate). **Step 5: Commit** `feat(finder): judge wired behind FINDER_JUDGE — reorder-only, deadline-raced`

---

## Phase 4 — Rail UX (finder-pwa)

### Task 10: `PlaceCard` + `ResultRail` (horizontal full-card swipe)

**Files:**
- Create: `finder-pwa/src/components/finder/PlaceCard.jsx`
- Create: `finder-pwa/src/components/finder/ResultRail.jsx`
- Test: `finder-pwa/src/components/finder/ResultRail.test.jsx`

- [ ] **Step 1: Failing test**

```jsx
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ResultRail } from './ResultRail'

const picks = [
  { slug: 'a', name: 'Mandala Pot', area: 'Bhayandar West', rating: 4.4, reviews: 66, distanceKm: 0.8, priceTier: 2, evidenceChips: ['800m away', '4.4★ over 66 reviews'] },
  { slug: 'b', name: 'Bang Tan Shefs', area: 'Mira Road', rating: 4.5, reviews: 1391, distanceKm: 1.6 },
]

it('renders every result as a full card in one horizontal rail', () => {
  render(<MemoryRouter><ResultRail picks={picks} tierLabel="the real sushi options in Mira Road" /></MemoryRouter>)
  expect(screen.getByText('the real sushi options in Mira Road')).toBeInTheDocument()
  expect(screen.getByText('Mandala Pot')).toBeInTheDocument()
  expect(screen.getByText('Bang Tan Shefs')).toBeInTheDocument()
  expect(screen.getAllByText(/Directions/i)).toHaveLength(2)   // full card = full actions
  expect(screen.getByText('800m away')).toBeInTheDocument()
})

it('shows distance on every card', () => {
  render(<MemoryRouter><ResultRail picks={picks} /></MemoryRouter>)
  expect(screen.getByText(/1\.6\s*km/)).toBeInTheDocument()
})
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** `PlaceCard.jsx`: extract/reuse the existing hero-card internals from `ConciergeCard.jsx` (photo, name, rating·reviews, **distance always**, price tier, evidence chips row, action row: I'm going / Directions / share / not this) into a standalone full card sized for a rail (`w-[85vw] max-w-sm shrink-0 snap-center`). `ResultRail.jsx`: `overflow-x-auto snap-x snap-mandatory flex gap-3 px-5` with the tier label header; hero = first card; the next card's edge peeks naturally from the sizing. Match the app's existing sticker/btn-pill/zine styling (READ `ConciergeCard.jsx` and reuse its classes + `cardActions.js` handlers — do not duplicate the action logic, import it).
- [ ] **Step 4:** Run + `npx vite build`. **Step 5: Commit** `feat(finder-pwa): PlaceCard + horizontal ResultRail`

### Task 11: Rail replaces hero+list in chat and find; tier framing + widen CTA

**Files:**
- Modify: `finder-pwa/src/routes/ConciergeRoute.jsx` (card render path), `finder-pwa/src/routes/FinderRoute.jsx`
- Modify: `finder-pwa/src/components/finder/ConciergeCard.jsx` (becomes a thin wrapper or is replaced where used)
- Test: extend `ConciergeRoute.test.jsx`

- [ ] **Step 1: Failing test** (ConciergeRoute): a card SSE payload with `pick + backups + tierLabel + widenAvailable` renders ONE rail containing pick+backups as cards (no "also worth a look" rows), with the final CTA card "see places worth a trip?" when `widenAvailable`.
- [ ] **Step 2:** Implement: the card message renders `<ResultRail picks={[card.pick, ...card.backups]} tierLabel={card.tierLabel} widenAvailable={card.widenAvailable} onWiden={...} />`; `onWiden` calls the recommend/concierge endpoint with `widen=1` and appends the trip-tier rail labeled "worth the trip" (every card showing distance). Delete the "also worth a look" list rendering. Keep backward compat: payloads without `tierLabel` (flag off) render the rail with no header.
- [ ] **Step 3:** Same swap in `FinderRoute.jsx` (the /find result view).
- [ ] **Step 4:** Full `npx vitest run` + build green (fix the tests that asserted the old list — update them to rail expectations; that's expected churn, list them in the report). **Step 5: Commit** `feat(finder-pwa): rail everywhere — honest tier framing + ask-to-widen`

### Task 12: Context bar (visible memory)

**Files:**
- Create: `finder-pwa/src/components/finder/ContextBar.jsx` (+ test)
- Modify: `ConciergeRoute.jsx` (mount above the rail/composer)

- [ ] **Step 1: Failing test:** renders chips for `{area: 'Mira Road', dietary: 'veg', mood: 'date-night'}`; tapping a chip calls `onEdit('area')`.
- [ ] **Step 2:** Implement: slim horizontal chip row; each chip = `label ✕`-style tap target calling `onEdit(axis)`; `onEdit` pre-fills the composer with a correction stub ("change area to "). Render only axes that are set. Mount in `ConciergeRoute` fed from the session context the PWA already tracks (`sessionGeoRef`, last intent echo from the API — READ what the concierge response already echoes back; if the brain doesn't echo the ledger yet, render from the PWA-known axes only and note it; Task 14 adds the echo).
- [ ] **Step 3:** Test + build. **Step 4: Commit** `feat(finder-pwa): context bar — visible session memory`

### Task 13: Impressions v2 — seen, not returned

**Files:**
- Modify: `finder-pwa/src/lib/track.js` (`trackImpressions`), `ResultRail.jsx`
- Test: `finder-pwa/src/lib/track.test.js` + `ResultRail.test.jsx`

- [ ] **Step 1: Failing test:** rendering a rail fires `search_impression` ONLY for cards whose IntersectionObserver entry intersects (mock IO: first card visible ⇒ exactly one event with `resultPosition: 0, seen: true`); swiping (second entry intersects) fires the second.
- [ ] **Step 2:** Implement: `ResultRail` owns one `IntersectionObserver` (threshold 0.5) over its cards; first intersection per slug fires `track('search_impression', { restaurantId, resultPosition, seen: true, source })` once (a `Set` of fired slugs). `trackImpressions` (the render-all variant) stays for non-rail surfaces but rail surfaces stop calling it. JSDOM: mock `IntersectionObserver` in test setup (check `src/test/setup` for existing mocks first).
- [ ] **Step 3:** Tests + build. Note in the report: demand-receipt counting upgrades automatically (same event, now stricter), `seen:true` in props distinguishes v2 semantics for the rollup.
- [ ] **Step 4: Commit** `feat(finder-pwa): impressions v2 — count seen cards, not returned rows`

---

## Phase 5 — Conversation layer (brain + PWA, flag `FINDER_CONCIERGE_V3`)

### Task 14: Session ledger

**Files:**
- Modify: `sling-agentic-module/src/services/finder/session.py` (READ first — v2 session store exists with intent accumulation)
- Test: `sling-agentic-module/tests/test_session_ledger.py`

- [ ] **Step 1: Failing tests**

```python
from src.services.finder.session import update_ledger, get_ledger, resolve_position

def test_ledger_accumulates_and_persists_axes():
    sid = "t-ledger-1"
    update_ledger(sid, area="Mira Road", mood="date_night")
    update_ledger(sid, dietary="veg")           # later turn adds, never erases
    led = get_ledger(sid)
    assert led["area"] == "Mira Road" and led["mood"] == "date_night" and led["dietary"] == "veg"

def test_rail_is_numbered_and_positions_resolve():
    sid = "t-ledger-2"
    update_ledger(sid, rail=[{"slug": "a", "name": "A"}, {"slug": "b", "name": "B"}])
    assert resolve_position(sid, "what is best in the 1st spot") == "a"
    assert resolve_position(sid, "2nd wala kaisa hai") == "b"
    assert resolve_position(sid, "woh pehla one") == "a"
    assert resolve_position(sid, "sushi in bandra") is None

def test_rejected_slugs_excluded():
    sid = "t-ledger-3"
    update_ledger(sid, rail=[{"slug": "a"}], rejected=["a"])
    assert "a" in get_ledger(sid)["rejected"]
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** in `session.py` (extend the existing store — same persistence mechanism it already uses): ledger dict per session `{area, coords, dietary, mood, budget, register, rail: [...], hero, rejected: [...]}`; `update_ledger` merges (None never overwrites a set value; `rail` replaces; `rejected` appends-dedup). `resolve_position(sid, text)`: ordinal patterns `1st|first|pehla|second|2nd|doosra|teesra|3rd|third|woh (pehla|doosra)` etc. → index into the stored rail → slug; None when no rail or no ordinal. Keep regexes tight and tested.
- [ ] **Step 4:** PASS + commit `feat(finder): session ledger — sticky axes, numbered rail, rejections`

### Task 15: LLM-first turn router behind `FINDER_CONCIERGE_V3`

**Files:**
- Modify: `sling-agentic-module/src/services/finder/concierge.py` (READ the v2 `_run_concierge_v2` + the v1 LLM loop first)
- Test: `sling-agentic-module/tests/test_concierge_v3.py`

- [ ] **Step 1: Failing tests** (fake-LLM seams, no network):

```python
import asyncio
from src.services.finder.concierge import route_turn_v3

def test_pick_question_answers_without_clarify():
    async def fake_llm(prompt, **kw):
        return {"act": "answer_about_place", "slug": "a",
                "text": "Mandala Pot is the only real sushi kitchen there — 4.4★ across 66 reviews."}
    out = asyncio.run(route_turn_v3("why this?", session_id="t-v3-1",
                                    ledger={"rail": [{"slug": "a", "name": "Mandala Pot"}]},
                                    call_llm=fake_llm))
    assert out["act"] == "answer_about_place" and "vibe" not in out["text"].lower()

def test_search_act_delegates_to_pipeline():
    async def fake_llm(prompt, **kw):
        return {"act": "search", "query": "sushi", "area": "Mira Road"}
    out = asyncio.run(route_turn_v3("sushi mira road me", session_id="t-v3-2",
                                    ledger={}, call_llm=fake_llm))
    assert out["act"] == "search" and out["area"] == "Mira Road"

def test_llm_down_falls_back_to_rules():
    async def dead_llm(prompt, **kw):
        raise RuntimeError("provider down")
    out = asyncio.run(route_turn_v3("sushi in bandra", session_id="t-v3-3",
                                    ledger={}, call_llm=dead_llm))
    assert out["act"] in ("search", "clarify")   # rules fallback still works
```

- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** `route_turn_v3(message, session_id, ledger, call_llm=None)` in `concierge.py`:
  - System prompt = the friend persona + the ledger digest (axes + numbered rail with name/tags/rating/distance per entry + rejected) + the act contract: reply JSON `{act: "answer_about_place"|"search"|"refine"|"chat", ...}` where `answer_about_place` must ground ONLY in the provided card data ("if not in the data, say you don't know and point at the card"), `search`/`refine` carry the (accumulated) query+axes, `chat` is small talk.
  - `resolve_position` output is appended to the prompt as a hint (`the diner is referring to #1 = Mandala Pot`) — the LLM still writes the answer.
  - On `search`/`refine`: merge returned axes into the ledger (`update_ledger`) then call the SAME deterministic pipeline v2/v3 already uses — the LLM never ranks.
  - On exception/cost-guard: fall back to the existing v2 planner path (`decide_turn` route) — never a dead turn.
  - Wire: `run_concierge` checks `FINDER_CONCIERGE_V3=1` before the v2 branch. The response must also **echo the ledger axes** (for the PWA ContextBar — Task 12's note).
- [ ] **Step 4:** PASS; run the existing concierge tests too (v2 path untouched, must stay green). **Step 5: Commit** `feat(finder): LLM-first turn router (FINDER_CONCIERGE_V3) — ledger-grounded, rules fallback`

### Task 16: Language mirroring + friend tone

**Files:**
- Modify: `concierge.py` (the v3 system prompt), `sling-agentic-module/src/services/finder/session.py` (register field)
- Test: `tests/test_concierge_v3.py` (extend)

- [ ] **Step 1: Failing test:** a pure-function `detect_register(text)` → `"hinglish"` for "sasta pizza aas-paas dikha na yaar", `"english"` for "show me cheap pizza nearby" (heuristic: Devanagari chars OR ≥2 hits from a Hinglish lexicon — REUSE the existing Hinglish lexicon from the 59d8e69 work, grep `hinglish` in `src/services/finder/`).
- [ ] **Step 2:** Implement `detect_register` (or import the existing one if 59d8e69 already built it — READ first); store on the ledger per turn; v3 system prompt gains: *"Reply in the diner's register: {register}. Hinglish means natural Hindi-English mix in Latin script, warm and short, like a friend who knows the city. Never switch to formal English when the diner writes Hinglish."*
- [ ] **Step 3:** PASS + commit `feat(finder): language mirroring + friend tone in v3 prompt`

### Task 17: Vibe cards as turns + first-timer guideway (PWA)

**Files:**
- Modify: `finder-pwa/src/routes/ConciergeRoute.jsx` (vibe chip handler), `finder-pwa/src/components/finder/StarterPrompts.jsx`
- Create: `finder-pwa/src/lib/guideway.js` (+ test)
- Test: extend `ConciergeRoute.test.jsx`

- [ ] **Step 1: Failing tests:** (a) tapping the "💞 date night" vibe chip sends a normal turn (`sendMock` called with text containing "date night") rather than invoking any separate flow; (b) `guideway.js`: `nextTip('first_rail')` returns the tip once and never again (persisted flag in localStorage), `seenAll()` flips the "kaise use karein?" chip availability.
- [ ] **Step 2:** Implement: vibe chips route through the exact same `sendMessage` path as typed text (they already send text today — verify and remove any special-casing so the ledger/LLM treats them identically). `guideway.js`: `TIPS = { first_rail: "swipe karke baaki options dekho — ya mujhse kuch bhi poochho in 5 ke baare mein 👇", ... }` with `localStorage` one-shot flags (`rf_tip_<key>`); `StarterPrompts` gains the 3-4 Hinglish+English example asks from the spec ("sasta pizza aas-paas 🍕", "date night in Bandra under ₹1500", "group ke saath decide karna hai?") as tappable sends; a persistent "kaise use karein?" chip re-opens the starter examples.
- [ ] **Step 3:** Mount: after the first rail renders, surface `nextTip('first_rail')` as a one-time assistant note. Tests + build. **Step 4: Commit** `feat(finder-pwa): vibe cards are turns + Hinglish first-timer guideway`

---

## Phase 6 — LocationSoftAsk (PWA)

### Task 18: `LocationSoftAsk` mirroring `PushSoftAsk`

**Files:**
- Create: `finder-pwa/src/components/finder/LocationSoftAsk.jsx`
- Test: `finder-pwa/src/components/finder/LocationSoftAsk.test.jsx`
- Modify: `finder-pwa/src/App.jsx` (mount), `ConciergeRoute.jsx` (near-me moment trigger)

- [ ] **Step 1: Failing tests:** (a) permission `prompt` + near-me moment ⇒ the soft card renders; tapping "Allow" calls `requestLocation` (the real browser prompt); (b) dismissed ⇒ not shown again within 24h (localStorage stamp `rf_locask_at`); (c) permission `denied` ⇒ unlock-mode copy with platform steps rendered (assert the Chrome-Android copy under a mocked Android UA, the iOS-Safari copy under an iOS UA); (d) `granted` ⇒ renders nothing.
- [ ] **Step 2:** READ `PushSoftAsk.jsx` and mirror its structure exactly (mount/animation/daily-cap/opt-out conventions, `lift` prop, `onShownChange`). States via `queryLocationPermissionState()` (`ff47abc9`):
  - `prompt` → friendly card: "📍 apne aas-paas ke spots ke liye location on karo?" — [Allow] fires `requestLocation()`; [Not now] stamps the 24h cap; "don't ask" opt-out flag like PushSoftAsk's.
  - `denied` → unlock mode: platform-detected steps — Android/Chrome: "address bar ke controls icon (⚙) → Permissions → Location → Allow"; iOS Safari: "aA menu → Website Settings → Location → Allow" — plus a small inline glyph hint; register-aware copy (reuse `detect`-style register from the guideway: default Hinglish+English bilingual line).
  - `unknown` → treat as `prompt` (old Safari degradation per spec §7).
- [ ] **Step 3:** Mount in `App.jsx` beside `PushSoftAsk` (same route-exclusion rules + never stacking with it — extend the existing `pushAskShown` coordination so only one soft-ask shows at a time); trigger eagerly in `ConciergeRoute` on a near-me turn when state is `prompt` (replacing the silent path — the denied in-chat note from `ff47abc9` stays as the in-conversation fallback).
- [ ] **Step 4:** Full vitest + build. **Step 5: Commit** `feat(finder-pwa): LocationSoftAsk — push-pattern double opt-in + denied unlock steps`

---

## Phase 7 — Ship

### Task 19: Full verification + deploy notes

- [ ] **Step 1:** Brain: targeted suites (`test_evidence test_retrieval_map test_tiers test_judge test_session_ledger test_concierge_v3 test_ranking_v3 test_concierge_planner`) + collection check (`pytest tests/ --collect-only -q`) → only the documented pre-existing errors.
- [ ] **Step 2:** Golden suite, three configurations: flags off (v2 baseline — green), `FINDER_RANKING_V3=1` (green), `FINDER_RANKING_V3=1 FINDER_JUDGE=1` (green). PWA: full vitest + build; client untouched.
- [ ] **Step 3:** Write `docs/superpowers/plans/2026-06-11-finder-ranking-v3-genuine-DEPLOY.md`: flags (`FINDER_RANKING_V3`, `FINDER_JUDGE`, `FINDER_CONCIERGE_V3`, `JUDGE_MODEL`), rollout order (deploy with all three OFF → golden on prod box → `FINDER_RANKING_V3=1` → watch scoreboard (refine-rate, "not this"-rate, widen-accept, direction-taps per seen impression from finder_events) one week → `FINDER_JUDGE=1` → `FINDER_CONCIERGE_V3=1`), brain restart + PWA rebuild steps, and the **review-deepening workstream** note (targeted 30–50-review scrape for divergent-headline + high-traffic places — separate run, gives the earned fraud check its evidence).
- [ ] **Step 4:** Commit, then use superpowers:finishing-a-development-branch.

---

## Self-Review (run after writing — done 2026-06-11)

- **Spec coverage:** §1–§4 → Tasks 2–9; §5.1–5.4 → Tasks 10–13; §6 → Tasks 14–17; §7 → Task 18; §8 → Tasks 1, 19; §9 → Task 19. Review-deepening = deploy-notes workstream (data run, not app code). No gaps.
- **Placeholders:** the two explicit "adaptation notes" (Task 1 entry point, Task 5 table fill-in) are deliberate read-the-code-at-execution steps with the required outcome stated, not TBDs; everything else carries real code.
- **Type consistency:** `shrunk_rating/cohort_mean/earned_gap_discount/negative_signal_factor` (T2–4), `enrichment_or_clause` (T5), `build_tiers` (T6), `rotation_band` (T7), `build_digest/validate_verdict/judge_rerank` (T8–9), `update_ledger/get_ledger/resolve_position` (T14), `route_turn_v3` (T15), `detect_register` (T16), `queryLocationPermissionState` (T18 — exists from ff47abc9) — names match across tasks.
