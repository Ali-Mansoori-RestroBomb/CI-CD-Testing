# Table Bill States Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the spot-map tile an honest vocabulary — Seated, Bill due, Bill asked, Bill printed — stop a settled table re-occupying itself from a customer's phone, and give staff a Clear table action for a table that never ordered.

**Architecture:** One new field, `TableSession.billPrintedAt`. The tile status stays **derived** on every poll in `getActiveOrdersByTable`, so it cannot go stale. The client reports a successful print through one new endpoint, because five of `printDispatcher`'s six routes never reach the server. `startTableSession` learns to answer "your session is over" to a phone holding a settled session that actually sold something. All of it behind `Restaurant.flags.tableBillStates`.

**Tech Stack:** Node 22 + Express + Mongoose (ESM), React 18 + Vite + Tailwind + Zustand (dashboard and customer PWA). Server tests: `node:test` + `mongodb-memory-server` for anything touching the DB, vitest for pure modules. Client tests: vitest + @testing-library/react.

**Spec:** `docs/superpowers/specs/2026-11-24-table-bill-states-design.md`

## Global Constraints

- Flag name is exactly `Restaurant.flags.tableBillStates`, `{ type: Boolean, default: false }`. Declaring it on the schema is all `set-store-flag.js` needs — it derives its allow-list from `Restaurant.schema.paths`.
- **`pending_bill` stays in the status enum and stays the flag-off value.** Do not rename it. The offline hub's bundled client and cached dashboard builds still expect it.
- New status values, spelled exactly: `seated`, `bill_due`, `bill_asked`, `bill_printed`.
- Tile colours: `seated` white tile with a dashed `#9ca3af` border; `bill_due` and `bill_asked` grey `#6b7280`; `bill_printed` violet `#8b5cf6`. Labels: `Seated`, `Bill due`, `Bill asked`, `Bill printed`.
- `POST_SETTLE_GOODBYE_WINDOW_MS` = **30 minutes** (`30 * 60 * 1000`). The spec calls it `POST_SETTLE_GOODBYE_WINDOW`; the `_MS` suffix is this plan's name for it, so use `_MS` in code.
- No emoji anywhere in UI — inline `<svg>` only.
- Every by-table session lookup matches `tableId` **or** `mergedTableIds`.
- ES modules throughout the server. API error shape is `{ error: 'message' }`.
- Server DB tests run as the existing ones document: `cd server && node --test src/controllers/<file>.test.js` (add `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod` if the download is unavailable).

## Review Focus

Five things the spec implies that no obvious happy-path test would catch. Each has its test assigned to the task that owns the code.

1. **A table with two open sessions.** The historical find-then-create race left production rows; `getActiveOrdersByTable` deliberately aggregates across all of them and picks a `primarySession`. A bill printed against the other session would be invisible. → Task 1, Step 1.
2. **Merged seating.** A bill printed on the parent table must colour every linked child tile, and the stamp endpoint must find the session via `mergedTableIds`. → Task 2, Step 1.
3. **A session whose only order was cancelled.** It derives `seated`, so Clear table owns it — and must not write payment stamps for an order that was cancelled. → Task 5, Step 1.
4. **Two phones from the same settled session calling `startTableSession` at once.** Both must get the goodbye; neither may create a session. → Task 4, Step 7.
5. **Flag off must be byte-identical to today.** Including: the stamp endpoint still writes (harmless), and no tile ever reports a new status. → Task 1, Step 1 and Task 2, Step 1.

---

### Task 1: Schema field, flag, and the derived status

**Files:**
- Modify: `server/src/models/TableSession.js` (add `billPrintedAt` beside `billRequestedAt`, line ~65)
- Modify: `server/src/models/Restaurant.js` (add `flags.tableBillStates` beside `spotMapOrdering`, line ~1267)
- Modify: `server/src/controllers/order.controller.js` (`getActiveOrdersByTable`: the `Restaurant.findById().select(...)` at line ~2705, the `TableSession.find().select(...)` at line ~2708, and the status line at ~2821)
- Test: `server/src/controllers/tableBillStates.test.js` (create)

