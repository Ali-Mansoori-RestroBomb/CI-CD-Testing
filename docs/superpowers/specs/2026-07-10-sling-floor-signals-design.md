# Sling Floor-Signals Engine + External Context — Design

**Status:** Design / brainstorming output. Precedes the implementation plan.
**Worktree:** `consultant_brain` (branch synced to merged `main`).
**Builds on:** the Awareness Engine (`operating_profiles` + `compute_live_state`), the Advisor, the accountability-ledger pattern.

---

## 1. The unifying principle — one Sling, the right hat per context

Sling is **one brain, omnipresent, identical on every page** — same orb, same design everywhere. What changes is **the hat**, decided by the **running user's role × the page (surface) × time**:

| Surface | Running user | Hats it wears |
|---|---|---|
| **Floor bubble** (Fast POS) | counter / waiter / kitchen | **waiter · sales-coach · manager** — *this spec* |
| **Dashboard card + WhatsApp** | owner / manager | **consultant · auditor · CFO · marketing** — *already built (Advisor)* |
| **Brain page** | owner | all of it as memory ("what Sling has learned") — *roadmap* |

Every signal/capability is tagged `(hat, role, surface)`; the surface + caller's role decide what fires. A cook never sees a CFO nudge; the owner never sees floor minutiae. This spec builds the **floor hats' brain** (the floor-signals engine) plus a **shared external-context service** (weather + festivals) that many surfaces read.

## 2. Scope

**In this spec (buildable + testable in the brain now):**
- **Floor-Signals Engine** — computes the ranked, restraint-capped real-time things a floor person should see, role/hat-gated, reusing `compute_live_state` + `get_profile`.
- **External-Context service** — weather (API-keyed) + Indian festival calendar (curated, no external dep); feeds floor upsell/prep, and later predictive/marketing.
- **Upsell relearning loop** — suggested → reconciled against the punched order → per-pairing success rate → feeds ranking.

