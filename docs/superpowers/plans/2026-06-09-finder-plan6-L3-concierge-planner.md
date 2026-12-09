# Finder Plan 6 — Layer 3: Conversational concierge planner (engine narrowing)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`).

**Goal:** the concierge stays chatty but reliably narrows a vague ask with engine-generated chips, then suggests the best restaurant — accumulating intent across turns, walking the result bands on "more", rotating on "different", honoring dietary, and resolving typed locations (Layer 2).

**Architecture:** a deterministic `concierge_planner.py` decides each turn's MODE (CHAT / CLARIFY / ANSWER) and emits engine chips + (for ANSWER) the card. CHAT falls through to today's LLM loop (genuine chit-chat); CLARIFY/ANSWER are handled deterministically with warm templated copy. Behind `FINDER_CONCIERGE_V2`; any error degrades to today's loop. Intent accumulates + persists every turn; "more" → `resultBand+1`, "different" → `rotateSeed+1` (Layer 1).

**Tech Stack:** Python 3.11 + pytest.

**Spec:** `…/2026-06-09-finder-concierge-conversational-narrowing-design.md`. Builds on L1 (`resultBand`/`rotateSeed`/`tierLabel`), L2 (`resolve_location`/`known_areas`), the concierge-fix (follow-up signals, scope guard), and Plan 5 (`is_experiential`).

---

## Background (verified)
- `concierge.run_concierge(message, history, context, device_id, session_id)` (async SSE generator): scope guard → cost guard → landmark guard → **LLM tool loop** (`for _ in range(4)`, tools `find_restaurants`/`restaurant_details`/`propose_replies`). SSE events: `status`/`token`/`card`/`chips`/`no_match`/`done`/`error`. `chips` payload = `{"chips": [str|{label,value}]}`. `card` payload = the full `public_recommend_dict`.
- `concierge_tools.find_restaurants(query, device_id, sessionId, area, lat, lng, budget_max, open_now)` → builds `RecommendRequest` → `recommend()`. **NEEDS** `resultBand`/`rotateSeed` passthrough.
- `query_understanding.understand(raw, no_llm)` → `StructuredQuery`. `session.py`: `merge_with_previous`, `detect_followup_signals`, `get_last_query`, `append_to_session(session_id, device_id, raw, q, pickedSlug)`, `get_session`. `ranking/assemble.is_experiential(q)`. `locations.resolve_location/known_areas`.
- StructuredQuery experiential/food fields: `area`, `signature_dish_tokens`, `cuisine_tokens`, `specialty_cuisine_token`, `occasion`, `mood`, `activity_tokens`, `indian_occasion`, `audience_tokens`, `budget_max_per_head_inr`.

**Test env:** `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest <p> -v` (from `sling-agentic-module/`).

---

## Task 1: `concierge_planner.py` — the deterministic turn planner (pure, TDD)

**Files:** Create `src/services/finder/concierge_planner.py`; Test `tests/test_concierge_planner.py`.

