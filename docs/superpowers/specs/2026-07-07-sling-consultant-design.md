# Sling — Proactive AI Restaurant Consultant (Design)

**Date:** 2026-07-07
**Status:** Design under review
**Worktree/branch:** `.worktrees/consultant_brain` / `consultant_brain`
**Area:** `sling-agentic-module/` (Python brain), `server/` (Node proxy + write-action executor + internal API), `client/` (omnipresent UX)

## 1. Vision

Turn the RestroBomb "brain" into **Sling** — a proactive AI restaurant consultant that a café/QSR/restaurant owner in India actually talks to. Sling **advises, predicts, and operates the software**, by **voice or text**, in **Hindi / Hinglish / English**, with a warm expert voice — and lives **everywhere** (omni-access from any screen). It replaces a boring, data-only, preset-question "ask" with one agentic assistant that answers *anything* and gets things done.

Three things at once:
- **Answers anything** across three knowledge domains — the restaurant's **data**, the **RestroBomb product** (how-to/help), and **general consulting** — never a canned brush-off.
- **Proactively audits** the restaurant and surfaces a **ranked "what to fix / do next,"** composing all the existing intelligence.
- **Operates by conversation** — "20kg pyaaz aa gaya" logs stock; "happy hours laga do" creates an offer — behind a propose→approve→undo→audit safety pattern.

## 2. Why a rebuild (honest current state)

An architecture study of `sling-agentic-module/` found:
- **Most of the "agent" is dead scaffolding.** The LangGraph `StateGraph`, `nodes/*`, `guardrails.py`, `risk_scorer.py`, in-conversation memory, `profile_context.py` (~2,700 lines) are an unmodified generic SDK starter kit — **never invoked** by the live path.
- **The real "ask" is a closed 12-intent classifier.** One Haiku call buckets the question; anything it can't classify → `"unknown"` → a **hardcoded canned string** (`ask_prompts.py:CLARIFICATION_RESPONSE`). No LLM ever attempts a real answer. **That is exactly why free-form and Hindi questions fail while presets work,** and why there's zero warmth (no persona anywhere).
- **A goldmine sits unused:** ~20 working orchestrators (`pulse, menu_doctor, pricing_suggestions, offer_engine, churn, revenue_forecast, prep_predictor, kitchen, staff_insights, complaint_patterns, expected_stock, par_suggester, review_responder, inventory_alerts/scan, mood, dead_hour`), a **rich SSE contract** (`status/token/action/error/done/cost`), a **propose-then-approve** write system (3 tools today), and **Postgres long-term memory plumbing** — the ask feature uses almost none of it. There is **no proactive "audit → ranked next steps"** (two half-built briefings — Python daily pulse, Node weekly digest — neither reuses the orchestrators).

**Conclusion:** we are not patching a broken agent; we're building the real Sling on top of ingredients that already exist. Reuse the orchestrators/tools/memory/SSE; rebuild the reasoning layer; retire the dead scaffolding.

## 3. Architecture — one engine, many tools

Sling is **one agentic engine with a rich tool registry**, not many features. "Answer or do anything" = the model natively selects from all tools; "add a capability" = add a tool.

```
Owner (voice or text, any language)
  → [Client] omni-access Sling surface (orb/dock on every page)
  → [Node] /brain/sling  (proxy + auth + plan gate + budget + write-action executor)
  → [Python brain] Sling agent loop  (persona · language · tool-selection · memory)
        ├─ READ tools:  data queries (Mongo) + orchestrator tools (the ~20) + product-help (RAG over docs)
        ├─ WRITE tools: RestroBomb operations → call Node internal API (propose→approve→undo→audit)
        └─ GENERAL fallback: a real LLM answer for anything off-taxonomy (never a canned reply)
  ← SSE stream: reasoning steps · tokens · action-confirm cards · cost · follow-ups
  → [Client] renders live reasoning + speaks reply (TTS) + shows action cards
```

