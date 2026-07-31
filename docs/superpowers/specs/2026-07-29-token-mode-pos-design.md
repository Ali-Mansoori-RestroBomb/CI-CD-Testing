# Flash POS — token mode for counter / no-seating stores — Design

**Date:** 2026-07-29
**Status:** Approved (design), pending implementation plan
**Naming:** the mode is **Flash POS** — the counterpart to today's table-based **Fast POS**. Both are the same surface (`SpotMapPage`); the setting picks which home it renders. Code keeps the existing `settings.fastOrderMode` field (no migration); "token" stays the word for an individual order, since `tokenNumber` is the data.

**Scope:** Fast POS (`SpotMapPage` chain) when the store runs a counter/token service — no tables, every order is a token, orders can be paid immediately or kept open as a running tab. Server: one new round-append path + two small endpoints. Mobile and desktop both in scope.

## Problem

Some stores have no seating at all — customers order at the counter, get a token, and either take the food away or stand and eat. Today Fast POS assumes a table (spot grid → spot → order → settle). The counter path exists but is thin:

- `settings.fastOrderMode` already has a `takeaway` value that removes the spot grid, but **no owner-facing UI writes it** — only a script or a direct API call can flip a store into it.
- A "pay later" counter punch creates an unpaid order whose tile goes **straight to Settle**. There is no way to add a second round to the same token, so a standing customer who orders again gets a *second token and a second bill*.
- The takeaway home is a flat tray of amber tiles: no making/ready state, no paid-vs-unpaid split, no way to name or inspect a token.

## What already exists (verified in code)

Building on these, not rebuilding them:

| Capability | Where |
|---|---|
| `settings.fastOrderMode: 'both' \| 'dine_in' \| 'takeaway'` — model + PATCH validation | `Restaurant.js:226`, `restaurant.controller.js:200` |
| Takeaway branch: no spot grid, "New order" CTA, unpaid-counter tray, order-mode SettleSheet | `SpotMapPage.jsx:516-570` |
| "Pay & punch" (→ SettleSheet → paid order) and "Punch (pay later)" (→ unpaid order) | `OrderScreen.jsx:1775-1834`, mobile twin `:2085-2153` |
| Daily `tokenNumber` on **every** order, business-day aware | `Order.js:361-372` |
| Token board (ready/making, pickup chime), a `/pos` tab behind `flags.pickupBoard` | `TokenDisplay.jsx`, `FullScreenPos.jsx:99` |
| Per-order settle with offers, split tender, loyalty, drawer, invoice, e-bill | `settleCounterOrder` (`order.controller.js:3097`) |
| Order-scoped void of one line (session lookup is conditional → works on counter orders) | `voidOrderItem` (`order.controller.js:3353`), route `restaurant.routes.js:75` |
| KOT that can print **only a subset** of items (`opts.items`) + `kotPrints[]` audit | `kot.service.js:45,165` |
| `serviceModel.mode: counter_token` — hides Table Map, token board on dashboard | `serviceModel.js`, `OwnerLayout.jsx:126` |

## Core decision: one token = one Order = one bill

A "continue" round **appends items to the same order**. The token number, the order and the bill are the same object for its whole life.

The alternative — each round its own order joined by `checkNumber` (the shape dine-in rounds use via `reserveRoundNumbering`) — was rejected: settling N orders as one bill would need a counter twin of `markBillDone` (`table.controller.js:880`, ~450 lines covering drawer, invoice, loyalty, e-bill, print). Appending keeps `settleCounterOrder` **completely unchanged**, and makes combos/offers span rounds for free because they are recomputed over the full item list.

## Server design

### 1. `services/orderItems.service.js` — extraction, no behaviour change

Round 2 must price exactly like round 1: price variants, zone/AC markup (`resolveZonePrice`), happy-hour price overrides, modifier `priceAdjust`, build-your-combo lines, and service-slot availability. That logic is ~120 lines inline inside `createManualOrder` (`order.controller.js:923-1050`).

Lift it to:

```js
buildOrderItems({ restaurant, items, zone, allowUnavailable }) -> { orderItems, subtotal, prepTimes }
```

It throws `Object.assign(new Error(msg), { status: 400 })` — the pattern `orderReconcile.service.js` already uses — instead of writing responses. `createManualOrder` calls it and behaves identically; its existing tests are the regression net.

Rationale: without this, the round path becomes a second, weaker pricing implementation that silently drifts from the punch path.

### 2. `services/orderRound.service.js` — `addRoundToOrder(order, restaurant, payload)`