- [ ] **Step 1: failing test** — `tests/test_concierge_planner.py`:
```python
from src.services.finder.concierge_planner import (
    decide_turn, is_smalltalk, is_more, is_different, AREA_CHIPS, VIBE_CHIPS,
)
from src.models.finder import StructuredQuery


def _q(**kw):
    return StructuredQuery(raw=kw.pop("raw", "x"), **kw)


def test_smalltalk_detection():
    assert is_smalltalk("hi") and is_smalltalk("thanks!") and is_smalltalk("what can you do")
    assert not is_smalltalk("biryani in bandra")


def test_more_and_different():
    assert is_more("show me more options") and not is_more("something cheaper")
    assert is_different("a different one") and not is_different("more")


def test_chat_when_smalltalk_and_empty():
    d = decide_turn(_q(raw="hi"), message="hi", has_coords=False, clarify_count=0)
    assert d["mode"] == "CHAT"
    assert d["chips"]            # starter chips offered


def test_clarify_area_when_no_location():
    d = decide_turn(_q(raw="biryani", signature_dish_tokens=["biryani"]),
                    message="biryani", has_coords=False, clarify_count=0)
    assert d["mode"] == "CLARIFY" and d["ask"] == "area"
    assert any("near me" in c["value"].lower() for c in d["chips"])
    assert d["question"]


def test_clarify_vibe_when_location_but_no_intent():
    d = decide_turn(_q(raw="bandra", area="Bandra"), message="something in bandra",
                    has_coords=False, clarify_count=0)
    assert d["mode"] == "CLARIFY" and d["ask"] == "vibe"
    assert {c["value"] for c in d["chips"]} & {"date night", "with friends", "family"}


def test_answer_when_location_and_intent():
    d = decide_turn(_q(raw="biryani in bandra", area="Bandra", signature_dish_tokens=["biryani"]),
                    message="biryani in bandra", has_coords=False, clarify_count=0)
    assert d["mode"] == "ANSWER"


def test_answer_when_coords_and_vibe():
    d = decide_turn(_q(raw="romantic near me", occasion="date"),
                    message="romantic near me", has_coords=True, clarify_count=0)
    assert d["mode"] == "ANSWER"


def test_clarify_cap_forces_answer():
    # location known, intent thin, but already asked twice → answer with what we have
    d = decide_turn(_q(raw="bandra", area="Bandra"), message="hmm",
                    has_coords=False, clarify_count=2)
    assert d["mode"] == "ANSWER"
```

- [ ] **Step 2: run → FAIL** (module missing).

- [ ] **Step 3: implement** — `src/services/finder/concierge_planner.py`:
```python
"""Plan 6 Layer 3 — deterministic concierge turn planner. Decides the MODE
(CHAT / CLARIFY / ANSWER) from the accumulated intent + generates engine chips,
so the chat narrows reliably to a great pick. CHAT falls through to the LLM for
chit-chat; CLARIFY/ANSWER are engine-driven. Pure (no I/O)."""
from __future__ import annotations

import re

from src.models.finder import StructuredQuery
from src.services.finder.ranking.assemble import is_experiential

CLARIFY_CAP = 2  # never ask more than this many narrowing questions before answering

_SMALLTALK_RE = re.compile(
    r"^\s*(hi+|hey+|hello|yo|namaste|hola|sup|thanks?|thank you|thx|ty|ok(ay)?|cool|nice|"
    r"good (morning|afternoon|evening)|who are you|what can you do|help|how are you|"
    r"wassup|what's up|whats up)\b[\s!.?]*$",
    re.IGNORECASE,
)
_MORE_RE = re.compile(r"\b(more|show more|see more|more options?|others?|what else|next few)\b", re.IGNORECASE)
_DIFFERENT_RE = re.compile(r"\b(different|another|some other|switch it|not (this|that)|else)\b", re.IGNORECASE)

# Engine chips. value = a phrase the parser understands; label = what the diner sees.
AREA_CHIPS = [
    {"label": "📍 near me", "value": "near me"},
    {"label": "Bandra", "value": "Bandra"},
    {"label": "Andheri", "value": "Andheri"},
    {"label": "Lower Parel", "value": "Lower Parel"},
    {"label": "Colaba", "value": "Colaba"},
]
VIBE_CHIPS = [
    {"label": "💞 date night", "value": "date night"},
    {"label": "👯 with friends", "value": "with friends"},
    {"label": "👨‍👩‍👧 family", "value": "family dinner"},
    {"label": "⚡ quick bite", "value": "quick bite"},
    {"label": "🍸 drinks", "value": "drinks"},
]
BUDGET_CHIPS = [
    {"label": "₹ under 500", "value": "under 500"},
    {"label": "₹₹ 500–1500", "value": "around 1000"},
    {"label": "✨ fine dining", "value": "fine dining"},
]
STARTER_CHIPS = [
    {"label": "🍽️ what's good near me", "value": "good food near me"},
    {"label": "💞 date night", "value": "date night"},
    {"label": "🎲 surprise me", "value": "surprise me"},
]


def is_smalltalk(message: str) -> bool:
    return bool(_SMALLTALK_RE.match(message or ""))


def is_more(message: str) -> bool:
    return bool(_MORE_RE.search(message or "")) and not is_different(message)


def is_different(message: str) -> bool:
    return bool(_DIFFERENT_RE.search(message or ""))


def _has_location(q: StructuredQuery, has_coords: bool) -> bool:
    return bool(getattr(q, "area", None)) or has_coords


def _has_food(q: StructuredQuery) -> bool:
    return bool(getattr(q, "signature_dish_tokens", None) or getattr(q, "cuisine_tokens", None)
                or getattr(q, "specialty_cuisine_token", None))


def _has_intent(q: StructuredQuery) -> bool:
    return _has_food(q) or is_experiential(q)


def decide_turn(intent: StructuredQuery, *, message: str, has_coords: bool,
                clarify_count: int) -> dict:
    """Return the turn plan: {mode, ask?, question?, chips}. Pure."""
    loc = _has_location(intent, has_coords)
    intent_known = _has_intent(intent)

    # CHAT — pure small talk with nothing to act on yet.
    if is_smalltalk(message) and not loc and not intent_known:
        return {"mode": "CHAT", "ask": None, "question": None, "chips": list(STARTER_CHIPS)}

    # Clarify cap — once we've asked enough, answer with what we have (if we can).
    capped = clarify_count >= CLARIFY_CAP

    if not loc and not capped:
        return {"mode": "CLARIFY", "ask": "area",
                "question": "Sure — which part of town are you thinking?",
                "chips": list(AREA_CHIPS)}
    if loc and not intent_known and not capped:
        return {"mode": "CLARIFY", "ask": "vibe",
                "question": "Nice. What's the vibe — or what are you craving?",
                "chips": list(VIBE_CHIPS)}

    # Enough to search (or capped) → ANSWER. The search decides ANSWER vs RECOVER.
    return {"mode": "ANSWER", "ask": None, "question": None, "chips": []}
```

