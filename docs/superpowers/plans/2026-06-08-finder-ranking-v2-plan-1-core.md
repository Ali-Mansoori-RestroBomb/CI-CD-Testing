# Finder Ranking v2 — Plan 1: Relevance-First Scoring Core + Eval Harness

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the additive scorer with `score = match_strength × quality_modifier + situational` (relevance-first, primary-dominated), behind the `FINDER_RANKING_V2` flag, proven by an offline eval harness — so "biryani in bandra" returns a biryani place, not a cocktail bar, with no regression on working cases.

**Architecture:** New `src/services/finder/ranking/` package of **pure functions** (`match.py`, `quality.py`, `situational.py`, `score_v2.py`) reusing the battle-tested helpers already in `scoring.py` (`_bayes_rating`, `_volume_confidence`, `_recency_factor`, `_distance_factor`, `_footfall_lift`, `_first_party_lift`, festival). `score_candidates_v2` is selected by an env flag in `orchestrator.recommend`; v1 stays callable for shadow comparison. An offline harness (`scripts/eval_ranking.py` + a fixture catalog) asserts *properties* of the winner so we calibrate against evidence.

**Tech Stack:** Python 3.11, Pydantic v2, pytest. No new deps. Pure functions take a Mongo-shaped `doc: dict` + `StructuredQuery` — no DB/LLM/network, so everything is unit-testable.

**Spec:** `docs/superpowers/specs/2026-06-08-finder-ranking-v2-design.md` (§3, §7, §13, §14).

---

## File Structure

- Create `src/services/finder/ranking/__init__.py` — package exports (`score_one_v2`, `score_candidates_v2`).
- Create `src/services/finder/ranking/match.py` — `match_strength(doc, q)` + per-axis helpers (`dish_centrality`, `cuisine_fit`, `vibe_fit`, `query_food_terms`).
- Create `src/services/finder/ranking/quality.py` — `quality_modifier(doc)` ∈ [0.6, 1.4].
- Create `src/services/finder/ranking/situational.py` — `situational(doc, q, lat, lng)` (distance + festival + first-party; crowd/open are Plan 5).
- Create `src/services/finder/ranking/score_v2.py` — `score_one_v2`, `score_candidates_v2`.
- Modify `src/services/finder/orchestrator.py` — flag-select v2 in `recommend()`; relevance-aware no-match floor.
- Create `tests/fixtures/ranking_catalog.json` — small labeled fixture catalog.
- Create `tests/test_ranking_match.py`, `tests/test_ranking_quality.py`, `tests/test_ranking_situational.py`, `tests/test_ranking_score_v2.py`.
- Create `scripts/eval_ranking.py` — offline harness (fixture-based assertions) + live mode.

**Note (test env):** run pytest under the brain venv. From `sling-agentic-module/`:
`python -m pytest tests/test_ranking_match.py -v`. These tests need only `pydantic` + the repo on `PYTHONPATH` (no Mongo/Supabase/LLM/.env).

---

## Task 1: Fixture catalog + eval harness (establish the failing baseline)

**Files:**
- Create: `tests/fixtures/ranking_catalog.json`
- Create: `scripts/eval_ranking.py`
- Create: `tests/test_eval_ranking.py`

- [ ] **Step 1: Write the fixture catalog**

Create `tests/fixtures/ranking_catalog.json` — three Bandra docs in the real Mongo shape (`cuisines` top-level, `attributes.*`, `sources.google.*`, `geo.coordinates [lng,lat]`):

```json
[
  {
    "finderSlug": "biryani-specialist-bandra",
    "name": "Bismillah Biryani House",
    "area": "Bandra West",
    "cuisines": ["Biryani", "Mughlai", "North Indian restaurant"],
    "geo": {"type": "Point", "coordinates": [72.8295, 19.0596]},
    "sources": {"google": {"rating": 4.3, "reviewCount": 320, "reviewHistogram": {"1": 8, "2": 10, "3": 30, "4": 120, "5": 152}}},
    "attributes": {
      "must_try_dish": "chicken biryani",
      "signature_dishes": ["chicken biryani", "mutton biryani", "seekh kebab"],
      "genuine_love": 0.72, "price_tier": "value",
      "enrichment": {"confidence": 0.85}
    }
  },
  {
    "finderSlug": "hitchki-bkc",
    "name": "Hitchki, BKC",
    "area": "Bandra East",
    "cuisines": ["Bar", "Cocktail bar", "Event venue"],
    "geo": {"type": "Point", "coordinates": [72.8697, 19.0680]},
    "sources": {"google": {"rating": 4.4, "reviewCount": 9349, "reviewHistogram": {"1": 180, "2": 220, "3": 900, "4": 3200, "5": 4849}}},
    "attributes": {
      "must_try_dish": "loaded nachos",
      "signature_dishes": ["loaded nachos", "cocktails", "pizza", "pasta"],
      "genuine_love": 0.78, "price_tier": "premium", "bar": true,
      "enrichment": {"confidence": 0.9}
    }
  },
  {
    "finderSlug": "mysore-thatte-bandra",
    "name": "Mysore Thatte Tales",
    "area": "Bandra West",
    "cuisines": ["South Indian restaurant", "Vegetarian restaurant"],
    "geo": {"type": "Point", "coordinates": [72.8270, 19.0610]},
    "sources": {"google": {"rating": 4.5, "reviewCount": 210, "reviewHistogram": {"1": 4, "2": 6, "3": 20, "4": 80, "5": 100}}},
    "attributes": {
      "must_try_dish": "masala dosa",
      "signature_dishes": ["masala dosa", "filter coffee", "idli"],
      "genuine_love": 0.7, "price_tier": "value",
      "enrichment": {"confidence": 0.8}
    }
  }
]
```

