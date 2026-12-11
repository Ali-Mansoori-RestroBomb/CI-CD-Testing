# Sling Floor-Signals — Plan 2: External Context + rush_prep

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Give Sling awareness of the *outside world* — a curated **Indian festival calendar** (buildable now) + **weather** (API-keyed, graceful) — and surface it as the floor **`rush_prep`** signal: "Kal Diwali → mithai prep karo", "Baarish → chai/pakora demand".

**Architecture:** A shared `external_context` service (`get_festival_context` from a curated JSON; `get_weather` from a keyed API by the restaurant's city). The floor engine's `_rush_prep_signals` reads it; `compute_floor_signals` fetches it and passes it in. Deterministic (festivals) + graceful (weather). Also consumed later by predictive + marketing.

**Tech Stack:** Python 3 (brain) · MongoDB (restaurant city) · `pytest`.

**Spec:** `docs/superpowers/specs/2026-07-10-sling-floor-signals-design.md`. Builds on Plan 1 (`floor_signals.py`, `compute_floor_signals`).

## Global Constraints
- **Festivals fully deterministic + testable** — a curated JSON, no external dep. Dates are a maintained seed (lunar ones approximate; correct over time). Each entry: `{name, date (YYYY-MM-DD), regions, food}`.
- **Weather graceful** — no `WEATHER_API_KEY` env var / no city → `get_weather` returns `None`; any API failure → `None`. Never raises.
- **Deterministic, no LLM.** Hinglish message templates.
- **`rush_prep` roles = `["manager","floor"]`** (kitchen is in the floor bucket) — a prep heads-up. Restraint still caps the whole feed at 3.
- **now-injectable:** functions take an optional `now` for testability (default `datetime.now(timezone.utc)`).
- Reuse `_get_db`/`_parse_rid` (owner_tools) for the restaurant city lookup. Collection `restaurants`, field `city`.

## File Structure
- Create `sling-agentic-module/src/data/indian_festivals.json` — curated calendar.
- Create `sling-agentic-module/src/services/external_context.py` — festival + weather + assembler.
- Modify `sling-agentic-module/src/orchestrator/floor_signals.py` — `_rush_prep_signals` + wire into `compute_floor_signals`.
- Tests: `tests/test_external_context.py`; extend `tests/test_floor_signals.py`.

Test runner: `cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <file> -q`

---

### Task 1: Festival calendar + `get_festival_context`

**Files:** Create `sling-agentic-module/src/data/indian_festivals.json` + `sling-agentic-module/src/services/external_context.py`; Test `tests/test_external_context.py`.

**Interfaces — Produces:** `get_festival_context(today: date, within_days: int = 3) -> list[dict]` — festivals whose date ∈ `[today, today+within_days]`, sorted by date, each with an added `days_away: int`.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_external_context.py
from datetime import date
from src.services.external_context import get_festival_context

def test_festival_within_window():
    # Diwali 2026-11-08 is in the seed
    out = get_festival_context(date(2026, 11, 6), within_days=3)
    names = [f["name"] for f in out]
    assert "Diwali" in names
    diwali = [f for f in out if f["name"] == "Diwali"][0]
    assert diwali["days_away"] == 2 and diwali.get("food")

def test_festival_none_when_far():
    assert get_festival_context(date(2026, 6, 15), within_days=3) == []

def test_festival_today_is_zero_days():
    out = get_festival_context(date(2026, 11, 8), within_days=0)
    assert out and out[0]["name"] == "Diwali" and out[0]["days_away"] == 0
```

- [ ] **Step 2: Run to verify fail** — `... -m pytest tests/test_external_context.py -q` → FAIL.

- [ ] **Step 3: Implement**
`src/data/indian_festivals.json` (a maintained seed — plausible 2026 dates; lunar ones approximate, correct as needed):
```json
[
  {"name":"Makar Sankranti / Pongal","date":"2026-01-14","regions":["national"],"food":"til-gud sweets, pongal, chikki"},
  {"name":"Republic Day","date":"2026-01-26","regions":["national"],"food":"tricolor specials, family thali"},
  {"name":"Maha Shivratri","date":"2026-02-15","regions":["national"],"food":"vrat / falahar — sabudana, fruit, no onion-garlic"},
  {"name":"Holi","date":"2026-03-03","regions":["national"],"food":"thandai, gujiya, snacks, cold drinks"},
  {"name":"Ugadi / Gudi Padwa","date":"2026-03-19","regions":["south","maharashtra"],"food":"festive thali, puran poli"},
  {"name":"Eid-ul-Fitr","date":"2026-03-21","regions":["national"],"food":"biryani, sheer khurma, kebabs, haleem"},
  {"name":"Baisakhi","date":"2026-04-13","regions":["punjab","north"],"food":"punjabi thali, lassi, chole-bhature"},
  {"name":"Eid-ul-Adha (Bakrid)","date":"2026-05-27","regions":["national"],"food":"mutton biryani, kebabs, korma"},
  {"name":"Raksha Bandhan","date":"2026-08-28","regions":["national"],"food":"sweets, family meals, gift boxes"},
  {"name":"Janmashtami","date":"2026-09-04","regions":["national"],"food":"makhan-mishri, vrat food, panjiri"},
  {"name":"Ganesh Chaturthi","date":"2026-09-14","regions":["maharashtra","west"],"food":"modak, festive thali, laddoo"},
  {"name":"Navratri (start)","date":"2026-10-11","regions":["national"],"food":"vrat / falahar — sabudana, kuttu, no onion-garlic"},
  {"name":"Dussehra","date":"2026-10-20","regions":["national"],"food":"jalebi, festive sweets, fafda"},
  {"name":"Karva Chauth","date":"2026-10-29","regions":["north"],"food":"sargi thali, festive sweets"},
  {"name":"Dhanteras","date":"2026-11-06","regions":["national"],"food":"mithai, dry fruits, gift boxes"},
  {"name":"Diwali","date":"2026-11-08","regions":["national"],"food":"mithai, dry-fruit boxes, festive thali, snacks"},
  {"name":"Bhai Dooj","date":"2026-11-10","regions":["national"],"food":"sweets, family lunch"},
  {"name":"Chhath Puja","date":"2026-11-15","regions":["bihar","east"],"food":"thekua, prasad, seasonal fruit"},
  {"name":"Christmas","date":"2026-12-25","regions":["national"],"food":"plum cake, roast, desserts, hot chocolate"},
  {"name":"New Year's Eve","date":"2026-12-31","regions":["national"],"food":"party platters, combos, cocktails/mocktails"},
  {"name":"Makar Sankranti / Pongal","date":"2027-01-14","regions":["national"],"food":"til-gud sweets, pongal, chikki"}
]
```
`src/services/external_context.py`:
```python
"""External context — Sling's awareness of the outside world (festivals + weather).

Festivals: a curated Indian calendar (deterministic). Weather: a keyed API by the restaurant's
city (graceful — None without a key/city). Consumed by the floor rush_prep signal (and later
predictive demand + marketing).
"""

import json
import os
from datetime import date, datetime, timezone
from pathlib import Path

import structlog

log = structlog.get_logger()

_FESTIVALS_PATH = Path(__file__).parent.parent / "data" / "indian_festivals.json"
_festivals_cache = None


def _load_festivals() -> list[dict]:
    global _festivals_cache
    if _festivals_cache is None:
        try:
            _festivals_cache = json.loads(_FESTIVALS_PATH.read_text())
        except Exception as e:
            log.warning("festivals_load_failed", error=str(e)[:120])
            _festivals_cache = []
    return _festivals_cache


def get_festival_context(today: date, within_days: int = 3) -> list[dict]:
    out = []
    for f in _load_festivals():
        try:
            fd = date.fromisoformat(f["date"])
        except Exception:
            continue
        days = (fd - today).days
        if 0 <= days <= within_days:
            out.append({**f, "days_away": days})
    out.sort(key=lambda x: x["days_away"])
    return out
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit**
```bash
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain add sling-agentic-module/src/data/indian_festivals.json sling-agentic-module/src/services/external_context.py sling-agentic-module/tests/test_external_context.py
git -C /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/consultant_brain commit -m "feat(external): Indian festival calendar + get_festival_context (curated, deterministic)"
```

---

### Task 2: `get_weather` (graceful) + `get_external_context` assembler

**Files:** Modify `sling-agentic-module/src/services/external_context.py`; extend `tests/test_external_context.py`.

**Interfaces — Produces:**
- `async def get_weather(restaurant_id: str) -> dict | None` — `{temp_c, condition ∈ {"rain","hot","cold","clear","other"}, desc}` or `None` (no key / no city / any failure). Uses `WEATHER_API_KEY` env var + the restaurant's `city`.
- `async def get_external_context(restaurant_id: str, now: datetime | None = None) -> dict` — `{"festival": [...], "weather": {...}|None}` (festival within 3 days; weather best-effort).

- [ ] **Step 1: Write the failing test**
```python
# tests/test_external_context.py — append
import asyncio
from unittest.mock import patch, AsyncMock
from src.services import external_context as EC

def test_weather_none_without_key(monkeypatch):
    monkeypatch.delenv("WEATHER_API_KEY", raising=False)
    async def go():
        return await EC.get_weather("r1")
    assert asyncio.run(go()) is None

def test_external_context_assembles(monkeypatch):
    from datetime import datetime, timezone
    monkeypatch.delenv("WEATHER_API_KEY", raising=False)   # weather None
    async def go():
        return await EC.get_external_context("r1", now=datetime(2026, 11, 7, 12, 0, tzinfo=timezone.utc))
    ctx = asyncio.run(go())
    assert "Diwali" in [f["name"] for f in ctx["festival"]]   # within 3 days
    assert ctx["weather"] is None                             # no key
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — append. **Confirm the restaurant city read** uses `_get_db`/`_parse_rid` from `src.tools.owner_tools` and the `restaurants` collection `city` field.
```python
from src.tools.owner_tools import _get_db, _parse_rid


async def _restaurant_city(restaurant_id: str) -> str | None:
    db = _get_db()
    if db is None:
        return None
    try:
        r = await db["restaurants"].find_one({"_id": _parse_rid(restaurant_id)}, {"city": 1})
        return (r or {}).get("city")
    except Exception:
        return None


def _classify_weather(temp_c: float, main: str) -> str:
    m = (main or "").lower()
    if "rain" in m or "drizzle" in m or "thunder" in m:
        return "rain"
    if temp_c >= 34:
        return "hot"
    if temp_c <= 12:
        return "cold"
    if "clear" in m:
        return "clear"
    return "other"


async def get_weather(restaurant_id: str) -> dict | None:
    key = os.environ.get("WEATHER_API_KEY")
    if not key:
        return None
    city = await _restaurant_city(restaurant_id)
    if not city:
        return None
    try:
        import httpx
        url = "https://api.openweathermap.org/data/2.5/weather"
        async with httpx.AsyncClient(timeout=6.0) as c:
            resp = await c.get(url, params={"q": f"{city},IN", "appid": key, "units": "metric"})
        if resp.status_code != 200:
            return None
        d = resp.json()
        temp = float(d["main"]["temp"])
        main = (d.get("weather") or [{}])[0].get("main", "")
        return {"temp_c": round(temp, 1), "condition": _classify_weather(temp, main), "desc": main}
    except Exception as e:
        log.warning("weather_fetch_failed", error=str(e)[:120])
        return None


async def get_external_context(restaurant_id: str, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    festival = get_festival_context(now.date(), within_days=3)
    weather = await get_weather(restaurant_id)
    return {"festival": festival, "weather": weather}
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(external): get_weather (keyed, graceful) + get_external_context assembler`)

---

### Task 3: `_rush_prep_signals` (pure)

**Files:** Modify `sling-agentic-module/src/orchestrator/floor_signals.py`; extend `tests/test_floor_signals.py`.

**Interfaces — Produces:** `_rush_prep_signals(external: dict) -> list[dict]` — one `rush_prep` FloorSignal from festival (priority) or weather; `[]` when neither warrants prep. `external` shape = `{"festival": [...], "weather": {...}|None}`.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_floor_signals.py — append
def test_rush_prep_from_festival():
    ext = {"festival": [{"name": "Diwali", "days_away": 1, "food": "mithai, gift boxes"}], "weather": None}
    sigs = F._rush_prep_signals(ext)
    assert sigs and sigs[0]["type"] == "rush_prep"
    assert "Diwali" in sigs[0]["message"] and "mithai" in sigs[0]["message"]
    assert sigs[0]["roles"] == ["manager", "floor"]

def test_rush_prep_from_weather_rain_when_no_festival():
    ext = {"festival": [], "weather": {"condition": "rain", "temp_c": 24}}
    sigs = F._rush_prep_signals(ext)
    assert sigs and "baarish" in sigs[0]["message"].lower()

def test_rush_prep_silent_when_nothing():
    assert F._rush_prep_signals({"festival": [], "weather": {"condition": "clear", "temp_c": 25}}) == []
    assert F._rush_prep_signals({"festival": [], "weather": None}) == []
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — append to `floor_signals.py`:
```python
def _rush_prep_signals(external: dict) -> list[dict]:
    fests = (external or {}).get("festival") or []
    weather = (external or {}).get("weather")
    msg = sub = None
    if fests:
        f = fests[0]
        when = "aaj" if f.get("days_away") == 0 else ("kal" if f.get("days_away") == 1 else f"{f.get('days_away')} din mein")
        msg = f"{f['name']} {when} — demand up. {f.get('food', 'festive items')} prep karo."
        sub = "festival · advance prep"
    elif weather and weather.get("condition") == "rain":
        msg = "Baarish aa rahi — chai / coffee / pakora demand badhega. Prep + delivery ready."
        sub = "weather · rain"
    elif weather and weather.get("condition") == "hot":
        msg = "Garmi hai — cold drinks, ice, coffee ready rakho."
        sub = "weather · hot"
    if not msg:
        return []
    return [{
        "id": "rush_prep",
        "type": "rush_prep",
        "severity": "good",
        "roles": ["manager", "floor"],
        "urgency": 0.55,
        "message": msg,
        "sub": sub,
        "action": None,
    }]
```

- [ ] **Step 4: Run to verify pass** → passed.

- [ ] **Step 5: Commit** (`feat(floor): rush_prep signal from festival + weather (pure)`)

---

### Task 4: Wire external context into `compute_floor_signals`

**Files:** Modify `sling-agentic-module/src/orchestrator/floor_signals.py`; extend `tests/test_floor_signals.py`.

**Interfaces — Consumes:** `get_external_context` (Task 2), `_rush_prep_signals` (Task 3). `compute_floor_signals` now also fetches external context and runs the rush_prep builder — fault-tolerant.

- [ ] **Step 1: Write the failing test**
```python
# tests/test_floor_signals.py — append
def test_compute_includes_rush_prep_from_external():
    live = {"mode": "normal", "openSpots": 1, "hourOrders": 4, "alerts": []}
    ext = {"festival": [{"name": "Diwali", "days_away": 1, "food": "mithai"}], "weather": None}
    async def go():
        with patch.object(F, "compute_live_state", new=AsyncMock(return_value=live)), \
             patch.object(F, "get_external_context", new=AsyncMock(return_value=ext)), \
             patch.object(F, "get_profile", new=AsyncMock(return_value=None)):
            return await F.compute_floor_signals("r1", "manager")
    out = asyncio.run(go())
    assert any(s["type"] == "rush_prep" for s in out["signals"])

def test_compute_survives_external_failure():
    live = {"mode": "busy", "openSpots": 3, "hourOrders": 9, "alerts": []}
    async def boom(*a, **k):
        raise RuntimeError("weather down")
    async def go():
        with patch.object(F, "compute_live_state", new=AsyncMock(return_value=live)), \
             patch.object(F, "get_external_context", new=AsyncMock(side_effect=boom)), \
             patch.object(F, "get_profile", new=AsyncMock(return_value=None)):
            return await F.compute_floor_signals("r1", "manager")
    out = asyncio.run(go())
    assert any(s["type"] == "pace" for s in out["signals"])   # list survives; ambient signals still there
```

- [ ] **Step 2: Run to verify fail** → FAIL.

- [ ] **Step 3: Implement** — add the import `from src.services.external_context import get_external_context` to `floor_signals.py`, and update `compute_floor_signals` to fetch external context (fault-tolerant) and run `_rush_prep_signals`:
```python
async def compute_floor_signals(restaurant_id: str, role: str) -> dict:
    try:
        live = await compute_live_state(restaurant_id)
    except Exception as e:
        log.warning("floor_live_failed", error=str(e))
        return {"signals": []}
    external = {}
    try:
        external = await get_external_context(restaurant_id)
    except Exception as e:
        log.warning("floor_external_failed", error=str(e))
    signals: list[dict] = []
    for builder in (_forgotten_tab_signals, _pace_signals, _slow_hour_signals):
        try:
            signals.extend(builder(live))
        except Exception as e:
            log.warning("floor_builder_failed", builder=builder.__name__, error=str(e))
    try:
        signals.extend(_rush_prep_signals(external))
    except Exception as e:
        log.warning("floor_rush_prep_failed", error=str(e))
    return {"signals": _rank_and_cap(signals, role)}
```

- [ ] **Step 4: Run to verify pass** → passed. Run the full floor + external suites.

- [ ] **Step 5: Commit** (`feat(floor): wire external context (festival/weather) into compute_floor_signals`)

---

## Final verification
```bash
cd sling-agentic-module && /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_external_context.py tests/test_floor_signals.py tests/test_floor_route.py -q
```
**Manual:** on a day within 3 days of a festival, `compute_floor_signals(rid, "manager")` surfaces a `rush_prep` heads-up with the festival's food angle; with `WEATHER_API_KEY` set + a rainy city, a rain prep nudge. Never exceeds 3 total.

## Notes / deferred
- **Weather API key** — set `WEATHER_API_KEY` on the deploy box to activate the weather half (festivals work without it).
- **predictive (3D) + marketing** also read `get_external_context` — a fast-follow.
- Peak-approaching prep (from profile rhythm) can join `rush_prep` later; for now `pace` covers "peak chal raha".
