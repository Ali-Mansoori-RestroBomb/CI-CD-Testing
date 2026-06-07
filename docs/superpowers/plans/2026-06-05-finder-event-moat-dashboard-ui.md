# Finder Event Moat — Phase 2 (Superadmin Dashboard UI) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A tabbed "Finder Insights" page in the `client/` superadmin that renders the Phase 1 moat endpoints (overview/active-returning/traffic/funnel, demand-gap, restaurant-demand, search-intel, concierge & group).

**Architecture:** One page (`FinderInsightsPage.jsx`) with internal tabs + a days-window selector; each tab lazy-fetches its `/api/v1/superadmin/finder/<section>` endpoint (Phase 1) on activation and renders metric cards / recharts / tables. Mirrors the existing `DashboardPage.jsx` pattern (axios `api`, loading/error states, recharts). Pure formatting logic is isolated + unit-tested.

**Tech Stack:** React + Vite + Tailwind, recharts v3.8.1 (already a dep), axios `api` (cookie-auth). `client/` has NO test runner → pure helpers tested with `node --test`; JSX verified with `vite build`.

---

## File Structure
**Create:**
- `client/src/pages/superadmin/finderInsights/format.js` — pure formatters (pct, duration, funnel stages).
- `client/src/pages/superadmin/finderInsights/format.test.js` — `node --test`.
- `client/src/api/finderInsights.js` — 5 thin endpoint getters.
- `client/src/pages/superadmin/FinderInsightsPage.jsx` — page shell: tabs + days selector + lazy fetch + states.
- `client/src/pages/superadmin/finderInsights/OverviewTab.jsx`
- `client/src/pages/superadmin/finderInsights/DemandGapTab.jsx`
- `client/src/pages/superadmin/finderInsights/RestaurantDemandTab.jsx`
- `client/src/pages/superadmin/finderInsights/SearchIntelTab.jsx`
- `client/src/pages/superadmin/finderInsights/ConciergeGroupTab.jsx`

**Modify:**
- `client/src/App.jsx` — import + `<Route path="finder-insights" .../>` inside the `/superadmin` block.
- `client/src/layouts/SuperadminLayout.jsx` — add a nav link.

## Endpoint response shapes (from Phase 1 — fixed)
- `overview` → `{dau,wau,mau,total_users,returning_users,sessions,avg_session_seconds,avg_searches_per_session,funnel{search,viewed,im_going,went},days}`
- `demand-gap` → `{rows:[{area,cuisine,searches,unmet}]}`
- `restaurant-demand` → `{rows:[{restaurant_id,viewed,im_going,went}]}`
- `search-intel` → `{total,no_match_rate,by_confidence,by_language,top_queries:[{q,n}]}`
- `concierge-group` → `{concierge{opened,message,pick,reject},group{start,created,joined,voted,decided,solved}}`

## Conventions
- **Helper tests:** `cd client && node --test src/pages/superadmin/finderInsights/format.test.js`
- **JSX build check:** `cd client && npm run build` (must exit 0 — catches import/JSX errors).
- **NEVER `git add -A`** (shared-index worktree) — stage explicit paths only.
- Pre-deploy the endpoints return 502 (no `FINDER_ADMIN_TOKEN` yet) — every tab must render a clean error/empty state, never crash.

---

### Task 1: Format helpers (TDD)

**Files:**
- Create: `client/src/pages/superadmin/finderInsights/format.js`
- Test: `client/src/pages/superadmin/finderInsights/format.test.js`

- [ ] **Step 1: Write the failing test**

