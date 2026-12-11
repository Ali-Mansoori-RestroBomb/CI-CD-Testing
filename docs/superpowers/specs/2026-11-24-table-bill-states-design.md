# Table bill states — design

**Date:** 2026-11-24
**Tickets:** #304 (Bug: Table Status Not Updating After Printing Bill Without Payment — La Tinns), plus two further defects the owner raised in the same conversation.
**Status:** design, awaiting approval.

---

## 1. Intent and why

A spot-map tile is the only thing floor staff look at. Today it tells them three
things that are not true:

1. **A printed bill is invisible.** Staff tap "Print bill (no payment)", hand the
   slip to the table, and the tile keeps saying **Making**. Nothing in the system
   records that a bill was printed, so there is no way to see which tables owe
   money. This is #304 as filed.

2. **"Bill asked" is a lie on the tiles that show it.** The tile says *Bill
   asked* for any open session with no live order — whether the customer asked
   or not. At La Tinns over 14 days, **329 sessions had no orders at all** (a QR
   scan to read the menu, then ordering from a waiter) and every one of them
   displayed "Bill asked" to the floor. That is ~23 a day, and staff cleared
   roughly 15 of them by hand.

   **Correction, 2026-11-24 (during testing).** An earlier draft of this
   section also claimed that "309 of 324 sessions that had orders never set
   `billRequestedAt`, so almost every finished table displays Bill asked". That
   inference was wrong. The 309/324 figure is real, but it describes the
   `billRequestedAt` field, not what the tile renders: a table whose orders are
   still live shows *Making*, and settle both serves its orders and ends the
   session, so such a table almost never reaches the "Bill asked" branch — and
   only when something outside the spot map (the Orders page, a kitchen screen)
   marks an order served first. The same re-measurement found 3 such orders
   against 66 live ones. The
   order-less sessions above are the real phantom-tile problem, and they are
   enough to justify `seated` on their own. See §7.2's precedence note for what
   this same measurement error nearly cost #304.

3. **A settled table re-occupies itself.** `startTableSession` upserts on
   `{ restaurantId, tableId, endedAt: null }`. Once a session is settled that
   filter matches nothing, so the next call from the customer's phone — a
   reload, a reopen from the home screen, a waking tab — **creates a brand-new
   open session**. The table flips back to occupied with zero orders. At La Tinns
   **75 sessions in 14 days** began within an hour of a paid settle on the same
   table.

The cost is measurable. Of La Tinns' 329 order-less sessions in 14 days,
**213 were closed by a person** — staff tapping a table that claims a bill was
asked for, finding nothing, and clearing it. That is roughly **15 phantom tables
cleared by hand per day**. The remaining 115 were closed by the existing idle
cron (median 16 minutes open, p90 68, max 726; 103 lasted over 20 minutes).

### Why now

#304 is filed P1 by the store that actually uses the customer app. La Tinns is
the epicentre of all three defects: across all 33 spot-map stores there were 347
order-less sessions in 14 days and **283 of them were La Tinns**. K-Town had
2,093 sessions and 3; Jalaram 2,317 and 0 — because their customers do not scan,
staff punch at the till.

### What success looks like

A staff member glancing at the board can tell, without tapping anything:
which tables are cooking, which are waiting to be served, which have eaten,
which have actually asked for a bill, which are holding a printed bill and owe
money, and which have somebody sitting there who has not ordered. And a table
they settled stays settled.

---

## 2. Goals

- A **Bill printed** tile state, set when a bill is printed for an open table
  without settling, cleared by settling or by a new round.
- A **Seated** tile state for an open session that has never had an order.
- Split today's single `pending_bill` into **Bill due** (ate, nobody asked) and
  **Bill asked** (`billRequestedAt` set).
- A settled table is not re-occupied by a phone that was part of that session.
- A **Clear table** action for a Seated table, which ends the session without
  pretending money changed hands.
- All of it behind one flag, off by default, La Tinns first.

## 3. Non-goals

- No change to settle, payment, invoicing, revenue recognition or reports.
- No new customer-facing screen. The PWA's `goodbye` view already exists
  (`CustomerSessionLayout.jsx:1074`) and is reused as-is.