- [ ] **Step 2: Write the harness + its test (expressing the assertions)**

Create `scripts/eval_ranking.py`:

```python
"""Offline eval harness for Finder ranking. Loads a fixture catalog, scores it
with a given scorer fn, asserts a PROPERTY of the winner per labeled case.

Usage (offline, default): python -m scripts.eval_ranking
This is the calibration loop — extend CASES as new intents land."""
import json, os
from pathlib import Path
from src.models.finder import StructuredQuery

FIXTURE = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "ranking_catalog.json"


def load_catalog() -> list[dict]:
    return json.loads(FIXTURE.read_text())


def _winner(scorer, docs: list[dict], q: StructuredQuery) -> dict:
    ranked = scorer(docs, q)
    return ranked[0] if ranked else {}


# (query StructuredQuery, predicate(winner_doc)->bool, label)
def _has_dish(d, term):
    a = d.get("attributes") or {}
    hay = " ".join([(a.get("must_try_dish") or "")] + (a.get("signature_dishes") or []) + (d.get("cuisines") or [])).lower()
    return term in hay


CASES = [
    (StructuredQuery(raw="biryani in bandra", area="bandra", signature_dish_tokens=["biryani"]),
     lambda d: _has_dish(d, "biryani"), "biryani -> a biryani place"),
    (StructuredQuery(raw="south indian in bandra", area="bandra", cuisine_tokens=["south indian"]),
     lambda d: "south indian" in " ".join(d.get("cuisines") or []).lower(), "south indian -> south indian (no regression)"),
    (StructuredQuery(raw="good place in bandra", area="bandra"),
     lambda d: bool(d), "vague -> any good place (quality decides)"),
]


def run(scorer) -> list[dict]:
    docs = load_catalog()
    out = []
    for q, pred, label in CASES:
        w = _winner(scorer, docs, q)
        out.append({"label": label, "winner": w.get("name"), "pass": bool(w) and pred(w)})
    return out


def main():
    from src.services.finder.scoring import score_candidates as v1
    scorer = (lambda docs, q: __import__("src.services.finder.ranking.score_v2", fromlist=["score_candidates_v2"]).score_candidates_v2(docs, q)) \
        if os.environ.get("FINDER_RANKING_V2") == "1" else v1
    results = run(scorer)
    p = sum(r["pass"] for r in results)
    for r in results:
        print(f"  {'PASS' if r['pass'] else 'FAIL'}  {r['label']}  -> {r['winner']}")
    print(f"\n{p}/{len(results)} passed")
    return p == len(results)


if __name__ == "__main__":
    raise SystemExit(0 if main() else 1)
```

Create `tests/test_eval_ranking.py`:

```python
from scripts.eval_ranking import load_catalog, run, CASES
from src.services.finder.scoring import score_candidates as v1


def test_fixture_loads_three_docs():
    assert len(load_catalog()) == 3


def test_v1_FAILS_the_biryani_case():
    # Baseline: today's additive scorer hands biryani to the high-volume bar.
    results = run(v1)
    biryani = next(r for r in results if r["label"].startswith("biryani"))
    assert biryani["pass"] is False  # documents the bug we are fixing
```

- [ ] **Step 3: Run to verify the baseline (v1 fails biryani)**

Run: `cd sling-agentic-module && python -m pytest tests/test_eval_ranking.py -v`
Expected: both tests PASS — `test_v1_FAILS_the_biryani_case` confirms v1 hands biryani to Hitchki (the bug), and the loader works.

- [ ] **Step 4: Commit**

```bash
git add tests/fixtures/ranking_catalog.json scripts/eval_ranking.py tests/test_eval_ranking.py
git commit -m "test(finder): ranking eval harness + fixture catalog; baseline shows v1 biryani bug"
```

---

## Task 2: `match.py` — graded, primary-dominated relevance

**Files:**
- Create: `src/services/finder/ranking/__init__.py`
- Create: `src/services/finder/ranking/match.py`
- Test: `tests/test_ranking_match.py`

- [ ] **Step 1: Write the failing tests**

Create `tests/test_ranking_match.py`:

```python
import json
from pathlib import Path
from src.models.finder import StructuredQuery
from src.services.finder.ranking.match import dish_centrality, match_strength

CAT = {d["finderSlug"]: d for d in json.loads(
    (Path(__file__).resolve().parent / "fixtures" / "ranking_catalog.json").read_text())}


def test_dish_centrality_must_try_is_one():
    # "biryani" vs must_try_dish "chicken biryani" → substring → 1.0
    assert dish_centrality(CAT["biryani-specialist-bandra"], {"biryani"}) == 1.0


def test_dish_centrality_signature_is_point_eight():
    # bar lists "pizza" in signature_dishes (not must_try) → 0.8 for a pizza ask
    assert dish_centrality(CAT["hitchki-bkc"], {"pizza"}) == 0.8


def test_dish_centrality_miss_is_zero():
    assert dish_centrality(CAT["hitchki-bkc"], {"biryani"}) == 0.0


def test_match_strength_specialist_beats_bar_on_biryani():
    q = StructuredQuery(raw="biryani in bandra", area="bandra", signature_dish_tokens=["biryani"])
    assert match_strength(CAT["biryani-specialist-bandra"], q) >= 0.9
    assert match_strength(CAT["hitchki-bkc"], q) <= 0.2


def test_match_strength_vague_is_one_for_all():
    q = StructuredQuery(raw="good place in bandra", area="bandra")  # no food/vibe intent
    assert match_strength(CAT["hitchki-bkc"], q) == 1.0
    assert match_strength(CAT["biryani-specialist-bandra"], q) == 1.0


def test_match_strength_reads_raw_when_parser_missed_the_dish():
    # parser left signature_dish_tokens empty, but the raw text says biryani
    q = StructuredQuery(raw="best biryani in bandra", area="bandra")
    assert match_strength(CAT["biryani-specialist-bandra"], q) >= 0.9
    assert match_strength(CAT["hitchki-bkc"], q) <= 0.2
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd sling-agentic-module && python -m pytest tests/test_ranking_match.py -v`
Expected: FAIL — `ModuleNotFoundError: src.services.finder.ranking.match`.

- [ ] **Step 3: Write the implementation**

Create `src/services/finder/ranking/__init__.py`:

```python
"""Finder ranking v2 — relevance-first scoring core.
score = match_strength(doc,q) [0,1] × quality_modifier(doc) [0.6,1.4] + situational(doc,q,loc).
Pure functions; reuse the helpers in services/finder/scoring.py."""
```

Create `src/services/finder/ranking/match.py`:

