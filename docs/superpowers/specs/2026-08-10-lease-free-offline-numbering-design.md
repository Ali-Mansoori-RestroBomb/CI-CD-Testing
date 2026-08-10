# Lease-free offline numbering — design

**Date:** 2026-08-10
**Status:** approved in conversation, implementing
**Supersedes:** the `NumberLease` mechanism introduced with offline mode

## The problem

An offline device was given a reserved, contiguous block of order numbers, daily tokens
and GST invoice numbers so it could mint them without colliding with online activity.
Reserving a token block is implemented as `$inc: { counter: size }` on the **same
`DailyCounter` row live orders draw from**, so reserving 200 tokens does not set 200
aside — it advances the day by 200.

Observed on prod, 10 Aug 2026:

| Outlet | Symptom |
|---|---|
| Benne Podi | First customer of the day called `#201`; board jumped to `#414` at 1:40pm after a second lease |
| Benne Podi | Two real bills replayed as `#8` / `#9` from a lease issued 21 July and expired 22 July |
| Sip & Kush | 1,692 real orders, next `ORD` will be 6,253 — 4,560 numbers burned |
| Platform | 98 leases, **92 past `expiresAt` and still `status: 'active'`** |

Five distinct faults, all downstream of the one decision:

1. A lease spends the day's customer-facing numbers (`dispenseLeases` `$inc`s the live counter).
2. The client calls `ensureLease()` on every load with no gate of its own — the server route
   is gated by `requirePlanFeature('offlineMode')`, so this hits the 20 outlets holding that
   feature, whether or not they ever go offline.
3. Nothing ever expires a lease, and `computeNextOrderNumber` skips past every `active` one,
   so `ORD` inflates permanently.
4. `suggestLeaseSize()` — the volume-aware sizing written to fix exactly this — only applies
   when the client sends no size, and the client always sends `LEASE_SIZE = 200`. Dead code.
5. The client lease has no day awareness; `take()` just bumps a cursor, so a July block still
   mints today.

## Why the lease is not needed at all

The lease exists so a device can mint GST-safe numbers offline. Tracing what an offline
device actually puts on paper:

| Offline action | What prints | Carries a number? |
|---|---|---|
| Punch → KOT | Yes, client-side via Web Bluetooth | `Order: <orderNumber>` |
| Counter settle + print | Yes, client-side | `Bill: <orderNumber>` |
| Dine-in "Settle & print" | **Nothing** — the op queues; the invoice is built server-side at replay | — |
| "Print bill" (pre-settle) | Yes, from the cached bill | No invoice number (only assigned at settle) |

So **no offline document ever carries a leased invoice number or a leased token.** Those two
series are reserved for a scenario that does not occur. Only `orderNumber` reaches paper.

The lease-free path is also already implemented as the fallback. `createManualOrder` guards
both assignments:

```js
if (off.orderNumber) orderData.orderNumber = off.orderNumber;
if (off.tokenNumber != null) orderData.tokenNumber = off.tokenNumber;
```

Null on either → the pre-save hook assigns from the live sequence. `queueWrite` documents it:
"If the lease is exhausted, orderNumber/token come back null and the server assigns them at
replay (graceful — the order is never lost)."

This design makes that fallback the only path.

## The design

**An offline device never spends a number the online system might want.** It labels its
orders in its own namespace; the shared counters carry on as if the outage never happened.

### Device label

Each device is registered once and gets a short label — `A`, `B`, `C`, … — stored on the
restaurant. This is an **identity, not a reservation**: it never expires, reserves nothing,
and re-registering the same `deviceId` returns the same label (idempotent).

A device must already have been online to hold auth and a cached menu, so it cannot punch
offline before registering. No cold-start hole.

### Offline reference

An order punched offline gets `offline.ref` = `<label>-<n>`, where `n` is a per-device,
per-business-day counter held in IndexedDB. Examples: `A-1`, `A-2`, `B-1`.

The ref is:
- printed on the offline KOT and counter bill, so kitchen and counter match during the outage
- kept permanently on the order and shown beside the real number, so the paper slip a customer
  is holding stays findable
- searchable in the Orders page

### Numbers at replay

`orderNumber`, `tokenNumber` and `invoiceNumber` are all assigned **server-side at replay**,
from the live sequence. `placedAt` continues to be set from `clientTs`, so reports, the daily
ledger and ordering are chronologically correct.

The number itself will not be chronological — an order punched at 1:00pm that syncs at 3:00pm
takes the next free token, not the one it "would have" had. Nothing sorts by token, and the
customer is holding `A-3`, so this is accepted.

### What is deleted

- `NumberLease` model and collection
- `dispenseLeases` and `POST /offline/leases`
- `suggestLeaseSize`
- `client/src/services/offlineLease.js`
- the `NumberLease` join in `computeNextOrderNumber` — which means the 98 stale leases stop
  affecting numbering the moment this deploys, with no data migration required

## Non-goals

- **No renumbering of history.** Existing `ORD` values stay where they are and simply stop
  climbing. Renumbering issued bills touches GST records for no operational gain.
- **The business-day boundary is out of scope.** 9 Teas Virar calling `#9` twice in one
  morning is caused by `businessDayStart: "09:00"` at an outlet that trades from 7:20am. No
  lease is involved and this change does not affect it. Tracked separately.
- **Offline modifier totals stay understated.** Separate defect, separate fix.

## Compatibility

A browser still running the old bundle calls `POST /offline/leases`, which will 410. Its
`ensureLease` catch returns the existing cached lease, so it keeps its stale block until
reload — no worse than today, and it stops burning new numbers immediately.

Orders already carrying `offline.leaseId` are untouched; the field becomes vestigial.