- No change to KOT, kitchen display, or the course rail.
- No session-level audit trail or history of bill prints.
- **No new idle-session sweep.** One already exists —
  `startTableSessionIdleCron` (`cron.service.js:573`, every 2 minutes), gated per
  store on `settings.tableSessionIdleTimeoutMinutes`. La Tinns already has it at
  15 minutes and it closed 115 sessions in the measured fortnight. An earlier
  draft of this design proposed adding a 2-hour sweep; that was wrong and is
  dropped. If order-less sessions are judged to linger too long, the answer is
  to lower that store's existing setting, not to write new code.

## 4. Anti-goals

Things that would make this a failure even if it shipped working:

- **A tile that can go stale.** A board that is confidently wrong during service
  is worse than today's board, which is at least wrong in a way staff have
  learned to distrust. The status must stay derived, not stored-and-maintained.
- **Locking a real customer out.** If the post-settle rule ever answers "your
  session is over" to somebody who wants to order, we have broken revenue to fix
  a cosmetic bug. Every mitigation below exists for this.
- **Blocking table turnover.** A new customer who sits down and scans seconds
  after the previous bill was settled must be able to order immediately.
- **Retraining 33 stores at once.** The label `Bill asked` is read a particular
  way by every store today. Changing its meaning platform-wide in one deploy is
  not acceptable; hence the flag.

---

## 5. Constraints

- **Printing does not always reach the server.** `printDispatcher.js` has six
  routes — agent, hub, local-agent, web-bluetooth, browser-print, and direct
  bluetooth — and **only the agent route POSTs to the server**. The others build
  ESC/POS bytes in the browser (`services/escpos/bill.js`). So the server cannot
  learn that a bill was printed by watching its own print endpoints.
- Fetching bytes is not printing. `GET /tables/:id/invoice-escpos` serves raw
  bytes to the bluetooth path; stamping there would claim prints that failed.
- **`PrintJob` is not a record of truth here.** Rows TTL out after 24 hours
  (`PrintJob.js:52`) and only exist in agent mode. 13 of 35 active stores have
  `printerType: 'none'`.
- The tile status is computed fresh on every poll in `getActiveOrdersByTable`
  (`order.controller.js:2821`). Two surfaces consume it: `spotmap/useSpotMapData.js`
  (`COLORS`, `SPOT_FILTERS`, `spotCounts`) and the older `TableMapPage.jsx`
  (its own colour map and labels). Both need the new values or they fall through
  to the `free` default and render a live table as green.
- A dine-in bill covers the **session**, not one order (`sessionRoundsFor`,
  `order.controller.js:3417`). Bill-printed state therefore belongs on
  `TableSession`, not `Order`.
- Merged seating exists: `TableSession.mergedTableIds` links several tables into
  one session and one bill. Every by-table session lookup already matches
  `tableId` OR that array, and anything added here must too.
- The offline hub replays operations from a log with a fixed envelope
  (`clientOpId, opType, ref, …`; opTypes `create_order | settle | cancel |
  bill_done | transfer_session`). **That vocabulary must not be reshaped**, so
  a bill-printed stamp made while offline cannot ride the op log in this change.
- **Three different things set `TableSession.endedAt`, and two of them are
  indistinguishable in the data.** `markBillDone` (a real settle) writes
  `endedAt`, `closedBy: <staff userId>`, `payment.status: 'paid'`. `closeSession`
  — the staff "clear this table" button — writes **exactly the same stamps**
  (`table.controller.js:915`). `startTableSessionIdleCron` writes `endedAt` with
  `closedBy: 'idle_timeout'` and leaves payment alone. Any rule that keys off
  "the session ended" therefore cannot tell a settle from a clear.
- **A third copy of the status derivation exists.** `print-agent-desktop/src/hub/
  tableState.js:193` has its own `let status = activeOrder ? activeOrder.status :
  'pending_bill'`, pinned by `print-agent-desktop/test/hubTables.test.js:192`,
  and the hub serves the same dashboard bundle during an outage. See §7.9.
- **`print-invoice` carries three gates**, not one: `requireTableMapOrBilling` +
  `requireActivePlan` + `requirePlanFeature('invoice')`, and `invoice` is `false`
  on the starter and base tiers. What the new endpoint copies from that matters —
  see §7.3.
- `settings.requireTableOccupancy` is on at two stores (Mystery Eatery, Misal
  Mantra). There, `startTableSession` already refuses when
  `table.orderingEnabled !== true`, so those stores create far fewer sessions
  and the post-settle path is largely moot for them — but the code must not
  change that refusal's precedence.

---

## 6. Approaches considered

### 6.1 One session field, status stays derived — **chosen**

