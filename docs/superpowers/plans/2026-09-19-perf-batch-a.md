# Perf Batch A Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut redundant and wasted request traffic that live measurements on prod (2026-09-19) showed is still hitting the single Node process, and turn one class of 500s into 400s.

**Architecture:** Seven independent, small fixes — each one targets a specific pattern seen in the PM2 logs or in the browser's Resource Timing on Sip & Kush after the 2026-09-19 deploy. No new services, no schema changes. Client changes keep every existing call site working; the one server response-shape change (`GET /restaurants/me` no longer carries `logoPrint`) ships with a new endpoint and a client loader that also accepts the old shape, so deploy order doesn't matter.

**Tech Stack:** Node.js/Express/Mongoose (server, `node:test` + MongoMemoryServer), React/Vite (client, Vitest + Testing Library).

**Spec:** No separate spec — a bounded batch driven by measured evidence, recorded in memory (`project_master_perf_issue_list.md`, "Post-deploy browser measurement 2026-09-19") and on the board (#78 PERF-004/008). The evidence, per task:
- T1 — prod log: `RangeError: Invalid time value` → `GET /orders` 500 (`dateRange.js:21` ← `businessWindow` ← `listOrders`).
- T2/T5 — dashboard load fired `today-summary` 3× in ~1.2 s (~850 ms each cold) and fetched `/restaurants/me` (75 KB) itself on top of `RestaurantContext`'s copy.
- T3/T4 — `/restaurants/me` is 75 KB for Sip & Kush; 55 KB is `logoPrint` (40 KB base64 `dataUrl` + 15 KB `escpos`), shipped on every page load, only used by browser-print and the receipt designer.
- T6 — every `order:new`/`order:updated` makes every open Spot Map fetch `/orders` twice (takeaway lane + delivery lane), unthrottled, plus an 8 s poll of both — Jalaram shows pairs every ~2 s.
- T7 — `print-agent/status` (30 s poll) and `/me/hub` (10 min poll) keep returning 403 for roles/plans that can never get them; Spot Map fetches `/riders` at stores that don't do delivery.

## Global Constraints

- Every commit message ends with exactly: `Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>` — this trailer, verbatim, regardless of which model you are.
- Server tests: `node:test` + `node:assert/strict`, MongoMemoryServer where a DB is needed — mirror `server/src/controllers/markBillDoneTableUpdatedEmit.test.js`. Run with `cd server && node --test <file>`.
- Client tests: Vitest + Testing Library, `vi.mock` for `api/axiosInstance.js`, `store/authStore.js`, `context/RestaurantContext.jsx`, `hooks/useSocket.js` — mirror `client/src/pages/owner/spotmap/__tests__/spotMapPageTableUpdatedSocket.test.jsx`. Run with `cd client && npx vitest run <file>`.
- Never remove a fallback poll entirely; slow it down only.
- Every `socket.on(...)` added or changed keeps a matching `socket.off(...)` in its cleanup.
- Do not reformat or restructure code outside the lines each task names.

---

## Task 1: Server — malformed dates become a 400, not a 500

**Files:**
- Modify: `server/src/utils/dateRange.js` (inside `dateRangeInTZ`, the `period === 'monthly'`, `period === 'yearly'` and daily branches)
- Test: `server/src/utils/dateRange.test.js` (append)

**Interfaces:**
- Produces: `dateRangeInTZ(raw, …)` throws a `RangeError` carrying `status: 400` for any `raw` that is not a string or whose numeric parts parse to `NaN`. The global error handler (`server/src/app.js`, `err.status || 500`) turns that into a 400. Valid inputs behave exactly as before.

- [ ] **Step 1: Write the failing tests** — append to `server/src/utils/dateRange.test.js` (it already imports `test`, `assert`, `dateRangeInTZ`):

```javascript
// Query-string dates reach dateRangeInTZ unvalidated from ~12 call sites (orders,
// analytics, expenses, P&L...). A malformed one used to crash inside
// Intl.formatToParts and surface as a 500; it must be a 400 the client can act on.
for (const bad of ['Invalid Date', '19/09/2026', 'undefined', '', 'abc-de-fg']) {
  test(`dateRangeInTZ daily rejects ${JSON.stringify(bad)} with a 400-status RangeError`, () => {
    assert.throws(() => dateRangeInTZ(bad, 'Asia/Kolkata'), (err) => err instanceof RangeError && err.status === 400);
  });
}

test('dateRangeInTZ rejects a non-string with a 400-status RangeError', () => {
  assert.throws(() => dateRangeInTZ(undefined, 'Asia/Kolkata'), (err) => err instanceof RangeError && err.status === 400);
});

test('dateRangeInTZ monthly rejects a malformed month with a 400-status RangeError', () => {
  assert.throws(() => dateRangeInTZ('2026-xx', 'Asia/Kolkata', 'monthly'), (err) => err instanceof RangeError && err.status === 400);
});

test('dateRangeInTZ yearly rejects a malformed year with a 400-status RangeError', () => {
  assert.throws(() => dateRangeInTZ('year', 'Asia/Kolkata', 'yearly'), (err) => err instanceof RangeError && err.status === 400);
});

test('dateRangeInTZ still accepts a non-zero-padded day (callers rely on it)', () => {
  const { start } = dateRangeInTZ('2026-4-5', 'Asia/Kolkata');
  assert.equal(start.toISOString(), '2026-04-04T18:30:00.000Z');
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd server && node --test src/utils/dateRange.test.js`
Expected: the new "rejects …" tests FAIL (the thrown error has no `status`, or a `TypeError` is thrown for `undefined`). The padded/non-padded acceptance test and all pre-existing tests PASS.

- [ ] **Step 3: Implement**

In `server/src/utils/dateRange.js`, add this helper directly above `export function dateRangeInTZ`:

```javascript
/**
 * Every caller hands query-string dates straight through, so bad input must be a
 * 400 the client can act on, not a crash inside Intl.formatToParts (a 500).
 */
function badDate(raw) {
  return Object.assign(
    new RangeError(`Invalid date "${String(raw).slice(0, 40)}" — expected YYYY-MM-DD`),
    { status: 400 },
  );
}
```

Then, as the first statement inside `dateRangeInTZ` (before `const fmt = …`):

```javascript
  if (typeof raw !== 'string') throw badDate(raw);
```

In the `monthly` branch, directly after `const [y, m] = raw.split('-').map(Number);` add:

```javascript
    if (![y, m].every(Number.isFinite)) throw badDate(raw);
```

In the `yearly` branch, directly after `const y = parseInt(raw.slice(0, 4), 10);` add:

```javascript
    if (!Number.isFinite(y)) throw badDate(raw);
```

In the daily branch, directly after `const [y, m, d] = raw.split('-').map(Number);` add:

```javascript
    if (![y, m, d].every(Number.isFinite)) throw badDate(raw);
```

Note `''.split('-').map(Number)` is `[0]` — `m` and `d` are `undefined` → `Number.isFinite(undefined)` is `false` → rejected. Do not add range checks (month 1–12 etc.): that would reject inputs callers send today.

- [ ] **Step 4: Run to verify they pass**

Run: `cd server && node --test src/utils/dateRange.test.js src/utils/dateRange.offset.test.js`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/utils/dateRange.js server/src/utils/dateRange.test.js
git commit -m "fix(dates): malformed date query params return 400, not a 500"
```

---

## Task 2: Server — 15 s micro-cache on `today-summary`

**Files:**
- Modify: `server/src/controllers/todayReport.controller.js` (module scope near the other constants; inside `getTodaySummary` after `resolveWindow`; the final `res.json({...})`)
- Test: `server/src/controllers/todaySummaryCache.test.js` (new)

**Interfaces:**
- Produces: `export function _clearSummaryCache()` (test hook). Behaviour: identical requests (same restaurant, timezone, business-day offset, from/to window, caller role) within 15 s get the first response verbatim without re-running the aggregations.

- [ ] **Step 1: Write the failing test** — create `server/src/controllers/todaySummaryCache.test.js`. Model the setup on `server/src/controllers/markBillDoneTableUpdatedEmit.test.js` (MongoMemoryServer, `PAYMENT_ENCRYPTION_KEY`, dynamic model imports, a `res()` helper). `getTodaySummary`'s `assertAccess` requires `req.params.restaurantId === String(req.user.restaurantId)`.

```javascript
// Every device on a store's dashboard polls today-summary every 30 s, and a cold
// run was measured at ~850 ms on prod. Identical requests inside 15 s now share
// one computed response.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Order, Restaurant, getTodaySummary, _clearSummaryCache;

describe('today-summary 15s micro-cache', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Order = (await import('../models/Order.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ getTodaySummary, _clearSummaryCache } = await import('./todayReport.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Promise.all([Order.deleteMany({}), Restaurant.deleteMany({})]);
    _clearSummaryCache();
  });

  function res() {
    return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  }
  async function call(rid, query = { preset: 'today' }) {
    const out = res();
    await getTodaySummary(
      { params: { restaurantId: String(rid) }, query, user: { restaurantId: String(rid), role: 'owner' } },
      out,
      (e) => { if (e) throw e; },
    );
    assert.equal(out.code, 200, JSON.stringify(out.body));
    return out.body;
  }
  async function paidOrder(rid, n, total) {
    const now = new Date();
    return Order.create({
      restaurantId: rid, orderNumber: `ORD-${n}`, orderType: 'counter', status: 'served',
      items: [{ name: 'Tea', quantity: 1, price: total }], subtotal: total, total,
      paymentMethod: 'cash', payment: { status: 'paid', paidAt: now }, createdAt: now,
    });
  }

  test('a repeat request inside 15s is served from cache, and _clearSummaryCache forces a recompute', async () => {
    const r = await Restaurant.create({
      name: 'Cache Cafe',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
    });
    await paidOrder(r._id, 1, 100);
    const first = await call(r._id);

    await paidOrder(r._id, 2, 50);
    const second = await call(r._id);
    assert.deepEqual(second, first, 'second call inside the TTL must return the cached body unchanged');

    _clearSummaryCache();
    const third = await call(r._id);
    assert.notDeepEqual(third.totals, first.totals, 'after clearing, the new order must be counted');
  });

  test('a different window is a different cache entry', async () => {
    const r = await Restaurant.create({
      name: 'Cache Cafe 2',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999998', passwordHash: 'h' },
    });
    const today = await call(r._id, { preset: 'today' });
    const yesterday = await call(r._id, { preset: 'yesterday' });
    assert.notEqual(today.meta.from, yesterday.meta.from);
  });
});
```

If the `paidOrder` shape doesn't satisfy `settledMatch` in `server/src/utils/orderRollup.js` (i.e. `totals` doesn't change between `first` and `third`), read `settledMatch` and adjust `paidOrder`'s fields until it does — the assertion being meaningful is the point; do not weaken it.

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/controllers/todaySummaryCache.test.js`
Expected: FAIL — `_clearSummaryCache` is not exported (`TypeError: _clearSummaryCache is not a function`).