```python
"""match_strength — graded, primary-dominated relevance in [0,1].

score combine rule (spec §7.1):
    match_strength = primary_match × (0.5 + 0.5 · secondary_match)
- primary_match = the dominant ask (dish/cuisine for food queries; vibe for
  experiential). It is THE gate — low primary ⇒ low match no matter the rest.
- secondary_match = weighted avg of the other active soft axes (∈[0,1]).
- Vague query (no primary axis) ⇒ primary_match = 1.0 for all ⇒ quality decides.

Robustness: dish/cuisine relevance reads BOTH the structured tokens AND salient
words from q.raw, so a parser gap ('biryani' not extracted) can't silently
bypass relevance the way the v1 binary gate did.
"""
import re
from src.models.finder import StructuredQuery

# words that are never a food/cuisine signal — drop them from raw-term mining
_STOP = {
    "in", "at", "near", "me", "best", "good", "a", "the", "some", "for", "with",
    "and", "or", "of", "to", "place", "places", "spot", "spots", "restaurant",
    "restaurants", "food", "eat", "want", "looking", "show", "find", "around",
    "open", "now", "tonight", "today", "nearby", "cheap", "under", "rs",
}
# minimal dish→cuisine inference for the 0.4 tier (extended in the parser plan)
_DISH_CUISINE = {
    "biryani": "biryani", "dosa": "south indian", "idli": "south indian",
    "pizza": "italian", "pasta": "italian", "noodles": "chinese",
    "momos": "tibetan", "kebab": "mughlai", "thali": "north indian",
}


def query_food_terms(q: StructuredQuery) -> set[str]:
    """All food/cuisine relevance terms: structured tokens ∪ salient raw words."""
    terms = {t.lower() for t in (q.signature_dish_tokens or []) if t}
    terms |= {t.lower() for t in (q.cuisine_tokens or []) if t}
    if q.specialty_cuisine_token:
        terms.add(q.specialty_cuisine_token.lower())
    area = (q.area or "").lower()
    for w in re.findall(r"[a-z]+", (q.raw or "").lower()):
        if len(w) >= 3 and w not in _STOP and w not in area:
            terms.add(w)
    return terms


def _doc_dish_text(doc: dict) -> tuple[str, list[str], str]:
    a = doc.get("attributes") or {}
    must = (a.get("must_try_dish") or "").lower()
    sigs = [str(s).lower() for s in (a.get("signature_dishes") or [])]
    cuis = " ".join(str(c) for c in (doc.get("cuisines") or [])).lower()
    return must, sigs, cuis


def _fuzzy(term: str, target: str) -> bool:
    """Substring either direction so 'biryani' matches 'chicken biryani'."""
    return bool(term) and bool(target) and (term in target or target in term)


def dish_centrality(doc: dict, terms: set[str]) -> float:
    """How central the asked dish/cuisine is to this place, in {0, .4, .6, .8, 1}.
    Graded: must_try → 1.0 · signature_dishes → 0.8 · name/cuisine text → 0.6 ·
    cuisine-implies-dish → 0.4 · else 0. Max over all query terms."""
    if not terms:
        return 0.0
    must, sigs, cuis = _doc_dish_text(doc)
    name = (doc.get("name") or "").lower()
    best = 0.0
    for t in terms:
        if _fuzzy(t, must):
            return 1.0
        if any(_fuzzy(t, s) for s in sigs):
            best = max(best, 0.8)
        elif t in name or t in cuis:
            best = max(best, 0.6)
        elif _DISH_CUISINE.get(t) and _DISH_CUISINE[t] in cuis:
            best = max(best, 0.4)
    return best


def _vibe_fit(doc: dict, q: StructuredQuery) -> float:
    """Coarse experiential fit in [0,1] for date/celebration/quiet intents.
    Full occasion math lands in Plan 5; this keeps vibe queries non-vague."""
    a = doc.get("attributes") or {}
    if q.occasion in ("date", "solo", "celebration"):
        amb = {x.lower() for x in (a.get("ambience") or [])}
        serves = {x.lower() for x in (a.get("serves_as") or [])}
        if serves & {"fine_dining", "date_night", "special_occasion"}:
            return 1.0
        if amb & {"romantic", "cozy", "classy", "quiet", "intimate"}:
            return 0.7
        return 0.3
    return 0.0


def _secondary_match(doc: dict, q: StructuredQuery) -> float:
    """Weighted avg of active SOFT axes in [0,1]; 1.0 (neutral) when none active."""
    a = doc.get("attributes") or {}
    parts: list[float] = []
    if q.price_intent:
        tier = a.get("price_tier")
        if q.price_intent == "cheap":
            parts.append({"value": 1.0, "mid": 0.6, "premium": 0.2, "luxury": 0.0}.get(tier, 0.5))
        else:
            parts.append({"luxury": 1.0, "premium": 0.8, "mid": 0.3, "value": 0.1}.get(tier, 0.5))
    if not parts:
        return 1.0
    return sum(parts) / len(parts)


def match_strength(doc: dict, q: StructuredQuery) -> float:
    """Relevance in [0,1], primary-dominated. See module docstring."""
    food_terms = query_food_terms(q)
    has_food = bool(q.signature_dish_tokens or q.cuisine_tokens or q.specialty_cuisine_token) \
        or bool(food_terms - set())  # raw salient words count as food intent too
    vibe = _vibe_fit(doc, q)
    has_vibe = q.occasion in ("date", "solo", "celebration")

    if has_food:
        primary = dish_centrality(doc, food_terms)
    elif has_vibe:
        primary = vibe
    else:
        primary = 1.0  # vague → no gate; quality + diversity decide

    secondary = _secondary_match(doc, q)
    return primary * (0.5 + 0.5 * secondary)
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd sling-agentic-module && python -m pytest tests/test_ranking_match.py -v`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/ranking/__init__.py src/services/finder/ranking/match.py tests/test_ranking_match.py
git commit -m "feat(finder): ranking v2 match_strength — graded, primary-dominated relevance"
```

---

## Task 3: `quality.py` — bounded quality modifier [0.6, 1.4]

**Files:**
- Create: `src/services/finder/ranking/quality.py`
- Test: `tests/test_ranking_quality.py`

- [ ] **Step 1: Write the failing tests**

Create `tests/test_ranking_quality.py`:

```python
import json
from pathlib import Path
from src.services.finder.ranking.quality import quality_modifier

CAT = {d["finderSlug"]: d for d in json.loads(
    (Path(__file__).resolve().parent / "fixtures" / "ranking_catalog.json").read_text())}


def test_modifier_is_bounded():
    for d in CAT.values():
        m = quality_modifier(d)
        assert 0.6 <= m <= 1.4


def test_high_volume_loved_place_is_high():
    # Hitchki: 9349 reviews, love .78, rating 4.4 → near the top of the band
    assert quality_modifier(CAT["hitchki-bkc"]) >= 1.2


