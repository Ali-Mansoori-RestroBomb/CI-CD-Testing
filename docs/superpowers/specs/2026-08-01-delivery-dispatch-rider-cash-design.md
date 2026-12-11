# Delivery: dispatch split, rider collection & cash ledger, rider notifications

**Date:** 2026-08-01
**Status:** Design approved, not implemented
**Scope:** `server/`, `fleet-pwa/`, `client/`

---

## Why

Delivery works end to end today — the customer PWA takes an address, the server validates the
area and prices the run, admin assigns a rider from Orders or SpotMap, and the Fleet app shows the
rider their list. What is missing is everything that happens when money and time are involved.

Three defects, one root cause each:

1. **Assignment and dispatch are the same act.** `assignRider` sets
   `status = 'out_for_delivery'` and stamps `delivery.pickedUpAt = now`
   (`server/src/controllers/order.controller.js:2547`), while the Orders page offers the assign
   dropdown at `received`, `preparing` *or* `ready` (`client/src/pages/owner/OrdersPage.jsx:1002`).
   Naming a rider while the food is still on the pass marks the order gone, fires the customer's
   "on the way" push, and makes `actualDeliveryMinutes` measure from assignment rather than pickup.

2. **COD cash is invisible until it isn't.** `computeCashPosition`
   (`server/src/services/cashPosition.service.js`) and `buildCloseReportFields`
   (`server/src/services/drawerClose.service.js`) both derive cash from *orders carrying a cash
   tender*, not from cash physically present. The moment a COD order is settled as cash the drawer
   expects that money — even though it is in a rider's pocket, two kilometres away. Every open
   delivery run reads as a drawer shortfall at close, and there is no per-rider record at all:
   with three riders out, the owner cannot answer "who owes me what".

3. **Riders are never told anything.** The Fleet app polls every 15 s
   (`fleet-pwa/src/pages/DeliveriesPage.jsx:22`). There is no socket and no push in `fleet-pwa`.
   The app must be open and foregrounded to be useful, so in practice assignment is communicated
   by shouting across the counter.

This design fixes all three as one piece of work, because they share the same state machine.

---

## Decisions taken

| Question | Decision |
|---|---|
| Who marks a COD order paid? | The **rider**, at the door, choosing the method. Admin settle remains as a fallback. |
| How is UPI collected? | The Fleet app shows **only the company QR** from `paymentConfig`. No rider-entered UPI ID, ever. |
| How does rider cash meet the drawer? | **Cash lands on hand-over.** Expected drawer cash excludes what riders are still carrying. |
| Who dispatches? | **Either** — rider taps "Picked up", or staff taps "Send out". First one wins, and the source is recorded. |

---

## 1. Dispatch split

### State machine

```
received → preparing → ready → out_for_delivery → delivered
                         │           │
                    (assign)    (dispatch)
                  names a rider,  flips status,
                  status unchanged  starts the clock
```

**Assignment** becomes a pure naming act. `assignRider` sets `delivery.riderId`,
`delivery.riderName`, `delivery.assignedAt` and `delivery.assignedBy`, and **does not touch
`order.status`**. This is the one-line change that fixes the phantom "out for delivery".

**Dispatch** is new and is what flips `status → 'out_for_delivery'`, stamps
`delivery.dispatchedAt`, and mirrors it to `delivery.pickedUpAt` so the existing
`actualDeliveryMinutes` arithmetic in `riderDelivery.controller.js:76` becomes truthful without
being rewritten.

### Who may dispatch, and when

Dispatch requires an assigned rider. Beyond that:

- **Rider (Fleet app):** the "Picked up" button is enabled only at `status === 'ready'`. Before
  that it renders disabled with "Waiting for the kitchen". A rider cannot assert the food left
  before the kitchen says it exists.
- **Staff (Orders / SpotMap):** may dispatch from `ready` normally, and from `preparing` behind an
  explicit confirm ("Kitchen hasn't marked this ready — send it out anyway?"). That path sets
  `delivery.dispatchedEarly = true`. Blocking it outright would recreate today's pain, where staff
  hand food to a waiting rider and the system has no way to say so; recording it honestly is better
  than forbidding it.

First write wins. A second dispatch attempt on an order already `out_for_delivery` returns `409`
with the existing dispatch echoed back, so a double-tap from both surfaces is a no-op rather than a
re-stamp.

