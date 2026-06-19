# Finder Concierge Engine Redesign — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the patched concierge (keyword routers + competing area-string/geo paths + flag soup) with one clean engine: an LLM brain (understand + route + language) → deterministic geo (location→coords, nearest-first) → relevance-gated ranking with freshness → LLM voice + chips.

**Architecture:** A new `src/services/finder/engine/` package of small, single-purpose units (`types`, `location`, `retrieve`, `rank`, `state`, `understand`, `voice`, `place`, `orchestrator`). The deterministic units (②③④ + state) are built and tested first with stubbed input; then the two LLM units (① understand, ⑤ voice) and the place-question path; then the orchestrator wires them and the concierge route cuts over. The old path is retired (preserved in the backup branch). No flags.

**Tech Stack:** Python 3 / FastAPI brain, Motor (async MongoDB, `finderrestaurants` with a `2dsphere` index on `geo`), langchain_openai `ChatOpenAI` (`gpt-4o-mini`), SSE via `sse_starlette`, pytest.

**Spec:** `docs/superpowers/specs/2026-06-18-finder-engine-redesign-design.md` (read it — Units ①–⑤, the 4 principles, the latency guardrail).

## Global Constraints

- **Everything is geo.** Area tags are display-only; **never filter on `area`/`subArea`**. Search anchors are coordinates; retrieval/ranking are distance + relevance.
- **LLM-first, zero hardcoding** for understanding + turn-routing. No keyword routers (`decide_turn`/`is_followup`/`is_more`/`plan_landmark_turn`/on-message area resolver) and no cuisine word-map.
- **One version, no flags.** Do not add `FINDER_*` runtime flags for the engine. Rollback = backup branch / `git revert`.
- **Multi-dimensional relevance, cuisine co-equal.** The gate matches whatever the user expressed — cuisine OR vibe/occasion/ambience OR budget; cuisine is fully supported, never assumed.
- **Fresh every time.** Exclude-shown (per device, persisted) walks the ranked list; never repeat a place across asks. No day-seed/lottery.
- **Never vague/far.** Only genuinely relevant places are shown; honest no-match + widen when nothing relevant in the belt.
- **Nearest-first from 0m.** Retrieval order begins at the absolute closest; radius is only how-far-looked and widens when relevant matches are thin.
- **Latency never compromises results/voice.** Speed comes from streaming, caching deterministic understanding, parallel prefetch, the ms-level deterministic middle — never from skipping the gate/ranking/voice or a weaker model that hurts quality (escalate to `gpt-4o` when needed).
- **Best-effort side-channels.** Memory + state writes never break a turn.
- **Work ONLY in** `/Users/dashdub/Documents/SaaS/restrobomb-finder-study`. Never edit under `restrobomb.nosync` (its venv runs tests only).
- **MONGODB_URI is shared prod/dev** — any real Mongo call hits PROD. Tests MUST use in-memory fakes / monkeypatch; never the real client, never a real LLM call (monkeypatch the LLM helper).
- **Stage explicit paths** in commits — never `git add -A`.
- **Test command (worktree + main repo's venv):**
  ```bash
  cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
  PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <path> -q
  ```
- **Reuse, don't reinvent:** `intent_grounding.food_categories` (grounding), `taste.{observe,load,taste_hint,derive_nudge}` (memory), `locations.{resolve_location,known_areas}` + `landmarks.nearest_of_category` (gazetteer), `llm_client.{complete,stream_complete}` (LLM), `coverage._db()` (Mongo handle).

**Scope note — this plan is the BACKEND engine.** Two spec items are PWA-side and
out of scope here (separate finder-pwa work): the **just-in-time GPS permission
prompt** (ask at query-fire, not first view) and the **slow-connection toast UI**.
The backend *cooperates* — it asks for an area when GPS is absent (Task 10) and
emits `status`/heartbeat events — but the UI behaviour is a PWA change. The
**understanding LRU cache** (a latency optimization) is deferred to post-build
tuning, not a Phase-A–C task; correctness does not depend on it.

---

## File structure (new `engine/` package)

| File | Responsibility |
|---|---|
| `engine/types.py` | Dataclasses: `Intent`, `LocationFrame`, `TurnUnderstanding`, `SearchAnchor`, `Candidate`, `RankResult`. Pure data, no logic. |
| `engine/location.py` | `resolve_anchor(frame, gps) -> SearchAnchor` — HERE/THERE/landmark/centroid/no-GPS. |
| `engine/retrieve.py` | `retrieve(db, anchor, intent, radius_km) -> list[Candidate]` — geo `$near` nearest-first + hard constraints. |
| `engine/rank.py` | `rank(candidates, intent, shown) -> RankResult` — multi-dim gate + score + diversity + exclude-shown + no-match. |
| `engine/state.py` | `load_state(db, sid)` / `save_state(db, sid, device, state)` — accumulated intent + anchor + shown slugs. |
| `engine/understand.py` | `understand_turn(message, state, gps, memory) -> TurnUnderstanding` — the LLM brain (grounded, fallback). |
| `engine/voice.py` | `stream_voice(result, intent, language, memory) -> async events` — LLM answer + chips. |
| `engine/place.py` | `resolve_venue(db, name) -> doc|None` (typo-tolerant) + place-question answer. |
| `engine/orchestrator.py` | `run_turn(message, history, ctx, device, sid) -> async SSE events` — wires ①→⑤ + state + memory + latency. |
| `scripts/migrate-finder-2dsphere.js` (or py) | one-time `2dsphere` index on `geo`. |

---

## PHASE A — deterministic core (no LLM)

### Task 1: `2dsphere` index on `geo` (enables nearest-first)

**Files:**
- Create: `sling-agentic-module/scripts/migrate_finder_2dsphere.py`
- Test: `sling-agentic-module/tests/test_engine_geo_index.py`

**Interfaces:**
- Produces: an idempotent `ensure_geo_index(db)` that creates a `2dsphere` index on `finderrestaurants.geo` if absent.

- [ ] **Step 1: Write the failing test** (monkeypatched fake DB records the index call)

```python
# tests/test_engine_geo_index.py
import asyncio
from scripts import migrate_finder_2dsphere as M

class FakeColl:
    def __init__(self): self.indexes = []
    async def create_index(self, keys, **kw):
        self.indexes.append((tuple(keys), kw)); return "ok"
class FakeDB:
    finderrestaurants = FakeColl()

def test_ensure_geo_index_creates_2dsphere():
    db = FakeDB()
    asyncio.run(M.ensure_geo_index(db))
    assert any("2dsphere" in str(k) for k, _ in db.finderrestaurants.indexes)
```

- [ ] **Step 2: Run test → FAIL** (`ModuleNotFoundError` / no `ensure_geo_index`).

- [ ] **Step 3: Implement**

```python
# scripts/migrate_finder_2dsphere.py
"""One-time: ensure a 2dsphere index on finderrestaurants.geo so $near gives
true nearest-first retrieval. Idempotent — safe to run repeatedly."""
import asyncio

async def ensure_geo_index(db) -> None:
    # geo is GeoJSON {type:'Point', coordinates:[lng,lat]} -> 2dsphere
    await db.finderrestaurants.create_index([("geo", "2dsphere")], name="geo_2dsphere", background=True)

async def _main():
    from src.services.finder.coverage import _db
    await ensure_geo_index(_db())
    print("geo_2dsphere ensured")

if __name__ == "__main__":
    asyncio.run(_main())
```

- [ ] **Step 4: Run test → PASS.**
- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/scripts/migrate_finder_2dsphere.py sling-agentic-module/tests/test_engine_geo_index.py
git commit -m "feat(engine): 2dsphere index migration on geo (nearest-first retrieval)"
```

> Deploy note (for the cutover task / runbook, not run in tests): `PYTHONPATH=. python scripts/migrate_finder_2dsphere.py` once against prod.

---

### Task 2: engine types (`engine/types.py`)

**Files:**
- Create: `sling-agentic-module/src/services/finder/engine/__init__.py` (empty)
- Create: `sling-agentic-module/src/services/finder/engine/types.py`
- Test: `sling-agentic-module/tests/test_engine_types.py`

**Interfaces:**
- Produces (dataclasses, all with sensible defaults so partial construction is easy):
  - `Intent(categories: list[str]=[], mood: list[str]=[], ambience: list[str]=[], occasion: str|None=None, group_size: int|None=None, budget_lean: str|None=None, budget_max_inr: int|None=None, dietary: list[str]=[], open_now: bool=False, open_after: str|None=None)`
  - `LocationFrame(mode: str="unspecified", place_name: str|None=None, place_kind: str|None=None)` — `mode ∈ {here, there, unspecified}`.
  - `TurnUnderstanding(turn_type: str, intent: Intent, location: LocationFrame, place_query: dict|None=None, language: str="en")` — `turn_type ∈ {new_search, refine, more, widen, place_question, chit_chat}`.
  - `SearchAnchor(lat: float|None, lng: float|None, mode: str, start_radius_km: float, max_radius_km: float, label: str|None=None)`.
  - `Candidate(doc: dict, distance_km: float)`.
  - `RankResult(pick: dict|None=None, alternatives: list[dict]=[], radius_used: float=0.0, no_match: bool=False, reason: str|None=None)`.

- [ ] **Step 1: Write the failing test**

```python
# tests/test_engine_types.py
from src.services.finder.engine.types import Intent, LocationFrame, TurnUnderstanding, SearchAnchor, Candidate, RankResult

def test_defaults_allow_partial_construction():
    i = Intent(categories=["health food"])
    assert i.mood == [] and i.budget_max_inr is None and i.open_now is False
    t = TurnUnderstanding(turn_type="new_search", intent=i, location=LocationFrame())
    assert t.location.mode == "unspecified" and t.language == "en"
    a = SearchAnchor(lat=19.3, lng=72.8, mode="here", start_radius_km=1.5, max_radius_km=7.0)
    assert a.label is None
    assert RankResult().no_match is False and RankResult(no_match=True).pick is None
    assert Candidate(doc={"name":"x"}, distance_km=1.2).distance_km == 1.2
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement** (use `dataclasses.dataclass` + `field(default_factory=list)` for list defaults)

```python
# src/services/finder/engine/types.py
from dataclasses import dataclass, field

@dataclass
class Intent:
    categories: list[str] = field(default_factory=list)
    mood: list[str] = field(default_factory=list)
    ambience: list[str] = field(default_factory=list)
    occasion: str | None = None
    group_size: int | None = None
    budget_lean: str | None = None
    budget_max_inr: int | None = None
    dietary: list[str] = field(default_factory=list)
    open_now: bool = False
    open_after: str | None = None

@dataclass
class LocationFrame:
    mode: str = "unspecified"          # here | there | unspecified
    place_name: str | None = None
    place_kind: str | None = None      # area | landmark | landmark_category

@dataclass
class TurnUnderstanding:
    turn_type: str                     # new_search|refine|more|widen|place_question|chit_chat
    intent: Intent
    location: LocationFrame
    place_query: dict | None = None    # {name, sub_question}
    language: str = "en"

@dataclass
class SearchAnchor:
    lat: float | None
    lng: float | None
    mode: str                          # here | there
    start_radius_km: float
    max_radius_km: float
    label: str | None = None

@dataclass
class Candidate:
    doc: dict
    distance_km: float

@dataclass
class RankResult:
    pick: dict | None = None
    alternatives: list[dict] = field(default_factory=list)
    radius_used: float = 0.0
    no_match: bool = False
    reason: str | None = None
```

- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/engine/__init__.py sling-agentic-module/src/services/finder/engine/types.py sling-agentic-module/tests/test_engine_types.py
git commit -m "feat(engine): shared dataclass types (Intent/Anchor/Turn/RankResult)"
```

---

### Task 3: location resolver (`engine/location.py`)

**Files:**
- Create: `sling-agentic-module/src/services/finder/engine/location.py`
- Test: `sling-agentic-module/tests/test_engine_location.py`

**Interfaces:**
- Consumes: `LocationFrame`, `SearchAnchor` (Task 2); gazetteer `locations.resolve_location` / `known_areas`, `landmarks` data (lazy-imported, monkeypatched in tests).
- Produces: `async def resolve_anchor(frame: LocationFrame, gps: tuple[float|None,float|None], *, geocode=None) -> SearchAnchor | None`. Returns `None` only when it cannot anchor AND should ask the user (no GPS + unresolved place); otherwise a `SearchAnchor`. `geocode` is an injectable `async (name)->(lat,lng)|None` (defaults to the gazetteer+centroid resolver) so tests don't hit Mongo.

Constants: `HERE_START_KM=1.5`, `HERE_MAX_KM=7.0`, `THERE_START_KM=1.5`, `THERE_MAX_KM=12.0`, `LANDMARK_START_KM=1.0`, `LANDMARK_MAX_KM=4.0`.

- [ ] **Step 1: Write the failing test**

```python
# tests/test_engine_location.py
import asyncio
from src.services.finder.engine.location import resolve_anchor
from src.services.finder.engine.types import LocationFrame

async def fake_geocode(name):
    return {"bandra": (19.06, 72.83), "juhu beach": (19.10, 72.83)}.get(name.lower())

def R(frame, gps): return asyncio.run(resolve_anchor(frame, gps, geocode=fake_geocode))

def test_here_uses_gps():
    a = R(LocationFrame(mode="here"), (19.30, 72.87))
    assert a.mode == "here" and (a.lat, a.lng) == (19.30, 72.87) and a.max_radius_km == 7.0

def test_unspecified_defaults_to_here_gps():
    a = R(LocationFrame(mode="unspecified"), (19.30, 72.87))
    assert a.mode == "here" and a.lat == 19.30

def test_there_area_geocodes_to_coords():
    a = R(LocationFrame(mode="there", place_name="Bandra", place_kind="area"), (19.30, 72.87))
    assert a.mode == "there" and (a.lat, a.lng) == (19.06, 72.83)

def test_landmark_uses_tight_radius():
    a = R(LocationFrame(mode="there", place_name="Juhu beach", place_kind="landmark"), (None, None))
    assert (a.lat, a.lng) == (19.10, 72.83) and a.max_radius_km == 4.0

def test_no_gps_and_unresolved_place_returns_none_to_ask():
    a = R(LocationFrame(mode="there", place_name="Nowhereville", place_kind="area"), (None, None))
    assert a is None

def test_no_gps_unspecified_returns_none_to_ask():
    a = R(LocationFrame(mode="unspecified"), (None, None))
    assert a is None
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement**

```python
# src/services/finder/engine/location.py
"""Resolve a LocationFrame + GPS into a coordinate SearchAnchor. Area tags never
filter — only coordinates. Returns None when we cannot anchor and must ask."""
import logging
from src.services.finder.engine.types import LocationFrame, SearchAnchor

log = logging.getLogger(__name__)
HERE_START_KM, HERE_MAX_KM = 1.5, 7.0
THERE_START_KM, THERE_MAX_KM = 1.5, 12.0
LANDMARK_START_KM, LANDMARK_MAX_KM = 1.0, 4.0


async def _default_geocode(name: str):
    """Area/landmark name -> coords via gazetteer, else catalog centroid. Best-effort."""
    try:
        from src.services.finder import locations as _loc
        from src.services.finder import landmarks as _lm
        # landmark centroid first (beaches/malls/stations), then area gazetteer
        c = _lm.nearest_of_category if False else None  # landmarks expose coords via their data
        latlng = await _centroid_from_catalog(name)
        return latlng
    except Exception as e:  # noqa: BLE001
        log.warning("geocode failed for %r: %s", name, e)
        return None


async def _centroid_from_catalog(name: str):
    """Median geo of places loosely matching the name (data-derived, no hand map)."""
    from src.services.finder.coverage import _db
    rx = {"$regex": name, "$options": "i"}
    cur = _db().finderrestaurants.find(
        {"$or": [{"area": rx}, {"subArea": rx}, {"name": rx}]},
        {"geo": 1}).limit(200)
    lats, lngs = [], []
    async for d in cur:
        c = (d.get("geo") or {}).get("coordinates") or [None, None]
        if c[0] is not None and c[1] is not None:
            lngs.append(c[0]); lats.append(c[1])
    if not lats:
        return None
    lats.sort(); lngs.sort()
    mid = len(lats) // 2
    return (lats[mid], lngs[mid])   # median (robust to outliers)


async def resolve_anchor(frame: LocationFrame, gps, *, geocode=None) -> SearchAnchor | None:
    geocode = geocode or _default_geocode
    glat, glng = gps if gps else (None, None)

    if frame.mode in ("here", "unspecified"):
        if glat is not None and glng is not None:
            return SearchAnchor(glat, glng, "here", HERE_START_KM, HERE_MAX_KM, label="near you")
        return None  # no GPS -> caller asks for an area

    # mode == "there"
    if frame.place_name:
        coords = await geocode(frame.place_name)
        if coords:
            if frame.place_kind == "landmark":
                start, mx = LANDMARK_START_KM, LANDMARK_MAX_KM
            else:
                start, mx = THERE_START_KM, THERE_MAX_KM
            return SearchAnchor(coords[0], coords[1], "there", start, mx, label=frame.place_name)
    # unresolved named place
    if glat is not None and glng is not None:
        return SearchAnchor(glat, glng, "here", HERE_START_KM, HERE_MAX_KM, label="near you")
    return None
```

> Implementer note: the `_default_geocode` body above is the intended behaviour (catalog-centroid; gazetteer/landmark coords can be layered in when their coordinate accessors are confirmed). Tests inject `geocode`, so this isn't exercised in unit tests — verify it imports cleanly and wire the gazetteer/landmark coordinate lookup if those modules expose centroids; otherwise the catalog centroid stands. Remove the dead `c = ...` placeholder line.

- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/engine/location.py sling-agentic-module/tests/test_engine_location.py
git commit -m "feat(engine): location resolver -> coordinate anchor (here/there/landmark/centroid)"
```

---

### Task 4: geo retrieval (`engine/retrieve.py`)

**Files:**
- Create: `sling-agentic-module/src/services/finder/engine/retrieve.py`
- Test: `sling-agentic-module/tests/test_engine_retrieve.py`

**Interfaces:**
- Consumes: `SearchAnchor`, `Intent`, `Candidate` (Task 2).
- Produces: `async def retrieve(db, anchor, intent, radius_km) -> list[Candidate]` — uses Mongo `$geoNear`/`$near` from `anchor` coords, ascending distance, applying ONLY hard constraints (explicit `dietary`, `open_now`/`open_after`, `budget_max_inr`). **No area filter.** Returns `Candidate(doc, distance_km)` nearest-first. Also `def _hard_filter(intent) -> dict` (the non-geo Mongo predicate) — unit-tested directly.

- [ ] **Step 1: Write the failing test** (test the hard-filter builder directly; the geo query is integration — assert the pipeline shape via a fake)

```python
# tests/test_engine_retrieve.py
import asyncio
from src.services.finder.engine.retrieve import retrieve, _hard_filter
from src.services.finder.engine.types import SearchAnchor, Intent

def test_hard_filter_only_explicit_constraints_no_area():
    f = _hard_filter(Intent(dietary=["veg"], budget_max_inr=500))
    s = str(f)
    assert "area" not in s and "subArea" not in s          # NEVER area
    assert "veg" in s                                       # dietary hard filter present
    assert "500" in s                                       # budget cap present

def test_hard_filter_empty_when_no_constraints():
    assert _hard_filter(Intent()) == {}

class FakeColl:
    def __init__(self, docs): self._docs = docs
    def aggregate(self, pipeline):
        # emulate $geoNear: return docs already with a distance field, nearest-first
        self.captured = pipeline
        async def gen():
            for d in self._docs: yield d
        return gen()
class FakeDB:
    def __init__(self, docs): self.finderrestaurants = FakeColl(docs)

def test_retrieve_returns_candidates_nearest_first():
    docs = [{"name":"A","geo":{"coordinates":[72.87,19.30]},"_dist_m":200.0},
            {"name":"B","geo":{"coordinates":[72.88,19.31]},"_dist_m":1500.0}]
    db = FakeDB(docs)
    a = SearchAnchor(19.30, 72.87, "here", 1.5, 7.0)
    out = asyncio.run(retrieve(db, a, Intent(), 1.5))
    assert [c.doc["name"] for c in out] == ["A","B"]
    assert out[0].distance_km == 0.2
    # the pipeline must use $geoNear with the anchor coords and a maxDistance
    assert any("$geoNear" in stage for stage in db.finderrestaurants.captured)
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement**

```python
# src/services/finder/engine/retrieve.py
"""Geo nearest-first retrieval from a coordinate anchor. Hard constraints only;
NEVER an area-string filter."""
from src.services.finder.engine.types import Candidate


def _hard_filter(intent) -> dict:
    f = {}
    ands = []
    if intent.dietary:
        # match docs whose dietary tags include ALL requested (veg/jain/...)
        ands.append({"dietary": {"$all": [d.lower() for d in intent.dietary]}})
    if intent.budget_max_inr:
        ands.append({"$or": [{"perHeadInr": {"$lte": int(intent.budget_max_inr * 1.2)}},
                             {"perHeadInr": None}]})
    if intent.open_now or intent.open_after:
        ands.append({"$or": [{"google.openNow": True}, {"openNow": True}]})  # best-effort open signal
    if ands:
        f["$and"] = ands
    return f


async def retrieve(db, anchor, intent, radius_km) -> list[Candidate]:
    pipeline = [
        {"$geoNear": {
            "near": {"type": "Point", "coordinates": [anchor.lng, anchor.lat]},
            "distanceField": "_dist_m",
            "maxDistance": float(radius_km) * 1000.0,
            "spherical": True,
            "query": _hard_filter(intent),
        }},
        {"$limit": 200},
    ]
    out = []
    async for d in db.finderrestaurants.aggregate(pipeline):
        out.append(Candidate(doc=d, distance_km=round((d.get("_dist_m") or 0.0) / 1000.0, 3)))
    return out
```

> Implementer note: `$geoNear` must be the FIRST stage and requires the 2dsphere index (Task 1). It returns docs sorted by distance with `_dist_m`. The fake in the test mimics this. Confirm the real `dietary`/`perHeadInr`/open fields against the catalog when wiring; the hard filter degrades gracefully (a missing field just doesn't match the `$or`-with-null).

- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/engine/retrieve.py sling-agentic-module/tests/test_engine_retrieve.py
git commit -m "feat(engine): geo nearest-first retrieve ($geoNear, hard constraints, no area filter)"
```

---

### Task 5: ranking (`engine/rank.py`) — multi-dim gate + score + diversity + exclude-shown

**Files:**
- Create: `sling-agentic-module/src/services/finder/engine/rank.py`
- Test: `sling-agentic-module/tests/test_engine_rank.py`

**Interfaces:**
- Consumes: `Candidate`, `Intent`, `RankResult` (Task 2); `intent_grounding`-style grounded category match.
- Produces:
  - `def relevant(cand: Candidate, intent: Intent) -> bool` — multi-dimensional gate (cuisine OR vibe/occasion/ambience OR budget; pure-discovery → any real eatery).
  - `def score_one(cand: Candidate, intent: Intent) -> float` — proximity + quality + fit.
  - `def rank(candidates, intent, shown: set[str]) -> RankResult` — gate → exclude-shown → score → diversity slate; `no_match` when nothing relevant.

- [ ] **Step 1: Write the failing test**

```python
# tests/test_engine_rank.py
from src.services.finder.engine.rank import relevant, rank
from src.services.finder.engine.types import Candidate, Intent

def _c(name, cuisines, dist, **extra):
    doc = {"name": name, "slug": name.lower(), "cuisines": cuisines, "geo": {}}
    doc.update(extra)
    return Candidate(doc=doc, distance_km=dist)

HEALTH = _c("Heena's", ["Health food restaurant"], 1.3)
BAR = _c("BangTan", ["Lounge bar", "Pub"], 0.5, attributes={"ambience": ["lively", "loud"]})
COZY = _c("Cozy Cafe", ["Cafe"], 2.0, attributes={"ambience": ["cozy", "quiet", "romantic"]})

def test_cuisine_gate_drops_offcategory():
    intent = Intent(categories=["health food"])
    assert relevant(HEALTH, intent) is True
    assert relevant(BAR, intent) is False        # bar is not health food

def test_vibe_gate_uses_ambience():
    intent = Intent(mood=["cozy", "romantic"])
    assert relevant(COZY, intent) is True
    assert relevant(BAR, intent) is False        # loud bar fails cozy/romantic

def test_pure_discovery_passes_any_eatery():
    intent = Intent()                            # "surprise me"
    assert relevant(HEALTH, intent) and relevant(BAR, intent)

def test_rank_picks_nearest_relevant_and_excludes_shown():
    intent = Intent(categories=["health food"])
    PRO = _c("Pro Diet", ["Health food restaurant"], 2.3)
    r = rank([BAR, PRO, HEALTH], intent, shown=set())
    assert r.pick["name"] == "Heena's"           # nearest relevant; bar dropped
    r2 = rank([BAR, PRO, HEALTH], intent, shown={"heena's"})
    assert r2.pick["name"] == "Pro Diet"         # exclude-shown walks to next

def test_rank_no_match_when_nothing_relevant():
    r = rank([BAR], Intent(categories=["health food"]), shown=set())
    assert r.no_match is True and r.pick is None
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement**

```python
# src/services/finder/engine/rank.py
"""Multi-dimensional relevance gate + deterministic ranking + freshness."""
from src.services.finder.engine.types import RankResult

_REL_EPS = 0.0


def _text(doc) -> str:
    attrs = doc.get("attributes") or {}
    parts = [doc.get("name") or "", " ".join(doc.get("cuisines") or []),
             " ".join(attrs.get("ambience") or []), " ".join(attrs.get("audience") or []),
             " ".join(attrs.get("indian_occasions") or []),
             " ".join(doc.get("signatureDishes") or attrs.get("signature_dishes") or [])]
    return " ".join(parts).lower()


def relevant(cand, intent) -> bool:
    doc = cand.doc
    hay = _text(doc)
    dims_expressed = False
    # cuisine / dish
    cats = [c.lower() for c in (intent.categories or [])]
    if cats:
        dims_expressed = True
        if not any(c in hay for c in cats):
            return False
    # vibe / mood / ambience / occasion
    vibe = [v.lower() for v in (intent.mood or []) + (intent.ambience or [])]
    if intent.occasion:
        vibe.append(intent.occasion.lower())
    if vibe:
        dims_expressed = True
        if not any(v in hay for v in vibe):
            return False
    # budget gate (price band lean) — soft, handled in score; a hard cap is in retrieve
    if not dims_expressed:
        # pure-discovery: any real eatery passes (non-food already excluded upstream)
        return True
    return True


def score_one(cand, intent) -> float:
    doc = cand.doc
    proximity = 1.0 / (1.0 + cand.distance_km)                 # nearer is higher
    rating = float((doc.get("google") or {}).get("rating") or doc.get("rating") or 0.0)
    quality = rating / 5.0
    # quality-over-volume: a small bump capped so famous high-volume don't dominate
    fit = 0.0
    hay = _text(doc)
    for v in (intent.mood or []) + (intent.ambience or []):
        if v.lower() in hay:
            fit += 0.1
    return round(0.6 * proximity + 0.3 * quality + min(fit, 0.3), 6)


def rank(candidates, intent, shown) -> RankResult:
    rel = [c for c in candidates if relevant(c, intent)]
    rel = [c for c in rel if (c.doc.get("slug") or "").lower() not in shown]
    if not rel:
        return RankResult(no_match=True, reason="no relevant match in range")
    rel.sort(key=lambda c: score_one(c, intent), reverse=True)
    pick = rel[0].doc
    # diverse alternatives: prefer different cuisine from the pick
    pick_cuis = set((pick.get("cuisines") or [])[:1])
    alts, seen_cuis = [], set(pick_cuis)
    for c in rel[1:]:
        cu = (c.doc.get("cuisines") or ["?"])[0]
        if cu not in seen_cuis or len(alts) < 4:
            alts.append(c.doc); seen_cuis.add(cu)
        if len(alts) >= 4:
            break
    return RankResult(pick=pick, alternatives=alts, radius_used=0.0)
```

> Implementer note: the gate is substring/token over the doc's grounded text (cuisines + ambience/audience/occasion enrichment) — same hallucination-safe approach the resolver uses. Confirm the real enrichment field paths (`attributes.ambience`, `attributes.indian_occasions`, etc.) against a catalog doc and adjust `_text` if they differ. Keep weights simple; they get tuned against the real catalog in the orchestrator phase.

- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/engine/rank.py sling-agentic-module/tests/test_engine_rank.py
git commit -m "feat(engine): multi-dim relevance gate + ranking + exclude-shown + diversity"
```

---

### Task 6: search state (`engine/state.py`)

**Files:**
- Create: `sling-agentic-module/src/services/finder/engine/state.py`
- Test: `sling-agentic-module/tests/test_engine_state.py`

**Interfaces:**
- Produces (best-effort, never raise):
  - `async def load_state(db, sid) -> dict` — `{intent: dict, anchor: dict, shown: [slug]}` or `{}`.
  - `async def save_state(db, sid, device, *, intent: dict, anchor: dict, add_shown: list[str]) -> None` — upsert; `add_shown` appends (deduped, capped ~60).
- Collection: `finderenginestate` keyed by `sessionId`.

- [ ] **Step 1: Write the failing test** (FakeColl supporting find_one + update_one with $set/$addToSet-ish)

```python
# tests/test_engine_state.py
import asyncio
from src.services.finder.engine import state as S

class FakeColl:
    def __init__(self): self.doc = None
    async def find_one(self, flt): return self.doc
    async def update_one(self, flt, update, upsert=False):
        if self.doc is None: self.doc = {"sessionId": flt["sessionId"], "shown": []}
        self.doc.update(update.get("$set", {}))
        for k, v in update.get("$push", {}).items():
            self.doc.setdefault(k, [])
            each = v.get("$each", []); self.doc[k] = (self.doc[k] + each)[-v.get("$slice", 60):] if v.get("$slice",0)>=0 else self.doc[k]+each
class FakeDB:
    finderenginestate = FakeColl()

def test_save_then_load_roundtrip(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(S, "_db", lambda: db)
    asyncio.run(S.save_state(db, "s1", "dev", intent={"categories":["cafe"]}, anchor={"lat":19.3}, add_shown=["a","b"]))
    st = asyncio.run(S.load_state(db, "s1"))
    assert st["intent"]["categories"] == ["cafe"] and st["shown"] == ["a","b"]
    asyncio.run(S.save_state(db, "s1", "dev", intent={"categories":["cafe"]}, anchor={"lat":19.3}, add_shown=["c"]))
    st2 = asyncio.run(S.load_state(db, "s1"))
    assert st2["shown"] == ["a","b","c"]

def test_load_missing_returns_empty(monkeypatch):
    db = FakeDB(); monkeypatch.setattr(S, "_db", lambda: db)
    assert asyncio.run(S.load_state(db, "nope")) == {}
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement**

```python
# src/services/finder/engine/state.py
"""Per-session search state: accumulated intent + anchor + shown slugs. Best-effort."""
import logging
from datetime import datetime
log = logging.getLogger(__name__)
_SHOWN_CAP = 60


def _db():
    from src.services.finder.coverage import _db as _coverage_db
    return _coverage_db()


async def load_state(db, sid) -> dict:
    if not sid:
        return {}
    try:
        doc = await db.finderenginestate.find_one({"sessionId": sid})
    except Exception as e:  # noqa: BLE001
        log.warning("load_state failed: %s", e); return {}
    if not doc:
        return {}
    return {"intent": doc.get("intent") or {}, "anchor": doc.get("anchor") or {},
            "shown": list(doc.get("shown") or [])}


async def save_state(db, sid, device, *, intent, anchor, add_shown) -> None:
    if not sid:
        return
    try:
        update = {"$set": {"intent": intent, "anchor": anchor, "device": device,
                           "updatedAt": datetime.utcnow()}}
        if add_shown:
            update["$push"] = {"shown": {"$each": list(add_shown), "$slice": -_SHOWN_CAP}}
        await db.finderenginestate.update_one({"sessionId": sid}, update, upsert=True)
    except Exception as e:  # noqa: BLE001
        log.warning("save_state failed: %s", e)
```

- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/engine/state.py sling-agentic-module/tests/test_engine_state.py
git commit -m "feat(engine): per-session search state (intent+anchor+shown, best-effort)"
```

---

## PHASE B — the LLM brain, voice, place-question

### Task 7: understand-turn (`engine/understand.py`) — the LLM brain

**Files:**
- Create: `sling-agentic-module/src/services/finder/engine/understand.py`
- Test: `sling-agentic-module/tests/test_engine_understand.py`

**Interfaces:**
- Consumes: `intent_grounding.food_categories` (grounding), `llm_client.complete` (the call), `TurnUnderstanding`/`Intent`/`LocationFrame` (types).
- Produces:
  - `def understand_turn(message, state, gps_present, memory_hint, grounding) -> TurnUnderstanding` — builds the prompt, calls the LLM (via `_llm_json`, monkeypatched in tests), parses+coerces to `TurnUnderstanding`; on any failure returns a minimal rules fallback (never raises).
  - `def _llm_json(system, user) -> str` — the gpt-4o-mini call (reads key from settings; temperature=0).
  - `def _to_turn(data: dict) -> TurnUnderstanding` — coerce JSON → typed (lists are lists, enums validated).

- [ ] **Step 1: Write the failing test**

```python
# tests/test_engine_understand.py
from src.services.finder.engine import understand as U

def _stub(monkeypatch, payload):
    import json
    monkeypatch.setattr(U, "_llm_json", lambda s, u: json.dumps(payload))

def test_new_search_with_vibe_and_budget(monkeypatch):
    _stub(monkeypatch, {"turn_type":"new_search",
        "intent":{"mood":["cozy","romantic"],"budget_max_inr":1500},
        "location":{"mode":"here"},"language":"en"})
    t = U.understand_turn("cozy romantic date under 1500", state={}, gps_present=True,
                          memory_hint="", grounding=["cafe"])
    assert t.turn_type == "new_search" and t.intent.budget_max_inr == 1500
    assert "cozy" in t.intent.mood and t.location.mode == "here"

def test_more_turn_is_routed(monkeypatch):
    _stub(monkeypatch, {"turn_type":"more","intent":{},"location":{"mode":"here"}})
    assert U.understand_turn("any more places?", {"intent":{"mood":["cozy"]}}, True, "", []).turn_type == "more"

def test_place_question(monkeypatch):
    _stub(monkeypatch, {"turn_type":"place_question","intent":{},"location":{"mode":"unspecified"},
        "place_query":{"name":"chadhas","sub_question":"what_to_order"}})
    t = U.understand_turn("what to order at chadhass", {}, True, "", [])
    assert t.turn_type == "place_question" and t.place_query["name"] == "chadhas"

def test_scalar_coerced_to_list(monkeypatch):
    _stub(monkeypatch, {"turn_type":"new_search","intent":{"categories":"health food"},"location":{"mode":"here"}})
    t = U.understand_turn("salads", {}, True, "", ["health food"])
    assert t.intent.categories == ["health food"]

def test_llm_failure_falls_back_to_rules(monkeypatch):
    def boom(s,u): raise RuntimeError("down")
    monkeypatch.setattr(U, "_llm_json", boom)
    t = U.understand_turn("cozy date", {}, True, "", [])
    assert t.turn_type in ("new_search","chit_chat") and isinstance(t.intent.mood, list)
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement** (system prompt + call + coercion + fallback; full code)

```python
# src/services/finder/engine/understand.py
"""The LLM brain: understand + route + language, in full context. No keyword routers."""
import json, logging, re
from src.services.finder.engine.types import TurnUnderstanding, Intent, LocationFrame
log = logging.getLogger(__name__)
_MODEL = "gpt-4o-mini"
_TURN_TYPES = {"new_search","refine","more","widen","place_question","chit_chat"}
_LIST_FIELDS = ("categories","mood","ambience","dietary")

def _sys(grounding: list[str]) -> str:
    cats = ", ".join(grounding[:60]) if grounding else ""
    return (
        "You are the brain of a Mumbai restaurant chat concierge. Read the FULL "
        "conversation state and the new message and output STRICT JSON describing "
        "THIS turn. Understand Hinglish and English natively. Never hardcode; reason.\n"
        "Fields:\n"
        "- turn_type: one of new_search|refine|more|widen|place_question|chit_chat. "
        "'more' = show more of the same; 'refine' = adjust the current search "
        "(cheaper/cozier/different/another area); 'widen' = search a wider radius; "
        "'place_question' = asking about ONE named venue; 'chit_chat' = greeting/meta/off-topic.\n"
        "- intent: {categories[], mood[], ambience[], occasion, group_size, "
        "budget_lean(value|mid|premium), budget_max_inr, dietary[], open_now, open_after}. "
        "On refine/more/widen, MERGE with the prior intent in the state. dietary ONLY "
        "if explicitly stated (veg/jain/vegan/non-veg/eggless/halal) — NEVER infer it.\n"
        "- location: {mode: here|there|unspecified, place_name, place_kind: area|landmark|landmark_category}. "
        "'near me'/no place = here; a named area/landmark = there; 'a beach'/'a mall' = landmark_category.\n"
        "- place_query: {name, sub_question: what_to_order|reviews|best_seller|timings|general} for place_question.\n"
        "- language: 'en' or 'hi-en' (Hinglish).\n"
        f"For `categories`, prefer these real catalog categories when a cuisine/dish is implied "
        f"(you may also use a standard name not listed): {cats}.\n"
        "Output ONLY the JSON object."
    )

def _user(message: str, state: dict, gps_present: bool, memory_hint: str) -> str:
    return json.dumps({
        "message": message,
        "current_search": state.get("intent") or {},
        "current_location": state.get("anchor") or {},
        "shown_count": len(state.get("shown") or []),
        "gps_available": gps_present,
        "diner_taste": memory_hint or "",
    }, ensure_ascii=False)

def _llm_json(system: str, user: str) -> str:
    import os
    from langchain_openai import ChatOpenAI
    from langchain_core.messages import SystemMessage, HumanMessage
    from src.config.settings import settings
    key = (getattr(settings, "openai_api_key", None) or os.environ.get("OPENAI_API_KEY"))
    llm = ChatOpenAI(model=_MODEL, api_key=key, temperature=0, max_tokens=500, timeout=20, max_retries=1)
    r = llm.invoke([SystemMessage(content=system), HumanMessage(content=user)])
    return r.content if isinstance(r.content, str) else str(r.content)

def _as_list(v):
    if v is None: return []
    if isinstance(v, list): return [x for x in v if x]
    return [v]

def _to_turn(data: dict) -> TurnUnderstanding:
    ti = data.get("intent") or {}
    intent = Intent(
        categories=_as_list(ti.get("categories")), mood=_as_list(ti.get("mood")),
        ambience=_as_list(ti.get("ambience")), occasion=ti.get("occasion"),
        group_size=ti.get("group_size"), budget_lean=ti.get("budget_lean"),
        budget_max_inr=ti.get("budget_max_inr"), dietary=_as_list(ti.get("dietary")),
        open_now=bool(ti.get("open_now")), open_after=ti.get("open_after"))
    loc = data.get("location") or {}
    frame = LocationFrame(mode=(loc.get("mode") or "unspecified"),
                          place_name=loc.get("place_name"), place_kind=loc.get("place_kind"))
    tt = data.get("turn_type")
    if tt not in _TURN_TYPES: tt = "new_search"
    return TurnUnderstanding(turn_type=tt, intent=intent, location=frame,
                             place_query=data.get("place_query"), language=data.get("language") or "en")

def _extract_json(text: str):
    text = re.sub(r"^```[a-zA-Z]*\n?", "", (text or "").strip())
    text = re.sub(r"\n?```$", "", text).strip()
    try:
        d = json.loads(text)
        return d if isinstance(d, dict) else None
    except Exception:  # noqa: BLE001
        return None

def _rules_fallback(message: str, state: dict) -> TurnUnderstanding:
    # minimal: keep prior intent, treat as a here search; chit_chat if it's a question/greeting
    prior = state.get("intent") or {}
    intent = Intent(categories=_as_list(prior.get("categories")), mood=_as_list(prior.get("mood")))
    tt = "chit_chat" if message.strip().endswith("?") and not prior else "new_search"
    return TurnUnderstanding(turn_type=tt, intent=intent, location=LocationFrame(mode="here"))

def understand_turn(message, state, gps_present, memory_hint, grounding) -> TurnUnderstanding:
    try:
        raw = _llm_json(_sys(grounding or []), _user(message, state or {}, gps_present, memory_hint))
        data = _extract_json(raw)
        if data is None:
            return _rules_fallback(message, state or {})
        return _to_turn(data)
    except Exception as e:  # noqa: BLE001
        log.warning("understand_turn failed -> rules fallback: %s", e)
        return _rules_fallback(message, state or {})
```

- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/engine/understand.py sling-agentic-module/tests/test_engine_understand.py
git commit -m "feat(engine): LLM understand-turn brain (route+intent+location+language, fallback)"
```

---

### Task 8: voice + chips (`engine/voice.py`)

**Files:**
- Create: `sling-agentic-module/src/services/finder/engine/voice.py`
- Test: `sling-agentic-module/tests/test_engine_voice.py`

**Interfaces:**
- Consumes: `RankResult`, `Intent`; `llm_client.stream_complete` (streaming, monkeypatched in tests); the existing `sse_event` helper (import from `concierge` or a shared util).
- Produces:
  - `def _facts(result, intent, memory_hint) -> str` — grounded fact block for the LLM (pure; unit-tested).
  - `def chips(result, intent) -> list[dict]` — contextual chips (pure; unit-tested).
  - `async def stream_voice(result, intent, language, memory_hint) -> async-gen of sse events` — streams answer tokens, then chips. (Integration; verified by import + the pure helpers.)

- [ ] **Step 1: Write the failing test** (test the pure helpers; they carry the grounding + chip logic)

```python
# tests/test_engine_voice.py
from src.services.finder.engine.voice import _facts, chips
from src.services.finder.engine.types import RankResult, Intent

PICK = {"name":"Heena's","area":"Mira Road","cuisines":["Health food restaurant"],
        "distanceKm":1.3,"rating":4.5}

def test_facts_are_grounded_no_invention():
    f = _facts(RankResult(pick=PICK), Intent(categories=["health food"]), "veg · Mahavir Nagar")
    assert "Heena's" in f and "Mira Road" in f and "1.3" in f
    assert "veg · Mahavir Nagar" in f      # memory hint passed for natural reference

def test_chips_after_pick_offer_useful_next_steps():
    cs = [c["value"] for c in chips(RankResult(pick=PICK), Intent())]
    assert "show me more options" in cs and any("cheaper" in c or "500" in c for c in cs)

def test_chips_on_no_match_offer_widen():
    cs = [c["value"] for c in chips(RankResult(no_match=True), Intent(categories=["health food"]))]
    assert "widen the search" in cs
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement** (facts + chips + the streaming generator; persona prompt; language mirror)

```python
# src/services/finder/engine/voice.py
"""LLM voice + contextual chips. Grounded, language-mirroring, streamed word-by-word."""
import logging
from src.services.finder.engine.types import RankResult, Intent
log = logging.getLogger(__name__)

_PERSONA = (
    "You are a warm, opinionated Mumbai food-friend — a real two-way conversation, "
    "not a search box. React, be specific, a little banter is good. Ground EVERY claim "
    "in the facts given; never invent dishes, ratings, or places. Mirror the diner's "
    "language (reply in Hinglish if they used Hinglish). 2-4 sentences, then stop."
)

def _facts(result, intent, memory_hint) -> str:
    if result.no_match:
        asked = (intent.categories or intent.mood or ["that"])[0]
        return (f"No genuinely matching '{asked}' place was found near the diner. Be honest "
                f"and offer to widen the search or try something else. Diner taste: {memory_hint}")
    p = result.pick or {}
    dishes = p.get("signatureDishes") or (p.get("attributes") or {}).get("signature_dishes") or []
    return (
        f"Pick: {p.get('name')}\nArea: {p.get('area') or '—'}\n"
        f"Cuisines: {', '.join(p.get('cuisines') or []) or '—'}\n"
        f"Rating: {(p.get('google') or {}).get('rating') or p.get('rating') or '—'}\n"
        f"Distance: {p.get('distanceKm') or '—'} km\n"
        f"Signature dishes: {', '.join(dishes) or '—'}\n"
        f"Diner taste (reference naturally only if it fits): {memory_hint}"
    )

def chips(result, intent) -> list[dict]:
    if result.no_match:
        return [{"label": "widen the search", "value": "widen the search"},
                {"label": "something else", "value": "a different one"}]
    cs = [{"label": "more", "value": "show me more options"},
          {"label": "different", "value": "a different one"}]
    if not intent.budget_max_inr:
        cs.append({"label": "cheaper", "value": "something cheaper, under 500"})
    if not intent.open_now:
        cs.append({"label": "open now", "value": "open now"})
    cs.append({"label": "a bit further", "value": "widen the search"})
    return cs

async def stream_voice(result, intent, language, memory_hint):
    from src.services.finder.concierge import sse_event           # reuse SSE helper
    from src.services.finder.llm_client import stream_complete
    facts = _facts(result, intent, memory_hint or "")
    got = False
    try:
        async for tok in stream_complete(_PERSONA, facts, max_tokens=160):
            if tok:
                got = True
                yield sse_event("token", {"text": tok})
    except Exception as e:  # noqa: BLE001
        log.warning("voice stream failed: %s", e)
    if not got:
        name = (result.pick or {}).get("name") if not result.no_match else None
        yield sse_event("token", {"text": (f"{name} looks like your spot." if name
                                            else "Couldn't find a match nearby — want me to widen?")})
    if not result.no_match and result.pick:
        yield sse_event("card", {"pick": result.pick, "backups": result.alternatives})
    yield sse_event("chips", {"chips": chips(result, intent)})
```

> Implementer note: confirm `sse_event` is importable from `concierge` (it is used throughout it); if it lives in a util module, import from there. `stream_complete` yields text chunks. Card shape here is minimal — align it with the PWA's expected public card shape (reuse `response_utils.public_recommend_dict`-style shaping in the orchestrator if needed).

- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/engine/voice.py sling-agentic-module/tests/test_engine_voice.py
git commit -m "feat(engine): voice + contextual chips (grounded, language-mirroring, streamed)"
```

---

### Task 9: place-question (`engine/place.py`) — typo-tolerant venue lookup

**Files:**
- Create: `sling-agentic-module/src/services/finder/engine/place.py`
- Test: `sling-agentic-module/tests/test_engine_place.py`

**Interfaces:**
- Produces: `async def resolve_venue(db, name) -> dict | None` — typo-tolerant catalog lookup (Atlas `$search` fuzzy if available, else regex + difflib fuzzy fallback), apostrophe-insensitive; `None` if no confident match. Reuses any existing `name_search` if present.

- [ ] **Step 1: Write the failing test** (fake catalog; fuzzy match "chadhass" → "Chadha's")

```python
# tests/test_engine_place.py
import asyncio
from src.services.finder.engine import place as P

class FakeColl:
    def __init__(self, docs): self._docs = docs
    def find(self, flt, proj=None):
        async def gen():
            for d in self._docs: yield d
        return gen()
class FakeDB:
    def __init__(self, docs): self.finderrestaurants = FakeColl(docs)

DOCS = [{"name":"Chadha's","slug":"chadhas"},{"name":"Therapy Bar","slug":"therapy"}]

def test_resolves_typo_to_venue(monkeypatch):
    db = FakeDB(DOCS)
    out = asyncio.run(P.resolve_venue(db, "chadhass"))
    assert out and out["slug"] == "chadhas"

def test_apostrophe_insensitive(monkeypatch):
    out = asyncio.run(P.resolve_venue(FakeDB(DOCS), "chadhas"))
    assert out["slug"] == "chadhas"

def test_no_confident_match_returns_none():
    out = asyncio.run(P.resolve_venue(FakeDB(DOCS), "zzz nonexistent"))
    assert out is None
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement** (regex candidate fetch + difflib confidence)

```python
# src/services/finder/engine/place.py
"""Typo-tolerant venue resolution for place-questions. Hallucination-safe."""
import difflib, logging
log = logging.getLogger(__name__)
_CONF = 0.6

def _norm(s: str) -> str:
    return (s or "").lower().replace("'", "").replace("’", "").strip()

async def resolve_venue(db, name) -> dict | None:
    q = _norm(name)
    if len(q) < 3:
        return None
    # candidate fetch: loose regex on the first token (cheap), then fuzzy rank in-process
    token = q.split()[0]
    cur = db.finderrestaurants.find(
        {"name": {"$regex": token[:5], "$options": "i"}}, {"name": 1, "slug": 1, "finderSlug": 1,
        "cuisines": 1, "area": 1, "attributes": 1, "google": 1})
    best, best_score = None, 0.0
    async for d in cur:
        score = difflib.SequenceMatcher(None, q, _norm(d.get("name"))).ratio()
        if score > best_score:
            best, best_score = d, score
    return best if best_score >= _CONF else None
```

> Implementer note: if the catalog has an Atlas `$search` name index (`finder_name_search`) or an existing `name_search` helper, prefer it for the candidate fetch (faster, fuzzier) and keep the difflib confidence gate. The fake test exercises the in-process fuzzy path.

- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/engine/place.py sling-agentic-module/tests/test_engine_place.py
git commit -m "feat(engine): typo-tolerant venue resolver for place-questions"
```

---

## PHASE C — orchestration + cutover

### Task 10: orchestrator (`engine/orchestrator.py`) — wire ①→⑤ + state + memory + latency

**Files:**
- Create: `sling-agentic-module/src/services/finder/engine/orchestrator.py`
- Test: `sling-agentic-module/tests/test_engine_orchestrator.py`

**Interfaces:**
- Consumes: every engine unit (Tasks 2–9) + `taste.{load,observe,taste_hint}` + `intent_grounding.food_categories`.
- Produces: `async def run_turn(message, history, ctx, device_id, session_id) -> async-gen of SSE events` — the single concierge entrypoint. Flow:
  1. immediate `status` (thinking); parallel-prefetch state + taste memory.
  2. `understand_turn` (① — grounded; memory hint).
  3. branch on `turn_type`:
     - `place_question` → `resolve_venue` → voice (place answer) → done.
     - `chit_chat` → voice chit-chat → done.
     - else (`new_search/refine/more/widen`): merge intent with state; `resolve_anchor`; if `None` → ask-for-area (status + chips) → done; `status` searching; progressive `retrieve`+`rank` (expand radius until relevant or `max_radius_km`; `widen` jumps to a wide radius); exclude-shown from state; `voice` stream; persist state (intent+anchor+add shown); `observe` memory; done.
  - Emits `status`/heartbeat between slow steps so the client can detect stalls.

- [ ] **Step 1: Write the failing test** (stub every unit; assert routing + event sequence for a vague search and a no-GPS ask)

```python
# tests/test_engine_orchestrator.py
import asyncio
from src.services.finder.engine import orchestrator as O
from src.services.finder.engine.types import TurnUnderstanding, Intent, LocationFrame, SearchAnchor, RankResult

def _events(gen):
    async def run():
        out = []
        async for e in gen: out.append(e)
        return out
    return asyncio.run(run())

def _stub_all(monkeypatch, turn, anchor, result):
    monkeypatch.setattr(O, "_grounding", lambda: [])
    monkeypatch.setattr(O, "_load_state", lambda db, sid: _aw({}))
    monkeypatch.setattr(O, "_taste_hint", lambda db, dev: _aw(""))
    monkeypatch.setattr(O, "understand_turn", lambda *a, **k: turn)
    async def _resolve(frame, gps, **k): return anchor
    monkeypatch.setattr(O, "resolve_anchor", _resolve)
    async def _ret(db, a, intent, r): return []
    monkeypatch.setattr(O, "retrieve", _ret)
    monkeypatch.setattr(O, "rank", lambda c, i, shown: result)
    async def _save(*a, **k): return None
    monkeypatch.setattr(O, "save_state", _save)
    async def _obs(*a, **k): return None
    monkeypatch.setattr(O, "observe_memory", _obs)
    async def _voice(result, intent, lang, hint):
        yield {"event":"token","data":{"text":"hi"}}
    monkeypatch.setattr(O, "stream_voice", _voice)

def _aw(v):
    async def c(*a, **k): return v
    return c()

def test_search_emits_status_then_voice(monkeypatch):
    turn = TurnUnderstanding("new_search", Intent(categories=["cafe"]), LocationFrame(mode="here"))
    anchor = SearchAnchor(19.3, 72.8, "here", 1.5, 7.0)
    _stub_all(monkeypatch, turn, anchor, RankResult(pick={"name":"X","slug":"x"}))
    evs = _events(O.run_turn("a cafe near me", [], {"lat":19.3,"lng":72.8}, "dev", "s1"))
    types = [e["event"] for e in evs]
    assert types[0] == "status" and "token" in types and types[-1] == "done"

def test_no_gps_asks_for_area(monkeypatch):
    turn = TurnUnderstanding("new_search", Intent(), LocationFrame(mode="here"))
    _stub_all(monkeypatch, turn, None, RankResult(no_match=True))   # anchor None -> ask
    evs = _events(O.run_turn("near me", [], {}, "dev", "s1"))
    text = " ".join(str(e.get("data")) for e in evs).lower()
    assert "area" in text and any(e["event"]=="chips" for e in evs)
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement** (full orchestrator; module-level indirections so tests can monkeypatch)

```python
# src/services/finder/engine/orchestrator.py
"""The one concierge entrypoint: ①understand → ②③④ geo → ⑤voice, + state + memory."""
import asyncio, logging
from src.services.finder.concierge import sse_event
from src.services.finder.engine.understand import understand_turn
from src.services.finder.engine.location import resolve_anchor
from src.services.finder.engine.retrieve import retrieve
from src.services.finder.engine.rank import rank
from src.services.finder.engine.voice import stream_voice
from src.services.finder.engine.place import resolve_venue
from src.services.finder.engine.types import RankResult
from src.services.finder.engine import state as _state
log = logging.getLogger(__name__)

def _grounding():
    import asyncio as _a
    from src.services.finder.intent_grounding import food_categories
    from src.services.finder.coverage import _db
    try: return _a.run(food_categories(_db()))
    except Exception: return []

async def _load_state(db, sid): return await _state.load_state(db, sid)
async def _taste_hint(db, dev):
    try:
        from src.services.finder import taste
        return taste.taste_hint(await taste.load(dev))
    except Exception: return ""
async def save_state(db, sid, dev, **kw): return await _state.save_state(db, sid, dev, **kw)
async def observe_memory(dev, intent):
    try:
        from src.services.finder import taste
        # adapt engine Intent -> the taste observe signature lazily; best-effort
        await taste.observe(dev, _intent_as_query(intent))
    except Exception: pass
def _intent_as_query(intent):
    from src.services.finder.query_understanding import StructuredQuery  # reuse shape
    return StructuredQuery(raw="", cuisine_tokens=list(intent.categories or []))

_EXPAND = [1.0, 2.0, 3.5, 1.0]  # multipliers applied progressively to start_radius

async def run_turn(message, history, ctx, device_id, session_id):
    yield sse_event("status", {"state": "thinking"})
    ctx = ctx or {}
    from src.services.finder.coverage import _db
    db = _db()
    state, hint = await asyncio.gather(_load_state(db, session_id), _taste_hint(db, device_id))
    gps = (ctx.get("lat"), ctx.get("lng"))
    turn = understand_turn(message, state, gps[0] is not None, hint, _grounding())

    if turn.turn_type == "place_question" and turn.place_query:
        doc = await resolve_venue(db, turn.place_query.get("name") or "")
        res = RankResult(pick=doc, no_match=(doc is None))
        async for ev in stream_voice(res, turn.intent, turn.language, hint):
            yield ev
        yield sse_event("done", {}); return

    if turn.turn_type == "chit_chat":
        res = RankResult(no_match=True, reason="chat")
        async for ev in stream_voice(res, turn.intent, turn.language, hint):
            yield ev
        yield sse_event("done", {}); return

    anchor = await resolve_anchor(turn.location, gps)
    if anchor is None:
        yield sse_event("token", {"text": "Which area are you in? Tap one or type it."})
        yield sse_event("chips", {"chips": [{"label": a.title(), "value": a} for a in _ask_area_chips(state)]})
        yield sse_event("done", {}); return

    yield sse_event("status", {"state": "searching"})
    shown = set((s or "").lower() for s in (state.get("shown") or []))
    radius = anchor.start_radius_km if turn.turn_type != "widen" else anchor.max_radius_km
    result = RankResult(no_match=True)
    for mult in (_EXPAND if turn.turn_type != "widen" else [1.0]):
        r = min(radius * mult, anchor.max_radius_km) if turn.turn_type != "widen" else anchor.max_radius_km
        cands = await retrieve(db, anchor, turn.intent, r)
        result = rank(cands, turn.intent, shown)
        if not result.no_match:
            result.radius_used = r; break
    async for ev in stream_voice(result, turn.intent, turn.language, hint):
        yield ev
    # persist + memory (best-effort)
    add = [(result.pick or {}).get("slug")] + [(a or {}).get("slug") for a in (result.alternatives or [])]
    await save_state(db, session_id, device_id,
                     intent=turn.intent.__dict__, anchor=anchor.__dict__,
                     add_shown=[s for s in add if s])
    await observe_memory(device_id, turn.intent)
    yield sse_event("done", {})

def _ask_area_chips(state) -> list[str]:
    # the diner's recent area if known, else common Mumbai areas
    recent = ((state.get("anchor") or {}).get("label"))
    base = ["bandra", "andheri", "borivali", "powai", "lower parel"]
    return ([recent] if recent else []) + [a for a in base if a != recent]
```

> Implementer note: import `RankResult` properly (`from ...types import RankResult`) and use it instead of the inline `type(...)` shims for place/chat (the shims are illustrative — construct real `RankResult(no_match=..., pick=...)`). `observe_memory`'s `_intent_as_query` adapts the engine `Intent` to the taste `observe` signature; verify `StructuredQuery` accepts `cuisine_tokens` (it does) and keep it best-effort. Add `status`/heartbeat yields around the `retrieve`/`stream_voice` boundaries if a step exceeds a small threshold (latency spec).

- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/engine/orchestrator.py sling-agentic-module/tests/test_engine_orchestrator.py
git commit -m "feat(engine): orchestrator wiring understand->geo->voice + state + memory"
```

---

### Task 11: cutover — concierge route uses the engine; retire the old path

**Files:**
- Modify: `sling-agentic-module/src/routes/finder.py` (the `@router.post("/concierge")` handler)
- Test: `sling-agentic-module/tests/test_engine_cutover.py`

**Interfaces:**
- Consumes: `engine.orchestrator.run_turn`.
- Produces: the `/concierge` route streams `run_turn(...)` instead of `run_concierge(...)`. The old `run_concierge`/`_run_concierge_v2/_v3` and the keyword routers remain in the tree but are **no longer called** (dead; removed in a follow-up cleanup commit to keep this diff reviewable). No `FINDER_CONCIERGE_V*`/`FINDER_RANKING_V*` reads remain on the live path.

- [ ] **Step 1: Write the failing test** (the route handler calls the engine)

```python
# tests/test_engine_cutover.py
import inspect
from src.routes import finder as F

def test_concierge_route_uses_engine_run_turn():
    src = inspect.getsource(F.concierge)
    assert "run_turn" in src                      # engine entrypoint wired
    assert "run_concierge(" not in src            # old entrypoint no longer called
```

- [ ] **Step 2: Run → FAIL.**

- [ ] **Step 3: Implement** — in `routes/finder.py`, change the concierge handler body:

```python
@router.post("/concierge")
async def concierge(req: ConciergeRequest, x_finder_device_id: str | None = Header(default=None)):
    """Streaming AI concierge (SSE). Anonymous, device-id scoped. New engine."""
    device_id = x_finder_device_id or "anon"
    ctx = req.context.model_dump(exclude_none=True) if req.context else {}
    history = [t.model_dump() for t in req.history]
    from src.services.finder.engine.orchestrator import run_turn
    return EventSourceResponse(
        run_turn(req.message, history, ctx, device_id, req.sessionId)
    )
```

(Remove the `from src.services.finder.concierge import run_concierge` import if now unused on this route; leave the module in place.)

- [ ] **Step 4: Run → PASS** + import smoke:
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -c "import src.routes.finder; print('route imports OK')"
```

- [ ] **Step 5: Run the full engine suite + import smoke; confirm zero NEW failures vs baseline:**
```bash
cd /Users/dashdub/Documents/SaaS/restrobomb-finder-study/sling-agentic-module && \
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_engine_*.py -q
```

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/routes/finder.py sling-agentic-module/tests/test_engine_cutover.py
git commit -m "feat(engine): cut /concierge over to the new engine (retire old keyword path)"
```

---

## Deploy / runbook (after all tasks)

1. Run the index migration once against prod: `PYTHONPATH=. python scripts/migrate_finder_2dsphere.py`.
2. Brain restart. Needs `OPENAI_API_KEY` on the brain box.
3. **Live acceptance** against real coordinates (Mira Bhayandar): "salads and bowls near me" → nearest health spot (not bar/Wadala); "surprise me" ×3 → 3 different sets; "cozy romantic date under 1500" → cozy/in-budget, not a bar; "what to order at chadhass" → resolves venue; near-me with GPS denied → asks for area.
4. Rollback (if needed) = `git revert` the cutover commit (the old `run_concierge` is still in the tree) or restore the backup branch.
5. Follow-up cleanup PR: delete the dead `run_concierge`/`_v2`/`_v3` + keyword routers + the `FINDER_CONCIERGE_V*`/`FINDER_RANKING_V*` flags.

## Post-build tuning (not blocking; in the orchestrator phase)

- Tune the rank weights (proximity/quality/fit), the diversity MMR, and the quality-over-volume curve against the real catalog.
- Confirm the real enrichment field paths used by `rank._text` and `retrieve._hard_filter`.
- Add `status`/heartbeat emission thresholds for the slow-internet toast signal.
- **Understanding LRU cache** keyed on `(normalized message + context signature)` — the latency win for repeated top queries; add once correctness is proven.
- **Area-corridor queries** ("borivali to kandivali") currently resolve to one anchor (the brain picks the dominant area); a true two-point span (midpoint anchor + wider radius) is a future enhancement.
