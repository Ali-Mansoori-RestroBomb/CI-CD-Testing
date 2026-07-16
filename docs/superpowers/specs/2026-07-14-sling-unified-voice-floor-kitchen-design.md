# Sling — Unified Voice, Floor & Kitchen — Design

**Date:** 2026-07-14
**Status:** Design / brainstorming output. Precedes the implementation plans.
**Branch:** `sling-kds-voice` (integration branch off `origin/main`, containing all Sling + all KDS work; `main` untouched).
**Supersedes / merges:**
- `2026-07-07-sling-consultant-design.md` (the consultant brain — engine, tools, Advisor, ledger, proactive)
- `2026-07-08-sling-awareness-engine-design.md` (operating profile + live state — the senses)
- `2026-07-10-sling-floor-signals-design.md` (the floor coach — signals, cart upsell, relearning)
- `2026-07-10-kds-voice-loop-v1-design.md` (the KDS voice engine — Stage 1 plumbing, cook-next queue)
- `2026-06-28-sling-smart-kds-design.md` (**the KDS foundation** — the three-mode ladder, adaptive engine, predictive ETA, expediter; voice is Smart mode's mouth)
- `2026-07-06-fast-pos-delivery-mode-design.md` (**the third floor order mode** — phone-in delivery at the counter; voice ordering must cover it)
- `2026-04-12-kitchen-upgrade-design.md` (KDS decomposition, **optimistic locking / 409**, push, station filtering — the status path voice writes through)

**Related / historical (context, not merged in detail):**
- `2026-03-18-cloud-kitchen-delivery-engine-design.md` (deliverability + ETA + rider assignment — the delivery leg behind delivery-mode orders)
- `2026-03-14-sling-brain-design.md`, `2026-03-31-sling-claude-code-adoptions-design.md` (the *original* brain/agent — largely superseded by the consultant rebuild, which found most of that scaffolding dead; kept for lineage)

This document is the single north-star spec for **one Sling** across every surface, and the plan to make it **hands-free and bidirectional by voice** — captain on the floor and cook in the kitchen, connected.

---

## 1. The vision — one brain, omnipresent, the right hat per surface

Sling is **one agentic brain** that is aware of everything a restaurant is doing and speaks up only when it's exactly right. It already lives on every screen as the same orb. What changes is the **hat**, decided by **running user's role × surface × time**:

| Surface | Running user | Hats | Status |
|---|---|---|---|
| **Owner dashboard + WhatsApp** | owner / manager | consultant · auditor · CFO · marketing | ✅ built (Advisor + proactive) |
| **Floor bubble** (Fast POS) | counter / waiter | waiter · sales-coach · manager | ✅ built (floor-signals + cart coach + TTS) |
| **Kitchen display** (KDS) | cook / expediter | expediter · pacer | ✅ Stage 1 built (callouts + done/next) |
| **Inventory / back-office** | owner / manager / kitchen | store-keeper · auditor | write-tools built (stock-in/waste/PO); **voice = new (this spec)** |
| **Brain page** | owner | memory ("what Sling learned") | roadmap |

**The hats are not decoration — they are the product.** Each is a distinct capability set gated by `(hat, role, surface)`, and the full enumeration (consultant persona, configurable identity, memory, Advisor, proactive WhatsApp + reply-to-approve, Advice Ledger, awareness engine, external-context/festival service, floor signals, sales-coach, upsell relearning, and the roadmap **marketing/growth hat** + Marketing Kit) lives in **`docs/superpowers/feature-inventory.md` Part 2** — the single list of what exists vs. what's roadmap. Voice is a *new mouth and ear* for hats that already exist; it does not replace them.

**The gap this spec closes:** today Sling can *speak* on every surface, but you can only *talk back* on none of them (floor) or with two fixed words (kitchen: `done`/`next`). This spec makes the voice loop **bidirectional and hands-free** across **three operational surfaces — floor (Fast POS), kitchen (KDS), and inventory (back-office)** — run an entire order, an entire cook cycle, or the whole inventory book by voice — and **connects floor to kitchen** (a captain's spoken punch reaches the cook; the cook's "ready" reaches the captain's earpiece) **and inventory to the floor** (stock logged in the back instantly gates upsell/availability on the floor).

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

Fast POS today has **three order modes** (from the delivery-mode spec): **Spot** (dine-in at a table), **Takeaway** (counter), **Delivery** (phone-in, staff-entered). Voice ordering must cover all three — `set_mode` selects, and the rest of the grammar is mode-agnostic except Delivery's capture step.

| Intent | Hinglish triggers | Action | Risk gate |
|---|---|---|---|
| `set_mode` | "takeaway", "delivery order", "table ka" | switch Spot / Takeaway / Delivery | none |
| `take_order` | "table 4 ka order le", "naya order" | open/load cart (spot → table N; else new) | none |
| `add_item` | "do cappuccino", "ek veg pizza large extra cheese" | resolve item + variant + modifier + qty → add line | none (additive) |
| `set_qty` / `correct` | "cappuccino ek hi kar do", "pizza hata do" | edit / remove line | none |
| `capture_delivery` | "address … pincode … phone …" | fill delivery form (address/pincode/phone) → fee lookup | **read-back confirm** (PII, error-prone by voice) |
| `query_total` | "total kitna hua", "kitne ka hua" | **speak back** cart + amount (+ delivery fee if any) | none (read) |
| `query_order` | "table 4 mein kya hai" | speak current items | none (read) |
| `punch` | "punch kar do", "kitchen bhej do" | send KOT → kitchen (via `createManualOrder`, all modes) | soft confirm |
| `settle` | "cash se settle", "UPI se pay" | settle payment | **spoken confirm — reads back total + method, waits for haan/confirm** |
| `print` | "bill nikaal", "print kar" | fire print agent | none (idempotent) |
| `ask` | "marcopolo mein kya hai", open Q | → Sling agent (menu-RAG) → speak answer | none (read) |

**Delivery by voice is deliberately confirm-heavy.** Address/phone/pincode are error-prone over STT, so `capture_delivery` always reads the parsed address + pincode + phone back before accepting, and the deliverability/fee check stays *advisory* (never blocks the punch) exactly as the delivery-mode spec requires. This is a **later sub-phase of B** — dine-in + takeaway voice ships first; delivery capture follows once item/qty STT is proven.

### 4.3a Inventory / back-office intents (new — full inventory by voice)

The store-keeper's job is even more voice-natural than the POS: hands full of a delivery crate, nobody wants to type. Every intent maps to an **existing** inventory endpoint (`inventory.routes.js`) via the brain's already-built operation tools (propose→approve→undo→audit) — **voice adds no new write pipeline.**

| Intent | Hinglish triggers | Existing endpoint | Risk gate |
|---|---|---|---|
| `stock_in` / `receive` | "20 kilo pyaaz aa gaya", "5 litre doodh receive" | `POST …/inventory/quick-purchase` (or PO `/receive`) | **read-back confirm** (qty + unit + item) |
| `log_waste` | "2 kilo tamatar kharab ho gaya", "doodh phat gaya" | `POST …/inventory/waste` | **read-back confirm** (affects cost/variance) |
| `stock_count` / `take` | "pyaaz 8 kilo hai", "aaj ka count le" | `POST …/inventory/stock-take` · `PATCH …/daily-stock/:date` | **read-back confirm** (overwrites counted qty) |
| `query_stock` | "pyaaz kitna bacha", "kya kya khatam hai" | `GET …/inventory/ingredients` · `/dashboard` · `/alerts` | none (read → **speak back**) |
| `create_po` / `reorder` | "pyaaz ka order laga do", "supplier ko bhej" | `POST …/inventory/purchase-orders` | **spoken confirm** (creates a purchase commitment) |
| `produce_prep` | "2 kilo gravy bana li" | `POST …/inventory/items/:id/produce` | read-back confirm (consumes BOM) |
| `low_stock_check` | "kya reorder karna hai", "kal ke liye kya chahiye" | brain `par_suggester` / `expected_stock` / `inventory_alerts` | none (read → **speak the reorder list**) |

**Units are first-class.** Quantities are parsed as `{value, unit}` over the existing **kg/g/ml/litre/piece/dozen** unit system (the inventory units feature) and **always confirmed** — *"20 kilo pyaaz, sahi?"* — because "bees" vs "bis" vs a mis-heard unit corrupts stock and every downstream margin/variance number. Ingredient-name matching (pyaaz→onion) confirms on ambiguity.

**Everything here is a WRITE behind confirm** (except queries): inventory mistakes silently poison food-cost, variance, and reorder math, so the whole surface is confirm-heavy by default — stock-in gets a light read-back, PO/waste/count get explicit confirms. Reuses the exact audit/undo the dashboard writes already have.

**Where it runs:** primarily the **Inventory page**, but the store-keeper is often *at the counter or in the kitchen* when a crate lands — so `stock_in`/`log_waste`/`query_stock` are also reachable from the floor/KDS surfaces when the running user's role is owner/manager/kitchen (role-gated). The per-device arbitration (§5) still holds: one active listener per device.

**Closes a loop with the coach:** once stock is logged by voice, the floor coach's `out_of_stock_catch` and the upsell ranker's slow-mover signals get *live* data — so "pyaaz khatam" spoken in the back instantly stops onion dishes being upsold on the floor. This is the awareness engine already in the spec, now fed by voice.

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

## 6a. The KDS surface is a three-mode ladder — voice rides only the top rung

From the Smart-KDS spec, the kitchen runs in one of three modes on one engine, and **voice is a Smart-mode-only capability that is always strictly additive**:

| Mode | Board | Voice / AI |
|---|---|---|
| **Direct KOT** (`kitchen.mode='kot_only'`) | none — punch prints a ticket | n/a |
| **Simple board** (Normal KDS) | reliable socket-driven, FIFO/urgency, SLA colours | **none** |
| **Smart KDS (Sling)** | Simple + AI cook-next, predictive ETA, bottleneck alerts, expediter | **the voice loop lives here** |

**The load-bearing invariant (do not violate):** the board's correctness and speed **never depend on the LLM, STT, or any voice/AI network call.** Voice is a convenience layer on top of a board that is fully usable by tap. If Sarvam is down or the mic is off, the kitchen keeps working. Same on the floor: every voice intent maps to an action the buttons already perform — voice never becomes the *only* path to anything.

**Gating:** floor voice is gated on plan + role + `settings.floor.voice.enabled`; kitchen voice additionally requires Smart mode + `settings.kds.voice.enabled` (403 otherwise) — the existing KDS gate, unchanged.

**Optimistic locking (from the kitchen-upgrade spec):** KDS status updates carry a version field and **409 on conflict** (double-advance race). Voice `mark_ready`/`hold` write through the *same* status path, so a voice command that loses the race must **surface the 409 as a spoken "already done"** rather than silently retrying or corrupting state. The floor `punch`/`settle` similarly reuse `createManualOrder` / the settle path — voice adds no new write pipeline, so all existing guards (pay-&-punch, B2B billing, KOT) apply automatically.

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

## 9a. Latency architecture — the perceived-instant target

**Set the expectation honestly first: microsecond round-trips are not physically available, and no architecture buys them.** A microsecond (µs) is the timescale of a CPU cache hit. A single network round-trip across a city is ~5–20 **milliseconds** (5,000–20,000 µs); a cloud STT inference is ~300–800 ms (300,000–800,000 µs). Anything that crosses a network is 4–5 orders of magnitude away from µs. So we do **not** target microseconds — we target **perceived-instant**, which is a different and achievable goal.

**What humans actually perceive:** <100 ms = instant · <300 ms = responsive · ~1 s = "it's working" · >2 s = broken. The design goal is that the captain *never waits on Sling* — which we buy with architecture, not raw speed.

### The budget (measured from **end of speech**, not start)

| Stage | Cost | Reducible? |
|---|---|---|
| VAD endpointing (trailing silence) | 200–400 ms | Tunable ↓150 ms; below that we truncate speech |
| Audio encode + upload | 20–50 ms wifi · 100–250 ms 4G | Warm keep-alive connection; small WAV |
| **Sarvam STT (`saaras:v3`, batch)** | **300–800 ms** | **The dominant cost.** Only on-device or streaming beats it |
| Grammar match (local) | <1 ms | Free |
| Action (cart mutation) | ~0 ms local · 20–60 ms server | **Make it local — see Lever 1** |
| Feedback | earcon ~0 ms · cached TTS synth ~0 ms + **playback 1–1.5 s** | **See Lever 2** |

**Realistic targets — commit to these, not to µs:**

| Path | p50 | p95 | Degrade rule |
|---|---|---|---|
| Fixed command → earcon | **~700 ms** | 1.5 s | STT timeout 2.5 s → earcon + "didn't catch that" |
| Fixed command → spoken read-back | 700 ms + playback | — | Reserve speech for information |
| `ask` (LLM escalation) | 2–3 s | 5 s | Fall back to "dekh ke batata hoon" |
| Phase E on-device STT | **~250 ms** | 500 ms | — |

### The levers (ordered by impact)

1. **Client-side grammar + local cart mutation — the biggest architectural win.** The KDS v1 flow is `audio → server → STT → grammar → action`. For the floor's high-frequency intents (`add_item`, `set_qty`, `correct`) we invert it: STT returns → **grammar matches on the client** against a cached menu index → **the cart mutates locally and instantly**; the server only sees the `punch`. This deletes a whole server round-trip from the hot path and makes the item appear the moment STT lands. *(Money intents — `punch`/`settle` — stay server-authoritative. Speed is for the additive path; correctness is for the money path.)*
2. **Earcons, not speech, for high-frequency confirms.** "cappuccino add ho gaya" is ~1.2 s of audio the captain must sit through — **longer than the entire compute pipeline**. A 60 ms tick says "it worked" just as well. Reserve speech for read-backs that carry information (total, settle confirm, errors, disambiguation). This single choice is most of the difference between a snappy system and a chatty one.
3. **Barge-in / full-duplex.** The captain must be able to start the next command while TTS is still playing, so the effective cycle time is the pipeline, not pipeline + playback. This lets them chain *"do cappuccino… ek samosa… punch"* continuously — **throughput feels instant even though each hop is ~800 ms.** (§5's arbitration already requires barge-in to stop current TTS before capture.)
4. **Streaming / partial STT (provider-dependent).** Batch STT waits for the whole utterance; streaming yields partials *while the captain talks*, so matching starts before speech ends — hiding STT latency inside the speech duration. **Action: confirm whether Sarvam exposes a streaming endpoint; if yes it collapses VAD + STT and is the cheapest large win available.**
5. **Speculative resolution.** On a partial ("do cappu…"), pre-resolve the likely item so resolution is done before the utterance ends.
6. **Warm connections + co-location.** HTTP keep-alive to Sarvam (a cold TLS handshake alone is 100–300 ms) and our server in the same region (ap-south-1). Cheap, do it in Phase A.
7. **On-device STT (Phase E, native) — the endgame.** Kills the network hop → ~250 ms, and it is *the same capability wake-word needs*. Caveat: on-device Hinglish/codemix accuracy is materially worse than `saaras:v3` today, so the likely shape is **hybrid** — on-device for the fixed grammar (small vocabulary → high accuracy), cloud for `ask`.

### Instrument from day one

**Phase A ships per-stage latency histograms** (VAD → upload → STT → grammar → action → feedback), because we cannot tune what we don't measure, and because the dominant cost will shift as we apply the levers. Every stage gets a budget and a **degrade rule — never a spinning wait.** If voice is slow or down, the buttons are right there (§6a's invariant), so the worst case is always "voice didn't help", never "the POS is stuck".

---

## 10. Phased roadmap (execution order)

Each phase ships working software and is independently testable.

- **Phase 0 — Integration** ✅ *done.* Branch `sling-kds-voice` = main + Sling + KDS, conflicts resolved (3, trivial), one unified `sarvamTts.js`.

- **Phase A — Shared voice engine (the spine).** Generalize `commandGrammar`/`voiceRouter` to surface-tagged intents; implement the **per-device single-listener arbitration** (§5); keep kitchen intents working unchanged (regression-gated). Add the floor intent set (§4.2) as grammar + `intentToAction` descriptors. **Ships the latency spine too (§9a):** per-stage timing histograms + degrade rules, warm keep-alive to Sarvam, and the grammar exported so the client can match locally (Lever 1). *No UI yet.* Tests: grammar match per surface, arbitration, kitchen regression, latency instrumentation present.

- **Phase B — Sling Phase 2: floor voice ordering.** `useSlingVoice` (mirrors `useKdsVoice`) on Fast POS; `/floor/voice/utterance` + `/floor/voice/callout` endpoints (gated like KDS: plan + role + `settings.floor.voice.enabled`); wire intents to cart actions with the **confirm-before-money** gates (§4.3); Sling speaks confirms/read-backs. **B1 = Spot + Takeaway** (the common case); **B2 = Delivery capture** (address/pincode/phone read-back + advisory fee, §4.2) once item/qty STT is proven. Testing limited to **Sip & Kush** for real punch/settle (all other prod stores read-only).

- **Phase C — Floor↔kitchen connection.** Voice `punch` → KDS board/cook-next; `serve-ready ping` → captain earpiece TTS (§6). End-to-end: order taken by voice on the floor, cooked and called on the KDS, "ready" spoken back to the floor.

- **Phase D — KDS's own remaining stages** (from the KDS voice-loop spec §11 + Smart-KDS spec, unchanged, now on the shared engine). Builds on the already-shipped Smart-KDS pieces: predictive ETA (`plans/2026-06-28-kds-predictive-eta.md`), cook-next (`plans/2026-06-29-kds-cook-next.md`), Normal-mode release (`plans/2026-06-28-kds-release-1-normal.md`).
  - **Stage 2 — Kitchen state model + memory:** per-station live "what's cooking / free" state; remembered assignments + timing. *Prereq: order items don't carry a station today — this stage adds station-level state.*
  - **Stage 3 — Conversational expediter:** Sling proactively asks *"ye ho gaya kya? kitna time?"*, parses the cook's answer (haan/nahi + duration) to keep memory fresh, and dispatches the next item **to the free station** by voice instead of one linear order at a time.

- **Phase F — Inventory voice (back-office surface).** `useInventoryVoice` on the Inventory page (+ role-gated reach from floor/KDS); `/inventory/voice/utterance` endpoint routing the §4.3a intents to the **existing** inventory endpoints via the brain operation tools; unit-parse + read-back confirms on every write; queries speak back stock/reorder lists. Rides the Phase A spine and the awareness loop (logged stock → live `out_of_stock_catch`). Independent of the POS/KDS voice, so it can build in parallel with C/D. Testing on **Sip & Kush** for real writes.

- **Phase E — Native app + on-device wake word.** Tier-3 hands-free ("Chotu"), Porcupine on-device, physical-tap fallback. Native only; carries the conversation-assist consent work (§8). *(Ships last — it upgrades all surfaces A–D + F to true hands-free.)*

---

## 11. File map (where each phase lands)

- **Shared engine (A):** `server/src/services/voice/commandGrammar.js`, `voiceRouter.js`, `voiceSession.js` (arbitration), `voiceProvider.js`. Tests in `server/src/services/voice/__tests__/`.
- **Floor voice (B):** `server/src/routes/floorVoice.routes.js` + `server/src/controllers/floorVoice.controller.js` (mirror the KDS voice routes/controller); client `client/src/pages/owner/spotmap/voice/useSlingVoice.js` + wiring in `OrderScreen.jsx` / `SlingBubble.jsx`.
- **Connection (C):** reuse KDS `serve-ready` socket emit; add floor-bubble listener → TTS. Punch path reuses existing KOT send.
- **KDS D:** `server/src/services/kitchen/` (station state), `cookNext.js` (dispatch), brain expediter orchestrator; client `useKdsVoice.js` extensions.
- **Inventory voice (F):** `server/src/routes/inventoryVoice.routes.js` + controller routing to the existing `inventory.controller.js` actions (quick-purchase / waste / stock-take / purchase-orders / produce); brain reuse of `par_suggester` · `expected_stock` · `inventory_alerts` for read-outs; client `client/src/pages/owner/inventory/voice/useInventoryVoice.js`. **No new inventory write endpoints** — voice is a new caller of existing ones.
- **Brain (ask escalation, menu-RAG):** `sling-agentic-module/src/orchestrator/` (existing agent + RAG) — reused, not new.

---

## 12. Open decisions (to confirm before Phase B build)

1. **Wake-word name** — "Chotu" (captain) vs a configurable per-restaurant name (the consultant spec already stores `Restaurant.settings.assistant.name`). *Recommendation: reuse that setting; default "Sling", allow "Chotu".*
2. **Item disambiguation UX** — when STT is ambiguous ("pizza" → veg/paneer), confirm by voice ("veg ya paneer?") vs show a chip on screen. *Recommendation: voice-confirm, since the captain is hands-free.*
3. **How much of Phase D (KDS Stage 2/3) rides in this push** vs a follow-up — Stage 2 needs a station data-model change. *Recommendation: land A–C first (the bidirectional floor loop is the headline), then D.*
4. **Landing strategy** — keep building on `sling-kds-voice` and merge to `main` once A–C are green, or split KDS-land and Sling-Phase-2 into separate PRs. *Recommendation: prove A–C on this branch, then one reviewed merge to main.*
5. **Streaming STT** — does Sarvam expose a streaming endpoint? If yes, §9a Lever 4 collapses VAD + STT and is the cheapest large latency win we have. *Action: confirm with Sarvam before Phase B locks the client loop.*
6. **Confirm style per intent** — earcon vs speech for high-frequency additive intents (§9a Lever 2). *Recommendation: earcon for `add_item`/`set_qty`, speech only where it carries information (total, settle, error, disambiguation).*

---

## 13. Success criteria (A–C, the headline)

- A captain, hands-free with a BT earpiece, takes a full order by voice — add, correct, query total — and punches it, **without touching the screen**.
- Settling by voice **always** reads back total + method and waits for confirmation.
- The punched order appears on the KDS and is called out to the cook.
- When the cook marks it ready (by voice), the captain **hears** "table 4 ready" in the earpiece.
- Kitchen `done`/`next` continues to work exactly as before (zero regression).
- Fixed commands cost **zero LLM**; only open questions hit the brain, on-budget.
- **Latency (§9a):** a fixed command lands feedback at **p50 ≤ 700 ms / p95 ≤ 1.5 s** measured from end-of-speech, with per-stage histograms in place and a degrade rule on every stage (never a spinning wait). The captain can **chain commands without waiting** for TTS (barge-in).
- **Inventory (F):** a store-keeper logs a full delivery, records waste, counts stock, and fires a reorder **entirely by voice** — every write read-back-confirmed with correct qty+unit — and asks "kya reorder karna hai" to hear the list. Logging "pyaaz khatam" in the back immediately stops onion dishes being upsold on the floor.