1. **Guards → 409:** `orderType !== 'counter'`, `payment.status === 'paid'`, status `cancelled` / `rejected`.
2. `buildOrderItems()` for the new lines, then `deductRecipeStock(newLines, restaurantId, { orderId, referenceType: 'order' })` — the existing mutator path and an existing `StockLog.referenceType` enum value, so the stock-mutator rule holds.
3. Stamp each new line with `roundSeq: n`; append to `order.items`; bump `order.roundSeq`.
4. **Recompute over the full item list:** preset + ad-hoc charges, `roundOff`, auto-combos (`resolveOrderCombos`), then `computeSessionBill` for `subtotal` / `total` — the same recompute `voidOrderItem` and `reconcileOrder` use.
5. **Status:** if the order was already `ready` or `served`, drop it back to `received` (or `preparing` under rail mode), clear `readyAt`, and recompute `waveProgress` when rail mode is on — otherwise the kitchen never sees the new round.
6. **KOT:** `printOrderKOT(order, restaurant, { triggeredBy: 'auto-punch', items: newRoundSnapshot })` — prints only the new round; `kotPrints[]` keeps the audit trail.
7. **Token slip** for the round (see Printing).
8. Emit `order:updated` so KDS and the Flash home move live.

### 3. Routes (`restaurant.routes.js`, beside the existing void/decrement pair, same `requireTableMapOrBilling` + `requireActivePlan` gate)

- `POST /restaurants/:rid/orders/:orderId/round` — add a round.
- `PATCH /restaurants/:rid/orders/:orderId/customer` — `{ customerName, customerPhone }`, **unpaid orders only**. Needed for the token label; nothing today can name an order between punch and settle.
- Voiding a line on an open token needs **no new endpoint** — the existing `POST /orders/:orderId/items/:itemId/cancel` already works on counter orders.

### 4. Printing

New `buildEscPosTokenSlip(order, restaurant, { items })` in `printer.service.js` + a `printTokenSlip()` wrapper queued with `printerKey: 'bill'`:

- **Continue punch** (round 1 and every later round) → token slip: large token number, that round's items, running total, `PAY AT COUNTER`.
- **Direct pay** → the full bill it already prints today (the token number is already on it).
- Both paths keep sending KOT to the kitchen.

### 5. Settle

Unchanged. `settleCounterOrder` already handles offers, manual discount, split tender, loyalty, drawer, invoice, e-bill and print for a single counter order — which is exactly what a token tab is.

## Client design

### Flash home (`SpotMapPage`, `fastOrderMode === 'takeaway'`)

Replaces today's flat amber tray with two lanes. **One** poll, not two: fetch `scope=counter&status=received,preparing,ready,served` (today's takeaway query minus its `paymentStatus=unpaid` filter) and split client-side:

- **OPEN TABS** — `payment.status !== 'paid'`, **any** of those statuses. A standing customer whose food is already served but who hasn't paid must stay on this lane, so `served` is deliberately included here. Tile: `#7` · label · running ₹ · elapsed · round badge when >1. Tap → `TokenTabSheet`.
- **PAID · WAITING** — paid and **not** `served`; tile carries the MAKING/READY status accent. Tap → a two-action sheet: reprint bill · mark collected (→ `served`, which drops it off this lane without any client-side bookkeeping). **Both lanes are scoped to the current business day** via `startDate`/`endDate` =
`businessToday(restaurant)`, which `listOrders` resolves through `businessWindow` (timezone +
`businessDayStart`).

> Corrected 2026-07-31 after live testing. This section originally claimed the lanes were
> "naturally empty at the start of each business day" — nothing made that true. The query had no
> date filter, so every counter order never marked `served` stayed live for ever; Sip & Kush showed
> 15 paid tokens, the oldest 180 hours old. The same open-ended query sat behind table mode's
> takeaway tray and predates Flash POS.
- The existing **delivery lane** stays as a third lane when delivery orders exist.
- Self-order-QR and kiosk orders land in these lanes automatically (they are counter orders). An unpaid self-QR order appearing as an open tab that staff can tap and settle is intended behaviour.

### `TokenTabSheet` (new)

Deliberately **not** `RunningOrderSheet` — that component is ~35KB of table/session/transfer/merge machinery that does not apply to a token. The token sheet shows: token number, editable label, items grouped by round, running total, and three actions:

- **+ Add items** → OrderScreen in add-round mode
- **void** per line → the existing void-reason flow
- **Bill & pay** → the existing order-mode `SettleSheet`

It must be included in `SpotMapPage`'s `flowActive` computation so the `/pos` floating tab bar hides while it is open.

### OrderScreen — add-round mode

Same screen. The target carries `{ continueOrderId, tokenNumber }` and the footer collapses to a single primary **"Add to token #7"** that POSTs `/round`. No pay button in this mode — money is only ever taken from the tab. The change lands in **both** footer render sites (desktop `~:1775`, mobile cart sheet `~:2085`).

### New-order footer in Flash POS

Relabel the two existing buttons: **"Pay now"** (primary, today's *Pay & punch*) and **"Continue order"** (secondary, today's *Punch (pay later)*). Primary stays *Pay now* on the assumption that most counter orders are pay-first; flipping the hierarchy is a one-line change if a store's traffic is mostly standing-and-eating.

### Settings

A **"POS mode"** radio at the top of `FastPosTogglesSection`: **Fast POS (tables) / Flash POS (tokens) / Both** → writes `settings.fastOrderMode` (`dine_in` / `takeaway` / `both`).

Implementation note: that section persists the whole `settings.fastPos` object on every save, and `fastOrderMode` is a **sibling** of `fastPos`, not a child — so it needs its own patch call, never a merge into that object.

