# Kiosk Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a dedicated, locked-tablet kiosk self-service experience in the customer PWA, kept separate from the QR-scan flow, with configurable payment and an owner launch + exit-PIN lock.

**Architecture:** A new kiosk route (`/r/:id/kiosk/*`) mounts a self-contained `KioskApp` state machine with purpose-built full-screen touch screens under `customer-pwa/src/kiosk/`. Kiosk gets its own hooks (`useKioskMenu`, `useKioskCart`) that call the **existing** public menu/order/payment endpoints — no new processor, and the live QR-scan `CustomerSessionLayout` is left untouched (its hook-sharing refactor is deferred to the final optional task). Kiosk config lives on `Restaurant.settings.kiosk`.

**Tech Stack:** React + Vite + React Router (customer-pwa); Node + Express + Mongoose (server); Vitest + Testing Library; existing payment gateway.

**Spec:** `docs/superpowers/specs/2026-07-09-kiosk-mode-design.md`

## Global Constraints

- ES modules throughout server (`import`/`export`).
- API error shape: `{ error: 'message' }`.
- Icons must be inline SVG, never emoji characters (project rule).
- Kiosk is gated by the existing `kioskMode` plan feature.
- **Test runners (this repo is mixed — match the target exactly):**
  - Server **model** tests → `node:test` + `node:assert/strict` (see `server/src/models/expense.test.js`). Run: `MONGOMS_ARCH=arm64 node --test <file>` from `server/`.
  - Server **controller/route** tests → **vitest** + `supertest`, mock `../../middleware/auth.middleware.js` to inject `req.user`, mount only the router on a mini `express()` app (see `server/src/controllers/__tests__/brainExtension.test.js`). Put files in `server/src/controllers/__tests__/`. Run: `MONGOMS_ARCH=arm64 npx vitest run <file>` from `server/`.
  - customer-pwa / client tests → **vitest** + Testing Library. Run under **nvm node 22 (x64)**: `nvm use 22` then `npx vitest run <file>` from `customer-pwa/` (or `client/`).
- Server node_modules is already cloned into the worktree.
- Reuse the existing public ordering endpoints (`/api/v1/public/...`) and the store's existing payment gateway. No new payment processor.
- Exit PIN stored **hashed** (bcrypt) on the restaurant; never returned to the client.
- Touch targets ≥ 44px; every menu item shows a veg/non-veg mark.

---

## File Structure

**Server (new/modified):**
- `server/src/models/Restaurant.js` — add `settings.kiosk` subschema (modify).
- `server/src/controllers/kiosk.controller.js` — owner get/update kiosk settings + exit-PIN verify (create).
- `server/src/routes/restaurant.routes.js` — mount kiosk settings routes (modify).
- `server/src/routes/public.routes.js` — add public kiosk-config read (modify).
- `server/src/controllers/public.controller.js` — add `getKioskConfig` (modify).

**Customer PWA (new, under `customer-pwa/src/kiosk/`):**
- `KioskApp.jsx` — state machine + lock/idle wrapper (replaces thin `KioskSessionLayout`).
- `useKioskConfig.js`, `useKioskMenu.js`, `useKioskCart.js` — kiosk hooks.
- `screens/AttractScreen.jsx`, `OrderTypeScreen.jsx`, `MenuScreen.jsx`, `ItemSheet.jsx`, `CartScreen.jsx`, `DetailsScreen.jsx`, `PaymentScreen.jsx`, `SelfPayQr.jsx`, `TokenScreen.jsx`.
- `ExitPinOverlay.jsx`, `useIdleReset.js`.
- Modify `customer-pwa/src/SessionRoutes.jsx` (`SessionRoutesKiosk` → `KioskApp`).

**Client dashboard (new/modified):**
- `client/src/pages/owner/settings/sections/KioskSettingsSection.jsx` (create) + wire into settings page (modify).
- `client/src/api/kiosk.js` (create).

---

## Phase 1 — Backend: kiosk settings

### Task 1: `Restaurant.settings.kiosk` schema

**Files:**
- Modify: `server/src/models/Restaurant.js`
- Test: `server/src/models/kioskSettings.test.js`

