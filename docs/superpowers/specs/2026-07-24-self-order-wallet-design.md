# Self-Order QR — Device Wallet, Online Payment & POS Reconciliation — Design Spec

**Date:** 2026-07-24
**Status:** Draft (design approved in conversation)
**Depends on:** the shipped self-order QR feature (`docs/superpowers/specs/2026-07-12-self-order-qr-design.md`), the service model (`counter_token` / `hybrid`), and the existing counter route + counter token.

## Problem

A store using the self-order QR (customers scan a printed QR, order from their own
phones, sit anywhere, pick up by token) has three gaps:

1. **No on-device order history.** The counter flow is sessionless — each scan produces an
   independent `counter` order with a `tokenNumber`, but nothing persists on the customer's
   phone. After the confirmation screen there is no way to re-open "my order" and show the
   token to the counter.
2. **No online payment path surfaced.** The flow today is pay-at-counter only. Stores want to
   optionally let customers pay online so orders arrive pre-paid.
3. **No paid/unpaid reconciliation at the counter.** Staff cannot tell a self-order-QR order
   apart from a kiosk order or a staff-punched Fast-POS order, cannot see at a glance whether
   it is already paid (online) or needs cash collected (pay-at-counter), and have no dedicated
   settle affordance for them.

This spec adds: an on-device order **wallet**, a configurable **online payment** option for
the self-order QR flow, and **paid/unpaid reconciliation** across the three staff surfaces
(Orders page, Dashboard token board, Fast POS).

## What already exists (reused, not rebuilt)

- **Counter token + sessionless order:** the counter route `/r/:id/counter/:tableToken/*`
  (`CustomerSessionLayout counterOnly`) creates `orderType:'counter'` orders with a
  `tokenNumber` from `getNextToken(restaurantId, tz)` (per restaurant, per business day). No
  `TableSession` is created for counter orders.
- **Payment fields on `Order`:** `payment.status` (`pending|created|paid|failed|refunded`),
  `payment.method`, and top-level `paymentMethod` already exist. Online-paid orders can be
  marked `payment.status:'paid'` today.
- **Payment gateway hook:** `usePaymentGateway` is already imported and wired into
  `CustomerSessionLayout` (the counter route). No new processor.
- **Public order status:** the customer PWA already polls a public order-status endpoint for
  live status (`received → preparing → ready`) on the confirmation screen — the wallet reuses
  it, no new endpoint.
- **POS surfaces:** the Orders page already supports a `paymentStatus` filter and a settle
  path; the Dashboard token board (`TokenDisplay`) already renders for `counter_token`/`hybrid`;
  Fast POS (`QsrPosPage`) is the counter POS for cafe/qsr segments.
- **Per-store paymentMode pattern:** `settings.kiosk.paymentMode` (`counter|self|both`) is the
  model to mirror for the new self-order payment mode.

## Architecture decision: client-side wallet

The device wallet is **client-side only** (`localStorage`), matching how the PWA already
identifies counter customers (no auth, no account; name/phone in `localStorage`). Live status
comes from the **existing** public order-status endpoint. The only server-side change the
wallet needs is the intake-channel tag (below) so the POS can distinguish self-order orders.

A server-backed device wallet (anonymous `deviceId` + a "my orders for this device" endpoint)
was considered and **rejected for this slice** as overkill — the wallet's job is "show my
token at the counter today," which does not need cross-device recovery. It remains a possible
future slice.

## The enabling data-model change: `Order.intake`

Today `orderType:'counter'` is shared by kiosk, self-order-QR, and Fast-POS staff punches —
they are indistinguishable in the order stream. Add one discriminator:

```js
// server/src/models/Order.js
intake: {
  type: String,
  enum: ['pos', 'self_qr', 'kiosk', 'qr_dinein', 'online'],
  default: 'pos',
}
```

