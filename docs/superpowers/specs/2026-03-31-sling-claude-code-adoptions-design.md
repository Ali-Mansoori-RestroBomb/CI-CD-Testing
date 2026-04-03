# Sling AI — Claude Code Architecture Adoptions

**Date:** 2026-03-31
**Scope:** Internal architecture improvements to `sling-agentic-module` inspired by Claude Code patterns
**Status:** Approved for implementation

---

## Overview

Claude Code (the Anthropic CLI) contains a set of engineering patterns that directly apply to Sling's internal architecture. This document specifies 8 adoptions, grouped into 3 phases, that improve performance, reliability, observability, and intelligence without restructuring the existing LangGraph topology.

### Architecture Layers After Adoption

```
┌─────────────────────────────────────────────────────────┐
│  FastAPI Routes  (/brain/ask, /brain/sessions, etc.)     │
├─────────────────────────────────────────────────────────┤
│  Hook System  (on_tool_start/end, on_llm_response,       │
│               on_error — fires audit, cost, training)    │
├─────────────────────────────────────────────────────────┤
│  LangGraph StateGraph  (router → tools → response)       │
│   + parallel tool execution                              │
│   + tool result size budgets                             │
│   + reactive context compaction                          │
│   + per-session cost accumulator on SupervisorState      │
├─────────────────────────────────────────────────────────┤
│  Memory Layer  (PostgreSQL LangGraph Store)              │
│   + background Dream pruning task                        │
│   + session resume endpoint                              │
├─────────────────────────────────────────────────────────┤
│  Multi-Agent Coordinator  (spawns sub-agents for         │
│  complex multi-domain ask queries)                       │
└─────────────────────────────────────────────────────────┘
```

---

## Phase 1 — Performance & Reliability

### 1. Parallel Tool Execution

**Problem:** Tools run sequentially in `agent/nodes/tools.py`. Multi-tool queries pay N × avg_tool_latency.

**Solution:** Use `asyncio.gather()` to run independent tool calls concurrently.

**Implementation:**
- New file: `agent/tools/parallel_executor.py`
- Replaces the serial loop in `agent/nodes/tools.py`
- Permission checks still run before execution
- If any tool requires CONFIRM interrupt, the entire batch pauses and resumes after approval
- Per-tool timeout: 30s (unchanged from current limit)

**Impact:** 3-tool query: 2.4s → ~0.8s (from `N × latency` to `max(latencies)`)

---

### 2. Tool Result Size Budgets

**Problem:** Large MongoDB results (e.g. 200 orders) can produce 50KB+ tool results, silently consuming the context window and causing truncation errors.

**Solution:** Cap each tool result at `TOOL_RESULT_MAX_CHARS`. Truncate at record boundaries (never mid-JSON) and append a summary sentinel.

**Implementation:**
- New file: `agent/tools/result_budget.py` — `truncate_result(raw, max_chars) → str`
- Called inside `parallel_executor.py` after every tool execution
- New settings in `config/settings.py`:
  - `TOOL_RESULT_MAX_CHARS: int = 8000` (~2k tokens)
  - `TOOL_RESULT_HARD_MAX_CHARS: int = 20000` (absolute ceiling)
- Truncated results include: `[Truncated: {total} chars → {limit}. {N} records returned, showing first {M}.]`

**Impact:** Prevents silent context failures. LLM receives clean data with explicit truncation signal.

---

### 3. Reactive Context Compaction

**Problem:** `trimming.py` drops old messages abruptly when the context limit is hit. The LLM loses context without warning.

**Solution:** At 75% of the context window, proactively summarise old turns into a compressed system message using Claude Haiku. Trimming remains as a hard safety net.

**Implementation:**
- New file: `agent/compaction.py`
  - `estimate_tokens(messages) → int` — char-based estimate (chars / 4)
  - `compact_messages(messages, llm) → list[BaseMessage]` — calls Haiku with summarise prompt, returns `[SystemMessage(summary), *last_3_messages]`
- New fields on `SupervisorState` in `agent/state.py`:
  - `total_tokens_used: int`
  - `compaction_triggered: bool`
- Pre-check added to `agent/nodes/router.py` at entry of every turn
- Compaction threshold: `COMPACTION_THRESHOLD = 0.75`
- Uses Haiku (not Sonnet) to keep compaction cost minimal

**Impact:** Conversations stay coherent across many turns. No abrupt context loss.

---

## Phase 2 — Observability & Control

### 4. Hook System

**Problem:** Audit logging, training data collection, analytics, and cost tracking are hardcoded at scattered call sites. Adding any new cross-cutting concern requires touching 10+ files.

**Solution:** A central event bus. Core agent nodes fire events; handlers are registered at startup and are fully decoupled from agent logic.

**Implementation:**
- New file: `services/hooks.py`
  - `HookEvent` enum: `TOOL_START`, `TOOL_END`, `LLM_RESPONSE`, `ERROR`, `SESSION_START`, `SESSION_END`
  - `HookRegistry` class: `register(event, handler)`, `async fire(event, payload)`
- Registered handlers at startup in `app.py`:

| Handler | Fires on | Replaces |
|---|---|---|
| `audit_handler` | TOOL_END, ERROR | Scattered `audit_log.py` calls |
| `training_data_handler` | SESSION_END | `training_data_service.py` direct calls |
| `analytics_handler` | TOOL_END, LLM_RESPONSE | `analytics.py` direct calls |
| `cost_handler` | LLM_RESPONSE | New (Section 5) |

- `parallel_executor.py` fires `TOOL_START` / `TOOL_END`
- `agent/llm.py` LLM factory fires `LLM_RESPONSE`
- `orchestrator/error_recovery.py` fires `ERROR`
- Ask route fires `SESSION_START` / `SESSION_END`

**Impact:** Zero audit/analytics/cost code inside agent nodes. New concerns = register one handler, touch zero existing files.

---

### 5. Per-Session Cost Tracking

**Problem:** No visibility into LLM cost per restaurant, session, or feature. Growth+ billing decisions are made blind.

**Solution:** Accumulate token counts and cost in-process on `SupervisorState`. Emit as SSE event at session end. Persist to MongoDB.

**Implementation:**
- New file: `services/cost_tracker.py`
  - Pricing table for Haiku and Sonnet (per 1M tokens)
  - `calculate_cost(model, input_tokens, output_tokens) → float`
  - `format_cost_summary(state) → dict`
- New fields on `SupervisorState`:
  - `cost_usd: float`
  - `input_tokens: int`
  - `output_tokens: int`
  - `model_calls: int`
- Hook handler `cost_handler` registered via hook system, fires on `LLM_RESPONSE`
- SSE event emitted at session end:
  ```json
  { "event": "cost", "data": { "input_tokens": 1240, "output_tokens": 380, "cost_usd": 0.0032, "model_calls": 3 } }
  ```
- Persisted to MongoDB `brain_sessions` collection at session end

**Impact:** Per-restaurant cost reporting. Foundation for per-restaurant daily budget enforcement.

---

### 6. Structured Error Transparency

**Problem:** `orchestrator/error_recovery.py` handles errors silently. Users see a spinner then either an answer or a generic failure — never what went wrong or what the agent tried.

**Solution:** Emit structured `error` events in the SSE stream with human-readable messages and recovery action taken.

**Implementation:**
- New SSE event type `error`:
  ```json
  { "event": "error", "data": { "code": "tool_timeout", "message": "Data fetch timed out, retrying...", "recovery": "retry", "fatal": false } }
  ```
- Error codes mapped from existing `error_recovery.py` classifications:
  - `tool_timeout` → retry
  - `tool_rate_limit` → retry_with_backoff
  - `tool_auth_error` → abort (fatal)
  - `llm_overload` → escalate (switch model)
  - `no_data` → skip
  - `permission_denied` → interrupt
- `error_recovery.py` emits via `HookEvent.ERROR`; ask route SSE handler forwards to client
- Fatal errors (`fatal: true`) close the SSE stream
- Non-fatal errors let the agent continue visibly

**Impact:** Users understand what's happening. Trust in the AI brain increases. Bugs surface faster during development.

---

### 7. Risk-Scored Permission Auto-Approval

**Problem:** Every write tool triggers a full `interrupt()`, even safe idempotent ones like toggling item availability. The agent feels slow and untrusting.

**Solution:** Rule-based risk scorer. LOW-risk actions auto-approve. MEDIUM gets a 15s countdown auto-approve. HIGH always requires explicit confirmation.

**Implementation:**
- New file: `agent/risk_scorer.py`
  - `RiskLevel` enum: `LOW`, `MEDIUM`, `HIGH`
  - `RISK_RULES` dict mapping tool names to risk levels:
    - LOW: `update_item_availability`, `create_announcement`
    - MEDIUM: `update_item_price`, `create_entity`, `update_entity`
    - HIGH: `batch_update_entities`, `bulk_delete_items`, `execute_write_action`, `trigger_workflow`
  - `score(tool_name) → RiskLevel`
- Modified `agent/nodes/tools.py`: call `risk_scorer.score()` before `interrupt()`
  - LOW → execute, emit `tool_auto_approved` SSE event
  - MEDIUM → interrupt with 15s timeout, auto-approve if no response
  - HIGH → full interrupt, no timeout

**Impact:** Owners stop being interrupted for trivial actions. HIGH-risk actions retain full human oversight.

---

## Phase 3 — Intelligence & Persistence

### 8. Memory Pruning (Dream System)

**Problem:** `agent/memory.py` writes to the LangGraph Store but never prunes. Stale memories accumulate indefinitely, degrading context quality.

**Solution:** Background consolidation task (Dream) that runs periodically: Orient → Gather → Consolidate → Prune.

**Implementation:**
- New file: `agent/dream.py`
  - 4-phase pipeline per restaurant namespace
  - **Orient:** Load all entries, check `last_dream_at`, count entries
  - **Gather:** Group by type (preferences, decisions, patterns, outcomes)
  - **Consolidate:** One Haiku call per group to merge duplicates and resolve contradictions
  - **Prune:** Delete old entries, write consolidated entries back, update `last_dream_at`
