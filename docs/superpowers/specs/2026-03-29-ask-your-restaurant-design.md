# Ask Your Restaurant — Design Spec

**Date:** 2026-03-29
**Status:** Approved
**Scope:** `sling-agentic-module/` (brain) + `server/` (gateway) + `client/` (dashboard UI)
**Parent:** Phase 2 of [Sling Brain Design](2026-03-14-sling-brain-design.md) — Owner Intelligence

## Problem

Restaurant owners have data (orders, revenue, reviews, menu performance) scattered across dashboard pages. To answer "What's my best seller this week?" they navigate to Analytics, filter by date, scan a table. To understand "Why did Tuesday drop?" they'd need to cross-reference orders, reviews, and time patterns manually. There's no way to just ask.

The brain spec (Phase 1) established the FastAPI microservice, LangGraph skeleton, and tool registry shell. But no owner-facing query system exists yet — `brainClient.ask()` is defined in Node.js but points to a nonexistent route.

## Design Philosophy

**"Ask, don't navigate."** The owner types a question in plain language and gets a data-backed answer with specific numbers, patterns, and actionable suggestions. The brain feels alive — it shows what it's doing while it works, streams answers token by token, and can execute actions on the owner's behalf with confirmation.

Principles:
- **Two-tier intelligence** — fast deterministic pipelines for common questions, LangGraph supervisor for complex reasoning. Matches the brain's "95% deterministic" philosophy.
- **Hybrid stream** — status updates during tool execution ("Querying last week's orders...", "Found 342 orders..."), then streamed answer. Owner sees the brain working.
- **Read + confirm-to-write** — brain recommends actions, owner confirms before execution. Never auto-executes.
- **Spotlight + panel** — quick ask from anywhere, deep conversation in a slide-over. Owner keeps working while the brain answers.

## Architecture

```
Owner types question
        |
        v
  Node.js gateway
  POST /restaurants/:id/brain/ask (SSE proxy)
  Auth: requireOwner + requireActivePlan + requirePlanFeature('brainAsk')
        |
        v
  FastAPI POST /brain/ask (SSE response)
        |
        v
  INTENT CLASSIFIER (1 Haiku call)
  Output: {intent, complexity, time_range, time_start, time_end, entity, follow_up}
        |
   complexity?
   |
   |-- simple --> ORCHESTRATOR (Tier 1)
   |                |
   |                |-- Intent -> fixed query pipeline (deterministic)
   |                |-- MongoDB queries via owner_tools
   |                |-- 1 Haiku synthesis call
   |                |-- Stream answer
   |                |-- Total: 2 LLM calls, ~1-2 seconds
   |
   |-- complex --> LANGGRAPH SUPERVISOR (Tier 2)
                    |
                    |-- LLM decides which tools to call (function-calling)
                    |-- Multi-step tool chaining
                    |-- Self-review node (quality check)
                    |-- Can propose write actions (SSE action events)
                    |-- 3-6 LLM calls (Haiku for tools, Sonnet for reasoning)
                    |-- Total: ~3-8 seconds
```

### SSE Stream Protocol

Both tiers emit the same event types:

```
event: status
data: {"type": "thinking", "message": "Understanding your question..."}

event: status
data: {"type": "tool", "message": "Querying last week's orders...", "tool": "query_orders"}

event: status
data: {"type": "tool_result", "message": "Found 342 orders", "tool": "query_orders"}

event: token
data: {"text": "Your"}

event: token
data: {"text": " top"}

event: action
data: {"type": "confirm", "id": "act_123", "label": "Mark Paneer Tikka unavailable", "tool": "update_item_availability", "params": {"item_id": "...", "available": false}}

event: done
data: {"total_tokens": 850, "tools_used": ["query_orders", "query_menu_performance"], "follow_ups": ["Compare to last week?", "Show category breakdown"]}
```

### Confirm-to-Write Flow

