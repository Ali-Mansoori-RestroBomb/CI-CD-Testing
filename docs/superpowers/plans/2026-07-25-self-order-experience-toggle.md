# Self-Order Experience Toggle — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let owners choose (store-wide) whether the self-order QR opens the standard PWA menu or the branded kiosk-style UI on the customer's phone — via one setting, a phone-adapted `KioskApp` mode, and a counter-route branch.

**Architecture:** New `settings.selfOrderQr.experience` (`standard`|`kiosk`, default `standard`) is exposed in the public config the counter route already reads. `SessionRoutesCounter` branches on it: `kiosk` → `<KioskApp mode="phone">` (tablet-only bits gated off), `standard` → today's `CustomerSessionLayout`. All mode/branch decisions live in small pure helpers so they're unit-tested without rendering heavy components.

**Tech Stack:** Node + Express + Mongoose (server, ES modules); React + Vite (customer-pwa, client); server tests = vitest + supertest; PWA/client tests = vitest under nvm node 22.

**Spec:** `docs/superpowers/specs/2026-07-25-self-order-experience-toggle-design.md`

## Global Constraints

- ES modules server-side. API error shape `{ error: 'message' }`. Icons inline SVG, never emoji.
- `experience` enum is exactly `['standard','kiosk']`, default `'standard'`. Unknown values are ignored (whitelist), never 4xx.
- `mode="tablet"` must preserve today's `KioskApp` behavior byte-for-byte; only `mode="phone"` changes anything.
- Config fetch failure on the counter route must fall back to `'standard'` (never blank-screen).
- **Test runners:** server → `MONGOMS_ARCH=arm64 node node_modules/vitest/vitest.mjs run <file>`; customer-pwa/client → `nvm use 22` then `npx vitest run <file>`.

## Exact anchors (verified)

- Setting: `server/src/models/Restaurant.js` `settings.selfOrderQr` (added by the wallet feature).
- `patchMe` selfOrderQr whitelist: `server/src/controllers/restaurant.controller.js` (the `if (incoming.selfOrderQr ...)` block).
- Public config: `server/src/controllers/public.controller.js` — `getKioskConfig` (`selfOrderPaymentMode` in both return branches) + `getPublicMenu` (`settings.selfOrderPaymentMode`).
- Counter route: `customer-pwa/src/SessionRoutes.jsx` `SessionRoutesCounter` → `<CustomerSessionLayout counterOnly />`.
- Kiosk: `customer-pwa/src/kiosk/KioskApp.jsx` — `useState('attract')` (line ~106), `useIdleReset({ enabled: stage !== 'attract' })` (~225), exit-PIN pointer handlers (~557), `ExitPinOverlay` render (~562).
- Config hook: `customer-pwa/src/kiosk/useKioskConfig.js`.
- Owner card: `client/src/components/owner/SelfOrderQrCard.jsx`, mounted in `client/src/pages/owner/TablesPage.jsx` (gated `showSelfOrderQr`).

---

## Task 1: Server — `experience` setting + patchMe + public config

**Files:**
- Modify: `server/src/models/Restaurant.js`, `server/src/controllers/restaurant.controller.js`, `server/src/controllers/public.controller.js`
- Test: `server/src/controllers/__tests__/selfOrderExperience.test.js`

**Interfaces:**
- Produces: `settings.selfOrderQr.experience` (`standard`|`kiosk`, default `standard`); `patchMe` accepts it; `getKioskConfig` + `getPublicMenu` expose `selfOrderExperience`.

- [ ] **Step 1: Write the failing test** (vitest + supertest; mock auth injecting `req.user.restaurantId`; mirror `selfOrderQrConfig.test.js`):

