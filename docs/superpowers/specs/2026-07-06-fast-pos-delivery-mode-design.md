# Fast POS — Delivery Mode (staff-entered / phone-in delivery orders)

**Date:** 2026-07-06
**Status:** Design approved, spec under review
**Area:** `client/src/pages/owner/QsrPosPage.jsx`, `server/src/controllers/order.controller.js` (`createManualOrder`)

## Problem

Fast POS (the counter POS for cafe/QSR) supports only two order modes today:
- **Spot / Punch** (`orderMode: 'spot'`) → dine-in at a table/spot.
- **Takeaway** (`orderMode: 'takeaway'`) → `orderType: 'counter'`, `isTakeaway: true`.

Both post to `POST /restaurants/:id/orders/manual` (`createManualOrder`). There is **no way for staff to enter a delivery order** — e.g. a customer who *phones the restaurant* to order delivery. Direct delivery can currently only originate from the Customer PWA (`/r/:id/delivery` → `POST /api/v1/orders`); the counter operator has no entry point.

## Goal

Add a **Delivery** mode to Fast POS so staff can punch a phone-in delivery order at the counter, with address/phone capture and a deliverability-driven (but overridable) fee. **No rider assignment here** — assignment stays a later step on the Orders page.

## Non-goals

- Rider assignment / auto-routing in Fast POS (done afterward on the Orders page, unchanged).
- Changing the Customer PWA delivery flow or the aggregator (Swiggy/Zomato) path.
- GPS/map address entry at the counter (staff type a pincode; no customer geolocation).
- Google Maps distance provider (still stubbed; mongo `$geoNear` + haversine only).

## Approach

**Extend `createManualOrder`** to accept `orderType: 'delivery'`. Fast POS stays on its single endpoint (`POST /restaurants/:id/orders/manual`), consistent with how `counter`/`takeaway` already work.

Rejected alternatives:
- Routing Fast POS to the public `/api/v1/orders` create (`createOrder`) — that endpoint is built for the unauthenticated customer flow (rate-limited, different payload shape, public path). Mismatched for an authenticated staff POS.
- A new dedicated `/orders/manual-delivery` endpoint — duplicates the entire order-build pipeline (items, pricing, KOT, pay-&-punch, B2B billing) for no benefit.

## Design

### Client — Fast POS (`QsrPosPage.jsx`)

- **Mode toggle** gains a third button: **Spot · Takeaway · Delivery**. The Delivery button is rendered only when delivery is enabled for the outlet (see Gating). New state value `orderMode === 'delivery'`.
- **Delivery form** (compact, shown in the cart when `orderMode === 'delivery'`): `address` (required), `landmark` (optional), `pinCode` (required, 6-digit), `phone` (required, valid 10-digit). Customer **name** uses the existing `captureCustomer` row. This is a new small component in the owner client (the customer-PWA `DeliverySection` cannot be imported across apps; we mirror its field shape).
- **Fee/ETA lookup:** on pincode blur (valid 6-digit), call the existing `POST /api/v1/public/restaurants/:id/check-delivery` with `{ pinCode }`. Show the returned suggested **fee** and **ETA**, pre-filling an **editable delivery-fee field**. Staff may override the fee (manual fee). The check is **advisory only** — a non-deliverable result shows a hint but never disables the punch.
- **Validation before punch:** address present, 6-digit pincode, valid phone. Reuse existing `isValidPhone` / `isValidCustomerName`.
- **Payload on punch:**
  ```
  {
    orderType: 'delivery',
    customerName, customerPhone,          // phone mirrors delivery.phone
    delivery: { address, landmark, pinCode, phone },
    deliveryCharge: <staff-confirmed number>,
    items: [...], billing?: {...}
  }
  ```
- On success, reset the delivery form alongside the existing cart/customer resets.

### Server — `createManualOrder` (`order.controller.js`)

- New `isDelivery = orderTypeBody === 'delivery'`.
- **Gating (server-authoritative):** when `isDelivery`, require `(settings.deliveryEnabled === true || segment === 'cloud_kitchen')` **and** `hasPlanFeature(restaurant, 'delivery')`. Otherwise `403` (mirrors the customer `createOrder` gate). Non-delivery modes are unaffected.
- **Validation:** require `delivery.address` (non-empty) and a 6-digit `delivery.pinCode`. Validate `delivery.phone` with `isValidPhone` when present.
- **Standalone routing:** treat delivery like the existing counter path — resolve/create the **counter pseudo-table** so the order does **not** create or join a `TableSession` and does not occupy a dine-in table. (`isCounter` currently branches on `orderTypeBody === 'counter' || isInternalPunch`; delivery joins this standalone branch.)
- **Fee:** if the request carries a valid non-negative `deliveryCharge`, trust it (authenticated staff action = staff-confirmed fee). Otherwise compute via `validateDeliverability(restaurant, pinCode, null)` and use `totalDeliveryFee`. Set `order.deliveryCharge` and add it to `total` exactly as the customer flow does.
- **Persistence:** set `orderType: 'delivery'`, `source: 'direct'`, persist the `delivery{}` sub-doc (`address`, `landmark`, `pinCode`, `phone`; `riderId` left null). ETA: prep ETA + delivery buffer (as customer flow), best-effort.
- **Status:** order lands at the normal manual-order status (`received`, or paid if pay-&-punch is used — unchanged). Rider assignment happens later on the Orders page via the existing `assign-rider` route.

### Data flow

```
Staff picks Delivery → fills address/pincode/phone
  → check-delivery (advisory fee/ETA, editable)
  → punch → POST /orders/manual { orderType:'delivery', delivery{}, deliveryCharge }
  → createManualOrder: gate → validate → standalone build → persist delivery order (no rider)
  → appears on Orders page as a delivery order → manager assigns rider later (unchanged)
```

## Decisions (approved)

1. **Outside serviceable area is advisory, not blocking.** The staff POS check is informational only; staff can always override the fee and punch. The Customer PWA still hard-blocks — only the staff POS is permissive.
2. **Gating mirrors the customer flow.** Delivery mode is shown (client) and accepted (server) only when the outlet has delivery enabled (`settings.deliveryEnabled` or `cloud_kitchen`) **and** the plan includes the `delivery` feature. Invisible for outlets that don't do delivery.

## Testing

Server (`node --test`, `MONGOMS_ARCH=arm64` on this Mac):
- Delivery order via `createManualOrder`: persists `orderType:'delivery'`, `source:'direct'`, `delivery{}` sub-doc, `deliveryCharge` added to `total`, no `TableSession` created, `riderId` null.
- Staff-confirmed `deliveryCharge` is trusted over the computed fee.
- Missing/invalid `deliveryCharge` falls back to `validateDeliverability`.
- Gating: `403` when plan lacks `delivery` feature; `403` when `deliveryEnabled` is false and segment ≠ `cloud_kitchen`.
- Validation: `400` on missing address / bad pincode / bad phone.
- Regression: existing `counter`/`takeaway`/dine-in manual orders unchanged.

Client: esbuild-parse verify (`vite build` can't run on this Mac); manual browser check of the three-mode toggle, delivery form, advisory fee, and a successful delivery punch.

## Rollout

No DB migration. No new env vars. Ships with the existing Fast POS (`fastPos` plan-gated). Delivery mode additionally requires the `delivery` plan feature + `deliveryEnabled` per outlet.