Add `TableSession.billPrintedAt`. Keep computing the tile status on every poll,
with a richer branch. Clear the stamp when a new order joins the session. One
new endpoint records the print, called from inside `dispatchPrint` after a
successful dispatch so every print route and call site is covered without each
one having to remember.

**Why:** it is additive, needs no migration, and cannot go stale — the status is
recomputed from facts (live orders, `billRequestedAt`, `billPrintedAt`) every
time the board polls. It matches how every other tile state already works.

**Trade-off, stated plainly:** the stamp depends on the browser reporting
success. A bill printed while the device cannot reach the server will not colour
the tile until it can. For La Tinns (agent mode, online) that is seconds. On the
offline hub it waits for the drain, because the op-log envelope is closed to new
opTypes in this change.

### 6.2 A stored session state machine — rejected

`TableSession.state: 'seated' | 'ordering' | 'bill_due' | 'bill_asked' |
'bill_printed' | 'closed'`, written at each transition; the tile reads it.

One obvious source of truth, reusable on other screens, auditable. Rejected
because roughly ten writers would have to maintain it — order punch, cancel,
void, settle, close-without-billing, transfer, merge, the idle cron, and the
offline replay — and any one that forgets makes the board lie during service.
That is the anti-goal above. A derived status cannot drift; a stored one can.

### 6.3 Derive from `PrintJob`, store nothing — rejected

"Bill printed" = a `PrintJob` with `printerKey: 'bill'` for this session. No
schema change. Rejected on the constraints above: 24-hour TTL, agent mode only,
and wrong precisely at the stores that print locally.

---

## 7. The design

### 7.1 Schema

One field on `TableSession`:

```js
/**
 * A bill was printed for this seating without taking payment — the slip is in
 * the customer's hands and the money is not in yet. Stamped by
 * POST /tables/:tableId/bill-printed after a successful print on any route
 * (the server never sees most of them — printDispatcher prints locally in five
 * of its six modes). Unset again when a new round joins the session, because
 * the table is eating again and the kitchen signal takes the tile back.
 * Settling ends the session, so this is never read on a closed one.
 */
billPrintedAt: { type: Date },
```

No migration. Absent means "no bill printed", which is correct for every
existing row.

### 7.2 Status derivation

`getActiveOrdersByTable` (`order.controller.js`, around line 2821). Today:

```js
let status = activeOrder ? activeOrder.status : 'pending_bill';
```

Becomes, **only when the flag is on** (see 7.6):

```js
const printedAt = primarySession.billPrintedAt;
// A live order outranks a printed bill ONLY if it was punched AFTER the print.
// "activeOrder ? activeOrder.status : …" is the tempting shape and it is WRONG —
// see the precedence note below.
const isNewRound = !!activeOrder && (!printedAt || new Date(activeOrder.createdAt) > new Date(printedAt));

let status =
  isNewRound                  ? activeOrder.status      // received | preparing | ready
: printedAt                   ? 'bill_printed'
: primarySession.billRequestedAt ? 'bill_asked'
: sessionOrders.length        ? 'bill_due'
:                               'seated';
```

With the flag off, the existing single line runs unchanged.

Notes for the builder:

- `pending_bill` **stays in the enum** and stays the flag-off value. `bill_due`
  and `bill_asked` are new values; do not rename `pending_bill`, because the
  offline hub's bundled client and any cached dashboard build still expect it.
- The order of the branches is the behaviour the owner chose: a NEW round takes
  the tile back to Making, and a printed bill beats "asked" because it is the
  later and more actionable fact.

  **A live order only outranks a printed bill when it was punched AFTER the
  print** (`activeOrder.createdAt > billPrintedAt`). "Any live order wins" is
  the obvious-looking rule and it does not work: measured on prod 2026-11-24,
  **96% of orders on currently-open tables sit in a live status (`received`)
  from punch right through to settle** — settle is what flips spot-map orders to
  `served`, and nothing on the spot map marks one served before then (La Tinns
  at that moment: 17 live, 0 served). Under the simpler rule `bill_printed`
  could never appear at the store that filed #304. Found by the owner in local
  testing, after an earlier measurement of mine looked at order statuses
  *after* settle — which is the one moment they are guaranteed to be `served`,
  so it proved nothing.
- `sessionOrders` already excludes cancelled orders. A session whose only order
  was cancelled therefore reads `seated`, which is right.
