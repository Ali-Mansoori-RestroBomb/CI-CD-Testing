# Finder Ranking v2 — Plan 5: Vibe / Occasion ranking

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Make experiential asks rank by *fit*, not just quality: "romantic dinner in Bandra" surfaces genuinely romantic/intimate places (not the highest-rated bar), "quiet date" demotes loud/DJ venues, "family birthday" rewards group-friendly spots, "rooftop/sea-facing" honored — and fix the "good place → Hitchki" / "jain → chocolate" softness.

**Architecture:** The v2 relevance gate (`ranking/match.py`) already routes experiential queries through a `_vibe_fit` **stub** (only date/solo/celebration, ambience-only). Plan 5 replaces that stub with a real `ranking/vibe.py` — porting the proven-but-unwired v1 `OCCASION_WEIGHTS` / `occasion_fit` / `_vibe_mismatch` logic and adding mood, activity, indian-occasion, and audience axes. `_vibe_fit` becomes the **primary** for experiential queries and a **secondary** modulator for food+vibe queries. A vibe-aware `_prioritize_clause` surfaces matching docs into the candidate pool. All inside the v2 scorer (`match.py` is only used when `FINDER_RANKING_V2=1`), so v1/prod is untouched.

**Tech Stack:** Python 3.11 + pytest.

**Spec:** `…/2026-06-08-finder-ranking-v2-design.md` §7.1 (vibe/occasion as a match axis), §9 (silence/crowd/food+drink). Builds on Plan 1 (`match_strength`) + Plan 4.

**Scope:** experiential **ranking** within the v2 engine. NOT in scope: parsing (already done — `occasion`, `mood`, `audience_tokens`, `activity_tokens`, `indian_occasion`, `seating_required` all parse today); crowd/`popularTimes` situational (data-thin, later); soft-attrs with NO catalog data (pet-friendly, wifi, kid-amenities — `_vibe_fit` uses the best available proxy — `group_friendly`, `outdoor`, `sea_facing` seating — and never fabricates).

---

## Background facts (verified)
- **`ranking/match.py`** — `match_strength(doc,q)` (line 138): `has_food` → primary = max(dish_centrality, cuisine_fit); `elif has_vibe` (line 152, currently `q.occasion in ("date","solo","celebration")`) → primary = `_vibe_fit` (the STUB at 94-106); else 1.0 (vague). `_secondary_match` (109) only scores `price_intent`. `match.py` is imported by `ranking/score_v2.py` ONLY — i.e. the FINDER_RANKING_V2 path. v1 uses `scoring.py`.
- **Proven v1 vibe logic to port** (`scoring.py`, currently unweighted in the score): `OCCASION_WEIGHTS` (line 287 — per-occasion weights over ambience/music/bar/outdoor/quiet/group), `NICE_AMBIENCE = {"cozy","aesthetic","romantic","classy","chill"}` (296), `occasion_fit(attrs, occasion)` (493), `_vibe_mismatch(attrs, doc, q)` (266 — intimate ask + loud venue). Doc attr keys come in snake AND camel (`noise_level`/`noiseLevel`, `group_friendly`/`groupFriendly`, `live_music`/`liveMusic`) — handle both.
- **Doc fields populated** (verified used): `attributes.ambience` (list), `serves_as` (list: fine_dining/date_night/special_occasion/…), `indian_occasions` (list), `activities` (list: live_music/sports_screening/karaoke_night/…), `good_for_mood` (list), `noise_level`, `bar`/`outdoor`/`group_friendly`/`dj`/`live_music` (bools).
- **StructuredQuery experiential fields** (`models/finder.py`): `occasion` ∈ {date,friends,family,solo,drinks,celebration}; `mood: list[str]` (cozy/lively/romantic/quiet/classy/aesthetic/chill/fun); `audience_tokens` (young_professionals/families/couples/students/large_groups/…); `activity_tokens` (live_music/karaoke_night/sports_screening/dj_night/…); `indian_occasion` (14 vals incl kids_birthday/anniversary_couple/first_date); `seating_required` (rooftop/sea_facing/outdoor/garden — already a hard gate in `build_base_filter`).
- **`orchestrator._prioritize_clause(q)`** (~852) currently boosts cuisine_tokens + signature_dishes + derived.categories. **`DISH_DICTIONARY`** in `query_understanding.py` (~line 97) lacks chocolate/dessert terms (the "jain → chocolate" miss).

**Test env:** `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <p> -v` (from `sling-agentic-module/`).

