# KOT (Kitchen Order Ticket) Printing — Phase 1 Design

**Status:** Draft for review
**Date:** 2026-05-01
**Owner:** Server / printer subsystem
**Plan tier:** All tiers (no gating)

---

## 1. Problem

When an order is punched today, `printOrderReceipt(order, restaurant)` runs and prints a customer-style receipt — order number, items, **prices**, GST, total, "Thank you" footer — to whatever single thermal printer the restaurant has configured (`settings.printerType`). The kitchen reads this slip.

This is wrong for a kitchen:

- Kitchens don't need prices, GST, or totals.
- Item names print at standard height; hard to read across the line.
- Special instructions like "no onions" don't stand out.
- Customer bill should print at settlement (already does), not at punch.

There is no separate KOT path. `grep -i "kot\|kitchen ticket"` in `server/src` returns zero hits.

## 2. Goal (Phase 1)

Add a second slip — the **KOT** — alongside today's punch-time receipt. Same printer, same transport, but a kitchen-formatted layout: no prices, double-height item names, station tags, special-instructions in inverse text. Plus an **add-on KOT** when staff appends items to an existing order, and a manual reprint button.

Phase 1 is intentionally narrow. The following are out of scope and parked for separate specs:

- Per-station printer routing (Phase 2 KOT).
- `print-agent-desktop` multi-printer master upgrade.
- Bluetooth auto-print on punch (BT remains manual-click, matching today's bill behaviour).
- VOID KOT / MODIFY KOT for cancelled or edited items.
- Whole-restaurant offline mode (separate offline-first POS epic).

## 3. Non-goals

- Replacing or changing the existing customer receipt print on punch. Today's behaviour stays exactly as-is.
- Changing how the bill prints at settlement.
- Introducing new printer hardware, agents, or socket events. KOT rides the existing transport paths.
- Plan-gating. KOT is core POS functionality; available on all plan tiers.

## 4. Architecture

```
order punched (any channel)
   │
   ├─→ printOrderReceipt(order)         ← existing, unchanged
   └─→ printOrderKOT(order, opts)       ← NEW
            │
            ├─ buildEscPosKOT(order, restaurant, opts)   ← NEW: ESC/POS bytes
            └─ sendToPrinter(...)        ← existing helper, same path as receipt
                                            (LAN direct / relay PrintJob queue)
```

**Zero new infra.** No new printers, no new sockets, no new agents. The KOT bytes use the same `sendToPrinter()` path that `printOrderReceipt` already uses today. Two slips out of the same physical printer at order punch.

**Behaviour by transport** (mirrors today's bill behaviour):

| `settings.printerType` | Today's bill | KOT (Phase 1) |
|---|---|---|
| `lan` (direct TCP) | Auto-prints server-side at punch | Auto-prints server-side at punch (same path) |
| `relay` (`PRINT_MODE=relay`) | Queued as `PrintJob`, drained by agent | Queued as `PrintJob` with `kind: 'kot'`, drained by same agent |
| `browser` (Bluetooth Web BT) | Manual click in dashboard ("Print bill") | Manual click in dashboard ("Print KOT") — parallel button |
| `none` / unconfigured | Skip silently | Skip silently |

The agent-side `PrintJob` payload is already a base64 ESC/POS buffer; nothing in `print-agent` or `print-agent-desktop` needs changing. We just enqueue a second job.

## 5. Data model

Two changes on the existing `Order` schema. No new collections.

```js
// server/src/models/Order.js

items: [{
  // ...existing item fields...

  /**
   * When this line item was first sent to the kitchen on a KOT.
   * null  → not yet printed; will appear on next KOT (initial or add-on)
   * Date  → already printed; will not appear on future KOTs
   */
  kotPrintedAt: { type: Date, default: null },

  /** Which KOT slip this item was printed on (1 = initial, 2 = first add-on, ...). */
  kotSequence:  { type: Number, default: null },
}],

/** Audit + reprint source. Never mutated after a slip is printed. */
kotPrints: [{
  sequence:    { type: Number, required: true },
  isAddon:     { type: Boolean, default: false },
  itemSnapshot: [{
    name: String,
    quantity: Number,
    variantLabel: String,
    modifiers: [String],            // labels only
    specialInstructions: String,
    stationName: String,
  }],
  printedAt:   { type: Date, default: Date.now },
  triggeredBy: { type: String, enum: ['auto-punch', 'auto-addon', 'manual-reprint'] },
}],
```

Why this shape:

- `items[].kotPrintedAt` is the source of truth for "what's pending on the next KOT". The add-on builder filters items where this is `null`.
- `kotPrints[]` is the audit trail and the source for manual reprints. `itemSnapshot` is captured at print time so a later menu rename doesn't change what the kitchen actually saw.

**Settings flag** on `Restaurant`:

```js
settings: {
  // ...existing...
  kot: {
    enabled: { type: Boolean, default: true },
  },
}
```

Default `true`. Owners can disable in `Settings → Printer`.

## 6. Print triggers

Every existing `printOrderReceipt(order, restaurant)` call site gets a parallel `printOrderKOT(order, restaurant, opts)` call **after** the receipt call returns (so a KOT failure doesn't break the receipt path).

| Trigger | Current call site | Opts |
|---|---|---|
| Customer punches order via PWA | `server/src/controllers/order.controller.js:688` (`createOrder`) | `{ triggeredBy: 'auto-punch' }` |
| Staff punches manual / counter / Fast POS order | `server/src/controllers/order.controller.js:896` (`createManualOrder`) | `{ triggeredBy: 'auto-punch' }` |
| Pre-pay flow confirms after payment | `server/src/controllers/payment.controller.js` (after payment confirm prints receipt) | `{ triggeredBy: 'auto-punch' }` |
| Room service order approved | `server/src/controllers/roomService.controller.js:106` | `{ triggeredBy: 'auto-punch' }` |
| Aggregator order accepted (Swiggy/Zomato) | wherever current receipt fires after accept (TBD during plan, likely `aggregatorSync.service.js` post-accept hook or the dashboard accept handler) | `{ triggeredBy: 'auto-punch' }` |

**Add-on KOT trigger.** During the planning phase, locate the existing endpoint that appends items to an existing order (likely `PATCH /restaurants/:rid/orders/:id` or `PATCH /orders/:id/items` — confirm via grep). After items are appended and the order is saved, call:

```js
await printOrderKOT(order, restaurant, { triggeredBy: 'auto-addon' });
```

`printOrderKOT` detects add-on automatically: if at least one `kotPrints[]` entry exists, the next slip is `isAddon: true`. The builder filters items where `kotPrintedAt == null`, prints just those, then stamps `kotPrintedAt` and `kotSequence`.

**Skip / no-op rules:**

- `restaurant.settings.kot.enabled === false` → silent no-op (returns `{ printed: false, reason: 'disabled' }`).
- `restaurant.settings.printerType === 'none'` or no printer configured → silent no-op.
- Add-on call but zero items have `kotPrintedAt == null` → silent no-op.
- Order is voided / cancelled before any KOT printed → never print.
- Manual reprint always runs regardless of `settings.kot.enabled` (it's an explicit user action).

**Failure handling.** If `sendToPrinter()` throws (printer offline, etc.), `printOrderKOT` logs the error, **does not** stamp `kotPrintedAt`, and **does not** append to `kotPrints[]`. The order create / update path still succeeds. A subsequent retry (manual reprint or next add-on) will pick up the unprinted items. Matches today's `printOrderReceipt` behaviour, which already swallows printer errors.

## 7. Manual reprint

Extend the existing `POST /api/v1/restaurants/:rid/orders/:id/print` endpoint:

```js
// Body
{
  type: 'order' | 'bill' | 'kot',     // 'kot' is new
  kotSequence?: number,                // optional; defaults to latest
}
```

- `type: 'kot'`, no `kotSequence` → reprint the most recent `kotPrints[]` entry.
- `type: 'kot'`, with `kotSequence: N` → reprint that specific entry from `kotPrints[N-1].itemSnapshot`.
- Either way, `printOrderKOT` is called with `{ triggeredBy: 'manual-reprint', items: snapshot }`. A new `kotPrints[]` entry is appended (audit trail), but `items[].kotPrintedAt` is **not** re-stamped — reprint never resets the "what's pending" state.

The Web Bluetooth path (`printerType: 'browser'`) reuses the existing endpoint that returns raw ESC/POS bytes (`server/src/controllers/order.controller.js:1930` — "Raw ESC/POS bytes for Web Bluetooth printing from dashboard"). We extend its `?type=` query to accept `kot`.

## 8. ESC/POS template

Single template, works on 58mm and 80mm. No logos, text only.

```
================================
        ** KOT **
        ADD-ON #2                       ← only on add-on slips
================================
ORD-0142          14:32
Table 7    Token #42                    ← either or both, whichever the order has
DINE-IN                                 ← or COUNTER / DELIVERY / SWIGGY /
                                        ← ZOMATO / ROOM SERVICE
Server: Ramesh                          ← skipped if order has no staffId
--------------------------------
2x  PANEER TIKKA            [TANDOOR]   ← double-height; station tag if present
    half / non-ac
    + extra cheese
    >> NO ONIONS <<                     ← inverse text (white-on-black)

1x  BUTTER NAAN              [TANDOOR]

3x  MASALA CHAI              [BAR]
--------------------------------
Total items: 6
================================
[cut]
```

**ESC/POS commands** (helpers added to `printer.service.js` alongside existing `bufBold`, `bufAlign`, `bufLine`, `bufCut`):

```js
function bufDoubleHeight(on) {
  // ESC ! n where n bit 0x10 = double height
  return Buffer.from([0x1B, 0x21, on ? 0x10 : 0x00]);
}

function bufInverse(on) {
  // GS B n — 1 enables white-on-black, 0 disables
  return Buffer.from([0x1D, 0x42, on ? 0x01 : 0x00]);
}
```

**Channel label resolution:**

```js
function channelLabel(order) {
  if (order.source === 'swiggy') return 'SWIGGY';
  if (order.source === 'zomato') return 'ZOMATO';
  if (order.tableType === 'room') return 'ROOM SERVICE';
  if (order.orderType === 'delivery') return 'DELIVERY';
  if (order.orderType === 'counter') return 'COUNTER';
  return 'DINE-IN';
}
```

**Special-instructions extraction:**

For each item, take `item.specialInstructions` (per-line) and the order-level `order.notes` (printed once at the bottom of the items section if non-empty). Whitespace-collapse, uppercase, wrap as `>> ... <<` and emit with `bufInverse(true)` … `bufInverse(false)`.

**Station tag:** if `item.stationName` is set, append `[STATIONNAME]` right-aligned on the item-name line. In Phase 1 it's purely cosmetic — the slip still goes to the single configured printer. Phase 2 will use this to actually route per station.

## 9. Builder + service API

```js
// server/src/services/printer.service.js (additions)

/**
 * Build a KOT ESC/POS buffer.
 * - When `opts.items` is provided (manual reprint), use that snapshot.
 * - Otherwise, snapshot from order.items where kotPrintedAt == null.
 */
export function buildEscPosKOT(order, restaurant, opts) {
  // opts: { sequence: number, isAddon: boolean, items?: ItemSnapshot[] }
  // returns: Buffer
}

/**
 * Build a sample KOT for the "Test print" button in Settings.
 */
export function buildEscPosKOTSample(restaurant) {
  // returns: Buffer with two hardcoded items
}

/**
 * Print a KOT for an order.
 * - Resolves `sequence` and `isAddon` automatically from order.kotPrints history
 *   (unless `opts.items` is provided, in which case it's a reprint).
 * - On success: stamps items[].kotPrintedAt + kotSequence, appends kotPrints[].
 * - On failure: logs, leaves stamps untouched.
 */
export async function printOrderKOT(order, restaurantOrName, opts) {
  // opts: { triggeredBy: 'auto-punch' | 'auto-addon' | 'manual-reprint',
  //         items?: ItemSnapshot[] }
  // returns: { printed: boolean, sequence?: number, itemCount?: number, reason?: string }
}
```

`printOrderKOT` reuses the existing `sendToPrinter()` helper, which already chooses between direct LAN TCP and relay queue based on `PRINT_MODE`. The new function is structurally a sibling of `printOrderReceipt`.

For the Bluetooth raw-bytes endpoint, extend the controller to call `buildEscPosKOT` when `?type=kot`:

```js
// server/src/controllers/order.controller.js (existing raw-bytes endpoint)
if (type === 'kot') {
  const buf = buildEscPosKOT(order, restaurant, { /* resolve sequence */ });
  return res.type('application/octet-stream').send(buf);
}
```

## 10. Dashboard UX

**Settings → Printer**, new block:

```
┌─ Kitchen Order Tickets (KOT) ──────────────┐
│  ☑ Print KOT for the kitchen on every     │
│    order (in addition to the bill slip)   │
│                                            │
│  [ Test print KOT ]                        │
└────────────────────────────────────────────┘
```

- Toggle bound to `settings.kot.enabled` via the existing settings PATCH endpoint.
- "Test print KOT" calls `POST /restaurants/:rid/printer/test?type=kot` (extends the existing test-print endpoint to recognise `type=kot`). Server builds a sample KOT via `buildEscPosKOTSample` and routes it through the same `sendToPrinter()` path.

**Order detail / table-map / Fast POS** — alongside today's "Print bill" button, add **"Print KOT ▼"** with two options:

- *Reprint latest KOT* — calls `POST /orders/:id/print { type: 'kot' }`.
- *Reprint #N* — submenu listing `order.kotPrints[]` entries (e.g. "KOT 1 (initial)", "KOT 2 (add-on)"); calls the endpoint with `kotSequence: N`.

Files touched (confirm during plan):

- `client/src/pages/owner/SettingsPage.jsx` — toggle + test-print button.
- `client/src/pages/owner/OrdersPage.jsx` — reprint dropdown.
- `client/src/components/owner/BillManagementModal.jsx` — reprint dropdown.
- `client/src/pages/owner/TableMapPage.jsx` and `TablesPage.jsx` — reprint dropdown if they currently expose the bill button.

## 11. Edge cases (explicitly handled)

- **Item edited *before* its first KOT** (qty change, modifier swap, item replaced) → KOT 1 prints with the latest values. Trivial.
- **Item edited *after* its first KOT** → not auto-handled in Phase 1. We log a warning. Phase 2 will introduce MODIFY KOT.
- **Item cancelled / removed *after* its KOT** → no auto VOID slip in Phase 1. Staff handles verbally or hits manual reprint with a hand-marked "VOID". (Phase 2 = VOID KOT.)
- **Order voided before any KOT printed** → no slip ever fires.
- **Add-on call but no new items** → silent no-op.
- **Aggregator orders with no `tableType` / no `orderType`** → channel label falls through to source (`SWIGGY` / `ZOMATO`); table line is omitted.
- **Group orders** → one shared `Order` doc per session, so add-on logic just works as items get appended over time.
- **Printer offline at punch** → today's `printOrderReceipt` already swallows the error; KOT does the same. Order create still succeeds.
- **Reprint while printer offline** → returns 5xx from the print endpoint with a clear message; no `kotPrints[]` entry appended.

## 12. Tests

`node:test` integration tests (use `mongodb-memory-server`):

1. **`server/test/kot.builder.test.js`** — `buildEscPosKOT` produces correct bytes for: dine-in / counter / delivery / swiggy / room-service / unmapped. Add-on slip filters to only items with `kotPrintedAt == null`. Special-instructions wrap correctly. Station tag appears when present. Sample-KOT helper produces a valid buffer.
2. **`server/test/kot.print.test.js`** — `printOrderKOT` on a fresh order stamps `kotPrintedAt`, sets `kotSequence: 1`, appends a `kotPrints[]` entry with `isAddon: false`. A second call with no new items returns `{ printed: false, reason: 'no_pending_items' }`. After appending two items and calling again, it stamps only the two new items with `kotSequence: 2`, `isAddon: true`.
3. **`server/test/kot.reprint.test.js`** — manual reprint with `kotSequence: 1` rebuilds from `kotPrints[0].itemSnapshot`, appends a `triggeredBy: 'manual-reprint'` entry to `kotPrints[]`, does **not** re-stamp `items[].kotPrintedAt`.
4. **`server/test/kot.settings.test.js`** — `settings.kot.enabled === false` makes auto-fire a no-op; manual reprint still works.
5. **`server/test/kot.failure.test.js`** — when `sendToPrinter` throws, `kotPrintedAt` stays null and `kotPrints[]` stays empty; subsequent retry succeeds and stamps correctly.

E2E (Playwright) — extend an existing order-flow spec to assert a KOT `PrintJob` is queued in relay mode (printer mocked).

## 13. Rollout

- Feature default-on. Existing restaurants get `settings.kot.enabled: true` automatically (Mongoose default applies when the path is missing — no migration script needed; the field is read with a default of `true`).
- No plan-tier gating.
- No env-var feature flag — the `settings.kot.enabled` toggle is the kill switch.
- Deploy steps: server-side first, dashboard second. Server changes are backwards-compatible — old dashboards just won't show the toggle or the reprint dropdown until they're updated.
- Monitoring: `server.log` already captures `[printer]` lines. Add `[kot]` prefix for KOT-specific logs so we can grep failure rates post-deploy.

## 14. Phase 2 / future work (out of scope, listed for context)

These have their own specs (to be written when prioritised):

- **Per-station KOT routing** — `settings.kitchen.stations[].printerKey`, KOT splits per station, items without a station fall through to default printer.
- **`print-agent-desktop` multi-printer master** — extend the EXE's `config.json` to carry multiple printers keyed by `printerKey`; setup wizard discovers + assigns.
- **Bluetooth auto-print on punch** — persistent BT pairing via `navigator.bluetooth.getDevices()`, a `BluetoothPrintListener` component subscribed to a `print:job` socket event, and a one-time pairing flow in Settings.
- **VOID KOT and MODIFY KOT** — printed slips when items are cancelled or edited mid-prep, so the kitchen knows to stop or change cooking.
- **Whole-restaurant offline mode** — separate offline-first POS epic; the EXE becomes a local server, browsers hit `localhost`, sync-on-reconnect.

## 15. Open questions for plan-writing

- Confirm the exact endpoint that appends items to an existing order (likely `PATCH /restaurants/:rid/orders/:id` or similar). Grep during plan.
- Confirm how aggregator-accepted orders trigger today's `printOrderReceipt`, so the KOT call slots in at the right place.
- Check whether `settings.kitchen.stations` is populated for any existing tenants — if yes, station tags will start appearing on slips immediately, which is fine; if no, slips just won't show tags. No migration needed either way.
