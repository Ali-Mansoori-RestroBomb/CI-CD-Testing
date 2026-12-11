# Sling Smart KDS — Design

**Date:** 2026-06-28
**Status:** Approved design, pre-implementation
**Branch / worktree:** `KDS-Reemerged`

## 1. Overview

Rebuild the Kitchen Display System (KDS) from scratch as a single adaptive engine,
and layer an optional AI assistant ("Sling Smart KDS") on top that helps the kitchen
work faster — anchored by a **hands-free Hinglish voice loop**.

The current KDS (`KitchenDisplay.jsx` dispatching to `CafeView` / `RailView` / a
generic grid) is being replaced because it falls short on all four axes the owner
cares about: clarity on the line, timing/throughput, reliability (state/race bugs),
and architecture/maintainability (three divergent views + tangled hooks).

### Goals
- One adaptive KDS core, no divergent per-segment views.
- A **Normal mode** that is a strict upgrade over today's KDS with **zero AI**.
- A **Smart mode (Sling)** that adds AI sequencing, predictive ETAs, bottleneck
  alerts, and a hands-free Hinglish voice loop — **strictly additive**, switchable off.
- Correctness and speed of the board never depend on the LLM or any network call to a
  voice/AI provider.

### Non-goals (v1)
- Per-station independent voice devices (v1 assumes one "expo" tablet speaks).
- Native Android KDS app (v1 runs in the existing React web client).
- Replacing the existing order lifecycle / endpoints (we consume them).

## 2. Three operating modes, one engine

The kitchen runs in one of three modes — a ladder of increasing capability — all built
from the same codebase:

**Direct KOT** (no screen)
- No board at all: every punch just prints a Kitchen Order Ticket (the existing
  `settings.kitchen.mode = 'kot_only'`, with station tags + optional per-station printers).
- For kitchens that work off paper tickets and want zero screen.

**Simple board** (Normal KDS — baseline)
- Clean adaptive board, reliable socket-driven state, tap-to-advance.
- **First-come-first-serve** ordering (FIFO / urgency), time-since-order SLA colours.
- No Sling, no voice, no predictions, no callouts. A strict upgrade over today's KDS on
  clarity, reliability, throughput, and maintainability — it just does not think for you.

**Smart KDS (Sling)** (opt-in, layered on top)
- Adds AI Cook-Next sequencing, predictive ETAs, bottleneck alerts, the expediter, and the
  **always-listening** Hinglish voice loop.
- Strictly additive: turning Smart off falls straight back to the Simple board with **no
  behavior gaps**. The UI hides every Sling affordance (mic, callout banner, "ask Sling")
  when off.

**Voice exists only in Smart mode.** Without Sling enabled there is no voice — you get the
Simple board or Direct KOT. When Smart + voice are on, the mic is **always listening**
(continuous, hands-free), gated by voice-activity detection + the command grammar / wake
word so only real speech acts; push-to-talk remains a fallback, not the primary path.

**Mode control:** Direct KOT is the existing `settings.kitchen.mode`. Smart KDS is a
plan-gated capability (`slingKds`, Growth+) **plus** an owner toggle, with **voice** a
further sub-toggle. Default for a screen kitchen is the **Simple board**.

## 3. Architecture — three tiers

Clean separation; the LLM and voice are never in the hot path.

### Tier 1 — Board Engine (deterministic, Node, server-side) — the spine
New module `server/src/services/kitchen/`. Owns the live cook plan in-memory; on every
order event it computes sub-second:
- **The plan**: ordered "what to start next," per station.
- **ETAs**: per-item and per-order predicted finish.
- **SLA state**: green / amber / red per ticket (ETA vs target).

Emits a single authoritative `kds:plan` snapshot over the existing Socket.IO
(`screen:${rid}:kds`). Replaces the three views' ad-hoc client-side filtering.

In **Normal mode** the engine runs the cheap path (FIFO/urgency, time-based colors) and
**never calls the brain or voice gateway**. In **Smart mode** it swaps in AI Cook-Next
sequencing and predictive ETAs.

### Tier 2 — Adaptive KDS UI (React, `client/src/pages/kitchen/`, rebuilt)
One component tree. Renders the engine's `kds:plan` directly and holds **no derived
state**, so lingering-card / stale-state races (the class of bug `cdd224bc` patched) are
structurally impossible. Layout composed from **fulfillment lanes** (see §4).