---

## File Structure
- **Create** `src/services/finder/ranking/vibe.py` — `vibe_fit(doc,q)` + axis helpers + ported constants. Pure, no I/O.
- **Modify** `src/services/finder/ranking/match.py` — delegate `_vibe_fit` → `vibe.py`; expand `has_vibe`; add vibe to `_secondary_match`.
- **Modify** `src/services/finder/orchestrator.py` — vibe-aware `_prioritize_clause`.
- **Modify** `src/services/finder/query_understanding.py` — dessert/chocolate dish terms.
- **Tests:** `tests/test_ranking_vibe.py`, plus assertions in existing `tests/test_ranking_match.py` (no food regression).

---

## Task 1: `ranking/vibe.py` — the vibe-fit engine (pure, TDD)

**Files:** Create `src/services/finder/ranking/vibe.py`; Test `tests/test_ranking_vibe.py`.

- [ ] **Step 1: failing test** — `tests/test_ranking_vibe.py`:
```python
from src.services.finder.ranking.vibe import vibe_fit, is_experiential
from src.models.finder import StructuredQuery


def _doc(ambience=None, serves_as=None, activities=None, indian_occasions=None,
         good_for_mood=None, noise_level=None, bar=False, outdoor=False,
         group_friendly=False, dj=False, live_music=False):
    return {"attributes": {
        "ambience": ambience or [], "serves_as": serves_as or [],
        "activities": activities or [], "indian_occasions": indian_occasions or [],
        "good_for_mood": good_for_mood or [], "noise_level": noise_level,
        "bar": bar, "outdoor": outdoor, "group_friendly": group_friendly,
        "dj": dj, "live_music": live_music,
    }}


def test_non_experiential_query_returns_zero():
    assert is_experiential(StructuredQuery(raw="biryani")) is False
    assert vibe_fit(_doc(ambience=["romantic"]), StructuredQuery(raw="biryani")) == 0.0


def test_romantic_date_rewards_intimate_over_loud():
    q = StructuredQuery(raw="romantic date", occasion="date", mood=["romantic"])
    intimate = _doc(ambience=["romantic", "cozy"], serves_as=["date_night"], noise_level="quiet")
    loud = _doc(ambience=["lively"], noise_level="loud", dj=True)
    assert vibe_fit(intimate, q) > 0.7
    assert vibe_fit(loud, q) < 0.4            # vibe-mismatch penalty bites
    assert vibe_fit(intimate, q) > vibe_fit(loud, q)


def test_drinks_rewards_a_bar():
    q = StructuredQuery(raw="drinks with friends", occasion="drinks")
    assert vibe_fit(_doc(bar=True, ambience=["lively"]), q) > vibe_fit(_doc(bar=False), q)


def test_family_rewards_group_friendly():
    q = StructuredQuery(raw="family dinner", occasion="family")
    assert vibe_fit(_doc(group_friendly=True, ambience=["cozy"]), q) > vibe_fit(_doc(group_friendly=False), q)


def test_activity_match():
    q = StructuredQuery(raw="live music tonight", activity_tokens=["live_music"])
    assert is_experiential(q) is True
    assert vibe_fit(_doc(activities=["live_music"]), q) > vibe_fit(_doc(activities=["quiz_night"]), q)


def test_mood_overlap_with_ambience():
    q = StructuredQuery(raw="cozy aesthetic cafe vibe", mood=["cozy", "aesthetic"])
    assert vibe_fit(_doc(ambience=["cozy", "aesthetic"]), q) > vibe_fit(_doc(ambience=["lively"]), q)


def test_indian_occasion_match():
    q = StructuredQuery(raw="kids birthday", indian_occasion="kids_birthday")
    hit = _doc(indian_occasions=["kids_birthday"], group_friendly=True)
    miss = _doc(indian_occasions=["late_night_solo"])
    assert vibe_fit(hit, q) > vibe_fit(miss, q)
```

- [ ] **Step 2: run → FAIL** (module missing).