- [ ] **Step 4: run → PASS:** `… -m pytest tests/test_concierge_planner.py -v`.
- [ ] **Step 5: commit**
```bash
git add src/services/finder/concierge_planner.py tests/test_concierge_planner.py
git commit -m "feat(finder): concierge_planner — deterministic mode (CHAT/CLARIFY/ANSWER) + engine chips"
```

---

## Task 2: session band/seed state + accumulation helper

**Files:** Modify `src/services/finder/session.py`; Test `tests/test_concierge_session_state.py`.

Track per-session `clarifyCount`, `resultBand`, `rotateSeed` so the planner can cap clarifications and the band-walk/rotate work across turns. Reset band/seed when the material intent changes (new area or new dish).

- [ ] **Step 1: failing test** — `tests/test_concierge_session_state.py`:
```python
from src.services.finder.session import next_band_seed


def test_more_advances_band_keeps_seed():
    b, s = next_band_seed(prev_band=0, prev_seed=0, is_more=True, is_different=False, intent_changed=False)
    assert (b, s) == (1, 0)


def test_different_advances_seed_resets_band():
    b, s = next_band_seed(prev_band=2, prev_seed=0, is_more=False, is_different=True, intent_changed=False)
    assert (b, s) == (0, 1)


def test_fresh_intent_resets_both():
    b, s = next_band_seed(prev_band=3, prev_seed=2, is_more=True, is_different=False, intent_changed=True)
    assert (b, s) == (0, 0)


def test_plain_followup_keeps_state():
    b, s = next_band_seed(prev_band=1, prev_seed=1, is_more=False, is_different=False, intent_changed=False)
    assert (b, s) == (1, 1)
```

- [ ] **Step 2: run → FAIL.**

