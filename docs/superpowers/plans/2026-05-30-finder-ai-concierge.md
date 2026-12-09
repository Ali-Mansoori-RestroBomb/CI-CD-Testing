# Finder AI Concierge (Phase B2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A free-form conversational concierge for the Finder (`POST /finder/concierge` SSE + a `/chat` PWA screen) that recommends restaurants from natural language, refines in-thread, and asks one question only when it can't help — built by reusing the brain's proven `ask_tier2` tool-loop and the finder recommend engine.

**Architecture:** A device-id-scoped SSE endpoint runs an LLM tool-calling loop (forked from `src/agent/ask_graph.py:ask_tier2`) with two read-only tools wrapping `finder.recommend()` and `restaurant_detail.get_restaurant()`. The chat model is pluggable across Anthropic/OpenAI/Groq via a factory, defaulting to a cheap model and escalating to a smart one on hard turns. The PWA renders a streaming chat with inline recommendation cards, mirroring the existing `MenuChatDrawer`/`AskPanel` UIs and the `useAskStream` SSE reader.

**Tech Stack:** Python/FastAPI + `sse-starlette` + `langchain-anthropic` + `langchain-openai` (new); React/Vite (finder-pwa); Supabase (events). Tests: `pytest` (backend), `vitest` (frontend).

**Spec:** `docs/superpowers/specs/2026-05-30-finder-ai-concierge-design.md`

**Pre-req (one-time):** `cd sling-agentic-module && .venv/bin/python -m pip install pytest langchain-openai` (pytest is not in the venv; `langchain-openai` is new). Frontend tests use the existing vitest setup.

---

## File structure

**Create:**
- `sling-agentic-module/src/services/finder/concierge_tools.py` — the two read-only tools + compact summaries.
- `sling-agentic-module/src/services/finder/concierge_llm.py` — `build_concierge_llm()` factory + tier selection.
- `sling-agentic-module/src/services/finder/concierge.py` — the SSE tool-loop generator.
- `sling-agentic-module/tests/test_concierge_tools.py`, `test_concierge_llm.py`, `test_concierge_loop.py`
- `finder-pwa/src/hooks/useConciergeStream.js` — SSE reader (adapted from `client/src/hooks/useAskStream.js`).
- `finder-pwa/src/routes/ConciergeRoute.jsx` — the `/chat` screen.
- `finder-pwa/src/components/finder/ConciergeCard.jsx` — inline recommendation card.
- `finder-pwa/src/hooks/useConciergeStream.test.js`

**Modify:**
- `sling-agentic-module/src/models/finder.py` — `ConciergeRequest`, add concierge event types.
- `sling-agentic-module/src/routes/finder.py` — `POST /finder/concierge`.
- `sling-agentic-module/requirements.txt` — `langchain-openai`.
- `finder-pwa/src/App.jsx` — `/chat` route.
- `finder-pwa/src/components/finder/CinematicWelcome.jsx` — "ask the concierge" entry.
- `finder-pwa/src/lib/track.js` is unchanged; `finder-pwa/src/routes/ConciergeRoute.jsx` calls `track()`.

---

## Task 1: Concierge request model + concierge event types

**Files:**
- Modify: `sling-agentic-module/src/models/finder.py` (append near the event models)

- [ ] **Step 1: Write the failing test**

Create `sling-agentic-module/tests/test_concierge_models.py`:
```python
from src.models.finder import ConciergeRequest, EventType
from typing import get_args

def test_concierge_request_defaults():
    r = ConciergeRequest(message="biryani in bandra")
    assert r.message == "biryani in bandra"
    assert r.history == []
    assert r.context.lat is None

def test_concierge_event_types_added():
    types = set(get_args(EventType))
    assert {"concierge_opened", "concierge_message", "concierge_pick"} <= types
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/python -m pytest tests/test_concierge_models.py -v`
Expected: FAIL (ImportError: cannot import name 'ConciergeRequest').

- [ ] **Step 3: Implement**

In `src/models/finder.py`, add `concierge_opened`, `concierge_message`, `concierge_pick` to the `EventType` Literal, and append:
```python
class ConciergeTurn(BaseModel):
    role: Literal["user", "assistant"]
    content: str


class ConciergeRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=600)
    sessionId: Optional[str] = None
    context: Context = Field(default_factory=Context)
    history: list[ConciergeTurn] = Field(default_factory=list, max_length=12)
```

- [ ] **Step 4: Run test to verify it passes**