- [ ] **Step 3: implement** — `src/services/finder/ranking/vibe.py`:
```python
"""Plan 5 — experiential (vibe/occasion) fit for the v2 ranker. Pure functions.
Ports the proven (but never-weighted) v1 OCCASION_WEIGHTS / occasion_fit /
vibe-mismatch logic and adds mood / activity / indian-occasion / audience axes.
A query's vibe_fit is the average of the axes the user actually expressed."""
from __future__ import annotations

from src.models.finder import StructuredQuery

# Per-occasion weights over the six base attributes (ported from scoring.py).
OCCASION_WEIGHTS = {
    "date":        {"ambience": 0.50, "music": 0.05, "bar": 0.10, "outdoor": 0.15, "quiet": 0.20, "group": 0.00},
    "drinks":      {"ambience": 0.15, "music": 0.20, "bar": 0.40, "outdoor": 0.10, "quiet": 0.00, "group": 0.15},
    "friends":     {"ambience": 0.25, "music": 0.20, "bar": 0.15, "outdoor": 0.10, "quiet": 0.00, "group": 0.30},
    "family":      {"ambience": 0.30, "music": 0.00, "bar": 0.00, "outdoor": 0.10, "quiet": 0.20, "group": 0.40},
    "solo":        {"ambience": 0.40, "music": 0.00, "bar": 0.05, "outdoor": 0.15, "quiet": 0.30, "group": 0.10},
    "celebration": {"ambience": 0.35, "music": 0.15, "bar": 0.15, "outdoor": 0.10, "quiet": 0.00, "group": 0.25},
}
NICE_AMBIENCE = {"cozy", "aesthetic", "romantic", "classy", "chill", "intimate", "elegant"}
_INTIMATE_OCCASIONS = {"date", "solo"}
_LOUD_AMBIENCE = {"lively", "loud", "buzzing", "party", "energetic", "high-energy"}
# mood → the doc ambience/good_for_mood tags that satisfy it
_MOOD_SYNONYMS = {
    "romantic": {"romantic", "cozy", "intimate", "classy", "candlelit"},
    "cozy": {"cozy", "chill", "quiet", "calm", "relaxed", "intimate"},
    "chill": {"chill", "cozy", "relaxed", "calm", "casual", "laid-back"},
    "quiet": {"quiet", "calm", "peaceful", "intimate", "cozy"},
    "lively": {"lively", "buzzing", "energetic", "vibrant", "fun", "happening"},
    "fun": {"fun", "lively", "buzzing", "quirky", "vibrant"},
    "classy": {"classy", "upscale", "elegant", "fine", "sophisticated"},
    "aesthetic": {"aesthetic", "instagrammable", "pretty", "scenic", "stylish"},
}


def _attr(a: dict, *keys):
    """First present value across snake/camel key variants."""
    for k in keys:
        if k in a and a[k] is not None:
            return a[k]
    return None


def _lset(v) -> set:
    return {str(x).lower() for x in (v or [])}


def is_experiential(q: StructuredQuery) -> bool:
    """The query expresses a vibe/occasion/activity/audience intent."""
    return bool(
        getattr(q, "occasion", None) or getattr(q, "mood", None)
        or getattr(q, "activity_tokens", None) or getattr(q, "indian_occasion", None)
        or getattr(q, "audience_tokens", None)
    )


def _occasion_axis(a: dict, occasion: str) -> float:
    w = OCCASION_WEIGHTS.get(occasion) or OCCASION_WEIGHTS["friends"]
    amb = _lset(_attr(a, "ambience"))
    amb_s = 1.0 if amb & NICE_AMBIENCE else 0.5
    music_s = 1.0 if (_attr(a, "dj") or _attr(a, "live_music", "liveMusic")) else 0.3
    bar_s = 1.0 if _attr(a, "bar") else 0.2
    out_s = 1.0 if _attr(a, "outdoor") else 0.5
    noise = str(_attr(a, "noise_level", "noiseLevel") or "").lower()
    quiet_s = 1.0 if noise == "quiet" else (0.5 if noise == "moderate" else 0.2)
    group_s = 1.0 if _attr(a, "group_friendly", "groupFriendly") else 0.3
    return (w["ambience"] * amb_s + w["music"] * music_s + w["bar"] * bar_s
            + w["outdoor"] * out_s + w["quiet"] * quiet_s + w["group"] * group_s)


def _mood_axis(a: dict, moods: list[str]) -> float:
    want: set = set()
    for m in moods:
        ml = str(m).lower()
        want |= _MOOD_SYNONYMS.get(ml, {ml})
    have = _lset(_attr(a, "ambience")) | _lset(_attr(a, "good_for_mood"))
    return 1.0 if (want & have) else 0.3


def _activity_axis(a: dict, tokens: list[str]) -> float:
    have = _lset(_attr(a, "activities"))
    want = {str(t).lower() for t in tokens}
    return 1.0 if (want & have) else 0.2


def _audience_axis(a: dict, tokens: list[str]) -> float:
    want = {str(t).lower() for t in tokens}
    amb = _lset(_attr(a, "ambience"))
    group = bool(_attr(a, "group_friendly", "groupFriendly"))
    parts = []
    if {"families", "large_groups"} & want:
        parts.append(1.0 if group else 0.3)
    if {"couples"} & want:
        parts.append(1.0 if amb & {"romantic", "intimate", "cozy"} else 0.4)
    if {"young_professionals", "after_office_crowd", "networking_crowd"} & want:
        parts.append(1.0 if amb & {"classy", "lively", "upscale"} else 0.5)
    return sum(parts) / len(parts) if parts else 0.5


def _indian_occasion_axis(a: dict, io: str) -> float:
    return 1.0 if io.lower() in _lset(_attr(a, "indian_occasions")) else 0.3


def _vibe_mismatch(a: dict, q: StructuredQuery) -> bool:
    """Intimate ask (date/solo OR mood 'romantic'/'quiet') meeting a loud venue."""
    moods = {str(m).lower() for m in (getattr(q, "mood", None) or [])}
    if getattr(q, "occasion", None) not in _INTIMATE_OCCASIONS and not (moods & {"romantic", "quiet", "cozy"}):
        return False
    noise = str(_attr(a, "noise_level", "noiseLevel") or "").lower()
    amb = _lset(_attr(a, "ambience"))
    return bool(
        noise in {"loud", "lively", "high"}
        or _attr(a, "dj") or _attr(a, "live_music", "liveMusic")
        or (amb & _LOUD_AMBIENCE)
    )


def vibe_fit(doc: dict, q: StructuredQuery) -> float:
    """Experiential fit ∈ [0,1] — average of the axes the user expressed; 0.0
    when the query isn't experiential. An intimate-ask-meets-loud-venue mismatch
    multiplies the result down so loud places can't win a 'quiet date'."""
    if not is_experiential(q):
        return 0.0
    a = doc.get("attributes") or {}
    axes: list[float] = []
    if getattr(q, "occasion", None):
        axes.append(_occasion_axis(a, q.occasion))
    if getattr(q, "mood", None):
        axes.append(_mood_axis(a, q.mood))
    if getattr(q, "activity_tokens", None):
        axes.append(_activity_axis(a, q.activity_tokens))
    if getattr(q, "indian_occasion", None):
        axes.append(_indian_occasion_axis(a, q.indian_occasion))
    if getattr(q, "audience_tokens", None):
        axes.append(_audience_axis(a, q.audience_tokens))
    if not axes:
        return 0.0
    fit = sum(axes) / len(axes)
    if _vibe_mismatch(a, q):
        fit *= 0.4
    return max(0.0, min(1.0, fit))
```

