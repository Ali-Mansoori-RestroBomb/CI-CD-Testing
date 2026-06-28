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

## 2. Two modes, one engine

The KDS ships in two modes built from the same codebase:

**Normal KDS** (baseline, available to everyone)
- Clean adaptive board, reliable socket-driven state, tap-to-advance flow.
- Deterministic ordering = FIFO / urgency sort; time-since-order SLA colors.
- No Sling, no voice, no predictions, no callouts.
- A strict upgrade over today's KDS on clarity, reliability, throughput, and
  maintainability — it just does not think for you.

**Smart KDS (Sling)** (opt-in, layered on top)
- Adds AI Cook-Next sequencing, predictive ETAs, bottleneck alerts, and the Hinglish
  voice loop.
- Everything is additive: turning Smart off falls straight back to Normal with **no
  behavior gaps**. The UI hides every Sling affordance (mic button, callout banner,
  "ask Sling") when off.

**Mode control:** plan-gated capability (`slingKds`, Growth+) **plus** an owner toggle.
When entitled, the owner gets a settings toggle to enable/disable Smart per restaurant;
**voice** is a further sub-toggle. Default mode is **Normal**.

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

Runs only in Smart mode with voice sub-toggle on. Browser-based (kitchen tablet/TV).

1. Cook taps the mic once (browser requires one user gesture) → opens a WS session to
   `/kds/voice`; stays listening.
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

**Release 2 — Phases B + C + D (Sling Smart KDS), built on Release 1:**
- **Phase B — Smart core:** AI Cook-Next sequencing + predictive ETA + SLA + deterministic
  bottleneck alerts, behind the Smart toggle. *Still no voice, no LLM.*
- **Phase C — Voice loop (headline):** voice gateway, Hinglish ASR/TTS, command grammar,
  callouts, `done/next` hands-free loop + push-to-talk fallback. Starts with the ASR
  feasibility spike.
- **Phase D — Sling reasoning:** wake-word NL Q&A → brain, narration, pre-prep / rush
  prediction.

The current implementation plan covers **Release 1 (Phase A) only**; Release 2 gets its
own plan once Release 1 lands.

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
