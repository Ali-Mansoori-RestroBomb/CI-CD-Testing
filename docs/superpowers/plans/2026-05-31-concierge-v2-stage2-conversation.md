# Concierge v2 — Stage 2 (Two-way Conversation) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the concierge a genuine two-way dialogue — tappable chips for disambiguation and proactive next-questions, answers to the diner's own questions about the pick, and context that accumulates across turns.

**Architecture:** A new schema-only `propose_replies(message, chips[])` tool lets the LLM emit a question/suggestion plus tappable quick-replies; the concierge loop renders it as a `token` + a new `chips` SSE event and ends the turn. `restaurant_details` is extended so the model can answer "good for kids?/is it spicy?". The system prompt drives context accumulation, two-way Q&A, disambiguation, proactive chips, and on-demand ingredient answers. The frontend renders chips as tappable buttons above the always-present text input.

**Tech Stack:** Python 3.10 + FastAPI + LangChain tools + pytest (Sling); React + Vite + Vitest + @testing-library/react (finder-pwa).

**Spec:** `docs/superpowers/specs/2026-05-31-concierge-v2-design.md` (Stage 2 section).

---

## Conventions for this plan

- **Sling tests** (run from `sling-agentic-module/`): `PYTEST` ≔ `PYTHONPATH=. /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m pytest`. Always add `-q -p no:cacheprovider`.
- **Frontend tests** (from `finder-pwa/`): `npx vitest run <file>`; build: `npm run build`.
- Branch `feat/restaurant-finder-v0`. Commit after each task.
- The frontend SSE reader (`useConciergeStream.js`) dispatches `handlers[event.name]` — it needs NO change to support a `chips` event; the route just adds a `chips` handler.

---

## File structure

| File | Responsibility | Change |
|---|---|---|
| `sling-agentic-module/src/services/finder/concierge.py` | Loop: add `propose_replies` dispatch (emit `token`+`chips`, end turn); bind the new tool; system-prompt rewrite | Modify |
| `sling-agentic-module/src/services/finder/concierge_tools.py` | Extend `restaurant_details` summary (dishes, group/kid-friendly, perHead, specialty) | Modify |
| `sling-agentic-module/tests/test_concierge_loop.py` | Test: `propose_replies` emits a `chips` event + ends the turn | Modify |
| `sling-agentic-module/tests/test_concierge_tools.py` | Test: extended `restaurant_details` fields | Modify |
| `finder-pwa/src/components/finder/ChipRow.jsx` | Presentational tappable chip row | **Create** |
| `finder-pwa/src/components/finder/ChipRow.test.jsx` | Render/tap tests for `ChipRow` | **Create** |
| `finder-pwa/src/routes/ConciergeRoute.jsx` | Chips state + handler; `sendMessage(text)` refactor; render `<ChipRow>` above the input | Modify |

---

## Task 1: `propose_replies` tool + `chips` SSE event

**Files:**
- Modify: `sling-agentic-module/src/services/finder/concierge.py`
- Test: `sling-agentic-module/tests/test_concierge_loop.py` (append)

- [ ] **Step 1: Write the failing test** (append to `tests/test_concierge_loop.py`)

```python
def test_propose_replies_emits_chips_and_ends_turn():
    """When the model calls propose_replies, the loop emits the message as a
    token, a `chips` event, then done — and never hits find_restaurants."""
    call = MagicMock(tool_calls=[{
        "name": "propose_replies",
        "args": {"message": "creamy like — which vibe?",
                 "chips": ["Dal Makhani", "Pasta", "Thick shake"]},
        "id": "p1"}], content="")
    fake_model = MagicMock()
    fake_model.bind_tools.return_value = fake_model
    fake_model.ainvoke = AsyncMock(side_effect=[call])
    find_mock = AsyncMock()

    async def go():
        with patch("src.services.finder.concierge.build_concierge_llm", return_value=fake_model), \
             patch("src.services.finder.concierge.find_restaurants", new=find_mock):
            events = [e async for e in run_concierge("something creamy in bandra", [], None, "d1", None)]
        find_mock.assert_not_called()
        kinds = [e.event for e in events]
        assert "chips" in kinds
        assert kinds[-1] == "done"
        # the chips payload carries the options
        chips_ev = next(e for e in events if e.event == "chips")
        import json as _j
        assert _j.loads(chips_ev.data)["chips"] == ["Dal Makhani", "Pasta", "Thick shake"]
    asyncio.run(go())
```