**Where it runs:** the agent lives in the **Python brain** (where the 20 orchestrators, data access, and memory already are — reimplementing them in Node would be massive duplication). Node stays the **proxy + write-action executor** (write tools call existing Node internal endpoints; new operations add internal endpoints). This reuses the most and duplicates the least. *(Open decision — see §12; the parked "Approach B in-process orchestrator" note is the alternative.)*

### 3.1 The tool registry (the heart)

- **Data tools** (read, Mongo, restaurant-scoped): reuse/extend `owner_tools.py`'s 7 read tools (orders, top items, item performance, time patterns, reviews, category breakdown, customers).
- **Orchestrator tools** (read): wrap each of the ~20 orchestrators as a callable tool the model can invoke ("run menu doctor", "get churn risks", "forecast revenue", "expected stock", "complaint patterns", …). These already return `restaurant_id → dict`.
- **Product-help tool** (read): RAG/lookup over RestroBomb how-to/help content ("how do I add a combo?", "what is Menu Doctor?"). Source = a curated help corpus (docs/help pages) — **new, small.**
- **Operation tools** (write): the app's own actions, each mapped to a Node internal endpoint, behind confirm/undo/audit. v1 deep-few (§6): **inventory stock-in / waste / PO**, **price / availability**, **create-offer**, **send-report**. Existing 3 (availability, price, announcement) are the seed.
- **General fallback:** if no tool fits, the model answers directly (consulting/explanation/small-talk) in the user's language — this single change kills the "unknown → canned" dead-end.

### 3.2 Persona + multilingual

A written **persona system prompt**: warm, plain-spoken expert mentor; encouraging, never a data-dump; **auto-detects and replies in the user's language** (Hindi/Hinglish/English), currency `₹`, India F&B idiom. Never fabricates numbers; always grounds claims in tool results. This block is prepended to the agent's system prompt (today there is none).

**Configurable identity (per restaurant):** the owner can **name their agent** (default **"Sling"**) and choose a **male or female** voice+persona. Stored on `Restaurant.settings.assistant = { name: 'Sling', gender: 'male'|'female' }`. The persona prompt uses the chosen name and gender (pronouns/voice), and Phase-4 voice selects the matching TTS voice. Default = "Sling" so it works out of the box.

### 3.3 Memory (continuity)

Wire the existing Postgres long-term store (`memory.py`) into the loop — read `get_user_memory_context` into the system prompt; write `save_preference`/`save_decision`/`record_action_outcome` after meaningful turns/actions. This gives real cross-session personalization ("last week you raised cold coffee ₹10 — it worked, +₹1,900/wk").

### 3.4 Safety, cost, gating

- **Actions:** every write proposes a **confirm card** (spoken read-back for voice) → owner approves → executed → **audit log** (reuse the OrderAudit pattern) → **undo** where reversible. Risk tiering: low-risk (stock-in) = verbal confirm; money/destructive (price, settle, delete) = explicit tap.
- **Cost:** route **all** LLM calls through the cost tracker (fixes the known bypass); per-restaurant **daily budget** (existing `brainBudget`/`claudeBudget`); model routing (Haiku for simple, Sonnet for reasoning); cache proactive reports (24h) like Menu Intelligence.
- **Plan gating:** Growth+ (aligns with existing `brainAsk`/AI gating); voice may be a higher tier.

## 4. The Advisor (proactive audit → ranked next-steps)

A new orchestration layer that **composes** the ~20 orchestrators into one prioritized action list, ranked by **materiality (₹ at stake) × urgency × confidence**. Sources: menu doctor (dogs/puzzles), pricing gaps, aggregator profit bleed, food-cost/pilferage (`expected_stock`), churn→win-back, complaint patterns, dead hours, inventory depletion, forecast shortfalls. Output = a ranked list, each item with a one-line "why" (grounded in numbers) and a **one-tap action** (drafted offer / PO / price change / WhatsApp blast).

