# Sling — Unified Voice, Floor & Kitchen — Design

**Date:** 2026-07-14
**Status:** Design / brainstorming output. Precedes the implementation plans.
**Branch:** `sling-kds-voice` (integration branch off `origin/main`, containing all Sling + all KDS work; `main` untouched).
**Supersedes / merges:**
- `2026-07-07-sling-consultant-design.md` (the consultant brain — engine, tools, Advisor, ledger, proactive)
- `2026-07-08-sling-awareness-engine-design.md` (operating profile + live state — the senses)
- `2026-07-10-sling-floor-signals-design.md` (the floor coach — signals, cart upsell, relearning)
- `2026-07-10-kds-voice-loop-v1-design.md` (the KDS voice engine — Stage 1 plumbing, cook-next queue)

This document is the single north-star spec for **one Sling** across every surface, and the plan to make it **hands-free and bidirectional by voice** — captain on the floor and cook in the kitchen, connected.

---

## 1. The vision — one brain, omnipresent, the right hat per surface

Sling is **one agentic brain** that is aware of everything a restaurant is doing and speaks up only when it's exactly right. It already lives on every screen as the same orb. What changes is the **hat**, decided by **running user's role × surface × time**:

| Surface | Running user | Hats | Status |
|---|---|---|---|
| **Owner dashboard + WhatsApp** | owner / manager | consultant · auditor · CFO · marketing | ✅ built (Advisor + proactive) |
| **Floor bubble** (Fast POS) | counter / waiter | waiter · sales-coach · manager | ✅ built (floor-signals + cart coach + TTS) |
| **Kitchen display** (KDS) | cook / expediter | expediter · pacer | ✅ Stage 1 built (callouts + done/next) |
| **Brain page** | owner | memory ("what Sling learned") | roadmap |

**The gap this spec closes:** today Sling can *speak* on every surface, but you can only *talk back* on none of them (floor) or with two fixed words (kitchen: `done`/`next`). This spec makes the voice loop **bidirectional and hands-free** — run an entire order or an entire cook cycle by voice — and **connects floor to kitchen** so a captain's spoken punch reaches the cook, and a cook's "ready" reaches the captain's earpiece.