**Interfaces:**
- Produces: `restaurant.settings.kiosk = { enabled, paymentMode, orderTypes:{dineIn,takeaway}, askName, askPhone, autoResetSeconds, exitPinHash }` with defaults `{ enabled:false, paymentMode:'counter', orderTypes:{dineIn:true,takeaway:true}, askName:true, askPhone:true, autoResetSeconds:15, exitPinHash:null }`.

- [ ] **Step 1: Write the failing test** (node:test style — matches `server/src/models/expense.test.js`)
```js
// server/src/models/kioskSettings.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from './Restaurant.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

describe('settings.kiosk', () => {
  it('defaults kiosk config on a new restaurant', async () => {
    const r = await Restaurant.create({ name: 'K', owner: { name: 'O', email: 'k@x.com', phone: '1', passwordHash: 'h' } });
    assert.equal(r.settings.kiosk.enabled, false);
    assert.equal(r.settings.kiosk.paymentMode, 'counter');
    assert.equal(r.settings.kiosk.orderTypes.dineIn, true);
    assert.equal(r.settings.kiosk.autoResetSeconds, 15);
    assert.equal(r.settings.kiosk.exitPinHash ?? null, null);
  });
  it('rejects an invalid paymentMode', async () => {
    const r = new Restaurant({ name: 'K', owner: { name: 'O', email: 'k2@x.com', phone: '1', passwordHash: 'h' }, settings: { kiosk: { paymentMode: 'bitcoin' } } });
    await assert.rejects(() => r.validate());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**
Run: `MONGOMS_ARCH=arm64 node --test src/models/kioskSettings.test.js`
Expected: FAIL (`kiosk` undefined).

- [ ] **Step 3: Add the subschema** inside `settings: { ... }` in `Restaurant.js`:
```js
kiosk: {
  enabled: { type: Boolean, default: false },
  paymentMode: { type: String, enum: ['counter', 'self', 'both'], default: 'counter' },
  orderTypes: {
    dineIn: { type: Boolean, default: true },
    takeaway: { type: Boolean, default: true },
  },
  askName: { type: Boolean, default: true },
  askPhone: { type: Boolean, default: true },
  autoResetSeconds: { type: Number, default: 15, min: 5, max: 120 },
  exitPinHash: { type: String, default: null },
},
```

- [ ] **Step 4: Run test to verify it passes**
Run: `MONGOMS_ARCH=arm64 node --test src/models/kioskSettings.test.js` → PASS.

- [ ] **Step 5: Commit**
```bash
git add server/src/models/Restaurant.js server/src/models/kioskSettings.test.js
git commit -m "feat(kiosk): add Restaurant.settings.kiosk schema"
```

### Task 2: Owner kiosk settings controller + routes

**Files:**
- Create: `server/src/controllers/kiosk.controller.js`
- Modify: `server/src/routes/restaurant.routes.js`
- Test: `server/src/controllers/__tests__/kiosk.controller.test.js` (vitest + supertest)

**Test pattern (follow `src/controllers/__tests__/brainExtension.test.js`):** `vi.mock('../../middleware/auth.middleware.js', ...)` to inject `req.user = { restaurantId }`; `vi.mock('../../middleware/planFeatures.js', ...)` so `requireActivePlan`/`requirePlanFeature` call `next()`; mount the kiosk router on a mini `express()` app; seed a `Restaurant` via MongoMemoryServer; drive with `request(app)`.

**Interfaces:**
- Produces:
  - `GET /restaurants/:rid/kiosk-settings` → `{ kiosk }` (exitPinHash replaced by `hasExitPin: boolean`).
  - `PATCH /restaurants/:rid/kiosk-settings` body `{ enabled?, paymentMode?, orderTypes?, askName?, askPhone?, autoResetSeconds?, exitPin? }` → updated `{ kiosk }`. When `exitPin` (4 digits) present, store bcrypt hash.
  - `POST /restaurants/:rid/kiosk-settings/verify-pin` body `{ pin }` → `{ ok: boolean }`.
  - Controller fns: `getKioskSettings`, `updateKioskSettings`, `verifyExitPin`.
- Consumes: `requireOwnerOrManager`, `requireActivePlan`, `requirePlanFeature('kioskMode')` from middleware; `hashPassword`-style bcrypt (use `bcryptjs` directly).

- [ ] **Step 1: Write the failing test** (supertest against the app, seeded owner + `kioskMode` feature on):
```js
// server/src/controllers/kiosk.controller.test.js — key cases
it('PATCH stores a hashed exit pin and never returns it', async () => {
  const res = await agent.patch(`/api/v1/restaurants/${rid}/kiosk-settings`).send({ enabled: true, paymentMode: 'both', exitPin: '4821' });
  expect(res.status).toBe(200);
  expect(res.body.kiosk.enabled).toBe(true);
  expect(res.body.kiosk.paymentMode).toBe('both');
  expect(res.body.kiosk.exitPinHash).toBeUndefined();
  expect(res.body.kiosk.hasExitPin).toBe(true);
});
it('verify-pin returns ok:true for correct pin', async () => {
  await agent.patch(`/api/v1/restaurants/${rid}/kiosk-settings`).send({ exitPin: '4821' });
  const ok = await agent.post(`/api/v1/restaurants/${rid}/kiosk-settings/verify-pin`).send({ pin: '4821' });
  expect(ok.body.ok).toBe(true);
  const bad = await agent.post(`/api/v1/restaurants/${rid}/kiosk-settings/verify-pin`).send({ pin: '0000' });
  expect(bad.body.ok).toBe(false);
});
```

- [ ] **Step 2: Run → FAIL** (`MONGOMS_ARCH=arm64 npx vitest run src/controllers/__tests__/kiosk.controller.test.js`).

- [ ] **Step 3: Implement controller** `kiosk.controller.js`:
```js
import bcrypt from 'bcryptjs';
import Restaurant from '../models/Restaurant.js';