- [ ] **Step 3: Implement**

At module scope in `todayReport.controller.js` (next to `const PRESETS = …`):

```javascript
// Every device on a store's dashboard polls this every 30 s, and a cold run is a
// ~850 ms aggregation (measured on prod 2026-09-19). 15 s of staleness is invisible
// at a 30 s poll. Per-process by design — correct in fork mode and harmless later.
const SUMMARY_TTL_MS = 15_000;
const SUMMARY_CACHE_MAX = 500;
const summaryCache = new Map(); // key -> { expires, body }

export function _clearSummaryCache() { summaryCache.clear(); }

function summaryCacheGet(key) {
  const hit = summaryCache.get(key);
  if (!hit) return null;
  if (hit.expires <= Date.now()) { summaryCache.delete(key); return null; }
  return hit.body;
}

function summaryCacheSet(key, body) {
  if (summaryCache.size >= SUMMARY_CACHE_MAX) summaryCache.delete(summaryCache.keys().next().value);
  summaryCache.set(key, { expires: Date.now() + SUMMARY_TTL_MS, body });
}
```

In `getTodaySummary`, directly after the existing `if (win.error) { return res.status(400)… }` block:

```javascript
    const cacheKey = [restaurantId, timezone, offset, win.fromYmd, win.toYmd, req.user?.role || ''].join('|');
    const cached = summaryCacheGet(cacheKey);
    if (cached) return res.json(cached);
```