**Out of scope (captured as roadmap, own slices):**
- The client **orb + live feed** UI (universal design — one look for all restaurants).
- **Voice** — wake-name, STT, voice-POS order entry, and the **conversation-assist** ("AI in the waiter's ear": customer asks "marcopolo mein kya hai" → Sling narrates to the captain via earpiece — menu-RAG + TTS; carries a real privacy/consent consideration since it hears customers).
- **Customer-memory** signals (regular's usual, win-back-at-counter) — need reliable customer-ID.
- **combo/upsize/basket-completion**, **duplicate catch**.

## 3. The Floor-Signals Engine

### 3.1 Interface
`POST /brain/floor/signals` with `{ restaurant_id, role, context?: { table_id, cart_items?, discount? } }` → `{ signals: [ ...top-N ranked... ] }`.

- **Ambient signals** (no context needed) are always computed from live-state + profile + external + stats.
- **Contextual signals** (upsell, out-of-stock-catch, discount-guardrail) are computed **only when the client passes the current cart/discount** (the orb sends the in-progress Fast POS order). This is the honest cadence line: a server poll can't see a discount being typed, so those signals activate when the orb provides context.

### 3.2 The signal catalog (restraint-capped: engine returns the **top 3**, ranked by urgency × materiality)

| Signal | Type | Source | Hat/role | Context |
|---|---|---|---|---|
| `forgotten_tab` | ops | `live_state.alerts` (slot venues) | manager+floor | ambient |
| `pace` | ops | `live_state.mode` + openSpots | manager (floor if busy) | ambient |
| `rush_prep_ahead` | prep | profile rhythm + external (festival/weather) | kitchen+manager | ambient |
| `slow_hour_fill` | ops | `live_state.mode == slow` | manager | ambient |
| `staff_streak` | coach | today's upsell count (stats) | floor | ambient |
| `missed_upsell` | coach | recent orders w/o an upsell | floor | ambient |
| `upsell` | sales | 4-factor scoring (§3.3) | floor | **cart context** |
| `out_of_stock_catch` | prevent | cart item is unavailable | floor | **cart context** |
| `discount_guardrail` | margin | discount vs item margin | floor+manager | **cart context (discount)** |

**Restraint is the whole game:** never dump the catalog. Score all candidate signals (urgency × materiality × "do they already know this"), return the **top 3**, drop the rest. Each carries a one-line **Hinglish** message and an optional action.

### 3.3 The upsell — a 4-factor contextual scoring engine
Given the current cart, score every candidate menu item on four factors and suggest the best, **with its reason**:

1. **Pairs** with the cart (co-occurrence) — "iske saath ye 40× bikey"
2. **Slow mover** (low velocity) — push to *move* dead stock
3. **High margin** (recipe BOM vs price — we have it) — make profit
4. **Converts here** (`upsell_stats` — the relearning loop) — favor what actually sticks

Sweet spot = the **intersection** (slow + high-margin + pairs + converts): *"ye bhi add karwa do — slow item hai lekin margin high, aur yahan chalta hai."* Weather/festival-adjusted (baarish → hot beverages weighted up).

### 3.4 The relearning loop
1. **Log** each surfaced upsell: `{ restaurantId, pairing (base→suggested), tableId, at }` (Mongo `upsell_suggestions`).
2. **Reconcile** (batch, compute-on-read): match recent suggestions to the punched orders for that table → **hit** (suggested item present) / **miss**.
3. **Relearn**: per-(restaurant, pairing) success rate in `upsell_stats` → feeds factor 4. Sling learns *what converts at this venue* and stops nagging what doesn't. This is the concrete, valuable instance of the Awareness learning loop.

## 4. External-Context service
A shared brain service `external_context.py` — Sling's awareness of the outside world:
- `get_festival_context(date, region=None)` — a **curated multi-year Indian festival calendar** (JSON: national + major regional, incl. lunar dates that shift yearly). Fully buildable/testable, no external dep. Returns today's + upcoming festivals (+ days-away).
- `get_weather(restaurant)` — via a weather API (current + short forecast, by the restaurant's city). **API-keyed**; degrades gracefully to `None` when the key/city is absent (same pattern as the trend feed).

**Consumed by:** floor upsell (weather/festival-appropriate items), `rush_prep_ahead` ("festival kal → extra prep"), and later **predictive demand (3D)** (the festival/weather spikes we flagged as needing an external signal) + **marketing** (festival campaigns).

## 5. Data flow
- **Ambient signals:** `compute_live_state` + `get_profile` + `external_context` + `upsell_stats` → score → top-3.
- **Contextual signals:** + the client-passed cart/discount → upsell/stock/discount.
- **Relearning:** suggestions logged → reconciled against orders → stats → next scoring.

## 6. Components (files)
- `sling-agentic-module/src/orchestrator/floor_signals.py` — signal generators + `compute_floor_signals`.
- `sling-agentic-module/src/services/external_context.py` — weather + festival calendar.
- `sling-agentic-module/src/data/indian_festivals.json` — curated calendar.
- `sling-agentic-module/src/orchestrator/upsell_learning.py` — suggestion log + reconcile + stats.
- `sling-agentic-module/src/routes/floor.py` — `POST /brain/floor/signals`.
- Node: `brain.floorSignals(...)` proxy.

## 7. Constraints
- Deterministic + cheap (compute-on-read; no LLM in the hot path — message templates are Hinglish).
- **Restraint:** top-3 cap, urgency-ranked, role/hat-gated. Never noise.
- Degrade humbly: no profile / no live data / no external key → fewer signals, never wrong ones.
- Reuse `compute_live_state`, `get_profile`, menu velocity (order history), margin (recipe), `_get_db`/`_parse_rid`.

## 8. Testing
- Each signal generator is a pure function over fetched data → unit-tested (like the awareness engine).
- Upsell 4-factor scoring: synthetic menu/cart → asserts the slow+high-margin+pairs item wins.
- Relearning: log → reconcile against a synthetic order → stats update → ranking shifts.
- External context: festival calendar deterministic on a fixed date; weather degrades to None without a key.
- Role-gating: a `floor` caller never receives manager-only signals.

## 9. Decomposition into plans
1. **External-Context service** (festivals live + weather-keyed) — small, foundational, others read it.
2. **Floor-Signals Engine — ambient signals** (forgotten_tab, pace, rush_prep, slow_hour, staff_streak, missed_upsell) + route + role-gating + restraint cap.
3. **Contextual signals + the 4-factor upsell + relearning loop** (upsell, stock-catch, discount-guardrail; suggestion log → reconcile → stats).

Each is independently testable. Plan 1 or 2 is the natural start.

## 10. Roadmap (captured, not this spec)
- **Universal bubble UI** (one design for all restaurants) + the orb/live-feed client.
- **Voice**: wake-name, STT, voice-POS order entry, **conversation-assist** (AI in the waiter's ear).
- **Customer-memory** (regular's usual, win-back), **combo/upsize/basket-completion**, **duplicate catch**.
- Weather + festivals also feed **predictive (3D)** and the **marketing/growth surface**.