def test_modifier_cannot_make_a_bar_beat_a_specialist_on_relevance():
    # Even Hitchki's max ~1.4 can't rescue match 0.15: 0.15*1.4=0.21 < 1.0*1.1
    assert 0.15 * quality_modifier(CAT["hitchki-bkc"]) < 1.0 * quality_modifier(CAT["biryani-specialist-bandra"])
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd sling-agentic-module && python -m pytest tests/test_ranking_quality.py -v`
Expected: FAIL — `ModuleNotFoundError: ...ranking.quality`.

- [ ] **Step 3: Write the implementation**

Create `src/services/finder/ranking/quality.py`:

```python
"""quality_modifier(doc) → bounded multiplier in [0.6, 1.4].

A normalized quality score (genuine_love · bayes · cross-source · recency, with
fraud guards pulling down) mapped linearly to [0.6, 1.4]. BOUNDED so quality can
reorder similar-relevance places but never manufacture relevance (spec §7.2).
Reuses the proven helpers in scoring.py — single source of truth for the math."""
from src.services.finder.scoring import (
    _bayes_rating, _volume_confidence, _recency_factor,
    _count_sources_with_data, _distribution_penalty, _gap_discount,
)

Q_MIN, Q_MAX = 0.6, 1.4


def quality_norm(doc: dict) -> float:
    """Composite public-quality in [0,1]."""
    a = doc.get("attributes") or {}
    sources = doc.get("sources") or {}
    g = sources.get("google") or {}
    count = g.get("reviewCount") or 0

    love = float(a.get("genuine_love") or 0.0) * _volume_confidence(count)   # 0..1
    bayes = _bayes_rating(g.get("rating"), count)                            # 0..1
    cross = min(_count_sources_with_data(sources), 3) / 3.0                  # 0..1
    rec = (_recency_factor(sources) - 0.5) / 0.5                             # 0..1

    score = 0.45 * love + 0.30 * bayes + 0.15 * cross + 0.10 * rec
    score -= 0.30 * _distribution_penalty(doc) + 0.20 * _gap_discount(a, sources)
    return max(0.0, min(1.0, score))


def quality_modifier(doc: dict) -> float:
    return Q_MIN + (Q_MAX - Q_MIN) * quality_norm(doc)
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd sling-agentic-module && python -m pytest tests/test_ranking_quality.py -v`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/ranking/quality.py tests/test_ranking_quality.py
git commit -m "feat(finder): ranking v2 quality_modifier — bounded [0.6,1.4] multiplier"
```

---

## Task 4: `situational.py` — additive, bounded location/time signals

**Files:**
- Create: `src/services/finder/ranking/situational.py`
- Test: `tests/test_ranking_situational.py`

- [ ] **Step 1: Write the failing tests**

Create `tests/test_ranking_situational.py`:

```python
import json
from pathlib import Path
from src.models.finder import StructuredQuery
from src.services.finder.ranking.situational import situational

CAT = {d["finderSlug"]: d for d in json.loads(
    (Path(__file__).resolve().parent / "fixtures" / "ranking_catalog.json").read_text())}


def test_no_location_is_zero():
    q = StructuredQuery(raw="biryani in bandra", area="bandra")
    assert situational(CAT["biryani-specialist-bandra"], q, None, None) == 0.0


def test_within_1km_gets_near_boost_when_area_less():
    q = StructuredQuery(raw="biryani near me")  # area-less → distance applies
    # user exactly at the specialist's coords → < 1km → +1.0 near boost
    val = situational(CAT["biryani-specialist-bandra"], q, 19.0596, 72.8295)
    assert val >= 1.0


def test_area_named_query_has_no_distance_penalty():
    q = StructuredQuery(raw="biryani in bandra", area="bandra")
    # far doc but area was named → no negative situational
    val = situational(CAT["biryani-specialist-bandra"], q, 19.30, 72.85)
    assert val >= 0.0
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd sling-agentic-module && python -m pytest tests/test_ranking_situational.py -v`
Expected: FAIL — `ModuleNotFoundError: ...ranking.situational`.

- [ ] **Step 3: Write the implementation**

Create `src/services/finder/ranking/situational.py`:

```python
"""situational(doc, q, lat, lng) — additive, ungated, BOUNDED reasons to surface
a place regardless of cuisine fit: proximity, festival, first-party lift.
(crowd / open-now land in Plan 5.) Reuses scoring.py helpers. Spec §7.3."""
from src.models.finder import StructuredQuery
from src.services.finder.scoring import _distance_factor, _first_party_lift
from src.services.finder.calendar import current_festival, festival_boost_for_doc

SITUATIONAL_CAP = 4.0  # keep situational a nudge, never a dominator


def situational(doc: dict, q: StructuredQuery, lat: float | None, lng: float | None) -> float:
    a = doc.get("attributes") or {}

    dist, _km = _distance_factor(doc, lat, lng)
    if q.area and dist < 0:          # user named the area → don't penalise distance
        dist = 0.0

    festival_key = q.festival_token or current_festival()
    fest = festival_boost_for_doc(festival_key, a)

    fp = _first_party_lift(doc.get("finderSlug") or "")

    total = dist + fest + fp
    return max(-SITUATIONAL_CAP, min(SITUATIONAL_CAP, total))
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd sling-agentic-module && python -m pytest tests/test_ranking_situational.py -v`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add src/services/finder/ranking/situational.py tests/test_ranking_situational.py
git commit -m "feat(finder): ranking v2 situational — bounded distance/festival/first-party"
```

---

## Task 5: `score_v2.py` — compose the law + sort

**Files:**
- Create: `src/services/finder/ranking/score_v2.py`
- Modify: `src/services/finder/ranking/__init__.py` (export)
- Test: `tests/test_ranking_score_v2.py`

- [ ] **Step 1: Write the failing tests**

Create `tests/test_ranking_score_v2.py`:

```python
import json
from pathlib import Path
from src.models.finder import StructuredQuery
from src.services.finder.ranking.score_v2 import score_one_v2, score_candidates_v2