**Triggers:** (a) **login greeting** ("2 things need you today"), (b) **daily brief** (voice, morning — reuse pulse cron), (c) **real-time anomaly** ("orders down 45% this hour — Swiggy live?"). Persisted deterministically (24h) like the Menu Intelligence report; refresh on demand.

### 4.1 Proactive delivery to the owner — WhatsApp

The Advisor doesn't wait to be opened — it **reaches the owner on WhatsApp**, reusing the existing gateway (`whatsapp/gateway.js`: consent gate + anti-ban queue + send log) and the daily Pulse cron rail, sent from the **platform number** (owner-facing) via `instanceKey`. It's another I/O surface on the *same* agent loop (like voice) — not a separate system. Two pushes: (a) a **scheduled brief** ("Aaj 2 cheezein: Cold Coffee band karo — 3 orders; 7-8pm Evening Special chalao"), (b) a **real-time anomaly alert** ("Orders 45% down is ghante — Swiggy live hai?"). The owner **replies to act** — a reply is both a question (a full WhatsApp conversation with Sling, same loop) and an approval ("haan band kar do" → routes through the confirm→execute path → audit + undo). The **follow-through loop** lives here: each brief references the last one's actions and their measured outcome (Advice Ledger), so Sling behaves like a consultant who comes back to check, not a report that sits unread. Gated by plan + WhatsApp opt-in; safe-mode/health/anti-ban rules from the WhatsApp system apply.

## 5. Predictive layer — predict → auto-prepare the action

Foresight that hands the owner a ready response to approve:
- **Festival/weather/cricket demand** (`prep_predictor`+`revenue_forecast` + external signals: festival calendar, weather, IND match days) → prep sheet + **drafted PO**.
- **Depletion clock** ("paneer runs dry Sunday 2pm — reorder by Friday").
- **Slow-day pre-emption** → drafted dead-hour offer.
- **Churn radar** → drafted win-back WhatsApp.
- **Trend calls / price-move foresight / target pacing / wastage forecast.**
External signals are a small new service (pluggable); everything else reuses existing orchestrators.

## 6. Operate-by-voice — v1 scope (deep-few, then expand)

v1 wires the **daily-friction** operations (chosen for highest ROI + tedium removed): **inventory stock-in, waste, purchase order**, **price change**, **availability toggle**, **create offer**, **send report**. Each: parse intent → **read-back** ("20kg onion, 5kg paneer add kar doon?") → confirm → execute via Node internal endpoint (reuse `stockMutator`, offer create, etc.) → audit + undo. Expand later to POS punch, table transfer (zone-reprice exists), rider assign, settings.

**Why voice-operate matters beyond convenience:** logging is tedious → owners skip it → inventory/data rots → intelligence is weak. Voice removes the friction → data gets good → all the analytics/forecasting become real. Virtuous loop.

## 7. Voice modality

Mic → **STT** → agent loop → reply → **TTS** → playback. Same engine, new I/O. **India-tuned STT/TTS** for Hindi/Hinglish (candidate: **Sarvam AI**; pluggable — Deepgram/ElevenLabs/Google as alternates), **streamed** for natural back-and-forth, **push-to-talk** (tap the orb), spoken read-back before any action. Language auto-detected per utterance.

## 8. Omnipresent UX (direction; detailed in the UX phase)

A **special, omni-access presence** reachable from **every screen** (not a tab): a Sling **orb/dock** → expandable panel. Renders the SSE stream as **live reasoning** ("Querying top items… found 12… drafting offer"), **action-confirm cards** inline, **voice orb** with waveform, proactive **nudge chips**, per-turn cost, follow-up chips. Futuristic, calm, fast. The exact interface is designed in the UX phase (visual companion / prototypes) on top of the stable Phase-1 event contract.

## 9. Reuse / rebuild / retire

