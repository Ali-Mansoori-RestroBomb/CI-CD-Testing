# Phone-Kiosk Payment Redirect — Design Spec

**Date:** 2026-07-25
**Status:** Draft (approved in conversation)
**Depends on:** phone-kiosk mode (`KioskApp mode="phone"`), PhonePe v2 (`createPaymentOrder` → `redirectUrl`), the PWA payment callback (`savePendingPayment`, `/payment/callback`, `confirmPaymentStatus`), the self-order wallet.

## Problem

In **phone-kiosk mode** (a customer scanning the self-order QR on their own phone),
self-pay currently shows the **on-screen QR** (`SelfPayQr`) and polls for confirmation. That
is the **wall-tablet** pattern — you scan the tablet's screen with a *separate* phone. On a
personal phone it is backwards: there is no second device to scan with. The customer should be
**redirected to the gateway's hosted checkout** (PhonePe v2 → their favourite UPI app / card /
net-banking), exactly like the standard PWA counter flow already does.

Sub-project ① of the mobile-kiosk roadmap.

## Scope

- **Phone mode only.** Wall-tablet (`mode="tablet"`) keeps the on-screen QR + poll unchanged
  (correct there — a second phone scans it).
- Reuse the **already-built** redirect machinery: `savePendingPayment` (stash order/restaurant
  context), the top-level `/payment/callback` route, and `confirmPaymentStatus` reconcile that
  flips the wallet entry to PAID. No new server work.
- Only the **redirect gateways** (PhonePe v2 returns a `redirectUrl`) take the redirect path.
  If no `redirectUrl` is returned, the existing behavior is unchanged (no regression).

## What already exists (reused)

- `KioskApp.handleSelfPay` (`customer-pwa/src/kiosk/KioskApp.jsx` ~320): places the order,
  records it to the wallet (phone mode), then `createPaymentOrder` → `{ redirectUrl, qrDataUrl }`
  → sets up `SelfPayQr` + a `confirmPaymentStatus` poll.
- `savePendingPayment(ctx)` / `loadPendingPayment` / `clearPendingPayment`
  (`customer-pwa/src/layouts/pwaPay.js`).
- `PaymentCallback` (`customer-pwa/src/components/menu/PaymentCallback.jsx`) — reconciles on
  return, flips the wallet entry PAID, routes back to `/r/:id/counter/:token`.
- `recordSelfOrder` already records the (unpaid) order to the wallet before the redirect.

## Behavior

In `handleSelfPay`, phone mode, once `createPaymentOrder` returns a `redirectUrl`:

```
recordSelfOrder(...)                 // already done above (unpaid entry)
savePendingPayment({ restaurantId, orderId, orderNumber, tableToken: counterTableToken })
window.location.href = redirectUrl   // leave to the hosted checkout
return                               // do NOT show SelfPayQr / start the poll
```

On return, `/payment/callback` (existing) calls `confirmPaymentStatus` → on `paid` flips the
wallet entry PAID and navigates back to the counter route; the customer re-enters the phone
kiosk fresh, with the paid order visible under **"My orders"** (which holds their token).

Wall-tablet mode and any gateway that returns no `redirectUrl` fall through to today's
`SelfPayQr` + poll path — unchanged.

## The decision, as a pure helper

`shouldRedirectSelfPay(mode, redirectUrl)` → `mode === 'phone' && Boolean(redirectUrl)`.
This is the unit-tested seam; the `window.location` redirect + `KioskApp` wiring is verified by
parse-check (a `jsdom` navigation assign is not meaningfully unit-testable).

## Error handling

- `createPaymentOrder` throws / returns no `redirectUrl` → do NOT redirect; fall through to the
  existing path (which itself falls back to pay-at-counter when the gateway can't confirm).
- `savePendingPayment` failure is fail-soft (its own try/catch); the redirect still happens, and
  the callback falls back to `standard` handling if no pending context is found.
- Customer abandons on the hosted page → order stays unpaid in the wallet (UNPAID · pay at
  counter); staff can settle. No stuck state.

## Testing

- **customer-pwa (vitest, node 22):** `shouldRedirectSelfPay('phone', 'https://x')===true`;
  `('phone', undefined)===false`; `('tablet', 'https://x')===false`. Wiring verified by
  parse-check + the existing kiosk suite staying green (tablet path unchanged).

## Out of scope

- Showing a dedicated token screen *after* the redirect return (the wallet's "My orders" holds
  the token; a post-redirect token view is a possible later polish).
- Non-redirect gateways (Razorpay/Cashfree popup) inside phone-kiosk — they never had a working
  popup path here; unchanged.
- Wall-tablet payment (keeps the on-screen QR).