- `primarySession` is already computed above this line and already handles
  merged seating. Use it; do not re-query.
- The existing `billRequested` boolean on the payload stays as it is. Other
  screens read it (`TableMapPage.jsx:83`) and it must keep working.
- **Preserve the `pending_captain` override** that sits immediately below the
  line being replaced (`if (latestOrder?.status === 'pending_approval') status =
  'pending_captain'`). It is not part of this change and must still run after
  the new branch.
- `getActiveOrdersByTable`'s `Restaurant` projection is deliberately narrow and
  its `TableSession` select is explicit — both need `flags.tableBillStates` and
  `billPrintedAt` added respectively, or the branch reads `undefined` forever.
- **A paid session that is still open** derives `bill_due` under this branch.
  `payment.controller.js:437` can flip an open session to paid on an online
  payment, and `RunningOrderSheet.jsx:374` already renders that as "Settled".
  Such a table owes nothing, so it is **excluded from the Bill chip and count**
  (see §7.6) using `sessionPaymentStatus`, which is already on the payload. It
  keeps the `bill_due` tile rather than gaining a sixth state, because on prod
  today there are **zero** open-and-paid sessions and **zero** sessions with a
  gateway payment in 30 days — no store uses online payment. Revisit if one does.

### 7.3 Recording a print

**New route:** `POST /:restaurantId/tables/:tableId/bill-printed`

Mounted in `table.routes.js` beside `print-invoice`, with
`requireTableMapOrBilling` + `requireActivePlan` — **and deliberately NOT
`requirePlanFeature('invoice')`**, which `print-invoice` does carry. Recording
that a restaurant printed a bill for its own table is bookkeeping, not the
invoice feature, and gating it would break exactly the stores the constraints
single out: on a base-tier store both server bill routes are plan-gated shut, so
its only working route is `browser_print`, which makes no server call at all —
the stamp would never fire for the stores that print locally. (All 33 spot-map
stores hold `invoice` today, La Tinns included, so this is belt-and-braces
rather than a live fix.)

The handler is deliberately dumb and idempotent:

- Find the open session for this table, matching `tableId` **or**
  `mergedTableIds` (the merged-seating rule).
- No open session → `200 { ok: true, stamped: false }`. Not an error: the staff
  member did print something, we just have nothing to colour.
- `payment.status === 'paid'` → `200 { ok: true, stamped: false }`. A reprint of
  an already-settled bill must not resurrect state.
- Otherwise `$set: { billPrintedAt: now }`, **emit `table:updated` through
  `emitToBoards`** exactly as settle does (`table.controller.js:1421`, pinned by
  `markBillDoneTableUpdatedEmit.test.js`), and return
  `{ ok: true, stamped: true }`.

The emit is not optional. `SpotMapPage.jsx:346` drives the grid off
`order:new` / `order:updated` / `table:updated` / `bill:requested`, with only a
15-second visible-tab poll behind it. #304 is *"status not updating"*; a staff
member who just printed a bill and watches the tile not move for 15 seconds has
the same complaint back.

Re-printing an unpaid bill moves the timestamp forward. That is correct — the
latest slip is the one the customer holds.

**Caller:** inside `dispatchPrint` (`client/src/services/printDispatcher.js`),
after a route returns successfully, when `type` is `'invoice'` or `'bill'` and a
`tableId` can be resolved — from **`bill.tableId` or `order.tableId`**. Both are
needed: a `type: 'bill'` call never carries a `bill` payload (every such site
passes `{ restaurant, order, type: 'bill' }`), so keying only off the `bill`
payload would silently restrict this to `invoice` and miss an order-scoped bill
printed for a dine-in table. No `tableId` on either → skip the stamp silently.

Failure of this call must never fail the print — fire-and-forget with the error
swallowed, because a bill that reached the printer is not undone by a
bookkeeping miss.

Putting it in the dispatcher rather than at each call site is deliberate: there
are seven call sites today (`SettleSheet.jsx:815`, `TableMapPage.jsx:478`,
`TablesPage.jsx:317` and `:595`, `BillManagementModal.jsx:718`,
`OrdersPage.jsx:685`, `PaidTokenSheet.jsx:38`) and more will be added. One of
them — `PaidTokenSheet` — prints an already-paid order; the server guard above
is what makes that harmless, which is why the guard lives on the server and not
in a condition at the call site.

