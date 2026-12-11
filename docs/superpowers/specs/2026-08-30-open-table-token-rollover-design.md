# Open-Table Token Rollover

**Status:** approved, not built
**Date:** 2026-08-30
**Pilot:** Jalaram Kathiyawadi
**Depends on:** `2026-08-30-settlement-based-revenue-recognition-design.md` (revenue now
recognized at settlement, dated by `payment.paidAt` — this spec is the token-number
counterpart of that decision, not a continuation of its implementation)

## 1. Why this spec

Today a bill's token/order number is assigned once, at its first round, and every
later round — however late — inherits it unchanged (deliberate, fixed earlier this
session: "a bill keeps its first round's token no matter when it's settled").
Sales *reporting* now follows a different rule (settlement day, not punch day),
which means a table punched at 11:45 PM and settled at 12:10 AM shows up in the
new day's sales figures while its printed bill still carries the old day's number.

The request: close that gap by renumbering a still-open table into the new
business day's sequence **the moment the business day rolls over**, not waiting
for it to settle — covering every order type, dine-in and counter tabs alike.

## 2. What this deliberately does NOT try to fix

- **No reprinting.** A KOT already sitting in the kitchen, or a token slip already
  in a counter customer's hand, keeps the old number. Staff cross-reference by
  table, not token, for anything printed before the rollover — accepted trade-off,
  confirmed with the restaurant.
- **No fix to the separate, already-known `businessDayStart`-vs-actual-open-time
  bug** (a restaurant trading from 7:20 AM with `businessDayStart: "09:00"` gets
  duplicate token numbers across that gap) — parked in an earlier spec, unrelated
  mechanism, not touched here.

## 3. The two shapes of "still open"

A dine-in table and a counter/Flash-POS tab are tracked completely differently,
discovered during investigation — this spec's sweep has to handle both:

- **Dine-in**: a `TableSession` document (`endedAt: null`) owns the token
  (`TableSession.tokenNumber`); every round is its own `Order` sharing that
  session's `sessionId`, and inherits the token by copy, never independently.
- **Counter / Flash-POS tab**: no `TableSession` at all. The tab is a single
  `Order` document (`orderType: 'counter'`, `sessionId` unset) that later rounds
  are merged into via `addRoundToOrder` (same document, `items`/`roundSeq`
  mutated in place) — its own `tokenNumber`, minted once in `Order`'s
  `pre('save')` hook, is the only copy that exists.

## 4. Mechanism

### 4.1 New field: `tokenMintedAt`

Added to both `TableSession` and `Order`: `tokenMintedAt: { type: Date, default:
null }` — the instant the document's *current* token was assigned. Set once at
first mint (dine-in: `checkNumber.service.js`'s `finalizeFirstCheck`; counter:
`Order`'s `pre('save')` hook, alongside the existing `tokenNumber` assignment),
and updated again every time the rollover sweep reassigns a token.

This is **not** derivable from `startedAt`/`createdAt` — those never change, so
diffing against them would make the sweep re-fire on the same session every tick
forever after its first rollover. `tokenMintedAt` is the one field that actually
tracks "how current is this number," and makes the check a plain comparison: is
`businessDayKey(tokenMintedAt, tz, offset)` different from `businessDayKey(now,
tz, offset)`?

### 4.2 The sweep

A new cron (`startTokenRolloverCron`, `cron.service.js`), `setInterval`-based —
node-cron's minimum granularity is one minute, matching the existing
idle-session-close cron's cadence, close enough to "immediately" for this
purpose. Registered the same way, gated behind the same primary-worker-only
`runCrons` check `server.js` already uses for every other cron (no new
concurrency handling needed — only one process in the cluster ever runs this).

Per tick, per restaurant with at least one open table (`TableSession.distinct`
+ `Order.distinct` on open counter tabs, so idle restaurants cost nothing):

1. Compute `todayKey = businessDayKey(now, restaurant.settings.timezone,
   businessDayOffsetMinutes(restaurant))`.
2. **Dine-in**: for every `TableSession` with `endedAt: null` and
   `businessDayKey(tokenMintedAt, tz, offset) !== todayKey`, mint a fresh token
   (`getNextToken`, same function, now correctly draws from *today's*
   `DailyCounter`) and atomically `findOneAndUpdate` the session — guarded by
   `{ _id, endedAt: null }` (a session that closed between the query and the
   write is left alone) — setting `tokenNumber` and `tokenMintedAt`. Then bulk-
   update every live (`status: { $ne: 'cancelled' }`) `Order` in that session to
   the same `tokenNumber`/`tokenMintedAt`, mirroring how a later round already
   copies the session's token today.
3. **Counter tabs**: for every `Order` with `orderType: 'counter'`, no
   `sessionId`, a non-terminal `status`, `payment.status !== 'paid'`, and
   `businessDayKey(tokenMintedAt, tz, offset) !== todayKey`, mint a fresh token
   and update that one document directly (no cascade — it's the only copy).
4. For every order touched (dine-in cascade and counter, alike), re-emit
   `order:updated` using the exact 3-line idiom `startWaveFireInterval` already
   uses (`enrichOrderPayloadWithQueuePosition` → `emitToBoards` → the
   `/customer` room) — reused, not reinvented, so every already-listening
   screen (KDS, SpotMap, the pickup board) picks up the new number without a
   page reload.

Every write here is scoped by an equality guard on the field being changed
(`endedAt: null`, or an implicit "still stale" re-check via the same query),
so a slow tick that somehow overlaps the next one just finds nothing left to do
— safe to run repeatedly by construction, independent of the cluster-primary
gate already preventing it from running more than once anyway.

### 4.3 Required client fix (prerequisite, not optional)

`client/src/components/TokenDisplay.jsx` (the counter pickup board) currently
keys its live `making`/`ready` state by the **raw token value**, not the order's
own id. A renumber would orphan the old entry (nothing ever tells the board to
remove "Token 47" once the order becomes "Token 12") and could collide with an
unrelated order that already holds the new number. Fixed to key by `order._id`
before this ships — `CustomerPickupBoard.jsx` already does this correctly and is
the template.

## 5. Testing

- `tokenMintedAt` is set at first mint for both dine-in and counter, unit-level.
- A dine-in session open across a business-day boundary: sweep renumbers the
  session and every live round, skips a cancelled round, leaves an already-
  settled (closed) session alone, and is a no-op on a second consecutive tick.
- A counter tab open across the boundary: same, single-document case.
- A session that closes (settles) between the sweep's query and its write is
  not resurrected or double-processed.
- `order:updated` fires once per touched order with the new `tokenNumber`.
- `TokenDisplay.jsx` keyed by order id: an order's token changing updates the
  existing card in place rather than creating an orphan + a duplicate.