**Interfaces:**
- Consumes: nothing.
- Produces: `TableSession.billPrintedAt` (Date, optional); `Restaurant.flags.tableBillStates` (Boolean, default false); `getActiveOrdersByTable` returns `tables[].status` ∈ `free | seated | received | preparing | ready | bill_due | bill_asked | bill_printed | pending_bill | pending_captain | takeaway`.

- [ ] **Step 1: Write the failing tests**

Create `server/src/controllers/tableBillStates.test.js`, modelled on `server/src/controllers/duplicateSessionTableMap.test.js` — same `MongoMemoryServer` `before`/`after`, same minimal mock `req`/`res`/`next`, same `seedRestaurant` / `seedTable` / `seedSession` / `seedOrder` helpers. Seed the restaurant with `flags: { tableBillStates: true }` unless a test says otherwise.

```js
describe('tile status with tableBillStates on', () => {
  it('a session with no orders is seated');                       // → 'seated'
  it('a session whose only order was cancelled is seated');       // → 'seated'
  it('a served order with no bill request is bill_due');          // → 'bill_due'
  it('billRequestedAt makes it bill_asked');                      // → 'bill_asked'
  it('billPrintedAt makes it bill_printed');                      // → 'bill_printed'
  it('billPrintedAt beats billRequestedAt');                      // → 'bill_printed'
  it('a live order beats a printed bill');                        // received + billPrintedAt → 'received'
  it('pending_approval still wins as pending_captain');           // → 'pending_captain'
  it('a printed bill on the parent colours a merged child tile'); // Review Focus 2
  it('a printed bill on the primary session shows across two open sessions on one table'); // Review Focus 1
});

describe('tile status with tableBillStates off', () => {
  it('a session with no orders is pending_bill');                 // Review Focus 5
  it('a served order with billPrintedAt set is still pending_bill');
});
```

Assert on `responseBody.tables.find((t) => String(t.tableId) === String(table._id)).status`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd server && node --test src/controllers/tableBillStates.test.js`
Expected: FAIL — every `seated` / `bill_due` / `bill_asked` / `bill_printed` assertion gets `pending_bill`.

- [ ] **Step 3: Add the two schema fields**

`TableSession.billPrintedAt: { type: Date }`, with the doc comment from spec §7.1 verbatim. `Restaurant.flags.tableBillStates: { type: Boolean, default: false }`. No migration — absent means "no bill printed", which is correct for every existing row.

- [ ] **Step 4: Widen the two projections in `getActiveOrdersByTable`**

Add `flags.tableBillStates` to the `Restaurant.findById().select(...)` list and `billPrintedAt` to the `TableSession.find().select(...)` list. Both are deliberately narrow because this endpoint is polled continuously — add only these two.

- [ ] **Step 5: Replace the status line**

At `order.controller.js:~2821`, replace `let status = activeOrder ? activeOrder.status : 'pending_bill';` with the branch from spec §7.2, reading the flag from the already-fetched restaurant. With the flag off, the single original line must run. Keep the `pending_captain` override immediately below it untouched — it runs after either branch.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd server && node --test src/controllers/tableBillStates.test.js`
Expected: PASS, all 12.

- [ ] **Step 7: Run the existing tile-status test for regressions**

Run: `cd server && node --test src/controllers/duplicateSessionTableMap.test.js`
Expected: PASS — it asserts `pending_bill` on a flag-off restaurant and must be unaffected.

- [ ] **Step 8: Commit**

```bash
git add server/src/models/TableSession.js server/src/models/Restaurant.js server/src/controllers/order.controller.js server/src/controllers/tableBillStates.test.js
git commit -m "feat(tables): derived Seated / Bill due / Bill asked / Bill printed states behind flags.tableBillStates"
```

---

### Task 2: The bill-printed endpoint

**Files:**
- Modify: `server/src/controllers/table.controller.js` (new export, place it beside `postPrintInvoice` at line ~824)
- Modify: `server/src/routes/table.routes.js` (mount after the `print-invoice` route at line ~133)
- Test: `server/src/controllers/billPrintedStamp.test.js` (create)

**Interfaces:**
- Consumes: `TableSession.billPrintedAt` (Task 1); `emitToBoards(io, rid, event, payload)` from `server/src/sockets/rooms.js`.
- Produces: `POST /:restaurantId/tables/:tableId/bill-printed` → `200 { ok: true, stamped: boolean }`; `export async function markBillPrinted(req, res, next)`.