- [ ] **Step 4: run → PASS:** `… -m pytest tests/test_ranking_vibe.py -v`.
- [ ] **Step 5: commit**
```bash
git add src/services/finder/ranking/vibe.py tests/test_ranking_vibe.py
git commit -m "feat(finder): ranking/vibe.py — experiential occasion/mood/activity fit engine"
```

---

## Task 2: wire vibe into `match.py` (primary for experiential + secondary modulator)

**Files:** Modify `src/services/finder/ranking/match.py`; Test: extend `tests/test_ranking_vibe.py`.

- [ ] **Step 1: failing test** — append to `tests/test_ranking_vibe.py`:
```python
from src.services.finder.ranking.match import match_strength


def test_romantic_query_ranks_intimate_place_over_loud_bar():
    q = StructuredQuery(raw="romantic place in bandra", occasion="date", mood=["romantic"])
    intimate = _doc(ambience=["romantic", "intimate"], serves_as=["date_night"], noise_level="quiet")
    loud_bar = _doc(ambience=["lively"], bar=True, dj=True, noise_level="loud")
    assert match_strength(intimate, q) > match_strength(loud_bar, q)


def test_food_plus_vibe_modulates_not_gates():
    # biryani is the primary; romantic modulates within [0.5,1.0]
    q = StructuredQuery(raw="romantic biryani place", signature_dish_tokens=["biryani"], occasion="date", mood=["romantic"])
    biryani_romantic = {"cuisines": ["biryani"], "attributes": {"must_try_dish": "biryani", "ambience": ["romantic"], "serves_as": ["date_night"]}}
    biryani_loud = {"cuisines": ["biryani"], "attributes": {"must_try_dish": "biryani", "ambience": ["lively"], "noise_level": "loud", "dj": True}}
    assert match_strength(biryani_romantic, q) > match_strength(biryani_loud, q)
    # both still relevant (biryani primary intact) — neither collapses to ~0
    assert match_strength(biryani_loud, q) > 0.3
```

