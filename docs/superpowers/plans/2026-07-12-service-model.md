# Service Model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `settings.serviceModel` setting that flips a store between seated table-service and self-order token-pickup, coordinating tables/intake/dashboard/labels from one switch.

**Architecture:** One new nested settings object on `Restaurant`. A shared derive-helper maps `segment → mode`. `mode` is superadmin-set (create/update handlers); the four presentation sub-fields are owner-editable (`patchMe`). The kiosk reads `dineInLabel` via the public kiosk-config. The owner dashboard hides the Table-Map and surfaces the token board when `mode === 'counter_token'`. A backfill script derives `mode` from `segment` for existing stores. No change to the order pipeline.

**Tech Stack:** Node/Express + Mongoose (ES modules), React + Vite + Tailwind (client + customer-pwa). Server tests: `node:test` + `mongodb-memory-server`. Client/PWA tests: `vitest`.

## Global Constraints

- `settings.serviceModel` shape (exact enums): `mode ∈ {table_service, counter_token, hybrid}`, `seating ∈ {assigned, free}`, `callBy ∈ {table, token}`, `dineInLabel: String`, `defaultDashboard ∈ {tablemap, tokens, orders}`.
- Segment → mode: `qsr` and `cloud_kitchen` → `counter_token`; every other segment (incl. `null`) → `table_service`.
- Per-mode field defaults: `table_service` = {assigned, table, "Dine-in", tablemap}; `counter_token` = {free, token, "Eat-in", tokens}; `hybrid` = {assigned, table, "Dine-in", orders}.
- `mode` is **superadmin-only** (set in superadmin create/update). Owner `patchMe` accepts only the four sub-fields and must never change `mode`.
- UI icons are inline SVG, never emoji (project rule).
- Do not change the order pipeline, KDS, receipts, or reports beyond what's listed.
- Server memory-server tests on this Mac need `MONGOMS_ARCH=arm64`. Client/PWA vitest runs under nvm node 22 (`nvm use 22`).

---

### Task 1: Service-model helper + Restaurant schema

**Files:**
- Create: `server/src/utils/serviceModel.js`
- Create: `server/src/utils/serviceModel.test.js`
- Modify: `server/src/models/Restaurant.js` (add sub-object after the `kiosk` block, ~line 235)

**Interfaces:**
- Produces: `SERVICE_MODEL_MODES: string[]`, `modeForSegment(segment): string`, `deriveServiceModel(segment): { mode, seating, callBy, dineInLabel, defaultDashboard }`.

- [ ] **Step 1: Write the failing test** — `server/src/utils/serviceModel.test.js`

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SERVICE_MODEL_MODES, modeForSegment, deriveServiceModel } from './serviceModel.js';

test('modeForSegment maps qsr and cloud_kitchen to counter_token, else table_service', () => {
  assert.equal(modeForSegment('qsr'), 'counter_token');
  assert.equal(modeForSegment('cloud_kitchen'), 'counter_token');
  assert.equal(modeForSegment('cafe'), 'table_service');
  assert.equal(modeForSegment('restro'), 'table_service');
  assert.equal(modeForSegment(null), 'table_service');
});