- [ ] **Step 3: implement** — add to `session.py`:
```python
def next_band_seed(prev_band: int, prev_seed: int, *, is_more: bool,
                   is_different: bool, intent_changed: bool) -> tuple[int, int]:
    """Plan 6 — evolve the (resultBand, rotateSeed) for the next answer.
    A materially-new intent resets both; 'more' walks the band; 'different'
    rotates the hero (new seed) back at band 0; else keep state."""
    if intent_changed:
        return 0, 0
    if is_different:
        return 0, prev_seed + 1
    if is_more:
        return prev_band + 1, prev_seed
    return prev_band, prev_seed
```
Also confirm `append_to_session` / `get_session` can carry extra keys (`clarifyCount`, `resultBand`, `rotateSeed`) — if the session doc is a free-form dict, the concierge (Task 3) will read/write them via `get_session` + a small update; if `append_to_session` has a fixed schema, add an optional `**extra` merged into the stored entry. READ `append_to_session` and report its shape; if it's fixed, add a sibling `update_session_state(session_id, **fields)` helper that `$set`s top-level keys on the session doc.

- [ ] **Step 4: run → PASS:** `… -m pytest tests/test_concierge_session_state.py -v`.
- [ ] **Step 5: commit**
```bash
git add src/services/finder/session.py tests/test_concierge_session_state.py
git commit -m "feat(finder): session next_band_seed + concierge band/seed state helpers"
```

---

## Task 3: wire the planner into `run_concierge` (flag-gated, degrade-safe)

**Files:** Modify `src/services/finder/concierge.py`, `src/services/finder/concierge_tools.py`; (manual/live verification — this is an SSE generator).

- [ ] **Step 1: `find_restaurants` resultBand/rotateSeed passthrough** — in `concierge_tools.py`, add params and forward to `RecommendRequest`:
```python
async def find_restaurants(
    query: str, device_id: str, sessionId: Optional[str] = None,
    area: Optional[str] = None, lat: Optional[float] = None,
    lng: Optional[float] = None, budget_max: Optional[int] = None,
    open_now: bool = False, result_band: int = 0, rotate_seed: int = 0,
    dietary: Optional[list] = None, avoid_allergens: Optional[list] = None,
) -> tuple[dict, dict]:
    ...
    req = RecommendRequest(
        rawQuery=raw, context=ctx, sessionId=sessionId,
        resultBand=result_band, rotateSeed=rotate_seed,
        dietary=dietary or [], avoidAllergens=avoid_allergens or [],
    )
    ...
```