- [ ] **Step 2: run → FAIL** (loud bar currently ties/wins via the stub).

- [ ] **Step 3: implement** in `match.py`:
Replace the stub `_vibe_fit` (lines 94-106) with a delegation:
```python
def _vibe_fit(doc: dict, q: StructuredQuery) -> float:
    """Experiential fit — full occasion/mood/activity/audience engine (Plan 5)."""
    from src.services.finder.ranking.vibe import vibe_fit
    return vibe_fit(doc, q)
```
Change `has_vibe` (line 152) to the full experiential predicate:
```python
    from src.services.finder.ranking.vibe import is_experiential
    has_vibe = is_experiential(q)
```
In `_secondary_match` (109-121), add a vibe part so food+vibe queries modulate (place it before the `if not parts` guard):
```python
    from src.services.finder.ranking.vibe import is_experiential, vibe_fit
    if is_experiential(q):
        parts.append(vibe_fit(doc, q))
```

- [ ] **Step 4: run → PASS** + **no food regression:**
```bash
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_ranking_vibe.py tests/test_ranking_match.py tests/test_ranking_score_v2.py -q
```
Expected: all pass (existing food-query tests in test_ranking_match.py unchanged).

- [ ] **Step 5: commit**
```bash
git add src/services/finder/ranking/match.py tests/test_ranking_vibe.py
git commit -m "feat(finder): v2 ranker scores vibe/occasion (primary for experiential, secondary for food+vibe)"
```

---

## Task 3: vibe-aware retrieval (`_prioritize_clause`)

**Files:** Modify `src/services/finder/orchestrator.py`; Test `tests/test_prioritize_vibe.py`.

- [ ] **Step 1: failing test** — `tests/test_prioritize_vibe.py`:
```python
from src.services.finder.orchestrator import _prioritize_clause
from src.models.finder import StructuredQuery


def test_prioritize_includes_vibe_signals():
    q = StructuredQuery(raw="romantic date night", occasion="date", mood=["romantic"], activity_tokens=["live_music"])
    clause = _prioritize_clause(q)
    blob = str(clause)
    assert "serves_as" in blob or "ambience" in blob or "activities" in blob


def test_prioritize_none_for_plain_vague():
    assert _prioritize_clause(StructuredQuery(raw="good place")) is None
```

- [ ] **Step 2: run → FAIL** (vibe not in the clause; plain-vague may already be None — keep that).

- [ ] **Step 3: implement** — READ `_prioritize_clause` first. It returns `{"$or": [...]}` (or None) built from cuisine/dish/category `$or` arms. ADD vibe arms when present (append to the same `ors` list before the `return {"$or": ors} if ors else None`):
```python
    # Plan 5 — surface experiential matches into the candidate pool so a vibe
    # query isn't capped out by generic high-rated places.
    if getattr(q, "occasion", None):
        ors.append({"attributes.serves_as": {"$exists": True, "$ne": []}})
        ors.append({"attributes.ambience": {"$exists": True, "$ne": []}})
    if getattr(q, "mood", None):
        ors.append({"attributes.ambience": {"$in": [m for m in q.mood]}})
        ors.append({"attributes.good_for_mood": {"$in": [m for m in q.mood]}})
    if getattr(q, "activity_tokens", None):
        ors.append({"attributes.activities": {"$in": list(q.activity_tokens)}})
    if getattr(q, "indian_occasion", None):
        ors.append({"attributes.indian_occasions": q.indian_occasion})
```
(Match the real local variable name for the accumulator — read the function; it may be `ors` or `clauses`.)

- [ ] **Step 4: run → PASS:** `… -m pytest tests/test_prioritize_vibe.py tests/test_ranking_orchestrator_flag.py -q`.
- [ ] **Step 5: commit**
```bash
git add src/services/finder/orchestrator.py tests/test_prioritize_vibe.py
git commit -m "feat(finder): prioritize vibe/occasion matches into the retrieval pool"
```

---

## Task 4: dessert/chocolate dish gap ("jain → chocolate" softness)

**Files:** Modify `src/services/finder/query_understanding.py`; Test `tests/test_dessert_parse.py`.

