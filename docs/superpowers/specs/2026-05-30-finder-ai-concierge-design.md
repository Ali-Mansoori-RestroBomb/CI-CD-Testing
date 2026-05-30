# Restaurant Finder — AI Concierge (Phase B2) — Design

**Date:** 2026-05-30 · **Status:** approved (brainstorm) → writing-plans next

## Goal

A consumer-facing **conversational concierge** for the Finder: a free-form chat
that recommends restaurants from natural language, refines in-thread, and asks a
clarifying question only when it genuinely can't help. The AI-native headline of
the Finder, built by **reusing** the brain's proven Ask pipeline and the finder
recommend engine — not a new agent stack.

## Behaviour

Free-form agent, recommend-first:

- **Has signal → recommend now.** "malvani seafood in dadar under 800" returns a
  pick immediately, with a one-line why and an "i'm going →" deep link.
- **Refine in-thread.** "anything cheaper?" / "closer to bandra" refine the same
  conversation (reusing the A3.1 follow-up-merge in `services/finder/session.py`).
- **Too thin → ask ONE thing.** "suggest something good" with no usable signal →
  asks for the single most valuable slot (area).
- **Location beats asking.** If the PWA already has geolocation permission, every
  concierge call passes `lat/lng`; "suggest something good" near the user returns
  a pick with no question. Only ask for area when there is no location AND no area
  in the message AND the engine no-matched.
- **Read-only.** The concierge recommends and explains; it does NOT book or write
  (the Action Sheet on the detail page handles booking). No confirm-flow.

## Architecture — backend

Reuse the **production Ask loop (Stack A)**, NOT the empty LangGraph registry.
(Per the infra map: `agent/ask_graph.py:242 ask_tier2` is a hand-rolled
tool-calling loop with SSE streaming, follow-ups, and cost tracking; the
LangGraph `agent/graph.py` + `tools/registry.py` stack has an empty `EXECUTORS`
and is bypassed by production — do not adopt it.)

### Endpoint