```js
// client/src/pages/superadmin/finderInsights/format.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pctStr, secsToMin, funnelStages, num } from './format.js';

test('pctStr formats a 0..1 ratio as a percentage', () => {
  assert.equal(pctStr(0.0638864), '6.4%');
  assert.equal(pctStr(0), '0.0%');
  assert.equal(pctStr(null), '—');
  assert.equal(pctStr(undefined), '—');
});

test('secsToMin formats seconds as Xm Ys', () => {
  assert.equal(secsToMin(90), '1m 30s');
  assert.equal(secsToMin(0), '0m 0s');
  assert.equal(secsToMin(null), '0m 0s');
});

test('num renders numbers and a dash for nullish', () => {
  assert.equal(num(5), '5');
  assert.equal(num(0), '0');
  assert.equal(num(null), '—');
});

test('funnelStages computes counts + rate-of-search', () => {
  const s = funnelStages({ search: 100, viewed: 50, im_going: 20, went: 10 });
  assert.deepEqual(s.map((x) => x.key), ['search', 'viewed', 'im_going', 'went']);
  assert.equal(s[1].count, 50);
  assert.equal(s[1].rate, 0.5);
  assert.equal(s[0].rate, 1);
});

test('funnelStages tolerates an empty/missing funnel', () => {
  const s = funnelStages(undefined);
  assert.equal(s.length, 4);
  assert.equal(s[0].count, 0);
  assert.equal(s[1].rate, 0);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && node --test src/pages/superadmin/finderInsights/format.test.js`
Expected: FAIL — cannot find `./format.js`.

- [ ] **Step 3: Implement**

```js
// client/src/pages/superadmin/finderInsights/format.js
// Pure formatting helpers for the Finder Insights dashboard. No React/DOM, so
// they unit-test under plain `node --test`.

export function num(n) {
  return n == null || Number.isNaN(n) ? '—' : String(n);
}

export function pctStr(ratio) {
  if (ratio == null || Number.isNaN(ratio)) return '—';
  return `${(ratio * 100).toFixed(1)}%`;
}

export function secsToMin(s) {
  if (!s || Number.isNaN(s)) return '0m 0s';
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return `${m}m ${sec}s`;
}

export function funnelStages(funnel) {
  const f = funnel || {};
  const search = f.search || 0;
  const rate = (n) => (search ? n / search : 0);
  return [
    { key: 'search', label: 'Searched', count: f.search || 0, rate: 1 },
    { key: 'viewed', label: 'Viewed', count: f.viewed || 0, rate: rate(f.viewed || 0) },
    { key: 'im_going', label: "I'm going", count: f.im_going || 0, rate: rate(f.im_going || 0) },
    { key: 'went', label: 'Went', count: f.went || 0, rate: rate(f.went || 0) },
  ];
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && node --test src/pages/superadmin/finderInsights/format.test.js`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add client/src/pages/superadmin/finderInsights/format.js client/src/pages/superadmin/finderInsights/format.test.js
git commit -m "feat(finder-insights): format helpers (pct/duration/funnel)"
```

---

### Task 2: API getters

**Files:**
- Create: `client/src/api/finderInsights.js`

- [ ] **Step 1: Implement**

```js
// client/src/api/finderInsights.js
// Thin getters for the Phase 1 finder moat endpoints (superadmin, cookie-auth).
import api from './axiosInstance.js';

const get = (section, days) =>
  api.get(`/superadmin/finder/${section}`, { params: { days } }).then((r) => r.data);

export const getOverview = (days = 30) => get('overview', days);
export const getDemandGap = (days = 30) => get('demand-gap', days);
export const getRestaurantDemand = (days = 30) => get('restaurant-demand', days);
export const getSearchIntel = (days = 30) => get('search-intel', days);
export const getConciergeGroup = (days = 30) => get('concierge-group', days);
```

- [ ] **Step 2: Verify it imports (build gate happens in later tasks)**

Run: `cd client && node -e "import('./src/api/axiosInstance.js').then(()=>console.log('axios ok')).catch(e=>{console.error(e.message);process.exit(1)})"`
Expected: `axios ok` (confirms the import path resolves; the finder getters import only this + are plain ESM).

- [ ] **Step 3: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add client/src/api/finderInsights.js
git commit -m "feat(finder-insights): api getters for the 5 sections"
```

---

### Task 3: OverviewTab + page shell + route + nav (end-to-end visible)