CAT = json.loads((Path(__file__).resolve().parent / "fixtures" / "ranking_catalog.json").read_text())
BY = {d["finderSlug"]: d for d in CAT}


def test_score_one_shape():
    q = StructuredQuery(raw="biryani in bandra", area="bandra", signature_dish_tokens=["biryani"])
    s = score_one_v2(BY["biryani-specialist-bandra"], q)
    assert {"score", "match_strength", "quality_modifier", "situational"} <= set(s["_v2"].keys())


def test_biryani_winner_is_the_specialist_not_the_bar():
    q = StructuredQuery(raw="best biryani in bandra", area="bandra", signature_dish_tokens=["biryani"])
    ranked = score_candidates_v2(CAT, q)
    assert ranked[0]["finderSlug"] == "biryani-specialist-bandra"


def test_south_indian_no_regression():
    q = StructuredQuery(raw="south indian in bandra", area="bandra", cuisine_tokens=["south indian"])
    ranked = score_candidates_v2(CAT, q)
    assert ranked[0]["finderSlug"] == "mysore-thatte-bandra"


def test_vague_lets_quality_decide():
    q = StructuredQuery(raw="good place in bandra", area="bandra")
    ranked = score_candidates_v2(CAT, q)
    # all match_strength == 1.0 → highest quality_modifier wins (Hitchki: 9k reviews)
    assert ranked[0]["finderSlug"] == "hitchki-bkc"
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd sling-agentic-module && python -m pytest tests/test_ranking_score_v2.py -v`
Expected: FAIL — `ModuleNotFoundError: ...ranking.score_v2`.

- [ ] **Step 3: Write the implementation**

Create `src/services/finder/ranking/score_v2.py`:

```python
"""score_v2 — compose the v2 law and rank.
    score = match_strength × quality_modifier + situational
Returns the same doc dict augmented with `_score` (compat with the v1 consumer
in orchestrator: it reads d["_score"]["score"] and d["_score"]["breakdown"])."""
from src.models.finder import StructuredQuery
from src.services.finder.ranking.match import match_strength
from src.services.finder.ranking.quality import quality_modifier
from src.services.finder.ranking.situational import situational


def score_one_v2(doc: dict, q: StructuredQuery,
                 user_lat: float | None = None, user_lng: float | None = None) -> dict:
    ms = match_strength(doc, q)
    qm = quality_modifier(doc)
    sit = situational(doc, q, user_lat, user_lng)
    score = ms * qm + sit
    v2 = {"score": score, "match_strength": ms, "quality_modifier": qm, "situational": sit}
    # Mirror the v1 _score contract so orchestrator/_to_out/derive_confidence work
    # unchanged. `breakdown` carries match_strength so the no-match floor can read it.
    return {
        "score": score,
        "match_strength": ms,
        "relevance_factor": ms,            # alias used by derive_confidence
        "distance_factor": sit,
        "breakdown": {"match_strength": ms, "quality_modifier": qm, "situational": sit},
        "_v2": v2,
    }


def score_candidates_v2(docs: list[dict], q: StructuredQuery,
                        user_lat: float | None = None, user_lng: float | None = None) -> list[dict]:
    enriched = [{**d, "_score": score_one_v2(d, q, user_lat, user_lng)} for d in docs]
    enriched.sort(key=lambda d: d["_score"]["score"], reverse=True)
    return enriched
```

Append to `src/services/finder/ranking/__init__.py`:

```python
from src.services.finder.ranking.score_v2 import score_one_v2, score_candidates_v2  # noqa: E402,F401
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd sling-agentic-module && python -m pytest tests/test_ranking_score_v2.py -v`
Expected: PASS (4 tests) — biryani→specialist, south-indian no regression, vague→quality.

- [ ] **Step 5: Run the eval harness against v2**

Run: `cd sling-agentic-module && FINDER_RANKING_V2=1 python -m scripts.eval_ranking`
Expected: `3/3 passed` (biryani→specialist, south-indian no regression, vague→a good place).

- [ ] **Step 6: Commit**

```bash
git add src/services/finder/ranking/score_v2.py src/services/finder/ranking/__init__.py tests/test_ranking_score_v2.py
git commit -m "feat(finder): ranking v2 score_v2 — biryani->specialist, no south-indian regression"
```

---

## Task 6: Wire the flag into `orchestrator.recommend` + relevance-aware no-match

**Files:**
- Modify: `src/services/finder/orchestrator.py` (the `score_candidates(...)` call at ~line 1103; add the floor after ranking)
- Test: `tests/test_ranking_orchestrator_flag.py`

- [ ] **Step 1: Write the failing test**

Create `tests/test_ranking_orchestrator_flag.py`:

```python
import importlib, os
from src.models.finder import StructuredQuery


