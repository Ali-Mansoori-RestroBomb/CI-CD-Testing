# Finder LLM Intent Resolver Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the rules term-parser with an LLM intent resolver (gpt-4o-mini, grounded to a data-derived food-category list, cached, falls back to rules) that maps any phrasing to the cuisine category it connects to — feeding the unchanged `cuisine_tokens` → retrieval → ranking → voice pipeline — plus nearest-first near-me retrieval and a never-vague guard. No new flag: the resolver runs wherever the existing `FINDER_LLM_PARSE` is on.

**Architecture:** A new `intent_resolver.py` calls gpt-4o-mini to produce the SAME parse-JSON schema the rules path already merges, so nothing downstream changes. The resolver REPLACES the existing LLM parse inside `understand()` — no new flag: it runs whenever the existing `FINDER_LLM_PARSE` is on (default `always`) and auto-falls-back to the rules parser on any failure. Two additive guards ship always-on (safe improvements): nearest-first near-me candidate ordering, and a concierge guard that shows a widen-offer (no off-category card) when the pick doesn't serve the asked category.

**Tech Stack:** Python 3 / FastAPI brain, langchain_openai `ChatOpenAI` (already a dep, used by `concierge_llm.py`), Motor (async MongoDB), pytest.

## Global Constraints

- **No new flag — one consistent behavior everywhere.** The resolver REPLACES the existing LLM parse; it runs whenever `FINDER_LLM_PARSE` is on (default `always`). The existing `FINDER_LLM_PARSE=off` remains the one kill-switch (rules-only). Nearest-first + never-vague ship always-on (safe improvements). No env drift, no "works sometimes."
- **Same downstream contract.** The resolver returns a dict with the SAME keys the existing LLM parse returns (`cuisine`, `signature_dish_tokens`, `dietary`, `budget_*`, `area`, `occasion`, `activity_tokens`, `audience_tokens`, `specialty_cuisine_token`, `mood`). The existing merge in `_understand_impl` consumes it unchanged.
- **Always falls back — this is the safety net (stronger than a flag).** Resolver failure (timeout / bad JSON / empty / LLM down) returns `None`; the caller runs the existing rules parse. No new code path is load-bearing; reverting the whole feature is a clean `git revert`.
- **Results > cost, but cache safely.** Cache the resolver's understanding (deterministic, location-independent) via the existing `_understand_cached` LRU. NEVER cache final ranked results across location/session.
- **No taxonomy enumeration by us.** Grounding is a data-derived food-category HINT (catalog cuisines minus the non-food filter), not a hand-written phrasing map. The LLM may still output standard cuisine names not in the list.
- **Don't touch** ranking, quality, diversity, dietary/allergen hard filters, or the voice. Dietary/allergen safety stays deterministic.
- **Work ONLY in** `/Users/dashdub/Documents/SaaS/restrobomb-finder-study`. Never edit under `restrobomb.nosync` (its venv runs tests only).
- **MONGODB_URI is shared prod/dev** — tests MUST use fakes/monkeypatch, never the real client; never call a real LLM in tests (monkeypatch the call).
- **Stage explicit paths** in commits — never `git add -A`.
- **OpenAI key** is read from `settings.openai_api_key` / `settings.openai_compat_api_key` (pydantic settings, NOT os.environ) — mirror `concierge_llm.py`.
- **Test command (from the worktree, main repo's venv):**
  ```bash
  cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
  PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <path> -q
  ```

**Scope note — the spec's "Layer 2 (refinement keeps the category)" has no separate
task here on purpose:** the resolver understands the *standalone* refined query
("salads and bowls") as health-food directly, which is exactly the failure in the
screenshot — so the refinement no longer drops the category without any session
context-threading. If real testing later shows a multi-turn case the standalone
parse misses, passing prior-turn context to `resolve_intent` is a clean additive
follow-up (the signature already isolates it).

---

### Task 1: grounding food-category list

**Files:**
- Create: `sling-agentic-module/src/services/finder/intent_grounding.py`
- Test: `sling-agentic-module/tests/test_intent_grounding.py`

**Interfaces:**
- Produces:
  - `async def food_categories(db, limit: int = 60) -> list[str]` — the top food cuisine categories in the catalog, lowercased, most-common-first, non-food filtered out.
  - `def _is_food_category(c: str) -> bool` — True unless `c` matches the non-food filter.

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_intent_grounding.py
import asyncio
from src.services.finder import intent_grounding


class FakeColl:
    async def aggregate(self, pipeline):
        # emulate $unwind cuisines + $group count + $sort + $limit
        rows = [
            {"_id": "Health food restaurant", "n": 120},
            {"_id": "Cafe", "n": 900},
            {"_id": "Cake shop", "n": 80},
            {"_id": "ATM", "n": 50},                # non-food → filtered
            {"_id": "Accounting firm", "n": 5},     # non-food → filtered
            {"_id": "Salad shop", "n": 30},
        ]
        for r in rows:
            yield r


class FakeDB:
    finderrestaurants = FakeColl()


def test_food_categories_filters_non_food_and_lowercases():
    cats = asyncio.run(intent_grounding.food_categories(FakeDB(), limit=10))
    assert "health food restaurant" in cats
    assert "cafe" in cats
    assert "salad shop" in cats
    assert "atm" not in cats and "accounting firm" not in cats   # non-food filtered


def test_food_categories_respects_limit():
    cats = asyncio.run(intent_grounding.food_categories(FakeDB(), limit=2))
    assert len(cats) <= 2


def test_is_food_category():
    assert intent_grounding._is_food_category("Health food restaurant") is True
    assert intent_grounding._is_food_category("ATM") is False
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_intent_grounding.py -q
```
Expected: FAIL with `ModuleNotFoundError` / `AttributeError: module 'intent_grounding' has no attribute 'food_categories'`.

- [ ] **Step 3: Write minimal implementation**

```python
# sling-agentic-module/src/services/finder/intent_grounding.py
"""Data-derived food-category grounding list for the LLM intent resolver.

The catalog's `cuisines` field is Google place categories (~1,459 distinct,
many non-food). This derives the canonical FOOD categories (most common first)
so the resolver can be told "map to categories that actually exist" — without us
hand-writing any phrasing map. Reuses the existing non-food filter.
"""
from src.services.finder.orchestrator import _NON_FOOD_CATEGORY_RE


def _is_food_category(c: str) -> bool:
    return bool(c) and not _NON_FOOD_CATEGORY_RE.search(c)


async def food_categories(db, limit: int = 60) -> list[str]:
    """Top `limit` food cuisine categories, lowercased, most-common-first.
    Best-effort: returns [] on any error (resolver still works without grounding)."""
    try:
        pipeline = [
            {"$unwind": "$cuisines"},
            {"$group": {"_id": "$cuisines", "n": {"$sum": 1}}},
            {"$sort": {"n": -1}},
        ]
        out: list[str] = []
        async for row in db.finderrestaurants.aggregate(pipeline):
            cat = row.get("_id")
            if _is_food_category(cat):
                out.append(cat.lower())
            if len(out) >= limit:
                break
        return out
    except Exception:  # noqa: BLE001 — grounding is never load-bearing
        return []
```

- [ ] **Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_intent_grounding.py -q
```
Expected: PASS (3 passed).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study && \
git add sling-agentic-module/src/services/finder/intent_grounding.py sling-agentic-module/tests/test_intent_grounding.py && \
git commit -m "feat(finder-intent): data-derived food-category grounding list"
```

---

### Task 2: the intent resolver (gpt-4o-mini → same parse-JSON schema)

**Files:**
- Create: `sling-agentic-module/src/services/finder/intent_resolver.py`
- Test: `sling-agentic-module/tests/test_intent_resolver.py`

**Interfaces:**
- Consumes: nothing from earlier tasks at runtime (grounding is passed in).
- Produces:
  - `def resolve_intent(raw: str, grounding: list[str]) -> dict | None` — returns a parse-JSON dict with the SAME keys the existing LLM parse returns, or `None` on any failure.
  - `def _llm_json(system: str, user: str) -> str` — the GPT-4o-mini call (monkeypatched in tests). Builds a `ChatOpenAI(model="gpt-4o-mini")` reading the key from `settings`, returns the model's text.

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_intent_resolver.py
from src.services.finder import intent_resolver


def test_resolve_intent_returns_parse_dict(monkeypatch):
    # stub the LLM to return the health-food category for a bowls query
    monkeypatch.setattr(intent_resolver, "_llm_json",
                        lambda s, u: '{"cuisine": ["health food", "salad"], "signature_dish_tokens": ["bowls"]}')
    out = intent_resolver.resolve_intent("salads and bowls", ["health food restaurant", "salad shop"])
    assert out is not None
    assert "health food" in out["cuisine"]


def test_resolve_intent_strips_code_fences(monkeypatch):
    monkeypatch.setattr(intent_resolver, "_llm_json",
                        lambda s, u: '```json\n{"cuisine": ["cafe"]}\n```')
    out = intent_resolver.resolve_intent("a chill cafe", [])
    assert out == {"cuisine": ["cafe"]}


def test_resolve_intent_none_on_bad_json(monkeypatch):
    monkeypatch.setattr(intent_resolver, "_llm_json", lambda s, u: "not json at all")
    assert intent_resolver.resolve_intent("x", []) is None


def test_resolve_intent_none_on_llm_error(monkeypatch):
    def boom(s, u): raise RuntimeError("openai down")
    monkeypatch.setattr(intent_resolver, "_llm_json", boom)
    assert intent_resolver.resolve_intent("x", []) is None


def test_resolve_intent_none_on_non_dict(monkeypatch):
    monkeypatch.setattr(intent_resolver, "_llm_json", lambda s, u: '["a","b"]')
    assert intent_resolver.resolve_intent("x", []) is None
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_intent_resolver.py -q
```
Expected: FAIL with `ModuleNotFoundError` / `AttributeError`.

- [ ] **Step 3: Write minimal implementation**

```python
# sling-agentic-module/src/services/finder/intent_resolver.py
"""LLM intent resolver — understands ANY phrasing and maps it to the cuisine
category/intent it connects to, returning the SAME parse-JSON schema the rules
path merges. Replaces the rules term-parser as the LLM-parse path;
falls back to rules on any failure (returns None).
"""
import json
import logging

from src.services.finder.query_understanding import _SYS  # reuse the existing schema spec

log = logging.getLogger(__name__)

_MODEL = "gpt-4o-mini"


def _grounding_addendum(grounding: list[str]) -> str:
    if not grounding:
        return ""
    cats = ", ".join(grounding)
    return (
        "\n\nWhen the diner implies a kind of food (e.g. 'salads and bowls', "
        "'something light', 'post-gym food'), set `cuisine` to the matching "
        "category names. Prefer these real catalog categories when they fit "
        f"(you MAY also use standard cuisine names not listed): {cats}."
    )


def _llm_json(system: str, user: str) -> str:
    """One gpt-4o-mini call. Returns the model's text. Reads the key from settings
    (pydantic-settings, NOT os.environ) — same gotcha as concierge_llm.py."""
    import os
    from langchain_openai import ChatOpenAI
    from langchain_core.messages import SystemMessage, HumanMessage
    from src.config.settings import settings
    key = (getattr(settings, "openai_api_key", None)
           or getattr(settings, "openai_compat_api_key", None)
           or os.environ.get("OPENAI_API_KEY"))
    llm = ChatOpenAI(model=_MODEL, api_key=key, max_tokens=600, timeout=20, max_retries=1)
    resp = llm.invoke([SystemMessage(content=system), HumanMessage(content=user)])
    return resp.content if isinstance(resp.content, str) else str(resp.content)


def _extract_json(text: str) -> dict | None:
    text = (text or "").strip()
    if text.startswith("```"):
        text = text.split("```")[1]
        if text.lstrip().lower().startswith("json"):
            text = text.lstrip()[4:]
    try:
        data = json.loads(text.strip())
    except Exception:  # noqa: BLE001
        return None
    return data if isinstance(data, dict) else None


def resolve_intent(raw: str, grounding: list[str]) -> dict | None:
    """Return a parse-JSON dict (same keys as the rules LLM parse) or None on any
    failure. Never raises into the caller."""
    try:
        text = _llm_json(_SYS + _grounding_addendum(grounding), raw)
        return _extract_json(text)
    except Exception as e:  # noqa: BLE001 — fall back to rules
        log.warning("resolve_intent failed (falling back to rules): %s", e)
        return None
```

> If `_SYS` is not importable at module load due to an import cycle, import it lazily inside `_grounding_addendum`/`resolve_intent` instead. Verify `from src.services.finder.query_understanding import _SYS` works during Step 4; if it raises, move the import into `resolve_intent`.

- [ ] **Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_intent_resolver.py -q
```
Expected: PASS (5 passed).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study && \
git add sling-agentic-module/src/services/finder/intent_resolver.py sling-agentic-module/tests/test_intent_resolver.py && \
git commit -m "feat(finder-intent): gpt-4o-mini resolver returning the parse-JSON schema (fallback None)"
```

---

### Task 3: integrate the resolver into `understand()` (replaces the LLM parse; rules fallback)

**Files:**
- Modify: `sling-agentic-module/src/services/finder/query_understanding.py` (`_understand_impl`)
- Test: `sling-agentic-module/tests/test_intent_integration.py`

**No new flag.** The resolver becomes the LLM-parse implementation — it runs in the
same place the Haiku `complete(_SYS, raw)` call runs today (i.e. whenever
`FINDER_LLM_PARSE != "off"`). On `None` it falls back to the rules parse. The
existing `FINDER_LLM_PARSE=off` path (rules-only) is untouched and remains the
kill-switch.

**Interfaces:**
- Consumes: `intent_resolver.resolve_intent` (Task 2), `intent_grounding.food_categories` (Task 1).
- Produces: `_understand_impl` sources its parse `data` from the resolver (fallback to rules-only on `None`). Grounding is loaded once and cached in a module global. Helpers: `_grounding_cached() -> list[str]`, `_resolve_intent(raw, grounding) -> dict | None`.

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_intent_integration.py
from src.services.finder import query_understanding as qu


def test_resolver_drives_llm_parse(monkeypatch):
    monkeypatch.setattr(qu, "_grounding_cached", lambda: ["health food restaurant"])
    # resolver maps "salads and bowls" → health food category (rules parser does NOT)
    monkeypatch.setattr(qu, "_resolve_intent",
                        lambda raw, grounding: {"cuisine": ["health food", "salad"], "signature_dish_tokens": ["bowls"]})
    q = qu.understand("salads and bowls zzqq", no_llm=False)   # unique raw to dodge the LRU cache
    assert "health food" in q.cuisine_tokens


def test_resolver_none_falls_back_to_rules(monkeypatch):
    monkeypatch.setattr(qu, "_grounding_cached", lambda: [])
    monkeypatch.setattr(qu, "_resolve_intent", lambda raw, grounding: None)  # LLM failed
    # must not raise; returns a valid rules parse (the descriptor map still maps "healthy")
    q = qu.understand("healthy food wwxx", no_llm=False)
    assert "health food" in q.cuisine_tokens


def test_llm_parse_off_skips_resolver(monkeypatch):
    # the existing FINDER_LLM_PARSE=off path → rules only; resolver never called
    monkeypatch.setattr(qu, "_LLM_PARSE_MODE", "off")
    called = {"resolver": False}
    monkeypatch.setattr(qu, "_resolve_intent",
                        lambda raw, grounding: called.__setitem__("resolver", True) or {})
    qu.understand("salads and bowls yyzz", no_llm=False)
    assert called["resolver"] is False   # resolver not invoked when LLM parse is off
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_intent_integration.py -q
```
Expected: FAIL with `AttributeError: module 'query_understanding' has no attribute '_resolve_intent'`.

- [ ] **Step 3: Write minimal implementation**

In `src/services/finder/query_understanding.py`, add module-level helpers near the top (after `_LLM_PARSE_MODE`):

```python
_grounding: list[str] | None = None


def _grounding_cached() -> list[str]:
    """Build the food-category grounding list once; cache in a module global.
    Best-effort — returns [] if it can't be built (resolver still works)."""
    global _grounding
    if _grounding is None:
        try:
            import asyncio
            from src.services.finder.intent_grounding import food_categories
            from src.services.finder.coverage import _db
            # understand() runs inside asyncio.to_thread (no running loop in this
            # thread), so asyncio.run is safe here.
            _grounding = asyncio.run(food_categories(_db()))
        except Exception:  # noqa: BLE001
            _grounding = []
    return _grounding


def _resolve_intent(raw: str, grounding: list[str]):
    from src.services.finder.intent_resolver import resolve_intent
    return resolve_intent(raw, grounding)
```

Then inside `_understand_impl(raw)`, locate the LLM-parse block (around line 1300–1320) where it does:
```python
        text = complete(_SYS, raw, max_tokens=600).strip()
        ...
        data = json.loads(text)
        _cost_guard.record(1600)
```
Swap the SOURCE of `data` to the resolver, keeping the existing merge code below it intact:

```python
        data = _resolve_intent(raw, _grounding_cached())
        if data is None:
            return _rules_only()          # resolver failed → deterministic fallback
        _cost_guard.record(1600)
```

This sits in the SAME spot, still inside the existing `try` and still after the
`if _LLM_PARSE_MODE == "off": return _rules_only()` short-circuit — so an
`FINDER_LLM_PARSE=off` config never reaches the resolver. Everything after
(`dishes = _merge_lists(...)`, `cuisine_tokens = _merge_lists(...)`, etc.) is
unchanged — it consumes `data` identically. The existing `_understand_cached`
LRU continues to cache the whole result by `raw`.

> Match the exact surrounding lines in `_understand_impl`; the `try/except` that
> already wraps the LLM block must continue to wrap this (so a stray parse error
> still falls through to the existing `_rules_only()` except-handler). You are
> only deleting the `complete()`/`json.loads()` lines and substituting the two
> resolver lines.

- [ ] **Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_intent_integration.py tests/test_query_understanding.py -q
```
Expected: PASS for the 3 new tests. (`test_query_understanding.py` has pre-existing failures unrelated to this change — confirm the count is unchanged from baseline, not increased.)

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study && \
git add sling-agentic-module/src/services/finder/query_understanding.py sling-agentic-module/tests/test_intent_integration.py && \
git commit -m "feat(finder-intent): resolver replaces the LLM parse in understand() (rules fallback, no new flag)"
```

---

### Task 4: nearest-first near-me candidate ordering

**Files:**
- Modify: `sling-agentic-module/src/services/finder/orchestrator.py` (the near-me candidate fetch around lines 1584–1598)
- Test: `sling-agentic-module/tests/test_nearme_nearest_first.py`

**Interfaces:**
- Produces: `orchestrator._sort_by_distance(docs, lat, lng) -> list` — returns docs sorted nearest-first by `geo.coordinates`. Used to order the near-me candidate set before the scoring cap so the closest category matches are never dropped. Always-on for near-me (lat/lng present); no flag.

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_nearme_nearest_first.py
from src.services.finder.orchestrator import _sort_by_distance


def _doc(name, lng, lat):
    return {"name": name, "geo": {"coordinates": [lng, lat]}}


def test_sort_by_distance_orders_closest_first():
    user_lat, user_lng = 19.30, 72.87
    docs = [
        _doc("far", 72.95, 19.38),     # ~10km
        _doc("near", 72.872, 19.301),  # ~0.2km
        _doc("mid", 72.89, 19.32),     # ~3km
    ]
    out = _sort_by_distance(docs, user_lat, user_lng)
    assert [d["name"] for d in out] == ["near", "mid", "far"]


def test_sort_by_distance_tolerates_missing_coords():
    out = _sort_by_distance([{"name": "no-geo"}, {"name": "ok", "geo": {"coordinates": [72.87, 19.30]}}],
                            19.30, 72.87)
    # missing-coord docs sink to the end, never crash
    assert out[0]["name"] == "ok"
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_nearme_nearest_first.py -q
```
Expected: FAIL with `ImportError: cannot import name '_sort_by_distance'`.

- [ ] **Step 3: Write minimal implementation**

In `orchestrator.py`, add the helper near the other geo helpers:

```python
def _sort_by_distance(docs: list, lat: float, lng: float) -> list:
    """Nearest-first by geo.coordinates ([lng,lat]). Docs without coords sink to
    the end. Pure + total — never raises."""
    import math
    def _d(doc):
        c = (doc.get("geo") or {}).get("coordinates") or [None, None]
        if c[0] is None or c[1] is None:
            return float("inf")
        dlat = math.radians(c[1] - lat); dlon = math.radians(c[0] - lng)
        h = (math.sin(dlat/2)**2
             + math.cos(math.radians(lat)) * math.cos(math.radians(c[1])) * math.sin(dlon/2)**2)
        return 2 * 6371 * math.asin(math.sqrt(h))
    return sorted(docs, key=_d)
```

Then, in the near-me candidate fetch (around lines 1584–1598, where `_fetch_limit` and `_find_with_filter` run), when the request has lat/lng, sort the fetched candidate docs nearest-first before they go to scoring, and raise the prioritize-clause fetch limit so belt matches aren't dropped:

```python
    _has_geo = req.context.lat is not None and req.context.lng is not None
    if _has_geo:
        _fetch_limit = max(_fetch_limit, 400)     # pull enough that nearby matches survive the cap
    docs = await _find_with_filter(
        db, search_filter, limit=_fetch_limit, prioritize_clause=_prio,
    )
    if _has_geo:
        docs = _sort_by_distance(docs, req.context.lat, req.context.lng)
```

> Match the EXACT existing fetch lines; only (a) raise `_fetch_limit` and (b) sort
> `docs` after the fetch, both guarded by lat/lng presence. Do not change the
> filter construction or the `_prio` clause. With no lat/lng (e.g. an area-named
> query, not "near me"), this block is untouched.

- [ ] **Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_nearme_nearest_first.py -q && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -c "import src.services.finder.orchestrator; print('orchestrator imports OK')"
```
Expected: PASS (2 passed) + import OK.

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study && \
git add sling-agentic-module/src/services/finder/orchestrator.py sling-agentic-module/tests/test_nearme_nearest_first.py && \
git commit -m "feat(finder-intent): nearest-first near-me candidate ordering (always-on for near-me)"
```

---

### Task 5: never-vague guard in the concierge

**Files:**
- Modify: `sling-agentic-module/src/services/finder/concierge.py` (the ANSWER path, around lines 938–958)
- Test: `sling-agentic-module/tests/test_never_vague.py`

**Interfaces:**
- Consumes: `_weak_match_note` (existing).
- Produces: `concierge._is_off_category(intent, pick) -> bool` — True when the pick does not serve the asked category (reuses `_weak_match_note` being non-empty). When the pick is off-category, the ANSWER path emits a widen-offer with NO card. Always-on; no flag.

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_never_vague.py
from src.services.finder.concierge import _is_off_category


class _Intent:
    signature_dish_tokens = ["salads", "bowls"]
    cuisine_tokens = ["health food"]
    specialty_cuisine_token = None


def test_off_category_true_for_cake_when_asked_salad():
    pick = {"name": "LOC-Lots of Cakes", "cuisines": ["Cake shop"], "signatureDishes": ["cake"]}
    assert _is_off_category(_Intent(), pick) is True


def test_off_category_false_when_pick_matches():
    pick = {"name": "NUTRIHEALTH", "cuisines": ["Health food restaurant"], "signatureDishes": ["salads"]}
    assert _is_off_category(_Intent(), pick) is False


def test_off_category_false_when_no_food_asked():
    class Bare:
        signature_dish_tokens = []; cuisine_tokens = []; specialty_cuisine_token = None
    assert _is_off_category(Bare(), {"name": "Anywhere", "cuisines": ["Cafe"]}) is False
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_never_vague.py -q
```
Expected: FAIL with `ImportError: cannot import name '_is_off_category'`.

- [ ] **Step 3: Write minimal implementation**

In `concierge.py`, add the predicate (reuses the existing `_weak_match_note`):

```python
def _is_off_category(intent, pick: dict) -> bool:
    """True when the diner asked for a specific food/cuisine and the pick does NOT
    serve it (the existing weak-match note fires). Empty note → matches (or no food
    asked) → not off-category."""
    return bool(_weak_match_note(intent, pick or {}))
```

Then in `_run_concierge_v2`'s ANSWER path, right after `_pick = full.get("pick") or {}` and `_note = _weak_match_note(intent, _pick)` (around line 943), add an early branch that replaces the off-category hero with a widen offer:

```python
    if _is_off_category(intent, _pick):
        _asked = (getattr(intent, "cuisine_tokens", None) or
                  getattr(intent, "signature_dish_tokens", None) or ["that"])[0]
        yield sse_event("token", {"text":
            f"Couldn't find a proper {_asked} spot right by you — want me to widen the search a bit?"})
        yield sse_event("chips", {"chips": [
            {"label": "widen the search", "value": "widen the search"},
            {"label": "something else", "value": "a different one"}]})
        if session_id:
            await _sess.update_session_state(session_id, clarifyCount=0, lastAskedAxis=None)
        yield sse_event("done", {})
        yield {"event": "__v2_done__"}
        return
```

This sits BEFORE the existing `_stream_voiced(...)` + `yield sse_event("card", full)`
block, so when it fires, no off-category card is streamed. `_is_off_category`
only returns True when the diner named a specific food/cuisine the pick doesn't
serve (today that already produces a confusing answer), so always-on is strictly
an improvement.

> Place the branch after `_note` is computed and before the recognition-beat / `_stream_voiced` call. Confirm `_sess` and `sse_event` are already in scope in this function (they are — used a few lines below).

- [ ] **Step 4: Run test to verify it passes**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_never_vague.py -q && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -c "import src.services.finder.concierge; print('concierge imports OK')"
```
Expected: PASS (3 passed) + import OK.

- [ ] **Step 5: Run the full finder suite — confirm zero NEW failures**

Run:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/ -q \
  --ignore=tests/test_boundary.py --ignore=tests/test_zomato_scrape.py 2>&1 | tail -5
```
Expected: the new intent/nearme/never-vague tests pass; the pre-existing ~20 failures are unchanged (compare to the documented baseline — no NEW failures introduced).

- [ ] **Step 6: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study && \
git add sling-agentic-module/src/services/finder/concierge.py sling-agentic-module/tests/test_never_vague.py && \
git commit -m "feat(finder-intent): never-vague guard — widen offer instead of off-category card"
```

---

## Deploy notes

- **No new flag.** The resolver is live wherever `FINDER_LLM_PARSE` is on (default `always`) — one consistent behavior across local and prod. Smoke-test locally first; the acceptance test is "salads and bowls near me" at Mira Bhayandar → health spots win, no bar/cake. `FINDER_LLM_PARSE=off` is the kill-switch (rules-only); a full revert is a clean `git revert` of this feature.
- Requires `OPENAI_API_KEY` (or `openai_api_key` in settings) for the resolver; if absent, the resolver returns `None` and the rules parser runs (degrades, never breaks).
- Deploy = brain restart. No PWA build (backend-only). No migration, no new collection, no settings change.
- Cost watch: the resolver rides the existing parse cadence + LRU cache; log resolver calls vs cache hits. Escalate `_MODEL` to `gpt-4o` only if a real query disappoints.
- Phase 2 (separate spec, queued): embeddings + Atlas Vector Search for restaurant-side semantic matching.