Run: `.venv/bin/python -m pytest tests/test_concierge_models.py -v`
Expected: PASS (2 passed).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/models/finder.py sling-agentic-module/tests/test_concierge_models.py
git commit -m "feat(concierge): request model + concierge event types"
```

---

## Task 2: Finder tools (find_restaurants + restaurant_details)

These are plain async functions returning a compact LLM summary AND the full payload (the loop sends the full payload to the UI as `card` events). Mirrors the `recommend()` / `get_restaurant()` call sites.

**Files:**
- Create: `sling-agentic-module/src/services/finder/concierge_tools.py`
- Test: `sling-agentic-module/tests/test_concierge_tools.py`

- [ ] **Step 1: Write the failing test**

```python
import asyncio
from unittest.mock import patch, AsyncMock
from src.services.finder.concierge_tools import find_restaurants, _summarize

def test_summarize_compacts_pick():
    full = {"pick": {"slug": "x", "name": "X", "area": "Bandra", "cuisines": ["Bar"], "priceBand": "mid"},
            "backups": [{"slug": "y", "name": "Y", "area": "Bandra"}],
            "confidence": "public-only", "relaxed": [], "no_match": None}
    s = _summarize(full)
    assert s["pick"]["name"] == "X"
    assert s["confidence"] == "public-only"
    assert "bookingUrls" not in s["pick"]  # compact — no heavy fields

def test_find_restaurants_returns_summary_and_full():
    fake = {"pick": {"slug": "x", "name": "X", "area": "Bandra", "cuisines": [], "priceBand": "mid"},
            "backups": [], "confidence": "public-only", "relaxed": [], "no_match": None,
            "why": "great", "recId": 1}
    async def go():
        with patch("src.services.finder.concierge_tools.recommend", new=AsyncMock()) as m:
            from src.models.finder import RecommendResponse
            m.return_value = RecommendResponse(**{**fake, "query_struct": {"raw": "x"}})
            summary, full = await find_restaurants("biryani in bandra", device_id="d1")
            assert summary["pick"]["name"] == "X"
            assert full["pick"]["slug"] == "x"
    asyncio.run(go())
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/python -m pytest tests/test_concierge_tools.py -v`
Expected: FAIL (ModuleNotFoundError: concierge_tools).

- [ ] **Step 3: Implement**

Create `src/services/finder/concierge_tools.py`:
```python
"""Read-only finder tools for the AI Concierge. Each returns (compact_summary,
full_payload): the summary goes to the LLM (small), the full payload is streamed
to the UI as a card."""
from typing import Optional

from src.models.finder import RecommendRequest, Context
from src.services.finder.orchestrator import recommend
from src.services.finder.restaurant_detail import get_restaurant


def _summarize(full: dict) -> dict:
    pick = full.get("pick")
    def slim(r):
        if not r:
            return None
        return {"slug": r.get("slug"), "name": r.get("name"), "area": r.get("area"),
                "cuisines": r.get("cuisines"), "priceBand": r.get("priceBand"),
                "perHeadInr": r.get("perHeadInr"), "rating": r.get("rating")}
    return {
        "pick": slim(pick),
        "backups": [slim(b) for b in (full.get("backups") or [])[:2]],
        "confidence": full.get("confidence"),
        "relaxed": full.get("relaxed") or [],
        "no_match": bool(full.get("no_match")),
    }


async def find_restaurants(
    query: str, device_id: str, sessionId: Optional[str] = None,
    area: Optional[str] = None, lat: Optional[float] = None,
    lng: Optional[float] = None, budget_max: Optional[int] = None,
) -> tuple[dict, dict]:
    """Search restaurants. Returns (llm_summary, full_response)."""
    ctx = Context(area=area, lat=lat, lng=lng)
    raw = query if not budget_max else f"{query} under {budget_max}"
    req = RecommendRequest(rawQuery=raw, context=ctx, sessionId=sessionId)
    resp = await recommend(req, device_id)
    full = resp.model_dump(exclude_none=True)
    return _summarize(full), full


async def restaurant_details(slug: str) -> tuple[dict, dict]:
    """Detail for one restaurant by slug. Returns (llm_summary, full_doc|None)."""
    doc = await get_restaurant(slug)
    if not doc:
        return {"found": False}, None
    g = (doc.get("sources") or {}).get("google") or {}
    attrs = doc.get("attributes") or {}
    summary = {
        "found": True, "name": doc.get("name"), "area": doc.get("area"),
        "cuisines": doc.get("cuisines"), "priceBand": doc.get("priceBand"),
        "rating": g.get("rating"), "reviewCount": g.get("reviewCount"),
        "ambience": attrs.get("ambience"), "bar": attrs.get("bar"),
        "openHours": g.get("openHours"),
    }
    return summary, doc