- [ ] **Step 1: Write the failing tests**

Create `server/src/controllers/billPrintedStamp.test.js`, same harness as Task 1.

```js
describe('markBillPrinted', () => {
  it('stamps billPrintedAt on the open session and returns stamped: true');
  it('returns stamped: false and writes nothing when the table has no open session');
  it('returns stamped: false when the session payment.status is already paid'); // a reprint of a settled bill
  it('finds the session through mergedTableIds when called with a linked child table'); // Review Focus 2
  it('moves billPrintedAt forward on a second print');
  it('emits table:updated through the io passed on req.app');
  it('stamps even when flags.tableBillStates is off');            // Review Focus 5 — harmless, nothing reads it
});
```

For the emit assertion, pass a stub `io` via `req.app = { get: () => ioStub }` and record `emit` calls, the way `markBillDoneTableUpdatedEmit.test.js` does.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd server && node --test src/controllers/billPrintedStamp.test.js`
Expected: FAIL — `markBillPrinted is not a function`.

- [ ] **Step 3: Implement `markBillPrinted(req, res, next)` in `table.controller.js`**

Use `assertRestaurantMatch(req)` for the tenant check like its neighbours. One conditional update: filter `{ restaurantId, endedAt: null, $or: [{ tableId }, { mergedTableIds: tableId }], 'payment.status': { $ne: 'paid' } }`, `$set: { billPrintedAt: new Date() }`. No matched document → `200 { ok: true, stamped: false }`; matched → emit `table:updated` with `{ tableId: String(tableId) }` through `emitToBoards`, then `200 { ok: true, stamped: true }`.

Carry the comment from spec §7.3 explaining why this is a no-op rather than an error, and why the emit is not optional.

- [ ] **Step 4: Mount the route**

```js
router.post(
  '/:restaurantId/tables/:tableId/bill-printed',
  requireTableMapOrBilling,
  requireActivePlan,
  tableController.markBillPrinted
);
```

**No `requirePlanFeature('invoice')`** — spec §7.3 says why, and a comment on the mount must say so, because every neighbouring bill route has it and the omission looks like an oversight otherwise.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd server && node --test src/controllers/billPrintedStamp.test.js`
Expected: PASS, all 7.

- [ ] **Step 6: Check the route-coverage test still passes**

Run: `cd server && npx vitest run src/config/routeCoverage.test.js`
Expected: PASS. If it fails because the new path is unmapped, `moduleForPath` already routes `tables` by its first segment — do not add an exemption; make the mapping correct.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/table.controller.js server/src/routes/table.routes.js server/src/controllers/billPrintedStamp.test.js
git commit -m "feat(tables): POST /tables/:tableId/bill-printed stamps the session and nudges the boards"
```

---

### Task 3: A new round clears the printed bill

**Files:**
- Modify: `server/src/controllers/order.controller.js` — `createOrder` (the `new Order(orderData)` at line ~852) and `createManualOrder` (line ~1379)
- Test: add to `server/src/controllers/tableBillStates.test.js`

**Interfaces:**
- Consumes: `TableSession.billPrintedAt` (Task 1).
- Produces: nothing new.

- [ ] **Step 1: Write the failing test**

Add to `tableBillStates.test.js`:

```js
describe('a new round clears billPrintedAt', () => {
  it('punching an order into a session with billPrintedAt set unsets it');
  it('the tile goes back to the live order status after that punch');
});
```

Call `createManualOrder` through the same mock req/res pattern, then re-read the session and re-call `getActiveOrdersByTable`.

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/controllers/tableBillStates.test.js`
Expected: FAIL — `billPrintedAt` still set, tile still `bill_printed`.

- [ ] **Step 3: Unset `billPrintedAt` where the order is written**

In both `createOrder` and `createManualOrder`, after the order is successfully saved and when the order has a `sessionId`, clear the field with `TableSession.updateOne({ _id: sessionId }, { $unset: { billPrintedAt: 1 } })`.