Replace the final `res.json({ date: fromYmd, … meta: {…} });` with the same object assigned to `const body`, then:

```javascript
    summaryCacheSet(cacheKey, body);
    res.json(body);
```

(`roleView` is in the response, which is why the role is part of the key.)

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/controllers/todaySummaryCache.test.js`
Expected: PASS. Also run any existing test that imports `todayReport.controller.js` (`grep -rl "todayReport.controller" server/src --include='*.test.js'`) and confirm it still passes — if one relies on a fresh result per call, call `_clearSummaryCache()` in its `beforeEach` rather than changing its assertions.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/todayReport.controller.js server/src/controllers/todaySummaryCache.test.js
git commit -m "perf(today-summary): 15s per-window cache so dashboard polls don't re-aggregate"
```

---

## Task 3: Server — `/restaurants/me` stops shipping the print logo; new `GET /me/logo-print`

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js` (`getMe`, lines ~36-38; add `getLogoPrint`)
- Modify: `server/src/routes/restaurant.routes.js` (next to `router.get('/me', requireRestaurant, restaurantController.getMe);`)
- Modify: `server/src/config/modules.js` (`ME_SELF_SERVICE_READ_ONLY`)
- Test: `server/src/controllers/logoPrint.test.js` (new)

**Interfaces:**
- Produces: `GET /restaurants/me` response has `hasLogoPrint: boolean` and **no** `logoPrint` key. `GET /restaurants/me/logo-print` → `{ logoPrint: { dataUrl, escpos, width, height } | null }`, auth `requireRestaurant`, readable by every role. Task 4 consumes both.

- [ ] **Step 1: Write the failing test** — create `server/src/controllers/logoPrint.test.js` (MongoMemoryServer pattern as in Task 2; call the controller functions directly with `{ user: { restaurantId } }` and a `res()` helper):

```javascript
// GET /restaurants/me shipped logoPrint (~55 KB at stores with a receipt logo) on
// every dashboard and POS load. It now carries only a flag; the logo itself is
// fetched from /me/logo-print by the two screens that draw it.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, getMe, getLogoPrint;

describe('logoPrint moved off /restaurants/me', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ getMe, getLogoPrint } = await import('./restaurant.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  function res() {
    return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  }
  const LOGO = { dataUrl: 'data:image/png;base64,' + 'A'.repeat(4000), escpos: 'B'.repeat(2000), width: 384, height: 96 };
  async function seed(logoPrint) {
    return Restaurant.create({
      name: 'Logo Cafe',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
      ...(logoPrint ? { logoPrint } : {}),
    });
  }

  test('getMe omits logoPrint and reports hasLogoPrint: true', async () => {
    const r = await seed(LOGO);
    const out = res();
    await getMe({ user: { restaurantId: String(r._id) } }, out, (e) => { if (e) throw e; });
    assert.equal(out.code, 200);
    assert.equal('logoPrint' in out.body, false);
    assert.equal(out.body.hasLogoPrint, true);
  });

  test('getMe reports hasLogoPrint: false when there is no logo', async () => {
    const r = await seed(null);
    const out = res();
    await getMe({ user: { restaurantId: String(r._id) } }, out, (e) => { if (e) throw e; });
    assert.equal(out.body.hasLogoPrint, false);
  });

  test('getLogoPrint returns the stored logo', async () => {
    const r = await seed(LOGO);
    const out = res();
    await getLogoPrint({ user: { restaurantId: String(r._id) } }, out, (e) => { if (e) throw e; });
    assert.equal(out.body.logoPrint.dataUrl, LOGO.dataUrl);
    assert.equal(out.body.logoPrint.escpos, LOGO.escpos);
  });

  test('getLogoPrint returns null when there is no logo', async () => {
    const r = await seed(null);
    const out = res();
    await getLogoPrint({ user: { restaurantId: String(r._id) } }, out, (e) => { if (e) throw e; });
    assert.equal(out.body.logoPrint, null);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/controllers/logoPrint.test.js`
Expected: FAIL — `getLogoPrint` is not exported, and `getMe` still returns `logoPrint`.

- [ ] **Step 3: Implement**

In `getMe`, directly after `delete out.printAgentToken;`:

```javascript
    // logoPrint is ~55 KB at stores with a receipt logo (base64 dataUrl + ESC/POS
    // bitmap), and every dashboard/POS load fetched it only to ignore it. Browser
    // print and the receipt designer fetch it from GET /me/logo-print instead.
    out.hasLogoPrint = !!out.logoPrint?.dataUrl;
    delete out.logoPrint;
```

Add after `getMe`:

```javascript
export async function getLogoPrint(req, res, next) {
  try {
    const restaurantId = req.user.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });
    const r = await Restaurant.findById(restaurantId).select('logoPrint').lean();
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    res.json({ logoPrint: r.logoPrint?.dataUrl ? r.logoPrint : null });
  } catch (err) {
    next(err);
  }
}
```

In `server/src/routes/restaurant.routes.js`, directly after `router.get('/me', requireRestaurant, restaurantController.getMe);`:

```javascript
router.get('/me/logo-print', requireRestaurant, restaurantController.getLogoPrint);
```

In `server/src/config/modules.js`, add `'logo-print'` to `ME_SELF_SERVICE_READ_ONLY` with a comment — the POS needs it to print a bill whatever the caller's module ticks, and there is no write on this path (the logo is written via `PUT /me/logo`, which stays governed by Settings):

```javascript
const ME_SELF_SERVICE_READ_ONLY = new Set([
  'guided-flow', 'fast-pos-flow', 'ordering-flow',
  'frequent-items',
  'logo-print',           // browser-print draws it on every bill, whatever the role
]);
```

Then check whether a test pins the contents of these module sets (`grep -rn "ME_SELF_SERVICE_READ_ONLY\|frequent-items" server/src --include='*.test.js'`); if one lists the allowed `/me` paths, add `logo-print` there too.

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/controllers/logoPrint.test.js`, plus every test file that references `getMe`, `ME_SELF_SERVICE_READ_ONLY` or `modulePermissions` (`grep -rl "getMe\|ME_SELF_SERVICE\|modulePermissions" server/src --include='*.test.js'`).
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/routes/restaurant.routes.js server/src/config/modules.js server/src/controllers/logoPrint.test.js
git commit -m "perf(restaurant): ship the print logo on demand, not on every /me load"
```

---

## Task 4: Client — load the print logo on demand

**Files:**
- Create: `client/src/services/logoPrint.js`
- Modify: `client/src/services/printDispatcher.js` (`runBrowserPrintPath` at ~line 217 and its two call sites at ~lines 65 and 78)
- Modify: `client/src/pages/owner/spotmap/SettleSheet.jsx` (~line 786)
- Modify: `client/src/components/owner/ReceiptDesigner.jsx` (~lines 126-127 and the `onSaved` at ~line 205)
- Test: `client/src/services/__tests__/logoPrint.test.js` (new)

**Interfaces:**
- Consumes: Task 3's `hasLogoPrint` flag and `GET /restaurants/me/logo-print`.
- Produces: `loadLogoPrint(restaurant) → Promise<logoPrint|null>`, `withLogoPrint(restaurant) → Promise<restaurant with logoPrint>`, `invalidateLogoPrint()`.

- [ ] **Step 1: Write the failing test** — create `client/src/services/__tests__/logoPrint.test.js`:

```javascript
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../api/axiosInstance.js', () => ({ default: { get: vi.fn() } }));
import axios from '../../api/axiosInstance.js';
import { loadLogoPrint, withLogoPrint, invalidateLogoPrint } from '../logoPrint.js';

