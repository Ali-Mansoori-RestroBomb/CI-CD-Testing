# Service-Area Printer Routing — Design

**Status:** approved, not built
**Date:** 2026-08-19
**Pilot:** Kathiyawadi (7 printers)
**Flag:** `flags.areaPrinterRouting`, default `false`

---

## 1. Why this spec

Printer routing today answers exactly one question: *what is in this order?*
`splitKotByPrinter(items, stations)` groups lines by the station that cooks them, and
receipts go to a single hardcoded `printerKey: 'bill'`.

Kathiyawadi has seven printers and needs the other question answered too — *where did
this order come from?* Two AC halls each want the bill and the leftover KOT for their own
tables; three counters (Main, Farsan, Toy shop) each want to print their own bills. None
of that is expressible today: the table number is printed **on** a slip but never chooses
a printer, and `bill` has exactly one destination per outlet.

Of Kathiyawadi's seven printers, three fit the current model and four do not.

## 2. Goal

An order's **service area** — the hall or counter it came from — selects two printers:

1. the **bill** printer, instead of the global `bill`
2. the **fallback KOT** printer, instead of the global `kot`

Station-claimed lines are untouched. A farsan dish ordered in AC Hall 2 still prints at
the farsan station, because that is where it is cooked.

## 3. Non-goals

- **No per-area menus, pricing, reports, or staff.** This spec is about printers only.
  If areas later need their own identity, §11 describes the migration.
- **No duplicate slips.** The area printer receives the lines no station claimed, not a
  copy of the whole order. This was an explicit product decision (§4.3).
- **No change to the station model.** Stations keep claiming courses, categories, and
  dishes exactly as they do after `f6902566`.
- **No renaming of `offlineDevices[]`.** Its name will under-describe it after this
  change (§5.3); renaming touches the offline-numbering work and is deliberately deferred.

## 4. Architecture

### 4.1 The two questions, kept separate

```
order ──┬── what is in it?  ── stations ────────→ station printers   (unchanged)
        │
        └── where is it from? ── service area ──→ bill printer
                                               └→ fallback KOT printer
```

One resolver answers each. They compose: an order can hit three station printers and one
area printer, and every line lands exactly once.

### 4.2 Resolution path

| Order type | Area comes from |
|---|---|
| `dine_in` | its table's `floorOrWing` |
| `counter`, `delivery` | the POS device that punched it |
| anything unresolved | none — global `bill` / `kot` |

### 4.3 What the area printer prints

**The lines no station claimed.** Not a copy of the order.

This has a consequence that must be configured for, not assumed: **every dish that gets
cooked must belong to a station.** If Kathiyawadi's kitchen is left as "whatever falls
through", its food will print at the hall counter and never reach the cooks — silently.
The kitchen printer therefore becomes a station (`kot-kitchen`) claiming the main food
categories, and the area printer catches only the genuinely unassigned: bottled drinks,
packaged farsan, toy-shop items.

Rollout (§10) treats this as a blocking precondition, not a recommendation.

## 5. Data model deltas

### 5.1 `Restaurant.settings.serviceAreas[]` — new

```js
serviceAreas: {
  type: [{
    _id: false,
    name:           { type: String, required: true },   // matches Table.floorOrWing
    billPrinterKey: { type: String },                   // unset → global `bill`
    kotFallbackKey: { type: String },                   // unset → global `kot`
  }],
  default: undefined,
}
```

Declared at `settings.serviceAreas`, not under `settings.kitchen` — an area drives the
bill printer as much as the kitchen one, so filing it under `kitchen` would misname it.
Sanitised the same way as `stations` in `restaurant.controller.js`: names trimmed,
deduped, capped; printer keys trimmed to 40 chars and dropped when blank, so an empty
string never becomes a routing target.

### 5.2 `Table.floorOrWing` — reused, not changed

Already on the model and already returned by the table-map (`order.controller.js:2296`)
and room-service APIs. It is free text today; this spec gives it meaning without
constraining it, and an unmatched value falls through to the global keys (§8).

### 5.3 `Restaurant.offlineDevices[].areaName` — new field

```js
areaName: { type: String },   // matches a serviceAreas[].name
```

`offlineDevices[]` already describes itself as an identity registry rather than a
reservation, so it is the correct home. Two consequences:

- **Registration must move to POS boot.** Today a device registers only when it goes
  offline. The Toy shop PC has to be addressable even if it never drops offline.
- **The field name now under-describes the collection.** Left alone deliberately; see §3.

### 5.4 `Order.serviceArea` — new field

```js
serviceArea: { type: String },   // snapshotted at punch
```

Snapshotted, not looked up, for two reasons:

- Renaming an area next month must not re-route bills already printed — the same rule
  that makes `Order.items[].category` a snapshot.
- `printOrderReceipt` gets the area without a `Table` lookup on every receipt.

Declared on the schema or strict mode drops it silently, which is how `externalItemId`
was lost once already.

## 6. The resolver

New file `server/src/utils/areaPrinters.js`, pure — no I/O:

```js
/**
 * @param {object} order       needs serviceArea
 * @param {object} restaurant  needs settings.serviceAreas and flags
 * @returns {{ billKey: string, kotFallbackKey: string, areaName: string|null }}
 */
export function areaPrintersFor(order, restaurant)
```

Returns `{ billKey: 'bill', kotFallbackKey: 'kot', areaName: null }` whenever the flag is
off, the order has no area, or the area matches nothing configured.

Mirrors `stationForItem` deliberately: a small pure function, exhaustively unit-tested,
with the I/O left to its callers.