```

- [ ] **Step 4: Run test to verify it passes**

Run: `.venv/bin/python -m pytest tests/test_concierge_tools.py -v`
Expected: PASS (2 passed).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/concierge_tools.py sling-agentic-module/tests/test_concierge_tools.py
git commit -m "feat(concierge): read-only find_restaurants + restaurant_details tools"
```

---

## Task 3: Pluggable model factory + tier selection

**Files:**
- Create: `sling-agentic-module/src/services/finder/concierge_llm.py`
- Modify: `sling-agentic-module/requirements.txt` (add `langchain-openai>=0.2`)
- Test: `sling-agentic-module/tests/test_concierge_llm.py`

- [ ] **Step 1: Add the dependency + install**

In `requirements.txt`, under the LangChain block, add:
```
langchain-openai>=0.2
```
Run: `.venv/bin/python -m pip install "langchain-openai>=0.2"`

- [ ] **Step 2: Write the failing test**

```python
from src.services.finder.concierge_llm import pick_model, _provider_of

def test_provider_detection():
    assert _provider_of("claude-haiku-4-5-20251001") == "anthropic"
    assert _provider_of("gpt-4o-mini") == "openai"
    assert _provider_of("llama-3.3-70b-versatile") == "openai"  # groq via openai-compat

def test_pick_model_escalates_on_hard_turn():
    cheap, smart = "gpt-4o-mini", "claude-haiku-4-5-20251001"
    # simple turn → cheap
    assert pick_model("biryani in bandra", cheap, smart) == cheap
    # multi-constraint / long → smart
    hard = "find a rooftop bar in bandra with jain food under 800 for 8 people that's open now and good for parents"
    assert pick_model(hard, cheap, smart) == smart
```

- [ ] **Step 3: Run test to verify it fails**

Run: `.venv/bin/python -m pytest tests/test_concierge_llm.py -v`
Expected: FAIL (ModuleNotFoundError).

- [ ] **Step 4: Implement**

Create `src/services/finder/concierge_llm.py`:
```python
"""Pluggable, tool-calling chat model for the concierge — Anthropic / OpenAI /
Groq, switchable per turn. Cheap model by default; escalate to smart on hard
turns. All return a LangChain BaseChatModel that supports bind_tools."""
import os

CHEAP = os.environ.get("CONCIERGE_MODEL", "gpt-4o-mini")
SMART = os.environ.get("CONCIERGE_MODEL_SMART", "claude-haiku-4-5-20251001")
_MAX_TOKENS = int(os.environ.get("CONCIERGE_MAX_TOKENS", "700"))


def _provider_of(model: str) -> str:
    return "anthropic" if model.startswith("claude") else "openai"


def pick_model(message: str, cheap: str = CHEAP, smart: str = SMART) -> str:
    """Cheap by default; escalate to smart when the turn looks hard
    (long, or many constraints stacked)."""
    m = message.lower()
    constraint_words = ("under ", "over ", "rooftop", "jain", "halal", "vegan",
                        "open now", "tonight", "for ", "people", "near", "bar",
                        "outdoor", "parents", "cheap", "premium")
    hits = sum(1 for w in constraint_words if w in m)
    if len(message) > 90 or hits >= 4:
        return smart
    return cheap


def build_concierge_llm(model: str):
    """Return a tool-calling LangChain chat model for `model`'s provider."""
    if _provider_of(model) == "anthropic":
        from langchain_anthropic import ChatAnthropic
        return ChatAnthropic(
            model=model, api_key=os.environ.get("ANTHROPIC_API_KEY"),
            max_tokens=_MAX_TOKENS, timeout=20,
        )
    from langchain_openai import ChatOpenAI
    # OpenAI direct, or any OpenAI-compatible (Groq) via OPENAI_COMPAT_API_BASE.
    base = os.environ.get("OPENAI_COMPAT_API_BASE")
    key = os.environ.get("OPENAI_COMPAT_API_KEY") or os.environ.get("OPENAI_API_KEY")
    return ChatOpenAI(
        model=model, base_url=base or None, api_key=key,
        max_tokens=_MAX_TOKENS, timeout=20,
    )
```

- [ ] **Step 5: Run test to verify it passes**

Run: `.venv/bin/python -m pytest tests/test_concierge_llm.py -v`
Expected: PASS (2 passed).