Two paths bypass `dispatchPrint` and are deliberately left alone:
`SettleSheet.handlePrintBill`'s non-session branch calls
`printOrderReceiptViaBrowser` directly (there is no session to stamp — it is a
draft from the cart), and the settle path calls `printThroughHubOnly` directly
(settle ends the session, so the field would never be read).

### 7.4 Clearing on a new round

A new order joining a session must unset `billPrintedAt`.

The single shared helper `upsertOpenSession` (`order.controller.js:138`) is
called by every dine-in punch path (`order.controller.js:667` and `:1171`, and
`public.controller.js` for customer orders). **Do not clear it there** — that
helper runs before the order is written, so a punch that then fails would have
cleared the stamp for a bill still in the customer's hand.

Clear it where the order is actually created, in the same write that attaches
`sessionId`. The builder should find every path that creates an `Order` with a
`sessionId` and add the unset; `checkNumber.service.js:13` already `$inc`s
`roundCount` on the session for later rounds and is a good guide to where those
paths are, but it is **not** itself a safe hook (it is only reached when check
numbers are in use).

Settle needs no change: it ends the session, and the field is never read on a
closed one.

### 7.5 The post-settle re-occupy fix

In `startTableSession` (`public.controller.js:535`), **before** the upsert:

- Look up the table's most recent session (`endedAt` descending, matching
  `tableId` or `mergedTableIds`).
Four conditions, all required:

1. It has `endedAt` set, **and `closedBy !== 'idle_timeout'`**.
2. **It had at least one non-cancelled order.** This is the load-bearing one.
3. The caller's claim matches it — either the provided `ownerToken` verifies
   against its `ownerTokenHash`, or the newly accepted `sessionId` body field
   equals its `_id`.
4. It ended within `POST_SETTLE_GOODBYE_WINDOW` (**30 minutes**, a module
   constant).

Then return without creating anything:

```js
res.status(200).json({ started: false, closed: true, sessionId: <that id>, tableId, restaurantId })
```

Everything else falls through to today's upsert untouched, including the
`requireTableOccupancy` refusal, which must keep running first. The populated
`restaurantId` select needs `flags` added so the gate can be read here.

**Why conditions 1 and 2 exist, in numbers.** "Has `endedAt`" is not enough,
because three things set it and two are identical in the data (§5). Over the
measured fortnight at La Tinns: **75** sessions were genuine post-settle
re-occupies, but **213** order-less sessions were ended by a person via
`closeSession` and **115** by the idle cron. All 328 of those are a customer who
scanned, is still sitting at the table, and has not ordered yet — and the idle
cron ends precisely the session whose `ownerToken` that phone is holding. An
`endedAt`-only rule would answer all of them *"Thanks for dining with us"* the
moment they came back to order: §4's anti-goal, at four times the volume of the
bug being fixed. Requiring that the session actually sold something is the only
signal that separates a settle from a clear — and a session with nothing bought
was never settled.

**Scope, stated honestly.** The PWA's `session:closed` socket handler already
calls `clearSession(...)` (`CustomerSessionLayout.jsx:1067`), which wipes the
stored session id *and* owner token — so a phone that was connected at settle
already has nothing to send and already shows goodbye today. This rule therefore
only catches phones that were backgrounded, asleep or offline when the bill was
settled. That is the population the 75 measured re-occupies came from.

Three deliberate narrowings, each guarding the "locking a real customer out"
anti-goal:

- **Per phone, not per table.** A new customer who scans the same QR has no
  matching token or session id, so they get a fresh session. Turnover is
  unaffected.
- **30-minute window.** A phone that kept a session id in `localStorage` for a
  week does not get a goodbye on its next visit; its stored session is long past
  the window, so it opens a session normally.
- **An escape hatch in the UI.** The `goodbye` view gains a **"Start a new
  order"** button that clears the stored session id and owner token for that
  restaurant+table (`orderStorage.js`) and retries `startTableSession` with no
  token. Even if the matching logic is wrong, a customer is one tap from
  ordering.

**PWA changes:**

- `api.js` `startTableSession(token, ownerToken)` gains a third argument, the
  stored session id, sent in the body. Needed because only one phone in a party
  holds the `ownerToken`; the others have the session id in `localStorage` and
  would otherwise still re-occupy the table.
- `CustomerSessionLayout.jsx` handles `closed: true` by setting
  `view = 'goodbye'` — the same state the socket handler already sets at
  line 1074 — and must **not** save a session id or owner token for it.
- `MenuPage.jsx:279` calls `startTableSession` too and needs the same handling.