```js
// selfOrderExperience.test.js — key cases
test('patchMe stores a valid experience', async () => {
  const res = await request(ownerApp()).patch('/api/v1/restaurants/me')
    .send({ settings: { selfOrderQr: { experience: 'kiosk' } } });
  expect(res.status).toBe(200);
  const r = await Restaurant.findById(rid).lean();
  expect(r.settings.selfOrderQr.experience).toBe('kiosk');
});
test('patchMe ignores an invalid experience (keeps default)', async () => {
  await request(ownerApp()).patch('/api/v1/restaurants/me')
    .send({ settings: { selfOrderQr: { experience: 'hologram' } } });
  const r = await Restaurant.findById(rid).lean();
  expect(r.settings.selfOrderQr.experience).toBe('standard');
});
test('kiosk-config exposes selfOrderExperience', async () => {
  await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.selfOrderQr.experience': 'kiosk' } });
  const res = await request(publicApp()).get(`/api/v1/public/restaurants/${rid}/kiosk-config`);
  expect(res.body.selfOrderExperience).toBe('kiosk');
});
```

- [ ] **Step 2: Run → FAIL.** `MONGOMS_ARCH=arm64 node node_modules/vitest/vitest.mjs run src/controllers/__tests__/selfOrderExperience.test.js`

- [ ] **Step 3a: Schema** — in `Restaurant.js` `selfOrderQr`, add beside `paymentMode`:
```js
        experience: { type: String, enum: ['standard', 'kiosk'], default: 'standard' },
```

- [ ] **Step 3b: patchMe** — in the existing `if (incoming.selfOrderQr ...)` block, add before the merge:
```js
        if (['standard', 'kiosk'].includes(incoming.selfOrderQr.experience)) {
          validSO.experience = incoming.selfOrderQr.experience;
        }
```

- [ ] **Step 3c: getKioskConfig** — compute once and add to BOTH return objects (mirror `selfOrderPaymentMode`):
```js
    const selfOrderExperience = restaurant.settings?.selfOrderQr?.experience ?? 'standard';
```
add `selfOrderExperience` to the `{ enabled: false, selfOrderPaymentMode }` return AND the main return.

- [ ] **Step 3d: getPublicMenu** — in the returned `settings` object add:
```js
        selfOrderExperience: restaurant.settings?.selfOrderQr?.experience ?? 'standard',
```
(the `settings.selfOrderQr` field is already in the `.select(...)` from the wallet feature — confirm; if not, add `settings.selfOrderQr`.)

- [ ] **Step 4: Run → PASS.**

- [ ] **Step 5: Commit** `feat(self-order): add selfOrderQr.experience setting + config exposure`.

---

## Task 2: PWA — kiosk-mode decision helpers

**Files:**
- Create: `customer-pwa/src/kiosk/kioskMode.js`
- Test: `customer-pwa/src/kiosk/__tests__/kioskMode.test.js`

**Interfaces:**
- Produces (all pure):
  - `resolveCounterExperience(config)` → `'kiosk' | 'standard'` (config `.selfOrderExperience`; default `'standard'` when missing/unknown).
  - `initialKioskStage(mode)` → `mode === 'phone' ? 'orderType' : 'attract'`.
  - `idleEnabled(mode, stage)` → `mode === 'tablet' && stage !== 'attract'`.
  - `showExitHotspot(mode)` → `mode === 'tablet'`.

- [ ] **Step 1: Write the failing test**
```js
import { describe, it, expect } from 'vitest';
import { resolveCounterExperience, initialKioskStage, idleEnabled, showExitHotspot } from '../kioskMode.js';

describe('resolveCounterExperience', () => {
  it('kiosk when set', () => expect(resolveCounterExperience({ selfOrderExperience: 'kiosk' })).toBe('kiosk'));
  it('standard by default', () => {
    expect(resolveCounterExperience({})).toBe('standard');
    expect(resolveCounterExperience(null)).toBe('standard');
    expect(resolveCounterExperience({ selfOrderExperience: 'weird' })).toBe('standard');
  });
});
describe('kiosk mode gates', () => {
  it('initial stage', () => {
    expect(initialKioskStage('phone')).toBe('orderType');
    expect(initialKioskStage('tablet')).toBe('attract');
  });
  it('idle only on tablet past attract', () => {
    expect(idleEnabled('tablet', 'menu')).toBe(true);
    expect(idleEnabled('tablet', 'attract')).toBe(false);
    expect(idleEnabled('phone', 'menu')).toBe(false);
  });
  it('exit hotspot only on tablet', () => {
    expect(showExitHotspot('tablet')).toBe(true);
    expect(showExitHotspot('phone')).toBe(false);
  });
});
```