def test_pick_scorer_returns_v2_when_flag_set(monkeypatch):
    monkeypatch.setenv("FINDER_RANKING_V2", "1")
    orch = importlib.import_module("src.services.finder.orchestrator")
    scorer = orch._pick_scorer()
    from src.services.finder.ranking.score_v2 import score_candidates_v2
    assert scorer is score_candidates_v2


def test_pick_scorer_defaults_to_v1(monkeypatch):
    monkeypatch.delenv("FINDER_RANKING_V2", raising=False)
    orch = importlib.import_module("src.services.finder.orchestrator")
    from src.services.finder.scoring import score_candidates as v1
    assert orch._pick_scorer() is v1
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd sling-agentic-module && python -m pytest tests/test_ranking_orchestrator_flag.py -v`
Expected: FAIL — `AttributeError: module ... has no attribute '_pick_scorer'`.

- [ ] **Step 3: Add the selector + use it**

In `src/services/finder/orchestrator.py`, near the top (after the existing `from ...scoring import ... score_candidates ...` block around line 35), add:

```python
import os as _os

def _pick_scorer():
    """Flag-select the ranking core. v1 stays default; FINDER_RANKING_V2=1 → v2."""
    if _os.environ.get("FINDER_RANKING_V2") == "1":
        from src.services.finder.ranking.score_v2 import score_candidates_v2
        return score_candidates_v2
    return score_candidates