**Do not put this in `upsertOpenSession`** (line ~138) even though both paths call it — that helper runs *before* the order exists, so a punch that then failed would have cleared the stamp for a bill still in the customer's hand. The design says this explicitly; leave a one-line comment saying so, because `upsertOpenSession` is the tempting place and someone will move it there.

These two are the only `new Order` / `Order.create` sites that carry a `sessionId`; the aggregator paths (`aggregator.webhook.controller.js:167`, `aggregatorSync.service.js:99`) create external orders with no session.

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/controllers/tableBillStates.test.js`
Expected: PASS, all 14.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/order.controller.js server/src/controllers/tableBillStates.test.js
git commit -m "feat(tables): a new round clears billPrintedAt so the tile returns to the kitchen signal"
```

---

### Task 4: A settled table stops re-occupying itself

**Files:**
- Modify: `server/src/controllers/public.controller.js` — `startTableSession` (line ~535)
- Test: `server/src/controllers/startTableSessionGoodbye.test.js` (create)

**Interfaces:**
- Consumes: `Restaurant.flags.tableBillStates` (Task 1).
- Produces: `POST /public/tables/start-session` accepts an optional `sessionId` in the body, and may answer `200 { started: false, closed: true, sessionId, tableId, restaurantId }`.

- [ ] **Step 1: Write the failing tests**

Create `server/src/controllers/startTableSessionGoodbye.test.js`, same harness.

```js
describe('startTableSession after a settle', () => {
  it('answers closed: true to a matching ownerToken on a settled session with orders');
  it('answers closed: true to a matching sessionId in the body');
  it('creates NO new session when it answers closed');
  it('creates a new session when the stored session ended 45 minutes ago');          // window
  it('creates a new session for a phone with neither token nor sessionId');          // a new customer
  it('creates a new session when the ended session had NO orders');                  // closeSession on a seated table
  it('creates a new session when the ended session was closed by idle_timeout');     // the cron
  it('creates a new session when flags.tableBillStates is off');
  it('still refuses with TABLE_NOT_OCCUPIED when requireTableOccupancy blocks it');  // precedence
  it('answers closed to BOTH of two concurrent calls from that session');            // Review Focus 4
});
```

The sixth and seventh are the important ones — spec §7.5 counts 328 cases they protect against 75 they fix.

- [ ] **Step 2: Run to verify they fail**

Run: `cd server && node --test src/controllers/startTableSessionGoodbye.test.js`
Expected: FAIL — every "closed" assertion gets `started: true` and a fresh session row.

- [ ] **Step 3: Add `flags` to the populate**

`startTableSession` populates `restaurantId` with `'name isSuspended settings'`. Add `flags` so the gate is readable.

- [ ] **Step 4: Implement the goodbye branch**

Insert **after** the `requireTableOccupancy` refusal and **before** the upsert. Module constant `const POST_SETTLE_GOODBYE_WINDOW_MS = 30 * 60 * 1000;`.

Guard on `flags.tableBillStates`. Find the table's most recent session (`{ restaurantId, $or: [{ tableId }, { mergedTableIds: tableId }] }`, sort `endedAt: -1`, limit 1). All four conditions from spec §7.5 must hold: `endedAt` set; `closedBy !== 'idle_timeout'`; at least one non-cancelled `Order` on it; the caller's claim matches (`verifyOwnerToken` against `ownerTokenHash`, **or** `req.body.sessionId` equals its `_id`); and `endedAt` within the window. Then respond `200 { started: false, closed: true, sessionId, tableId, restaurantId }` and return.

The order check is one `Order.exists({ sessionId, status: { $ne: 'cancelled' } })`. It runs only when the first, cheap conditions already hold, so it does not add a query to the common path.

Carry spec §7.5's "Why conditions 1 and 2 exist, in numbers" comment into the code. It is the paragraph that stops someone simplifying this back to an `endedAt` check.

- [ ] **Step 5: Run to verify they pass**

Run: `cd server && node --test src/controllers/startTableSessionGoodbye.test.js`
Expected: PASS, all 10.

- [ ] **Step 6: Run the public-controller session tests for regressions**