- [ ] **Step 2: Run → FAIL** (`nvm use 22 && npx vitest run src/kiosk/__tests__/kioskMode.test.js`).

- [ ] **Step 3: Implement `kioskMode.js`**
```js
export function resolveCounterExperience(config) {
  return config?.selfOrderExperience === 'kiosk' ? 'kiosk' : 'standard';
}
export function initialKioskStage(mode) {
  return mode === 'phone' ? 'orderType' : 'attract';
}
export function idleEnabled(mode, stage) {
  return mode === 'tablet' && stage !== 'attract';
}
export function showExitHotspot(mode) {
  return mode === 'tablet';
}
```

- [ ] **Step 4: Run → PASS.**

- [ ] **Step 5: Commit** `feat(kiosk): pure mode-decision helpers for phone vs tablet`.

---

## Task 3: PWA — `KioskApp` honors `mode` + counter route branches

**Files:**
- Modify: `customer-pwa/src/kiosk/KioskApp.jsx` (accept `mode` prop, wire the helpers)
- Modify: `customer-pwa/src/SessionRoutes.jsx` (`SessionRoutesCounter` gate)
- Test: `customer-pwa/src/kiosk/__tests__/kioskPhoneMode.test.jsx`

**Interfaces:**
- Consumes: helpers from Task 2; `useKioskConfig` (now carrying `selfOrderExperience`).
- Produces: `KioskApp({ mode = 'tablet' })`; `mode="phone"` starts past attract, disables idle-reset, hides the exit-PIN hotspot/overlay. `SessionRoutesCounter` renders `<KioskApp mode="phone" />` when `resolveCounterExperience(config)==='kiosk'`, else the existing `CustomerSessionLayout` route.

- [ ] **Step 1: Write the failing test** — assert the wiring through a light render of `KioskApp` with mocked hooks. Mock `useKioskConfig`/`useKioskMenu`/`useKioskCart` to trivial values so the component mounts; assert that in `mode="phone"` the exit-PIN hotspot (`data-testid` to add) is absent and the attract "tap to start" is not the initial screen. If mounting proves too heavy, assert via the helpers already tested in Task 2 AND parse-check the wiring (documented fallback). Minimum viable test:
```jsx
import { describe, it, expect } from 'vitest';
import { initialKioskStage, showExitHotspot } from '../kioskMode.js';
// Contract test: KioskApp must derive its start stage + hotspot from these helpers.
it('phone mode contract', () => {
  expect(initialKioskStage('phone')).toBe('orderType');
  expect(showExitHotspot('phone')).toBe(false);
});
```
(The behavioral guarantee is the helpers (Task 2); this task wires them in and is verified by the existing kiosk suite staying green + parse-check.)

- [ ] **Step 2: Run → PASS on the contract** (helpers exist); the real work is wiring + no-regression.

