# Kiosk Loyalty — Balance + Redeem — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Show an identified kiosk customer's loyalty balance and let them redeem on the cart (one-tap max), reusing the loyalty engine; teach the public `createOrder` to apply `loyaltyRedeemPoints`.

**Architecture:** `identifyCustomer` returns `loyaltyPoints`; kiosk config exposes redeem params; `createOrder` applies redeem (mirror `createManualOrder`). A pure `redeemPreview` helper drives the cart UI; the server re-validates via `previewRedeem`.

**Tech Stack:** Node/Express (server); React + Vite (customer-pwa). Server tests vitest+supertest / node:test; pwa vitest under nvm node 22.

**Spec:** `docs/superpowers/specs/2026-07-25-kiosk-loyalty-redeem-design.md`

## Global Constraints

- Server is the source of truth for the redeem amount; the client only previews. Client math must
  mirror `previewRedeem` (clamp to bill, respect min).
- A raced/invalid redeem must **skip** (place at full price) — never 500. `commitRedeem` post-save is best-effort.
- Icons inline SVG, never emoji. Both kiosk modes.
- **Run `node --check` on every server controller you edit** (esbuild/vitest tolerate dup-imports; Node does not).
- Test runners: server `MONGOMS_ARCH=arm64 node node_modules/vitest/vitest.mjs run <f>`; pwa `nvm use 22 && npx vitest run <f>`.

## Exact anchors (verified)

- `identifyCustomer` (public.controller.js ~1981): `payload.customer` built ~line 2009 (`name/orderCount/lastOrderAt`); Customer read `Customer.findOne(...).lean()` (~1997) — add `loyaltyPoints`.
- `getKioskConfig` (public.controller.js): engagement flags block already computes `loyaltyEnabled`/`loyaltyEarnPer100`; `settings.loyalty` already in `.select`.
- `createOrder` (order.controller.js): imports `resolveCustomer, previewRedeem, commitRedeem` (lines 56–59); `subtotalAfterDiscount` @531, `total = subtotalAfterDiscount + deliveryCharge` @603, `orderData.total` @638, `await order.save()` @692; offer+redeem exclusivity guard @822. Mirror the redeem block in `createManualOrder` @1302–1420.
- Kiosk: `customer-pwa/src/kiosk/kioskMode.js`, `CartScreen.jsx`, `KioskApp.jsx` (identify effect + `usualPrompt` flow, `buildKioskOrderPayload` @~65).

---

## Task 1: `identifyCustomer` returns `loyaltyPoints`

**Files:** `server/src/controllers/public.controller.js`; test `server/src/controllers/__tests__/identifyLoyalty.test.js`.

- [ ] **Step 1: Failing test** — seed a Customer with `loyaltyPoints: 146`; POST identify → `res.body.customer.loyaltyPoints === 146`. (Mock brain/budget like `identifyUsualFallback.test.js`.)
- [ ] **Step 2: FAIL.**
- [ ] **Step 3:** Add `loyaltyPoints` to the Customer `.select(...)` if selected (it uses `.lean()` with no select → full doc, so `customer.loyaltyPoints` is present). In `payload.customer`, add `loyaltyPoints: customer.loyaltyPoints ?? 0`. Also add `loyaltyPoints: 0` in the new-customer payload branch.
- [ ] **Step 4: PASS.**  **Step 5: Commit** `feat(kiosk): identifyCustomer returns loyaltyPoints`.

## Task 2: Kiosk config exposes redeem params

**Files:** `server/src/controllers/public.controller.js`; test extend `kioskConfigEngagement.test.js` (or new).

- [ ] **Step 1: Failing test** — kiosk-config exposes `loyaltyRedeemPerPoint` + `loyaltyMinRedeem` (seed `settings.loyalty.redeemValuePerPoint: 0.5, minRedeemPoints: 50`).
- [ ] **Step 2: FAIL.**
- [ ] **Step 3:** In the engagement block add `const loyaltyRedeemPerPoint = restaurant.settings?.loyalty?.redeemValuePerPoint ?? 0;` and `const loyaltyMinRedeem = restaurant.settings?.loyalty?.minRedeemPoints ?? 0;`; include both in the `engagement` object spread into both branches.
- [ ] **Step 4: PASS.**  **Step 5: Commit** `feat(kiosk): expose loyalty redeem params in kiosk-config`.

## Task 3: `createOrder` applies `loyaltyRedeemPoints` (core)

**Files:** `server/src/controllers/order.controller.js`; test `server/src/controllers/__tests__/createOrderRedeem.test.js`.

> Mirror `createManualOrder` @1302–1420. Adapt to `createOrder`'s single-order total.