- [ ] **Step 6: Commit**

```bash
git add sling-agentic-module/src/services/finder/concierge_llm.py sling-agentic-module/tests/test_concierge_llm.py sling-agentic-module/requirements.txt
git commit -m "feat(concierge): pluggable model factory + cheap/smart tier selection"
```

---

## Task 4: The concierge SSE tool-loop

Forked from `src/agent/ask_graph.py:ask_tier2`. Read-only (no confirm/write tiers). Emits `status` / `token` / `card` / `done` / `error`.

**Files:**
- Create: `sling-agentic-module/src/services/finder/concierge.py`
- Test: `sling-agentic-module/tests/test_concierge_loop.py`

- [ ] **Step 1: Write the failing test** (LLM + tools mocked; assert it emits a card then done)

```python
import asyncio, json
from unittest.mock import patch, AsyncMock, MagicMock
from src.services.finder.concierge import run_concierge

def test_loop_emits_card_then_done():
    # 1st LLM response: a tool call to find_restaurants. 2nd: a final text answer.
    tool_call = MagicMock(tool_calls=[{"name": "find_restaurants", "args": {"query": "biryani in bandra"}, "id": "t1"}], content="")
    final = MagicMock(tool_calls=[], content="Try Khane Khas in Bandra West.")
    fake_model = MagicMock()
    fake_model.bind_tools.return_value = fake_model
    fake_model.ainvoke = AsyncMock(side_effect=[tool_call, final])
    summary = {"pick": {"name": "Khane Khas"}, "confidence": "public-only"}
    full = {"pick": {"slug": "khane-khas", "name": "Khane Khas", "area": "Bandra West"}, "backups": []}

    async def go():
        with patch("src.services.finder.concierge.build_concierge_llm", return_value=fake_model), \
             patch("src.services.finder.concierge.find_restaurants", new=AsyncMock(return_value=(summary, full))):
            events = [e async for e in run_concierge("biryani in bandra", [], None, "d1", None)]
        kinds = [e.event for e in events]
        assert "card" in kinds and kinds[-1] == "done"
    asyncio.run(go())
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/python -m pytest tests/test_concierge_loop.py -v`
Expected: FAIL (ModuleNotFoundError).

- [ ] **Step 3: Implement**

Create `src/services/finder/concierge.py`:
```python
"""AI Concierge SSE loop — forked from agent/ask_graph.ask_tier2, read-only.
Streams status/token/card/done/error. Picks a model per turn, binds the two
finder tools, runs up to 4 iterations, emits a `card` per recommended pick."""
import json
import logging

from langchain_core.messages import SystemMessage, HumanMessage, AIMessage, ToolMessage

from src.orchestrator.ask import sse_event
from src.services.finder.concierge_llm import build_concierge_llm, pick_model
from src.services.finder.concierge_tools import find_restaurants, restaurant_details

log = logging.getLogger("finder.concierge")

_SYS = (
    "You are Restrobomb's restaurant concierge for Mumbai. Help a diner decide "
    "where to eat. Use the find_restaurants tool to get a pick from their query "
    "(pass area/lat/lng/budget when known). If their message is too vague AND no "
    "location is provided, ask ONE short question — the area — then stop. When you "
    "have a pick, reply in ONE warm sentence naming the place + one concrete reason. "
    "For follow-ups like 'cheaper' or 'closer to bandra', call find_restaurants "
    "again with the refinement. Never invent restaurants. Be concise, Gen-Z friendly, "
    "no emoji spam."
)


async def run_concierge(message, history, context, device_id, session_id):
    """Async generator of ServerSentEvent. context: dict|None with lat/lng."""
    model_id = pick_model(message)
    yield sse_event("status", {"state": "thinking", "model": model_id})
    model = build_concierge_llm(model_id).bind_tools([_lc_find, _lc_details])

    ctx = context or {}
    msgs = [SystemMessage(content=_SYS)]
    if ctx.get("lat") and ctx.get("lng"):
        msgs.append(SystemMessage(content=f"User location: lat={ctx['lat']}, lng={ctx['lng']} (use it)."))
    for t in (history or [])[-6:]:
        role = t.get("role") if isinstance(t, dict) else t.role
        content = t.get("content") if isinstance(t, dict) else t.content
        msgs.append(HumanMessage(content=content) if role == "user" else AIMessage(content=content))
    msgs.append(HumanMessage(content=message))

    for _ in range(4):
        try:
            resp = await model.ainvoke(msgs)
        except Exception as e:
            log.warning("concierge_llm_error %s", e)
            yield sse_event("error", {"message": "I hit a snag — try again?"})
            return
        msgs.append(resp)
        if not getattr(resp, "tool_calls", None):
            if resp.content:
                yield sse_event("token", {"text": resp.content})
            yield sse_event("done", {})
            return
        for call in resp.tool_calls:
            name, args, cid = call["name"], call.get("args", {}), call.get("id")
            yield sse_event("status", {"state": "searching"})
            if name == "find_restaurants":
                summary, full = await find_restaurants(
                    args.get("query", message), device_id=device_id, sessionId=session_id,
                    area=args.get("area"), lat=ctx.get("lat") or args.get("lat"),
                    lng=ctx.get("lng") or args.get("lng"), budget_max=args.get("budget_max"))
                if full.get("pick"):
                    yield sse_event("card", full)  # full RecommendResponse → UI renders the card
                msgs.append(ToolMessage(content=json.dumps(summary, default=str), tool_call_id=cid))
            elif name == "restaurant_details":
                summary, _ = await restaurant_details(args.get("slug", ""))
                msgs.append(ToolMessage(content=json.dumps(summary, default=str), tool_call_id=cid))
            else:
                msgs.append(ToolMessage(content=json.dumps({"error": "unknown tool"}), tool_call_id=cid))
    yield sse_event("done", {})


# LangChain tool schemas (the @langchain_tool wrappers just declare args for the
# model; execution is done inline above so we can stream cards).
from langchain_core.tools import tool as _tool  # noqa: E402


@_tool
def _lc_find(query: str, area: str | None = None, budget_max: int | None = None,
             lat: float | None = None, lng: float | None = None) -> str:
    """Search Mumbai restaurants for a diner. Pass area/budget/lat/lng when known."""
    return ""  # executed inline in run_concierge


@_tool
def _lc_details(slug: str) -> str:
    """Get details (vibe, hours, rating) for one restaurant by its slug."""
    return ""  # executed inline in run_concierge
```