**Files:**
- Create: `client/src/pages/superadmin/finderInsights/OverviewTab.jsx`
- Create: `client/src/pages/superadmin/FinderInsightsPage.jsx`
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/SuperadminLayout.jsx`

- [ ] **Step 1: Create `OverviewTab.jsx`**

```jsx
// client/src/pages/superadmin/finderInsights/OverviewTab.jsx
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts';
import { num, secsToMin, funnelStages } from './format.js';

function Metric({ label, value }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="mt-1 text-2xl font-semibold text-gray-900">{value}</div>
    </div>
  );
}

export default function OverviewTab({ data }) {
  const d = data || {};
  const stages = funnelStages(d.funnel);
  const cards = [
    ['DAU', num(d.dau)], ['WAU', num(d.wau)], ['MAU', num(d.mau)],
    ['Total users', num(d.total_users)], ['Returning users', num(d.returning_users)],
    ['Sessions', num(d.sessions)], ['Avg session', secsToMin(d.avg_session_seconds)],
    ['Searches / session', (d.avg_searches_per_session || 0).toFixed(1)],
  ];
  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {cards.map(([label, value]) => <Metric key={label} label={label} value={value} />)}
      </div>
      <div className="mt-5 rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
        <h3 className="mb-3 text-sm font-semibold text-gray-700">Funnel (search → viewed → I'm going → went)</h3>
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={stages}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="label" /><YAxis allowDecimals={false} />
              <Tooltip />
              <Bar dataKey="count" fill="#f97316" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Create `FinderInsightsPage.jsx` (shell with the Overview tab wired)**

```jsx
// client/src/pages/superadmin/FinderInsightsPage.jsx
import { useState, useEffect } from 'react';
import {
  getOverview, getDemandGap, getRestaurantDemand, getSearchIntel, getConciergeGroup,
} from '../../api/finderInsights.js';
import OverviewTab from './finderInsights/OverviewTab.jsx';

const WINDOWS = [7, 30, 90];

// Tab registry — each entry: key, label, fetch(days)->Promise<data>, Component({data}).
// Tabs are added across Tasks 3–7; the shell renders whatever is registered.
const TABS = [
  { key: 'overview', label: 'Overview', fetch: getOverview, Component: OverviewTab },
];

export default function FinderInsightsPage() {
  const [tab, setTab] = useState('overview');
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const active = TABS.find((t) => t.key === tab) || TABS[0];

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(''); setData(null);
    active.fetch(days)
      .then((d) => { if (!cancelled) setData(d); })
      .catch(() => { if (!cancelled) setError('Could not load — the finder analytics service may be unavailable.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [tab, days]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold text-gray-900">Finder Insights</h1>
        <div className="flex gap-1 rounded-lg bg-gray-100 p-1">
          {WINDOWS.map((w) => (
            <button key={w} onClick={() => setDays(w)}
              className={`rounded-md px-3 py-1 text-sm ${days === w ? 'bg-white shadow font-medium' : 'text-gray-500'}`}>
              {w}d
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-gray-200">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t.key ? 'border-orange-500 font-medium text-gray-900' : 'border-transparent text-gray-500'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {loading && (
        <div className="flex h-64 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-gray-900" />
        </div>
      )}
      {!loading && error && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">{error}</div>
      )}
      {!loading && !error && <active.Component data={data} />}
    </div>
  );
}
```

- [ ] **Step 3: Wire the route in `App.jsx`**

Add the import alongside the other superadmin page imports:
```jsx
import FinderInsightsPage from './pages/superadmin/FinderInsightsPage.jsx';
```
Add the route inside the `<Route path="/superadmin" element={<SuperadminLayout />}>` block (e.g. after the `system-health` route):
```jsx
          <Route path="finder-insights" element={<FinderInsightsPage />} />
```

- [ ] **Step 4: Add the nav link in `SuperadminLayout.jsx`**

In the `links` array, add:
```jsx
    { to: '/superadmin/finder-insights', label: 'Finder Insights' },
```

- [ ] **Step 5: Build (the JSX gate)**

Run: `cd client && npm run build`
Expected: exits 0 (Vite build succeeds — confirms all imports/JSX resolve, recharts imports valid).

- [ ] **Step 6: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add client/src/pages/superadmin/finderInsights/OverviewTab.jsx client/src/pages/superadmin/FinderInsightsPage.jsx client/src/App.jsx client/src/layouts/SuperadminLayout.jsx
git commit -m "feat(finder-insights): Overview tab + page shell + route + nav"
```

---

### Task 4: DemandGapTab

**Files:**
- Create: `client/src/pages/superadmin/finderInsights/DemandGapTab.jsx`
- Modify: `client/src/pages/superadmin/FinderInsightsPage.jsx`

- [ ] **Step 1: Create `DemandGapTab.jsx`**

```jsx
// client/src/pages/superadmin/finderInsights/DemandGapTab.jsx
// Unmet demand: cuisine × area by search volume vs. unmet (low-match/no-match) count.
export default function DemandGapTab({ data }) {
  const rows = (data && data.rows) || [];
  if (rows.length === 0) {
    return <div className="rounded-xl border border-gray-100 bg-white p-8 text-center text-sm text-gray-400">No demand data yet.</div>;
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-100 bg-white shadow-sm">
      <table className="w-full text-sm">
        <thead className="border-b border-gray-100 text-left text-xs uppercase text-gray-400">
          <tr><th className="p-3">Cuisine</th><th className="p-3">Area</th><th className="p-3 text-right">Searches</th><th className="p-3 text-right">Unmet</th><th className="p-3 text-right">Unmet %</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const unmetPct = r.searches ? Math.round((r.unmet / r.searches) * 100) : 0;
            return (
              <tr key={i} className="border-b border-gray-50">
                <td className="p-3 font-medium text-gray-800">{r.cuisine || '—'}</td>
                <td className="p-3 text-gray-500">{r.area || 'Any'}</td>
                <td className="p-3 text-right">{r.searches}</td>
                <td className="p-3 text-right">{r.unmet}</td>
                <td className={`p-3 text-right font-medium ${unmetPct >= 50 ? 'text-red-600' : 'text-gray-700'}`}>{unmetPct}%</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
```

- [ ] **Step 2: Register the tab** in `FinderInsightsPage.jsx`: add the import `import DemandGapTab from './finderInsights/DemandGapTab.jsx';` and add to `TABS`:
```jsx
  { key: 'demand-gap', label: 'Demand Gap', fetch: getDemandGap, Component: DemandGapTab },
```

- [ ] **Step 3: Build**

Run: `cd client && npm run build`
Expected: exits 0.

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add client/src/pages/superadmin/finderInsights/DemandGapTab.jsx client/src/pages/superadmin/FinderInsightsPage.jsx
git commit -m "feat(finder-insights): Demand Gap tab (unmet demand table)"
```

---

### Task 5: RestaurantDemandTab

**Files:**
- Create: `client/src/pages/superadmin/finderInsights/RestaurantDemandTab.jsx`
- Modify: `client/src/pages/superadmin/FinderInsightsPage.jsx`

- [ ] **Step 1: Create `RestaurantDemandTab.jsx`**

```jsx
// client/src/pages/superadmin/finderInsights/RestaurantDemandTab.jsx
// "We sent you N" — per-restaurant viewed / I'm going / went.
export default function RestaurantDemandTab({ data }) {
  const rows = (data && data.rows) || [];
  if (rows.length === 0) {
    return <div className="rounded-xl border border-gray-100 bg-white p-8 text-center text-sm text-gray-400">No restaurant demand yet.</div>;
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-100 bg-white shadow-sm">
      <table className="w-full text-sm">
        <thead className="border-b border-gray-100 text-left text-xs uppercase text-gray-400">
          <tr><th className="p-3">Restaurant (slug)</th><th className="p-3 text-right">Viewed</th><th className="p-3 text-right">I'm going</th><th className="p-3 text-right">Went</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-gray-50">
              <td className="p-3 font-medium text-gray-800">{r.restaurant_id}</td>
              <td className="p-3 text-right">{r.viewed}</td>
              <td className="p-3 text-right">{r.im_going}</td>
              <td className="p-3 text-right font-semibold text-emerald-600">{r.went}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
```

- [ ] **Step 2: Register the tab** in `FinderInsightsPage.jsx`: add `import RestaurantDemandTab from './finderInsights/RestaurantDemandTab.jsx';` and to `TABS`:
```jsx
  { key: 'restaurant-demand', label: 'Restaurant Demand', fetch: getRestaurantDemand, Component: RestaurantDemandTab },
```

- [ ] **Step 3: Build**

Run: `cd client && npm run build`
Expected: exits 0.

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add client/src/pages/superadmin/finderInsights/RestaurantDemandTab.jsx client/src/pages/superadmin/FinderInsightsPage.jsx
git commit -m "feat(finder-insights): Restaurant Demand tab (we-sent-you-N)"
```

---

### Task 6: SearchIntelTab

**Files:**
- Create: `client/src/pages/superadmin/finderInsights/SearchIntelTab.jsx`
- Modify: `client/src/pages/superadmin/FinderInsightsPage.jsx`

- [ ] **Step 1: Create `SearchIntelTab.jsx`**

```jsx
// client/src/pages/superadmin/finderInsights/SearchIntelTab.jsx
import { num, pctStr } from './format.js';

function KeyVal({ obj }) {
  const entries = Object.entries(obj || {});
  if (entries.length === 0) return <span className="text-gray-300">—</span>;
  return (
    <div className="flex flex-wrap gap-2">
      {entries.map(([k, v]) => (
        <span key={k} className="rounded-full bg-gray-100 px-2.5 py-1 text-xs text-gray-700">{k}: <b>{v}</b></span>
      ))}
    </div>
  );
}

export default function SearchIntelTab({ data }) {
  const d = data || {};
  const top = d.top_queries || [];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
          <div className="text-xs text-gray-500">Total searches</div>
          <div className="mt-1 text-2xl font-semibold text-gray-900">{num(d.total)}</div>
        </div>
        <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
          <div className="text-xs text-gray-500">No-match rate</div>
          <div className="mt-1 text-2xl font-semibold text-gray-900">{pctStr(d.no_match_rate)}</div>
        </div>
      </div>
      <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
        <h3 className="mb-2 text-sm font-semibold text-gray-700">By confidence</h3>
        <KeyVal obj={d.by_confidence} />
        <h3 className="mb-2 mt-4 text-sm font-semibold text-gray-700">By language</h3>
        <KeyVal obj={d.by_language} />
      </div>
      <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
        <h3 className="mb-3 text-sm font-semibold text-gray-700">Top searches</h3>
        {top.length === 0 ? <div className="text-sm text-gray-400">No searches yet.</div> : (
          <ol className="space-y-1 text-sm">
            {top.map((row, i) => (
              <li key={i} className="flex justify-between border-b border-gray-50 py-1">
                <span className="text-gray-800">{row.q}</span>
                <span className="text-gray-400">{row.n}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Register the tab** in `FinderInsightsPage.jsx`: add `import SearchIntelTab from './finderInsights/SearchIntelTab.jsx';` and to `TABS`:
```jsx
  { key: 'search-intel', label: 'Search Intelligence', fetch: getSearchIntel, Component: SearchIntelTab },
```

- [ ] **Step 3: Build**

Run: `cd client && npm run build`
Expected: exits 0.

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add client/src/pages/superadmin/finderInsights/SearchIntelTab.jsx client/src/pages/superadmin/FinderInsightsPage.jsx
git commit -m "feat(finder-insights): Search Intelligence tab"
```

---

### Task 7: ConciergeGroupTab

**Files:**
- Create: `client/src/pages/superadmin/finderInsights/ConciergeGroupTab.jsx`
- Modify: `client/src/pages/superadmin/FinderInsightsPage.jsx`

- [ ] **Step 1: Create `ConciergeGroupTab.jsx`**

```jsx
// client/src/pages/superadmin/finderInsights/ConciergeGroupTab.jsx
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from 'recharts';

function FunnelCard({ title, steps }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
      <h3 className="mb-3 text-sm font-semibold text-gray-700">{title}</h3>
      <div className="h-56">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={steps}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="label" /><YAxis allowDecimals={false} />
            <Tooltip />
            <Bar dataKey="count" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export default function ConciergeGroupTab({ data }) {
  const c = (data && data.concierge) || {};
  const g = (data && data.group) || {};
  const concierge = [
    { label: 'Opened', count: c.opened || 0 }, { label: 'Message', count: c.message || 0 },
    { label: 'Pick', count: c.pick || 0 }, { label: 'Reject', count: c.reject || 0 },
  ];
  const group = [
    { label: 'Start', count: g.start || 0 }, { label: 'Created', count: g.created || 0 },
    { label: 'Joined', count: g.joined || 0 }, { label: 'Voted', count: g.voted || 0 },
    { label: 'Decided', count: g.decided || 0 }, { label: 'Solved', count: g.solved || 0 },
  ];
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <FunnelCard title="Concierge funnel" steps={concierge} />
      <FunnelCard title="Group decision funnel" steps={group} />
    </div>
  );
}
```

- [ ] **Step 2: Register the tab** in `FinderInsightsPage.jsx`: add `import ConciergeGroupTab from './finderInsights/ConciergeGroupTab.jsx';` and to `TABS`:
```jsx
  { key: 'concierge-group', label: 'Concierge & Group', fetch: getConciergeGroup, Component: ConciergeGroupTab },
```

- [ ] **Step 3: Build**

Run: `cd client && npm run build`
Expected: exits 0.

- [ ] **Step 4: Commit**

```bash
cd /Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/restaurant-finder-v0
git add client/src/pages/superadmin/finderInsights/ConciergeGroupTab.jsx client/src/pages/superadmin/FinderInsightsPage.jsx
git commit -m "feat(finder-insights): Concierge & Group tab"
```

---

### Task 8: Final build + helper test sweep

**Files:** none (verification).

- [ ] **Step 1: Helper tests pass**

Run: `cd client && node --test src/pages/superadmin/finderInsights/format.test.js`
Expected: PASS (5 tests).

- [ ] **Step 2: Full client build clean**

Run: `cd client && npm run build`
Expected: exits 0, no errors. (All 5 tabs registered, page reachable at `/superadmin/finder-insights`.)

- [ ] **Step 3 (no commit — verification only).** Note for live smoke (post-deploy, once `FINDER_ADMIN_TOKEN` is set): log in as superadmin → `/superadmin/finder-insights` → each tab loads its endpoint; pre-token it shows the amber "service unavailable" state (not a crash).

---

## Self-Review
**Spec coverage:** dashboard in `client/` superadmin (not finder-pwa) ✓; single page + internal tabs ✓; 5 sections (Overview/Demand Gap/Restaurant Demand/Search Intelligence/Concierge & Group) ✓; recharts (existing dep) ✓; days window selector ✓; lazy fetch per tab (effect keyed on [tab,days]) ✓; `requirePermission` gate is Phase-1 server-side (route is under `/superadmin` + ProtectedSuperadmin) ✓; empty/error states (pre-token 502 → amber state, empty tables) ✓.

**Placeholder scan:** no TBD/TODO; every code step has full code; the `TABS` registry grows explicitly per task (each task shows the exact added line) — not "similar to". ✓

**Type consistency:** endpoint field names (`dau,wau,mau,total_users,returning_users,sessions,avg_session_seconds,avg_searches_per_session,funnel{search,viewed,im_going,went}`; `rows[{area,cuisine,searches,unmet}]`; `rows[{restaurant_id,viewed,im_going,went}]`; `{total,no_match_rate,by_confidence,by_language,top_queries[{q,n}]}`; `{concierge{opened,message,pick,reject},group{start,created,joined,voted,decided,solved}}`) match Phase 1's `finder_fn_*` JSON exactly. Helper names (`num,pctStr,secsToMin,funnelStages`) consistent across format.js + tabs. API getter names (`getOverview/getDemandGap/getRestaurantDemand/getSearchIntel/getConciergeGroup`) consistent across api module + `TABS`. Tab keys match the endpoint section paths. ✓