```

Then change the existing scoring call (currently `ranked = score_candidates(` at ~line 1103) to:

```python
    ranked = _pick_scorer()(
```

(Leave the existing arguments — `candidates, q, user_lat=..., user_lng=...` — unchanged; `score_candidates_v2` accepts the same positional + keyword signature.)

- [ ] **Step 4: Run to verify it passes**

Run: `cd sling-agentic-module && python -m pytest tests/test_ranking_orchestrator_flag.py -v`
Expected: PASS (2 tests).

- [ ] **Step 5: Add the relevance-aware no-match floor (v2 only)**

In `orchestrator.recommend`, immediately AFTER `ranked = _pick_scorer()(...)` and the existing top-pick selection, add a guard that turns a food query with no relevant survivor into an honest no-match. Find the block that picks `pick = ranked[0]` / checks `has_acceptable_match`, and add before it:

```python
    # v2 relevance floor: a food query whose best survivor barely matches the
    # asked dish/cuisine is an honest no_match, not a confident wrong answer.
    if _os.environ.get("FINDER_RANKING_V2") == "1" and ranked:
        top = ranked[0]["_score"]
        is_food = bool(q.signature_dish_tokens or q.cuisine_tokens or q.specialty_cuisine_token)
        if is_food and top.get("match_strength", 1.0) < 0.30:
            return _no_match_response(q, rec_id, alternatives=[
                _to_out(d) for d in ranked[:3]
            ], relaxed=relaxed_steps)
```

- [ ] **Step 6: Add the no-match floor test**

Append to `tests/test_ranking_orchestrator_flag.py`:

```python
def test_v2_score_dict_exposes_match_strength_for_floor():
    from src.services.finder.ranking.score_v2 import score_one_v2
    from src.models.finder import StructuredQuery
    s = score_one_v2({"finderSlug": "x", "name": "X", "cuisines": ["Bar"], "attributes": {}},
                     StructuredQuery(raw="biryani", signature_dish_tokens=["biryani"]))
    assert s["match_strength"] == 0.0  # a bar with no biryani → floor will fire
```

- [ ] **Step 7: Run the full ranking test suite**

Run: `cd sling-agentic-module && python -m pytest tests/test_ranking_match.py tests/test_ranking_quality.py tests/test_ranking_situational.py tests/test_ranking_score_v2.py tests/test_ranking_orchestrator_flag.py tests/test_eval_ranking.py -v`
Expected: ALL PASS.

- [ ] **Step 8: Commit**

```bash
git add src/services/finder/orchestrator.py tests/test_ranking_orchestrator_flag.py
git commit -m "feat(finder): flag-select ranking v2 in orchestrator + relevance-aware no_match floor"
```

---

## Task 7: Live shadow check + extend the smoke harness

**Files:**
- Modify: `scripts/eval_ranking.py` (add `--live` mode reusing the smoke HTTP path)

- [ ] **Step 1: Add live mode to the harness**

Append to `scripts/eval_ranking.py`:

```python
def run_live(base="http://127.0.0.1:8080/finder/recommend"):
    """Hit a running brain and check the same property assertions against the
    REAL Bandra catalog. Run the brain with FINDER_RANKING_V2=1 to test v2."""
    import json as _j, urllib.request as _u
    checks = [
        ("best biryani in bandra", lambda p: _has_dish(p, "biryani")),
        ("south indian in bandra", lambda p: "south indian" in " ".join(p.get("cuisines") or []).lower()),
    ]
    out = []
    for q, pred in checks:
        body = _j.dumps({"rawQuery": q, "context": {"lat": 19.0596, "lng": 72.8295}}).encode()
        req = _u.Request(base, data=body, method="POST",
                         headers={"Content-Type": "application/json", "x-finder-device-id": "eval-live"})
        with _u.urlopen(req, timeout=40) as r:
            d = _j.loads(r.read())
        p = d.get("pick") or {}
        out.append({"q": q, "winner": p.get("name"), "pass": bool(p) and pred(p)})
    for r in out:
        print(f"  {'PASS' if r['pass'] else 'FAIL'}  {r['q']}  -> {r['winner']}")
    return out
```

(Add a `--live` branch in `main()`: `if "--live" in sys.argv: run_live(); return`. Import `sys` at top.)

- [ ] **Step 2: Run the brain with v2 and check live (manual gate)**

Run (two terminals):
```bash
# terminal 1 — brain with v2 on
cd sling-agentic-module && FINDER_RANKING_V2=1 ENABLE_CRON=false \
  python -m uvicorn src.app:app --host 127.0.0.1 --port 8080
# terminal 2 — live eval
cd sling-agentic-module && python -m scripts.eval_ranking --live
```
Expected: `PASS  best biryani in bandra -> <a biryani place>` and `PASS  south indian in bandra -> <a south indian place>`. (This is the real-catalog confirmation of the fixture-level fix.)

- [ ] **Step 3: Commit**

```bash
git add scripts/eval_ranking.py
git commit -m "test(finder): live mode for the ranking eval harness (real-catalog shadow check)"
```

---

## Self-Review (completed)

- **Spec coverage (Plan 1 scope):** §3 scoring law ✓ (Task 5), §7.1 match_strength primary×secondary ✓ (Task 2), §7.2 bounded quality ✓ (Task 3), §7.3 situational ✓ (Task 4), §7.5 no-match floor ✓ (Task 6), §13 eval harness ✓ (Task 1/7), §14 flag + shadow ✓ (Task 6/7). Out of Plan-1 scope (later plans, noted in spec): Atlas retrieval (Plan 2), dietary/allergen/fitness gates (Plan 3), diverse slate + chips (Plan 4), crowd/silence/food+drink/crawls (Plan 5), conversation (Plan 6).
- **Placeholder scan:** none — every step has runnable code/commands.
- **Type/name consistency:** `match_strength`, `quality_modifier`, `situational`, `score_one_v2`/`score_candidates_v2`, `_pick_scorer`, `query_food_terms`, `dish_centrality` used consistently across tasks; `score_candidates_v2` keeps the v1 `(docs, q, user_lat=, user_lng=)` signature and the `d["_score"]["score"]` contract the orchestrator consumes.
- **Known follow-ups (deliberately deferred):** percentile-normalized quality (Plan 1 uses fixed-scale weights — calibrate later); the full multilingual/dish parser (Plan 1 reads raw salient terms as a safety net; the proper parser is Plan 2/3); `_DISH_CUISINE` is a 9-entry stub (extended in the parser plan).

---

## Execution Notes (2026-06-08, subagent-driven)

Built on `feat/finder-ranking-v2`. Commits: `749d790` (harness), `7cf29d1` (match), `5ae080e` (quality), `df8d0de` (situational), `c6fdd7c` (score_v2), `890dba3` (orchestrator), `be2c72d` (live mode). **Full ranking suite 23/23 green; offline harness 3/3** (biryani→Bismillah, south-indian→Mysore, vague→Hitchki).

Three corrections vs. the task text above — all surfaced by the eval-harness-first approach:
1. **Task 2 — added `cuisine_fit`.** Raw-term mining let the fragment "indian" match a North-Indian (biryani) place for a "south indian" query, tying it with the real South-Indian place (quality then mis-picked). Fix: a full-token `cuisine_fit(doc,q)` (matches the WHOLE cuisine token) with `primary = max(dish_centrality, cuisine_fit)`; +2 no-leak regression tests. South-indian now lands Mysore 1.000 vs biryani place 0.600.
2. **Task 3 — fixture-robust quality threshold.** `test_high_volume_loved_place_is_high` asserted `>= 1.2`, unreachable for a single-source fixture doc (max ≈1.09 with cross-source 1/3 + no recency). Changed to `>= 1.0` AND `> qm(smaller place)` — same intent, robust.
3. **Task 6 — no-match floor logs its own recId.** `rec_id` is only bound inside the `if not docs:` branch (which returns), so it is unbound at the floor; the floor now calls `_log_recommendation(...)` first (matching every other no_match path) before `_no_match_response`. v1 path stays behavior-identical when the flag is unset.