- [ ] **Step 2: Run, verify FAIL**

Run: `PYTEST tests/test_concierge_loop.py::test_propose_replies_emits_chips_and_ends_turn -q -p no:cacheprovider`
Expected: FAIL (no `chips` event — `propose_replies` falls through to the unknown-tool branch).

- [ ] **Step 3: Add the tool stub + bind it + handle it in the loop**

In `concierge.py`, add the new stub next to the others at the bottom of the file (after `_lc_details`):
```python
@_tool("propose_replies")
def _lc_propose(message: str, chips: list[str]) -> str:
    """Ask the diner a question or offer next-step suggestions as tappable chips.
    Use to disambiguate a vague term (e.g. 'creamy' -> Dal Makhani / Pasta /
    Thick shake) or to offer the next useful refinement after a pick (cheaper /
    spicier / keep it veg). `message` is your short question or comment; `chips`
    are 2-4 short tap options. This ends your turn and waits for the diner."""
    return ""  # executed inline in run_concierge
```

Bind it — change the `bind_tools` line (currently `bind_tools([_lc_find, _lc_details])`) to:
```python
    model = build_concierge_llm(model_id).bind_tools([_lc_find, _lc_details, _lc_propose])
```

Handle it in the per-call loop. Replace the whole `for call in resp.tool_calls:` block (currently starting `for call in resp.tool_calls:` and ending at the `else:` unknown-tool append) with this version that adds a `propose_replies` branch and a `terminal` flag:
```python
        terminal = False
        for call in resp.tool_calls:
            name, args, cid = call["name"], call.get("args", {}), call.get("id")
            if name == "propose_replies":
                msg = (args.get("message") or "").strip()
                chips = [c for c in (args.get("chips") or []) if isinstance(c, str) and c.strip()][:4]
                if msg:
                    yield sse_event("token", {"text": msg})
                if chips:
                    yield sse_event("chips", {"chips": chips})
                msgs.append(ToolMessage(content=json.dumps({"shown": True}), tool_call_id=cid))
                terminal = True
                continue
            yield sse_event("status", {"state": "searching"})
            if name == "find_restaurants":
                eff_area = args.get("area") or ctx.get("area")
                eff_lat = ctx.get("lat") or args.get("lat")
                eff_lng = ctx.get("lng") or args.get("lng")
                # Hard guard: the recommend engine silently defaults to a busy area
                # (Bandra) when given no area, which makes the concierge "guess" a
                # location. Refuse to search without an area or lat/lng — feed the
                # model a result that forces it to ask the diner where they are.
                if not eff_area and not (eff_lat and eff_lng):
                    msgs.append(ToolMessage(content=json.dumps({
                        "need_location": True,
                        "message": "No area or user location is known. Do NOT guess. "
                                   "Ask the diner which area of Mumbai they're in or "
                                   "want to eat in, then stop.",
                    }), tool_call_id=cid))
                    continue
                summary, full = await find_restaurants(
                    args.get("query", message), device_id=device_id, sessionId=session_id,
                    area=eff_area, lat=eff_lat, lng=eff_lng,
                    budget_max=_as_int(args.get("budget_max")))
                pick = full.get("pick")
                if pick and pick.get("slug") not in seen_slugs:
                    seen_slugs.add(pick.get("slug"))
                    emitted_pick = True
                    yield sse_event("card", full)
                msgs.append(ToolMessage(content=json.dumps(summary, default=str), tool_call_id=cid))
            elif name == "restaurant_details":
                summary, _ = await restaurant_details(args.get("slug", ""))
                msgs.append(ToolMessage(content=json.dumps(summary, default=str), tool_call_id=cid))
            else:
                msgs.append(ToolMessage(content=json.dumps({"error": "unknown tool"}), tool_call_id=cid))
        if terminal:
            yield sse_event("done", {})
            return
```