- `self_qr` — placed from the printed self-order QR (customer phone, counter route).
- `kiosk` — placed from the locked-tablet kiosk app.
- `pos` — staff-punched (Fast POS / take-order). This is the default so existing/legacy orders
  and all staff punches read as `pos`.
- `qr_dinein` — dine-in QR-scan flow (informational; not required by this feature but reserved
  so the enum is complete).
- `online` — reserved for aggregator/online-direct (informational).

This is the "we need all this data" piece. It lets the POS badge **Self-order** orders and lets
the Fast-POS incoming strip show only customer-initiated (`self_qr`) orders, never staff punches.
`payment.status` already carries paid/unpaid — no new payment field is needed.

**Setting `intake`:**
- The public order-create path used by the counter route sets `intake:'self_qr'` when the
  request comes from the self-order QR counter flow (a request flag, e.g. `intake:'self_qr'` in
  the order body, validated server-side against the enum; anything unrecognized falls back to
  the derived default).
- The kiosk order-create path sets `intake:'kiosk'`.
- Staff punch paths leave the default `'pos'`.

## Component 1 — Customer device wallet ("My Orders")

**Storage (`customer-pwa/src/selfOrderWallet.js`, new):**
- Key: `tableos_selforder_<restaurantId>`.
- Value: a rolling array of entries
  `{ orderId, orderNumber, tokenNumber, items:[{name, qty}], total, paymentStatus, orderStatus, placedAt }`.
- API: `addOrder(restaurantId, entry)` (prepends; de-dupes by `orderId`),
  `getOrders(restaurantId)` (returns non-expired, newest first),
  `updateOrderStatus(restaurantId, orderId, { orderStatus, paymentStatus })`,
  `pruneExpired(restaurantId)` (drops entries older than 24h; called on read).
- Multiple orders per device are expected (multi-session QR — a customer may "order more"
  during one sitting); the list accumulates within the 24h window.

**Screen (`customer-pwa/src/components/menu/MyOrders.jsx` — the counter flow, NOT the kiosk app; the self-order QR runs on the counter route via `CustomerSessionLayout`):**
- A **"My Orders"** view: for each entry a large **Token #**, a **PAID / UNPAID · ₹total**
  badge, the item list, and a live status pill (`received | preparing | ready`).
- Reachable from (a) the order-confirmation screen ("View my orders") and (b) a persistent
  **"My orders (N)"** pill shown in the counter flow header when the wallet is non-empty.
- On mount and on an interval, refresh each non-terminal order's status via the existing public
  order-status endpoint and write results back through `updateOrderStatus`.
- Icons inline SVG, never emoji.

**Write points:** after a successful self-order-QR order placement, call `addOrder(...)` with
the returned `orderId/orderNumber/tokenNumber/total/items` and initial
`paymentStatus` (`paid` if paid online, else `unpaid`) + `orderStatus:'received'`.

## Component 2 — Online payment on the self-order QR flow

**Setting (`Restaurant.settings.selfOrderQr`, new subschema):**
```js
selfOrderQr: {
  paymentMode: { type: String, enum: ['counter', 'online', 'both'], default: 'counter' },
}
```
- Kept **separate** from `settings.kiosk.paymentMode` by design: a tablet kiosk and a customer's
  own phone often want different rules (kiosk → pay at counter; phone → pay online). Default
  `'counter'` preserves today's behavior for every existing store.
- Owner-editable via the existing `patchMe` whitelist (add `selfOrderQr.paymentMode`), and
  exposed to the customer flow via the public config the counter route already reads.