const LOGO = { dataUrl: 'data:image/png;base64,AAAA', escpos: 'BBBB', width: 384, height: 96 };

describe('logoPrint loader', () => {
  beforeEach(() => { axios.get.mockReset(); invalidateLogoPrint(); });

  it('makes no request when the restaurant has no logo', async () => {
    expect(await loadLogoPrint({ _id: 'r1', hasLogoPrint: false })).toBeNull();
    expect(axios.get).not.toHaveBeenCalled();
  });

  it('fetches once and shares the result across concurrent callers', async () => {
    axios.get.mockResolvedValue({ data: { logoPrint: LOGO } });
    const r = { _id: 'r1', hasLogoPrint: true };
    const [a, b] = await Promise.all([loadLogoPrint(r), loadLogoPrint(r)]);
    expect(a).toEqual(LOGO);
    expect(b).toEqual(LOGO);
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(axios.get).toHaveBeenCalledWith('/restaurants/me/logo-print');
  });

  it('uses logoPrint already on the restaurant (older server) without a request', async () => {
    expect(await loadLogoPrint({ _id: 'r1', logoPrint: LOGO })).toEqual(LOGO);
    expect(axios.get).not.toHaveBeenCalled();
  });

  it('returns null on failure and retries on the next call', async () => {
    axios.get.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ data: { logoPrint: LOGO } });
    const r = { _id: 'r1', hasLogoPrint: true };
    expect(await loadLogoPrint(r)).toBeNull();
    expect(await loadLogoPrint(r)).toEqual(LOGO);
    expect(axios.get).toHaveBeenCalledTimes(2);
  });

  it('withLogoPrint attaches the logo without mutating the input', async () => {
    axios.get.mockResolvedValue({ data: { logoPrint: LOGO } });
    const r = { _id: 'r1', hasLogoPrint: true, name: 'X' };
    const out = await withLogoPrint(r);
    expect(out.logoPrint).toEqual(LOGO);
    expect(out.name).toBe('X');
    expect('logoPrint' in r).toBe(false);
  });

  it('invalidateLogoPrint forces a refetch (after a new logo upload)', async () => {
    axios.get.mockResolvedValue({ data: { logoPrint: LOGO } });
    const r = { _id: 'r1', hasLogoPrint: true };
    await loadLogoPrint(r);
    invalidateLogoPrint();
    await loadLogoPrint(r);
    expect(axios.get).toHaveBeenCalledTimes(2);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/services/__tests__/logoPrint.test.js`
Expected: FAIL — `../logoPrint.js` does not exist.

- [ ] **Step 3: Implement** — create `client/src/services/logoPrint.js`:

```javascript
import axios from '../api/axiosInstance.js';

// GET /restaurants/me no longer carries logoPrint (~55 KB at stores with a receipt
// logo). The screens that draw it — browser print and the receipt designer — load
// it here, once per page per restaurant.
const cache = new Map(); // restaurantId -> Promise<logoPrint|null>

export function loadLogoPrint(restaurant) {
  // An older server still sends logoPrint inline — use it as-is.
  if (restaurant && restaurant.logoPrint !== undefined) return Promise.resolve(restaurant.logoPrint || null);
  if (!restaurant?.hasLogoPrint) return Promise.resolve(null);
  const key = String(restaurant._id || '');
  if (!cache.has(key)) {
    cache.set(key, axios.get('/restaurants/me/logo-print')
      .then(({ data }) => data?.logoPrint || null)
      .catch(() => { cache.delete(key); return null; }));
  }
  return cache.get(key);
}

export async function withLogoPrint(restaurant) {
  if (!restaurant || restaurant.logoPrint !== undefined) return restaurant;
  return { ...restaurant, logoPrint: await loadLogoPrint(restaurant) };
}

export function invalidateLogoPrint() {
  cache.clear();
}
```

Wire it in:

1. `client/src/services/printDispatcher.js` — import `withLogoPrint` from `./logoPrint.js`; make `runBrowserPrintPath` `async`, and as its first line `const r = await withLogoPrint(restaurant);`, then pass `r` (not `restaurant`) to `printInvoiceViaBrowser` / `printOrderReceiptViaBrowser`. At both call sites (~lines 65 and 78) change `runBrowserPrintPath({...});` to `await runBrowserPrintPath({...});` — both are inside the async `dispatchPrint`.
2. `client/src/pages/owner/spotmap/SettleSheet.jsx` ~line 786 (inside an async handler that already `await`s `dispatchPrint`) — import `withLogoPrint` and change `printOrderReceiptViaBrowser(draft, restaurant, 'bill');` to `printOrderReceiptViaBrowser(draft, await withLogoPrint(restaurant), 'bill');`.
3. `client/src/components/owner/ReceiptDesigner.jsx` — import `loadLogoPrint, invalidateLogoPrint` from `../../services/logoPrint.js`. After `const [logoPrint, setLogoPrint] = useState(initialLogoPrint);` add:

```javascript
  // /restaurants/me no longer carries the logo; load it for the preview.
  useEffect(() => {
    if (initialLogoPrint || !restaurant?.hasLogoPrint) return undefined;
    let alive = true;
    loadLogoPrint(restaurant).then((lp) => { if (alive && lp) setLogoPrint((prev) => prev ?? lp); });
    return () => { alive = false; };
  }, [restaurant?._id, restaurant?.hasLogoPrint]); // eslint-disable-line react-hooks/exhaustive-deps
```

   and in the `onSaved` handler (~line 205) call `invalidateLogoPrint();` before `setLogoPrint(...)`. Add `useEffect` to the React import if it's missing.

- [ ] **Step 4: Run to verify**

Run: `cd client && npx vitest run src/services/__tests__/logoPrint.test.js` plus every existing test touching the modified files (`grep -rl "printDispatcher\|SettleSheet\|ReceiptDesigner\|browserPrinter" client/src --include='*.test.*'`).
Expected: new test PASS; existing tests pass as before (if one asserts `runBrowserPrintPath`/browser print was called synchronously, `await` the dispatch in that test — do not change what it asserts).

- [ ] **Step 5: Commit**

```bash
git add client/src/services/logoPrint.js client/src/services/__tests__/logoPrint.test.js client/src/services/printDispatcher.js client/src/pages/owner/spotmap/SettleSheet.jsx client/src/components/owner/ReceiptDesigner.jsx
git commit -m "perf(print): load the receipt logo on demand for browser print + designer"
```

---

## Task 5: Client — the dashboard stops re-fetching `/restaurants/me` and `today-summary`

**Files:**
- Modify: `client/src/pages/owner/Dashboard.jsx` (lines ~35-36 state, ~52-58 the `/restaurants/me` effect, ~277-279 the `restaurantError` block)
- Modify: `client/src/api/todayReport.js` (`getTodaySummary`)
- Modify: `client/src/components/owner/NetTodayCard.jsx` (~line 19)
- Test: `client/src/api/__tests__/todayReport.test.js` (new)

**Interfaces:**
- Produces: `getTodaySummary` shares one in-flight/fresh (≤10 s) request per identical `(restaurantId, params)`; `export function _clearTodaySummaryCache()` test hook.

- [ ] **Step 1: Write the failing test** — create `client/src/api/__tests__/todayReport.test.js`:

```javascript
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({ default: { get: vi.fn() } }));
import axios from '../axiosInstance.js';
import { getTodaySummary, _clearTodaySummaryCache } from '../todayReport.js';

describe('getTodaySummary request sharing', () => {
  beforeEach(() => { axios.get.mockReset(); axios.get.mockResolvedValue({ data: { totals: {} } }); _clearTodaySummaryCache(); });
  afterEach(() => { vi.useRealTimers(); });

  it('identical concurrent requests share one network call', async () => {
    await Promise.all([
      getTodaySummary('r1', { preset: 'today', tz: 'Asia/Kolkata' }),
      getTodaySummary('r1', { preset: 'today', tz: 'Asia/Kolkata' }),
    ]);
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  it('different params are separate requests', async () => {
    await getTodaySummary('r1', { preset: 'today' });
    await getTodaySummary('r1', { preset: 'yesterday' });
    expect(axios.get).toHaveBeenCalledTimes(2);
  });

  it('a request older than 10s is re-fetched (the 30s dashboard poll stays live)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-19T10:00:00Z'));
    await getTodaySummary('r1', { preset: 'today' });
    vi.setSystemTime(new Date('2026-09-19T10:00:11Z'));
    await getTodaySummary('r1', { preset: 'today' });
    expect(axios.get).toHaveBeenCalledTimes(2);
  });

  it('a failed request is not cached', async () => {
    axios.get.mockRejectedValueOnce(new Error('down'));
    await expect(getTodaySummary('r1', { preset: 'today' })).rejects.toThrow('down');
    await getTodaySummary('r1', { preset: 'today' });
    expect(axios.get).toHaveBeenCalledTimes(2);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/api/__tests__/todayReport.test.js`
Expected: FAIL — `_clearTodaySummaryCache` is not exported / the concurrent test sees 2 calls.

- [ ] **Step 3: Implement**

Replace the body of `client/src/api/todayReport.js` after the import with:

```javascript
// Two dashboard cards (NetTodayCard, TodayReportCard) each asked for today's
// summary on load — ~850 ms aggregations measured on prod. Identical requests
// within 10 s now share one response; the cards' 30 s polls still get fresh data.
const TTL_MS = 10_000;
const recent = new Map(); // key -> { at, promise }

export function _clearTodaySummaryCache() { recent.clear(); }

/**
 * Fetch the dashboard operational report for a window.
 * One of: preset | (from & to) | date | none(=today).
 * @param {string} restaurantId
 * @param {{ date?: string, from?: string, to?: string, preset?: string, tz?: string }} [opts]
 */
export function getTodaySummary(restaurantId, { date, from, to, preset, tz } = {}) {
  const params = {};
  if (preset) params.preset = preset;
  if (from) params.from = from;
  if (to) params.to = to;
  if (date) params.date = date;
  if (tz) params.tz = tz;
  const key = `${restaurantId}|${JSON.stringify(params)}`;
  const hit = recent.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise;
  const promise = axios
    .get(`/restaurants/${restaurantId}/orders/today-summary`, { params })
    .catch((err) => { recent.delete(key); throw err; });
  recent.set(key, { at: Date.now(), promise });
  return promise;
}
```

In `client/src/components/owner/NetTodayCard.jsx`: import `useRestaurant` from `../../context/RestaurantContext.jsx`, read `const restaurant = useRestaurant();`, and change `getTodaySummary(restaurantId),` to build params exactly the way `TodayReportCard.fetchSummary` does for its default selection — `{ preset: 'today' }` plus `tz` when the timezone is set:

```javascript
      getTodaySummary(restaurantId, {
        preset: 'today',
        ...(restaurant?.settings?.timezone ? { tz: restaurant.settings.timezone } : {}),
      }),
```

(Verify `selectionToParams`'s default in `TodayReportCard.jsx` produces `{ preset: 'today' }`; if it produces something else, mirror that instead — the point is an identical key so the two cards share one request. NetTodayCard only reads `totals.revenue`, which is the same for both.)

In `client/src/pages/owner/Dashboard.jsx`: `RestaurantContext` already holds the `/restaurants/me` result the shell loaded. Import `useRestaurant` from `../../context/RestaurantContext.jsx`; replace `const [restaurant, setRestaurant] = useState(null);` with `const restaurant = useRestaurant();`; delete `const [restaurantError, setRestaurantError] = useState('');`, the whole `useEffect` that calls `axios.get('/restaurants/me')`, and the `{restaurantError && !restaurant && (...)}` block (~lines 277-279). Confirm with `grep -n "setRestaurant\|restaurantError" client/src/pages/owner/Dashboard.jsx` that nothing else references them, and that `useState`/`axios` are still used (remove an import only if it became unused).

- [ ] **Step 4: Run to verify**

Run: `cd client && npx vitest run src/api/__tests__/todayReport.test.js` plus existing tests for the touched files (`grep -rl "Dashboard\|NetTodayCard\|TodayReportCard\|todayReport" client/src --include='*.test.*'`).
Expected: all PASS. If an existing Dashboard test mocked `axios.get('/restaurants/me')` to supply the restaurant, supply it through the `RestaurantContext` mock instead — keep the assertions.

- [ ] **Step 5: Commit**

```bash
git add client/src/api/todayReport.js client/src/api/__tests__/todayReport.test.js client/src/components/owner/NetTodayCard.jsx client/src/pages/owner/Dashboard.jsx
git commit -m "perf(dashboard): one /me and one today-summary per load, not three"
```

---

## Task 6: Client — Spot Map stops firing `/orders` pairs on every order event

**Files:**
- Create: `client/src/hooks/useTrailingThrottle.js`
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx` (the initial fetch/poll effect ~285-291; `lastGridRefreshRef`/`refreshGridThrottled` ~296-306; the socket effect ~307-326)
- Test: `client/src/hooks/__tests__/useTrailingThrottle.test.js` (new), `client/src/pages/owner/spotmap/__tests__/spotMapPageLaneThrottle.test.jsx` (new)

**Interfaces:**
- Produces: `useTrailingThrottle(fn, ms) → stable () => void` — runs `fn` immediately if `ms` has passed since the last run; otherwise schedules exactly one run at the end of the window (never drops the last call); cleans up on unmount. Always calls the latest `fn`.

- [ ] **Step 1: Write the failing tests**

`client/src/hooks/__tests__/useTrailingThrottle.test.js`:

```javascript
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import useTrailingThrottle from '../useTrailingThrottle.js';

describe('useTrailingThrottle', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-09-19T10:00:00Z')); });
  afterEach(() => { vi.useRealTimers(); });

  it('runs the first call immediately', () => {
    const fn = vi.fn();
    const { result } = renderHook(() => useTrailingThrottle(fn, 2000));
    result.current();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('defers calls inside the window into ONE trailing run — never drops the last', () => {
    const fn = vi.fn();
    const { result } = renderHook(() => useTrailingThrottle(fn, 2000));
    result.current();            // immediate
    result.current();            // deferred
    result.current();            // collapses into the same deferred run
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('keeps a stable identity across re-renders and calls the latest fn', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { result, rerender } = renderHook(({ f }) => useTrailingThrottle(f, 2000), { initialProps: { f: first } });
    const id = result.current;
    rerender({ f: second });
    expect(result.current).toBe(id);
    result.current();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it('clears a pending run on unmount', () => {
    const fn = vi.fn();
    const { result, unmount } = renderHook(() => useTrailingThrottle(fn, 2000));
    result.current();
    result.current();
    unmount();
    vi.advanceTimersByTime(5000);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
```

`client/src/pages/owner/spotmap/__tests__/spotMapPageLaneThrottle.test.jsx` — copy the full mock block (react-router-dom, authStore, RestaurantContext, `useSpotMapData`, axiosInstance, `useSocket` with the `handlers` capture) verbatim from `spotMapPageTableUpdatedSocket.test.jsx`, change the axios mock to `default: { get: vi.fn(() => Promise.resolve({ data: [] })), post: vi.fn() }`, then:

```jsx
import { render, waitFor, act } from '@testing-library/react';
// ...mocks copied from spotMapPageTableUpdatedSocket.test.jsx...
import axios from '../../../../api/axiosInstance.js';
import SpotMapPage from '../SpotMapPage.jsx';

const laneCalls = () => axios.get.mock.calls.filter(([url, cfg]) => /\/orders$/.test(url) && cfg?.params?.scope === 'counter').length;

describe('SpotMapPage — order events refresh the lanes throttled, not per event', () => {
  it('a burst of order events fetches the takeaway lane once now and once after the window', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<SpotMapPage />);
    await waitFor(() => expect(handlers['order:updated']).toBeTypeOf('function'));
    const baseline = laneCalls();

    act(() => { handlers['order:updated'](); handlers['order:updated'](); handlers['order:new'](); });
    expect(laneCalls() - baseline).toBe(1);

    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(laneCalls() - baseline).toBe(2);
    vi.useRealTimers();
  });
});
```

(If the mount-time fetch or the fallback poll lands inside the counted window and makes the count flaky, measure `baseline` after `vi.advanceTimersByTime(0)` and assert on the deltas as written — do not relax the "1 then 2" shape.)

- [ ] **Step 2: Run to verify they fail**

Run: `cd client && npx vitest run src/hooks/__tests__/useTrailingThrottle.test.js src/pages/owner/spotmap/__tests__/spotMapPageLaneThrottle.test.jsx`
Expected: FAIL — the hook module doesn't exist; the Spot Map burst produces 3 lane fetches, not 1.

- [ ] **Step 3: Implement** — create `client/src/hooks/useTrailingThrottle.js`:

```javascript
import { useCallback, useEffect, useRef } from 'react';

/**
 * Run `fn` at most once per `ms`. A call inside the window is deferred to the end
 * of the window — never dropped — and several such calls collapse into one run.
 * Returns a stable function; it always calls the latest `fn`.
 */
export default function useTrailingThrottle(fn, ms) {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const lastRef = useRef(0);
  const timerRef = useRef(null);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  return useCallback(() => {
    const elapsed = Date.now() - lastRef.current;
    if (elapsed >= ms) {
      lastRef.current = Date.now();
      fnRef.current();
      return;
    }
    if (timerRef.current) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      lastRef.current = Date.now();
      fnRef.current();
    }, ms - elapsed);
  }, [ms]);
}
```

In `SpotMapPage.jsx` (import `useTrailingThrottle` from `../../../hooks/useTrailingThrottle.js`):

1. Replace `const lastGridRefreshRef = useRef(0);` and the whole `const refreshGridThrottled = useCallback(() => { … }, [refreshTables]);` with (keep the existing comment block above it):

```javascript
  // Grid only. This fires on every order event and every 15s; pulling the
  // whole menu with it is what put the punch behind a queue of large GETs.
  // Trailing, not leading: the last event of a burst must still refresh.
  const refreshGridThrottled = useTrailingThrottle(refreshTables, 2000);

  // Both lanes on every order event used to fire two /orders GETs per event on
  // every open Spot Map (pairs every ~2s at a busy store, 2026-09-19 logs).
  const refreshLanesThrottled = useTrailingThrottle(() => { fetchTakeaway(); fetchDelivery(); }, 2000);
```

   These must be declared after `fetchTakeaway`/`fetchDelivery` and before the effects that use them — move the declaration up if needed, nothing else.

2. In the socket effect change `const onOrder = () => { fetchTakeaway(); fetchDelivery(); refreshGridThrottled(); };` to `const onOrder = () => { refreshLanesThrottled(); refreshGridThrottled(); };` and its dependency array from `[socket, fetchTakeaway, fetchDelivery, refreshGridThrottled]` to `[socket, refreshLanesThrottled, refreshGridThrottled]`.

3. In the initial fetch effect change the poll `setInterval(() => { fetchTakeaway(); fetchDelivery(); }, 8000)` to `30000`, with this comment above it:

```javascript
    // Fallback only — socket order events drive the lanes (throttled above). This
    // was 8s and ran even with a live socket, doubling every store's /orders load.
```

   Leave every direct `fetchTakeaway()`/`fetchDelivery()` call after a local action (assign rider, dispatch, settle, the `onPunched`-style handlers) unchanged — a device's own action must show immediately.

   If `useRef` is no longer used anywhere in the file after removing `lastGridRefreshRef`, remove it from the React import; otherwise leave the import alone.

- [ ] **Step 4: Run to verify**

Run: `cd client && npx vitest run src/hooks/__tests__/useTrailingThrottle.test.js src/pages/owner/spotmap/__tests__/`
Expected: the two new files PASS; `spotMapPageTableUpdatedSocket.test.jsx` and `spotMapPagePullToRefresh.test.jsx` still PASS. (`SpotMapPage.test.jsx` has pre-existing failures unrelated to this work — compare its result against a run on the base commit and report both; don't fix them here.)

- [ ] **Step 5: Commit**

```bash
git add client/src/hooks/useTrailingThrottle.js client/src/hooks/__tests__/useTrailingThrottle.test.js client/src/pages/owner/spotmap/SpotMapPage.jsx client/src/pages/owner/spotmap/__tests__/spotMapPageLaneThrottle.test.jsx
git commit -m "perf(spotmap): throttle lane refetches on order events, 30s fallback poll"
```

---

## Task 7: Client — stop re-polling endpoints that can only return 403

**Files:**
- Modify: `client/src/components/owner/AgentStatusPill.jsx` (the `catch` in `poll`)
- Modify: `client/src/services/hubDiscovery.js` (`discoverOnce`)
- Modify: `client/src/pages/owner/spotmap/SpotMapPage.jsx` (`fetchRiders`, ~lines 262-267)
- Test: `client/src/components/owner/__tests__/AgentStatusPill.test.jsx` (new), `client/src/services/__tests__/hubDiscovery.test.js` (new)

**Interfaces:**
- Produces: nothing other tasks consume.

- [ ] **Step 1: Write the failing tests**

`client/src/components/owner/__tests__/AgentStatusPill.test.jsx`:

```jsx
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../api/printAgent.js', () => ({ getAgentStatus: vi.fn() }));
import { getAgentStatus } from '../../../api/printAgent.js';
import AgentStatusPill from '../AgentStatusPill.jsx';

describe('AgentStatusPill polling', () => {
  afterEach(() => { vi.useRealTimers(); getAgentStatus.mockReset(); });

  it('stops polling after a 403 — the role can never see printers', async () => {
    vi.useFakeTimers();
    getAgentStatus.mockRejectedValue({ response: { status: 403 } });
    render(<MemoryRouter><AgentStatusPill printerType="agent" /></MemoryRouter>);
    await act(async () => { await vi.advanceTimersByTimeAsync(95_000); });
    expect(getAgentStatus).toHaveBeenCalledTimes(1);
  });

  it('keeps polling every 30s after other failures (network blips)', async () => {
    vi.useFakeTimers();
    getAgentStatus.mockRejectedValue(new Error('network'));
    render(<MemoryRouter><AgentStatusPill printerType="agent" /></MemoryRouter>);
    await act(async () => { await vi.advanceTimersByTimeAsync(65_000); });
    expect(getAgentStatus).toHaveBeenCalledTimes(3);
  });
});
```

`client/src/services/__tests__/hubDiscovery.test.js` (the module starts itself on import, so reset modules per test and import after the mocks):

```javascript
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const fetchHub = vi.fn();
vi.mock('../../api/hub.js', () => ({ fetchHub: (...a) => fetchHub(...a) }));
vi.mock('../hubSwitch.js', () => ({ HUB_URL_KEY: 'rb-hub-url' }));
vi.mock('../hubOrigin.js', () => ({ isHubOrigin: () => false }));
vi.mock('../../store/authStore.js', () => ({ useAuthStore: { getState: () => ({ user: { restaurantId: 'r1' } }) } }));
vi.mock('../../store/connectionStore.js', () => ({ useConnectionStore: { getState: () => ({ online: true }) } }));

describe('hubDiscovery', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.resetModules(); fetchHub.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it('stops asking after a 403 (store has no offline-mode plan)', async () => {
    fetchHub.mockRejectedValue({ response: { status: 403 } });
    await import('../hubDiscovery.js');
    await vi.advanceTimersByTimeAsync(31 * 60 * 1000);
    expect(fetchHub).toHaveBeenCalledTimes(1);
  });

  it('keeps asking every 10 minutes when the answer is fine', async () => {
    fetchHub.mockResolvedValue({ hubUrl: null });
    await import('../hubDiscovery.js');
    await vi.advanceTimersByTimeAsync(31 * 60 * 1000);
    expect(fetchHub).toHaveBeenCalledTimes(4);
  });
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd client && npx vitest run src/components/owner/__tests__/AgentStatusPill.test.jsx src/services/__tests__/hubDiscovery.test.js`
Expected: the two "stops … after a 403" tests FAIL (called 4 times); the other two PASS.

- [ ] **Step 3: Implement**

`AgentStatusPill.jsx` — change the `poll` body's `catch` so a 403 ends polling (the `return` skips the reschedule below it):

```javascript
      } catch (err) {
        if (cancelled) return;
        // 403 = this role can't see printers. It won't change mid-session, so stop
        // asking every 30s (prod logs showed it doing exactly that).
        if (err?.response?.status === 403) { setStatus(null); return; }
        setStatus({ agents: [], anyConnected: false, totalAgents: 0 });
      }
```

`hubDiscovery.js` — add `let forbidden = false;` above `discoverOnce`; make `if (forbidden) return;` its first line; and change its `catch {` to:

```javascript
  } catch (err) {
    // 403 = this store's plan has no offline mode. It won't change mid-session, so
    // stop asking every 10 minutes. Everything else stays silent, as before.
    if (err?.response?.status === 403) forbidden = true;
```

(keep the existing comment inside the catch).

`SpotMapPage.jsx` `fetchRiders` — riders are only used to assign delivery orders; skip the request at stores without delivery:

```javascript
  const fetchRiders = useCallback(() => {
    if (!restaurantId || !restaurant?.settings?.deliveryEnabled) return;
    axios.get(`/restaurants/${restaurantId}/riders`, { params: { active: true } })
      .then(({ data }) => setRiders(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [restaurantId, restaurant?.settings?.deliveryEnabled]);
```

(`restaurant` is already in scope in `SpotMapPage` — confirm with grep; if it's named differently there, use that name.)

- [ ] **Step 4: Run to verify**

Run: `cd client && npx vitest run src/components/owner/__tests__/AgentStatusPill.test.jsx src/services/__tests__/hubDiscovery.test.js src/pages/owner/spotmap/__tests__/`
Expected: all new tests PASS; the Spot Map test files behave as at the end of Task 6.

- [ ] **Step 5: Commit**

```bash
git add client/src/components/owner/AgentStatusPill.jsx client/src/components/owner/__tests__/AgentStatusPill.test.jsx client/src/services/hubDiscovery.js client/src/services/__tests__/hubDiscovery.test.js client/src/pages/owner/spotmap/SpotMapPage.jsx
git commit -m "perf(client): stop re-polling endpoints that can only return 403"
```

---

## Out of scope (deliberately)

- **Event-loop stalls (#1 in the measurement)** — needs a production CPU profile first; guessing would waste the batch.
- **One shared socket per tab (PERF-003)** — Batch B, ~1 day, its own plan.
- **`inventory.controller.js` has its own local `dateRangeInTZ` copy (~line 829)** — same NaN crash class; left for a follow-up so this batch doesn't touch inventory.
- **Old cached frontends and the logo:** a tablet still running pre-Task-4 JavaScript that uses browser-print will print bills without the logo until it reloads. Server-printed (agent/Bluetooth ESC/POS) bills are unaffected — the server reads `logoPrint` from the database directly.