(This preserves every existing branch verbatim; it only adds the `terminal`/`propose_replies` handling around them.)

- [ ] **Step 4: Run, verify PASS** (new test + no regression)

Run: `PYTEST tests/test_concierge_loop.py -q -p no:cacheprovider`
Expected: PASS (all, including the existing loop tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/concierge.py sling-agentic-module/tests/test_concierge_loop.py
git commit -m "feat(concierge-v2): propose_replies tool + chips SSE event

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 2: Extend `restaurant_details` for two-way Q&A

**Files:**
- Modify: `sling-agentic-module/src/services/finder/concierge_tools.py` (the `restaurant_details` summary dict)
- Test: `sling-agentic-module/tests/test_concierge_tools.py` (append)

- [ ] **Step 1: Write the failing test** (append to `tests/test_concierge_tools.py`)

```python
def test_restaurant_details_returns_extended_fields():
    from src.services.finder.concierge_tools import restaurant_details
    doc = {
        "name": "Rasile", "area": "Mira Road", "cuisines": ["North Indian"],
        "priceBand": "value", "perHeadInr": 400,
        "sources": {"google": {"rating": 4.3, "reviewCount": 210, "openHours": "11-23"}},
        "attributes": {
            "signature_dishes": ["Dal Makhani", "Kulcha", "Lassi", "Extra"],
            "ambience": ["lively"], "bar": False, "group_friendly": True,
            "specialty_cuisine": "punjabi", "audience": ["families", "kids"],
        },
    }
    async def go():
        with patch("src.services.finder.concierge_tools.get_restaurant", new=AsyncMock(return_value=doc)):
            summary, full = await restaurant_details("rasile")
        assert summary["found"] is True
        assert summary["signatureDishes"] == ["Dal Makhani", "Kulcha", "Lassi"]  # capped 3
        assert summary["perHeadInr"] == 400
        assert summary["group_friendly"] is True
        assert summary["kid_friendly"] is True          # derived from audience
        assert summary["specialty"] == "punjabi"
    asyncio.run(go())
```

- [ ] **Step 2: Run, verify FAIL**

Run: `PYTEST tests/test_concierge_tools.py::test_restaurant_details_returns_extended_fields -q -p no:cacheprovider`
Expected: FAIL (`KeyError`/missing keys).

- [ ] **Step 3: Extend the `restaurant_details` summary**

In `concierge_tools.py`, the `restaurant_details` function currently builds:
```python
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
Replace that block with:
```python
    g = (doc.get("sources") or {}).get("google") or {}
    attrs = doc.get("attributes") or {}
    dishes = [d for d in (attrs.get("signature_dishes") or []) if isinstance(d, str) and d.strip()][:3]
    audience = " ".join(str(a).lower() for a in (attrs.get("audience") or []))
    occasions = " ".join(str(o).lower() for o in (attrs.get("indian_occasions") or []))
    kid_friendly = ("kid" in audience or "family" in audience or "families" in audience
                    or "kids_birthday" in occasions or "family" in occasions)
    summary = {
        "found": True, "name": doc.get("name"), "area": doc.get("area"),
        "cuisines": doc.get("cuisines"), "priceBand": doc.get("priceBand"),
        "perHeadInr": doc.get("perHeadInr"),
        "rating": g.get("rating"), "reviewCount": g.get("reviewCount"),
        "ambience": attrs.get("ambience"), "bar": attrs.get("bar"),
        "openHours": g.get("openHours"),
        "signatureDishes": dishes,
        "specialty": attrs.get("specialty_cuisine"),
        "group_friendly": bool(attrs.get("group_friendly")),
        "kid_friendly": bool(kid_friendly),
    }
    return summary, doc
```

- [ ] **Step 4: Run, verify PASS**

Run: `PYTEST tests/test_concierge_tools.py -q -p no:cacheprovider`
Expected: PASS (all, including the existing tool tests).

- [ ] **Step 5: Commit**

```bash
git add sling-agentic-module/src/services/finder/concierge_tools.py sling-agentic-module/tests/test_concierge_tools.py
git commit -m "feat(concierge-v2): restaurant_details returns dishes/group/kid/perHead for Q&A

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 3: System-prompt rewrite (context-merge, Q&A, disambiguation, proactive, ingredients)

**Files:**
- Modify: `sling-agentic-module/src/services/finder/concierge.py` (the `_SYS` string)

This is a prompt change (config, not unit-testable on its own); it's verified by the loop test from Task 1 (propose_replies reachable) and the manual E2E in Task 5.

- [ ] **Step 1: Replace `_SYS`**

In `concierge.py`, replace the entire `_SYS = (...)` assignment with the following. NOTE: this is one Python string built by implicit concatenation of adjacent string literals — every physical line MUST be its own complete `"..."` literal (no raw newline inside a literal). Copy it verbatim:
```python
_SYS = (
    "You are Restrobomb's restaurant concierge for Mumbai — a warm, decisive, "
    "two-way guide. Help a diner decide where to eat through real conversation. "
    "TOOLS (always use them; never answer restaurant facts from your own memory, "
    "never invent restaurants): "
    "(1) find_restaurants — get a real pick (shown to the diner as a card). "
    "(2) restaurant_details — look up facts about a specific place (dishes, rating, "
    "group/kid-friendly, hours) to answer the diner's questions. "
    "(3) propose_replies(message, chips) — ask ONE question or offer next-step "
    "suggestions as 2-4 tappable chips, then wait for the diner. "
    "ACCUMULATE CONTEXT: carry EVERY constraint the diner has given across the "
    "whole conversation — area, cuisine, dietary (veg/jain), budget, group size, "
    "occasion — and pass them all into each find_restaurants call. Refinements "
    "build on prior turns; never drop an earlier constraint. "
    "LOCATION IS REQUIRED before searching: only call find_restaurants when you "
    "have an AREA the diner named OR a user lat/lng. If neither, do NOT guess — "
    "ask for the area (a food mood alone is not enough). "
    "DISAMBIGUATE vague asks: if a word could mean very different dishes (e.g. "
    "'creamy' could be Dal Makhani, pasta, or a thick shake; also 'something light', "
    "'fancy'), call propose_replies to ask which they mean with tappable chips "
    "instead of guessing. Only when the ask is genuinely ambiguous. "
    "ANSWER THEIR QUESTIONS: if the diner asks about the current pick ('good for "
    "kids?', 'is it spicy?', 'how late open?'), use restaurant_details and answer "
    "from real data. If they ask what's in a dish, you MAY describe its typical "
    "ingredients from general culinary knowledge (clearly as 'usually made with...'). "
    "AFTER A PICK: reply in ONE warm plain-text sentence (no markdown or asterisks) "
    "naming the SAME restaurant the tool returned as 'pick' (never a backup), then "
    "call propose_replies to offer the next useful refinement as chips (e.g. "
    "'cheaper', 'spicier', 'keep it veg', 'different cuisine'). If the pick is a "
    "poor fit, search again with a sharper query instead of naming another place. "
    "Be concise and Gen-Z friendly. No emoji spam."
)
```

After editing, sanity-check the module imports cleanly (Step 2).

- [ ] **Step 2: Verify the module imports cleanly**

Run: `PYTEST tests/test_concierge_loop.py -q -p no:cacheprovider`
Expected: PASS (a syntax error in `_SYS` would fail collection here). All loop tests still pass.

- [ ] **Step 3: Commit**

```bash
git add sling-agentic-module/src/services/finder/concierge.py
git commit -m "feat(concierge-v2): conversation system prompt (merge/Q&A/disambiguate/proactive)

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 4: Frontend chips rendering

**Files:**
- Create: `finder-pwa/src/components/finder/ChipRow.jsx`
- Create: `finder-pwa/src/components/finder/ChipRow.test.jsx`
- Modify: `finder-pwa/src/routes/ConciergeRoute.jsx`

- [ ] **Step 1: Write the failing `ChipRow` test**

Create `finder-pwa/src/components/finder/ChipRow.test.jsx`:
```jsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ChipRow } from './ChipRow'