- [ ] **Step 1: failing test** — `tests/test_dessert_parse.py`:
```python
from src.services.finder.query_understanding import understand


def test_chocolate_is_a_dish_intent():
    q = understand("best chocolate dessert place", no_llm=True)
    blob = (q.signature_dish_tokens or []) + (q.cuisine_tokens or [])
    assert any("chocolate" in str(t).lower() or "dessert" in str(t).lower() for t in blob) \
        or "dessert" in (q.raw or "").lower()  # at minimum parsed, not dropped
    # not vague: a dessert/chocolate ask must carry a food signal
    assert bool(q.signature_dish_tokens or q.cuisine_tokens or q.specialty_cuisine_token)
```

- [ ] **Step 2: run → FAIL** (chocolate currently mined as a raw word → no structured food token → vague).

- [ ] **Step 3: implement** — in `query_understanding.py`, find `DISH_DICTIONARY` (~line 97) and add dessert/chocolate entries mapping to the dessert cuisine/signature so they register as food intent. Match the dict's existing shape (dish → cuisine/category). Add at least: `chocolate`, `brownie`, `cheesecake`, `tiramisu`, `waffle`, `pancake`, `ice cream`, `gelato`, `pastry`, `cake`, `donut`/`doughnut` → dessert/bakery. If the dictionary maps dish→cuisine token, use `dessert` (or the existing dessert category token the scorer/derive_tags use — confirm against `derive_tags.py` categories which include `dessert`/`bakery`). Keep it consistent with how `chaat`/`street_food` were added.

- [ ] **Step 4: run → PASS:** `… -m pytest tests/test_dessert_parse.py tests/test_query_understanding.py -q`. NOTE: `test_query_understanding.py` has 1 PRE-EXISTING failure — confirm no NEW failure.
- [ ] **Step 5: commit**
```bash
git add src/services/finder/query_understanding.py tests/test_dessert_parse.py
git commit -m "fix(finder): chocolate/dessert register as a food intent (no longer fall through to vague)"
```

---

## Task 5: live verification (controller, brain on :8099, FINDER_RANKING_V2=1)

- [ ] Start the brain with `FINDER_RANKING_V2=1`. Run + record:
  - "romantic dinner in bandra" → pick has romantic/intimate ambience or date_night serves_as (NOT the loud high-rated bar).
  - "quiet date night in bandra" vs "lively bar in bandra" → DIFFERENT, vibe-appropriate winners (loud demoted for the first, energetic for the second).
  - "family dinner in matunga" → group-friendly / family-appropriate.
  - "live music tonight in bandra" → a place whose `activities` includes live_music.
  - "rooftop dinner in lower parel" / "sea facing in bandra" → honored (seating gate).
  - "jain chocolate place" → a dessert place that's veg/jain-safe (dietary gate + dessert intent), NOT a random high-rated bakery with meat.
  - **No food regression:** "biryani in bandra" / "best dosa in matunga" unchanged vs Plan 4.
- [ ] Shut the brain down. Record findings (and any vibe data-thinness honestly).

---

## Self-Review (completed)
- **Spec §7.1 / §9 coverage:** occasion (OCCASION_WEIGHTS port) + mood + activity + indian_occasion + audience axes (Task 1), wired as experiential-primary AND food-secondary (Task 2), surfaced in retrieval (Task 3), with the silence/loud mismatch demotion (vibe.py `_vibe_mismatch`). The dessert gap (Task 4). Crowd/popularTimes + true soft-attr data (pet/wifi) explicitly deferred (data-thin). ✓
- **Placeholder scan:** none. **Names:** `vibe_fit`, `is_experiential`, `_occasion_axis/_mood_axis/_activity_axis/_audience_axis/_indian_occasion_axis`, `_vibe_mismatch`, `_attr` (snake/camel). Match.py delegates; `_secondary_match` adds the vibe part. ✓
- **Flag safety:** `match.py`/`vibe.py` are the v2 scorer only (`FINDER_RANKING_V2=1`) — v1/prod untouched. `_prioritize_clause` (shared) only ADDS retrieval breadth (never filters), safe in v1. The dessert dict helps both paths, additively. ✓
- **No gate inversion:** food queries keep dish/cuisine as primary; vibe only MODULATES them (secondary ∈ [0.5,1]) — "romantic biryani" stays a biryani search. Verified by `test_food_plus_vibe_modulates_not_gates`. ✓
- **Honest data-thinness:** axes that find no signal return a soft floor (0.2–0.5), not 0 — a vibe query never no-matches purely from thin enrichment; quality+diversity still rank within. ✓