**One principle throughout (from the floor-signals + awareness specs): live is meaningless without the baseline.** Every voice action and every proactive nudge is interpreted through the per-restaurant **operating profile** (seat vs order-slot, this place's rhythm). That intelligence already exists; voice rides on top of it.

---

## 2. What already exists (do not rebuild)

**Brain (`sling-agentic-module/`):** consultant agent loop, ~20 orchestrator tools, Advisor (audit → ranked next-steps), accountability ledger, proactive WhatsApp Pulse, predictive advisor, **awareness engine** (`awareness/profile.py` + `live_state.py`), **floor-signals engine** (`floor_signals.py`), **cart upsell ranker** (`cart_upsell.py` — buying-pattern-first, course-gap scan, bev-fit, time/weather/margin), **upsell relearning loop** (`upsell_learning.py` + hourly reconcile cron).

**Floor client:** `SlingBubble.jsx` (event-driven orb, coach cards, ROI receipt), `slingCoachStore.js`, OrderScreen coach wiring, **voice TTS out** (Sarvam Bulbul `bulbul:v3`, voices `rohan`/`priya`).

**KDS voice engine (`server/src/services/voice/`) — the reusable spine:** `voiceProvider.js` contract, `commandGrammar.js` (intent matching), `voiceRouter.js` (command / question / unknown), `voiceSession.js`, `callout.js`, providers `sarvam.js` (**STT `saaras:v3`**), `sarvamTts.js` (**TTS `bulbul:v3`**), `piper.js` (offline TTS). Client `useKdsVoice.js` (always-on VAD → discrete utterances → REST). Plus **cook-next queue viz** and a **serve-ready floor ping** (order-ready → socket to floor).

**The key reuse insight:** the STT + command-grammar + session engine the floor needs for voice ordering **already exists on the kitchen side.** This spec generalizes it, it does not duplicate it.

---

## 3. Target architecture — one voice engine, two command surfaces

```
                         ┌───────────────────────────────────────────────┐
                         │        Shared Voice Engine (server)            │
                         │  server/src/services/voice/                    │
                         │  ─ providers: sarvam STT (saaras:v3),          │
                         │      sarvam TTS (bulbul:v3), piper (offline)   │
                         │  ─ voiceProvider · voiceSession                │
                         │  ─ commandGrammar  ── surface-tagged intents   │
                         │  ─ voiceRouter     ── command|question|unknown │
                         │  ─ callout / synthesize (cached TTS)           │
                         └───────────────┬───────────────┬───────────────┘
                                         │               │
                    ┌────────────────────┘               └────────────────────┐
            FLOOR surface                                             KITCHEN surface
   client: useSlingVoice (new)                              client: useKdsVoice (exists)
   /restaurants/:id/floor/voice/*                           /restaurants/:id/kds/voice/*
   intents: take_order, add_item, set_qty,                  intents: mark_ready(done),
     correct, query_total, punch,                             callout_next(next), hold(ruko),
     settle(confirm), print                                   skip
   → applies to Fast-POS cart / order                       → applies to order status path
                                         │               │
                                         └──── shared ────┘
                                    Floor↔Kitchen event bus (Socket.IO)
                     captain punch (voice) ─▶ order ─▶ KDS board + callout
                     KDS "serve-ready ping" ─▶ floor bubble ─▶ captain earpiece (TTS)
```

- **No WebSocket.** Browser VAD → discrete utterance WAV → batch REST → Sarvam STT. (Same model both surfaces; proven on KDS.)
- **The brain stays the reasoning layer.** For anything beyond a fixed grammar match (ambiguous item, open question — "marcopolo mein kya hai"), the router escalates to the Sling agent (menu-RAG) and speaks the answer. Fixed operational commands never need the LLM (fast + cheap).
- **TTS is cached** (`tts.instance.js`, keyed by text) — ~80–90% cost cut on repeated callouts/confirms.

---

## 4. The unified command grammar (surface-tagged)

`commandGrammar.js` generalizes from kitchen-only to a registry where every intent is tagged with the surface(s) it belongs to. The router loads the caller's surface and only matches that surface's intents.

### 4.1 Kitchen intents (exist — Stage 1)
`mark_ready` (ho gaya / done), `callout_next` (next), `hold` (ruko), `skip`.

### 4.2 Floor / Fast-POS intents (new — the bidirectional half)
| Intent | Hinglish triggers | Action | Risk gate |
|---|---|---|---|
| `take_order` | "table 4 ka order le", "naya order" | open/load cart for table | none |
| `add_item` | "do cappuccino", "ek veg pizza large extra cheese" | resolve item + variant + modifier + qty → add line | none (additive) |
| `set_qty` / `correct` | "cappuccino ek hi kar do", "pizza hata do" | edit / remove line | none |
| `query_total` | "total kitna hua", "kitne ka hua" | **speak back** cart + amount | none (read) |
| `query_order` | "table 4 mein kya hai" | speak current items | none (read) |
| `punch` | "punch kar do", "kitchen bhej do" | send KOT → kitchen | soft confirm |
| `settle` | "cash se settle", "UPI se pay" | settle payment | **spoken confirm — reads back total + method, waits for haan/confirm** |
| `print` | "bill nikaal", "print kar" | fire print agent | none (idempotent) |
| `ask` | "marcopolo mein kya hai", open Q | → Sling agent (menu-RAG) → speak answer | none (read) |

### 4.3 The confirm-before-money rule (non-negotiable)
Additive/read actions execute immediately (low risk). **Money and irreversible actions** (`settle`, large `discount`, `void`) always read back and wait for explicit spoken confirmation: *"Table 4, total ₹640, cash — confirm karun?"* → "haan/confirm" executes, anything else cancels. This mirrors the consultant spec's write-safety pattern (propose → approve → undo → audit) and prevents a mis-heard settle from corrupting a real bill.

---

## 5. The single-voice arbitration model (the key open problem — now decided)

**Problem (flagged in KDS commit `ba780d60`):** the current engine assumes **one global voice session**. On one device that's fine, but floor and kitchen may both want the mic, and a captain with a BT earpiece is a *different* device from the kitchen tablet — so the model must be **per-device session, single active listener per device**, with a clear owner.

**Decision:**
- **Voice session is scoped to `(restaurantId, deviceId, surface)`** — not global. The floor tablet/phone and the kitchen tablet each own their own session; they never contend.
- **On a single device, one surface owns the mic at a time.** The active POS/KDS page owns it; switching pages hands off. A lightweight `voiceSession` registry enforces one active listener per device (barge-in stops current TTS before capturing).
- **Cross-device coordination is by events, not shared mic.** Floor and kitchen talk over the **Socket.IO bus** (punch → KDS; serve-ready → floor), never over a shared audio channel.
- **TTS output routing:** each device plays its own callouts/confirms to its own output (BT earpiece on the floor, speaker in the kitchen). `settings.*.voice.speaker` already selects the voice per surface.

This is the model the shared engine must implement in Phase A.

---

## 6. The floor↔kitchen connection (the moment it becomes one system)

KDS already emits a **serve-ready floor ping** (commit `56fa6520`) when an order hits `ready` (dine-in/room). Wire both directions:

- **Captain → kitchen:** voice `punch` on the floor sends the KOT exactly as the button does → the order appears on the KDS board and enters cook-next → the board can call it out.
- **Kitchen → captain:** on `serve-ready`, the existing socket ping reaches `SlingBubble` on the floor, which **speaks it into the captain's earpiece**: *"Table 4 ready — pick up karo."* (Uses the cached TTS path; no new provider.)

Result: the captain never watches the KDS screen and the cook never chases the floor — the loop is spoken, both ways.

---

## 7. Hands-free & wake-word — honest capability tiers

The vision is a **fully hands-free captain** ("Chotu, table 4 ka order le" with the phone in an apron). Physics limits *where* this works:

- **Tier 1 — Foreground voice (web/PWA, now):** mic works while Fast POS / KDS is open. Push-to-talk or tap-an-earbud reliably. BT earpiece in + Sling out. **Buildable in Phases A–C.**
- **Tier 2 — Always-on while app is foregrounded:** continuous VAD listening (KDS Stage 1 already does this). Works with the app open and screen on. **Buildable now.**
- **Tier 3 — True background wake-word ("Chotu", screen off):** a browser/PWA **suspends the mic** on background/lock — impossible on web. Requires the **native app** with an **on-device wake-word engine** (Porcupine/Picovoice — already chosen in the KDS roadmap) so we don't stream audio to the cloud (battery/cost/privacy). **Phase E, native only.**
- **Reliability note:** a noisy floor causes false wakes + STT misses. Ship wake-word **with a physical fallback** (single-tap the BT earbud) so the captain always has a deterministic trigger.

**We do not promise Tier 3 on web.** Web delivers Tiers 1–2; the "walk the floor, screen off, just talk" experience is a native milestone.

---

## 8. Privacy & consent (the conversation-assist carries real weight)

The "AI in the waiter's ear" capability (customer asks "isme kya hai" → Sling narrates to the captain) means Sling's mic **hears customers**, not just staff. This is a genuine consent/DPDP consideration (consistent with the finder security posture):

- **Staff-command capture is fine** (the operator consented as a user).
- **Customer-audio for conversation-assist is gated and off by default**, disclosed, and never stored raw — transcribe-and-discard, question-scoped. This is a **later sub-phase**, not shipped with basic voice ordering.
- Wake-word audio (Tier 3) is matched **on-device**; nothing leaves the phone until the wake word fires.

---

## 9. Cost model

- **STT (Sarvam saaras:v3):** ~₹30/hr of audio. VAD sends only discrete utterances (not a continuous stream), so real cost tracks *spoken seconds*, not wall-clock.
- **TTS (Sarvam bulbul:v3):** ~₹15–30 / 10k chars (~7–15 paisa/line), **cached by text** → repeated callouts/confirms are free after first synth.
- **Fixed commands never call the LLM.** Only `ask` (open questions) hits the brain, on the existing cost tracker + per-restaurant daily budget + Haiku/Sonnet routing.
- A per-restaurant **daily voice-cost cap** (deferred in KDS v1) becomes a shared-engine setting here.

---

## 10. Phased roadmap (execution order)

Each phase ships working software and is independently testable.

- **Phase 0 — Integration** ✅ *done.* Branch `sling-kds-voice` = main + Sling + KDS, conflicts resolved (3, trivial), one unified `sarvamTts.js`.

- **Phase A — Shared voice engine (the spine).** Generalize `commandGrammar`/`voiceRouter` to surface-tagged intents; implement the **per-device single-listener arbitration** (§5); keep kitchen intents working unchanged (regression-gated). Add the floor intent set (§4.2) as grammar + `intentToAction` descriptors. *No UI yet.* Tests: grammar match per surface, arbitration, kitchen regression.

- **Phase B — Sling Phase 2: floor voice ordering.** `useSlingVoice` (mirrors `useKdsVoice`) on Fast POS; `/floor/voice/utterance` + `/floor/voice/callout` endpoints (gated like KDS: plan + role + `settings.floor.voice.enabled`); wire intents to cart actions with the **confirm-before-money** gates (§4.3); Sling speaks confirms/read-backs. Testing limited to **Sip & Kush** for real punch/settle (all other prod stores read-only).

- **Phase C — Floor↔kitchen connection.** Voice `punch` → KDS board/cook-next; `serve-ready ping` → captain earpiece TTS (§6). End-to-end: order taken by voice on the floor, cooked and called on the KDS, "ready" spoken back to the floor.

- **Phase D — KDS's own remaining stages** (from the KDS spec §11, unchanged, now on the shared engine):
  - **Stage 2 — Kitchen state model + memory:** per-station live "what's cooking / free" state; remembered assignments + timing. *Prereq: order items don't carry a station today — this stage adds station-level state.*
  - **Stage 3 — Conversational expediter:** Sling proactively asks *"ye ho gaya kya? kitna time?"*, parses the cook's answer (haan/nahi + duration) to keep memory fresh, and dispatches the next item **to the free station** by voice instead of one linear order at a time.

- **Phase E — Native app + on-device wake word.** Tier-3 hands-free ("Chotu"), Porcupine on-device, physical-tap fallback. Native only; carries the conversation-assist consent work (§8).

---

## 11. File map (where each phase lands)

- **Shared engine (A):** `server/src/services/voice/commandGrammar.js`, `voiceRouter.js`, `voiceSession.js` (arbitration), `voiceProvider.js`. Tests in `server/src/services/voice/__tests__/`.
- **Floor voice (B):** `server/src/routes/floorVoice.routes.js` + `server/src/controllers/floorVoice.controller.js` (mirror the KDS voice routes/controller); client `client/src/pages/owner/spotmap/voice/useSlingVoice.js` + wiring in `OrderScreen.jsx` / `SlingBubble.jsx`.
- **Connection (C):** reuse KDS `serve-ready` socket emit; add floor-bubble listener → TTS. Punch path reuses existing KOT send.
- **KDS D:** `server/src/services/kitchen/` (station state), `cookNext.js` (dispatch), brain expediter orchestrator; client `useKdsVoice.js` extensions.
- **Brain (ask escalation, menu-RAG):** `sling-agentic-module/src/orchestrator/` (existing agent + RAG) — reused, not new.

---

## 12. Open decisions (to confirm before Phase B build)

1. **Wake-word name** — "Chotu" (captain) vs a configurable per-restaurant name (the consultant spec already stores `Restaurant.settings.assistant.name`). *Recommendation: reuse that setting; default "Sling", allow "Chotu".*
2. **Item disambiguation UX** — when STT is ambiguous ("pizza" → veg/paneer), confirm by voice ("veg ya paneer?") vs show a chip on screen. *Recommendation: voice-confirm, since the captain is hands-free.*
3. **How much of Phase D (KDS Stage 2/3) rides in this push** vs a follow-up — Stage 2 needs a station data-model change. *Recommendation: land A–C first (the bidirectional floor loop is the headline), then D.*
4. **Landing strategy** — keep building on `sling-kds-voice` and merge to `main` once A–C are green, or split KDS-land and Sling-Phase-2 into separate PRs. *Recommendation: prove A–C on this branch, then one reviewed merge to main.*

---

## 13. Success criteria (A–C, the headline)

- A captain, hands-free with a BT earpiece, takes a full order by voice — add, correct, query total — and punches it, **without touching the screen**.
- Settling by voice **always** reads back total + method and waits for confirmation.
- The punched order appears on the KDS and is called out to the cook.
- When the cook marks it ready (by voice), the captain **hears** "table 4 ready" in the earpiece.
- Kitchen `done`/`next` continues to work exactly as before (zero regression).
- Fixed commands cost **zero LLM**; only open questions hit the brain, on-budget.