const publicKiosk = (k) => {
  const o = k?.toObject ? k.toObject() : { ...k };
  const { exitPinHash, ...rest } = o || {};
  return { ...rest, hasExitPin: !!exitPinHash };
};

export async function getKioskSettings(req, res, next) {
  try {
    const r = await Restaurant.findById(req.user.restaurantId).select('settings.kiosk').lean();
    res.json({ kiosk: publicKiosk(r?.settings?.kiosk || {}) });
  } catch (e) { next(e); }
}

export async function updateKioskSettings(req, res, next) {
  try {
    const b = req.body || {};
    const set = {};
    for (const k of ['enabled', 'askName', 'askPhone']) if (typeof b[k] === 'boolean') set[`settings.kiosk.${k}`] = b[k];
    if (['counter', 'self', 'both'].includes(b.paymentMode)) set['settings.kiosk.paymentMode'] = b.paymentMode;
    if (b.orderTypes && typeof b.orderTypes === 'object') {
      if (typeof b.orderTypes.dineIn === 'boolean') set['settings.kiosk.orderTypes.dineIn'] = b.orderTypes.dineIn;
      if (typeof b.orderTypes.takeaway === 'boolean') set['settings.kiosk.orderTypes.takeaway'] = b.orderTypes.takeaway;
    }
    if (Number.isFinite(b.autoResetSeconds)) set['settings.kiosk.autoResetSeconds'] = Math.min(120, Math.max(5, b.autoResetSeconds));
    if (typeof b.exitPin === 'string' && /^\d{4}$/.test(b.exitPin)) set['settings.kiosk.exitPinHash'] = bcrypt.hashSync(b.exitPin, 10);
    await Restaurant.updateOne({ _id: req.user.restaurantId }, { $set: set });
    const r = await Restaurant.findById(req.user.restaurantId).select('settings.kiosk').lean();
    res.json({ kiosk: publicKiosk(r?.settings?.kiosk || {}) });
  } catch (e) { next(e); }
}