- [ ] **Step 3: Wire `KioskApp`:**
  1. Signature: `export default function KioskApp({ mode = 'tablet' }) {`.
  2. Import the helpers: `import { initialKioskStage, idleEnabled, showExitHotspot } from './kioskMode.js';`.
  3. `const [stage, setStage] = useState(() => initialKioskStage(mode));`.
  4. `useIdleReset({ enabled: idleEnabled(mode, stage), timeoutMs: IDLE_RESET_MS, onIdle: resetToAttract });`.
  5. Wrap the exit-PIN pointer handlers + `ExitPinOverlay` render in `showExitHotspot(mode) && (...)` (attach the pointer handlers only when true; simplest: render the hotspot wrapper conditionally, else a plain wrapper without the handlers). Add `data-testid="kiosk-exit-hotspot"` to the hotspot element for testability.
  6. `resetToAttract` in phone mode: keep it (idle is off, TokenScreen's own "order more" still works); ensure it never fires automatically (guaranteed by `idleEnabled` false).

- [ ] **Step 4: Wire `SessionRoutesCounter`** — replace the direct `CustomerSessionLayout` with a gate:
```jsx
function CounterExperienceGate({ restaurantId }) {
  const { config, loading } = useKioskConfig(restaurantId);
  if (loading) return <SessionFallback />;
  if (resolveCounterExperience(config) === 'kiosk') return <KioskApp mode="phone" />;
  return <CustomerSessionLayout counterOnly />;
}
```
Render `<CounterExperienceGate restaurantId={restaurantId} />` inside the existing `SessionRoutesCounter` `<Routes>` catch-all (keep the route structure; import `useKioskConfig`, `KioskApp`, `resolveCounterExperience`, `SessionFallback` — confirm `SessionFallback` is importable here or reuse the existing fallback used by the other route trees).

- [ ] **Step 5: Run → PASS** (kiosk contract + no regression):
```
nvm use 22 && npx vitest run src/kiosk/__tests__/kioskMode.test.js src/kiosk/__tests__/kioskPhoneMode.test.jsx src/kiosk/__tests__/paymentToken.test.jsx
```
plus `./node_modules/.bin/esbuild src/kiosk/KioskApp.jsx --format=esm >/dev/null` and same for `src/SessionRoutes.jsx`. Commit `feat(self-order): phone-kiosk mode + counter route experience branch`.

---

## Task 4: Owner toggle on the Tables page

**Files:**
- Modify: `client/src/components/owner/SelfOrderQrCard.jsx` (add the toggle) OR a sibling component in `TablesPage.jsx`
- Test: `client/src/components/owner/__tests__/selfOrderExperienceToggle.test.jsx`

**Interfaces:**
- Produces: a segmented control "Scan opens: Standard menu | Kiosk-style" reflecting
  `restaurant.settings.selfOrderQr.experience`; changing it PATCHes `/restaurants/me`
  `{ settings: { selfOrderQr: { experience } } }` then refetches. Export a pure helper
  `experienceLabel(value)` → `'Standard menu' | 'Kiosk-style'` and test it.

- [ ] **Step 1: Write the failing test**
```jsx
import { describe, it, expect } from 'vitest';
import { experienceLabel } from '../SelfOrderQrCard.jsx';
describe('experienceLabel', () => {
  it('maps values', () => {
    expect(experienceLabel('kiosk')).toBe('Kiosk-style');
    expect(experienceLabel('standard')).toBe('Standard menu');
    expect(experienceLabel(undefined)).toBe('Standard menu');
  });
});
```

- [ ] **Step 2: Run → FAIL** (from `client/`: `nvm use 22 && npx vitest run src/components/owner/__tests__/selfOrderExperienceToggle.test.jsx`).

- [ ] **Step 3: Implement** — in `SelfOrderQrCard.jsx` export:
```js
export function experienceLabel(v) { return v === 'kiosk' ? 'Kiosk-style' : 'Standard menu'; }
```
Add a two-button segmented control (inline SVG check on the active one) reading the current value from the restaurant prop/`useRestaurant()`; on click, `axios.patch('/restaurants/me', { settings: { selfOrderQr: { experience } } })` then refetch. Show a one-line hint: "What customers see when they scan this QR."

- [ ] **Step 4: Run → PASS.**

- [ ] **Step 5: Commit** `feat(self-order): owner toggle for scan experience on Tables page`.

---

## Self-Review

- **Spec coverage:** setting + patchMe + config → Task 1; mode/branch decisions → Task 2 (helpers); KioskApp phone mode + counter branch → Task 3; owner toggle → Task 4. ✅
- **Default `standard`** everywhere (schema, resolver, config) → no live-store behavior change. ✅
- **`mode="tablet"` unchanged:** all gates derive from helpers that return today's values for `'tablet'` (`initialKioskStage('tablet')='attract'`, `idleEnabled('tablet',…)` matches the old `stage!=='attract'`, `showExitHotspot('tablet')=true`); the existing kiosk suite (`paymentToken.test.jsx`) is the regression guard. ✅
- **Testability:** heavy `KioskApp`/route rendering avoided by extracting pure helpers (Task 2) and using them as the tested seam; wiring verified by parse-check + no-regression. Noted honestly in Task 3. ✅
- **Type consistency:** `experience`/`selfOrderExperience` values `'standard'|'kiosk'` identical across Tasks 1–4; `mode` values `'tablet'|'phone'` identical across Tasks 2–3. ✅
- **Placeholder scan:** every code step has real code; the one "confirm the select includes settings.selfOrderQr" note in Task 1d is a bounded in-file check, not a placeholder. ✅