### Unassign and reassign

`PATCH /restaurants/:rid/orders/:orderId/assign-rider` accepts `{ riderId: null }` to clear, and a
different `riderId` to reassign. Allowed while `status ∈ {received, preparing, ready,
out_for_delivery}`; rejected once `delivered`. Reassigning an already-dispatched order (rider broke
down, handed the bag to a colleague) keeps `dispatchedAt` and appends to `delivery.riderHistory[]`
so the timeline survives.

Cash is unaffected by reassignment by construction: collection happens at the door, after which the
order is `delivered` and locked.

### Model changes — `Order.delivery`

```js
assignedAt:      { type: Date },
assignedBy:      { type: Schema.Types.ObjectId, ref: 'Staff' },
dispatchedAt:    { type: Date },
dispatchedBy:    { type: String, enum: ['rider', 'staff'] },
dispatchedByUser:{ type: Schema.Types.ObjectId },   // Staff or Rider id, per dispatchedBy
dispatchedEarly: { type: Boolean, default: false },
riderHistory: [{
  _id: false,
  riderId:   { type: Schema.Types.ObjectId, ref: 'Rider' },
  riderName: { type: String },
  assignedAt:{ type: Date },
  clearedAt: { type: Date },
}],
```

`pickedUpAt`, `deliveredAt` and `actualDeliveryMinutes` keep their names and meaning.

### Endpoints

| Method | Path | Auth | Notes |
|---|---|---|---|
| `PATCH` | `/restaurants/:rid/orders/:oid/assign-rider` | `requireOrdersTableMap` | Now also accepts `riderId: null`. No status change. |
| `POST` | `/restaurants/:rid/orders/:oid/dispatch` | `requireOrdersTableMap` | Body `{ force?: boolean }` for the `preparing` override. |
| `POST` | `/rider/orders/:oid/pickup` | `requireRiderAuth` | Rider's own assigned order, `status === 'ready'` only. |

Both dispatch paths funnel through one `dispatchDeliveryOrder(order, { by, userId, force })`
service so the two surfaces cannot drift. The customer "on the way" push and `order:updated` socket
emit move from `assignRider` into that service — which is the actual fix for the premature
notification.

---

## 2. Rider collection and the cash ledger

### At the door

The Fleet app's single "Mark as delivered" button becomes a short flow:

1. **Prepaid orders** (`payment.status === 'paid'` before dispatch — online gateway or settled at
   the counter) skip collection entirely. The screen shows a **PREPAID** banner and one button:
   *Delivered*.
2. **Unpaid orders** show the amount due and two methods:
   - **Cash** — rider taps, confirms the amount, done.
   - **UPI** — the app renders `paymentConfig.upiQrImageUrl`; if that is empty but
     `paymentConfig.upiId` is set, it renders a QR from the UPI intent URI client-side. The rider
     turns the phone to the customer. The rider then confirms receipt.

If **neither** `upiQrImageUrl` nor `upiId` is configured, the UPI option is **hidden** and only Cash
is offered. There is no free-text UPI field in the Fleet app and no way to substitute another
payee — that is the whole point of sourcing the QR from settings.

> **Note on UPI confirmation.** v1 trusts the rider's confirmation tap; we do not verify the UPI
> credit server-side. This matches how the counter already handles a UPI settle. Auto-verification
> would need a gateway-backed dynamic QR per order, which is a separate build and is called out
> under Out of scope.

Collection settles the order through the **existing** `settleCounterOrder` logic — the same path
already accepts `orderType: 'delivery'` (`server/src/controllers/order.controller.js`, guarded at
the `counter`/`delivery` check, covered by `settleDeliveryOrder.test.js`). The rider endpoint
extracts and reuses that core rather than forking a second settle implementation, so offers,
loyalty, rounding and e-bill behaviour stay identical.

### The ledger

New append-only collection, `RiderCashEntry`:

```js
{
  restaurantId: ObjectId,   // indexed with riderId
  riderId:      ObjectId,
  kind:         'collection' | 'handover' | 'adjustment',
  amount:       Number,     // signed: collection +, handover −, adjustment ±
  orderId:      ObjectId,   // collection only
  occurredAt:   Date,
  recordedBy:   ObjectId,   // Staff for handover/adjustment, Rider for collection
  recordedByKind:'staff' | 'rider',
  notes:        String,
  voided: { isVoided: Boolean, at: Date, by: ObjectId, reason: String },
}
```