- [ ] **Step 4: Run test to verify it passes**

Run: `.venv/bin/python -m pytest tests/test_concierge_loop.py -v`
Expected: PASS (1 passed).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/concierge.py sling-agentic-module/tests/test_concierge_loop.py
git commit -m "feat(concierge): SSE tool-loop (status/token/card/done) with inline cards"
```

---

## Task 5: The `POST /finder/concierge` SSE route

**Files:**
- Modify: `sling-agentic-module/src/routes/finder.py`

- [ ] **Step 1: Implement the route**

Add imports at the top of `src/routes/finder.py`:
```python
from sse_starlette.sse import EventSourceResponse
from src.models.finder import ConciergeRequest
from src.services.finder.concierge import run_concierge
```
Add the route (after `/events`):
```python
@router.post("/concierge")
async def concierge(req: ConciergeRequest, x_finder_device_id: str | None = Header(default=None)):
    """Phase B2 — streaming AI concierge (SSE). Anonymous, device-id scoped."""
    device_id = x_finder_device_id or "anon"
    ctx = req.context.model_dump(exclude_none=True) if req.context else {}
    history = [t.model_dump() for t in req.history]
    return EventSourceResponse(
        run_concierge(req.message, history, ctx, device_id, req.sessionId)
    )
```

- [ ] **Step 2: Verify it imports + the app boots**

Run: `.venv/bin/python -c "from src.app import app; print('ok')"`
Expected: prints `ok` (no import errors).

- [ ] **Step 3: Manual smoke (server running on :8080 with concierge env set)**

Set env when starting Sling: `CONCIERGE_MODEL=gpt-4o-mini OPENAI_COMPAT_API_BASE=https://api.openai.com/v1 OPENAI_COMPAT_API_KEY=sk-...` then:
```bash
curl -N -m 30 -X POST http://127.0.0.1:8080/finder/concierge \
  -H 'Content-Type: application/json' -H 'x-finder-device-id: c-1' \
  -d '{"message":"best biryani in bandra"}'
```
Expected: SSE stream with `event: status`, an `event: card` (with a pick), `event: token` (a sentence), `event: done`.

- [ ] **Step 4: Commit**

```bash
git add sling-agentic-module/src/routes/finder.py
git commit -m "feat(concierge): POST /finder/concierge SSE endpoint"
```

---

## Task 6: Frontend SSE reader hook

Adapt `client/src/hooks/useAskStream.js` (the canonical SSE fetch-reader) to the finder. Keep its `parseSseBlock`/`splitSseBuf` parsing; drop owner/confirm logic.