test('deriveServiceModel returns mode + per-mode defaults', () => {
  assert.deepEqual(deriveServiceModel('qsr'), {
    mode: 'counter_token', seating: 'free', callBy: 'token', dineInLabel: 'Eat-in', defaultDashboard: 'tokens',
  });
  assert.deepEqual(deriveServiceModel('cafe'), {
    mode: 'table_service', seating: 'assigned', callBy: 'table', dineInLabel: 'Dine-in', defaultDashboard: 'tablemap',
  });
  assert.ok(SERVICE_MODEL_MODES.includes('hybrid'));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/utils/serviceModel.test.js`
Expected: FAIL (Cannot find module './serviceModel.js').

- [ ] **Step 3: Write minimal implementation** — `server/src/utils/serviceModel.js`

```js
/**
 * Service model = a store's operating style. `mode` is the switch; the other
 * fields are presentation defaults derived from it. See
 * docs/superpowers/specs/2026-07-12-service-model-design.md.
 */
export const SERVICE_MODEL_MODES = ['table_service', 'counter_token', 'hybrid'];

const MODE_DEFAULTS = {
  table_service: { seating: 'assigned', callBy: 'table', dineInLabel: 'Dine-in', defaultDashboard: 'tablemap' },
  counter_token: { seating: 'free', callBy: 'token', dineInLabel: 'Eat-in', defaultDashboard: 'tokens' },
  hybrid: { seating: 'assigned', callBy: 'table', dineInLabel: 'Dine-in', defaultDashboard: 'orders' },
};

export function modeForSegment(segment) {
  if (segment === 'qsr' || segment === 'cloud_kitchen') return 'counter_token';
  return 'table_service';
}

export function deriveServiceModel(segment) {
  const mode = modeForSegment(segment);
  return { mode, ...MODE_DEFAULTS[mode] };
}
```

- [ ] **Step 4: Add the schema** — in `server/src/models/Restaurant.js`, immediately after the closing `},` of the `kiosk: { ... }` sub-object (currently ~line 235, inside `settings`), add:

```js
      serviceModel: {
        mode: { type: String, enum: ['table_service', 'counter_token', 'hybrid'], default: 'table_service' },
        seating: { type: String, enum: ['assigned', 'free'], default: 'assigned' },
        callBy: { type: String, enum: ['table', 'token'], default: 'table' },
        dineInLabel: { type: String, default: 'Dine-in' },
        defaultDashboard: { type: String, enum: ['tablemap', 'tokens', 'orders'], default: 'tablemap' },
      },
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && node --test src/utils/serviceModel.test.js`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/utils/serviceModel.js server/src/utils/serviceModel.test.js server/src/models/Restaurant.js
git commit -m "feat(service-model): add serviceModel schema + segment→mode helper"
```

---

### Task 2: Superadmin create/update set `mode`

**Files:**
- Modify: `server/src/controllers/superadmin.controller.js` (`updateRestaurant` ~line 209; `createRestaurant` ~line 473–480)
- Test: `server/src/controllers/superadmin.serviceModel.test.js` (create)

**Interfaces:**
- Consumes: `deriveServiceModel`, `SERVICE_MODEL_MODES` from Task 1.
- Produces: `createRestaurant` writes `settings.serviceModel`; `updateRestaurant` accepts `req.body.serviceModelMode`.

- [ ] **Step 1: Write the failing test** — `server/src/controllers/superadmin.serviceModel.test.js`

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { createRestaurant } from './superadmin.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mockReqRes(body) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  return [{ body, user: { id: 'x' } }, res, (e) => { if (e) throw e; }];
}

test('createRestaurant derives counter_token for a qsr store', async () => {
  const [req, res, next] = mockReqRes({
    owner: { name: 'A', email: `qsr_${Date.now()}@t.co`, phone: '9990001111' },
    restaurant: { name: 'QSR One', segment: 'qsr' },
  });
  await createRestaurant(req, res, next);
  const created = await Restaurant.findOne({ segment: 'qsr' }).lean();
  assert.equal(created.settings.serviceModel.mode, 'counter_token');
  assert.equal(created.settings.serviceModel.dineInLabel, 'Eat-in');
});