When the brain recommends an action:
1. SSE emits `action` event with confirm button data
2. Owner clicks Confirm in the UI
3. Client calls `POST /restaurants/:id/brain/ask/confirm` with `{action_id, session_id}`
4. Brain calls Node.js internal API (shared-secret auth, not JWT)
5. Node.js executes the write with existing validation + socket emissions
6. Brain streams confirmation: "Done — Paneer Tikka marked unavailable"

The brain never writes to MongoDB directly. All writes go through Express to preserve validation, socket emissions, and audit logging.

### Conversation Memory

- Each owner gets a session thread via LangGraph checkpointing, keyed by `restaurantId + sessionId`
- Follow-up questions carry context from previous messages in the session
- Session expires after 30 minutes of inactivity
- No persistent cross-session history (MVP)
- If a Tier 1 answer gets a follow-up implying it wasn't sufficient, the session upgrades to Tier 2 for remaining questions

## Intent Classification

Single Haiku call that categorizes the question and determines routing.

**Classifier prompt:**
```
You are a restaurant query classifier. Given the owner's question and conversation history, output JSON:
{"intent": "...", "complexity": "simple|complex", "time_range": "today|yesterday|this_week|last_week|this_month|last_month|custom", "time_start": "ISO or null", "time_end": "ISO or null", "entity": "dish name or category or null", "follow_up": true|false}
```

**Intent categories:**

| Intent | Example Questions | Tier | Queries |
|--------|------------------|------|---------|
| `top_items` | "Best sellers this week", "Most popular dish" | 1 | Orders aggregation |
| `revenue` | "Revenue today", "Sales last month", "How much did I make?" | 1 | Orders sum by date |
| `order_count` | "How many orders yesterday?", "Orders this week?" | 1 | Orders count by date |
| `item_performance` | "How is Paneer Tikka doing?", "Show me Biryani stats" | 1 | Item orders + reviews + revenue |
| `category_breakdown` | "Which category sells most?", "Starters vs Mains?" | 1 | Orders grouped by category |
| `time_patterns` | "What's my busiest hour?", "Peak days?" | 1 | Orders grouped by hour/day |
| `review_summary` | "What are customers saying?", "Any bad reviews?" | 1 | Reviews aggregation + sentiment |
| `compare` | "Compare this week to last week", "Tuesday vs Wednesday" | 2 | Multiple time-range queries + reasoning |
| `diagnose` | "Why did sales drop?", "Why is X not selling?" | 2 | Multi-query + correlation + reasoning |
| `recommend` | "What should I change?", "What should I prep tomorrow?" | 2 | Menu performance + trends + reasoning |
| `action` | "Disable Paneer Tikka", "Change price of X to 200" | 2 | Lookup + confirm-to-write |
| `unknown` | Off-topic or unclear | 1 | Clarification response (no DB query) |

**Complexity rules:**
- Single data lookup with one aggregation = `simple` (Tier 1)
- Comparison across time ranges, correlation across data types, multi-step reasoning = `complex` (Tier 2)
- Any write action = `complex` (Tier 2, for safety)
- Follow-up to a complex thread stays `complex`

**Time range defaults:** If the owner doesn't specify, default to last 7 days. The classifier extracts relative dates ("yesterday", "last Tuesday", "this month") into absolute ISO dates using the restaurant's timezone.

## Data Tools

### Read Tools (Tier 1 + Tier 2)