- Trigger conditions (all 3 must be true):
  - 24h+ since last dream
  - 5+ sessions since last dream
  - `is_dreaming = False` (no concurrent dream)
- Dream state stored in PostgreSQL: `{ last_dream_at, sessions_since_dream, is_dreaming }`
- Background task registered in `agent/setup.py` lifespan, checks hourly
- Limits per restaurant: max 200 memory entries, max 25KB total

**Impact:** Memory stays fresh and relevant. LangGraph Store becomes a long-term asset, not a liability.

---

### 9. Session Resume

**Problem:** LangGraph checkpoints state to PostgreSQL but Sling never surfaces this. Every session starts fresh from the dashboard's perspective.

**Solution:** Expose session listing and resume via new API endpoints. Validate cross-tenant safety on resume.

**Implementation:**
- New file: `routes/sessions.py`
  - `GET /brain/sessions/{restaurant_id}` — lists recent sessions with metadata
  - `DELETE /brain/sessions/{session_id}` — delete a session
- Modified `POST /brain/ask` — accepts optional `resume_session_id`
  - Load checkpoint via `AsyncPostgresSaver.aget_tuple(config)`
  - Validate `checkpoint.restaurant_id == request.restaurant_id` (cross-tenant guard)
  - If not found → start fresh, return `resumed: false` in SSE metadata
- Session metadata (`last_question`, `turn_count`, `last_active`, `cost_usd`) stored in MongoDB `brain_sessions` collection, updated each turn

**Impact:** Owners can continue complex analytical conversations. Dashboard can show "Recent conversations" sidebar. No state lost between page refreshes.

---

### 10. Multi-Agent Coordinator

**Problem:** Multi-domain asks ("analyse menu health, top items, and churn") run as a single serial agent. Slow (~9s) and shallow — one context balancing 3 domains.

**Solution:** Coordinator detects multi-domain asks, spawns parallel sub-agents (one per domain), merges results via a synthesis call.

**Implementation:**
- New file: `agent/coordinator.py`
  - `CoordinatorAgent` class
  - Detects multi-domain via updated `ask_classifier.py` (`"multi_domain"` classification)
  - Spawns `SubAgent` instances via `asyncio.gather()` — one per domain
  - `SubAgent` = stripped graph (router + tools + response nodes only; no memory writes, no interrupts)
  - In-memory scratchpad keyed by `coordinator_id`: `{ domain: { result, tokens } }`
  - Synthesis: single Sonnet call merging all sub-results into unified answer
- SSE events during coordinator run:
  ```json
  { "event": "thinking", "data": "Analysing menu health..." }
  { "event": "thinking", "data": "Checking revenue trends..." }
  { "event": "result",   "data": "Here's what I found across all three..." }
  ```
- Multi-domain trigger: question spans 2+ of: menu, orders/revenue, customers, operations

**Impact:** 3-domain queries: ~9s → ~3s. Better answer quality (each sub-agent focuses on one domain). Foundation for scheduled digests and proactive alerts.

---

## Implementation Phases

| Phase | Adoptions | Est. Effort |
|---|---|---|
| Phase 1 | Parallel tools, Tool budgets, Context compaction | 1–2 weeks |
| Phase 2 | Hook system, Cost tracking, Error transparency, Risk scorer | 1–2 weeks |
| Phase 3 | Memory pruning, Session resume, Multi-agent coordinator | 2–3 weeks |

**Recommended order within each phase:**
- Phase 1: Tool budgets first (prevents bugs today) → Parallel tools → Compaction
- Phase 2: Hook system first (everything else plugs into it) → Cost tracking → Error transparency → Risk scorer
- Phase 3: Memory pruning → Session resume → Coordinator

---

## New Files Summary

```
sling-agentic-module/src/
├── agent/
│   ├── tools/
│   │   ├── parallel_executor.py     # Phase 1 — parallel tool execution
│   │   └── result_budget.py         # Phase 1 — tool result size caps
│   ├── compaction.py                # Phase 1 — reactive context compaction
│   ├── risk_scorer.py               # Phase 2 — permission auto-approval
│   ├── dream.py                     # Phase 3 — memory pruning
│   └── coordinator.py               # Phase 3 — multi-agent coordinator
├── services/
│   ├── hooks.py                     # Phase 2 — hook event bus
│   └── cost_tracker.py              # Phase 2 — per-session cost tracking
└── routes/
    └── sessions.py                  # Phase 3 — session listing & resume
```

## Modified Files Summary

```
sling-agentic-module/src/
├── agent/
│   ├── nodes/tools.py               # use parallel_executor, risk_scorer
│   ├── nodes/router.py              # add compaction pre-check
│   ├── state.py                     # add cost/token/compaction fields
│   ├── llm.py                       # fire LLM_RESPONSE hook
│   └── setup.py                     # register dream background task
├── orchestrator/
│   ├── ask_classifier.py            # add multi_domain classification
│   └── error_recovery.py            # fire ERROR hook
├── routes/
│   └── ask.py                       # handle resume_session_id, emit cost/error events
├── config/
│   └── settings.py                  # add TOOL_RESULT_MAX_CHARS settings
└── app.py                           # register all hook handlers at startup
```