### Tier 3 — Sling layer (LLM, Python brain) — beside the hot path
- **Reasoning** (async, cached, non-blocking): bottleneck narration, pre-prep / rush
  prediction, "re-think the plan" suggestions, NL Q&A. If slow or down, the board keeps
  cooking.
- **Voice gateway** (new Node WS endpoint `/kds/voice`): bridges browser mic ↔ Hinglish
  ASR ↔ intent ↔ TTS. A small **command grammar** (`done / next / repeat / hold / skip`)
  is matched deterministically for the hands-free loop; only **open questions** (wake
  word "Sling …") route to the brain.

## 4. Fulfillment-lane model (segment is only a default)

**The unit of board behavior is the order's fulfillment type, not the restaurant's
segment.** One restaurant runs multiple fulfillment types at once (a cafe has tables; a
restro has a takeaway counter; some QSRs have seating). Each order routes to a lane by
`orderType` / `tableType` / `source` (fields the data already has).

| Fulfillment | Identifier | Grouping | Lanes | Lifecycle |
|---|---|---|---|---|
| Counter / takeaway | token | batch-by-item | Queue · Making · Call Pickup | settle |
| Dine-in (table) | table | course / wave | Fire · Queued · Ready (serve at table) | session settle |
| Room service | room | course / wave | (as table, room-labeled) | session settle |
| Delivery | order | none | Queue · Making · Ready-for-Rider · Out | rider handoff |
| Aggregator (Swiggy/Zomato) | external | none | own accept/ready lane | Dyno status-code machine |

Counter serve granularity is **item-level** when `flags.spotMapOrdering`, else order-level.

**The board composes whichever lanes a restaurant actually uses**, derived from
`settings` (`dineInEnabled` / `takeawayEnabled` / `deliveryEnabled` / room) — **not** from
segment. Examples: cafe-with-tables → Counter + Table; QSR-with-seating → both; restro
with takeaway → Table + Counter; cloud kitchen → Delivery only. This finally gives
**cloud_kitchen a real board** (today it falls through to the generic grid).

**Segment becomes a defaults hint only:** which lane is primary/most prominent, default
visibility, and label vocabulary ("Spot" vs "Table"). Fully overridable. The old
`counterMode = segment === 'cafe' || 'qsr'` branch is removed entirely.

**Cross-lane behavior:** the cook can focus/filter to a single lane during a rush; the
default view composes all active lanes. Cook-Next sequencing and voice operate
across lanes — Sling can batch the same dish whether it is for table 4 or a takeaway
token, and the callout names the right destination.

## 5. Board Engine details

- **Cook-Next (Smart):** batch identical items, balance across stations, pace so a
  table's dishes finish together. Normal mode = FIFO/urgency only.
- **Predictive ETA (Smart):** rolling actual prep time per `(menuItem, station)` computed
  from `readyAt − preparingAt`, blended with live queue depth. Normal mode = elapsed
  time since order placed.
- **SLA colors:** green/amber/red from predicted (Smart) or elapsed (Normal) vs
  `settings.kds.targets`.
- **Stats source:** the engine keeps **in-memory rolling prep-time stats**, seeded on boot
  from a 14-day order aggregation and updated as orders complete, with a periodic
  snapshot to a lightweight `KitchenStat` doc for warm restart. **No hot-path DB reads.**
- **Inputs:** subscribes to the same order events the system already emits
  (`order:new`, status changes, per-item prep marks). **Outputs:** `kds:plan` snapshot.
- **Cook actions** reuse existing endpoints (`updateOrderStatus`, `markCafeItemsDone`,
  `markItemsServed`, settle) → status change → engine recompute → new snapshot.

## 6. Sling reasoning layer (Smart, async)

- Bottleneck alerts: deterministic threshold alerts in Phase B; LLM narration in Phase D.
- Pre-prep / rush prediction: builds on existing `prep_predictor.py`.
- NL Q&A: open voice questions and on-screen "ask Sling" route to the brain via
  `brainClient`. Reuses the brain's existing Hinglish NLU.
- Always non-blocking and cached; the board never waits on it.

## 7. Hinglish voice loop

Runs **only in Smart mode** with the voice sub-toggle on — no Sling, no voice. Browser-based
(kitchen tablet/TV).