| Tool | Input | Output | Collection |
|------|-------|--------|------------|
| `query_orders` | `{time_start, time_end, group_by?, dish_name?, category?, limit?}` | `{total_orders, total_revenue, avg_order_value, orders_by_group[]}` | Orders |
| `query_top_items` | `{time_start, time_end, sort_by: "quantity"\|"revenue", limit?, category?}` | `{items: [{name, quantity, revenue, avg_rating}]}` | Orders + MenuItems |
| `query_item_performance` | `{item_name_or_id, time_start, time_end}` | `{name, orders, revenue, avg_rating, reviews[], trend_vs_prev_period}` | Orders + Reviews + MenuItems |
| `query_time_patterns` | `{time_start, time_end, granularity: "hour"\|"day"\|"weekday"}` | `{patterns: [{slot, order_count, revenue}], peak, slowest}` | Orders |
| `query_reviews` | `{time_start, time_end, min_stars?, max_stars?, dish_name?, limit?}` | `{total, avg_stars, reviews: [{text, stars, dish, date}]}` | Reviews |
| `query_category_breakdown` | `{time_start, time_end}` | `{categories: [{name, orders, revenue, pct_of_total}]}` | Orders + MenuItems |
| `query_customers` | `{time_start, time_end, sort_by: "orders"\|"spend"\|"recent"}` | `{total_unique, new_vs_returning, top: [{name, orders, spend}]}` | Orders |

### Write Tools (Tier 2 only, confirm-to-write)

| Tool | Input | Output | Action |
|------|-------|--------|--------|
| `update_item_availability` | `{item_id, available: bool}` | `{success, item_name}` | Toggles menu item on/off |
| `update_item_price` | `{item_id, new_price}` | `{success, item_name, old_price, new_price}` | Updates price |
| `create_announcement` | `{text, target: "kitchen"\|"staff"\|"all"}` | `{success, announcement_id}` | Sends via socket |

### Tool Design Rules

- All read tools accept `time_start`/`time_end` as ISO strings. The caller always provides explicit dates from the classifier.
- All tools return structured JSON, never raw MongoDB documents. The LLM synthesizes JSON into natural language.
- Write tools return before/after state so the LLM can confirm what changed.
- Tools have a 5-second timeout. Slow queries return partial results with `truncated: true`.
- Write tools execute via Node.js internal API (shared secret, not JWT) to preserve existing validation and socket emissions.
- All tools are scoped to the owner's `restaurantId` — no cross-restaurant access.

## Orchestrator (Tier 1)

Deterministic pipeline: intent maps directly to tools, no LLM decides.

```python
INTENT_PIPELINES = {
    "top_items":           [query_top_items],
    "revenue":             [query_orders],
    "order_count":         [query_orders],
    "item_performance":    [query_item_performance],
    "category_breakdown":  [query_category_breakdown],
    "time_patterns":       [query_time_patterns],
    "review_summary":      [query_reviews],
    "unknown":             [],
}
```

Flow:
1. Classifier returns `{intent, complexity: "simple", time_start, time_end, entity}`
2. Orchestrator looks up `INTENT_PIPELINES[intent]`, calls tools with extracted params
3. Tool results assembled into context block
4. Single Haiku synthesis call with system prompt + tool results + owner question
5. Streamed answer + follow-up suggestions

**Synthesis prompt:**
```
You are the AI brain for {restaurant_name} ({segment}).
The owner asked: "{question}"

Data:
{tool_results_json}

Answer concisely in 2-4 sentences. Use specific numbers from the data.
If the data reveals something noteworthy (spike, drop, pattern), call it out.
If you'd recommend an action, suggest it clearly.

After your answer, on a new line, output exactly:
FOLLOW_UPS: ["suggestion 1", "suggestion 2"]
```

The answer text is streamed token-by-token. When the stream completes, the orchestrator parses the `FOLLOW_UPS` line from the end of the response, strips it from the displayed answer, and includes the suggestions in the `done` SSE event.

## LangGraph Supervisor (Tier 2)

Uses the existing graph skeleton with owner-specific configuration.

**Graph flow:**
```
router --> chat (direct response, no tools needed)
       --> tools (execute 1+ tools) --> response (synthesize)
       --> tools --> tools --> response (multi-step chaining)
       --> response --> supervision (quality review, optional re-run)
```

