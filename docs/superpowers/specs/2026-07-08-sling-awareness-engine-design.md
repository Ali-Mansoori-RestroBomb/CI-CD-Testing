# Sling Awareness Engine — Design (Phase 4, the neuro foundation)

**Status:** Design / brainstorming output. Precedes the implementation plan.
**Worktree:** `consultant_brain` (branch `consultant_brain`) — where all Sling work lives.
**Predecessor spec:** `docs/superpowers/specs/2026-07-07-sling-consultant-design.md` (Phases 1–3 shipped: engine core, operator toolbelt, Advisor, accountability ledger, proactive WhatsApp).

---

## 1. What this is

Sling's **north star** is a *Jarvis for every restaurant* — aware of everything happening, learns how each place actually runs, corrects them when they're doing it wrong, and helps them become the best version of themselves. In Hinglish by default. All proprietary (secret sauce).

Jarvis's real trick isn't that he talks — it's that he is **always situationally aware**, so when he speaks it's exactly right. This spec builds that awareness — **Jarvis's senses and memory**, not his mouth. It is the foundation every later surface (predictive, the floor bubble, voice, reply-to-approve) reads instead of re-deriving context.

**Goal (one line):** A per-restaurant *awareness layer* — a learned **operating profile** (who this place is, how it runs) plus a live **operating state** (what's happening right now), where the live signal is always interpreted *through* the learned profile. Silent substrate; no user-facing nudges in this phase.

## 2. Where it sits in the roadmap

Phases 1–3 shipped. This is **Phase 4**, inserted as the foundation. It does not replace pending work — it feeds it:

- **3D Predictive** (forecast → pre-drafted actions) → reads the profile + live state + history to project forward. Becomes the first capability built *on* the Awareness Engine.
- **Floor bubble** (always-on orb on Fast POS, role-aware, ops-only) → reads live state + profile.
- **Voice** (wake-name, always-listening, conversational Hinglish) → reads awareness for context.
- **3C-2 reply-to-approve** (inbound WhatsApp) → its outcomes feed the learning loop.

Nothing is dropped; the foundation goes in first so the rest is richer.

## 3. The core principle — live is meaningless without the baseline

The same live fact carries **opposite meaning** depending on the learned baseline:

> "Spot 12 open 25 min" → a lingering *diner* at Sip & Kush (a real table) — normal.
> "Spot 12 open 25 min" → a *forgotten tab* at K-Town (spots used as order-slots) — someone should close it.

K-Town and Kebabji barely have seating; they configured ~20 "spots" and use the table feature as **parallel order-slots** to juggle many concurrent stand-and-eat orders at peak. Sip & Kush uses tables as **seats**. Same feature, opposite semantics — recoverable only from behavioral data. **Interpretation-through-baseline is the intelligence.** If the engine can't tell a seat from a slot, it gives exactly-wrong advice — the failure we must avoid.

## 4. Architecture — a two-speed neuro engine, entirely on our stack

A nervous system, not a chatbot. Two clocks, so nothing slow ever sits in the hot path:

- **Fast path (reflex, <10 ms):** read live state from **Redis** (in-memory), run **statistical detectors in numpy** (z-score of *now* vs *this restaurant's* rolling baseline), update state incrementally per event. **No LLM, no network.**
- **Slow path (deliberation, offline/async):** the nightly profile computation, LLM phrasing (only when something is worth saying), embedding + pgvector similarity. Precompute so the live moment is a lookup.

| Neuro layer | Role | Tech (all in-house) |
|---|---|---|
| Senses | ingest events | Socket.IO order/spot/item stream (exists) |
| Reflex | instant reactions | Python + numpy detectors |
| Short-term memory | "what's happening now" | **Redis** (`live_state`) |
| Long-term memory | "who this restaurant is" | MongoDB (`operating_profiles`) |
| Associative memory | "feels like last Diwali" | `fastembed` → **Supabase `pgvector`** |
| Cortex | reason & phrase | Claude / GPT (existing routing) |
| Learning | outcome feedback → adapt | ledger + nightly refresh + signal-outcome store |

No new infra to buy. Redis already backs the Socket.IO cluster adapter; pgvector is a Supabase extension. The moat is our **data** (millions of order events across Indian restaurants) plus this **wiring** — kept fully in-house.

## 5. Components

Four small, well-bounded units in the Python brain (`sling-agentic-module/src/awareness/`):

### 5.1 `operating_profile` — the learned baseline (slow path)
A nightly job computes a per-restaurant fingerprint from the last **21 days** of orders (Mongo aggregation) and stores one profile document. Refreshed daily; stable between runs.

**Profile document** (`operating_profiles`, one per restaurant):
```
{
  restaurantId, computedAt, windowDays: 21,
  segment,                                  // cafe|qsr|restro|cloud_kitchen (from Restaurant)
  orderOrigin:   { pwa: 0.10, pos: 0.90 },  // fraction of orders by entry source
  container:     { table: 0.80, direct: 0.20 },  // attached to a spot vs punched direct
  spotSemantics: {
     kind: "seat" | "slot" | "mixed",
     confidence: 0.0-1.0,
     medianDwellMinutes, recycleRatePerDay, // reuse count of a spot number per day
     seatingCapacity, spotCount,            // from Restaurant settings when present
     basis: "short dwell + high recycle + few seats → slot"
  },
  serviceStyle:  { dineIn: 0.30, takeaway: 0.60, delivery: 0.10 },
  rhythm: {
     peakWindows: [{ start:"19:00", end:"21:00", share:0.40 }],
     ordersPerDayAvg, concurrencyPeak, throughputPerHourPeak,
     hourlyBaseline: [24 numbers]           // avg orders per hour → the "normal" the reflex compares against
  },
  daypartModes:  [ {daypart:"peak", spotKind:"slot"}, {daypart:"afternoon", spotKind:"seat"} ],
  summary: "High-volume counter; spots used as order-slots; peak 7-9pm; stand-and-eat dominant."
}
```

**Seat-vs-slot inference (the flagship):** deterministic classification from behavioral features — median spot dwell, spot recycle rate, seating capacity vs configured spot count, takeaway/stand ratio, concurrency. Short dwell + high recycle + few seats + high takeaway → **slot**; long steady dwell + seating≈spots + low takeaway → **seat**; ambiguous or daypart-dependent → **mixed** with `daypartModes` capturing the flip. Pure, testable, no LLM.

### 5.2 `live_state` — the current snapshot (fast path)
Subscribes to the order event stream; maintains a per-restaurant state object in **Redis**, updated incrementally per event, **interpreted through the profile**.

**Live state** (`sling:live:{restaurantId}`):
```
{
  asOf, openSpots, concurrency, concurrencyVsNormal,   // σ vs rhythm.concurrencyPeak baseline
  mode: "peak" | "normal" | "slow",                    // vs hourlyBaseline (z-score)
  spotKindNow: "seat" | "slot",                        // current daypart interpretation
  hourOrders, hourOrdersVsNormal,
  topItemHour: { name, share },
  oldestOpenSpotMinutes                                // meaning depends on spotKindNow
}
```

### 5.3 `awareness` — the read-API (one door in)
The single interface every downstream surface calls:
- `get_profile(restaurant_id)` → the baseline
- `get_live_state(restaurant_id)` → the current snapshot
- `get_awareness(restaurant_id)` → `{ profile, live }` (what most callers want)
- `interpret(restaurant_id, signal)` → a *meaning*, e.g. an open-spot-duration read through `spotKindNow` ("forgotten tab" vs "normal diner")

Downstream never re-derives context; it asks here.

### 5.4 The learning loop (the neuro core)
Sense → remember → interpret → act → **learn-from-outcome**. A `signal_outcomes` store records: what Sling observed/said, whether it was acted on (from the ledger + later 3C-2 replies), and the result. Nightly, the profile refresh incorporates recent behavior and a lightweight per-restaurant weighting of which signals actually mattered, so each restaurant's Sling **drifts to fit them**. For this phase the loop = nightly refresh + outcome capture wired in; richer weighting is a documented, additive extension (not a rebuild).

**One brain (no parallel store):** the learned profile + patterns are written **into the existing `TenantKnowledgeGraph`** (`src/agent/knowledge_graph.py`) and namespaced memory (`src/agent/memory.py`) — the operating profile becomes entities/patterns in the graph we already have. We do **not** create a separate knowledge base (e.g. an Obsidian-style markdown vault): the graph is machine-consumed and live, so a DB-backed graph beats markdown files. Everything — Ask, the bubble, voice — reads the same single brain.

## 6. Data flow
- **Nightly (slow):** orders (21 d) → `operating_profile` job → Mongo profile store.
- **Live (fast):** socket events → `live_state` updater (reads profile for meaning) → Redis snapshot.
- **Consumption:** any surface → `awareness` read-API → `{profile, live}`.
- **Learning:** outcomes → `signal_outcomes` → next nightly refresh.

## 7. Output language
**Hinglish by default** for any human-readable field (`summary`, and everything downstream). English data fields stay machine-readable; the *narration* is Hinglish unless a restaurant is configured otherwise.

## 8. Scope & non-goals (YAGNI)
**In:** the four components above, an internal read endpoint (`GET /brain/awareness/{rid}` for downstream + a debug/inspect view), the seat-vs-slot inference, live state on Redis, outcome capture.
**Out (later phases):** the floor bubble UI, voice, any user-facing nudge, festival/weather signals, staff-on-shift ingestion. This phase surfaces **nothing** to end users — it is the substrate. (A debug inspect view for us is allowed.)

## 9. Interfaces to downstream phases
- **3D Predictive** consumes `get_awareness` + history → forecasts demand/depletion, pre-drafts actions.
- **Floor bubble** consumes `live_state` + `spotKindNow` → ops-only, role-aware nudges.
- **Voice** consumes `get_awareness` → grounded answers. Activated by a **custom wake-name set in Settings** (default "Sling"; owner can rename — e.g. "Chotu") — **only that word triggers it**, **always-listening on the stationary Fast POS device** (on-device wake-word spotting — audio only leaves the device *after* the name is heard), then **conversational** ("Chotu ye dekh… ye bata"), driven from the bubble. Not push-to-talk.
  - **Voice biometric (speaker identity on the account):** each user enrolls a voiceprint; a speaker-embedding model turns speech into a vector matched via **Supabase `pgvector`** against enrolled prints to **identify who is speaking**. Identity → **role**: the same spoken command is honored or refused by the speaker's permissions (owner can "price badha do", a cook cannot). Design notes for the Voice phase: (a) biometric identifies but does **not** blindly authorize — risky writes still pass the existing confirm-gate, so a spoof can't silently execute; (b) voiceprints are **sensitive biometric data** — explicit enrollment consent + encrypted-at-rest storage + deletion on request; (c) reuses our stack (audio → speaker embedding → pgvector similarity), no new datastore.
- **3C-2 reply-to-approve** writes into `signal_outcomes` → closes the learning loop.
- **"Sling's brain" page (omni)** → a human-readable, browsable view of everything Sling knows about a restaurant — rendered from the single brain (profile + `TenantKnowledgeGraph` + memory), editable for trust ("here's what I've learned — correct me"). A surface, not a store.
- **Sales-coach hat (floor bubble, real-time):** at the counter, Sling coaches the staff to *sell* in the moment — "iske saath cold coffee suggest karo", "dessert add karo", "yeh combo offer karo" — driven by what pairs/sells (from the profile + live orders). Turns every counter person into a trained upseller **without the owner training them.** A bubble-phase capability (real-time surface); reads the awareness engine. Captured here so it's not forgotten.
- **Voice-driven Fast POS order entry (Voice + POS phase):** voice doesn't just *answer* — it *operates* the POS hands-free. Over a Bluetooth mic: "Hey Chotu, table 4 pe 149 waala onion combo add karo" → Sling resolves the item (menu/offer match on "onion combo"/₹149) + the target table, adds it to that table's order in the Fast POS, and continues conversationally ("add ho gaya, aur kuch?"). At the end it invokes the **sales-coach hat** before finalizing: "punch karu, ya ek upsell suggest karu?". Pipeline: wake-name → speech→intent → menu+table resolution → POS cart mutation (same path a tap uses) → punch/upsell. **Safety:** voice-added items must show on the POS screen (staff sees them), the final *punch* is an explicit confirm, and voice-biometric identity gates who can punch. The single most impressive capability *and* the biggest build (real-time voice → structured POS actions) — a future Voice+POS phase; captured here.
- **The new omnipresent Sling UX** → a whole new, north-star-aligned experience (the bottom-right bubble everywhere + the brain page + the floor/owner surfaces), all reading the awareness engine + single brain. Gets its **own design spec** when we reach the surface layer; listed here so it's not forgotten. This awareness-engine phase surfaces none of it — it's the substrate they'll sit on.
- **The Growth/Marketing surface** (consultant → marketing hat: offers, combos, win-backs, reels, reviews, loyalty) → reads the awareness engine + `offer_engine`/`churn`/`review_responder`. Its **one new external dependency** is a *trend feed* for reel/social ideas (our own data can't know what's viral): v1 = a weekly search-grounded LLM digest + Google Trends (rising food queries by geo), audio/formats curated weekly; the durable moat = **our own network category-velocity** (what's actually spiking in orders across our restaurants — start capturing early). Loyalty points is half product-feature (points ledger) + half Sling brain (who/when to reward). Own spec later; not needed by this phase.

## 10. Testing
- **The proof:** K-Town and Kebabji must classify as **slot**, Sip & Kush as **seat** — visibly different profiles from real data. If they don't differ, the engine is wrong.
- `operating_profile`: unit tests on synthetic order sets for each `spotSemantics.kind` branch + daypart flip.
- `live_state`: replay synthetic event sequences, assert interpreted state (mode/σ, forgotten-tab detection under slot vs seat).
- `awareness`/`interpret`: same signal → opposite meaning under seat vs slot profiles.
- Degradation: no Redis → `live_state` returns `null`, callers still get the profile; no profile yet → `interpret` stays conservative (says nothing rather than guessing).

## 11. Error handling / degradation
Every layer degrades quietly: no Mongo → no profile (callers handle null); no Redis → no live state; an unclassifiable restaurant → `spotSemantics.kind = "mixed", confidence low` and the engine **stays humble** (interprets nothing rather than guessing wrong — the cardinal sin here).

## 12. Decomposition into plans (for writing-plans)
1. **`operating_profile` + seat-vs-slot inference + read-API** — pure, testable on historical data, immediately verifiable on K-Town/Kebabji/Sip & Kush. Highest-value, most-novel, no new infra. *(Build first.)*
2. **`live_state` on Redis** + event wiring + interpretation-through-profile.
3. **Learning loop** — `signal_outcomes` capture + nightly weighting.

Each plan is independently testable and shippable.

## 13. Secret sauce
Nothing here is published. The defensibility is the proprietary data + the interpretation-through-baseline wiring + the per-restaurant learning drift. Koi paper nahi — sab in-house.