## 7. Server-side changes

### 7.1 Stamp the area at punch

`createOrder` and `createManualOrder` set `orderData.serviceArea`:

- dine-in — from the resolved `table.floorOrWing`
- counter and delivery — from the punching device's `areaName`

The device id must reach the server on every punch. `Order.offline.deviceId` exists but is
populated only on offline replay, so the POS sends a top-level `deviceId` on the punch body
for every order, online or not — deliberately not reusing the `_offline` envelope, which
means "this was replayed" and would then mean two things. Both controllers read it through
one helper so the two punch paths cannot diverge.

### 7.2 Bills

`printOrderReceipt`, `printTokenSlip`, and the invoice path call `areaPrintersFor` and
pass `printerKey: billKey`.

**All seven receipt call sites are unchanged** — `payment.controller.js` (×3),
`order.controller.js` (×3), `orderApproval.controller.js`, `roomService.controller.js`
already pass the order.

Three direct `queuePrintJob` calls keep `bill` explicitly, because they are diagnostic or
manual and have no order to resolve from: the settings test print
(`restaurant.controller.js:482`), the raw ESC/POS endpoint (`order.controller.js:2969`),
and the table controller (`table.controller.js:809`).

### 7.3 KOT

```js
splitKotByPrinter(items, stations, fallbackKey = 'kot')
```

One optional third parameter. `kot.service.js` passes `areaPrintersFor(...).kotFallbackKey`.
The default preserves every existing caller and every existing test.

## 8. Failure behaviour

A ticket is never dropped for want of configuration. Every gap degrades to the global key:

| Gap | Result |
|---|---|
| Flag off | Global `bill` / `kot` — byte-for-byte today |
| Order has no `serviceArea` | Global `bill` / `kot` |
| `floorOrWing` matches no configured area | Global `bill` / `kot` |
| Area configured with no `billPrinterKey` | Global `bill` |
| Area configured with no `kotFallbackKey` | Global `kot` |
| Device has no `areaName` | Global `bill` / `kot` |
| Area key exists but no agent owns it | Agent-side reroute to the main kitchen printer, ack marked `rerouted` (`58b10a54`) |

## 9. Dashboard changes

**Settings → Printer → Service areas** (new card, gated on the flag): one row per area
with two printer dropdowns, options from `printerRoles(stations)`. The area list is
seeded from the distinct `floorOrWing` values already on the outlet's tables, so nobody
types a name twice and nobody can typo a name that then matches nothing.

**Paired-device list:** each device gains an area picker.

## 10. Rollout

1. Ship with `flags.areaPrinterRouting` off everywhere. Off is a no-op.
2. **Precondition, blocking:** Kathiyawadi's kitchen is defined as a station claiming its
   food categories (§4.3). Verify by punching one order per category and confirming every
   line resolves to a station before the flag goes on.
3. Configure the five areas and their printers.
4. Turn the flag on for Kathiyawadi only, via `set-store-flag.js`.
5. Verify each of the seven printers with a real order from each area.

Kathiyawadi's end state:

| Printer | IP | Role |
|---|---|---|
| AC hall | 192.168.1.51 | area `AC Hall 1` — bill + KOT fallback |
| AC Hall-2 | 192.168.1.52 | area `AC Hall 2` — bill + KOT fallback |
| Kitchen | 192.168.1.53 | station `kot-kitchen` |
| Farsan | 192.168.1.54 | station `kot-farsan` |
| Toy shop | 192.168.1.55 | area `Toy shop` — bill |
| Farsan counter | 192.168.1.56 | area `Farsan counter` — bill |
| Main counter | 192.168.1.57 | area `Main counter` — bill, and the global `bill` |

All seven need static IPs or DHCP reservations. They are addressed by IP, and a reshuffle
after a power cut prints the wrong food at the wrong station without erroring.

## 11. If areas later need their own identity

Separate menus, pricing, reports, or staff per area would justify a first-class
`ServiceArea` collection. The migration from this design is contained: `serviceAreas[]`
becomes rows, `Table.floorOrWing` and `offlineDevices[].areaName` become references, and
`Order.serviceArea` stays a snapshot string for exactly the reason it is one today. Not
built now — nothing needs it.

## 12. Testing

**Unit — `areaPrinters.test.js`:** every row of §8, plus area matching and the flag gate.

**Unit — `kotRouting.test.js`:** the new `fallbackKey` parameter; default preserves today.

**Integration — punch:** an order from a table in AC Hall 1 snapshots
`serviceArea: 'AC Hall 1'`; a counter punch snapshots from the device; the field survives
the `Order` schema round-trip.

**Integration — printing:** a bill from AC Hall 1 queues with `printerKey` for `.51`;
station-claimed lines still queue to their station keys; unclaimed lines queue to the
area fallback.

**Regression:** with the flag off, bills and KOTs queue exactly as they do today. Asserted
in both states, as with `kitchenBoardV2`.

## 13. Aggregator orders

Delivery orders resolve their area from the punching device, which is right for a counter
taking phone orders. Aggregator orders (`source: swiggy | zomato`) arrive by webhook with
no device and therefore no area, so they fall through to the global `bill` and `kot`.

That is the intended behaviour, not a gap: a Swiggy order belongs to no hall and no
counter. It is written down here so it is not mistaken for a bug during the pilot.

---

Related: [`2026-05-06-print-agent-unification-design.md`](./2026-05-06-print-agent-unification-design.md),
`f6902566` (station category/dish membership), `58b10a54` (agent reroute fallback).
