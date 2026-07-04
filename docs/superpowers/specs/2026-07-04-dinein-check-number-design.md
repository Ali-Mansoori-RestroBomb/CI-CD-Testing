# Dine-in Check Numbers — one order number per table, rounds as KOTs (Approach A)

**Date:** 2026-07-04
**Status:** Approved (research + design) — pending implementation plan
**Research:** Toast/Petpooja/Square model — a dine-in table is ONE check (one number) that stays open until payment; diners order in **rounds** ("sends"/"fires"), each round fires its **own KOT** with its own ticket number, but all belong to the same check. Two distinct numbers: the **check/order number** (one per table) and the **KOT number** (one per round).

## 1. Problem

Today every punch on a table creates a separate `Order` with its **own** sequential `orderNumber` (ORD-1093, ORD-1094 …), all sharing one `TableSession`. The Orders page now merges a table's rounds into one row (display-only), showing the **first** round's number — so the visible sequence looks like it **skips** (1093, 1095, 1097 …), because each round silently consumes a sequence number.

## 2. Goal

A dine-in table = **one check number** that never skips, while **each round still fires a separate KOT** to the kitchen. Match the industry model without a risky data merge:
- Keep **one `Order` document per round** (the KDS/KOT unit — unchanged).
- Give a table's rounds **one shared check number**; subsequent rounds do **not** consume a new base sequence number, so the check sequence is contiguous.

## 3. Concept (Approach A)

- The **first** order of a dine-in session gets the next base number (e.g. `ORD-1095`). That becomes the session's **check number**.
- Every **later round** on that table gets `checkNumber = ORD-1095` and its own `orderNumber = ORD-1095-2`, `ORD-1095-3`, … (a **round suffix**). Round orders do **not** advance the base counter.
- The base sequence counter therefore advances **once per table** → the next table is `ORD-1096`, no skip.
- **Counter / delivery / room-service / internal (bogus)** orders are standalone: `checkNumber = orderNumber` (their own base number). They are never round-suffixed.

Example: Table A → `ORD-1095` (round 1) + `ORD-1095-2` (round 2); Table B → `ORD-1096`. Displayed check numbers: **1095, 1096** — contiguous.

## 4. Data model

`server/src/models/Order.js`:
```js
checkNumber: { type: String, index: true }, // the table's one bill number; = orderNumber for standalone orders
roundSeq:    { type: Number, default: 1 },  // 1 for the first round / standalone; 2,3… for later rounds
```
`server/src/models/TableSession.js`:
```js
checkNumber: { type: String, default: null }, // assigned when the session's first order is created
roundCount:  { type: Number, default: 0 },     // number of rounds punched on this session so far
```
`orderNumber` stays **unique** per order (existing partial-unique index). Round orders are `ORD-1095-2` etc. — unique, and NOT matched by the base-number regex.

## 5. Order-number assignment (`createManualOrder`, and the PWA `createOrder`)

When building an order:
1. Resolve the session (existing logic). Determine **isFirstRound**:
   - `true` when there is no open session yet, or the session has `roundCount === 0` (no prior orders), or the order is standalone (counter/delivery/room/internal).
   - `false` when joining an existing open session that already has ≥1 round.
2. **isFirstRound → base number.** Generate `orderNumber` via the existing base generator (unchanged). Set `checkNumber = orderNumber`, `roundSeq = 1`. If a session exists, set `session.checkNumber = orderNumber`, `session.roundCount = 1`.
3. **later round → suffixed number.** `roundSeq = session.roundCount + 1`; `checkNumber = session.checkNumber`; `orderNumber = `${session.checkNumber}-${roundSeq}``. Do **not** call the base generator. Increment `session.roundCount`.
4. Concurrency: two simultaneous rounds on one table could collide on `roundSeq`. Use an atomic `TableSession.findOneAndUpdate({_id}, {$inc:{roundCount:1}}, {new:true})` to reserve `roundSeq`, and on an `orderNumber` duplicate (E11000) retry with the next `roundSeq` (bounded), mirroring the existing base-generator retry.

The **base generator** must count only base-format numbers. It already matches `^ORD-\d+$` (or the current format); confirm round-suffixed numbers (`ORD-1095-2`) are **excluded** from its max computation so rounds never advance the base counter. If the current generator would mis-parse a suffixed value, filter to base-format before computing max.

## 6. Rounds still fire KOTs (unchanged)

Each round is its own `Order`, so `printOrderKOT` fires per round exactly as today — the kitchen gets each round as a separate ticket. KOT slips show the **check number + round** (e.g. `ORD-1095 · Round 2`) so the kitchen can tie a ticket back to the table's bill.

## 7. Display

- **Orders page:** already merges a session's rounds into one row (`mergeDineInBySession`). Show `checkNumber` as the row's number (not the first round's raw `orderNumber`). Drop the current `RoundsTag` "N rounds" in favor of the merged row simply reading `checkNumber` + the existing count; keep an "N rounds" hint. The other tabs/counts are unaffected.
- **Receipt / bill** (`printer.service.js` session invoice): the bill already consolidates the session's orders — label it with `checkNumber`.
- **Per-order receipt reprint / KDS:** show `checkNumber` as the primary identifier, with the round suffix available.

## 8. Edge cases & guardrails

- **Backwards compatible:** existing orders have no `checkNumber` → **fallback to `orderNumber`** everywhere it's read (`order.checkNumber || order.orderNumber`). No backfill required; historical rows render as before.
- **Standalone orders** (counter/delivery/room/internal): `checkNumber = orderNumber`, `roundSeq = 1`, never suffixed — unchanged behavior and numbering.
- **Cancellation:** a cancelled round does not renumber others; `roundCount` is not decremented (suffixes stay stable/unique). The next round continues from `roundCount + 1`.
- **Session close / new session:** a fresh session gets a fresh base check number on its first order. Re-opening a table after settle = a new check.
- **Duplicate/transfer:** table transfer keeps the order's existing `checkNumber` (it already belongs to that check); no renumber.
- **Aggregator (Swiggy/Zomato):** external orders keep their existing numbering; not round-suffixed.
- **The order-number P0 invariant holds:** base numbers remain gap-immune max+1 with E11000 retry; round suffixes are session-scoped and separately retried.

## 9. Testing

- **Server:** first round on a table → base `ORD-N`, `checkNumber = ORD-N`, `roundSeq 1`, session.checkNumber set. Second round on the same open session → `orderNumber ORD-N-2`, `checkNumber ORD-N`, `roundSeq 2`, base counter **not** advanced. A new table's first order → `ORD-(N+1)` (no skip). Counter/delivery/internal → `checkNumber === orderNumber`, never suffixed. Concurrency: two rounds reserve distinct `roundSeq` (atomic $inc). Legacy order with no `checkNumber` → reads fall back to `orderNumber`.
- **Client:** Orders page merged row shows `checkNumber`; no skipped numbers across tables; counter/delivery rows unchanged.

## 10. Out of scope

Full single-`Order`-per-table data merge (Approach B); course/seat management; per-round status pacing ("fire course"); renumbering historical orders.