`POST /finder/concierge` — SSE (`EventSourceResponse`), anonymous, keyed on the
`X-Finder-Device-Id` header (the finder's identity), NOT `restaurant_id`.

Request:
```json
{
  "message": "take my parents somewhere nice, south indian, andheri, not pricey",
  "sessionId": "<per-tab id>",
  "context": { "lat": 19.11, "lng": 72.86 },          // optional, when granted
  "history": [ {"role":"user","content":"..."}, {"role":"assistant","content":"..."} ]  // last ~6 turns, client-owned
}
```

SSE events (reuse the existing vocabulary from `orchestrator/ask.py:sse_event`):
`status` (thinking/searching) · `token` (streamed reply text) · `card`
(a recommendation card payload to render inline) · `done` · `error`. (No
`action`/`confirm` — read-only.)

### The loop

A `finder_concierge(message, history, context, device_id)` async generator,
forked from `ask_tier2`:
1. Build the chat model (see Model Switching) and `bind_tools([find_restaurants, restaurant_details])`.
2. Up to N=4 iterations: model call → if it requests a tool, run it, append the
   (truncated) result, continue; if it produces text, stream tokens and finish.
3. When `find_restaurants` returns picks, emit a `card` SSE event per pick (full
   `RestaurantOut` shape, incl. `bookingUrls`) so the UI renders cards; the LLM
   gets only a compact summary (via `result_budget.truncate_tool_result`).

### Tools (read-only `@langchain_tool` JSON wrappers — the `ask_graph.py:75` pattern)

- **`find_restaurants(query, area?, budget_max?, lat?, lng?, open_now?)`** →
  constructs a `RecommendRequest` + uses the request's `device_id`, calls
  `services/finder/orchestrator.recommend()`, returns a compact summary
  `{pick, backups[:2], confidence, relaxed, no_match}` to the LLM and the full
  `RecommendResponse` to the UI (as `card` events). Location/area/budget flow
  from the concierge context + the LLM's extracted args.
- **`restaurant_details(slug)`** → `services/finder/restaurant_detail.get_restaurant()`,
  returns a compact `{name, area, cuisines, rating, priceBand, vibe, openHours}`
  for answering "what's it like / is it open?" follow-ups.

### Conversation state

Client-owned `history` (last ~6 turns) is replayed into the prompt (Stack-A
style — no new server memory store). The `find_restaurants` tool passes
`sessionId` to `recommend()`, so the existing A3.1 follow-up-merge still works for
"cheaper"/"different one" within a thread.

## Architecture — model switching

Not purely Haiku — switch across providers per conversation.

- **`build_concierge_llm(model_id) -> BaseChatModel`** — a factory returning a
  tool-calling LangChain chat model for the chosen provider:
  - `claude-*` → `ChatAnthropic`
  - `gpt-*` → `ChatOpenAI(base_url=OpenAI)`
  - Groq (`llama-*`) → `ChatOpenAI(base_url=https://api.groq.com/openai/v1)`
  All three support function-calling, so the tool loop runs on any of them.
- **Tiering:** default = **cheap** model (`CONCIERGE_MODEL`, e.g. `gpt-4o-mini`
  or `llama-3.3-70b-versatile`); **escalate to smart** (`CONCIERGE_MODEL_SMART`,
  e.g. Haiku/Sonnet) only on hard turns — multi-constraint or ambiguous —
  mirroring the existing per-request tier classifier idea (`routes/ask.py:88`).
  Default-cheap keeps cost ~gpt-4o-mini levels; escalation is the exception.
- **Env:** `CONCIERGE_PROVIDER`, `CONCIERGE_MODEL`, `CONCIERGE_MODEL_SMART`,
  reusing `OPENAI_COMPAT_API_BASE/KEY` + `ANTHROPIC_API_KEY`. Cost logged per turn.

## Architecture — frontend

Mirror the existing chat UIs:

- **`ConciergeChat` route/component** in `finder-pwa` (new `/chat` route): message
  bubbles + typewriter from `customer-pwa/.../MenuChatDrawer.jsx`; SSE event
  handling (status timeline, token streaming, follow-up chips) from
  `client/.../AskPanel.jsx`.
- **SSE reader:** copy `client/src/hooks/useAskStream.js` into finder-pwa (it has
  no SSE today — only `fetch`/JSON via `useFinderAPI`).
- **Inline cards:** `card` events render a compact `RecommendationCard` in the
  thread; "i'm going →" → `nav('/r/:slug', { state: { recId } })`.
- **Entry point:** an "✨ ask the concierge" affordance on the welcome screen
  (and optionally the no-match card).
- **Analytics:** add `concierge_opened`, `concierge_message`, `concierge_pick` to
  the Phase D `EventType` vocab; `track()` them.

## Reuse vs build

**Reuse (production-ready):** the `ask_tier2` SSE tool-loop pattern; the
`@langchain_tool` JSON wrapper; the SSE event vocabulary + `sse_event`;
`truncate_tool_result`; `useAskStream.js`; `MenuChatDrawer`/`AskPanel` UI;
`recommend()` + `get_restaurant()` + the finder `session.py` follow-up merge.

**Build (new):** the two finder tool wrappers; `POST /finder/concierge` (anon /
device-id scoped); `build_concierge_llm` factory + tier escalation; the
`ConciergeChat` component + finder SSE plumbing; the 3 concierge analytics events.

## Non-goals (v0)

- No booking/ordering/writes through chat (no confirm-flow).
- No new server-side memory/checkpoint store (client-owned history + finder session).
- Not the LangGraph supervisor graph.
- No voice in chat (the search bar already has voice; chat is text v0).

## Risks / mitigations

- **Cost** — default cheap model + escalate-only-when-hard; read-only tools cap
  the loop at N=4; reuse the budget guard if wired through `LLMRouter`.
- **Tool-call reliability across providers** — gpt-4o-mini / Groq-70B / Haiku all
  support function-calling; validate each in the plan's test step.
- **Latency** — streaming SSE hides it; tool calls reuse the already-fast recommend.