describe('ChipRow', () => {
  it('renders nothing when there are no chips', () => {
    const { container } = render(<ChipRow chips={[]} onTap={() => {}} />)
    expect(container.firstChild).toBeNull()
  })
  it('renders chips and calls onTap with the chip text', () => {
    const onTap = vi.fn()
    render(<ChipRow chips={['Dal Makhani', 'Pasta']} onTap={onTap} />)
    fireEvent.click(screen.getByText('Pasta'))
    expect(onTap).toHaveBeenCalledWith('Pasta')
  })
  it('disables taps while streaming', () => {
    const onTap = vi.fn()
    render(<ChipRow chips={['x']} onTap={onTap} disabled />)
    fireEvent.click(screen.getByText('x'))
    expect(onTap).not.toHaveBeenCalled()
  })
})
```

- [ ] **Step 2: Run, verify FAIL**

Run: `cd finder-pwa && npx vitest run src/components/finder/ChipRow.test.jsx`
Expected: FAIL (`ChipRow` not found).

- [ ] **Step 3: Implement `ChipRow.jsx`**

Create `finder-pwa/src/components/finder/ChipRow.jsx`:
```jsx
// Tappable quick-reply chips (disambiguation options + proactive next-steps).
// Sits above the always-present text input; tapping submits the chip's text.
export function ChipRow({ chips, onTap, disabled = false }) {
  const items = (chips || []).filter(Boolean)
  if (items.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2 px-5 pb-2 max-w-xl mx-auto w-full">
      {items.map((c, i) => (
        <button key={`${c}-${i}`} type="button" disabled={disabled}
          onClick={() => !disabled && onTap(c)}
          className="btn-pill bg-canvas-700 text-cream text-caption px-3 py-1.5 border border-acid/40 disabled:opacity-50">
          {c}
        </button>
      ))}
    </div>
  )
}
```

- [ ] **Step 4: Run, verify PASS**

Run: `cd finder-pwa && npx vitest run src/components/finder/ChipRow.test.jsx`
Expected: PASS (3 passed).

- [ ] **Step 5: Wire chips into `ConciergeRoute.jsx`**

Replace the entire contents of `finder-pwa/src/routes/ConciergeRoute.jsx` with (adds `chips` state, a `chips` SSE handler, a `sendMessage(text)` refactor so chips and the form share one path, clears chips on each send, and renders `<ChipRow>` above the input):
```jsx
// /chat — AI Concierge. Streaming chat with inline cards + tappable chips.
import { useEffect, useRef, useState } from 'react'
import { useConciergeStream } from '../hooks/useConciergeStream'
import { ConciergeCard } from '../components/finder/ConciergeCard'
import { ChipRow } from '../components/finder/ChipRow'
import { useGeoCity } from '../hooks/useGeoCity'
import { track } from '../lib/track'

