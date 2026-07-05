# Analytics "Everyday" Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the owner Analytics page into a plain-language, chart-first "everyday" dashboard with a day/period switch and period-over-period deltas, keeping every current section (grouped) except the menu engineering matrix.

**Architecture:** Backend stays additive — a shared period-math util drives a `comparison` block + single-day `hourly` breakdown in `getOverview`, and server-computed `movers` in `getDishes`; all existing response fields remain. Frontend replaces the 566-line single file with focused components under `client/src/pages/owner/analytics/` (period switch → fetch → hero + KPI deltas + movers + grouped sections), rendered with recharts.

**Tech Stack:** Node/Express ESM (`server/src`), Mongoose, `node:test` + `mongodb-memory-server`; React + Vite + Tailwind + recharts, Vitest.

## Global Constraints

- Server is **ES modules**; API error shape `{ error: 'message' }`.
- Server tests: `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>` (mongodb-memory-server only).
- Client tests/build: nvm node 22 (`nvm use 22`) then `npx vitest run <file>` / `npm run build`.
- **No emoji** — inline SVG / recharts only. Status colours (green up / red down / amber watch) are **always paired with a ▲/▼ glyph + text**, never colour alone.
- Money: `₹` + `toLocaleString('en-IN')`; figures use `tabular-nums`.
- **Internal/bogus orders stay excluded** from every analytics query: `internal.isInternal: { $ne: true }` (already present — preserve it on any new query).
- **Default period = This month.** Comparison: single day → **same weekday last week**; multi-day range → **immediately preceding same-length range**.
- Keep the **PDF export**, the **`analytics` plan-feature gate**, and **owner-only** access.
- Menu engineering matrix section + its client call are **removed**; the `getMenuMatrix` endpoint stays on the server.
- Commit on `repairtree`; do NOT push to origin (user gates pushes).

---

### Task 1: `analyticsPeriod` util — single-day detection + comparison range

**Files:**
- Create: `server/src/utils/analyticsPeriod.js`
- Test: `server/src/utils/analyticsPeriod.test.js`

**Interfaces:**
- Produces:
  - `isSingleDay(from, to) → boolean` — true when `from` and `to` fall on the same calendar day (compare `YYYY-MM-DD`).
  - `comparisonRange(from, to) → { from: string, to: string }` (ISO). Single day → both shifted back 7 days. Multi-day → the preceding same-length range ending 1ms before `from`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/utils/analyticsPeriod.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isSingleDay, comparisonRange } from './analyticsPeriod.js';