**How it differs from Tier 1:**
- LLM decides which tools to call and in what order via function-calling
- Can chain tools: "Query this week" -> "Query last week" -> "Compare and explain"
- Self-review node checks if the answer addresses the question. If not, re-runs with adjusted tool selection.
- Can propose write actions via SSE `action` events
- Uses Sonnet for complex reasoning, Haiku for tool selection
- Conversation memory via LangGraph checkpoints

**Tool binding:** All read + write tools registered as LangGraph tool definitions with JSON schemas. Write tools have `requires_confirmation: true` — the tools node emits an SSE `action` event instead of executing.

**Session upgrade:** If a Tier 1 answer gets a follow-up that the classifier marks as `complex`, the session upgrades to Tier 2 for remaining questions in the thread.

## Dashboard UI

### Spotlight Bar (`AskSpotlight`)

Persistent search bar at the top of every owner page, below the page header, above page content.

```
+---------------------------------------------+
|  [brain icon] Ask your restaurant anything...|
+---------------------------------------------+
```

- Typing opens a dropdown with 3-4 suggested questions (context-aware per page)
- Enter or tap suggestion opens the AskPanel slide-over
- Stays visible across route changes

**Context-aware suggestions:**

| Page | Placeholder | Suggestions |
|------|-------------|-------------|
| Dashboard | "Ask your restaurant anything..." | "How was today?", "Top sellers this week" |
| MenuManager | "Ask about your menu..." | "Which dish should I promote?", "Underperformers?" |
| Orders | "Ask about orders..." | "Compare today to yesterday", "Busiest hour?" |
| Reviews | "Ask about reviews..." | "What are customers complaining about?", "Rating trend?" |
| Analytics | "Dig deeper..." | "Why did revenue drop?", "Forecast next week" |

Suggestions are a static map — no API call.

### Chat Panel (`AskPanel`)

Right-side slide-over panel. Overlays current page without navigating away.

- **Desktop:** 40% width, slides from right
- **Mobile:** Full-screen overlay
- Stays open across dashboard route changes
- Close via X button, clicking outside (desktop), or swipe-right (mobile)

**Message rendering:**

| SSE Event | UI |
|-----------|----|
| `status:thinking` | Pulsing brain icon pill |
| `status:tool` | "Querying orders..." with loading bar |
| `status:tool_result` | "Found 342 orders" — collapsed detail, tap to expand |
| `token` | Streamed text, markdown-rendered (bold, lists, tables) |
| `action` | Card with label + Confirm / Dismiss buttons |
| `done` | Follow-up suggestion pills below the answer |

**Action card states:**
- Pending: Confirm + Dismiss buttons
- Confirmed: "Executing..." spinner
- Done: "Done — [description of what changed]" with green check
- Dismissed: Card fades to muted

**Session behavior:**
- Thread persists while panel is open and across route changes
- Closing panel clears the thread (no persistent history in MVP)
- 30-minute inactivity timeout — next question starts fresh

### Single Message Component (`AskMessage`)

Renders one message in the thread. Handles:
- Owner's question (right-aligned, styled as sent message)
- Status updates (centered, muted pills)
- Brain's answer (left-aligned, markdown-rendered, with optional action cards and follow-up pills below)

## Codebase Plan

### Reuse as-is

| File | Why |
|------|-----|
| `sling-agentic-module/src/llm/anthropic_provider.py` | Haiku/Sonnet calls, retry, cost tracking |
| `sling-agentic-module/src/config/database.py` | MongoDB + Supabase connections |
| `sling-agentic-module/src/agent/state.py` | SupervisorState — has messages, intent, tool_results, pending_approvals |
| `sling-agentic-module/src/agent/nodes/router.py` | Intent routing node |
| `sling-agentic-module/src/agent/nodes/tools.py` | Tool execution with interrupt for confirmation |
| `sling-agentic-module/src/agent/nodes/response.py` | Response synthesis |
| `sling-agentic-module/src/agent/nodes/supervision.py` | Quality review |
| `server/src/services/brainClient.js` | `brain.ask()` already defined with SSE streaming |
| `server/src/middleware/auth.middleware.js` | `requireOwner`, `requireActivePlan`, `requirePlanFeature` |