export default function ConciergeRoute() {
  const { send, streaming } = useConciergeStream()
  const geo = useGeoCity()
  const [input, setInput] = useState('')
  const [chips, setChips] = useState([])
  // msgs: {role:'user'|'assistant', content?, card?}
  const [msgs, setMsgs] = useState([{ role: 'assistant', content: "Hey — what are you in the mood for? I'll find you a spot." }])
  const endRef = useRef(null)

  useEffect(() => { track('concierge_opened', {}) }, [])
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [msgs])

  async function sendMessage(text) {
    const t = (text || '').trim()
    if (!t || streaming) return
    setChips([])                       // a new turn supersedes the old chips
    track('concierge_message', { query: t })
    // History = every non-card turn (cards aren't replayed to the LLM). Keep
    // empty-string assistant turns so an errored turn still appears in context.
    const history = msgs.filter(m => !m.card).map(m => ({ role: m.role, content: m.content || '' }))
    setMsgs(m => [...m, { role: 'user', content: t }, { role: 'assistant', content: '' }])
    const ctx = (geo.lat && geo.lng) ? { lat: geo.lat, lng: geo.lng } : {}
    // Replace the last message immutably — never mutate the committed state object.
    const patchLast = (patch) => setMsgs(m => {
      const c = [...m]
      const last = c[c.length - 1]
      c[c.length - 1] = { ...last, ...patch(last) }
      return c
    })
    await send({ message: t, history, context: ctx }, {
      token: ({ text }) => patchLast((last) => ({ content: (last.content || '') + text })),
      // Insert the card BEFORE the trailing assistant text bubble so the bubble
      // stays last and keeps receiving token text (the reply references the card).
      card: (rec) => setMsgs(m => {
        const c = [...m]
        c.splice(Math.max(0, c.length - 1), 0, { role: 'assistant', card: rec })
        return c
      }),
      chips: ({ chips }) => setChips(Array.isArray(chips) ? chips : []),
      error: ({ message }) => patchLast(() => ({ content: message })),
    })
  }

  function submit(e) {
    e?.preventDefault()
    const text = input
    setInput('')
    sendMessage(text)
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
      <ChipRow chips={chips} onTap={sendMessage} disabled={streaming} />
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

- [ ] **Step 6: Run tests + build**

Run: `cd finder-pwa && npx vitest run src/components/finder/ChipRow.test.jsx`
Expected: PASS (3 passed).
Run: `cd finder-pwa && npm run build`
Expected: build succeeds.

- [ ] **Step 7: Commit**

```bash
git add finder-pwa/src/components/finder/ChipRow.jsx finder-pwa/src/components/finder/ChipRow.test.jsx finder-pwa/src/routes/ConciergeRoute.jsx
git commit -m "feat(concierge-v2): tappable chips above the chat input

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

## Task 5: Manual end-to-end verification

**Files:** none.

- [ ] **Step 1: Restart Sling (key only in `.env`, prod-like) and the dev server**

```bash
cd sling-agentic-module
pkill -f "uvicorn src.app:app" 2>/dev/null; sleep 1
ENABLE_CRON=false FINDER_LLM_PROVIDER=anthropic FINDER_LLM_MODEL=claude-haiku-4-5-20251001 \
FINDER_LLM_PARSE=always CONCIERGE_MODEL=claude-haiku-4-5-20251001 CONCIERGE_MODEL_SMART=claude-haiku-4-5-20251001 \
nohup /Users/dashdub/Documents/SaaS/restrobomb.nosync/sling-agentic-module/.venv/bin/python -m uvicorn src.app:app --host 127.0.0.1 --port 8080 > /tmp/sling_v2.log 2>&1 &
sleep 6 && curl -s http://127.0.0.1:8080/finder/healthz
# dev server (only if not already running):
cd ../finder-pwa && FINDER_PROXY_TARGET=http://127.0.0.1:8080 nohup npm run dev > /tmp/finder_pwa_dev.log 2>&1 & sleep 4
```

- [ ] **Step 2: Disambiguation emits chips**

```bash
curl -sN -X POST http://127.0.0.1:8080/finder/concierge -H "Content-Type: application/json" \
  -H "x-finder-device-id: s2" -d '{"message":"something creamy in bandra"}' --max-time 45 | grep '^event:'
```
Expected: a `token` (the "which creamy?" question) + a `chips` event, then `done` — and NO `card`.

- [ ] **Step 3: Browser flow** — open `http://localhost:5180/chat`:
  - "something creamy in bandra" → a question bubble + tappable chips (Dal Makhani / Pasta / …); the text input is still usable.
  - Tap a chip → it sends, context merges (area stays "bandra"), a card appears, and proactive chips (cheaper / spicier / …) show below.
  - Ask "is it good for kids?" → a real answer (not a new card).
  - Type a free-text feeling instead of tapping → still works.

- [ ] **Step 4:** If anything misbehaves, fix in the owning task before closing Stage 2.

---

## Done criteria

- `propose_replies` emits a `token` + `chips` event and ends the turn; `restaurant_details` returns the extended fields; the system prompt drives merge/Q&A/disambiguation/proactive chips.
- The `/chat` UI renders tappable chips above the always-present input; tapping submits and clears them.
- All new pytest + vitest tests pass; `npm run build` succeeds; existing `test_concierge_*` still green.
- Manual flow shows disambiguation chips, proactive chips, two-way Q&A, and context carrying across turns.