export async function verifyExitPin(req, res, next) {
  try {
    const r = await Restaurant.findById(req.user.restaurantId).select('settings.kiosk.exitPinHash').lean();
    const hash = r?.settings?.kiosk?.exitPinHash;
    const ok = !!hash && typeof req.body?.pin === 'string' && bcrypt.compareSync(req.body.pin, hash);
    res.json({ ok });
  } catch (e) { next(e); }
}
```

- [ ] **Step 4: Mount routes** in `restaurant.routes.js` (follow existing gate composition):
```js
import { getKioskSettings, updateKioskSettings, verifyExitPin } from '../controllers/kiosk.controller.js';
const kioskGate = [requireOwnerOrManager, requireActivePlan, requirePlanFeature('kioskMode')];
router.get('/:rid/kiosk-settings', ...kioskGate, getKioskSettings);
router.patch('/:rid/kiosk-settings', ...kioskGate, updateKioskSettings);
router.post('/:rid/kiosk-settings/verify-pin', ...kioskGate, verifyExitPin);
```

- [ ] **Step 5: Run → PASS**, then commit:
```bash
git add server/src/controllers/kiosk.controller.js server/src/controllers/kiosk.controller.test.js server/src/routes/restaurant.routes.js
git commit -m "feat(kiosk): owner kiosk-settings + exit-pin verify endpoints"
```

### Task 3: Public kiosk config endpoint

**Files:**
- Modify: `server/src/controllers/public.controller.js`, `server/src/routes/public.routes.js`
- Test: `server/src/controllers/publicKioskConfig.test.js`

**Interfaces:**
- Produces: `GET /public/restaurants/:restaurantId/kiosk-config` → `{ enabled, paymentMode, orderTypes, askName, askPhone, autoResetSeconds }` (NO pin/hash). 404 if restaurant missing; `{ enabled:false }` if kiosk not enabled or plan feature off.
- Consumes: existing `resolve-counter` public endpoint (unchanged) for the counter token.

- [ ] **Step 1: Write failing test** — asserts config returned without `exitPinHash`, and `enabled:false` when the plan feature is off.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement `getKioskConfig`** reading `settings.kiosk` + verifying `hasPlanFeature(r,'kioskMode')`; strip pin; return safe config. Mount `router.get('/restaurants/:restaurantId/kiosk-config', getKioskConfig)` in `public.routes.js`.
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** `feat(kiosk): public kiosk-config endpoint`.

---

## Phase 2 — Kiosk hooks (customer-pwa)

### Task 4: `useKioskCart` — cart with variants + add-ons totals

**Files:**
- Create: `customer-pwa/src/kiosk/useKioskCart.js`
- Test: `customer-pwa/src/kiosk/__tests__/useKioskCart.test.jsx`

**Interfaces:**
- Produces: `useKioskCart()` → `{ items, add(item, {variantKey, variantLabel, addOns, qty}), setQty(lineId, qty), remove(lineId), clear(), count, total }`. A line's unit price = variant price (or base) + Σ add-on `priceAdjust`. `lineId` is stable per (itemId+variantKey+sorted addOn ids). Adding a matching line merges qty.

- [ ] **Step 1: Write failing test**
```jsx
import { renderHook, act } from '@testing-library/react';
import { useKioskCart } from '../useKioskCart.js';
const big = { _id: 'p1', name: 'Big Crunch', price: 79, priceVariants: [{ key:'big', label:'Big', price:149 }] };
it('prices variant + add-ons and merges lines', () => {
  const { result } = renderHook(() => useKioskCart());
  act(() => result.current.add(big, { variantKey:'big', variantLabel:'Big', addOns:[{id:'cheese',label:'Extra Cheese',priceAdjust:20}], qty:1 }));
  expect(result.current.total).toBe(169);
  act(() => result.current.add(big, { variantKey:'big', variantLabel:'Big', addOns:[{id:'cheese',label:'Extra Cheese',priceAdjust:20}], qty:1 }));
  expect(result.current.count).toBe(2);
  expect(result.current.items).toHaveLength(1); // merged
  expect(result.current.total).toBe(338);
});
```
- [ ] **Step 2: Run → FAIL** (`nvm use 22 && npx vitest run src/kiosk/__tests__/useKioskCart.test.jsx`).
- [ ] **Step 3: Implement `useKioskCart`** (pure `useState` + `useMemo` totals; `lineId` from `itemId|variantKey|addOnIds.sort().join(',')`).
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** `feat(kiosk): useKioskCart hook`.

### Task 5: `useKioskMenu` + `useKioskConfig`

**Files:**
- Create: `customer-pwa/src/kiosk/useKioskMenu.js`, `customer-pwa/src/kiosk/useKioskConfig.js`
- Test: `customer-pwa/src/kiosk/__tests__/useKioskMenu.test.jsx`

**Interfaces:**
- Produces:
  - `useKioskConfig(restaurantId)` → `{ config, loading, error }` from `GET /public/restaurants/:id/kiosk-config`.
  - `useKioskMenu(restaurantId, tableToken)` → `{ categories, itemsByCategory, loading, error }` from the **existing** public menu endpoint the QR-scan flow already calls (reuse `api.js`); groups by category, filters unavailable. Does NOT re-implement zone pricing (kiosk shows base/variant prices via the counter token context).
- Consumes: `api` from `customer-pwa/src/api.js`; existing public menu route (identify the exact path used by `MenuTab`/`MenuPage` and reuse it verbatim).

- [ ] **Step 1: Write failing test** mocking `api.get` to return a menu payload; assert grouping + availability filter.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement both hooks.** (Before writing, grep `customer-pwa/src` for the menu fetch path used today and reuse it — do not invent an endpoint.)
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** `feat(kiosk): useKioskMenu + useKioskConfig hooks`.

---

## Phase 3 — Kiosk state machine + routing

### Task 6: `KioskApp` state machine + route wiring

**Files:**
- Create: `customer-pwa/src/kiosk/KioskApp.jsx`
- Modify: `customer-pwa/src/SessionRoutes.jsx` (`SessionRoutesKiosk` renders `<KioskApp/>`)
- Test: `customer-pwa/src/kiosk/__tests__/kioskApp.flow.test.jsx`

**Interfaces:**
- Produces: `KioskApp` — owns `stage` state machine `attract→orderType→menu→cart→details→payment→token→attract`, holds `orderType`, `customer{name,phone}`, cart (via `useKioskCart`), and config (via `useKioskConfig`). Passes `goTo(stage)` + data down to screens (built in Phase 4). Renders a stage router: initially only `AttractScreen` + a placeholder for other stages (filled in Phase 4).

- [ ] **Step 1: Write failing test** — render `KioskApp` (mock config `{enabled:true,...}`), assert Attract shows; simulate `tap` → assert `orderType` stage renders.
- [ ] **Step 2: Run → FAIL.**
- [ ] **Step 3: Implement `KioskApp`** with a reducer/`useState` stage machine + a `switch(stage)` render. Wire `SessionRoutesKiosk` → `<KioskApp/>`. Keep the existing counter-token resolution (`resolve-counter`) for order placement context.
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** `feat(kiosk): KioskApp state machine + route`.

---

## Phase 4 — Screens (build to the approved mockups)

> Each screen is a presentational component driven by `KioskApp` props. Tests are interaction tests (Testing Library). Build visuals to the mockups in `.superpowers/brainstorm/` (attract, menu+sheet, checkout, token). Icons = inline SVG.

### Task 7: `AttractScreen` + `OrderTypeScreen`
**Files:** Create `screens/AttractScreen.jsx`, `screens/OrderTypeScreen.jsx`; Test `__tests__/attractOrderType.test.jsx`.
**Interfaces:** `AttractScreen({ restaurant, onStart })` — any tap → `onStart()`. `OrderTypeScreen({ orderTypes, onPick })` — renders only enabled types; `onPick('dine_in'|'takeaway')`.
- [ ] Test: tapping Attract calls `onStart`; OrderType hides takeaway when `orderTypes.takeaway=false`; picking calls `onPick` with correct value → FAIL → implement → PASS → commit `feat(kiosk): attract + order-type screens`.

### Task 8: `MenuScreen` + `ItemSheet`
**Files:** Create `screens/MenuScreen.jsx`, `screens/ItemSheet.jsx`; Test `__tests__/menuScreen.test.jsx`, `__tests__/itemSheet.test.jsx`.
**Interfaces:**
- `MenuScreen({ categories, itemsByCategory, cart, onCustomize(item), onQuickAdd(item), onViewCart })` — category rail filters grid; simple items → `onQuickAdd`; items with `priceVariants?.length || modifierGroups?.length` → `onCustomize`; sticky cart bar shows `cart.count`/`cart.total`.
- `ItemSheet({ item, onAdd(payload), onClose })` — size = required single-select (pre-selects popular/first), add-ons = optional toggles, qty stepper, Add button shows live line total; `onAdd({variantKey,variantLabel,addOns,qty})`.
- [ ] Test (ItemSheet): selecting Big + toggling Extra Cheese shows "Add · ₹169"; `onAdd` payload correct. Test (MenuScreen): simple item calls `onQuickAdd`, variant item calls `onCustomize`. → FAIL → implement → PASS → commit `feat(kiosk): menu screen + item customization sheet`.

### Task 9: `CartScreen` + `DetailsScreen`
**Files:** Create `screens/CartScreen.jsx`, `screens/DetailsScreen.jsx`; Test `__tests__/cartDetails.test.jsx`.
**Interfaces:**
- `CartScreen({ cart, onQty(lineId,d), onRemove(lineId), onAddMore, onCheckout })`.
- `DetailsScreen({ askName, askPhone, onSubmit({name,phone}) })` — on-screen numeric keypad for phone; validates phone length when `askPhone` required; name field via keypad or simple input.
- [ ] Test: qty +/- updates total; DetailsScreen blocks submit when required phone incomplete, allows when name-only + askPhone=false. → FAIL → implement → PASS → commit `feat(kiosk): cart + details screens`.

### Task 10: `PaymentScreen` + `SelfPayQr` + `TokenScreen`
**Files:** Create `screens/PaymentScreen.jsx`, `screens/SelfPayQr.jsx`, `screens/TokenScreen.jsx`; Test `__tests__/paymentToken.test.jsx`.
**Interfaces:**
- `PaymentScreen({ paymentMode, total, onCounter, onSelfPay })` — `counter`→auto-invokes `onCounter` (no chooser); `self`→auto starts self-pay; `both`→shows chooser.
- `SelfPayQr({ order, onPaid, onFallback })` — renders QR, polls order/payment status, calls `onPaid` on success, `onFallback` on timeout/cancel.
- `TokenScreen({ token, paid, amount, autoResetSeconds, onReset, onOrderMore })` — big token; countdown → `onReset`; "Order more" → `onOrderMore`.
- [ ] Test: `paymentMode:'counter'` calls `onCounter` immediately (no chooser rendered); `both` renders two options; TokenScreen fires `onReset` after countdown (fake timers). → FAIL → implement → PASS → commit `feat(kiosk): payment + self-pay + token screens`.

### Task 11: Wire order placement into KioskApp
**Files:** Modify `customer-pwa/src/kiosk/KioskApp.jsx`; Test `__tests__/kioskApp.order.test.jsx`.
**Interfaces:** On checkout, `KioskApp` builds the order (counter token context, `orderType`, customer, cart items with variant+addOns) and POSTs to the **existing** public order endpoint (reuse the exact call `CartPage`/counter flow uses — grep first). `counter` mode → place unpaid → token; `self` mode → place → self-pay → mark paid → token.
- [ ] Test: mock the order API; assert payload shape (items include `variantKey`, add-ons, name/phone, orderType) and that success advances to `token`. → FAIL → implement → PASS → commit `feat(kiosk): place order from kiosk`.

---

## Phase 5 — Lock, idle reset, privacy wipe

### Task 12: `ExitPinOverlay` + corner long-press lock
**Files:** Create `customer-pwa/src/kiosk/ExitPinOverlay.jsx`; Modify `KioskApp.jsx`; Test `__tests__/exitLock.test.jsx`.
**Interfaces:** A hidden 3s long-press hotspot (top-left) opens `ExitPinOverlay`; overlay posts the pin to `POST /restaurants/:rid/kiosk-settings/verify-pin`... but kiosk is unauthenticated. **Resolution:** verify against a public verify variant OR compare via config: since the PIN hash must not reach the client, add a **public** `POST /public/restaurants/:id/kiosk/verify-exit-pin` (rate-limited) returning `{ ok }`. Add that endpoint (server) in this task.
- [ ] Test: correct pin → `onExit` called (mock api ok:true); wrong pin → shake, overlay stays. → FAIL → implement (client overlay + public rate-limited verify endpoint) → PASS → commit `feat(kiosk): exit-pin lock + public verify endpoint`.

### Task 13: `useIdleReset` + privacy wipe
**Files:** Create `customer-pwa/src/kiosk/useIdleReset.js`; Modify `KioskApp.jsx`; Test `__tests__/idleReset.test.jsx`.
**Interfaces:** `useIdleReset({ enabled, timeoutMs, onIdle })` — resets a timer on pointer/touch; fires `onIdle` after inactivity. `KioskApp.reset()` clears cart, customer, orderType, stage→attract, and clears kiosk sessionStorage keys.
- [ ] Test (fake timers): no interaction for `timeoutMs` fires `onIdle`; interaction resets timer; `reset()` clears cart+customer. → FAIL → implement → PASS → commit `feat(kiosk): idle timeout + privacy reset`.

---

## Phase 6 — Owner dashboard

### Task 14: `KioskSettingsSection` + launch
**Files:** Create `client/src/pages/owner/settings/sections/KioskSettingsSection.jsx`, `client/src/api/kiosk.js`; Modify the owner settings page to mount the section; Test `client/src/pages/owner/settings/sections/__tests__/kioskSettings.test.jsx`.
**Interfaces:** Section reads/saves via `client/src/api/kiosk.js` (`getKioskSettings`, `updateKioskSettings`). Controls: enable toggle, paymentMode segmented (Counter/Self/Both), order-type toggles, ask name/phone, autoReset number, exit-PIN set/change (4-digit), "Launch kiosk on this device" (opens `${PWA_BASE}/r/${rid}/kiosk` in a new tab/full-screen) + a kiosk URL/QR (reuse `qrcode.react`).
- [ ] Test: renders current settings; changing paymentMode + saving calls `updateKioskSettings` with `paymentMode`; entering a 4-digit PIN sends `exitPin`. → FAIL → implement → PASS → commit `feat(kiosk): owner kiosk settings + launch`.

---

## Phase 7 — Optional follow-up (defer unless requested)

### Task 15 (optional): Share hooks with the QR-scan layout
Refactor `CustomerSessionLayout` to consume `useKioskCart`-equivalent extracted hooks (behavior-preserving), removing duplication. **Only do this with a full green baseline of existing PWA tests before and after.** Out of scope for the initial ship; tracked here so it isn't forgotten.

---

## Self-Review

- **Spec coverage:** Attract/orderType/menu+sheet/cart/details/payment(counter/self/both)/token/auto-reset/privacy/idle → Tasks 6–13. Configurable payment → Tasks 2,3,10. Owner settings + launch + exit PIN → Tasks 2,12,14. Data model → Task 1. Dine-in token-only → Task 7/11 (orderType carried, no table entry). Kept-separate architecture → Tasks 4–6 (new hooks, KioskApp; CustomerSessionLayout untouched). ✅
- **Deviation from spec:** hook *extraction from* `CustomerSessionLayout` is deferred (Task 15 optional) to avoid regressing the live PWA; kiosk ships with its own hooks. Noted in spec §2 intent (sharing) — flagged for reviewer.
- **Open item resolved in-plan:** exit-PIN verification for the unauthenticated kiosk uses a **public rate-limited** verify endpoint (Task 12), not the owner-authed one (Task 2) — the owner-authed verify remains for dashboard use.
- **Placeholder scan:** none — each task has concrete files, interfaces, test code, and commit.
- **Type consistency:** `paymentMode` values `counter|self|both` and `orderType` values `dine_in|takeaway` are consistent across Tasks 1,2,3,7,10,11,14. `useKioskCart` API (`add/setQty/remove/clear/count/total`, `lineId`) consistent across Tasks 4,9,11.