**Server-side ignore for the dashboard:** none needed. Once the session is not
created, nothing occupies the table.

### 7.6 Flag and labels

One flag: **`Restaurant.flags.tableBillStates`**, default `false`.

- **Off:** `getActiveOrdersByTable` returns `pending_bill` exactly as today; the
  bill-printed endpoint still stamps (harmless, nothing reads it); the
  post-settle goodbye is **also gated off**, because it changes customer-facing
  behaviour and deserves one store's worth of proving before the rest.
- **On:** the five-state vocabulary, and the goodbye.

Tile vocabulary and colours (`spotmap/useSpotMapData.js` `COLORS`):

| status | label | colour | meaning |
|---|---|---|---|
| `free` | Free | green `#22c55e` | nobody there |
| `seated` | Seated | white tile, dashed grey border `#9ca3af` | scanned, never ordered |
| `received`/`preparing` | Making | amber `#f59e0b` | kitchen has it |
| `ready` | Ready | blue `#3b82f6` | ready to serve |
| `bill_due` | Bill due | grey `#6b7280` | ate, nobody asked yet |
| `bill_asked` | Bill asked | grey `#6b7280` + asked marker | the customer asked |
| `bill_printed` | Bill printed | violet `#8b5cf6` | slip handed over, unpaid |
| `takeaway` | Takeaway | orange `#fb923c` | unchanged |

`seated` is deliberately the quietest state on the board — somebody is sitting
there and nothing is owed. The dashed border distinguishes it from `free`
without competing for attention with the kitchen colours.

Also to update, or a live table renders green:

- `SPOT_FILTERS` — the existing **Bill** chip matches `bill_due`, `bill_asked`
  and `bill_printed`, **excluding any tile whose `sessionPaymentStatus` is
  `'paid'`** (the chip means "money owed"). Add no new chip. `Running` is
  unchanged. `seated` falls under `All` only.
- `spotCounts` — same grouping, same paid exclusion.
- `TableMapPage.jsx` — its own `STATUS_TONE` map (line 37), label function
  (line 43), border map (line 92), and the `pending_bill` condition at line 193.
- **`TableMapPage.jsx:83`** — the settle / "Bill done" button is gated on
  `billRequested || table.status === 'pending_bill'`. With the flag on, no table
  is ever `pending_bill`, so that button would vanish from every tile. It must
  be restored for `bill_due` and `bill_printed`. `seated` gets Clear table
  instead (§7.8).
- `spotStatus.test.js` and `spotFilters.test.js` assert on `pending_bill` today
  and must cover the new values.

### 7.8 Clear table

A **Seated** table has no orders and owes nothing, and staff clear roughly 15 of
them a day at La Tinns by hand. They get their own action rather than the settle
path:

- **Action:** `POST /:restaurantId/tables/:tableId/close-session` — the existing
  `closeSession` handler, already wired on `TablesPage.jsx:241`. It needs a
  **zero-order branch that writes no payment stamps**: today it unconditionally
  sets `payment.status: 'paid'`, `method: 'manual'`, `paidAt` on the session and
  every order, which exists so a closed table does not vanish from revenue
  reports. A session with nothing bought has no revenue to protect, and marking
  it paid puts a ₹0 settled session in the books. When the session has no
  non-cancelled orders, set `endedAt` and `closedBy` only.
- **Where:** a "Clear table" button on the spot action sheet for a `seated` tile,
  and on `TableMapPage` in place of the settle button for `seated`. On the spot
  map today the only route to clearing such a table is the settle sheet at ₹0;
  this replaces that.
- **Confirm first.** It ends a customer's session. `SpotMapPage.jsx:566` already
  uses `window.confirm` for the delete-spot action; follow whatever that page
  does for destructive confirmations.
- Not flag-gated separately — it rides `flags.tableBillStates`, because without
  the `seated` state there is no tile to put it on.

### 7.9 Accepted gaps

Stated so nobody treats them as oversights:

- **The offline hub shows the old labels.** `print-agent-desktop/src/hub/
  tableState.js:193` keeps its own copy of the derivation and is not moved here —
  it lives on the unmerged `offline-agent` line. During an outage a flag-on
  store's board gets `pending_bill` for every eating table. This renders
  correctly rather than falling through to green, because `pending_bill` stays
  in `COLORS` (§7.2). Moving it is a separate change against that branch.