1. Cook taps the mic once at shift start (browser requires one user gesture) → opens a WS
   session to `/kds/voice` that **stays open and always-listening for the whole shift**
   (VAD-gated so idle kitchen noise isn't transcribed).
2. Engine's "next" changes → gateway speaks a **callout** (TTS): e.g. *"Next — do masala
   dosa, table 4."*
3. Cook says e.g. *"ho gaya"* → ASR → matched against the **command grammar**
   (`done / next / repeat / hold / skip`, Hinglish + English variants) deterministically →
   gateway calls mark-done → engine advances → next callout. Fast, free, no LLM.
4. Cook says e.g. *"Sling, kya slow chal raha hai?"* → wake word "Sling" flags it as an
   **open question** → routed to the brain → answer spoken back.

**Noise survival:** voice-activity detection gates the mic; the command grammar is tiny
(few false positives); wake word is required only for open questions; **push-to-talk
fallback** and on-screen buttons always exist, so a loud rush degrades to taps, never to a
dead board.

**Provider seam:** a `VoiceProvider` interface (`transcribeStream`, `synthesize`) keeps
ASR/TTS swappable. Leaning Sarvam / Deepgram for Hinglish ASR in noise and
ElevenLabs / Sarvam for TTS, **confirmed by a feasibility spike at the start of Phase C**
(see §11).

## 8. Data model

- **`Restaurant.settings.kds`** (new subdoc):
  - `mode: 'normal' | 'smart'` (default `'normal'`)
  - `targets: { prepMinutes, amberPct, redPct }`
  - `lanes`: per-fulfillment show / hide / order / primary overrides
  - `voice: { enabled:false, language:'hinglish', wakeWord:'sling',
    verbosity:'concise', speakerDeviceId }`
- **`KitchenStat`** (new, lightweight): `{ restaurantId, menuItemId, station,
  rollingAvgPrepSec, sampleCount, updatedAt }` — warm-restart snapshot of engine stats.
- **Plan feature key `slingKds`** (Growth+): gates Smart mode and voice via the existing
  `requirePlanFeature`. Owner toggle appears only when entitled.
- **`KdsProfile` / fulfillment config**: code-side (server + client share the shape),
  not DB. Resolved from active fulfillment types + segment defaults.
- Optional `VoiceCommandLog` (behind a debug flag) for tuning Hinglish recognition —
  **not** in v1 core unless requested.

## 9. Phasing — staged releases

Phase A ships **as its own release first**; Smart/voice follows as a clean second
release. This de-risks the ASR-in-noise unknown (§11) and gets a better KDS into
kitchens without waiting on the AI work.

**Release 1 — Phase A (Normal KDS rebuild):**
- Board Engine (deterministic) + adaptive fulfillment-lane UI in **Normal mode**,
  `kds:plan` socket contract, `settings.kds` + `slingKds` gating scaffolding (capability
  present but no Smart behavior yet).
- *Replaces today's KDS; strict upgrade; no AI.* This is a complete, shippable product on
  its own.

**Release 2 — Phases B + C + D + the AI Expediter track, built on Release 1:**
- **Phase B — Smart core:** AI Cook-Next sequencing + predictive ETA + SLA + deterministic
  bottleneck alerts, behind the Smart toggle. *Still no voice, no LLM.*
- **AI Expediter & Floor Run track** (kitchen-first; full detail in §12) — the AI runs the
  pass for coursed dine-in:
  - **Expediter Ph1 — deterministic engine + Cook station view.** Reuses
    `waveProgress` / `courseOrder` / `stationName`; station lanes, each ticket tagged
    `table · course`, part-split + re-join at the pass. Ships standalone (a real dine-in KDS).
  - **Expediter Ph2 — Captain table-pass view.** Separate screen: the room as tables with
    fire / hold / run controls.
  - **Expediter Ph3 — AI pass-brain.** LLM beside the engine (gated): fire-timing, finish-
    together staggering, dynamic re-sequencing, Hinglish NL control. *Depends on Phase B
    predictive ETAs.*
  - **Expediter Ph4 — Serve-ready floor notification** (3 configurable routing modes) +
    optional per-station KOT printers.
- **Phase C — Voice loop (headline):** voice gateway, Hinglish ASR/TTS, command grammar,
  callouts, `done/next` hands-free loop + push-to-talk fallback. Starts with the ASR
  feasibility spike.
- **Phase D — Sling reasoning:** wake-word NL Q&A → brain, narration, pre-prep / rush
  prediction.

**Suggested order:** Phase B → Expediter Ph1 → Ph2 → (Ph3 after B's ETAs) → Ph4, with
Voice (C) and Reasoning (D) sequenced by product priority. Expediter Ph1+Ph2 are
deterministic and can begin as soon as Phase B's stats groundwork exists. Final ordering is
a product call.

The current implementation plan covers **Release 1 (Phase A) only**; each Release 2 phase
(including each Expediter phase) gets its own plan when scheduled.

## 10. Testing

- **TDD (rigid)** on the engine: sequencing, ETA, SLA are pure functions tested with order
  fixtures.
- `KdsProfile` / lane resolution tested across fulfillment combinations (cafe+tables,
  qsr+seating, restro+takeaway, cloud-kitchen).
- Socket-contract test: `kds:plan` emitted correctly on each event type.
- Voice: `VoiceProvider` mocked; **command-grammar matcher unit-tested against a Hinglish
  phrase corpus** (`ho gaya / ban gaya / next karo / ruko / skip karo / Sling kitna time`);
  intent routing tested.
- Playwright for board UI flows; voice E2E uses the mock provider.

## 11. Risks & open questions

1. **ASR in kitchen noise + Hinglish is the real unknown.** Mitigate with a short
   feasibility spike at the start of Phase C (record real kitchen audio; test Sarvam vs
   Deepgram vs Whisper) before committing a provider. The swappable seam protects us.
2. **Which device speaks** in a multi-station kitchen — v1 assumes one expo tablet; per-
   station voice is post-v1.
3. **Streaming ASR cost** — gate with VAD + push-to-talk; cap active voice sessions.
4. **Callout/loop latency budget** — target a responsive feel (~1.5s); confirm in the spike.
5. **Tablet browser audio** — TTS playback needs a user gesture; confirm autoplay behavior
   on target tablets; PWA considerations.

## 12. AI Expediter & Floor Run

The expediter is the AI acting as the **pass / kitchen handler** for coursed dine-in: it
reads every KOT, paces courses, tracks which split part belongs to which table, shows it on
two role-specific screens, and pings the floor when a course is ready to run. It deepens the
adaptive board into the dine-in workflow Release 1 deliberately left order-level.

### 12.1 Built on data we already capture
Course intent is **already captured at order time** and must not be re-invented:
- The customer PWA `ServingArrangement.jsx` lets guests drag items into "what comes first /
  after" (with a `togetherMode`); the legacy take-order flow has the same. `MenuItem`
  carries `courseOrder` + `stationName`.
- `order.controller.js buildWaveProgress` turns item `courseOrder` + `stations[].courseOrders`
  into `Order.waveProgress[]` (per-course, per-station). The old RailView consumed this.
- The expediter **consumes** this; the new Fast POS lacking the course-arranger is a known
  gap, tracked **separately** (not part of this track).

### 12.2 Two screens, one engine
- **Cook station view** (line cooks): station lanes (Tandoor / Curry / Bar / Pass). Each
  ticket is dead-simple — **table + course tag** (`T14 · Main`) over the item, plus a per-
  station "done." Held parts render greyed until fired. Optional: each station prints its own
  KOT.
- **Captain table-pass view** (expediter/captain): the room as tables. Each table's courses
  with **fire / hold / run** controls. Split parts are **re-joined**: T14's main shows once
  even though Tandoor + Curry each cooked a piece.

### 12.3 Part splitting & re-join (deterministic, the core)
Every dine-in order is decomposed into **parts** keyed by `(orderId, table, courseOrder,
stationName)`. The engine:
- routes each part to its station lane (cook view) from the existing station→course mapping;
- tracks each part's state (`held → firing → done`);
- **re-joins** parts per `(table, courseOrder)` so the captain/floor see one course unit, and
  a course is "ready" only when **all** its parts are done. None of this needs an LLM — it is
  bookkeeping over data we already have.

### 12.4 Pacing modes (configurable per restaurant)
`settings.kds.coursing`:
- **hold-and-fire** — kitchen makes the starter, holds later courses; the expediter (or AI)
  fires the next course when the prior one is served / the table is ready.
- **finish-together** — everything fires now, timed so a table's dishes are ready together.
- Default differs by segment (fine-dine → hold-and-fire; cafe/casual → finish-together).

### 12.5 AI pass-brain (optional, gated, beside the engine)
Layered on after the deterministic engine + Phase B predictive ETAs. **Never in the cook's
hot path**; produces accept/dismiss suggestions and NL control:
- **Fire-timing** — predict cook time under live load + learn table pace → *when* to fire the
  next course so it lands hot, not early/late. (The hardest human-expediter judgment.)
- **Finish-together staggering** — offset a split course's station fire times so its parts hit
  the pass together.
- **Global sequencing under contention** — order the queue across tables/stations to minimize
  total lateness (batch identical items, balance stations, respect course deadlines).
- **Dynamic re-plan** — re-sequence on send-backs, station slowdowns, big drops.
- **NL control (Hinglish)** — "Sling, rush table 4", "hold everything for T7" → re-plan.
If the AI is slow or off, the board falls back to the deterministic engine with zero gaps.

### 12.6 Serve-ready floor notification
When a re-joined course reaches the pass, the floor is pinged (sound + run-list entry),
routed by `settings.kds.serveRouting`:
- **assigned-waiter** — table→staff section ownership; pings the owner.
- **broadcast** — pings all floor staff; first-to-grab clears (Mongo conditional update).
- **captain-dispatch** — only the captain gets it, then dispatches a waiter (or runs it).
Builds on the existing **captain role + `CaptainQueue.jsx`** surface and the `staff:call`
notification pattern; adds an `expediter:ready` socket event to `screen:${rid}:captain`
(+ optional Web Push). Per-table→waiter assignment is a small new setting/UI.

### 12.7 Data model touchpoints
Mostly reuse. New/extended:
- `settings.kds.coursing` (`hold_and_fire | finish_together`), `settings.kds.serveRouting`
  (`assigned | broadcast | captain`), `settings.kds.stationPrinters` (station→`printerKey`).
- Table→waiter assignment (on `Table` or a lightweight section map).
- Expediter part/course state is **derived** from `Order.waveProgress` at request time (same
  no-derived-client-state principle as Release 1); the AI pass-brain's suggestions are the
  only LLM-produced, cached artifacts.
- New socket events: `expediter:plan` (cook + captain screens), `expediter:ready` (floor).

### 12.8 Testing & risks
- TDD on the part-split / re-join / pacing logic (pure functions over `waveProgress`
  fixtures); re-join correctness (course ready only when all parts done) is the key invariant.
- Captain/floor routing tested per mode; first-to-grab race tested.
- Risk: **AI fire-timing depends on Phase B prep-time history** (cold-start) — ship the
  deterministic expediter first; the AI brain only sharpens it.
- Risk: **station→printer routing** interacts with the multi-device print-agent system —
  reuse `printerKey` dispatch, don't fork it.

### 12.9 Voice auto-mark-ready (conversational status)
Extends the Hinglish voice loop (Phase C) so a spoken confirmation flips status hands-free:
- **Mark ready** — "Sling, T14 ka main ready hai?" → "haan, ready" flips the course to READY
  and fires the serve-ready ping. Matched by the command grammar (intent = confirm-ready,
  resolves the target from the spoken table/course or the currently-fired item).
- **Mark served** — the same loop marks a course SERVED when the runner or guest confirms
  pickup ("le liya" / "served").
- Ambiguity guard: if the target is unclear, Sling asks back ("kaunsa table?") rather than
  guessing; nothing is flipped without a confident match. Always falls back to tap.

## 13. Feature bifurcation by segment

The smart **brain** is universal; the coursed **pass** is for full-service. This avoids
forcing a captain/waiter workflow onto a counter cafe or a delivery-only kitchen.

| Feature | Cafe / QSR | Restaurant (full-service) | Cloud kitchen |
|---|:--:|:--:|:--:|
| Adaptive board + fulfillment lanes | ✓ | ✓ | ✓ |
| Predictive ETA & SLA | ✓ | ✓ | ✓ |
| Cook-Next sequencing | ✓ | ✓ | ✓ |
| Bottleneck / pre-prep alerts | ✓ | ✓ | ✓ |
| Hinglish voice loop + auto-ready | ✓ | ✓ | ✓ |
| Ask Sling (natural language) | ✓ | ✓ | ✓ |
| Cook station view (multi-station) | ◐ | ✓ | ✓ |
| Course hold-and-fire + part re-join | — | ✓ | — |
| Captain table-pass view | — | ✓ | — |
| Serve-ready floor ping (waiter/captain) | — | ✓ | — |
| Per-station KOT printers | ◐ | ✓ | ◐ |
| Aggregator (Swiggy / Zomato) lane | ✓ | ✓ | ✓ |

Legend: **✓** full · **◐** optional / lite · **—** uses its own flow.
Cafe/QSR keep **counter pickup** (the token board) instead of a waiter run; cloud kitchens
keep **rider handoff**. Gating: the universal brain rides the existing `slingKds` plan
feature; the full-service-only pass (expediter / captain / serve-routing) is gated by both
`slingKds` **and** a full-service segment (`restro` / `bar_restro` / `restro_hotel` /
`bar_restro_hotel`) or an explicit `settings.kds.expediterEnabled` override.