test('createRestaurant honours an explicit serviceModelMode override', async () => {
  const [req, res, next] = mockReqRes({
    owner: { name: 'B', email: `ovr_${Date.now()}@t.co`, phone: '9990002222' },
    restaurant: { name: 'Cafe Hybrid', segment: 'cafe', serviceModelMode: 'hybrid' },
  });
  await createRestaurant(req, res, next);
  const created = await Restaurant.findOne({ name: 'Cafe Hybrid' }).lean();
  assert.equal(created.settings.serviceModel.mode, 'hybrid');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/superadmin.serviceModel.test.js`
Expected: FAIL (`created.settings.serviceModel` is undefined).

- [ ] **Step 3: Implement — import the helper** at the top of `server/src/controllers/superadmin.controller.js` (with the other imports):

```js
import { deriveServiceModel, SERVICE_MODEL_MODES } from '../utils/serviceModel.js';
```

- [ ] **Step 4: Implement — createRestaurant.** Replace these two lines (~473–474):

```js
    const segment = segmentForPlan;
    const settings = segment === 'cloud_kitchen' ? { deliveryEnabled: true } : undefined;
```

with:

```js
    const segment = segmentForPlan;
    const smOverride = SERVICE_MODEL_MODES.includes(rest.serviceModelMode) ? rest.serviceModelMode : null;
    const serviceModel = smOverride
      ? { ...deriveServiceModel(segment), mode: smOverride }
      : deriveServiceModel(segment);
    const settings = {
      ...(segment === 'cloud_kitchen' ? { deliveryEnabled: true } : {}),
      serviceModel,
    };
```

Then in the `Restaurant.create({ ... })` object (~476), replace `...(settings && { settings }),` with `settings,` (settings is now always defined).

- [ ] **Step 5: Implement — updateRestaurant.** In `updateRestaurant`, right after the `if (bodySegment !== undefined) { ... }` block (~line 213), add:

```js
    if (req.body.serviceModelMode !== undefined && SERVICE_MODEL_MODES.includes(req.body.serviceModelMode)) {
      update['settings.serviceModel.mode'] = req.body.serviceModelMode;
    }
```

- [ ] **Step 6: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/superadmin.serviceModel.test.js`
Expected: PASS (2 tests).

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/superadmin.controller.js server/src/controllers/superadmin.serviceModel.test.js
git commit -m "feat(service-model): superadmin create/update sets serviceModel mode"
```

---

### Task 3: Owner `patchMe` accepts the four sub-fields (never `mode`)

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js` (`patchMe`, add block before the `updates.settings = { ...(current?.settings || {}), ...incoming };` merge at ~line 222)
- Test: `server/src/controllers/serviceModelSettings.test.js`

- [ ] **Step 1: Write the failing test** — `server/src/controllers/serviceModelSettings.test.js`

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { patchMe } from './restaurant.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mockReqRes(restaurantId, body) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  return [{ user: { restaurantId }, body }, res, (e) => { if (e) throw e; }];
}

test('patchMe saves serviceModel sub-fields but never changes mode', async () => {
  const r = await Restaurant.create({
    name: 'S', slug: `s-${Date.now()}`, owner: { name: 'O', email: `o_${Date.now()}@t.co`, phone: '9990003333', passwordHash: 'x' },
    settings: { serviceModel: { mode: 'table_service' } },
  });
  const [req, res, next] = mockReqRes(String(r._id), {
    settings: { serviceModel: { dineInLabel: 'Eat-in', seating: 'free', callBy: 'token', defaultDashboard: 'tokens', mode: 'counter_token' } },
  });
  await patchMe(req, res, next);
  const after = await Restaurant.findById(r._id).lean();
  assert.equal(after.settings.serviceModel.dineInLabel, 'Eat-in');
  assert.equal(after.settings.serviceModel.callBy, 'token');
  assert.equal(after.settings.serviceModel.mode, 'table_service'); // unchanged — superadmin-only
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/serviceModelSettings.test.js`
Expected: FAIL (`dineInLabel` not persisted).

- [ ] **Step 3: Implement.** In `patchMe`, immediately before the line `updates.settings = { ...(current?.settings || {}), ...incoming };` (~line 222), add:

```js
      if (incoming.serviceModel && typeof incoming.serviceModel === 'object') {
        const sm = incoming.serviceModel;
        const validSM = {};
        if (['assigned', 'free'].includes(sm.seating)) validSM.seating = sm.seating;
        if (['table', 'token'].includes(sm.callBy)) validSM.callBy = sm.callBy;
        if (typeof sm.dineInLabel === 'string') validSM.dineInLabel = sm.dineInLabel.trim().slice(0, 24);
        if (['tablemap', 'tokens', 'orders'].includes(sm.defaultDashboard)) validSM.defaultDashboard = sm.defaultDashboard;
        // `mode` is superadmin-only — deliberately not read here.
        incoming.serviceModel = { ...(current?.settings?.serviceModel || {}), ...validSM };
      }
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/serviceModelSettings.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/controllers/serviceModelSettings.test.js
git commit -m "feat(service-model): owner patchMe edits serviceModel sub-fields (not mode)"
```

---

### Task 4: Public kiosk-config exposes `dineInLabel`

**Files:**
- Modify: `server/src/controllers/public.controller.js` (`getKioskConfig`, ~lines 2924–2954)
- Test: `server/src/controllers/kioskConfig.serviceModel.test.js`

- [ ] **Step 1: Write the failing test** — `server/src/controllers/kioskConfig.serviceModel.test.js`

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { getKioskConfig } from './public.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mockReqRes(restaurantId) {
  const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  return [{ params: { restaurantId } }, res, (e) => { if (e) throw e; }];
}

test('getKioskConfig returns dineInLabel from serviceModel', async () => {
  const r = await Restaurant.create({
    name: 'K', slug: `k-${Date.now()}`, owner: { name: 'O', email: `k_${Date.now()}@t.co`, phone: '9990004444', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true, featureOverrides: { kioskMode: true } },
    settings: { kiosk: { enabled: true }, serviceModel: { dineInLabel: 'Eat-in' } },
  });
  const [req, res, next] = mockReqRes(String(r._id));
  await getKioskConfig(req, res, next);
  assert.equal(res.body.enabled, true);
  assert.equal(res.body.dineInLabel, 'Eat-in');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/kioskConfig.serviceModel.test.js`
Expected: FAIL (`res.body.dineInLabel` is undefined). If it fails instead on `enabled: false`, the `kioskMode` feature isn't granted by `featureOverrides` — check `hasPlanFeature` and adjust the seed `plan` to whatever grants `kioskMode`, then re-run.

- [ ] **Step 3: Implement.** In `getKioskConfig`, change the `.select(...)` to include serviceModel:

```js
  const restaurant = await Restaurant.findById(restaurantId).select('name plan settings.kiosk settings.serviceModel').lean();
```

and add one line to the success `res.json({ ... })` object, right after `backgroundImageUrl: kiosk.backgroundImageUrl ?? null,`:

```js
    dineInLabel: restaurant.settings?.serviceModel?.dineInLabel ?? 'Dine-in',
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/kioskConfig.serviceModel.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/public.controller.js server/src/controllers/kioskConfig.serviceModel.test.js
git commit -m "feat(service-model): kiosk-config exposes dineInLabel"
```

---

### Task 5: Kiosk order-type label uses `dineInLabel`

**Files:**
- Modify: `customer-pwa/src/kiosk/screens/OrderTypeScreen.jsx`
- Modify: `customer-pwa/src/kiosk/KioskApp.jsx` (~line 401)
- Test: `customer-pwa/src/kiosk/__tests__/orderTypeLabel.test.jsx`

**Interfaces:**
- Consumes: `config.dineInLabel` from Task 4.

- [ ] **Step 1: Write the failing test** — `customer-pwa/src/kiosk/__tests__/orderTypeLabel.test.jsx`

```jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import OrderTypeScreen from '../screens/OrderTypeScreen.jsx';

describe('OrderTypeScreen label', () => {
  it('uses dineInLabel for the dine-in tile when provided', () => {
    render(<OrderTypeScreen orderTypes={{ dineIn: true, takeaway: true }} onPick={vi.fn()} dineInLabel="Eat-in" />);
    expect(screen.getByText('Eat-in')).toBeInTheDocument();
    expect(screen.queryByText('Dine-in')).not.toBeInTheDocument();
  });

  it('falls back to Dine-in when no label is given', () => {
    render(<OrderTypeScreen orderTypes={{ dineIn: true, takeaway: true }} onPick={vi.fn()} />);
    expect(screen.getByText('Dine-in')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd customer-pwa && nvm use 22 && npx vitest run src/kiosk/__tests__/orderTypeLabel.test.jsx`
Expected: FAIL (still renders "Dine-in").

- [ ] **Step 3: Implement — OrderTypeScreen.** Change the signature and tile mapping:

```jsx
export default function OrderTypeScreen({ restaurant, orderTypes, onPick, dineInLabel }) {
  const tiles = TILES.filter((tile) => orderTypes?.[tile.key]).map((tile) =>
    tile.key === 'dineIn' && dineInLabel ? { ...tile, label: dineInLabel } : tile
  );
```

(everything else in the component is unchanged; it already renders `{tile.label}`.)

- [ ] **Step 4: Implement — KioskApp.** In the `orderType` stage render (~line 401), add the prop:

```jsx
          <OrderTypeScreen
            restaurant={config?.restaurant}
            orderTypes={config?.orderTypes}
            dineInLabel={config?.dineInLabel}
            onPick={(type) => {
              setOrderType(type);
              goTo('menu');
            }}
          />
```

- [ ] **Step 5: Run tests**

Run: `cd customer-pwa && nvm use 22 && npx vitest run src/kiosk/__tests__/orderTypeLabel.test.jsx src/kiosk/__tests__/attractOrderType.test.jsx`
Expected: PASS (both files).

- [ ] **Step 6: Commit**

```bash
git add customer-pwa/src/kiosk/screens/OrderTypeScreen.jsx customer-pwa/src/kiosk/KioskApp.jsx customer-pwa/src/kiosk/__tests__/orderTypeLabel.test.jsx
git commit -m "feat(service-model): kiosk dine-in tile uses dineInLabel"
```

---

### Task 6: Dashboard bifurcation — hide Table-Map + show token board for `counter_token`

**Files:**
- Modify: `client/src/layouts/OwnerLayout.jsx` (`NAV_GROUPS` table-map item ~line 29; `buildSidebarGroups` ~lines 78–104)
- Modify: `client/src/pages/owner/Dashboard.jsx` (`TokenDisplay` gate ~lines 296–301)
- Test: `client/src/layouts/__tests__/ownerLayout.serviceModel.test.jsx`

**Interfaces:**
- Consumes: `restaurant.settings.serviceModel.mode` (available via the restaurant object OwnerLayout already fetches).

- [ ] **Step 1: Write the failing test** — `client/src/layouts/__tests__/ownerLayout.serviceModel.test.jsx`

```jsx
import { describe, it, expect } from 'vitest';
import { buildSidebarGroups } from '../OwnerLayout.jsx';

describe('buildSidebarGroups service model', () => {
  it('hides Table map when serviceModel.mode is counter_token', () => {
    const restaurant = { segment: 'restro', settings: { serviceModel: { mode: 'counter_token' } } };
    const groups = buildSidebarGroups(restaurant, 'owner');
    const labels = groups.flatMap((g) => g.links.map((l) => l.to));
    expect(labels).not.toContain('/table-map');
  });

  it('keeps Table map for table_service', () => {
    const restaurant = { segment: 'restro', settings: { serviceModel: { mode: 'table_service' } } };
    const groups = buildSidebarGroups(restaurant, 'owner');
    const labels = groups.flatMap((g) => g.links.map((l) => l.to));
    expect(labels).toContain('/table-map');
  });
});
```

Note: this requires `buildSidebarGroups` to be exported. If it is currently a local function, add `export` to it (Step 3). Confirm each group object exposes a `links` array (adjust `.links` in the test to the real key if different — inspect `buildSidebarGroups`' return shape first).

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/layouts/__tests__/ownerLayout.serviceModel.test.jsx`
Expected: FAIL (import error if not exported, or `/table-map` still present).

- [ ] **Step 3: Implement — OwnerLayout.** (a) Export `buildSidebarGroups` (`export function buildSidebarGroups(...)`). (b) On the Table map nav item (~line 29) add `hideForCounterToken: true`. (c) In `buildSidebarGroups`, compute the mode and add one filter alongside the existing segment filters (~lines 88–90):

```js
  const serviceMode = restaurant?.settings?.serviceModel?.mode;
```

and in the `.filter(...)` chain that removes hidden links, add:

```js
    .filter((l) => !(serviceMode === 'counter_token' && l.hideForCounterToken))
```

- [ ] **Step 4: Implement — Dashboard token board.** In `client/src/pages/owner/Dashboard.jsx`, change the `TokenDisplay` gate (~line 296) from the segment-only check to also honour the service model:

```jsx
      {(restaurant?.segment === 'cafe' || restaurant?.segment === 'qsr' ||
        ['counter_token', 'hybrid'].includes(restaurant?.settings?.serviceModel?.mode)) && (
        <div className="mb-8"><TokenDisplay /></div>
      )}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/layouts/__tests__/ownerLayout.serviceModel.test.jsx`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add client/src/layouts/OwnerLayout.jsx client/src/pages/owner/Dashboard.jsx client/src/layouts/__tests__/ownerLayout.serviceModel.test.jsx
git commit -m "feat(service-model): hide table-map + show token board for counter_token"
```

---

### Task 7: Superadmin CreateRestaurantPage — service-model selector

**Files:**
- Modify: `client/src/pages/superadmin/CreateRestaurantPage.jsx` (form state ~line 50; `<select>` after the segment select ~line 251; submit body ~line 143)

No unit test — this is a thin form field wired to the Task 2 server field; it is covered by the create handler test and manual verification. (Keeping the task honest: verification is manual because there is no existing test harness for this page and adding one is out of proportion to a single `<select>`.)

- [ ] **Step 1: Add form state.** In the `useState` form seed (~line 50), add next to `segment: ''`:

```js
    serviceModelMode: '',
```

- [ ] **Step 2: Add the select.** Immediately after the segment `<select>` block (~line 251), add:

```jsx
        <label className="block">
          <span className="text-sm font-medium text-gray-700">Service model</span>
          <select
            value={form.serviceModelMode}
            onChange={(e) => setForm((f) => ({ ...f, serviceModelMode: e.target.value }))}
            className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
          >
            <option value="">Auto (from segment)</option>
            <option value="table_service">Table service (seated)</option>
            <option value="counter_token">Counter / token (self-order, sit anywhere)</option>
            <option value="hybrid">Hybrid (both)</option>
          </select>
        </label>
```

(Match the surrounding markup's class names if they differ — mirror the segment `<label>/<select>` you are inserting after.)

- [ ] **Step 3: Include in submit.** In the submit payload's `restaurant` object (~line 143, where `segment: form.segment || undefined` is set), add:

```js
        serviceModelMode: form.serviceModelMode || undefined,
```

- [ ] **Step 4: Verify (manual).** Start client + server, open superadmin → Create restaurant, pick "Counter / token", create a store, then confirm via API/DB that `settings.serviceModel.mode === 'counter_token'`.

Run: `cd client && npm run build 2>&1 | tail -5` — if the client build cannot complete on this machine (known rollup-arch issue), skip the build and rely on the dev server + the Task 2 handler test for confidence.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/superadmin/CreateRestaurantPage.jsx
git commit -m "feat(service-model): superadmin create form service-model selector"
```

---

### Task 8: Backfill migration — derive `mode` from segment for existing stores

**Files:**
- Create: `server/src/scripts/migrate-service-model.js`
- Create: `server/src/scripts/migrate-service-model.test.js`

**Interfaces:**
- Consumes: `deriveServiceModel` from Task 1.
- Produces: `runMigration(): Promise<{ migrated, skipped }>`.

- [ ] **Step 1: Write the failing test** — `server/src/scripts/migrate-service-model.test.js`

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { runMigration } from './migrate-service-model.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('backfills serviceModel.mode from segment, skips already-set stores', async () => {
  const qsr = await Restaurant.create({ name: 'Q', slug: `q-${Date.now()}`, owner: { name: 'O', email: `q_${Date.now()}@t.co`, phone: '9990005555', passwordHash: 'x' }, segment: 'qsr' });
  await Restaurant.collection.updateOne({ _id: qsr._id }, { $unset: { 'settings.serviceModel': '' } });
  const preset = await Restaurant.create({ name: 'P', slug: `p-${Date.now()}`, owner: { name: 'O', email: `p_${Date.now()}@t.co`, phone: '9990006666', passwordHash: 'x' }, segment: 'restro', settings: { serviceModel: { mode: 'hybrid' } } });

  const result = await runMigration();

  const qsrAfter = await Restaurant.findById(qsr._id).lean();
  const presetAfter = await Restaurant.findById(preset._id).lean();
  assert.equal(qsrAfter.settings.serviceModel.mode, 'counter_token');
  assert.equal(presetAfter.settings.serviceModel.mode, 'hybrid'); // untouched
  assert.equal(result.migrated, 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/migrate-service-model.test.js`
Expected: FAIL (Cannot find module './migrate-service-model.js').

- [ ] **Step 3: Write the migration** — `server/src/scripts/migrate-service-model.js`

```js
/**
 * Backfill settings.serviceModel for restaurants that predate the field:
 * derive `mode` (+ presentation defaults) from `segment`. Idempotent — stores
 * that already have a serviceModel.mode are skipped.
 * Run once: `MONGOMS_ARCH=... node src/scripts/migrate-service-model.js`
 */
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import { deriveServiceModel } from '../utils/serviceModel.js';

export async function runMigration() {
  const cursor = Restaurant.find({ 'settings.serviceModel.mode': { $exists: false } }).select('segment').lean().cursor();
  let migrated = 0;
  for (let doc = await cursor.next(); doc != null; doc = await cursor.next()) {
    await Restaurant.collection.updateOne(
      { _id: doc._id },
      { $set: { 'settings.serviceModel': deriveServiceModel(doc.segment) } }
    );
    migrated += 1;
  }
  return { migrated };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(uri);
  const result = await runMigration();
  console.log('Migration complete:', JSON.stringify(result, null, 2));
  await mongoose.disconnect();
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/migrate-service-model.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/migrate-service-model.js server/src/scripts/migrate-service-model.test.js
git commit -m "feat(service-model): backfill migration deriving mode from segment"
```

---

## Deploy note

After merge, run once against each environment's DB:
`cd server && node src/scripts/migrate-service-model.js`

## Out of scope (follow-ups)

- The `hybrid` staff toggle (segmented Table-Map ↔ Token-board switch on the dashboard header) — this plan leaves `hybrid` showing the default nav (Table-Map visible, token board on the dashboard). Add the switch in a later slice.
- `Order.tip` persistence (separate backlog item).
- Making `serviceModel.mode` editable in the owner Settings UI (deliberately superadmin-only per the spec).