- [ ] **Step 2: the v2 turn** — in `concierge.py`, add `_run_concierge_v2(...)` and gate it in `run_concierge` right AFTER the landmark guard, BEFORE the LLM loop:
```python
    if _os.environ.get("FINDER_CONCIERGE_V2") == "1":
        try:
            handled = False
            async for ev in _run_concierge_v2(message, history, context, device_id, session_id):
                handled = True
                yield ev
            if handled:
                return
        except Exception as e:
            log.warning("concierge_v2 failed, falling back to LLM loop: %s", e)
            # fall through to the existing LLM loop (degrade, never down)
```
Implement `_run_concierge_v2` (async generator) — READ the existing helpers and reuse them:
```python
async def _run_concierge_v2(message, history, context, device_id, session_id):
    import os as _os
    from src.services.finder.query_understanding import understand
    from src.services.finder import session as _sess
    from src.services.finder.concierge_planner import (
        decide_turn, is_more, is_different, BUDGET_CHIPS,
    )
    from src.services.finder.concierge_tools import find_restaurants
    from src.services.finder.ranking.assemble import tier_label
    ctx = context or {}
    has_coords = bool(ctx.get("lat") and ctx.get("lng"))

    # 1. parse + accumulate with the session's running intent
    fresh = understand(message, no_llm=False)
    prev = await _sess.get_last_query(session_id) if session_id else None
    signals = _sess.detect_followup_signals(message)
    if prev and _sess.is_followup(message, signals):
        intent = _sess.merge_with_previous(fresh, prev, signals)
    else:
        intent = fresh
    # dietary from the request (Plate profile) → into the intent
    intent.dietary_strict = list(dict.fromkeys([*(intent.dietary_strict or []), *(ctx.get("dietary") or [])]))

    # 2. resolve a typed area (L2)
    if getattr(intent, "area", None):
        from src.services.finder.locations import resolve_location, known_areas
        try:
            r = resolve_location(intent.area, await known_areas())
            if r.get("status") == "resolved":
                intent.area = r["area"]
            elif r.get("status") == "ambiguous":
                yield sse_event("token", {"text": "Which one did you mean?"})
                yield sse_event("chips", {"chips": [{"label": o.title(), "value": o} for o in r["options"]]})
                yield sse_event("done", {})
                return
        except Exception:
            pass

    # 3. session state (clarify count + band/seed)
    sdoc = await _sess.get_session(session_id) if session_id else None
    clarify_count = int((sdoc or {}).get("clarifyCount") or 0)
    prev_band = int((sdoc or {}).get("resultBand") or 0)
    prev_seed = int((sdoc or {}).get("rotateSeed") or 0)
    intent_changed = bool(prev and getattr(prev, "area", None) != getattr(intent, "area", None))

    # 4. decide the mode
    plan = decide_turn(intent, message=message, has_coords=has_coords, clarify_count=clarify_count)

    if plan["mode"] == "CHAT":
        # let the LLM chit-chat (return nothing → caller falls through to the loop),
        # but offer starter chips first.
        yield sse_event("chips", {"chips": plan["chips"]})
        return  # NOTE: caller treats "no card/clarify" — see Step 3 note below

    if plan["mode"] == "CLARIFY":
        yield sse_event("token", {"text": plan["question"]})
        yield sse_event("chips", {"chips": plan["chips"]})
        if session_id:
            await _sess.update_session_state(session_id, clarifyCount=clarify_count + 1)
        yield sse_event("done", {})
        return

    # ANSWER
    band, seed = _sess.next_band_seed(prev_band, prev_seed,
                                      is_more=is_more(message), is_different=is_different(message),
                                      intent_changed=intent_changed)
    summary, full = await find_restaurants(
        intent.raw or message, device_id=device_id, sessionId=session_id,
        area=getattr(intent, "area", None), lat=ctx.get("lat"), lng=ctx.get("lng"),
        result_band=band, rotate_seed=seed,
        dietary=intent.dietary_strict, avoid_allergens=getattr(intent, "avoid_allergens", None),
    )
    if not full.get("pick"):
        # RECOVER — honest no-match + a relax chip
        yield sse_event("token", {"text": "Hmm, nothing nailed that — want me to widen the search?"})
        yield sse_event("chips", {"chips": [{"label": "🔁 widen it", "value": "show me more options"},
                                            {"label": "📍 near me", "value": "near me"}]})
        yield sse_event("done", {})
        if session_id:
            await _sess.update_session_state(session_id, clarifyCount=0)
        return
    yield sse_event("card", full)
    pick_name = (full.get("pick") or {}).get("name")
    tl = full.get("tierLabel") or "our top picks"
    yield sse_event("token", {"text": f"{pick_name} — {tl}. Tap for details, or tweak it:"})
    yield sse_event("chips", {"chips": [{"label": "🔁 more", "value": "show me more options"},
                                        {"label": "🎲 different", "value": "a different one"},
                                        *BUDGET_CHIPS[:1]]})
    if session_id:
        await _sess.update_session_state(session_id, clarifyCount=0, resultBand=band, rotateSeed=seed)
    yield sse_event("done", {})
```
**Step 3 NOTE — the CHAT fall-through:** the planner's CHAT mode should let the LLM chat. Simplest reliable wiring: in `run_concierge`, only short-circuit when v2 returns a CLARIFY/ANSWER/RECOVER/ambiguous (i.e. it emitted a `done`). For CHAT, have `_run_concierge_v2` signal "not handled" so the caller proceeds to the LLM loop. Implement by having `_run_concierge_v2` RETURN early WITHOUT yielding `done` for CHAT (yield only the starter chips), and in `run_concierge` track whether a `done` was emitted: if v2 emitted chips-but-no-done (CHAT), continue into the LLM loop (which will also emit its own reply + done). EASIEST robust approach: make `_run_concierge_v2` yield a sentinel the caller can detect, OR split CHAT out — re-check `decide_turn` in `run_concierge` itself for CHAT and skip v2 entirely for small talk. CHOOSE the cleanest of these while preserving: CLARIFY/ANSWER are deterministic; CHAT is the LLM. Document what you chose.