Append-only with a void flag, matching `StockLog` and `Expense` — corrections are new rows, never
edits. **Only cash creates entries.** A UPI collection settles the order and touches the bank pool;
it never becomes a rider liability, so it writes no ledger row.

**Outstanding for a rider** = sum of non-voided `amount`. That single expression is the whole model:
collections raise it, hand-overs lower it, adjustments settle shorts and overs.

### Hand-over

Owner, manager or cashier records "Rider handed over ₹N". This is deliberately an *amount*, not a
per-order reconciliation — riders hand over a bundle of notes, not envelopes. If the amount is short
of outstanding, the remainder simply stays outstanding; the operator may close the difference with
an `adjustment` (reason required), which is what makes a short a decision someone owns rather than a
number that quietly disappears.

### Endpoints

| Method | Path | Auth | Purpose |
|---|---|---|---|
| `POST` | `/rider/orders/:oid/collect` | `requireRiderAuth` | `{ method: 'cash' \| 'upi' }` → settle + (cash) ledger entry + `delivered` |
| `GET` | `/rider/cash` | `requireRiderAuth` | The rider's own outstanding + today's collections |
| `GET` | `/rider/payment-config` | `requireRiderAuth` | `{ upiQrImageUrl, upiId, codEnabled }` — nothing else from `paymentConfig` |
| `GET` | `/restaurants/:rid/riders/cash` | `requireBilling` | All riders: outstanding, last hand-over, today's collections |
| `GET` | `/restaurants/:rid/riders/:riderId/cash-entries` | `requireBilling` | Statement, paginated |
| `POST` | `/restaurants/:rid/riders/:riderId/handover` | `requireBilling` | `{ amount, notes? }` |
| `POST` | `/restaurants/:rid/riders/:riderId/cash-adjustment` | `requireOwnerOrManager` | `{ amount, reason }` — reason required |

`/rider/payment-config` returns a deliberately narrow projection. Gateway keys and encrypted secrets
live in the same `paymentConfig` subtree and must never reach a rider token.

### Wiring the dead fields

`Rider.totalDeliveries` and `Rider.avgRating` are declared (`server/src/models/Rider.js:12-13`) and
written by nothing. Collection increments `totalDeliveries`. Review submission
(`public.controller.js:2198`, which already captures `deliveryRating.riderBehaviour`) resolves the
order's `delivery.riderId` and rolls `avgRating` — closing the loop between the rating a customer
gives and the rider who earned it.

---

## 3. Drawer and cash-position math

This is the part that must be exactly right, because it changes numbers owners already trust.

The invariant: **a rider collection is a cash sale that has not reached the drawer; a hand-over is
cash arriving at the drawer.**

### `buildCloseReportFields` (`drawerClose.service.js`)

```
expectedCash = cashSales
             − cashExpenses − withdrawals            (unchanged)
             − riderCollections(window)              (new)
             + riderHandovers(window)                (new)
```

Both new terms are windowed to `[shiftStart, shiftEnd]` on `occurredAt`, exactly as expenses
already are. The close report gains two fields, `riderCashOut` and `riderHandovers`, so the
adjustment is visible on the report rather than being an invisible correction.

### `computeCashPosition` (`cashPosition.service.js`)

`cashInHand` subtracts total outstanding rider cash. A third figure, `cashWithRiders`, is returned
alongside `cashInHand` / `cashInBank` / `float`. The Daily Report's CASH block gains one line —
**"With riders"** — beneath *Cash in hand*, shown only when non-zero, so nothing changes visually
for the many stores that do not run delivery.

Master Register picks up the same figure as a fourth column in its float-continuity panel.

### Migration

No backfill. Orders settled as cash before this ships were, in fact, reconciled by hand under the
old model; retro-creating ledger entries for them would double-count against drawers that are
already closed. The ledger starts empty and starts being right from its first collection. This is
stated on the settings toggle.

---

## 4. Rider notifications

Three transports, in descending reliability, all additive:

1. **Socket.** New `/rider` namespace in `order.socket.js`, mirroring the existing `/customer`
   namespace (`server/src/sockets/order.socket.js:220`). Riders authenticate with the same
   `rb_rider_auth` cookie/JWT the REST API uses (`RIDER_COOKIE` in `services/cookieAuth.js`) and
   join `rider:${riderId}`. Server emits
   `delivery:assigned`, `delivery:unassigned` and `delivery:cancelled`.
2. **Web Push.** New `RiderPushSubscription` model mirroring `OwnerPushSubscription`, plus
   `saveRiderPushSubscription` / `sendPushToRider` in `push.service.js`. The Fleet app registers a
   service worker and prompts on first login. This is what reaches a rider whose phone is in their
   pocket — the case the socket cannot serve.
3. **Polling stays.** The existing 15 s poll remains as the floor. Sockets drop and push
   permissions get denied; the app must still work when both fail.

The Fleet app also gains a foreground badge and sound on a new assignment, since a rider on a bike
will not be reading the screen.

---

## Admin surfaces

- **Riders page** gains a cash column per rider — outstanding, last hand-over — with a *Record
  hand-over* action and a link to the statement. This is the page an owner opens at shift end.
- **Orders page**: the assign dropdown stays available at `received`/`preparing`/`ready` (it is now
  safe, because it no longer dispatches). A *Send out* action appears once a rider is assigned. The
  existing `getNextAction` delivery branch (`OrdersPage.jsx:119`) is rewritten around dispatch.
- **SpotMap** delivery tiles show assigned-not-dispatched as a distinct state from out-for-delivery.
- **Daily Report / Master Register**: the "With riders" line described above.
- **Settings → Delivery area**: a toggle, `settings.delivery.riderCollectionEnabled`, defaulting
  **off**. Stores that do not want riders settling orders keep today's admin-settle behaviour and
  never see the ledger. Turning it on is what starts the ledger.

---

## Testing

- **Unit:** the outstanding-balance reducer over a ledger fixture (collections, hand-overs, a short
  closed by adjustment, a voided row); the dispatch guard matrix (status × actor × force).
- **Integration (MongoMemoryServer, matching `settleDeliveryOrder.test.js`):** assign leaves status
  untouched; dispatch from either surface is idempotent; rider cash collection settles the order and
  writes exactly one ledger row; a UPI collection settles and writes **none**; hand-over reduces
  outstanding; reassign preserves `dispatchedAt`.
- **Cash-math regression — the important one:** a shift containing one cash counter sale, one cash
  delivery collection and one hand-over must produce an `expectedCash` that matches a hand-computed
  figure, and a shift with **no** delivery activity must produce a byte-identical report to today's
  code. That second assertion is what protects every existing store.
- Run server tests with `MONGOMS_ARCH=arm64`, one Mongo test file at a time on this machine.

---

## Out of scope for v1

Named so they are decisions rather than oversights:

- **Failed / undeliverable states.** A run that fails after dispatch is still resolved by staff
  cancelling in admin. Proper `undelivered` handling with a return-to-store path is the natural
  follow-up and is the next thing I would build.
- **Partial COD.** Collection is for the full amount or nothing.
- **Server-verified UPI.** Requires per-order dynamic QR through a gateway.
- **Rider live location / customer map tracking.**
- **Rider payouts, incentives, per-run earnings.** The ledger deliberately tracks *company money
  the rider is holding*, not *money the company owes the rider*. Conflating the two is how these
  systems become unauditable.
- **Batching / route optimisation / auto-assign.**

---

## Build order

Each phase is independently shippable and independently valuable.

1. **Dispatch split** — model fields, `dispatchDeliveryOrder` service, both endpoints, unassign /
   reassign, admin + Fleet UI, moving the customer push to dispatch. No money touched.
2. **Rider notifications** — socket namespace, push model and service, Fleet registration. No money
   touched, and it makes phase 1 usable in a real kitchen.
3. **Collection + ledger** — `RiderCashEntry`, rider collect/UPI-QR flow, hand-over and statement
   endpoints, Riders-page cash UI. Behind `riderCollectionEnabled`, default off.
4. **Cash math** — `computeCashPosition` and `buildCloseReportFields`, Daily Report and Master
   Register lines. Ships with the regression test above and is the only phase that can move an
   existing store's numbers, so it lands last and alone.
