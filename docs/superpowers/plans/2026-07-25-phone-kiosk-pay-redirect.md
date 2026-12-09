# Phone-Kiosk Payment Redirect — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or subagent-driven-development). Steps use checkbox (`- [ ]`) syntax.

**Goal:** In phone-kiosk mode, self-pay redirects to the gateway's hosted checkout (PhonePe v2 → fav UPI app) instead of showing an on-screen QR; reconciled on return via the existing `/payment/callback`. Wall-tablet keeps the QR.

**Architecture:** A pure `shouldRedirectSelfPay(mode, redirectUrl)` helper drives one branch in `KioskApp.handleSelfPay`: stash pending-payment context + `window.location = redirectUrl`. Reuses `savePendingPayment` + `PaymentCallback` + `confirmPaymentStatus` (all already built for the standard PWA flow). No server changes.

**Tech Stack:** React + Vite (customer-pwa); vitest under nvm node 22.

**Spec:** `docs/superpowers/specs/2026-07-25-phone-kiosk-pay-redirect-design.md`

## Global Constraints

- Phone mode only; `mode="tablet"` byte-for-byte unchanged (existing kiosk suite is the guard).
- Redirect only when a `redirectUrl` is present; otherwise the existing path is untouched.
- `savePendingPayment` is fail-soft; never block the redirect.
- Test runner: `nvm use 22` then `npx vitest run <file>` from `customer-pwa/`.

## Exact anchors (verified)

- `customer-pwa/src/kiosk/kioskMode.js` — add the helper beside the existing mode helpers.
- `customer-pwa/src/kiosk/KioskApp.jsx` `handleSelfPay` — after `createPaymentOrder` returns (~line 342), before the `SelfPayQr` setup (~line 350+). `counterTableToken`, `restaurantId`, `order` are all in scope.
- `customer-pwa/src/layouts/pwaPay.js` — `savePendingPayment` (already exists).

---

## Task 1: `shouldRedirectSelfPay` helper

**Files:**
- Modify: `customer-pwa/src/kiosk/kioskMode.js`
- Test: `customer-pwa/src/kiosk/__tests__/kioskMode.test.js` (extend)

**Interfaces:**
- Produces: `shouldRedirectSelfPay(mode, redirectUrl)` → `mode === 'phone' && Boolean(redirectUrl)`.

- [ ] **Step 1: Write the failing test** — add to `kioskMode.test.js`:

```js
// import add: shouldRedirectSelfPay
describe('shouldRedirectSelfPay', () => {
  it('phone + redirectUrl → true', () => expect(shouldRedirectSelfPay('phone', 'https://x')).toBe(true));
  it('phone + no url → false', () => expect(shouldRedirectSelfPay('phone', undefined)).toBe(false));
  it('tablet never redirects', () => expect(shouldRedirectSelfPay('tablet', 'https://x')).toBe(false));
});
```

- [ ] **Step 2: Run → FAIL** (`nvm use 22 && npx vitest run src/kiosk/__tests__/kioskMode.test.js`).

- [ ] **Step 3: Implement** — in `kioskMode.js`:

```js
/**
 * Phone-kiosk self-pay should REDIRECT to the gateway's hosted checkout (their
 * own UPI app) rather than show an on-screen QR — that QR pattern is for the
 * shared wall tablet, scanned by a separate phone. Tablet never redirects.
 */
export function shouldRedirectSelfPay(mode, redirectUrl) {
  return mode === 'phone' && Boolean(redirectUrl);
}
```

- [ ] **Step 4: Run → PASS.**

- [ ] **Step 5: Commit** `feat(kiosk): shouldRedirectSelfPay helper`.

## Task 2: Wire the redirect into `handleSelfPay`

**Files:**
- Modify: `customer-pwa/src/kiosk/KioskApp.jsx`
- (verify no test regression) `customer-pwa/src/kiosk/__tests__/`

**Interfaces:**
- Consumes: `shouldRedirectSelfPay` (Task 1), `savePendingPayment` (`../layouts/pwaPay.js`).
- Produces: phone-kiosk self-pay redirects to the hosted checkout; wall-tablet + no-redirectUrl paths unchanged.

- [ ] **Step 1: Import** — add to KioskApp imports:
```js
import { shouldRedirectSelfPay } from './kioskMode.js'; // (extend the existing kioskMode import)
import { savePendingPayment } from '../layouts/pwaPay.js';
```
(Combine with the existing `./kioskMode.js` import line rather than duplicating.)

- [ ] **Step 2: Add the redirect branch** — in `handleSelfPay`, immediately after the
`createPaymentOrder` result is available (after `if (paymentOrder?.qrDataUrl) qrDataUrl = ...`,
before `setPlacedOrder(baseOrder); setSelfPay({...})`):

```js
        if (shouldRedirectSelfPay(mode, paymentOrder?.redirectUrl)) {
          savePendingPayment({
            restaurantId,
            orderId: order._id,
            orderNumber: order.orderNumber,
            tableToken: counterTableToken,
          });
          window.location.href = paymentOrder.redirectUrl;
          return;
        }
```

(The order is already recorded to the wallet above via `recordSelfOrder` in phone mode, so the
UNPAID entry exists before we leave; `/payment/callback` flips it PAID on return.)

- [ ] **Step 3: Parse-check + no regression:**
```
cd customer-pwa && ./node_modules/.bin/esbuild src/kiosk/KioskApp.jsx --format=esm >/dev/null && echo OK
nvm use 22 && npx vitest run src/kiosk/__tests__/ src/__tests__/pwaPay.test.jsx
```
Expected: parse OK; kiosk + pwaPay suites green (tablet self-pay path unchanged).

- [ ] **Step 4: Commit** `feat(kiosk): phone self-pay redirects to hosted checkout`.

---

## Self-Review

- **Spec coverage:** redirect decision → Task 1; wiring + pending-context stash + reuse of callback → Task 2. ✅
- **No regression:** the branch is gated by `shouldRedirectSelfPay` (false for tablet and for missing redirectUrl), so both existing paths are untouched; the kiosk suite is the guard. ✅
- **Reuse:** `savePendingPayment` + `/payment/callback` + `confirmPaymentStatus` already exist and are tested — no new server or callback code. ✅
- **Untestable bit flagged:** `window.location` navigation isn't meaningfully unit-tested; the decision is (Task 1) and the wiring is parse-checked. ✅