**Customer flow:**
- `counter` → no payment step (today's behavior); order placed unpaid.
- `online` → customer must pay online (existing `usePaymentGateway`) before the order fires;
  order placed with `payment.status:'paid'`, `paymentMethod:'online'`.
- `both` → customer chooses "Pay now" or "Pay at counter"; branch accordingly.
- Online success uses the existing gateway verify path — no new payment processor. On success
  the wallet entry is written/updated to **PAID**.

## Component 3 — Staff reconciliation (three surfaces)

**Orders page (`client/src/pages/owner/OrdersPage.jsx`):**
- Self-order rows (`intake:'self_qr'`) show a **Self-order** tag and a **PAID** or
  **COLLECT ₹X** badge derived from `payment.status`.
- Unpaid self-order rows expose a **Settle** action (pick method → mark paid). Reuse the
  existing settle/mark-paid path; do not add a new one.

**Dashboard token board (`TokenDisplay` on `Dashboard.jsx`):**
- Token tiles for self-order orders show a paid indicator (PAID dot vs COLLECT). Read-only.

**Fast POS (`client/src/pages/owner/QsrPosPage.jsx`):**
- An **Incoming (self-order)** strip listing `intake:'self_qr'` orders with token, paid/unpaid,
  and a tap-to-settle for unpaid ones (same settle path as the Orders page). Staff-punched
  orders never appear here (they are `intake:'pos'`).

## Data flow

```
Customer scans self-order QR → counter route (existing)
  reads public config incl. selfOrderQr.paymentMode
  places order:
    body { orderType:'counter', intake:'self_qr', items, customer, paymentMethod }
    online mode → pay via usePaymentGateway → payment.status:'paid'
  ← { orderId, orderNumber, tokenNumber, total, payment.status }
  → selfOrderWallet.addOrder(...)  (localStorage)
  → order:new → KDS + token board

Customer taps "My orders" → wallet screen shows Token # + PAID/UNPAID + items + live status
  (status refreshed via existing public order-status poll)

Counter staff:
  Orders page / token board / Fast POS strip → see Self-order + PAID or COLLECT ₹X
  pay-at-counter → tap Settle → payment.status:'paid'  (existing settle path)
  wallet on the customer's phone reflects PAID on next status refresh
```

## Error handling

- Unknown `intake` value in the order body → fall back to the derived default (`pos`); never
  reject the order over it.
- Wallet write/read failures (`localStorage` unavailable/full) → fail soft (try/catch, warn),
  never block ordering; the confirmation screen still shows the token.
- Online payment failure/timeout in `online` mode → order is not placed / not fired; surface the
  existing gateway error UI; nothing is written to the wallet.
- `both` mode with "pay at counter" chosen → identical to `counter` (unpaid order + wallet
  entry `UNPAID`).
- Status-refresh fetch failure → keep the last known status in the wallet; retry on next tick.

## Testing

- **Server (`node:test`):** `Order.intake` defaults to `'pos'` and rejects an out-of-enum value;
  `settings.selfOrderQr.paymentMode` defaults to `'counter'` and rejects an invalid value.
- **Server (vitest + supertest):** placing a self-order counter order with `intake:'self_qr'`
  persists that intake; an online-paid order lands `payment.status:'paid'`; settling an unpaid
  self-order marks it paid. `patchMe` accepts `selfOrderQr.paymentMode` and rejects an invalid
  value.
- **PWA (vitest, node 22):** `selfOrderWallet` add merges/de-dupes by `orderId`, prunes >24h,
  `updateOrderStatus` flips paid/status; the "My Orders" screen renders token + PAID/UNPAID +
  status for a stored order.
- **Client (vitest):** Orders-page row shows Self-order + PAID/COLLECT and a Settle action for
  an unpaid `self_qr` order; Fast-POS incoming strip renders `self_qr` orders and omits `pos`
  orders.

## Out of scope (future slices)

- **Server-backed device wallet** (anonymous `deviceId` + cross-device history endpoint).
- **Per-spot labeled QRs / spot analytics** (already deferred by the base self-order-QR spec).
- **Intake-channel reporting** — this spec adds the `Order.intake` field but does NOT add
  reports/analytics segmented by intake channel; that is a later analytics slice.
- **Tip persistence** — tracked separately (kiosk tip UI ships without an `Order.tip` field);
  not part of this feature.
- **Push notifications** to the customer's phone when their token is ready (wallet is
  poll-based here).
```