Also: in Flash POS the **Pickup board tab shows on `/pos` regardless of `flags.pickupBoard`** — the board is the point of a token system. The flag stays as-is for table-mode stores.

### Day-end

`buildCloseReportFields` (`drawerClose.service.js`) gains open-tab count + unpaid total for the business day, surfaced on the close screen as e.g. "3 open tokens · ₹640 unpaid". It **warns only** — no auto-settle, no blocking. `autoCloseOverdueDrawers` carries the same numbers into auto-closed reports.

## Mobile design

Flash POS is counter software: it will be used on a phone propped at the till as often as on a desktop. The Flash home and `TokenTabSheet` are **new** UI, so unlike the rest of Fast POS there is no desktop rendering to preserve — they are built responsive from the start, in the design language of the approved [Fast POS Mobile Premium Redesign](./2026-07-29-fast-pos-mobile-premium-design.md) so the two screens feel like one product:

- Warm off-white canvas `#f6f6f4`, **pure-white cards with soft layered shadows** (no hard borders), tabular tight-tracked numerals for token numbers and ₹ amounts, 15–17px radii on an 8-pt rhythm, calm 150–250ms press/scale motion honouring `prefers-reduced-motion`, inline SVG icons only, ≥44px targets.
- Status accents reuse that spec's palette: Making `#d97706`, Ready `#2563eb`, overdue timer `#dc2626`.

Screen by screen:

- **Flash home, phone:** lanes stack in one column; tiles 2-up (`grid-cols-2`), rising to 3–4 on `sm`/`md`. The **token number is the dominant element** (large tabular numeral) — staff read it at arm's length from a counter. Lane headers (`OPEN TABS · 3`) stick while the list scrolls. The **"+ New order" CTA is a full-width gradient button pinned above the scroll area**, not a floating action button — the `/pos` floating tab bar already owns the bottom edge on this screen.
- **`TokenTabSheet`:** a top-anchored bottom sheet on mobile (≈90vh, drag handle), a centred panel on `sm`+. Its two primary actions (**+ Add items**, **Bill & pay**) pin to a bottom action bar inside the sheet, within thumb reach, with `env(safe-area-inset-bottom)` padding — matching how `OrderScreen`'s mobile cart footer already handles the notch. Per-line void is an explicit **✕** target, never a swipe gesture (too easy to trigger by accident at a busy counter).
- **Add-round mode:** reuses OrderScreen's existing mobile idiom unchanged — sticky cart footer (`md:hidden`, `:1878`) plus the slide-up cart sheet (`:1900`); only the button row inside them changes.
- **Settings radio:** stacked full-width option cards on mobile, inline row on desktop.
- **Paid/waiting tiles** carry the status accent as a coloured dot plus a text label, never colour alone.

## Non-goals (v1)

- **Offline rounds.** The offline outbox speaks `create_order` only; a round attempted while offline fails cleanly rather than half-applying.
- **Token merge** (two tokens → one bill). Deferred; the table-side equivalent (`mergedTableIds`) exists if it is wanted later.
- No change to `QsrPosPage` (`/qsr-pos`) — a separate punch-only surface, out of scope.
- No change to dine-in / table-mode behaviour at any point.

## Edge cases

- **Round races a settle** → the paid guard returns 409 and the POS re-fetches the tab.
- **Two devices add a round to one token** → last write wins on the item list, acceptable because rounds are purely additive.
- **Order already `ready`** when a round is added → status resets so the kitchen re-queues it (see server step 5).
- **Item unavailable at round time** → the same 400 the punch path returns, naming the item.

## Testing

- **The `buildOrderItems` extraction is the riskiest change.** The existing `createManualOrder` tests are its regression net and must stay green untouched; add unit tests for zone pricing, modifier `priceAdjust`, slot availability and build-your-combo lines against the extracted function.
- `orderRound.service`: each guard (non-counter / paid / cancelled), totals recompute, `StockLog` written via the mutator, KOT carrying only the new round, status reset from `ready`, wave recompute under rail mode.
- `PATCH /orders/:id/customer`: unpaid-only enforcement.
- Client: lane splitting by `payment.status`, `TokenTabSheet` actions, add-round footer POSTing `/round`, settings radio writing `settings.fastOrderMode`, and `flowActive` hiding the tab bar while the sheet is open.
- **Baseline first:** ~17 spotmap test failures pre-exist from the kiosk merge. Take a stash baseline before claiming anything green.
- Manual verification on the dev server against **Sip & Kush only** — every other prod store is live and must not receive test punches.

## Risks

- **Touching `createManualOrder`**, the most critical controller in the app, for the extraction — mitigated by making it a pure move with no behaviour change, guarded by existing tests.
- **A growing order on the KDS** — an order whose items change after it reaches the kitchen is a new pattern for KDS/rail; covered by the status reset and wave recompute, and worth a live check.
- Two overlapping switches remain (`serviceModel.mode`, superadmin; `fastOrderMode`, owner). This design gives the owner the one they lack and leaves `serviceModel` as the business-type marker; unifying them is future work.