**Files:**
- Create: `finder-pwa/src/hooks/useConciergeStream.js`
- Test: `finder-pwa/src/hooks/useConciergeStream.test.js`

- [ ] **Step 1: Write the failing test** (parse an SSE buffer into events)

```js
import { describe, it, expect } from 'vitest'
import { parseSse } from './useConciergeStream'

describe('parseSse', () => {
  it('parses event/data frames', () => {
    const buf = 'event: status\ndata: {"state":"thinking"}\n\nevent: token\ndata: {"text":"hi"}\n\n'
    const { events, rest } = parseSse(buf)
    expect(events).toEqual([
      { event: 'status', data: { state: 'thinking' } },
      { event: 'token', data: { text: 'hi' } },
    ])
    expect(rest).toBe('')
  })
  it('keeps an incomplete trailing frame in rest', () => {
    const { events, rest } = parseSse('event: token\ndata: {"text":"hi"}\n\nevent: done\ndata: {}')
    expect(events.length).toBe(1)
    expect(rest).toContain('done')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd finder-pwa && npx vitest run src/hooks/useConciergeStream.test.js`
Expected: FAIL (parseSse is not a function).

- [ ] **Step 3: Implement**

Create `finder-pwa/src/hooks/useConciergeStream.js`:
```js
// SSE reader for the concierge — POST + ReadableStream, frame-parsed.
// Adapted from client/src/hooks/useAskStream.js (drops owner/confirm logic).
import { useCallback, useRef, useState } from 'react'
import { finderStorage } from '../storage/finderStorage'

const BASE = import.meta.env.VITE_FINDER_API || ''

export function parseSse(buf) {
  const events = []
  let rest = buf
  let idx
  while ((idx = rest.indexOf('\n\n')) !== -1) {
    const block = rest.slice(0, idx)
    rest = rest.slice(idx + 2)
    let event = 'message'
    let dataLine = ''
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLine += line.slice(5).trim()
    }
    if (!dataLine) continue
    try { events.push({ event, data: JSON.parse(dataLine) }) } catch { /* skip */ }
  }
  return { events, rest }
}

export function useConciergeStream() {
  const [streaming, setStreaming] = useState(false)
  const abortRef = useRef(null)

  const send = useCallback(async ({ message, history, context }, handlers) => {
    setStreaming(true)
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      const res = await fetch(`${BASE}/finder/concierge`, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-finder-device-id': finderStorage.getDeviceId() || '' },
        body: JSON.stringify({ message, history, context, sessionId: finderStorage.getSessionId() }),
      })
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true })
        const { events, rest } = parseSse(buf)
        buf = rest
        for (const ev of events) handlers[ev.event]?.(ev.data)
      }
    } catch (e) {
      if (e.name !== 'AbortError') handlers.error?.({ message: e.message })
    } finally {
      setStreaming(false)
    }
  }, [])

  const abort = useCallback(() => abortRef.current?.abort(), [])
  return { send, abort, streaming }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd finder-pwa && npx vitest run src/hooks/useConciergeStream.test.js`
Expected: PASS (2 passed).

- [ ] **Step 5: Commit**

```bash
git add finder-pwa/src/hooks/useConciergeStream.js finder-pwa/src/hooks/useConciergeStream.test.js
git commit -m "feat(concierge): finder SSE reader hook (useConciergeStream)"
```

---

## Task 7: Inline recommendation card

A compact card the chat renders for a `card` event. Reuses the pick shape + `bookingUrls`.

**Files:**
- Create: `finder-pwa/src/components/finder/ConciergeCard.jsx`

- [ ] **Step 1: Implement**

```jsx
// Compact in-chat recommendation card. Tap → /r/:slug (deep link, with recId).
import { useNavigate } from 'react-router-dom'
import { track } from '../../lib/track'

export function ConciergeCard({ rec }) {
  const nav = useNavigate()
  const p = rec?.pick
  if (!p) return null
  const go = () => {
    track('concierge_pick', { restaurantId: p.slug, area: p.area })
    nav(`/r/${p.slug}`, { state: { recId: rec.recId } })
  }
  return (
    <button onClick={go}
      className="self-start text-left max-w-[90%] rounded-2xl bg-canvas-700 px-4 py-3 hover:bg-canvas-600 transition"
      style={{ border: '1px solid rgba(124,255,178,0.3)' }}>
      <p className="text-cream font-medium">{p.name}</p>
      <p className="font-mono text-micro text-cream-dim mt-0.5">
        {p.area}{p.cuisines?.length ? ` · ${p.cuisines.slice(0, 2).join(', ')}` : ''}
        {p.perHeadInr ? ` · ~₹${p.perHeadInr}` : ''}
      </p>
      <span className="text-acid text-caption">i'm going →</span>
    </button>
  )
}
```