- [ ] **Step 1: Failing test** (supertest against a mini app mounting the `POST /api/v1/orders` handler; seed Restaurant with loyalty enabled + `redeemValuePerPoint: 0.5, minRedeemPoints: 50`, a Customer with `loyaltyPoints: 200` + phone, a counter Table, a MenuItem). Cases:
  - redeeming 100 pts on a ₹360 order → order `total` = 360 − 50 (+ charges/round as applicable) and the customer's `loyaltyPoints` drops by 100.
  - over-request (redeem 500 with only 200) → clamped/handled without 500 (either clamps to 200 or the client wouldn't send it; assert no 500 + points not negative).
  - no matching customer / loyalty off → redeem skipped, `total` unchanged, 201.
  (If a full order-create supertest is too heavy — menu pricing, io emit — extract the redeem math into a tiny pure helper `applyLoyaltyRedeem(subtotalAfterDiscount, preview)` and unit-test that + the controller wiring via a lighter path; document the choice. Prefer the integration test if the app mounts cleanly.)

- [ ] **Step 2: FAIL.**

- [ ] **Step 3: Implement**
  1. Read near the other body fields: `const loyaltyRedeemPointsBody = req.body?.loyaltyRedeemPoints != null ? Math.floor(Number(req.body.loyaltyRedeemPoints)) : 0;`
  2. After `subtotalAfterDiscount` (@531), before `total` (@603):
     ```js
     let loyaltyRedeemAmount = 0;
     let loyaltyRedeemCustomer = null;
     let loyaltyRedeemPreview = null;
     const loyaltyEnabled = restaurant?.settings?.loyalty?.enabled === true && hasPlanFeature(restaurant, 'loyaltyProgram');
     if (loyaltyRedeemPointsBody > 0 && loyaltyEnabled) {
       try {
         loyaltyRedeemCustomer = await resolveCustomer(restaurantId, { customerId: customerIdBody, phone: customerPhone });
         if (loyaltyRedeemCustomer) {
           loyaltyRedeemPreview = previewRedeem(restaurant, loyaltyRedeemCustomer, loyaltyRedeemPointsBody, subtotalAfterDiscount);
           loyaltyRedeemAmount = loyaltyRedeemPreview.redeemAmount || 0;
         }
       } catch (e) { loyaltyRedeemAmount = 0; loyaltyRedeemPreview = null; } // raced/invalid → skip
     }
     ```
     (Confirm `hasPlanFeature` + `customerIdBody`/`customerPhone` are in scope in `createOrder`.)
  3. Total: change `const total = subtotalAfterDiscount + deliveryCharge;` → `const total = subtotalAfterDiscount - loyaltyRedeemAmount + deliveryCharge;`
  4. After `await order.save()` (@692), add best-effort commit:
     ```js
     if (loyaltyRedeemPreview && loyaltyRedeemCustomer) {
       try { await commitRedeem({ customer: loyaltyRedeemCustomer, points: loyaltyRedeemPreview.points, orderId: order._id }); }
       catch (e) { console.error('[createOrder] loyalty commitRedeem failed (order saved):', e.message); }
     }
     ```
  5. `node --check server/src/controllers/order.controller.js`.

- [ ] **Step 4: PASS.**  **Step 5: Commit** `feat(orders): apply loyaltyRedeemPoints on public createOrder`.

## Task 4: `redeemPreview` client helper

**Files:** `customer-pwa/src/kiosk/kioskMode.js`; test extend `kioskMode.test.js`.

- [ ] **Step 1: Failing test**
```js
import { redeemPreview } from '../kioskMode.js';
describe('redeemPreview', () => {
  it('caps by points and bill, respects min', () => {
    expect(redeemPreview(146, 360, 0.5, 50)).toEqual({ points: 146, amount: 73 });
    expect(redeemPreview(146, 80, 0.5, 50)).toEqual({ points: 146 > Math.floor(80/0.5) ? Math.floor(80/0.5) : 146, amount: Math.round(Math.min(146, Math.floor(80/0.5)) * 0.5) });
    expect(redeemPreview(40, 360, 0.5, 50)).toEqual({ points: 0, amount: 0 }); // below min
    expect(redeemPreview(146, 360, 0, 50)).toEqual({ points: 0, amount: 0 }); // no value
  });
});
```
(Simplify the middle case to concrete numbers when writing.)
- [ ] **Step 2: FAIL.**
- [ ] **Step 3: Implement**
```js
export function redeemPreview(points, subtotal, perPoint, min) {
  const per = Number(perPoint) || 0;
  if (per <= 0) return { points: 0, amount: 0 };
  const maxByBill = Math.floor((Number(subtotal) || 0) / per);
  const p = Math.min(Number(points) || 0, maxByBill);
  if (p <= 0 || p < (Number(min) || 0)) return { points: 0, amount: 0 };
  return { points: p, amount: Math.round(p * per) };
}
```
- [ ] **Step 4: PASS.**  **Step 5: Commit** `feat(kiosk): redeemPreview helper`.

## Task 5: `CartScreen` loyalty row + toggle

**Files:** `customer-pwa/src/kiosk/screens/CartScreen.jsx`; test `customer-pwa/src/kiosk/__tests__/cartLoyalty.test.jsx`.

**Interfaces:** `CartScreen` accepts `loyalty` (`{ points, perPoint, min } | null`), `redeemOn`, `onToggleRedeem`, `onIdentify`.

- [ ] **Step 1: Failing test** — with `loyalty={{ points:146, perPoint:0.5, min:50 }}`, cart total 360: shows "146 pts", a toggle; clicking it calls `onToggleRedeem(true)`; with `redeemOn` a "−₹73" loyalty line shows and the total reads 287 (+tip 0). With `loyalty={null}` shows "Add your number" → `onIdentify`.
- [ ] **Step 2: FAIL.**
- [ ] **Step 3: Implement** — import `redeemPreview`; when `loyalty`, render a loyalty block above the footer totals: balance line + (if `redeemPreview(loyalty.points, subtotal, loyalty.perPoint, loyalty.min).amount > 0`) a toggle button (data-testid `kiosk-cart-redeem`). In the footer totals, when `redeemOn`, add a "Loyalty −₹{amount}" line and compute `grandTotal = subtotal - amount + tip`. When `loyalty` is null, a "Have points? Add your number" button (data-testid `kiosk-cart-identify`) → `onIdentify`.
- [ ] **Step 4: PASS.**  **Step 5: Commit** `feat(kiosk): loyalty balance + redeem toggle on CartScreen`.

## Task 6: `KioskApp` wiring

**Files:** `customer-pwa/src/kiosk/KioskApp.jsx`, `customer-pwa/src/kiosk/screens/DetailsScreen.jsx` (none) ; extend api mocks in the two full-render tests.

**Interfaces:** KioskApp holds `loyalty` + `redeemOn`; passes to CartScreen; includes `loyaltyRedeemPoints` in the order payload.

- [ ] **Step 1:** Import `redeemPreview`. Add state `const [loyalty, setLoyalty] = useState(null);` and `const [redeemOn, setRedeemOn] = useState(false);`. Reset both in `resetToAttract`.
- [ ] **Step 2:** Where `identifyCustomer` results are handled (the device-recognize effect + `submitUsualPhone`), when `config?.loyaltyEnabled` set `setLoyalty({ points: res?.customer?.loyaltyPoints ?? 0, perPoint: config?.loyaltyRedeemPerPoint ?? 0, min: config?.loyaltyMinRedeem ?? 0 })`. (These identify calls already run; extend them.)
- [ ] **Step 3:** Cart render: pass `loyalty={loyalty}`, `redeemOn={redeemOn}`, `onToggleRedeem={setRedeemOn}`, `onIdentify={() => setUsualPrompt(true)}` (reuse the existing phone prompt; on success it already calls identify + can set loyalty + `customer.phone`). Ensure the prompt's success path also sets `customer.phone` so the order carries it.
- [ ] **Step 4:** In `buildKioskOrderPayload` calls (or where the payload is built), add `loyaltyRedeemPoints`: when `redeemOn`, `redeemPreview(loyalty.points, cart.total, loyalty.perPoint, loyalty.min).points || undefined`. Confirm `customerPhone` is included.
- [ ] **Step 5:** Extend the api mock in `kioskApp.order.test.jsx` + `kioskApp.reset.test.jsx` if identify is newly invoked there (only if needed). Parse-check + full kiosk suite:
  `./node_modules/.bin/esbuild src/kiosk/KioskApp.jsx --format=esm >/dev/null && nvm use 22 && npx vitest run src/kiosk/__tests__/`
- [ ] **Step 6: Commit** `feat(kiosk): wire loyalty balance + redeem into KioskApp`.

---

## Self-Review

- **Spec coverage:** identify points → T1; config params → T2; createOrder redeem → T3; client preview → T4; cart UI → T5; wiring → T6. ✅
- **Server-is-truth:** client `redeemPreview` mirrors `previewRedeem`; `createOrder` re-validates + clamps; raced/invalid → skip (no 500). ✅
- **Reuse:** `resolveCustomer`/`previewRedeem`/`commitRedeem` already imported; mirror `createManualOrder`. No new Order field. ✅
- **Safety:** `node --check` mandated on order.controller + public.controller edits (dup-import lesson); `commitRedeem` best-effort post-save. ✅
- **Testability:** T3 has an extraction fallback if the full order supertest is too heavy; pure `redeemPreview` + `CartScreen` are unit-tested; KioskApp wiring parse-checked + suite-guarded. ✅