describe('analyticsPeriod', () => {
  it('isSingleDay true when from/to same calendar day', () => {
    assert.equal(isSingleDay('2026-07-05', '2026-07-05'), true);
    assert.equal(isSingleDay('2026-07-05T00:00:00Z', '2026-07-05T23:59:59Z'), true);
  });
  it('isSingleDay false across days', () => {
    assert.equal(isSingleDay('2026-07-01', '2026-07-05'), false);
  });
  it('single-day comparison = same day last week', () => {
    const c = comparisonRange('2026-07-05', '2026-07-05'); // Sun
    assert.equal(c.from.slice(0, 10), '2026-06-28');
    assert.equal(c.to.slice(0, 10), '2026-06-28');
  });
  it('multi-day comparison = preceding same-length range', () => {
    const c = comparisonRange('2026-07-01', '2026-07-07'); // 7-day span
    assert.equal(c.to.slice(0, 10), '2026-06-30');   // ends day before `from`
    assert.equal(c.from.slice(0, 10), '2026-06-24'); // 7 days earlier
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/utils/analyticsPeriod.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement**

```js
// server/src/utils/analyticsPeriod.js
const DAY_MS = 24 * 60 * 60 * 1000;

/** True when from/to are the same calendar day (YYYY-MM-DD prefix match). */
export function isSingleDay(from, to) {
  if (!from || !to) return false;
  return String(from).slice(0, 10) === String(to).slice(0, 10);
}

/**
 * Prior comparison range. Single day → same weekday last week (shift both -7d).
 * Multi-day → the same-length range immediately before `from`.
 */
export function comparisonRange(from, to) {
  const f = new Date(from);
  const t = new Date(to);
  if (isSingleDay(from, to)) {
    return {
      from: new Date(f.getTime() - 7 * DAY_MS).toISOString(),
      to: new Date(t.getTime() - 7 * DAY_MS).toISOString(),
    };
  }
  const span = t.getTime() - f.getTime();
  const cmpTo = new Date(f.getTime() - 1);
  const cmpFrom = new Date(cmpTo.getTime() - span);
  return { from: cmpFrom.toISOString(), to: cmpTo.toISOString() };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/utils/analyticsPeriod.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/utils/analyticsPeriod.js server/src/utils/analyticsPeriod.test.js
git commit -m "feat(analytics): period util — single-day detection + comparison range"
```

---

### Task 2: `getOverview` — comparison block + single-day hourly

**Files:**
- Modify: `server/src/controllers/analytics.controller.js` (`getOverview`)
- Test: `server/src/controllers/analyticsOverview.test.js` (create)

**Interfaces:**
- Consumes: `isSingleDay`, `comparisonRange` (Task 1).
- Produces: `getOverview` response gains `comparison: { totalRevenue, orderCount, aov }` (prior range) and, when the range is a single day, `hourly: [{ hour, revenue, orders }]` (0–23, only hours with data). Existing fields unchanged.

- [ ] **Step 1: Read the current getOverview**

Run: `cd server && awk '/export async function getOverview/,/^}/' src/controllers/analytics.controller.js`
Expected: see the `{ from, to }` filter, the in-memory reduction, and the `res.json({...})`.

- [ ] **Step 2: Write the failing test**

```js
// server/src/controllers/analyticsOverview.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, getOverview;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  await import('../models/Restaurant.js');
  ({ getOverview } = await import('./analytics.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Order.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

async function order(rid, total, iso, internal = false) {
  return Order.create({ restaurantId: rid, orderType: 'counter', total, createdAt: new Date(iso), items: [], status: 'served', ...(internal ? { internal: { isInternal: true } } : {}) });
}

describe('getOverview comparison + hourly', () => {
  it('returns comparison over the preceding same-length range, excluding internal', async () => {
    const rid = new mongoose.Types.ObjectId();
    await order(rid, 1000, '2026-07-02T10:00:00Z');           // current window
    await order(rid, 500, '2026-06-28T10:00:00Z');            // prior window (7-day span before)
    await order(rid, 9999, '2026-07-02T10:00:00Z', true);     // internal — excluded
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid) }, query: { from: '2026-07-01', to: '2026-07-07' } };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    assert.equal(res.body.totalRevenue, 1000);          // internal excluded
    assert.ok(res.body.comparison, 'has comparison block');
    assert.equal(res.body.comparison.totalRevenue, 500); // prior window
  });

  it('returns hourly for a single-day range', async () => {
    const rid = new mongoose.Types.ObjectId();
    await order(rid, 300, '2026-07-05T13:00:00Z');
    await order(rid, 200, '2026-07-05T20:00:00Z');
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid) }, query: { from: '2026-07-05', to: '2026-07-05' } };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    assert.ok(Array.isArray(res.body.hourly), 'has hourly array');
    const h13 = res.body.hourly.find((h) => h.hour === 13);
    assert.equal(h13?.revenue, 300);
    assert.equal(res.body.daily, undefined, 'single day omits daily (hourly instead) OR keeps daily — either is fine if hourly present');
  });
});
```

(If the implementation keeps `daily` on single-day ranges too, drop the last assertion — the binding requirement is that `hourly` is present for a single day.)

- [ ] **Step 3: Import the util**

At the top of `analytics.controller.js`:
```js
import { isSingleDay, comparisonRange } from '../utils/analyticsPeriod.js';
```

- [ ] **Step 4: Compute comparison + hourly, add to the response**

Inside `getOverview`, after the current numbers are computed and BEFORE `res.json({...})`, add:
```js
    // Period-over-period comparison (prior range per analyticsPeriod).
    let comparison = { totalRevenue: 0, orderCount: 0, aov: 0 };
    if (from && to) {
      const cmp = comparisonRange(from, to);
      const cmpOrders = await Order.find({
        restaurantId: filter.restaurantId,
        'internal.isInternal': { $ne: true },
        createdAt: { $gte: new Date(cmp.from), $lte: new Date(cmp.to) },
      }).select('total').lean();
      const cmpRev = cmpOrders.reduce((s, o) => s + (Number(o.total) || 0), 0);
      const cmpCount = cmpOrders.length;
      comparison = { totalRevenue: cmpRev, orderCount: cmpCount, aov: cmpCount ? cmpRev / cmpCount : 0 };
    }

    // Single-day → hour-by-hour breakdown.
    let hourly;
    if (from && to && isSingleDay(from, to)) {
      const byHour = {};
      for (const o of orders) {
        const h = new Date(o.createdAt).getUTCHours();
        if (!byHour[h]) byHour[h] = { hour: h, revenue: 0, orders: 0 };
        byHour[h].revenue += Number(o.total) || 0;
        byHour[h].orders += 1;
      }
      hourly = Object.values(byHour).sort((a, b) => a.hour - b.hour);
    }
```
Then add `comparison,` and `...(hourly ? { hourly } : {}),` to the `res.json({ ... })` object. (Use `filter.restaurantId` — reuse whatever the existing filter object names the restaurant id; if the code uses a local `restaurantId` var, use that.)

- [ ] **Step 5: Run tests**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/analyticsOverview.test.js`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/analytics.controller.js server/src/controllers/analyticsOverview.test.js
git commit -m "feat(analytics): getOverview returns comparison deltas + single-day hourly"
```

---

### Task 3: `getDishes` — server-computed movers

**Files:**
- Modify: `server/src/controllers/analytics.controller.js` (`getDishes`)
- Test: `server/src/controllers/analyticsMovers.test.js` (create)

**Interfaces:**
- Consumes: `isSingleDay`, `comparisonRange` (Task 1); the existing per-dish quantity computation in `getDishes`.
- Produces: `getDishes` response gains `movers: { mode: 'change' | 'count', up: [{ name, qty, pct }], down: [{ name, qty, pct }] }`. Multi-day → `mode: 'change'`, `pct` = % vs comparison range (top gainers / losers, `pct` null when no prior sales); single-day → `mode: 'count'`, `up` = top by qty, `down` = lowest-qty items that still sold, `pct` null. Existing `dishes` array unchanged.

- [ ] **Step 1: Read the current getDishes**

Run: `cd server && awk '/export async function getDishes/,/^}/' src/controllers/analytics.controller.js`
Expected: see how it aggregates `order.items` into per-dish `{ name, quantity, revenue, labels }`.

- [ ] **Step 2: Write the failing test**

```js
// server/src/controllers/analyticsMovers.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, MenuItem, getDishes;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: MenuItem } = await import('../models/MenuItem.js'));
  await import('../models/Restaurant.js');
  ({ getDishes } = await import('./analytics.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([Order.deleteMany({}), MenuItem.deleteMany({})]); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }
async function ord(rid, name, qty, iso) {
  return Order.create({ restaurantId: rid, orderType: 'counter', total: qty * 100, status: 'served', createdAt: new Date(iso), items: [{ name, quantity: qty, price: 100 }] });
}

describe('getDishes movers', () => {
  it('multi-day → mode change, up shows % vs comparison', async () => {
    const rid = new mongoose.Types.ObjectId();
    await ord(rid, 'Cold Brew', 10, '2026-07-02T10:00:00Z'); // current
    await ord(rid, 'Cold Brew', 4, '2026-06-28T10:00:00Z');  // comparison → +150%
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid) }, query: { from: '2026-07-01', to: '2026-07-07' } };
    const res = mockRes();
    await getDishes(req, res, (e) => { if (e) throw e; });
    assert.ok(res.body.movers, 'has movers');
    assert.equal(res.body.movers.mode, 'change');
    const cb = res.body.movers.up.find((x) => x.name === 'Cold Brew');
    assert.ok(cb && cb.pct >= 100, `expected a big +% for Cold Brew, got ${JSON.stringify(cb)}`);
  });

  it('single-day → mode count, up = top by qty', async () => {
    const rid = new mongoose.Types.ObjectId();
    await ord(rid, 'Latte', 8, '2026-07-05T10:00:00Z');
    await ord(rid, 'Tea', 2, '2026-07-05T11:00:00Z');
    const req = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid) }, query: { from: '2026-07-05', to: '2026-07-05' } };
    const res = mockRes();
    await getDishes(req, res, (e) => { if (e) throw e; });
    assert.equal(res.body.movers.mode, 'count');
    assert.equal(res.body.movers.up[0].name, 'Latte');
    assert.equal(res.body.movers.up[0].qty, 8);
  });
});
```

- [ ] **Step 3: Compute movers in getDishes**

Ensure `analytics.controller.js` imports the util (added in Task 2). In `getDishes`, after building the current per-dish quantities (a map/array of `{ name, quantity, ... }`), add:
```js
    // Movers: multi-day = % change vs the comparison range; single-day = top/quiet by count.
    const curQty = new Map(); // name → quantity (this period)
    for (const d of dishes) curQty.set(d.name, d.quantity); // `dishes` = the array already built above; adapt to the real variable
    let movers;
    if (from && to && isSingleDay(from, to)) {
      const sorted = [...curQty.entries()].map(([name, qty]) => ({ name, qty, pct: null }));
      sorted.sort((a, b) => b.qty - a.qty);
      movers = { mode: 'count', up: sorted.slice(0, 3), down: sorted.slice(-3).reverse().filter((x) => x.qty > 0) };
    } else if (from && to) {
      const cmp = comparisonRange(from, to);
      const prevOrders = await Order.find({
        restaurantId: filter.restaurantId,
        'internal.isInternal': { $ne: true },
        createdAt: { $gte: new Date(cmp.from), $lte: new Date(cmp.to) },
      }).select('items').lean();
      const prevQty = new Map();
      for (const o of prevOrders) for (const it of (o.items || [])) prevQty.set(it.name, (prevQty.get(it.name) || 0) + (Number(it.quantity) || 0));
      const changes = [...curQty.entries()].map(([name, qty]) => {
        const prev = prevQty.get(name) || 0;
        const pct = prev > 0 ? Math.round(((qty - prev) / prev) * 100) : null;
        return { name, qty, pct };
      });
      const withPct = changes.filter((c) => c.pct != null && qtyThreshold(c.qty));
      movers = {
        mode: 'change',
        up: withPct.filter((c) => c.pct > 0).sort((a, b) => b.pct - a.pct).slice(0, 3),
        down: withPct.filter((c) => c.pct < 0).sort((a, b) => a.pct - b.pct).slice(0, 3),
      };
    } else {
      movers = { mode: 'count', up: [], down: [] };
    }
```
Add a tiny helper near the top of the file: `const qtyThreshold = (q) => q >= 3;` (ignore noise from 1–2-unit dishes). Adapt `dishes` / `filter.restaurantId` to the real variable names in `getDishes`. Then add `movers,` to its `res.json({...})`.

- [ ] **Step 4: Run tests**

Run: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/analyticsMovers.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/analytics.controller.js server/src/controllers/analyticsMovers.test.js
git commit -m "feat(analytics): getDishes returns movers (change vs comparison / top-by-count)"
```

---

### Task 4: `PeriodSwitch` — preset resolution + control

**Files:**
- Create: `client/src/pages/owner/analytics/periodPresets.js`
- Create: `client/src/pages/owner/analytics/PeriodSwitch.jsx`
- Test: `client/src/pages/owner/analytics/periodPresets.test.js`

**Interfaces:**
- Produces:
  - `resolvePreset(preset, now) → { from, to, granularity }` where `preset ∈ 'today'|'yesterday'|'week'|'month'`, `from`/`to` are `YYYY-MM-DD`, `granularity` is `'day'` (today/yesterday) or `'range'` (week/month). `now` is injected for testability.
  - `PeriodSwitch({ value, onChange })` — segmented control (Today · Yesterday · This week · This month · a native date input for custom); calls `onChange({ from, to, granularity, preset })`.

- [ ] **Step 1: Write the failing test**

```js
// client/src/pages/owner/analytics/periodPresets.test.js
import { describe, it, expect } from 'vitest';
import { resolvePreset } from './periodPresets.js';

const NOW = new Date('2026-07-05T15:00:00'); // Sunday

describe('resolvePreset', () => {
  it('today → single day, granularity day', () => {
    const r = resolvePreset('today', NOW);
    expect(r).toMatchObject({ from: '2026-07-05', to: '2026-07-05', granularity: 'day' });
  });
  it('yesterday → previous day', () => {
    expect(resolvePreset('yesterday', NOW)).toMatchObject({ from: '2026-07-04', to: '2026-07-04', granularity: 'day' });
  });
  it('week → Monday..today, range', () => {
    const r = resolvePreset('week', NOW);
    expect(r.from).toBe('2026-06-29'); // Mon of that week
    expect(r.to).toBe('2026-07-05');
    expect(r.granularity).toBe('range');
  });
  it('month → 1st..today, range', () => {
    expect(resolvePreset('month', NOW)).toMatchObject({ from: '2026-07-01', to: '2026-07-05', granularity: 'range' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && export NVM_DIR="$HOME/.nvm"; . "$NVM_DIR/nvm.sh"; nvm use 22 && npx vitest run src/pages/owner/analytics/periodPresets.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement presets + control**

```js
// client/src/pages/owner/analytics/periodPresets.js
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function resolvePreset(preset, now = new Date()) {
  const y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  if (preset === 'today') { const t = iso(new Date(y, m, d)); return { from: t, to: t, granularity: 'day' }; }
  if (preset === 'yesterday') { const t = iso(new Date(y, m, d - 1)); return { from: t, to: t, granularity: 'day' }; }
  if (preset === 'week') {
    const dow = now.getDay(); const off = dow === 0 ? -6 : 1 - dow; // Monday start
    return { from: iso(new Date(y, m, d + off)), to: iso(new Date(y, m, d)), granularity: 'range' };
  }
  // month (default)
  return { from: iso(new Date(y, m, 1)), to: iso(new Date(y, m, d)), granularity: 'range' };
}
```

```jsx
// client/src/pages/owner/analytics/PeriodSwitch.jsx
import { resolvePreset } from './periodPresets.js';

const PRESETS = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
];

export default function PeriodSwitch({ value, onChange }) {
  const pick = (id) => onChange({ preset: id, ...resolvePreset(id) });
  const pickDate = (dateStr) => { if (dateStr) onChange({ preset: 'custom', from: dateStr, to: dateStr, granularity: 'day' }); };
  return (
    <div className="mb-4 flex flex-wrap items-center gap-1.5 rounded-xl bg-gray-100 p-1.5">
      {PRESETS.map((p) => (
        <button key={p.id} type="button" onClick={() => pick(p.id)}
          className={`rounded-lg px-3.5 py-2 text-[13px] font-bold transition ${value?.preset === p.id ? 'bg-gray-900 text-white' : 'text-gray-600 hover:text-gray-900'}`}>
          {p.label}
        </button>
      ))}
      <label className="ml-auto flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[13px] text-gray-600">
        <span aria-hidden>▤</span>
        <input type="date" className="bg-transparent text-[13px] outline-none" onChange={(e) => pickDate(e.target.value)} aria-label="Pick a date" />
      </label>
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/analytics/periodPresets.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/analytics/periodPresets.js client/src/pages/owner/analytics/PeriodSwitch.jsx client/src/pages/owner/analytics/periodPresets.test.js
git commit -m "feat(analytics): PeriodSwitch + preset resolution (Today/Yesterday/week/month/date)"
```

---

### Task 5: `deltaPct` helper + `DeltaChip` + `KpiRow`

**Files:**
- Create: `client/src/pages/owner/analytics/delta.js`
- Create: `client/src/pages/owner/analytics/DeltaChip.jsx`
- Create: `client/src/pages/owner/analytics/KpiRow.jsx`
- Test: `client/src/pages/owner/analytics/delta.test.js`

**Interfaces:**
- Produces:
  - `deltaPct(current, previous) → { pct: number|null, dir: 'up'|'down'|'flat' }` — `pct` null when `previous` is 0/undefined; `dir` from sign.
  - `DeltaChip({ current, previous, unit })` — renders "▲ 12%" green / "▼ 3%" red / "—" neutral, with an sr-only up/down word; colour always accompanies the glyph.
  - `KpiRow({ overview, comparisonLabel })` — the 3 tiles (Sales / Orders / Avg bill), each with a `DeltaChip` and a muted `comparisonLabel` (e.g. "vs last month" / "vs last Sat").

- [ ] **Step 1: Write the failing test**

```js
// client/src/pages/owner/analytics/delta.test.js
import { describe, it, expect } from 'vitest';
import { deltaPct } from './delta.js';

describe('deltaPct', () => {
  it('up', () => expect(deltaPct(112, 100)).toEqual({ pct: 12, dir: 'up' }));
  it('down', () => expect(deltaPct(97, 100)).toEqual({ pct: -3, dir: 'down' }));
  it('null when no previous', () => expect(deltaPct(50, 0)).toEqual({ pct: null, dir: 'flat' }));
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/analytics/delta.test.js`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement**

```js
// client/src/pages/owner/analytics/delta.js
export function deltaPct(current, previous) {
  const prev = Number(previous) || 0;
  if (prev === 0) return { pct: null, dir: 'flat' };
  const pct = Math.round(((Number(current) || 0) - prev) / prev * 100);
  return { pct, dir: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat' };
}
```

```jsx
// client/src/pages/owner/analytics/DeltaChip.jsx
import { deltaPct } from './delta.js';
export default function DeltaChip({ current, previous }) {
  const { pct, dir } = deltaPct(current, previous);
  if (pct == null) return <span className="text-[11px] font-bold text-gray-400">—</span>;
  const cls = dir === 'up' ? 'text-emerald-600' : dir === 'down' ? 'text-red-600' : 'text-gray-500';
  const glyph = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '■';
  return <span className={`text-[11px] font-bold ${cls}`}><span aria-hidden>{glyph}</span> <span className="sr-only">{dir}</span>{Math.abs(pct)}%</span>;
}
```

```jsx
// client/src/pages/owner/analytics/KpiRow.jsx
import DeltaChip from './DeltaChip.jsx';
const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
export default function KpiRow({ overview, comparisonLabel = 'vs last period' }) {
  const c = overview?.comparison || {};
  const Tile = ({ label, value, cur, prev }) => (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 text-center">
      <div className="text-[12px] font-bold text-gray-500">{label}</div>
      <div className="my-1 text-2xl font-black tabular-nums text-gray-900">{value}</div>
      <div className="text-[11px]"><DeltaChip current={cur} previous={prev} /> <span className="text-gray-400">{comparisonLabel}</span></div>
    </div>
  );
  return (
    <div className="mb-4 grid grid-cols-3 gap-3">
      <Tile label="Sales" value={money(overview?.totalRevenue)} cur={overview?.totalRevenue} prev={c.totalRevenue} />
      <Tile label="Orders" value={(overview?.orderCount ?? 0).toLocaleString('en-IN')} cur={overview?.orderCount} prev={c.orderCount} />
      <Tile label="Avg bill" value={money(overview?.aov)} cur={overview?.aov} prev={c.aov} />
    </div>
  );
}
```

- [ ] **Step 4: Run test + build**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/analytics/delta.test.js && npm run build 2>&1 | tail -2`
Expected: PASS; `files generated`.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/analytics/delta.js client/src/pages/owner/analytics/DeltaChip.jsx client/src/pages/owner/analytics/KpiRow.jsx client/src/pages/owner/analytics/delta.test.js
git commit -m "feat(analytics): deltaPct + DeltaChip + KpiRow"
```

---

### Task 6: `HeroSummary` + `Movers`

**Files:**
- Create: `client/src/pages/owner/analytics/HeroSummary.jsx`
- Create: `client/src/pages/owner/analytics/Movers.jsx`

**Interfaces:**
- Consumes: `deltaPct` (Task 5); `overview.comparison`, `dishes` response `movers`.
- Produces:
  - `HeroSummary({ overview, periodLabel, comparisonLabel })` — plain-language headline + a green/amber/red tag from the revenue delta. e.g. "You earned ₹X this {periodLabel} — ₹Y more than {comparisonLabel}." with tag "▲ 12%".
  - `Movers({ movers })` — two cards. `mode:'change'` → "Selling well" (up, `▲pct%`) / "Needs a look" (down, `▼pct%`). `mode:'count'` → "Selling well today" (up, "N sold") / "Quiet today" (down, "N sold").

- [ ] **Step 1: Build `HeroSummary`**

```jsx
// client/src/pages/owner/analytics/HeroSummary.jsx
import { deltaPct } from './delta.js';
const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
export default function HeroSummary({ overview, periodLabel = 'this month', comparisonLabel = 'last month' }) {
  const rev = Number(overview?.totalRevenue) || 0;
  const prev = Number(overview?.comparison?.totalRevenue) || 0;
  const { pct, dir } = deltaPct(rev, prev);
  const diff = Math.abs(rev - prev);
  const tag = dir === 'up' ? 'bg-emerald-100 text-emerald-800' : dir === 'down' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-700';
  const glyph = dir === 'up' ? '▲' : dir === 'down' ? '▼' : '■';
  return (
    <div className="mb-4 rounded-2xl border border-gray-200 bg-gradient-to-br from-indigo-50 to-emerald-50 p-5">
      <div className="text-2xl font-black leading-tight text-gray-900">You earned {money(rev)} {periodLabel}</div>
      {pct != null && (
        <div className="mt-1.5 text-[15px] text-gray-700">
          That's <b>{money(diff)} {dir === 'up' ? 'more' : 'less'}</b> than {comparisonLabel} — from <b>{(overview?.orderCount ?? 0).toLocaleString('en-IN')} orders</b>.
        </div>
      )}
      {pct != null && <span className={`mt-3 inline-block rounded-full px-3 py-1 text-[13px] font-bold ${tag}`}><span aria-hidden>{glyph}</span> {Math.abs(pct)}% vs {comparisonLabel}</span>}
    </div>
  );
}
```

- [ ] **Step 2: Build `Movers`**

```jsx
// client/src/pages/owner/analytics/Movers.jsx
export default function Movers({ movers }) {
  if (!movers || (!movers.up?.length && !movers.down?.length)) return null;
  const isChange = movers.mode === 'change';
  const upTitle = isChange ? 'Selling well' : 'Selling well today';
  const downTitle = isChange ? 'Needs a look' : 'Quiet today';
  const val = (x) => isChange ? `${x.pct > 0 ? '▲' : '▼'} ${Math.abs(x.pct)}%` : `${x.qty} sold`;
  const Panel = ({ title, rows, tone }) => (
    <div className={`rounded-2xl border p-4 ${tone === 'up' ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
      <h3 className={`mb-2 text-[14px] font-black ${tone === 'up' ? 'text-emerald-800' : 'text-amber-800'}`}>{title}</h3>
      {(rows || []).map((x, i) => (
        <div key={i} className="flex justify-between border-b border-black/5 py-1 text-[13px] text-gray-700 last:border-0">
          <span className="truncate">{x.name}</span>
          <b className={tone === 'up' ? 'text-emerald-600' : 'text-red-600'}>{val(x)}</b>
        </div>
      ))}
    </div>
  );
  return (
    <div className="mb-4 grid grid-cols-2 gap-3">
      <Panel title={upTitle} rows={movers.up} tone="up" />
      <Panel title={downTitle} rows={movers.down} tone="down" />
    </div>
  );
}
```

- [ ] **Step 3: Build**

Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -2`
Expected: `files generated`.

- [ ] **Step 4: Commit**

```bash
git add client/src/pages/owner/analytics/HeroSummary.jsx client/src/pages/owner/analytics/Movers.jsx
git commit -m "feat(analytics): HeroSummary + Movers"
```

---

### Task 7: `TrendChart` (day-by-day / hour-by-hour)

**Files:**
- Create: `client/src/pages/owner/analytics/TrendChart.jsx`

**Interfaces:**
- Consumes: `overview.daily` (`[{date, revenue}]`) and `overview.hourly` (`[{hour, revenue, orders}]`).
- Produces: `TrendChart({ overview, granularity })` — a recharts area chart. `granularity:'day'` uses `hourly` with an hour X-axis (formats `13` → `1 PM`); otherwise uses `daily` with the date X-axis. Renders nothing if the relevant series is empty.

- [ ] **Step 1: Build the component**

```jsx
// client/src/pages/owner/analytics/TrendChart.jsx
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';

const hourLabel = (h) => { const ap = h < 12 ? 'AM' : 'PM'; const hr = h % 12 === 0 ? 12 : h % 12; return `${hr} ${ap}`; };

export default function TrendChart({ overview, granularity }) {
  const single = granularity === 'day';
  const data = single
    ? (overview?.hourly || []).map((h) => ({ x: hourLabel(h.hour), revenue: h.revenue }))
    : (overview?.daily || []).map((d) => ({ x: d.date, revenue: d.revenue }));
  if (data.length === 0) return null;
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
          <defs>
            <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4f46e5" stopOpacity={0.25} />
              <stop offset="100%" stopColor="#4f46e5" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="x" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
          <YAxis tick={{ fontSize: 11 }} tickFormatter={(v) => `₹${(v / 1000).toFixed(0)}k`} />
          <Tooltip formatter={(v) => `₹${Number(v).toLocaleString('en-IN')}`} />
          <Area type="monotone" dataKey="revenue" stroke="#4f46e5" strokeWidth={2.5} fill="url(#rev)" name="Revenue" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
```

- [ ] **Step 2: Build**

Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -2`
Expected: `files generated` (confirms recharts import resolves).

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/analytics/TrendChart.jsx
git commit -m "feat(analytics): TrendChart (area, day or hour granularity)"
```

---

### Task 8: Section blocks — SectionGroup + Sales/Menu/Customers/Operations (matrix removed)

**Files:**
- Create: `client/src/pages/owner/analytics/SectionGroup.jsx`
- Create: `client/src/pages/owner/analytics/SalesOrders.jsx`
- Create: `client/src/pages/owner/analytics/MenuSection.jsx`
- Create: `client/src/pages/owner/analytics/CustomersSection.jsx`
- Create: `client/src/pages/owner/analytics/OperationsSection.jsx`

**Interfaces:**
- Consumes: the existing response data (`overview.revenueByTimeSlot/revenueByTable/orderVolumeByDay`, `dishes`, `profitability`, `sizeBreakdown`, `segments`, `upsellStats`, `purchaseSuggestions`) and `TrendChart` (Task 7).
- Produces: four presentational section components + a `SectionGroup({ title, children })` wrapper (an uppercase group header + a hairline). NO menu-engineering-matrix rendering anywhere.

- [ ] **Step 1: Read the current render to port each section's data + markup**

Run: `cd client && sed -n '200,566p' src/pages/owner/AnalyticsPage.jsx`
Expected: the current JSX for size breakdown, upsell, segments, daily revenue, order volume, time slots, revenue-by-table, dishes+labels, profitability, menu-matrix, purchase-suggestions. You will port each EXCEPT the menu-matrix block.

- [ ] **Step 2: Build `SectionGroup`**

```jsx
// client/src/pages/owner/analytics/SectionGroup.jsx
export default function SectionGroup({ title, children }) {
  return (
    <>
      <div className="mb-3 mt-6 flex items-center gap-2 text-[12px] font-black uppercase tracking-wider text-gray-500">
        {title}<span className="h-px flex-1 bg-gray-200" />
      </div>
      {children}
    </>
  );
}
```

- [ ] **Step 3: Build the four section components**

Port the existing markup into `SalesOrders.jsx` (TrendChart for revenue + order-volume bar + busiest time slots + revenue-by-table table), `MenuSection.jsx` ("Money-makers" = `profitability` sorted by profit as a ranked list + all-dishes table with labels + size/variant mix gated on `restaurant?.segment === 'cafe'`), `CustomersSection.jsx` (segments stat grid + top customers + upsell block), `OperationsSection.jsx` (purchase-suggestions restyled as the "Do this today · reorder" card). Reuse `Card`, `Badge`. Each component takes the data it needs as props and renders nothing when its data is empty. **Do not port the menu-engineering-matrix block.** Keep every figure `tabular-nums` and every status colour paired with a ▲/▼ glyph + word (labels: Bestseller = green, Low margin = amber, Slipping = red).

Because these are direct ports of existing JSX (already reviewed, working markup), no new unit tests are required — the build + the Task 10 shell wiring + Task 11 smoke verify them.

- [ ] **Step 4: Build**

Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -2`
Expected: `files generated`.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/analytics/SectionGroup.jsx client/src/pages/owner/analytics/SalesOrders.jsx client/src/pages/owner/analytics/MenuSection.jsx client/src/pages/owner/analytics/CustomersSection.jsx client/src/pages/owner/analytics/OperationsSection.jsx
git commit -m "feat(analytics): grouped section blocks (matrix removed)"
```

---

### Task 9: `AnalyticsPage` shell — wire it all together

**Files:**
- Modify: `client/src/pages/owner/AnalyticsPage.jsx` (rebuild)
- (App route `/analytics` + the lazy import already point at this file — unchanged.)

**Interfaces:**
- Consumes: `PeriodSwitch`, `KpiRow`, `HeroSummary`, `Movers`, `TrendChart`, `SectionGroup`, and the four section components.
- Produces: the composed page. Default period = **This month**. On period change, refetch overview/dishes/segments/size-breakdown/upsell/profitability/purchase-suggestions with `{ from, to }`; **stop calling** `analytics/menu-matrix`. Preserves the `analytics` plan-gate, owner-only access, error/loading states, and the PDF export.

- [ ] **Step 1: Rebuild the page shell**

Replace the body of `AnalyticsPage.jsx` so it:
1. Holds `const [period, setPeriod] = useState({ preset: 'month', ...resolvePreset('month') })` (import `resolvePreset`).
2. Renders `<PeriodSwitch value={period} onChange={setPeriod} />`.
3. Fetches on mount + whenever `period.from`/`period.to` change, using `period.from`/`period.to` as the `from`/`to` params (KEEP the existing 7 fetches; **delete the `menu-matrix` fetch and its `menuMatrix` state**).
4. Computes `comparisonLabel` = `period.granularity === 'day' ? 'last ' + <weekday of period.from> : (period.preset === 'week' ? 'last week' : 'last month')`, and `periodLabel` from the preset ("today"/"yesterday"/"this week"/"this month"/the date).
5. Renders, in order: `HeroSummary`, `KpiRow`, `Movers` (from `dishes` response `movers`), then `<SectionGroup title="Sales & orders"><SalesOrders overview={overview} granularity={period.granularity} /></SectionGroup>`, `MenuSection`, `CustomersSection`, `OperationsSection`.
6. Keeps the PDF export button in `PageHeader` actions — regenerate its content from the current data (drop any menu-matrix rows).
7. Widen the container from `max-w-4xl` to `max-w-5xl` (the grouped layout is wider).

Keep the top-of-file guards exactly as they are (the `/restaurants/me` fetch, the `analytics` plan-feature check / redirect, owner-only). The `movers` come from the `dishes` endpoint response (Task 3) — read `dishesRes.data.movers`.

- [ ] **Step 2: Build**

Run: `cd client && nvm use 22 && npm run build 2>&1 | tail -3`
Expected: `files generated`; no unresolved imports; no reference to `menuMatrix`/`menu-matrix` remains (`grep -n "menu-matrix\|menuMatrix" src/pages/owner/AnalyticsPage.jsx` → empty).

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/AnalyticsPage.jsx
git commit -m "feat(analytics): rebuild AnalyticsPage shell (everyday layout, period switch, matrix removed)"
```

---

### Task 10: Full regression + smoke

**Files:** none (verification).

- [ ] **Step 1: Server — analytics suite**

Run:
```bash
cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test \
  src/utils/analyticsPeriod.test.js src/controllers/analyticsOverview.test.js \
  src/controllers/analyticsMovers.test.js 2>&1 | tail -5
```
Expected: all `pass`, `fail 0`.

- [ ] **Step 2: Client — vitest + build**

Run: `cd client && nvm use 22 && npx vitest run src/pages/owner/analytics 2>&1 | tail -4 && npm run build 2>&1 | tail -2`
Expected: tests pass; `files generated`.

- [ ] **Step 3: Manual smoke (dev servers, a demo cafe with data)**

- Open `/analytics` → defaults to **This month**; hero headline + 3 KPI deltas + movers show; sections render grouped; **no menu matrix**.
- Switch to **Today** → trend becomes hour-by-hour; movers become "sold today" counts; KPI deltas say "vs last <weekday>".
- Switch to **Yesterday / This week**; pick a custom date.
- PDF export downloads and contains the current numbers (no matrix rows).
- Confirm a non-owner / no-`analytics`-plan account still can't reach the page.

- [ ] **Step 4: Commit (if any smoke fixes)**

```bash
git add -A && git commit -m "test(analytics): everyday redesign regression green"
```

---

## Self-Review Notes (author)

- **Spec coverage:** §2 period model + comparison → T1 (util) + T4 (presets) + T9 (labels); §4 backend adds → T2 (comparison+hourly) + T3 (movers); §3/§5 sections + component structure → T4–T9; matrix removal → T8 (not ported) + T9 (fetch removed); PDF/gate/owner-only preserved → T9; plain-language copy → T6/T8.
- **Type consistency:** `resolvePreset → {from,to,granularity}` (T4) consumed by T9; `comparison:{totalRevenue,orderCount,aov}` (T2) consumed by KpiRow/HeroSummary (T5/T6); `movers:{mode,up,down}` with `{name,qty,pct}` (T3) consumed by Movers (T6); `overview.hourly:[{hour,revenue,orders}]` (T2) consumed by TrendChart (T7).
- **Adaptation points flagged in-task:** T2/T3 use the real `filter.restaurantId`/`dishes` variable names from the existing controller; T8 ports existing JSX verbatim minus the matrix.
- **YAGNI:** the dashed "usual-by-this-hour" projection is left out (spec §8 defers it); movers use a `qty >= 3` noise threshold.