- [ ] **Step 2: Verify it builds**

Run: `cd finder-pwa && npm run build`
Expected: build succeeds.

- [ ] **Step 3: Commit**

```bash
git add finder-pwa/src/components/finder/ConciergeCard.jsx
git commit -m "feat(concierge): inline ConciergeCard"
```

---

## Task 8: The Concierge chat screen + route

Message list (user bubbles + assistant text + inline cards) + input. Mirrors `MenuChatDrawer` layout. Wires `useConciergeStream`. Tracks `concierge_opened`/`concierge_message`.

**Files:**
- Create: `finder-pwa/src/routes/ConciergeRoute.jsx`
- Modify: `finder-pwa/src/App.jsx` (add `/chat` route)

- [ ] **Step 1: Implement the route component**

Create `finder-pwa/src/routes/ConciergeRoute.jsx`:
```jsx
// /chat — AI Concierge. Streaming chat with inline recommendation cards.
import { useEffect, useRef, useState } from 'react'
import { useConciergeStream } from '../hooks/useConciergeStream'
import { ConciergeCard } from '../components/finder/ConciergeCard'
import { useGeoCity } from '../hooks/useGeoCity'
import { track } from '../lib/track'

export default function ConciergeRoute() {
  const { send, streaming } = useConciergeStream()
  const geo = useGeoCity()
  const [input, setInput] = useState('')
  // msgs: {role:'user'|'assistant', content?, card?}
  const [msgs, setMsgs] = useState([{ role: 'assistant', content: "Hey — what are you in the mood for? I'll find you a spot." }])
  const endRef = useRef(null)

  useEffect(() => { track('concierge_opened', {}) }, [])
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs])

  async function submit(e) {
    e?.preventDefault()
    const text = input.trim()
    if (!text || streaming) return
    setInput('')
    track('concierge_message', { query: text })
    const history = msgs.filter(m => m.content).map(m => ({ role: m.role, content: m.content }))
    setMsgs(m => [...m, { role: 'user', content: text }, { role: 'assistant', content: '' }])
    const ctx = (geo.lat && geo.lng) ? { lat: geo.lat, lng: geo.lng } : {}
    await send({ message: text, history, context: ctx }, {
      token: ({ text }) => setMsgs(m => { const c = [...m]; c[c.length - 1].content += text; return c }),
      card: (rec) => setMsgs(m => [...m, { role: 'assistant', card: rec }]),
      error: ({ message }) => setMsgs(m => { const c = [...m]; c[c.length - 1].content = message; return c }),
    })
  }

  return (
    <section className="stage flex flex-col h-[100dvh]">
      <header className="px-5 pt-4 pb-2">
        <span className="sticker bg-acid text-canvas" style={{ '--sticker-tilt': '-2deg' }}>✨ concierge</span>
      </header>
      <div className="flex-1 overflow-y-auto px-5 py-3 flex flex-col gap-2 max-w-xl mx-auto w-full">
        {msgs.map((m, i) => m.card
          ? <ConciergeCard key={i} rec={m.card} />
          : <div key={i} className={`max-w-[88%] px-3.5 py-2 rounded-2xl text-sm leading-snug ${m.role === 'user' ? 'self-end bg-magenta text-canvas' : 'self-start bg-canvas-700 text-cream'}`}>
              {m.content || (streaming && i === msgs.length - 1 ? '…' : '')}
            </div>)}
        <div ref={endRef} />
      </div>
      <form onSubmit={submit} className="px-5 py-3 flex gap-2 max-w-xl mx-auto w-full">
        <input value={input} onChange={e => setInput(e.target.value)} disabled={streaming}
          placeholder="cozy date night in bandra…" aria-label="Message the concierge"
          className="flex-1 rounded-full bg-canvas-700 text-cream px-4 py-3 outline-none placeholder:text-cream-dim" />
        <button type="submit" disabled={streaming || !input.trim()} aria-label="Send"
          className="btn-pill bg-cream text-canvas disabled:bg-canvas-600 disabled:text-cream-dim px-5">→</button>
      </form>
    </section>
  )
}
```

- [ ] **Step 2: Add the route**