- [ ] **Step 3: `update_session_state`** — ensure `session.update_session_state(session_id, **fields)` exists (`$set` top-level keys on the `finder_sessions` doc). Add it if Task 2 didn't.

- [ ] **Step 4: import sanity + targeted tests**
```bash
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -c "import src.services.finder.concierge"
PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest tests/test_concierge_planner.py tests/test_concierge_session_state.py tests/test_concierge_scope.py -q
```
Expected: imports clean; tests pass.

- [ ] **Step 5: commit**
```bash
git add src/services/finder/concierge.py src/services/finder/concierge_tools.py src/services/finder/session.py
git commit -m "feat(finder): concierge v2 turn — engine-driven CLARIFY/ANSWER + chips, CHAT to LLM (FINDER_CONCIERGE_V2, degrade-safe)"
```

---

## Task 4: live check (controller, brain :8099, FINDER_RANKING_V2=1 + FINDER_CONCIERGE_V2=1)
- [ ] Via `/finder/concierge` (SSE), with a stable sessionId across turns:
  - **Narrowing:** "where should I eat?" → CLARIFY area + chips → send "Bandra" → CLARIFY vibe + chips → send "date night" → ANSWER card + "our top 5" + refine chips.
  - **Skip-ahead:** "romantic dinner in Bandra" (one turn) → straight to ANSWER card.
  - **Chit-chat:** "hi" → friendly LLM reply + starter chips (no forced card).
  - **Band-walk:** after an answer, "show me more options" → next band, tierLabel "more — our top 10".
  - **Different:** "a different one" → same band, rotated hero.
  - **Typed area:** "food in bkc" → resolves; "food in xyzzy" → CLARIFY/recover (not a wrong place).
  - **Dietary:** with a Plate dietary=jain in context → ANSWER honors it.
  - **Degrade:** set `FINDER_CONCIERGE_V2=0` → today's loop still works.
- [ ] Record findings (warmth, reliability of card emission, chip validity).

---

## Self-Review (completed)
- **Conversational + narrow-with-chips + best pick:** planner CLARIFY (area→vibe, ≤2 Qs, engine chips) → ANSWER (card + tierLabel + refine chips); CHAT keeps the LLM voice (Task 1/3). ✓
- **Accumulate + persist every turn:** merge_with_previous + update_session_state (Task 2/3). ✓
- **Band-walk / rotate / dietary / typed-area:** next_band_seed + find_restaurants passthrough + resolve_location + Plate dietary (Task 3). ✓
- **Degrade-not-down:** v2 wrapped in try/except → today's LLM loop; flag-gated `FINDER_CONCIERGE_V2` (Task 3). ✓
- **Placeholder scan:** the one genuinely-open implementation choice (CHAT fall-through wiring) is called out explicitly for the implementer with 3 acceptable options + the invariant to preserve. Everything else is concrete. ✓
- **Risk:** Task 3 is an SSE-generator rework — verified by import sanity + live (Task 4), not just unit tests; the planner/state logic IS unit-tested (Tasks 1–2).