- **Reuse:** the ~20 orchestrators; `owner_tools.py` read tools + the action/confirm SSE pattern; `result_budget.py`; `memory.py`+`dream.py` (plumbing); `hooks.py` event bus; `cost_tracker`/`audit_log`/`training_data_service`; the SSE vocabulary.
- **Rebuild:** the reasoning layer — replace the closed classifier + Tier-1/Tier-2 tangle with a single agentic tool-selection loop + general fallback; write the persona; wire memory; build the Advisor + predictive + product-help + expanded write tools.
- **Retire (do not resurrect):** `graph.py`, `nodes/*`, `supervisor.py`, `task_worker.py`, `guardrails.py`(unwired), `risk_scorer.py`(reimplement risk deliberately, don't reuse), `profile_context.py`, `knowledge_graph.py`, `rag_audit.py`, and the orphaned `orchestrator.py/resolver.py/reviewer.py/…` RAG cluster + orphaned `combo_suggester/menu_insights/pricing_hints/peak_alerts/tree_optimizer`.

## 10. Phased build (each phase independently valuable + demoable)

- **Phase 1 — Engine core (the heart):** agentic tool-selection loop over data + a few orchestrator tools + product-help + **general fallback**; warm multilingual persona; memory read/write; keep existing SSE + 3 write tools; cost-tracked LLM. → *Type any question, any language, get a real warm answer; propose the 3 existing actions.*
- **Phase 2 — Operator tool-belt:** the deep-few write operations (§6) with read-back/confirm/undo/audit. → *"20kg pyaaz aa gaya" logs stock; "happy hours laga do" creates an offer — by chat.*
- **Phase 3 — Advisor + predictive (+ proactive WhatsApp):** compose orchestrators → ranked next-steps + predict→auto-prepare; triggers (greeting/daily/anomaly); **push the brief + anomaly alerts to the owner on WhatsApp with reply-to-approve** (§4.1, reuses the gateway + pulse rail). → *Sling greets with "what's costing you money + next move," one-tap actions — and messages you on WhatsApp when it matters.*
- **Phase 4 — Voice:** India-tuned STT/TTS, push-to-talk, streaming, spoken read-back. → *Talk to Sling; it talks back, in Hindi.*
- **Phase 5 — Omnipresent futuristic UX:** the special omni-access presence, live reasoning, action cards, voice orb. → *Sling everywhere, beautiful.*

Each phase = its own implementation plan (writing-plans) + SDD build. Phase 1 is the foundation the rest stands on; the SSE contract is finalized there so the UX can be built once, stably.

## 11. Testing

- Python: agent loop unit tests (tool-selection picks the right tool; general fallback fires for off-taxonomy; persona/language; memory read/write; each new tool). Orchestrator tools = thin wrappers, test the wrapping. Cost-tracker integration asserted.
- Node: internal write endpoints (validation, tenant-scope, audit) via `node --test` + mongodb-memory-server (`MONGOMS_ARCH=arm64`).
- Client: SSE rendering + action-card flow (vitest/esbuild-parse; no `vite build` on this Mac — rollup arch).
- Manual demo script per phase on Sip & Kush.

## 12. Open decisions (to confirm on review)

1. **Agent location:** Python brain (recommended — reuse orchestrators/memory) vs. Node in-process orchestrator (the parked "Approach B"). *Recommend Python brain.*
2. **Voice provider:** Sarvam AI (India-tuned) as default, pluggable. *Confirm.*
3. **Plan gating:** Growth+ for text/agentic; voice possibly Pro+. *Confirm.*
4. **Cost ceiling / model routing:** per-restaurant daily budget + Haiku/Sonnet routing + 24h cache on proactive reports. *Confirm defaults.*
5. **Operate-by-voice v1 breadth:** the deep-few in §6 (recommended) vs. broader. *Confirm.*
6. **Name/voice:** owner-configurable agent **name (default "Sling")** + **male/female** voice+persona (`Restaurant.settings.assistant`), warm Hinglish mentor. ✅ **Confirmed.**

**Decisions 1–5 confirmed as recommended** (Python brain · Sarvam AI pluggable · Growth+/voice Pro+ · daily budget + Haiku/Sonnet routing + 24h cache · deep-few operate-by-voice).