In `finder-pwa/src/App.jsx`: `import ConciergeRoute from './routes/ConciergeRoute.jsx'` and add inside `<Routes>`:
```jsx
<Route path="/chat" element={<ConciergeRoute />} />
```

- [ ] **Step 3: Verify build**

Run: `cd finder-pwa && npm run build`
Expected: build succeeds.

- [ ] **Step 4: Commit**

```bash
git add finder-pwa/src/routes/ConciergeRoute.jsx finder-pwa/src/App.jsx
git commit -m "feat(concierge): /chat screen with streaming + inline cards"
```

---

## Task 9: Entry point on the welcome screen

**Files:**
- Modify: `finder-pwa/src/components/finder/CinematicWelcome.jsx`

- [ ] **Step 1: Add an "ask the concierge" affordance**

In `CinematicWelcome.jsx`, import `useNavigate` (if not present) and add a button below the search bar / quick prompts:
```jsx
<button onClick={() => nav('/chat')}
  className="mt-3 text-caption font-mono uppercase tracking-[0.18em] text-acid hover:text-cream transition">
  ✨ or ask the concierge →
</button>
```
(Where `nav = useNavigate()`.)

- [ ] **Step 2: Verify build**

Run: `cd finder-pwa && npm run build`
Expected: build succeeds.

- [ ] **Step 3: Commit**

```bash
git add finder-pwa/src/components/finder/CinematicWelcome.jsx
git commit -m "feat(concierge): welcome-screen entry point to /chat"
```

---

## Task 10: End-to-end validation + runbook note

**Files:**
- Modify: `docs/finder/LAUNCH_RUNBOOK.md` (env knobs)

- [ ] **Step 1: Full manual E2E** (Sling on :8080 with `CONCIERGE_MODEL` + `OPENAI_COMPAT_*` set; finder-pwa dev)

Open `/chat`, send: "cozy date night in bandra" → expect a streamed sentence + an inline card; tap it → lands on `/r/:slug`. Send a follow-up "anything cheaper?" → expect a new card. Send "suggest something good" with location denied → expect it asks for the area.

- [ ] **Step 2: Confirm analytics**

Query Supabase: `select event_type,count(*) from finder_events where event_type like 'concierge%' group by 1;` — expect `concierge_opened`, `concierge_message`, `concierge_pick`.

- [ ] **Step 3: Add concierge env to the runbook**

In `docs/finder/LAUNCH_RUNBOOK.md` env table, add: `CONCIERGE_MODEL` (default gpt-4o-mini), `CONCIERGE_MODEL_SMART` (default Haiku), `CONCIERGE_MAX_TOKENS`.

- [ ] **Step 4: Commit**

```bash
git add docs/finder/LAUNCH_RUNBOOK.md
git commit -m "docs(concierge): runbook env + E2E validated"
```

---

## Notes for the implementer

- **Model env:** the concierge uses its OWN env (`CONCIERGE_MODEL`/`_SMART`), separate from the finder parse/explain (`FINDER_LLM_*`). Default cheap (gpt-4o-mini); Groq = set `CONCIERGE_MODEL=llama-3.3-70b-versatile` + `OPENAI_COMPAT_API_BASE=https://api.groq.com/openai/v1`.
- **Why tools are executed inline** (not via LangChain's tool-node): we need to stream the FULL `RecommendResponse` to the UI as a `card` while giving the LLM only the compact summary. The `_lc_find`/`_lc_details` declarations exist only so `bind_tools` advertises the schema to the model.
- **Node proxy:** `/finder/concierge` is forwarded automatically by the existing `/finder` proxy and rate-limited by `finderLimiter`. SSE streams through http-proxy-middleware fine.
- **pytest** is not in the venv — `pip install pytest` once (Task pre-req). The finder tests are otherwise runnable standalone.
- **Cost guard:** the loop is capped at 4 iterations; default cheap model. If you wire `LLMRouter` later you get its session budget guard for free.
- **Geo caveat (Task 8):** the code assumes `useGeoCity()` exposes `lat`/`lng`. Verify — if it only returns `city`/`isLive`, extend the hook to surface the coordinates it already obtains from `navigator.geolocation`, or read coords once in `ConciergeRoute`. The concierge still works without location (it just asks for the area), so this is a quality detail, not a blocker.
- **`recId` in cards:** `find_restaurants` calls `recommend()`, which logs to `finder_recommendation_log` and returns `recId`. The `card` event carries the full `RecommendResponse` incl. `recId`, so a tap-through and later feedback are attributed correctly — same as the search path.