Run: `cd server && node --test src/controllers/duplicateSessionTableMap.test.js src/controllers/transferSession.test.js src/controllers/offline.session.test.js src/controllers/patchSessionGuest.test.js`
Expected: PASS. These are the four that exercise session creation and lookup.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/public.controller.js server/src/controllers/startTableSessionGoodbye.test.js
git commit -m "fix(tables): a settled table is no longer re-occupied by its own customers' phones"
```

---

### Task 5: Clear table writes no payment stamps

**Files:**
- Modify: `server/src/controllers/table.controller.js` — `closeSession` (line ~906, the `findOneAndUpdate` at ~915 and the `Order.updateMany` at ~931)
- Test: `server/src/controllers/closeSession.test.js` (**exists** — extend it; it already pins the payment-stamping behaviour this task is carving an exception out of, and that pin must keep passing)

**Interfaces:**
- Consumes: nothing.
- Produces: `POST /:restaurantId/tables/:tableId/close-session` behaviour change — a zero-order session closes without payment stamps. Route and signature unchanged.

- [ ] **Step 1: Write the failing tests**

Add a second `describe` to `closeSession.test.js`, reusing its existing `before`/`beforeEach` harness.

```js
describe('closeSession on a table with no orders', () => {
  it('sets endedAt and closedBy and leaves payment untouched');
  it('writes no payment stamps when the only order was cancelled');   // Review Focus 3
  it('does not mark that cancelled order paid');
});
describe('closeSession on a table with orders', () => {
  it('still stamps payment paid/manual on the session and every live order'); // unchanged
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd server && node --test src/controllers/closeSession.test.js`
Expected: FAIL on the three new cases — `payment.status` is `'paid'` on the empty session. The file's existing tests must still pass.

- [ ] **Step 3: Add the zero-order branch**

Count non-cancelled orders on the open session first. When there are none, `$set` only `endedAt` and `closedBy` and skip the `Order.updateMany` entirely. When there are some, the existing behaviour runs untouched.

The existing block carries a long comment explaining that the payment stamp exists so a closed table does not vanish from revenue reports (`settledMatch`, `orderRollup.js`). Extend it rather than replacing it: a session with nothing bought has no revenue to protect, and stamping it writes a ₹0 settled session into the books.

Everything after — the `session:closed` customer emit, the `closeQueueForBilling` import — is unchanged and must still run for both branches.

- [ ] **Step 4: Run to verify they pass**

Run: `cd server && node --test src/controllers/closeSession.test.js`
Expected: PASS — the three new cases and every pre-existing one.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/table.controller.js server/src/controllers/closeSession.test.js
git commit -m "fix(tables): clearing a table that never ordered no longer records a paid session"
```

---

### Task 6: Dashboard tile vocabulary

**Files:**
- Modify: `client/src/pages/owner/spotmap/useSpotMapData.js` (`COLORS` ~line 80, `RUNNING_STATUSES`, `SPOT_FILTERS` ~110, `spotCounts` ~117)
- Modify: `client/src/pages/owner/TableMapPage.jsx` (lines 37, 43, 83, 92, 193)
- Test: `client/src/pages/owner/spotmap/__tests__/spotStatus.test.js`, `.../spotFilters.test.js` (both exist)

**Interfaces:**
- Consumes: `tables[].status` and `tables[].sessionPaymentStatus` from Task 1's payload.
- Produces: `statusColor(status)` returns `{ key, label, dot, border, tint, text }` for every new value, plus `dashed: true` on `seated` only (Step 5); `SPOT_FILTERS` and `spotCounts` group `bill_due` / `bill_asked` / `bill_printed` under `bill`, excluding `sessionPaymentStatus === 'paid'`.

- [ ] **Step 1: Write the failing tests**

Extend the two existing files:

```js
// spotStatus.test.js
it('seated has its own label and is not "bill"');
it('bill_due reads "Bill due"');
it('bill_asked reads "Bill asked"');
it('bill_printed reads "Bill printed" and is violet');
it('pending_bill still maps to bill asked');     // flag-off path must keep working

// spotFilters.test.js
it('filterSpots("bill") keeps bill_due, bill_asked and bill_printed');
it('filterSpots("bill") drops a tile whose sessionPaymentStatus is paid');
it('spotCounts counts seated under all but not bill or running or free');
it('spotCounts excludes a paid-but-open tile from bill');
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/spotStatus.test.js src/pages/owner/spotmap/__tests__/spotFilters.test.js`
Expected: FAIL — unknown statuses fall through to `COLORS.free`.

- [ ] **Step 3: Add the new entries and groupings**

Four `COLORS` entries with the exact labels and colours from Global Constraints; keep `pending_bill` as it is. Add the three new values to the `bill` filter's `match` and to `spotCounts`, both excluding `sessionPaymentStatus === 'paid'`. `seated` joins no filter but still counts under `all`, and `isFreeSpot` must keep returning false for it.

- [ ] **Step 4: Run to verify they pass**

Run: the command from Step 2.
Expected: PASS.

- [ ] **Step 5: Render `seated` with a dashed border**

`SpotGrid.jsx` reads `spotTileView(t)` → `color.border`. The dashed edge needs a border *style*, which the colour object does not carry. Add `dashed: true` to the `seated` entry only and have the tile apply `border-dashed` when it is set — the smallest change that does not touch the other six states.

- [ ] **Step 6: Fix the TableMapPage sites**

Lines 37 (`STATUS_TONE`), 43 (label), 92 (border map) gain the four new values. **Line 83** gates the settle / "Bill done" button on `billRequested || table.status === 'pending_bill'`; with the flag on no table is ever `pending_bill`, so add `bill_due` and `bill_printed` or that button disappears from every tile. `seated` is deliberately **not** added — it gets Clear table in Task 8. Line 193's `pending_bill` condition takes the same treatment.

- [ ] **Step 7: Run the spot-map and table-map suites**

Run: `cd client && npx vitest run src/pages/owner/spotmap src/pages/owner/__tests__ --reporter=basic`
Expected: PASS, or failures identical to a clean `origin/main` run of the same command — capture that baseline first and diff failing test *names*, not counts.

- [ ] **Step 8: Commit**

```bash
git add client/src/pages/owner/spotmap client/src/pages/owner/TableMapPage.jsx
git commit -m "feat(spotmap): Seated / Bill due / Bill asked / Bill printed tiles"
```

---

### Task 7: Report the print from the dispatcher

**Files:**
- Modify: `client/src/api/spotmap.js` (add the call beside `transferTableSession`)
- Modify: `client/src/services/printDispatcher.js` (`dispatchPrint`, line ~22)
- Test: `client/src/services/__tests__/billPrintedStamp.test.js` (create)

**Interfaces:**
- Consumes: `POST /:rid/tables/:tableId/bill-printed` (Task 2).
- Produces: `export async function reportBillPrinted(restaurantId, tableId)` in `api/spotmap.js`; `dispatchPrint`'s return value is unchanged.

- [ ] **Step 1: Write the failing tests**

```js
describe('dispatchPrint reports a printed bill', () => {
  it('calls reportBillPrinted after a successful invoice print, with bill.tableId');
  it('calls reportBillPrinted for type "bill" using order.tableId');
  it('does not call it for type "kot"');
  it('does not call it when neither bill.tableId nor order.tableId is present');
  it('still resolves normally when reportBillPrinted rejects');
  it('does not call it when the print itself throws');
});
```

Mock `api/spotmap.js` and the print transports, following `src/services/__tests__/localAgentPrint.test.js` for how that file stubs the dispatcher's dependencies.

- [ ] **Step 2: Run to verify they fail**

Run: `cd client && npx vitest run src/services/__tests__/billPrintedStamp.test.js`
Expected: FAIL — nothing calls it.

- [ ] **Step 3: Implement `reportBillPrinted(restaurantId, tableId)`**

A plain `axios.post` to `/restaurants/${restaurantId}/tables/${tableId}/bill-printed`, returning the response data.

- [ ] **Step 4: Call it from `dispatchPrint` once, for every route**

`dispatchPrint` returns from eight places. Do not add the call to each. Rename the existing body to an internal function and have the exported `dispatchPrint` await it, then — on success only, when `type` is `'invoice'` or `'bill'`, and when `bill?.tableId || order?.tableId` resolves — fire `reportBillPrinted` and swallow any rejection, before returning the inner result unchanged.

Spec §7.3: a `type: 'bill'` call never carries a `bill` payload, which is why both shapes are read. Fire-and-forget, because a bill that reached the printer is not undone by a bookkeeping miss.

- [ ] **Step 5: Run to verify they pass**

Run: the command from Step 2.
Expected: PASS, all 6.

- [ ] **Step 6: Run the print-dispatcher suite**

Run: `cd client && npx vitest run src/services/__tests__ --reporter=basic`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add client/src/api/spotmap.js client/src/services/printDispatcher.js client/src/services/__tests__/billPrintedStamp.test.js
git commit -m "feat(print): report a printed bill once, covering all six print routes"
```

---

### Task 8: Clear table in the UI

**Files:**
- Modify: `client/src/api/spotmap.js` (add `clearTableSession`)
- Modify: `client/src/pages/owner/spotmap/RunningOrderSheet.jsx` (new action beside Transfer/Merge, ~line 483)
- Modify: `client/src/pages/owner/TableMapPage.jsx` (Clear table in place of settle for `seated`)
- Test: `client/src/pages/owner/spotmap/__tests__/RunningOrderSheet.test.jsx` (exists)

**Interfaces:**
- Consumes: `POST /:rid/tables/:tableId/close-session` (Task 5).
- Produces: `export async function clearTableSession(restaurantId, tableId)` in `api/spotmap.js`.

- [ ] **Step 1: Write the failing tests**

```js
describe('Clear table', () => {
  it('shows a Clear table button when the table status is seated');
  it('does NOT show it for bill_due, bill_printed or a live order');
  it('calls clearTableSession and then onClose on confirm');
  it('does not call it when the confirmation is dismissed');
  it('shows the server error and stays open when the call fails');
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd client && npx vitest run src/pages/owner/spotmap/__tests__/RunningOrderSheet.test.jsx`
Expected: FAIL — no such button.

- [ ] **Step 3: Implement `clearTableSession(restaurantId, tableId)`**

`axios.post` to `/restaurants/${restaurantId}/tables/${tableId}/close-session`.

- [ ] **Step 4: Add the action to `RunningOrderSheet`**

Rendered only when `table.status === 'seated'`. Confirm before calling — follow whatever `SpotMapPage.jsx:566` does for the delete-spot confirmation rather than inventing a second pattern. On success call `onTransferred?.()` (the sheet's existing "the board changed" callback) then `onClose()`. On failure set the sheet's existing error state. Inline `<svg>` for the icon, from `spotIcons.jsx` if a suitable one exists.

- [ ] **Step 5: Add it to `TableMapPage` for `seated`**

In place of the settle button, which Task 6 Step 6 deliberately left off `seated`.

- [ ] **Step 6: Run to verify they pass**

Run: the command from Step 2.
Expected: PASS, all 5.

- [ ] **Step 7: Commit**

```bash
git add client/src/api/spotmap.js client/src/pages/owner/spotmap/RunningOrderSheet.jsx client/src/pages/owner/TableMapPage.jsx client/src/pages/owner/spotmap/__tests__/RunningOrderSheet.test.jsx
git commit -m "feat(spotmap): Clear table on a Seated tile"
```

---

### Task 9: The PWA says goodbye instead of re-occupying

**Files:**
- Modify: `customer-pwa/src/api.js` (`startTableSession`, line ~24)
- Modify: `customer-pwa/src/layouts/CustomerSessionLayout.jsx` (the bootstrap `.then` at line ~673, and `goodbye` view)
- Modify: `customer-pwa/src/MenuPage.jsx` (line ~279)
- Test: `customer-pwa/src/layouts/__tests__/sessionClosedGoodbye.test.jsx` (create)

**Interfaces:**
- Consumes: `{ started: false, closed: true, sessionId }` from Task 4.
- Produces: `startTableSession(token, ownerToken, sessionId)` — third argument optional.

- [ ] **Step 1: Write the failing tests**

Model the harness on `customer-pwa/src/layouts/__tests__/dineInLoadFailure.test.jsx`, which already stubs `/public/tables/start-session`.

```js
describe('a settled session', () => {
  it('renders the goodbye view when start-session answers closed: true');
  it('stores no session id or owner token for a closed response');
  it('sends the stored session id in the start-session body');
  it('"Start a new order" clears stored session data and opens a session');
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd customer-pwa && npx vitest run src/layouts/__tests__/sessionClosedGoodbye.test.jsx`
Expected: FAIL.

- [ ] **Step 3: Send the stored session id**

`startTableSession(token, ownerToken = null, sessionId = null)` adds `sessionId` to the POST body when present. Needed because only one phone in a party holds the `ownerToken`; the others have the session id in `localStorage` (`loadTableSessionId`) and would otherwise still re-occupy the table.

- [ ] **Step 4: Handle `closed: true` in both callers**

`CustomerSessionLayout.jsx` passes `loadTableSessionId(rid, tableToken)` as the third argument, and on `closed: true` sets `view = 'goodbye'` — the same state the `session:closed` socket handler already sets at line ~1074 — **without** saving a session id or owner token. `MenuPage.jsx:279` gets the same two changes.

- [ ] **Step 5: Add "Start a new order" to the goodbye view**

Clears the stored session id and owner token for that restaurant+table via `orderStorage.js`, then retries `startTableSession(tableToken)` with no token and no session id. This is the escape hatch spec §7.5 requires: even if the matching logic is wrong, a customer is one tap from ordering.

- [ ] **Step 6: Run to verify they pass**

Run: the command from Step 2.
Expected: PASS, all 4.

- [ ] **Step 7: Run the PWA session suites**

Run: `cd customer-pwa && npx vitest run src/layouts/__tests__ --reporter=basic`
Expected: PASS, or identical to a clean `origin/main` baseline of the same command.

- [ ] **Step 8: Commit**

```bash
git add customer-pwa/src/api.js customer-pwa/src/layouts/CustomerSessionLayout.jsx customer-pwa/src/MenuPage.jsx customer-pwa/src/layouts/__tests__/sessionClosedGoodbye.test.jsx
git commit -m "fix(pwa): a reload after settle says goodbye instead of opening a new session"
```

---

### Task 10: CLAUDE.md and rollout note

**Files:**
- Modify: `CLAUDE.md` (a short section after "Cash envelope", matching the house style of the other feature notes)

**Interfaces:**
- Consumes: everything above.
- Produces: documentation only.

- [ ] **Step 1: Write the CLAUDE.md section**

Keep it to the things a future reader would otherwise get wrong, each in a line or two:

- Gated by `Restaurant.flags.tableBillStates`, default off. With it off, `getActiveOrdersByTable` returns `pending_bill` exactly as before.
- `pending_bill` **stays** in the vocabulary and is the flag-off value — the offline hub's bundled client expects it.
- The status is **derived on every poll**, never stored. A stored state machine was rejected; ten writers would have to maintain it.
- `TableSession.billPrintedAt` is stamped only by `POST /tables/:tableId/bill-printed`, called from inside `dispatchPrint` — five of its six routes never reach the server, so the server cannot learn about a print on its own. The endpoint deliberately has no `requirePlanFeature('invoice')`.
- Cleared where an order is written, never in `upsertOpenSession`.
- `startTableSession`'s goodbye needs **four** conditions: ended, not `idle_timeout`, had a non-cancelled order, claim matches, inside 30 minutes. The order check is the load-bearing one — three different things set `endedAt` and `closeSession` is indistinguishable from `markBillDone` in the data.
- `closeSession` writes **no** payment stamps for a zero-order session.
- Idle auto-close already exists (`startTableSessionIdleCron`, per-store `settings.tableSessionIdleTimeoutMinutes`); do not add a second sweep.
- The offline hub keeps its own copy of the derivation (`print-agent-desktop/src/hub/tableState.js:193`) and shows the old labels during an outage — a known gap.
- Rollout by exact `_id`: Sip & Kush in `restrobomb_test` → La Tinns → the rest.

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs(claude): table bill states"
```

---

## Rollout after merge

1. `cd server && node src/scripts/set-store-flag.js tableBillStates` — confirm nobody has it.
2. Sip & Kush in `restrobomb_test`, prove the flow by hand including a phone reload after settle.
3. La Tinns on prod, by exact `_id` `6ad1b330b8b52920149509a8` (the script matches names by substring).
4. Watch a week against spec §7.7's measurements.
5. The remaining spot-map stores.
