# Kiosk Loyalty — Show Balance + Redeem on Cart — Design Spec

**Date:** 2026-07-25
**Status:** Draft (approved in conversation)
**Depends on:** loyalty (`settings.loyalty`, `loyalty.service`), `identifyCustomer`, the kiosk cart (`CartScreen`, `useKioskCart`), `KioskApp`, and the public `createOrder`.

## Problem

An identified kiosk customer can't see or spend their loyalty points. The platform has the full
machinery — earn on settle, `previewRedeem`, `commitRedeem`, and staff-side redemption in
`createManualOrder`/`settleCounterOrder` — but the customer PWA's `createOrder` (the kiosk's own
order call) ignores `loyaltyRedeemPoints`, and the kiosk never surfaces the balance. This feature
shows the balance and lets the customer **redeem on the cart** with a one-tap "use max" toggle.

## Approved decisions

1. **Placement:** on the **Cart**. Recognized customers see their balance + a redeem toggle; a
   non-identified customer gets a subtle "Have points? Add your number" → phone prompt → identify.
2. **Amount:** **one-tap "use max"** — redeem the largest valid amount (all points, auto-capped so
   the discount can't exceed the (post-offer) subtotal, respecting `minRedeemPoints`).
3. **Client previews, server is truth:** the cart shows an instant "−₹X", but `createOrder`
   re-validates via `previewRedeem`; the server number wins.
4. **Redeem only when identified** (device-recognized or via the cart prompt) — the phone flows
   into the order so points earn/burn correctly.

## What already exists (reused)

- `settings.loyalty`: `earnPointsPer100`, `redeemValuePerPoint`, `minRedeemPoints`; enabled by
  `settings.loyalty.enabled && hasPlanFeature('loyaltyProgram')`.
- `loyalty.service`: `resolveCustomer`, `previewRedeem(restaurant, customer, points, billSubtotal)
  → { points, redeemAmount }` (clamps to bill + min), `commitRedeem({ customer, points, orderId })`
  (deducts points + ledger). All already imported into `order.controller.js`.
- `createManualOrder` (order.controller.js ~1302–1420) — the proven redeem pattern to mirror.
- `identifyCustomer` (public.controller.js) — returns `payload.customer { name, phone, orderCount, lastOrderAt }` (+ Mongo `last_order_items` fallback we added).
- `getKioskConfig` — already exposes `loyaltyEnabled`, `loyaltyEarnPer100`.
- Kiosk: `CartScreen`, `useKioskCart`, `KioskApp` (`customer.phone`, `placedOrder`, the identify
  effect + `usualPrompt` flow, `buildKioskOrderPayload`).

## Components

### 1. `identifyCustomer` returns `loyaltyPoints` (server)
Add `loyaltyPoints: customer.loyaltyPoints ?? 0` to `payload.customer` (both the existing-customer
and the new-customer branches; new customers get 0). Select `loyaltyPoints` on the Customer read.

### 2. Kiosk config exposes redeem params (server)
`getKioskConfig` adds (both branches): `loyaltyRedeemPerPoint: settings.loyalty?.redeemValuePerPoint ?? 0`,
`loyaltyMinRedeem: settings.loyalty?.minRedeemPoints ?? 0`. (Add `settings.loyalty` — already
selected for the engagement flags.)

### 3. `createOrder` applies `loyaltyRedeemPoints` (server, the core change)
Mirror `createManualOrder`'s redeem, adapted to the single-order path:
- Read `loyaltyRedeemPointsBody = Math.floor(Number(req.body?.loyaltyRedeemPoints)||0)`.
- After `subtotalAfterDiscount` is known and when `loyaltyRedeemPointsBody > 0` and loyalty is
  enabled: `const loyaltyCustomer = await resolveCustomer(restaurantId, { customerId, phone: customerPhone })`;
  then `const preview = previewRedeem(restaurant, loyaltyCustomer, loyaltyRedeemPointsBody, subtotalAfterDiscount)`
  inside a try — **on any error, skip redeem** (do not 500; the client may have raced the balance).
- Reduce the total: `loyaltyRedeemAmount = preview?.redeemAmount || 0`; `total = subtotalAfterDiscount - loyaltyRedeemAmount + deliveryCharge`.
- **After `order.save()`**, if a redeem applied: `await commitRedeem({ customer: loyaltyCustomer, points: preview.points, orderId: order._id })` wrapped in try/catch (best-effort; log, never 500 after save) — exactly as `createManualOrder` does.
- Guard: reuse the existing offer+redeem exclusivity check already present in `createOrder` (line ~822).
- The order's `total` reflects the discount; the loyalty ledger (via `commitRedeem`) is the audit trail. No new Order field.

### 4. `redeemPreview` client helper (pure)
`redeemPreview(points, subtotal, perPoint, min)` (`customer-pwa/src/kiosk/kioskMode.js`) →
`{ points, amount }` mirroring the server clamp:
`const maxByBill = perPoint > 0 ? Math.floor(subtotal / perPoint) : 0; const p = Math.min(points, maxByBill); if (p < min || p <= 0 || perPoint <= 0) return { points: 0, amount: 0 }; return { points: p, amount: Math.round(p * perPoint) };`

### 5. `CartScreen` loyalty row
New props: `loyalty` (`{ points, perPoint, min } | null`), `redeemOn` (bool), `onToggleRedeem`,
`onIdentify` (open the number prompt). When `loyalty` present:
- A row "⭐ You have {points} pts · worth ₹{points×perPoint rounded}".
- If `redeemPreview(...).amount > 0`: a one-tap toggle **"Use {p} pts · −₹{amount}"**; toggling
  calls `onToggleRedeem(next)`. When on, the footer shows a **"Loyalty −₹{amount}"** line and the
  **Total** = subtotal − redeem + tip.
- When `loyalty` is null: a subtle **"Have points? Add your number"** button → `onIdentify()`.
Inline SVG. The pure `redeemPreview` is imported for the display math.

### 6. `KioskApp` wiring
- Identity/points state: when the identify effect (device-recognized) or the cart/usual phone
  prompt runs `identifyCustomer`, store `loyalty = { points, perPoint: config.loyaltyRedeemPerPoint, min: config.loyaltyMinRedeem }` (only when `config.loyaltyEnabled` and points/perPoint make it usable).
- `redeemOn` state (default false); reset on `resetToAttract`.
- Cart render passes `loyalty`, `redeemOn`, `onToggleRedeem={setRedeemOn}`, `onIdentify` (reuse the
  existing phone-prompt used by "Your usual", or a shared prompt that also sets `customer.phone`).
- `buildKioskOrderPayload`: include `loyaltyRedeemPoints` = (redeemOn ? redeemPreview(points, cart.total, perPoint, min).points : undefined). Ensure `customerPhone` is set (it is, from details or the cart prompt) so the server can resolve the customer.

## Data flow

```
Cart (customer identified: device-recognized OR "add your number" prompt → identifyCustomer → loyaltyPoints)
  redeemPreview(points, subtotal, perPoint, min) → { p, amount }
  toggle ON → cart shows Loyalty −₹amount, Total reduced
  place order → payload.loyaltyRedeemPoints = p (+ customerPhone)
    createOrder → resolveCustomer → previewRedeem (server clamp) → total -= redeemAmount
                → save → commitRedeem (deduct points + ledger)
```

## Error handling

- Client/server preview diverge (stale balance, race) → server `previewRedeem` throws → **skip
  redeem**, place the order at full price (never 500). (A future nicety: return a flag so the UI
  can inform; out of scope now.)
- Not enough points / below min → toggle simply doesn't show (client) and server skips.
- No phone on the order → `resolveCustomer` finds nothing → skip redeem.
- `commitRedeem` fails after save → best-effort log (order already placed); never 500.
- Loyalty disabled → no row, no redeem.

## Testing

- **Server (vitest+supertest):**
  - `identifyCustomer` returns `customer.loyaltyPoints`.
  - `getKioskConfig` exposes `loyaltyRedeemPerPoint` + `loyaltyMinRedeem`.
  - `createOrder` with `loyaltyRedeemPoints`: reduces `total` by the clamped redeem amount and
    deducts the customer's points; an over-request is clamped; an invalid/no-customer redeem is
    skipped (order at full price, no 500). (mongodb-memory-server; seed customer + loyalty settings.)
- **Customer-pwa (vitest, node 22):**
  - `redeemPreview` clamp: `redeemPreview(146, 360, 0.5, 50)` → `{ points: 146, amount: 73 }`;
    below-min and zero-perPoint → `{ points: 0, amount: 0 }`; bill-capped case.
  - `CartScreen`: shows the balance + toggle when `loyalty` present; toggling fires
    `onToggleRedeem`; footer shows the loyalty discount + reduced total when on; shows "Add your
    number" when `loyalty` null.
  - `KioskApp` wiring verified by parse-check + the kiosk suite (extend api mock with the identify
    return carrying `loyaltyPoints`).

## Out of scope (future)

- Redeem on the standard PWA counter flow (kiosk-only here).
- A loyalty history / rewards catalogue.
- Partial custom redeem amount (one-tap max only).
- Surfacing a "couldn't apply your points" message when the server skips a raced redeem.