### Reuse with modifications

| File | Changes |
|------|---------|
| `sling-agentic-module/src/agent/graph.py` | Wire nodes into working graph. Add owner-ask thread config with checkpoint by restaurantId + sessionId |
| `sling-agentic-module/src/tools/registry.py` | Fill EXECUTORS with owner tool functions. Add JSON schemas for LangGraph binding |
| `server/src/routes/brain.routes.js` | Add `POST /:restaurantId/brain/ask` (SSE) and `POST /:restaurantId/brain/ask/confirm` |
| `server/src/controllers/brain.controller.js` | Add `askOwner()` (SSE proxy) and `confirmAction()` |
| `client/src/layouts/OwnerLayout.jsx` | Add AskSpotlight bar below header, above Outlet |
| `client/src/config/plans.js` | Add `brainAsk` feature flag with tier limits |
| `server/src/config/plans.js` | Mirror `brainAsk` feature flag |

### Build new — Python (brain)

| File | Purpose |
|------|---------|
| `src/routes/ask.py` | FastAPI: `POST /brain/ask` (SSE), `POST /brain/ask/confirm` |
| `src/orchestrator/ask.py` | Tier 1: intent -> pipeline -> tools -> synthesis |
| `src/orchestrator/ask_classifier.py` | Intent classification (1 Haiku call -> structured JSON) |
| `src/tools/owner_tools.py` | 7 read tools + 3 write tools |
| `src/prompts/ask_prompts.py` | System prompts: classifier, synthesis, supervisor, confirmation |
| `src/agent/ask_graph.py` | Owner-specific LangGraph graph config (reuses nodes, adds owner tool bindings) |

### Build new — Node.js (gateway)

| File | Purpose |
|------|---------|
| `server/src/routes/brain.internal.routes.js` | Internal routes for brain write-backs. Shared-secret auth, not JWT. |
| `server/src/controllers/brain.internal.controller.js` | Execute writes: item availability, price, announcements. Uses existing model validation + socket emissions. |

### Build new — Client (dashboard)

| File | Purpose |
|------|---------|
| `client/src/components/owner/AskSpotlight.jsx` | Search bar with context-aware placeholder + suggestion dropdown |
| `client/src/components/owner/AskPanel.jsx` | Slide-over chat panel: message thread, SSE listener, action cards |
| `client/src/components/owner/AskMessage.jsx` | Single message renderer: status pills, streamed text, action cards, follow-ups |
| `client/src/hooks/useAskStream.js` | SSE hook: EventSource management, event parsing, token buffering, error handling |

## Plan Gating

| Tier | Daily Limit | Tier 2 Access | Write Actions |
|------|-------------|---------------|---------------|
| Starter | 3 questions/day | No (Tier 1 only) | No |
| Growth | 20 questions/day | Yes (counts 3x against limit) | Yes |
| Pro | Unlimited | Yes | Yes |
| Enterprise | Unlimited | Yes | Yes |

Tier 2 questions cost 3x on Starter/Growth to reflect higher LLM usage.

## Scope Boundaries

**Included:**
- Natural language question -> data-backed answer
- Two-tier routing (orchestrator + LangGraph)
- 7 read tools + 3 write tools
- SSE streaming with status updates
- Spotlight bar + slide-over chat panel
- Session memory (30 min, within session only)
- Plan gating with daily limits
- Confirm-to-write for actions

**Not included (future work):**
- Persistent cross-session chat history
- Charts/visualizations in answers (text + tables + action cards only)
- Proactive alerts from the brain (owner must ask — covered in Operational Intelligence spec)
- Inventory, complaint, or menu doctor features (separate spec)
- Mobile push notifications for answers
- Voice input
- Multi-language support (English only for MVP)
