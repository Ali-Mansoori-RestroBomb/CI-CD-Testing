# Dessert Discovery — Stage B (Sweet Ranking) + Stage C (Time Awareness) Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the concierge rank the newly-ingested dessert venues correctly for sweet intents (Stage B) and feel time-aware — IST-appropriate tone + model-decided open-now, plus stop re-asking the same disambiguation (Stage C).

**Architecture:** Stage B adds a deterministic `_sweet_boost` in `scoring.py` (mirrors the existing `_flavor_boost` for spicy). Stage C adds an IST `mumbai_now_line` system message to the concierge loop, an `open_now` flag on the `find_restaurants` tool (maps to the engine's existing `must_be_open_now`/`is_open_at` via appending "open now"), and prompt tweaks for time-tone + no-double-disambiguation.

**Tech Stack:** Python 3.10 · pytest (Sling). No frontend changes.

**Specs:** `docs/superpowers/specs/2026-05-31-dessert-latenight-discovery-design.md` (Stage B/C) + `docs/superpowers/specs/2026-05-31-concierge-time-awareness-design.md`.

---

## Conventions

- **Tests** (from `sling-agentic-module/`): `PYTEST` ≔ `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest`. Add `-q -p no:cacheprovider`.
- Branch `feat/restaurant-finder-v0`. Commit after each task.
- Verified: `from src.services.finder.open_hours import IST` works; `_flavor_boost`/`_SPICY_*` live in `scoring.py` (regexes ~L41-46, fn ~L66, wired in `score_one` ~L534, breakdown ~L546).

---

## File structure

| File | Responsibility | Change |
|---|---|---|
| `sling-agentic-module/src/services/finder/scoring.py` | `_SWEET_QUERY_RE`/`_SWEET_CUISINE_RE`/`_sweet_boost` + wire into `score_one` | Modify |
| `sling-agentic-module/tests/test_scoring.py` | `_sweet_boost` test | Modify |
| `sling-agentic-module/src/services/finder/concierge.py` | `mumbai_now_line` + inject system msg; `open_now` on `_lc_find` + loop; prompt tweaks | Modify |
| `sling-agentic-module/src/services/finder/concierge_tools.py` | `find_restaurants(open_now=…)` appends "open now" | Modify |
| `sling-agentic-module/tests/test_concierge_loop.py` | `mumbai_now_line` test | Modify |
| `sling-agentic-module/tests/test_concierge_tools.py` | `find_restaurants(open_now=True)` test | Modify |

---

## Task 1 (Stage B): Sweet-tooth ranking boost

**Files:**
- Modify: `sling-agentic-module/src/services/finder/scoring.py`
- Test: `sling-agentic-module/tests/test_scoring.py`

- [ ] **Step 1: Write the failing test** (append to `tests/test_scoring.py`; it already imports `_flavor_boost` etc. and `StructuredQuery` — add `_sweet_boost` to the scoring import line)

```python
def test_sweet_boost_lifts_dessert_cuisine_only_on_sweet_query():
    from src.services.finder.scoring import _sweet_boost
    ice = {"cuisines": ["Ice cream shop"], "name": "Naturals Ice Cream"}
    meal = {"cuisines": ["North Indian restaurant"], "name": "Charlie's Chimney"}
    sweet_q = StructuredQuery(raw="creamy ice cream in mira road")
    spicy_q = StructuredQuery(raw="spicy biryani in mira road")
    assert _sweet_boost(ice, sweet_q) == 2.0
    assert _sweet_boost(meal, sweet_q) == 0.0     # meal place not lifted by a sweet ask
    assert _sweet_boost(ice, spicy_q) == 0.0      # non-sweet ask boosts nothing
```

- [ ] **Step 2: Run, verify FAIL**

Run: `PYTEST tests/test_scoring.py::test_sweet_boost_lifts_dessert_cuisine_only_on_sweet_query -q -p no:cacheprovider`
Expected: FAIL (cannot import `_sweet_boost`).

- [ ] **Step 3: Add the regexes + function.** In `scoring.py`, right after the `_SPICY_CUISINE_RE = re.compile(...)` block (the spicy regexes), add:
```python
# "dessert/ice-cream/shake" intent isn't a cuisine either, so it was dropped and a
# sweet ask ranked like any other — returning a mild full-meal place. Mirror the
# spicy boost: a sweet intent lifts dessert-forward venues. (Catalog dessert
# coverage backfilled 2026-05-31.)
_SWEET_QUERY_RE = re.compile(
    r"\b(?:dessert|ice[\s-]*cream|icecream|gelato|falooda|kulfi|sundae|"
    r"thick\s*shake|milk\s*shake|shake|sweet|mithai|frozen\s*yog[hu]rt|froyo|"
    r"pastry|cake|waffle|brownie|cheesecake|crepe|donut|doughnut|sweet\s*tooth)\b",
    re.IGNORECASE,
)
_SWEET_CUISINE_RE = re.compile(
    r"ice[\s-]*cream|dessert|gelato|falooda|kulfi|bakery|cake|pastry|patisserie|"
    r"\bcafe\b|café|sweet|mithai|frozen|waffle|juice|shake|confection|creamery|"
    r"chocolate|donut",
    re.IGNORECASE,
)
```
Then, right after the `_flavor_boost` function, add:
```python
def _sweet_boost(doc: dict, q: StructuredQuery) -> float:
    """Sweet-tooth boost. A dessert/ice-cream/shake ask lifts dessert-forward
    venues (ice cream / dessert / cafe / bakery / falooda / sweet shop) over mild
    full-meal places that win on trust alone. Same shape/magnitude as
    _flavor_boost so a flavour refinement actually changes the ranking."""
    if not (q.raw and _SWEET_QUERY_RE.search(q.raw)):
        return 0.0
    cuisines = " ".join(doc.get("cuisines") or [])
    g = (doc.get("sources") or {}).get("google") or {}
    hay = f"{cuisines} {doc.get('name', '')} {g.get('description', '')}"
    return 2.0 if _SWEET_CUISINE_RE.search(hay) else 0.0
```

- [ ] **Step 4: Wire into `score_one`.** Find the lines (in `score_one`):
```python
    flavor_factor = _flavor_boost(doc, q)
    score += flavor_factor
```
Add immediately after them:
```python
    sweet_factor = _sweet_boost(doc, q)
    score += sweet_factor
```
Then, in the dict `score_one` returns, find `"flavor_boost": flavor_factor,` and add after it:
```python
        "sweet_boost": sweet_factor,
```

- [ ] **Step 5: Run, verify PASS + no regression**

Run: `PYTEST tests/test_scoring.py -q -p no:cacheprovider`
Expected: PASS (all).

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/services/finder/scoring.py sling-agentic-module/tests/test_scoring.py
git commit -m "feat(finder): sweet-tooth ranking boost for dessert/ice-cream intents

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2 (Stage C): `mumbai_now_line` + inject into the concierge

**Files:**
- Modify: `sling-agentic-module/src/services/finder/concierge.py`
- Test: `sling-agentic-module/tests/test_concierge_loop.py`

- [ ] **Step 1: Write the failing test** (append to `tests/test_concierge_loop.py`)

```python
def test_mumbai_now_line_daypart_cues():
    from datetime import datetime, timezone, timedelta
    from src.services.finder.concierge import mumbai_now_line
    IST = timezone(timedelta(hours=5, minutes=30))
    late = datetime(2026, 5, 31, 3, 14, tzinfo=IST)
    assert "3:14 AM" in mumbai_now_line(late)
    assert "late night" in mumbai_now_line(late)
    lunch = datetime(2026, 5, 31, 13, 0, tzinfo=IST)
    assert "lunch" in mumbai_now_line(lunch).lower()
    dinner = datetime(2026, 5, 31, 20, 30, tzinfo=IST)
    assert "dinner" in mumbai_now_line(dinner).lower()
```

- [ ] **Step 2: Run, verify FAIL**

Run: `PYTEST tests/test_concierge_loop.py::test_mumbai_now_line_daypart_cues -q -p no:cacheprovider`
Expected: FAIL (cannot import `mumbai_now_line`).

- [ ] **Step 3: Add `mumbai_now_line`.** In `concierge.py`, add this function right after the `_as_int` helper (before `_SYS`):
```python
def mumbai_now_line(now) -> str:
    """System-message line: the current Mumbai time + a coarse daypart cue so the
    model can set tone and decide open-now. `now` is a tz-aware datetime
    (run_concierge passes datetime.now(IST))."""
    h = now.hour
    if h < 5 or h >= 23:
        cue = "late night — most places are closed, prefer spots open right now"
    elif h < 11:
        cue = "morning"
    elif h < 16:
        cue = "lunchtime"
    elif h < 19:
        cue = "afternoon"
    else:
        cue = "dinnertime"
    return f"Current time in Mumbai: {now.strftime('%A %-I:%M %p')} ({cue})."
```

- [ ] **Step 4: Inject it into `run_concierge`.** Find the location system-message block:
```python
    if ctx.get("lat") and ctx.get("lng"):
        msgs.append(SystemMessage(content=(
            f"User location is known: lat={ctx['lat']}, lng={ctx['lng']}. "
            "Search near it right away — never ask the user for their area.")))
```
Add immediately AFTER that block (still before the `last_pick` block):
```python
    from src.services.finder.open_hours import IST
    from datetime import datetime as _dt
    msgs.append(SystemMessage(content=mumbai_now_line(_dt.now(IST))))
```

- [ ] **Step 5: Run, verify PASS** (new test + all existing loop tests)

Run: `PYTEST tests/test_concierge_loop.py -q -p no:cacheprovider`
Expected: PASS (all).

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/services/finder/concierge.py sling-agentic-module/tests/test_concierge_loop.py
git commit -m "feat(concierge): inject current Mumbai (IST) time into the loop

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3 (Stage C): `open_now` flag end-to-end

**Files:**
- Modify: `sling-agentic-module/src/services/finder/concierge_tools.py`
- Modify: `sling-agentic-module/src/services/finder/concierge.py`
- Test: `sling-agentic-module/tests/test_concierge_tools.py`

- [ ] **Step 1: Write the failing test** (append to `tests/test_concierge_tools.py`)

```python
def test_find_restaurants_open_now_appends_to_query():
    import asyncio
    from unittest.mock import patch, AsyncMock
    from src.services.finder.concierge_tools import find_restaurants
    from src.models.finder import RecommendResponse
    captured = {}

    async def fake_recommend(req, device_id):
        captured["raw"] = req.rawQuery
        return RecommendResponse(pick=None, backups=[], confidence="no_match",
                                 query_struct={"raw": req.rawQuery}, recId=0,
                                 why="", relaxed=[])

    async def go():
        with patch("src.services.finder.concierge_tools.recommend", new=fake_recommend):
            await find_restaurants("ice cream", device_id="d1", area="mira road", open_now=True)
            assert captured["raw"].endswith("open now")
            await find_restaurants("ice cream", device_id="d1", area="mira road", open_now=False)
            assert not captured["raw"].endswith("open now")
    asyncio.run(go())
```

- [ ] **Step 2: Run, verify FAIL**

Run: `PYTEST tests/test_concierge_tools.py::test_find_restaurants_open_now_appends_to_query -q -p no:cacheprovider`
Expected: FAIL (`find_restaurants` has no `open_now` kwarg).

- [ ] **Step 3: Add `open_now` to `find_restaurants`.** In `concierge_tools.py`, the function signature + raw-query build currently are:
```python
async def find_restaurants(
    query: str, device_id: str, sessionId: Optional[str] = None,
    area: Optional[str] = None, lat: Optional[float] = None,
    lng: Optional[float] = None, budget_max: Optional[int] = None,
) -> tuple[dict, dict]:
    """Search restaurants. Returns (llm_summary, full_response)."""
    ctx = Context(area=area, lat=lat, lng=lng)
    raw = query if not budget_max else f"{query} under {budget_max}"
```
Change the signature's last param line and the raw build to:
```python
async def find_restaurants(
    query: str, device_id: str, sessionId: Optional[str] = None,
    area: Optional[str] = None, lat: Optional[float] = None,
    lng: Optional[float] = None, budget_max: Optional[int] = None,
    open_now: bool = False,
) -> tuple[dict, dict]:
    """Search restaurants. Returns (llm_summary, full_response)."""
    ctx = Context(area=area, lat=lat, lng=lng)
    raw = query if not budget_max else f"{query} under {budget_max}"
    if open_now:
        raw = f"{raw} open now"   # the parser maps this to must_be_open_now -> is_open_at filter
```

- [ ] **Step 4: Add `open_now` to the tool stub + the loop call.** In `concierge.py`:

(a) Change the `_lc_find` stub signature (currently `def _lc_find(query, area=None, budget_max=None, lat=None, lng=None)`) to add `open_now`:
```python
@_tool("find_restaurants")
def _lc_find(query: str, area: str | None = None, budget_max: int | None = None,
             lat: float | None = None, lng: float | None = None,
             open_now: bool = False) -> str:
    """Search Mumbai restaurants for a diner. Pass area/budget/lat/lng when known.
    Set open_now=true when the diner wants somewhere open right now (late night,
    'open now', 'tonight')."""
    return ""  # executed inline in run_concierge
```

(b) In `run_concierge`, the `find_restaurants(...)` call inside the loop currently ends:
```python
                summary, full = await find_restaurants(
                    args.get("query", message), device_id=device_id, sessionId=session_id,
                    area=eff_area, lat=eff_lat, lng=eff_lng,
                    budget_max=_as_int(args.get("budget_max")))
```
Add the `open_now` arg:
```python
                summary, full = await find_restaurants(
                    args.get("query", message), device_id=device_id, sessionId=session_id,
                    area=eff_area, lat=eff_lat, lng=eff_lng,
                    budget_max=_as_int(args.get("budget_max")),
                    open_now=bool(args.get("open_now")))
```

- [ ] **Step 5: Run, verify PASS** (new test + existing tool/loop tests)

Run: `PYTEST tests/test_concierge_tools.py tests/test_concierge_loop.py -q -p no:cacheprovider`
Expected: PASS (all).

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/services/finder/concierge_tools.py sling-agentic-module/src/services/finder/concierge.py sling-agentic-module/tests/test_concierge_tools.py
git commit -m "feat(concierge): open_now flag on find_restaurants (maps to engine open-now filter)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4 (Stage C): system-prompt — time tone + open_now + no double-disambiguation

**Files:**
- Modify: `sling-agentic-module/src/services/finder/concierge.py` (the `_SYS` string)

Prompt config — verified by the loop tests still passing (import/syntax) + the manual E2E in Task 5.

- [ ] **Step 1: Add two clauses to `_SYS`.** In `concierge.py`, find the `DISAMBIGUATE vague asks:` clause inside `_SYS`. It currently ends with:
```python
    "instead of guessing. Only when the ask is genuinely ambiguous. "
```
Replace that exact string with (adds the no-double-disambiguation rule):
```python
    "instead of guessing. Only when the ask is genuinely ambiguous, and at most "
    "ONCE per conversation — if the diner has already answered a clarifying "
    "question or named a concrete category, SEARCH, don't ask again. "
```
Then find the `LOCATION IS REQUIRED before searching:` clause and insert this TIME clause immediately before it:
```python
    "TIME AWARENESS: you're told the current Mumbai time. Factor it into your tone "
    "(e.g. late night -> acknowledge it; lunchtime -> 'perfect timing'). When it's "
    "late/odd hours OR the diner implies 'now/tonight', set open_now=true on "
    "find_restaurants so you only surface places open right now, and say so if most "
    "are shut. At normal hours don't force open_now. "
```

- [ ] **Step 2: Verify the module imports + loop tests pass**

Run: `PYTEST tests/test_concierge_loop.py -q -p no:cacheprovider`
Expected: PASS (a syntax error in `_SYS` fails collection here).

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/src/services/finder/concierge.py
git commit -m "feat(concierge): time-aware tone + open_now prompt + no double-disambiguation

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Manual end-to-end verification

**Files:** none (operational).

- [ ] **Step 1: Restart Sling** (key from .env, prod-like):
```bash
cd sling-agentic-module
pkill -f "uvicorn src.app:app" 2>/dev/null; sleep 1
ENABLE_CRON=false FINDER_LLM_PROVIDER=anthropic FINDER_LLM_MODEL=claude-haiku-4-5-20251001 \
FINDER_LLM_PARSE=always CONCIERGE_MODEL=claude-haiku-4-5-20251001 CONCIERGE_MODEL_SMART=claude-haiku-4-5-20251001 \
nohup /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m uvicorn src.app:app --host 127.0.0.1 --port 8080 > /tmp/sling_bc.log 2>&1 &
sleep 6 && curl -s http://127.0.0.1:8080/finder/healthz
```

- [ ] **Step 2: Stage B — dessert ranking** (now that Mira has data):
```bash
curl -sN -X POST http://127.0.0.1:8080/finder/recommend -H "Content-Type: application/json" -H "x-finder-device-id: d" \
  -d '{"rawQuery":"creamy ice cream in mira road"}' --max-time 30 \
  | python3 -c "import sys,json; d=json.load(sys.stdin); p=d.get('pick') or {}; print('pick:', p.get('name'), '|', p.get('cuisines'))"
```
Expected: an ice-cream/dessert place (Naturals / Creamchills / etc.), NOT a North-Indian restaurant.

- [ ] **Step 3: Stage C — time tone + open-now** via the concierge:
```bash
curl -sN -X POST http://127.0.0.1:8080/finder/concierge -H "Content-Type: application/json" -H "x-finder-device-id: t" \
  -d '{"message":"somewhere for ice cream open right now in mira road"}' --max-time 45 | grep -E "^event:|text"
```
Expected: a card (an open ice-cream place) + a reply that reads time-aware; (depending on the actual hour, it may note if late).

- [ ] **Step 4:** No commit (verification). Note results in the chat; if dessert ranking or open-now misbehaves, fix in the owning task.

---

## Done criteria

- `_sweet_boost` lifts dessert venues only on sweet intents; `score_one` includes it.
- The concierge is told the current Mumbai time and can set `open_now` (→ engine open-now filter); it won't re-disambiguate a term twice.
- All new pytest pass; existing `test_concierge_*`/`test_scoring` green.
- Manual: "creamy ice cream in mira road" returns a real ice-cream place.