- **A bill printed while the device cannot reach the server** does not colour the
  tile until it can. The op-log envelope is closed to new opTypes in this change
  (§5), so it cannot ride the offline drain.
- **A paid-but-open session** keeps the `bill_due` tile (§7.2). No store uses
  online payment today.
- **A dish still genuinely in the kitchen can read `bill_printed`.** This is the
  deliberate cost of the precedence rule: an order punched BEFORE the bill was
  printed does not outrank it, so a table waiting on one more dish shows the
  bill signal rather than the kitchen signal — and leaves the **Running** filter
  and `spotCounts.running` for the Bill bucket. The trade is that a printed bill
  is the more actionable fact for the floor, and the same argument already makes
  `bill_printed` beat `bill_asked`. It is invisible today precisely because
  nothing on the spot map marks an order served (so every live order predates
  every print), but it becomes live behaviour the day a served action ships.

### 7.7 Rollout

1. Merge with the flag off everywhere. Nothing changes for any store.
2. Turn it on for **Sip & Kush** in `restrobomb_test` and prove the whole flow
   there, including a phone reload after settle.
3. Turn it on for **La Tinns** on prod. They filed it, they have the volume, and
   they are the only store where the labels are wrong at scale.
4. Watch for a week. The honest measurements, given §7.5's narrowing:
   - sessions created within 30 minutes of a **settled session that had orders**
     should go to roughly zero (the 75);
   - order-less sessions closed by hand should **not** be expected to fall much —
     those are customers who scanned and never ordered, and Clear table makes
     that tap honest rather than removing it. What should change is that staff
     stop tapping tables that falsely claim a bill was asked for.
5. Then the remaining spot-map stores.

Use `set-store-flag.js`, and **by exact `_id`** — it matches store names by
substring and the test DB holds "Sip & Kush — Test Branch B".

---

## 8. What's left to the builder

- Finding every `Order` create path that attaches a `sessionId`, and clearing
  `billPrintedAt` in that write. The design names the helper that is *not* the
  right hook and why; the set of real write sites is the builder's to enumerate.
- How `dispatchPrint` resolves a `tableId` from each `bill` payload shape, and
  what it does when it cannot (answer: skip the stamp silently).
- Exact Tailwind classes for the `seated` dashed border, matching the existing
  tile components.
- Test placement, following the existing `spotmap/__tests__` and
  `server/src/controllers/*.test.js` conventions.
- Whether `getTableBill` and the settle sheet should surface `billPrintedAt`
  (e.g. "bill printed 6m ago" on the sheet). Not required by the tickets;
  the builder may leave it out.
- Confirmation UI for Clear table, following the page's existing pattern.

Already decided, so no one has to rediscover them: `flags.tableBillStates` goes
into `getActiveOrdersByTable`'s narrow `Restaurant` projection; `billPrintedAt`
into its `TableSession` select; `flags` into `startTableSession`'s populate;
`MenuPage.jsx:279` passes the stored session id the same way
`CustomerSessionLayout` does; the `pending_captain` override still runs after
the new branch.

## 9. Tests this needs

- Derivation: one case per branch, including a session whose only order was
  cancelled (`seated`), a session with a served order and no request
  (`bill_due`), one with `billRequestedAt` (`bill_asked`), one with
  `billPrintedAt` (`bill_printed`), and a live order beating a printed bill
  (`preparing`). Plus the flag-off case returning `pending_bill`.
- The endpoint: no open session, already-paid session, merged seating, and a
  second print moving the timestamp.
- Clearing: punch a new round into a session with `billPrintedAt` set and assert
  the tile goes back to Making.
- `startTableSession`: a matching owner token on a session settled 5 minutes ago
  → `closed: true` and **no new session row**; the same 45 minutes ago → a new
  session; a different phone with no token → a new session; `requireTableOccupancy`
  still refusing first.
- `startTableSession` negative cases that matter most: a session the **idle
  cron** closed 5 minutes ago, with a matching owner token → a NEW session, not
  goodbye; a session `closeSession` ended 5 minutes ago with **no orders**, with
  a matching owner token → a NEW session, not goodbye. These two are the 328
  cases above and are the tests that stop the anti-goal.
- Clear table: a zero-order session closes with **no** `payment` stamps on the
  session or any order; a session with orders still settles the old way.
- The stamp endpoint emits `table:updated`.
- PWA: `closed: true` renders `goodbye` and stores no session id; "Start a new
  order" clears storage and opens a session.
