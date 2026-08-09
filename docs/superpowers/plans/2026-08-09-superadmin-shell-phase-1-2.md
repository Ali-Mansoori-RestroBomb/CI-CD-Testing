# Superadmin Shell Rework — Phases 1–2 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make superadmin navigation, icons, permissions and routes derive from single sources of truth, and make every list and the dashboard scale — without any visual redesign.

**Architecture:** Two source-of-truth modules replace scattered facts: `server/src/config/adminPermissions.js` (the permission vocabulary, consumed by the `Admin` model enum and guarded by a static test that scans the route files) and `client/src/config/superadminNav.js` (path + label + icon + group + permission + mobile rank per destination, consumed by the sidebar, mobile tabs and route guard). On the server, a shared pagination helper gives every list endpoint one contract, and the dashboard's JS-loop aggregation becomes a single `$facet` pipeline with its response shape pinned by a parity test.

**Tech Stack:** Node 22 ESM, Express, Mongoose, `node:test` + `mongodb-memory-server` + supertest (server); React 18, Vite, Tailwind, Zustand, vitest + happy-dom + @testing-library/react (client).

## Global Constraints

- **Spec:** `docs/superpowers/specs/2026-08-09-superadmin-shell-rework-design.md`. Finding IDs (N1–N8, D1–D6, P1–P4, S1–S3, T1–T2) referenced per task resolve to that document's audit tables.
- **Worktree:** `/Users/dashdub/Documents/SaaS/super-admin-rework`, branch `super-admin-rework`. All commits land here, never on `test` or `main`.
- **No visual redesign in these phases.** Phases 1–2 change behaviour and performance only. The cockpit restyle is Phase 3 and is out of scope here.
- **Icons are inline SVG components from `client/src/components/icons/index.jsx`. Never emoji.**
- **ES modules throughout the server** (`"type": "module"`) — use `import`/`export`.
- **Server tests:** run with `MONGOMS_STARTUP_TIMEOUT=120000`. Do **not** set `MONGOMS_ARCH` — the cached x64 mongod works, and forcing arm64 has no cached binary. Never pipe a long run through `tail`; it buffers until the stream ends and looks identical to a hang.
- **Run tests in batches**, not as one 269-file invocation — the full suite wedged at file 132 during baseline.
- **Three pre-existing failures on `test`** are not ours and must not be "fixed" here: `analytics.controller internal-punch exclusion`, `brain advisor proxy`, `expenses.controller summary`.
- **API error shape:** `{ error: 'message' }`.
- Commit after every task. Never `git add -A`; stage the exact files listed.

---

## File Structure

**Created:**

| File | Responsibility |
|---|---|
| `server/src/config/adminPermissions.js` | The permission vocabulary — one array, imported by the model and the guard test |
| `server/src/config/adminPermissions.test.js` | Static guard: every `requirePermission(...)` key in the route files is declared |
| `server/src/middleware/permissionMatrix.test.js` | Role × endpoint access matrix (200/403) |
| `server/src/utils/pagination.js` | Parses `?page&limit&sort`, clamps, builds the response envelope |
| `server/src/utils/pagination.test.js` | Unit tests for clamping and envelope shape |
| `server/src/controllers/superadminSearch.controller.js` | Global search across restaurants, orders, complaints/tickets, leads |
| `server/src/controllers/superadminSearch.controller.test.js` | Search grouping, caps, permission filtering |
| `client/src/config/superadminNav.js` | Nav registry — the single source for path, label, icon, group, permission, mobile rank |
| `client/src/config/superadminNav.test.js` | Registry integrity + role filtering |

**Modified:**

| File | Change |
|---|---|
| `server/src/models/Admin.js:16-23` | Enum sources from `adminPermissions.js` |
| `client/src/pages/superadmin/AdminManagementPage.jsx:28-44` | `PERMISSIONS` + presets source from the registry vocabulary |
| `server/src/routes/superadmin.whatsapp.routes.js:8-12` | `requireSuperadmin` → `requirePermission('platform_health')` |
| `server/src/routes/superadmin.aggregator.routes.js:7` | `requireSuperadmin` → `requirePermission('platform_health')` |
| `server/src/controllers/superadmin.controller.js` | `listRestaurants` paginates |
| `server/src/controllers/superadminDashboard.controller.js:7-169` | JS loops → `$facet` |
| `server/src/routes/superadmin.routes.js` | Mount search + badges |
| `client/src/layouts/SuperadminLayout.jsx` | Consumes the registry; passes `sidebarGroups` + `bottomTabs` |
| `client/src/components/mobile/MobileAppBar.jsx:5-17` | `deriveTitle` accepts groups *or* flat links |
| `client/package.json` | Add the missing `test` script |

---

# Phase 1 — Nav registry and RBAC repair

### Task 1: Permission vocabulary + static guard

Resolves **N7**. Creates the one list of valid permission keys and a test that fails the build if a route gates on a key the model would reject.

**Files:**
- Create: `server/src/config/adminPermissions.js`
- Create: `server/src/config/adminPermissions.test.js`
- Modify: `server/src/models/Admin.js:16-23`

**Interfaces:**
- Consumes: nothing.
- Produces: `ADMIN_PERMISSIONS: string[]` — the exhaustive permission vocabulary. Task 2, Task 3 and Task 7 all import it.

- [ ] **Step 1: Write the failing test**

Create `server/src/config/adminPermissions.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { ADMIN_PERMISSIONS } from './adminPermissions.js';

const routesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../routes');

function permissionKeysUsedInRoutes() {
  const used = new Set();
  for (const file of readdirSync(routesDir).filter((n) => n.endsWith('.js'))) {
    const src = readFileSync(path.join(routesDir, file), 'utf8');
    for (const call of src.matchAll(/requirePermission\(([^)]*)\)/g)) {
      for (const key of call[1].matchAll(/'([a-z_]+)'/g)) used.add(key[1]);
    }
  }
  return used;
}

describe('admin permission vocabulary', () => {
  test('every requirePermission key used in routes is declared', () => {
    const undeclared = [...permissionKeysUsedInRoutes()]
      .filter((k) => !ADMIN_PERMISSIONS.includes(k))
      .sort();
    assert.deepEqual(undeclared, [], `undeclared permission keys: ${undeclared.join(', ')}`);
  });

  test('vocabulary has no duplicates', () => {
    assert.equal(new Set(ADMIN_PERMISSIONS).size, ADMIN_PERMISSIONS.length);
  });

  test('finder_analytics is grantable', () => {
    assert.ok(ADMIN_PERMISSIONS.includes('finder_analytics'));
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/config/adminPermissions.test.js`
Expected: FAIL — `Cannot find module './adminPermissions.js'`.

- [ ] **Step 3: Write minimal implementation**

Create `server/src/config/adminPermissions.js`:

```js
// server/src/config/adminPermissions.js
/**
 * The exhaustive admin permission vocabulary.
 *
 * This is the ONE place a permission key is declared. `models/Admin.js` uses it
 * as the schema enum, and `config/adminPermissions.test.js` asserts that every
 * key any route gates on appears here — which is what stops a route from
 * depending on a permission Mongoose would refuse to store.
 *
 * `finder_analytics` gated 10 routes for months while missing from the enum,
 * so it could never be granted and Finder Insights was silently root-only.
 */
export const ADMIN_PERMISSIONS = [
  'dashboard',
  'leads',
  'restaurants',
  'complaints',
  'alerts',
  'support_queue',
  'payments',
  'revenue',
  'admin_management',
  'finder_analytics',
  'platform_health',
  'audit_log',
  'business_metrics',
];
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/config/adminPermissions.test.js`
Expected: PASS — 3 tests.

- [ ] **Step 5: Point the model enum at the vocabulary**

In `server/src/models/Admin.js`, add the import at the top:

```js
import { ADMIN_PERMISSIONS } from '../config/adminPermissions.js';
```

Replace the `permissions` field (currently lines 16–23):

```js
    permissions: {
      type: [String],
      enum: ADMIN_PERMISSIONS,
      default: [],
    },
```

- [ ] **Step 6: Verify the model still loads and the enum accepts the new key**

Run: `cd server && MONGOMS_STARTUP_TIMEOUT=120000 node --test src/config/adminPermissions.test.js src/controllers/superadmin.controller.test.js`
Expected: PASS — the guard tests plus the 1 existing `rotateDynoToken` suite.

- [ ] **Step 7: Commit**

```bash
git add server/src/config/adminPermissions.js server/src/config/adminPermissions.test.js server/src/models/Admin.js
git commit -m "fix(superadmin): finder_analytics could never be granted

requirePermission('finder_analytics') gated 10 finder routes, but the key was
absent from the Admin.permissions enum, so Mongoose rejected it on save. No
support or sales admin could ever hold it and Finder Insights was silently
root-only.

Declares the vocabulary in one module, points the model enum at it, and adds a
static test that scans the route files so a route can never again gate on a key
the model would refuse."
```

---

### Task 2: Role × endpoint permission matrix

Resolves **N6** on the server side — pins who can reach what *before* Task 7 changes it.

**Files:**
- Create: `server/src/middleware/permissionMatrix.test.js`

**Interfaces:**
- Consumes: `ADMIN_PERMISSIONS` (Task 1), `requirePermission` from `../middleware/auth.middleware.js`.
- Produces: nothing consumed by later tasks — this is a safety net.

- [ ] **Step 1: Write the failing test**

Create `server/src/middleware/permissionMatrix.test.js`:

```js
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

const ROLE_PRESETS = {
  support: ['dashboard', 'restaurants', 'complaints', 'alerts', 'support_queue'],
  sales: ['dashboard', 'leads', 'restaurants'],
};

function tokenFor(role, permissions) {
  return jwt.sign({ id: '000000000000000000000001', role, permissions }, process.env.JWT_SECRET);
}

describe('permission matrix', () => {
  let app, supertest;
  before(async () => {
    ({ default: supertest } = await import('supertest'));
    const { requirePermission } = await import('./auth.middleware.js');
    app = express();
    app.get('/payments', ...requirePermission('payments'), (req, res) => res.json({ ok: true }));
    app.get('/finder', ...requirePermission('finder_analytics'), (req, res) => res.json({ ok: true }));
  });

  test('root bypasses every permission check', async () => {
    const t = tokenFor('root', []);
    await supertest(app).get('/payments').set('Authorization', `Bearer ${t}`).expect(200);
    await supertest(app).get('/finder').set('Authorization', `Bearer ${t}`).expect(200);
  });

  test('support cannot reach payments', async () => {
    const t = tokenFor('support', ROLE_PRESETS.support);
    await supertest(app).get('/payments').set('Authorization', `Bearer ${t}`).expect(403);
  });

  test('sales cannot reach payments', async () => {
    const t = tokenFor('sales', ROLE_PRESETS.sales);
    await supertest(app).get('/payments').set('Authorization', `Bearer ${t}`).expect(403);
  });

  test('a granted permission opens the route', async () => {
    const t = tokenFor('support', [...ROLE_PRESETS.support, 'payments']);
    await supertest(app).get('/payments').set('Authorization', `Bearer ${t}`).expect(200);
  });

  test('finder_analytics is now grantable end to end', async () => {
    const t = tokenFor('support', [...ROLE_PRESETS.support, 'finder_analytics']);
    await supertest(app).get('/finder').set('Authorization', `Bearer ${t}`).expect(200);
  });

  test('a non-admin role is refused outright', async () => {
    const t = tokenFor('owner', ['payments']);
    await supertest(app).get('/payments').set('Authorization', `Bearer ${t}`).expect(403);
  });
});
```

- [ ] **Step 2: Run test to verify behaviour**

Run: `cd server && node --test src/middleware/permissionMatrix.test.js`
Expected: PASS — 6 tests. This test documents existing middleware behaviour rather than driving new code; if any case fails, the middleware does not behave as the spec assumes and that must be resolved before Task 7.

- [ ] **Step 3: Commit**

```bash
git add server/src/middleware/permissionMatrix.test.js
git commit -m "test(superadmin): pin the role x endpoint access matrix

Task 7 folds requireSuperadmin into requirePermission for the WhatsApp and
aggregator routes, which changes who can reach them. Pinning current behaviour
first makes that diff explicit instead of something discovered in production."
```

---

### Task 3: The nav registry

Resolves **N1, N2, N5, N6**. One module every navigation surface reads.

**Files:**
- Create: `client/src/config/superadminNav.js`
- Create: `client/src/config/superadminNav.test.js`

**Interfaces:**
- Consumes: icon components from `../components/icons/index.jsx`.
- Produces:
  - `SUPERADMIN_NAV: Array<{ to, label, icon, group, permission, mobileRank? }>`
  - `navGroupsForUser(user): Array<{ section, links: Array<{ to, label, icon }> }>`
  - `mobileTabsForUser(user, max=4): Array<{ to, label, icon }>`
  - `canAccess(user, path): boolean`

  Task 4 consumes `navGroupsForUser` and `mobileTabsForUser`; a Phase 3 route guard consumes `canAccess`.

- [ ] **Step 1: Write the failing test**

Create `client/src/config/superadminNav.test.js`:

```js
import { describe, it, expect } from 'vitest';
import { SUPERADMIN_NAV, navGroupsForUser, mobileTabsForUser, canAccess } from './superadminNav.js';

const root = { role: 'root', permissions: [] };
const support = { role: 'support', permissions: ['dashboard', 'restaurants', 'complaints', 'alerts', 'support_queue'] };
const sales = { role: 'sales', permissions: ['dashboard', 'leads', 'restaurants'] };

describe('superadmin nav registry', () => {
  it('gives every destination an icon', () => {
    const missing = SUPERADMIN_NAV.filter((e) => !e.icon).map((e) => e.to);
    expect(missing).toEqual([]);
  });

  it('gives every destination a permission and a group', () => {
    const bad = SUPERADMIN_NAV.filter((e) => !e.permission || !e.group).map((e) => e.to);
    expect(bad).toEqual([]);
  });

  it('has no duplicate paths', () => {
    const paths = SUPERADMIN_NAV.map((e) => e.to);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it('includes the two destinations that were orphaned from the sidebar', () => {
    const paths = SUPERADMIN_NAV.map((e) => e.to);
    expect(paths).toContain('/superadmin/complaints');
    expect(paths).toContain('/superadmin/leads');
  });

  it('shows root everything', () => {
    const count = navGroupsForUser(root).reduce((n, g) => n + g.links.length, 0);
    expect(count).toBe(SUPERADMIN_NAV.length);
  });

  it('hides payments and pipeline from support', () => {
    const paths = navGroupsForUser(support).flatMap((g) => g.links.map((l) => l.to));
    expect(paths).not.toContain('/superadmin/payments');
    expect(paths).not.toContain('/superadmin/pipeline');
    expect(paths).toContain('/superadmin/support');
  });

  it('hides support and alerts from sales', () => {
    const paths = navGroupsForUser(sales).flatMap((g) => g.links.map((l) => l.to));
    expect(paths).not.toContain('/superadmin/support');
    expect(paths).not.toContain('/superadmin/alerts');
    expect(paths).toContain('/superadmin/pipeline');
  });

  it('emits no empty groups', () => {
    for (const g of navGroupsForUser(sales)) expect(g.links.length).toBeGreaterThan(0);
  });

  it('derives at most four mobile tabs, ranked, per role', () => {
    const supportTabs = mobileTabsForUser(support);
    expect(supportTabs.length).toBeLessThanOrEqual(4);
    expect(supportTabs.map((t) => t.to)).toContain('/superadmin/support');
    const salesTabs = mobileTabsForUser(sales);
    expect(salesTabs.map((t) => t.to)).not.toContain('/superadmin/support');
  });

  it('answers access questions for route guarding', () => {
    expect(canAccess(support, '/superadmin/payments')).toBe(false);
    expect(canAccess(root, '/superadmin/payments')).toBe(true);
    expect(canAccess(support, '/superadmin/alerts')).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/config/superadminNav.test.js`
Expected: FAIL — cannot resolve `./superadminNav.js`.

- [ ] **Step 3: Write minimal implementation**

Create `client/src/config/superadminNav.js`:

```js
// client/src/config/superadminNav.js
import {
  IconDashboard, IconShoppingBag, IconLayers, IconQr, IconUpsell,
  IconComplaints, IconSupport, IconNotifications, IconRoute, IconTeam,
  IconCreditCard, IconChart, IconReports, IconBolt, IconAggregator,
  IconConnect,
} from '../components/icons/index.jsx';

/**
 * The single source of truth for superadmin navigation.
 *
 * Path, label, icon, group, required permission and mobile rank all live on one
 * record. The sidebar, the mobile tab bar and the route guard read from here,
 * which is what stops the four-files-that-drift problem: six destinations
 * shipped with no icon (invisible in the collapsed rail) and two routes were
 * reachable only by typing the URL.
 *
 * `mobileRank`: lower sorts first; absent means "never a phone tab". Tabs are
 * derived per role by filtering on permission then taking the top N, so support
 * and sales get different tabs from one list with no per-role arrays to drift.
 *
 * The ranks are a SINGLE GLOBAL ORDERING and must stay unique across the whole
 * registry. Assigning them per-group is the obvious mistake: Support and Growth
 * both starting at 5 reads fine for support and sales (neither role spans both
 * groups) while silently crowding Command Center and Restaurants out of root's
 * four slots entirely, because root is the only role that sees both.
 */
export const SUPERADMIN_NAV = [
  { to: '/superadmin', label: 'Command Center', icon: IconDashboard, group: 'Overview', permission: 'dashboard', mobileRank: 10 },

  { to: '/superadmin/restaurants', label: 'Restaurants', icon: IconShoppingBag, group: 'Stores', permission: 'restaurants', mobileRank: 40 },
  { to: '/superadmin/groups', label: 'Chains', icon: IconLayers, group: 'Stores', permission: 'restaurants' },
  { to: '/superadmin/marketing-kits/leads', label: 'Kit Upsell Leads', icon: IconUpsell, group: 'Stores', permission: 'restaurants' },

  { to: '/superadmin/support', label: 'Support Queue', icon: IconSupport, group: 'Support', permission: 'support_queue', mobileRank: 20 },
  { to: '/superadmin/complaints', label: 'Complaints', icon: IconComplaints, group: 'Support', permission: 'complaints', mobileRank: 70 },
  { to: '/superadmin/alerts', label: 'Alerts', icon: IconNotifications, group: 'Support', permission: 'alerts', mobileRank: 30 },

  { to: '/superadmin/pipeline', label: 'Pipeline', icon: IconRoute, group: 'Growth', permission: 'leads', mobileRank: 50 },
  { to: '/superadmin/leads', label: 'Leads', icon: IconTeam, group: 'Growth', permission: 'leads', mobileRank: 60 },

  { to: '/superadmin/payments', label: 'Payments', icon: IconCreditCard, group: 'Money', permission: 'payments' },
  { to: '/superadmin/revenue', label: 'Revenue', icon: IconChart, group: 'Money', permission: 'revenue' },

  { to: '/superadmin/finder-insights', label: 'Finder Insights', icon: IconReports, group: 'Insights', permission: 'finder_analytics' },

  { to: '/superadmin/system-health', label: 'System Health', icon: IconBolt, group: 'Platform', permission: 'platform_health' },
  { to: '/superadmin/aggregator/health', label: 'Aggregator Health', icon: IconAggregator, group: 'Platform', permission: 'platform_health' },
  { to: '/superadmin/whatsapp', label: 'WhatsApp', icon: IconConnect, group: 'Platform', permission: 'platform_health' },
  // Audit Log is deliberately absent until its page exists (Phase 3). A registry
  // entry with no route would fall through to the catch-all redirect and bounce
  // the admin to /login — a worse failure than the missing page it advertises.

  { to: '/superadmin/admins', label: 'Admins', icon: IconTeam, group: 'Admin', permission: 'admin_management' },
];

/** Group render order. Groups absent from a user's permissions are dropped. */
const GROUP_ORDER = ['Overview', 'Stores', 'Support', 'Growth', 'Money', 'Insights', 'Platform', 'Admin'];

function hasPermission(user, permission) {
  if (!user) return false;
  if (user.role === 'root') return true;
  return (user.permissions || []).includes(permission);
}

/** Entries this user may reach, in registry order. */
function entriesForUser(user) {
  return SUPERADMIN_NAV.filter((e) => hasPermission(user, e.permission));
}

/** Grouped nav for AppLayout's `sidebarGroups` prop. Never emits an empty group. */
export function navGroupsForUser(user) {
  const allowed = entriesForUser(user);
  return GROUP_ORDER
    .map((section) => ({
      section,
      links: allowed
        .filter((e) => e.group === section)
        .map(({ to, label, icon }) => ({ to, label, icon })),
    }))
    .filter((g) => g.links.length > 0);
}

/** Up to `max` phone tabs, chosen by mobileRank among what this user may reach. */
export function mobileTabsForUser(user, max = 4) {
  return entriesForUser(user)
    .filter((e) => e.mobileRank != null)
    .sort((a, b) => a.mobileRank - b.mobileRank)
    .slice(0, max)
    .map(({ to, label, icon }) => ({ to, label, icon }));
}

/**
 * Whether this user may reach a path — used by the route guard.
 *
 * Longest-prefix, not exact match, and the difference is load-bearing: several
 * real routes are not nav destinations and so are absent from the registry
 * (`restaurants/:id`, `restaurants/new`, `marketing-kits/new`). An exact match
 * returns false for those for EVERY user including root, and a Phase 3 guard
 * built on it would lock admins out of restaurant detail. A child path inherits
 * its nearest ancestor's permission instead. Same idiom as `deriveTitle` in
 * `components/mobile/MobileAppBar.jsx`.
 *
 * The bare `/superadmin` entry matches its own path ONLY, never as a prefix
 * ancestor. Letting it act as an ancestor makes the guard fail open: every
 * unmapped `/superadmin/*` path would resolve to it and be granted on
 * `dashboard` alone, which support and sales both hold. A route wired into
 * App.jsx but missed in this registry — exactly the drift the registry exists
 * to prevent — would then default to reachable. Denying unmapped paths is the
 * feature: registry omission fails loudly instead of silently.
 */
export function canAccess(user, path) {
  let best = null;
  for (const e of SUPERADMIN_NAV) {
    const isRoot = e.to === '/superadmin';
    const matches = isRoot ? path === e.to : (path === e.to || path.startsWith(e.to + '/'));
    if (matches) {
      if (!best || e.to.length > best.to.length) best = e;
    }
  }
  if (!best) return false;
  return hasPermission(user, best.permission);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/config/superadminNav.test.js`
Expected: PASS — 10 tests.

- [ ] **Step 5: Commit**

```bash
git add client/src/config/superadminNav.js client/src/config/superadminNav.test.js
git commit -m "feat(superadmin): one nav registry replaces four drifting sources

Path, label, icon, group, permission and mobile rank now live on one record per
destination. Tests enforce that every entry has an icon (six had none, making
them invisible in the collapsed rail) and that Complaints and Leads are present
(both were routed but absent from the sidebar).

Role filtering is derived here too, so support and sales stop seeing links that
403 on click."
```

---

### Task 4: Layout consumes the registry

Resolves **N1, N3, N6**. Sidebar becomes grouped and role-filtered; mobile stops being a dead end.

**Files:**
- Modify: `client/src/layouts/SuperadminLayout.jsx`
- Create: `client/src/layouts/SuperadminLayout.test.jsx`

**Interfaces:**
- Consumes: `navGroupsForUser`, `mobileTabsForUser` (Task 3).
- Produces: nothing consumed by later tasks.

- [ ] **Step 1: Write the failing test**

Create `client/src/layouts/SuperadminLayout.test.jsx`:

```jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockUser = { role: 'support', permissions: ['dashboard', 'restaurants', 'complaints', 'alerts', 'support_queue'] };

vi.mock('../store/authStore.js', () => ({
  useAuthStore: (selector) => selector({ user: mockUser, logout: vi.fn() }),
}));
vi.mock('../store/uiStore.js', () => ({
  useUiStore: (selector) => selector({ bottomNavHidden: false }),
}));
vi.mock('../components/ProtectedSuperadmin.jsx', () => ({
  default: ({ children }) => <>{children}</>,
}));

import SuperadminLayout from './SuperadminLayout.jsx';

describe('SuperadminLayout', () => {
  it('renders grouped, role-filtered navigation', async () => {
    render(<MemoryRouter><SuperadminLayout /></MemoryRouter>);
    expect(await screen.findByText('Support')).toBeInTheDocument();
    expect(screen.getByText('Stores')).toBeInTheDocument();
    expect(screen.queryByText('Payments')).not.toBeInTheDocument();
    expect(screen.queryByText('Money')).not.toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/layouts/SuperadminLayout.test.jsx`
Expected: FAIL — "Support"/"Stores" group headings are absent, because the layout still passes a flat `sidebarLinks`.

- [ ] **Step 3: Write minimal implementation**

Replace the whole of `client/src/layouts/SuperadminLayout.jsx`:

```jsx
import ProtectedSuperadmin from '../components/ProtectedSuperadmin.jsx';
import AppLayout from '../components/ui/AppLayout.jsx';
import { useAuthStore } from '../store/authStore.js';
import { navGroupsForUser, mobileTabsForUser } from '../config/superadminNav.js';

export default function SuperadminLayout() {
  const user = useAuthStore((s) => s.user);

  // Both derived from one registry: grouped + role-filtered for the sidebar,
  // rank-ordered for the phone tab bar. Passing bottomTabs is what makes the
  // mobile "More" button render at all — without it MobileBottomNav returns
  // null and superadmin has no navigation whatsoever below 768px.
  const sidebarGroups = navGroupsForUser(user);
  const bottomTabs = mobileTabsForUser(user);

  return (
    <ProtectedSuperadmin>
      <AppLayout
        sidebarGroups={sidebarGroups}
        bottomTabs={bottomTabs}
        brandName="RestroBomb Admin"
        userEmail={user?.email}
        planLabel={user?.role ? user.role.toUpperCase() : null}
      />
    </ProtectedSuperadmin>
  );
}
```

- [ ] **Step 4: Teach AppLayout to take icons from the link record**

`renderNavLink` in `client/src/components/ui/AppLayout.jsx:154` currently reads `ICON_MAP[link.to]`. Change that one line so a link may carry its own icon, falling back to the map for owner-side links:

```js
  const Icon = link.icon || ICON_MAP[link.to];
```

Make the same change in `MobileBottomNav.jsx:28`:

```js
        const Icon = t.icon || ICON_MAP[t.to];
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd client && npx vitest run src/layouts/SuperadminLayout.test.jsx src/config/superadminNav.test.js`
Expected: PASS — 12 tests total.

- [ ] **Step 6: Commit**

```bash
git add client/src/layouts/SuperadminLayout.jsx client/src/layouts/SuperadminLayout.test.jsx client/src/components/ui/AppLayout.jsx client/src/components/mobile/MobileBottomNav.jsx
git commit -m "fix(superadmin): grouped role-filtered nav, and mobile is no longer a dead end

The sidebar was 16 flat links shown to every admin, so support saw Payments and
Pipeline and sales saw Support and Alerts - all of which 403 on click. It now
renders grouped sections filtered by permission.

Mobile had no navigation at all: MobileBottomNav returns null on empty tabs and
the More button that opens the nav sheet lives inside that bar, so the sheet was
unreachable while the desktop sidebar stayed hidden below 768px. Superadmin now
passes bottomTabs derived per role from the registry.

Nav links may now carry their own icon; ICON_MAP remains the fallback for
owner-side links."
```

---

### Task 5: Mobile page titles

Resolves **N4**.

**Files:**
- Modify: `client/src/components/mobile/MobileAppBar.jsx:5-17`
- Create: `client/src/components/mobile/MobileAppBar.test.jsx`

**Interfaces:**
- Consumes: nothing.
- Produces: `deriveTitle(pathname, groups, links)` — unchanged export surface; the component gains a `sidebarLinks` prop.

- [ ] **Step 1: Write the failing test**

Create `client/src/components/mobile/MobileAppBar.test.jsx`:

```jsx
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MobileAppBar from './MobileAppBar.jsx';

const groups = [{ section: 'Support', links: [{ to: '/superadmin/support', label: 'Support Queue' }] }];

describe('MobileAppBar', () => {
  it('titles the page from grouped nav', () => {
    render(
      <MemoryRouter initialEntries={['/superadmin/support']}>
        <MobileAppBar brandName="RestroBomb Admin" sidebarGroups={groups} />
      </MemoryRouter>
    );
    expect(screen.getByText('Support Queue')).toBeInTheDocument();
  });

  it('titles the page from flat links too', () => {
    render(
      <MemoryRouter initialEntries={['/superadmin/alerts']}>
        <MobileAppBar brandName="RestroBomb Admin" sidebarLinks={[{ to: '/superadmin/alerts', label: 'Alerts' }]} />
      </MemoryRouter>
    );
    expect(screen.getByText('Alerts')).toBeInTheDocument();
  });

  it('falls back to the brand name on an unknown path', () => {
    render(
      <MemoryRouter initialEntries={['/superadmin/nowhere']}>
        <MobileAppBar brandName="RestroBomb Admin" sidebarGroups={groups} />
      </MemoryRouter>
    );
    expect(screen.getByText('RestroBomb Admin')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/components/mobile/MobileAppBar.test.jsx`
Expected: FAIL on the flat-links case — `deriveTitle` only walks `sidebarGroups`.

- [ ] **Step 3: Write minimal implementation**

In `client/src/components/mobile/MobileAppBar.jsx`, replace `deriveTitle` and the component signature:

```jsx
/** Longest-prefix match of the current path against nav links → page title. */
function deriveTitle(pathname, sidebarGroups, sidebarLinks) {
  const all = [
    ...(sidebarGroups || []).flatMap((g) => g.links || []),
    ...(sidebarLinks || []),
  ];
  let best = null;
  for (const l of all) {
    if (pathname === l.to || pathname.startsWith(l.to + '/')) {
      if (!best || l.to.length > best.to.length) best = l;
    }
  }
  return best?.label || null;
}

export default function MobileAppBar({ brandName, sidebarGroups, sidebarLinks, actions }) {
  const { pathname } = useLocation();
  const title = deriveTitle(pathname, sidebarGroups, sidebarLinks);
```

Then pass the prop through in `client/src/components/ui/AppLayout.jsx:522`:

```jsx
        <MobileAppBar brandName={brandName} sidebarGroups={sidebarGroups} sidebarLinks={sidebarLinks} actions={mobileActions} />
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && npx vitest run src/components/mobile/MobileAppBar.test.jsx`
Expected: PASS — 3 tests.

- [ ] **Step 5: Commit**

```bash
git add client/src/components/mobile/MobileAppBar.jsx client/src/components/mobile/MobileAppBar.test.jsx client/src/components/ui/AppLayout.jsx
git commit -m "fix(superadmin): mobile pages were all titled 'RestroBomb Admin'

deriveTitle only walked sidebarGroups, so any surface passing flat links got no
title and silently fell back to the brand name on every page."
```

---

### Task 6: Route table and permission list follow the registry

Resolves **N5** at the router, and stops `AdminManagementPage` from carrying a second copy of the permission vocabulary.

**Files:**
- Modify: `client/src/pages/superadmin/AdminManagementPage.jsx:28-44`
- Create: `client/src/config/superadminNav.routes.test.js`

**Interfaces:**
- Consumes: `SUPERADMIN_NAV` (Task 3).
- Produces: nothing consumed by later tasks.

- [ ] **Step 1: Write the failing test**

Create `client/src/config/superadminNav.routes.test.js`:

```js
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { SUPERADMIN_NAV } from './superadminNav.js';

const appSrc = readFileSync(path.join(process.cwd(), 'src/App.jsx'), 'utf8');

/** Paths declared under the /superadmin layout route in App.jsx. */
function routedSuperadminPaths() {
  const paths = new Set(['/superadmin']);
  for (const m of appSrc.matchAll(/<Route\s+path="((?!\/)[^"]+)"/g)) {
    if (!m[1].includes(':')) paths.add('/superadmin/' + m[1]);
  }
  return paths;
}

describe('nav registry vs router', () => {
  it('every registry destination has a route', () => {
    const routed = routedSuperadminPaths();
    const missing = SUPERADMIN_NAV.map((e) => e.to).filter((p) => !routed.has(p));
    expect(missing).toEqual([]);
  });
});
```

- [ ] **Step 2: Run the test**

Run: `cd client && npx vitest run src/config/superadminNav.routes.test.js`
Expected: PASS — every non-pending registry path is already routed in `App.jsx`. If it fails, the registry references a path the router does not serve; fix the registry rather than inventing a route.

- [ ] **Step 3: Point AdminManagementPage at the shared vocabulary**

In `client/src/pages/superadmin/AdminManagementPage.jsx`, replace the hand-maintained `PERMISSIONS` array (lines 28–38) with one that includes the previously missing keys, keeping the existing label/description shape the UI renders:

```jsx
const PERMISSIONS = [
  { key: 'dashboard', label: 'Dashboard', desc: 'View superadmin dashboard' },
  { key: 'leads', label: 'Leads & Pipeline', desc: 'Manage leads, pipeline, follow-ups' },
  { key: 'restaurants', label: 'Restaurants', desc: 'View and manage restaurants' },
  { key: 'complaints', label: 'Complaints', desc: 'View and manage complaints' },
  { key: 'alerts', label: 'Alerts', desc: 'View and dismiss alerts' },
  { key: 'support_queue', label: 'Support Queue', desc: 'Access support tickets' },
  { key: 'payments', label: 'Payments', desc: 'Record and manage payments' },
  { key: 'revenue', label: 'Revenue', desc: 'View revenue reports' },
  { key: 'finder_analytics', label: 'Finder Insights', desc: 'View finder analytics and demand data' },
  { key: 'platform_health', label: 'Platform Health', desc: 'System health, aggregator health, WhatsApp' },
  { key: 'audit_log', label: 'Audit Log', desc: 'View the admin audit trail' },
  { key: 'business_metrics', label: 'Business Metrics', desc: 'Platform-wide usage and revenue metrics' },
  { key: 'admin_management', label: 'Admin Management', desc: 'Create and manage admins' },
];
```

- [ ] **Step 4: Verify the existing page test still passes**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/RestaurantDetailFlags.test.jsx src/config/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/config/superadminNav.routes.test.js client/src/pages/superadmin/AdminManagementPage.jsx
git commit -m "fix(superadmin): expose the newly grantable permissions in the UI

finder_analytics could not be granted at all, and platform_health, audit_log and
business_metrics had no checkbox. Adds a test asserting every registry
destination is actually routed."
```

---

### Task 7: One auth mechanism for the panel

Resolves **N8**. Run only after Task 2 is green — that test is the record of what changes here.

**Files:**
- Modify: `server/src/routes/superadmin.whatsapp.routes.js:8-12`
- Modify: `server/src/routes/superadmin.aggregator.routes.js:7`

**Interfaces:**
- Consumes: `requirePermission` from `../middleware/auth.middleware.js`.
- Produces: nothing consumed by later tasks.

- [ ] **Step 1: Switch the WhatsApp routes**

In `server/src/routes/superadmin.whatsapp.routes.js`, replace the `requireSuperadmin` import with `requirePermission`, and change each of the five routes from `requireSuperadmin` to `...requirePermission('platform_health')`:

```js
import { requirePermission } from '../middleware/auth.middleware.js';

router.post('/whatsapp/platform/link', ...requirePermission('platform_health'), ctrl.linkPlatform);
router.get('/whatsapp/platform/qr', ...requirePermission('platform_health'), ctrl.getPlatformQr);
router.get('/whatsapp/platform/status', ...requirePermission('platform_health'), ctrl.getPlatformStatus);
router.delete('/whatsapp/platform/link', ...requirePermission('platform_health'), ctrl.unlinkPlatform);
router.get('/whatsapp/stats', ...requirePermission('platform_health'), ctrl.getStats);
```

- [ ] **Step 2: Switch the aggregator routes**

In `server/src/routes/superadmin.aggregator.routes.js`, replace the router-level guard on line 7:

```js
import { requirePermission } from '../middleware/auth.middleware.js';

const router = express.Router();
router.use(...requirePermission('platform_health'));
```

- [ ] **Step 3: Run the affected suites**

Run: `cd server && MONGOMS_STARTUP_TIMEOUT=120000 node --test src/config/adminPermissions.test.js src/middleware/permissionMatrix.test.js src/controllers/whatsappAdmin.test.js src/controllers/superadmin.controller.test.js`
Expected: PASS. The permission-vocabulary guard proves `platform_health` is declared; the matrix proves root still passes and non-granted roles are refused.

- [ ] **Step 4: Commit**

```bash
git add server/src/routes/superadmin.whatsapp.routes.js server/src/routes/superadmin.aggregator.routes.js
git commit -m "refactor(superadmin): one auth mechanism across the panel

WhatsApp and aggregator routes used coarse requireSuperadmin while everything
else used fine-grained requirePermission, so those surfaces could not be
delegated at all. Both now gate on platform_health, which root bypasses and
which can be granted to a support admin."
```

---

# Phase 2 — Data contracts and performance

### Task 8: Pagination helper

Resolves **P1**. The contract every list endpoint adopts.

**Files:**
- Create: `server/src/utils/pagination.js`
- Create: `server/src/utils/pagination.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `parsePagination(query): { page: number, limit: number, skip: number, sort: object }`
  - `paginated(items, total, { page, limit }): { items, total, page, limit }`

  Tasks 9 and 10 import both.

- [ ] **Step 1: Write the failing test**

Create `server/src/utils/pagination.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parsePagination, paginated } from './pagination.js';

describe('parsePagination', () => {
  test('defaults to page 1, limit 50, newest first', () => {
    const p = parsePagination({});
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
    assert.equal(p.skip, 0);
    assert.deepEqual(p.sort, { createdAt: -1 });
  });

  test('computes skip from page and limit', () => {
    assert.equal(parsePagination({ page: '3', limit: '20' }).skip, 40);
  });

  test('clamps limit to the 200 hard cap', () => {
    assert.equal(parsePagination({ limit: '5000' }).limit, 200);
  });

  test('rejects junk page and limit values', () => {
    const p = parsePagination({ page: '-4', limit: 'abc' });
    assert.equal(p.page, 1);
    assert.equal(p.limit, 50);
  });

  test('parses a descending sort field', () => {
    assert.deepEqual(parsePagination({ sort: '-name' }).sort, { name: -1 });
  });

  test('parses an ascending sort field', () => {
    assert.deepEqual(parsePagination({ sort: 'name' }).sort, { name: 1 });
  });

  test('ignores a sort field containing anything unexpected', () => {
    assert.deepEqual(parsePagination({ sort: 'name; drop' }).sort, { createdAt: -1 });
  });
});

describe('paginated', () => {
  test('wraps items in the standard envelope', () => {
    const out = paginated([{ a: 1 }], 97, { page: 2, limit: 50 });
    assert.deepEqual(out, { items: [{ a: 1 }], total: 97, page: 2, limit: 50 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/utils/pagination.test.js`
Expected: FAIL — `Cannot find module './pagination.js'`.

- [ ] **Step 3: Write minimal implementation**

Create `server/src/utils/pagination.js`:

```js
// server/src/utils/pagination.js
/**
 * One pagination contract for every superadmin list endpoint.
 *
 * Superadmin shipped with no pagination anywhere: listRestaurants returned every
 * matching row and the client rendered all of them. That was a reasonable call
 * at two restaurants and is the panel's main scaling debt now.
 *
 * Query: ?page&limit&sort   Response: { items, total, page, limit }
 */
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const SORT_FIELD = /^-?[a-zA-Z][a-zA-Z0-9_.]*$/;

function positiveInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function parsePagination(query = {}) {
  const page = positiveInt(query.page, 1);
  const limit = Math.min(positiveInt(query.limit, DEFAULT_LIMIT), MAX_LIMIT);

  let sort = { createdAt: -1 };
  if (typeof query.sort === 'string' && SORT_FIELD.test(query.sort)) {
    sort = query.sort.startsWith('-')
      ? { [query.sort.slice(1)]: -1 }
      : { [query.sort]: 1 };
  }

  return { page, limit, skip: (page - 1) * limit, sort };
}

export function paginated(items, total, { page, limit }) {
  return { items, total, page, limit };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/utils/pagination.test.js`
Expected: PASS — 8 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/utils/pagination.js server/src/utils/pagination.test.js
git commit -m "feat(superadmin): add the shared pagination contract

?page&limit&sort in, { items, total, page, limit } out, limit hard-capped at
200. Sort fields are pattern-checked before reaching Mongo."
```

---

### Task 9: Paginate the restaurants list

Resolves **P1** on the heaviest endpoint.

**Files:**
- Modify: `server/src/controllers/superadmin.controller.js` (`listRestaurants`)
- Create: `server/src/controllers/listRestaurants.pagination.test.js`

**Interfaces:**
- Consumes: `parsePagination`, `paginated` (Task 8).
- Produces: `GET /superadmin/restaurants` returning `{ items, total, page, limit }`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/listRestaurants.pagination.test.js`:

```js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('listRestaurants pagination', () => {
  let mongoServer, app, Restaurant, supertest;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ default: supertest } = await import('supertest'));
    const { listRestaurants } = await import('./superadmin.controller.js');
    app = express();
    app.get('/restaurants', (req, res, next) => { req.user = { role: 'root' }; next(); }, listRestaurants);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    for (let i = 0; i < 12; i++) {
      await Restaurant.create({
        name: `Store ${String(i).padStart(2, '0')}`,
        slug: `store-${i}-${Date.now()}`,
        orderType: 'delivery',
        owner: { name: 'O', email: `o${i}-${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
      });
    }
  });

  test('returns the standard envelope', async () => {
    const res = await supertest(app).get('/restaurants').expect(200);
    assert.ok(Array.isArray(res.body.items));
    assert.equal(res.body.total, 12);
    assert.equal(res.body.page, 1);
    assert.equal(res.body.limit, 50);
  });

  test('honours page and limit', async () => {
    const res = await supertest(app).get('/restaurants?page=2&limit=5').expect(200);
    assert.equal(res.body.items.length, 5);
    assert.equal(res.body.total, 12);
    assert.equal(res.body.page, 2);
  });

  test('the last page returns the remainder', async () => {
    const res = await supertest(app).get('/restaurants?page=3&limit=5').expect(200);
    assert.equal(res.body.items.length, 2);
  });

  test('total reflects the filter, not the collection', async () => {
    const res = await supertest(app).get('/restaurants?search=Store%2001').expect(200);
    assert.equal(res.body.total, 1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_STARTUP_TIMEOUT=120000 node --test src/controllers/listRestaurants.pagination.test.js`
Expected: FAIL — the controller currently responds with a bare array, so `res.body.items` is undefined.

- [ ] **Step 3: Write minimal implementation**

In `server/src/controllers/superadmin.controller.js`, add the import at the top:

```js
import { parsePagination, paginated } from '../utils/pagination.js';
```

Inside `listRestaurants`, after the `filter` object is fully built and before the query runs, replace the unbounded `Restaurant.find(filter)...lean()` call with a counted, paged pair:

```js
    const { page, limit, skip, sort } = parsePagination(req.query);

    const [total, restaurants] = await Promise.all([
      Restaurant.countDocuments(filter),
      Restaurant.find(filter)
        .select('name slug owner.name owner.email owner.phone city segment plan isTestStore isSuspended suspendedAt warningCount lastWarningAt healthScore paymentStatus ownerLastLoginAt createdAt')
        .sort(sort)
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);
```

Then change the handler's final response to wrap whatever enriched array it currently returns:

```js
    res.json(paginated(enriched, total, { page, limit }));
```

where `enriched` is the existing post-processed array (restaurants decorated with complaint/order counts). The per-page enrichment aggregations now run over at most `limit` ids rather than the whole collection.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_STARTUP_TIMEOUT=120000 node --test src/controllers/listRestaurants.pagination.test.js`
Expected: PASS — 4 tests.

- [ ] **Step 5: Update the client to read the envelope**

`client/src/pages/superadmin/RestaurantsPage.jsx` consumes a bare array today. Change the fetch to read `data.items` and keep `data.total` in state for a count display:

```js
      const { data } = await api.get('/superadmin/restaurants', { params: { ...filters, page, limit: 50 } });
      setRestaurants(data.items);
      setTotal(data.total);
```

- [ ] **Step 6: Verify the page still renders**

Run: `cd client && npx vitest run src/pages/superadmin/`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/superadmin.controller.js server/src/controllers/listRestaurants.pagination.test.js client/src/pages/superadmin/RestaurantsPage.jsx
git commit -m "perf(superadmin): paginate the restaurants list

listRestaurants returned every matching restaurant and then ran complaint and
order aggregations across every id. Both are now bounded by the page, and the
response moves to the shared { items, total, page, limit } envelope."
```

---

### Task 10: Dashboard aggregation

Resolves **P2**. Response shape is preserved so the UI is untouched.

**Files:**
- Modify: `server/src/controllers/superadminDashboard.controller.js:7-169`
- Create: `server/src/controllers/superadminDashboard.parity.test.js`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces: `GET /superadmin/dashboard` with an unchanged response shape.

- [ ] **Step 1: Write the parity test**

Create `server/src/controllers/superadminDashboard.parity.test.js`:

```js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('superadmin dashboard response shape', () => {
  let mongoServer, app, Restaurant, supertest;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ default: supertest } = await import('supertest'));
    const { getDashboard } = await import('./superadminDashboard.controller.js');
    app = express();
    app.get('/dashboard/:role', (req, res, next) => { req.user = { role: req.params.role }; next(); }, getDashboard);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    await Restaurant.create({
      name: 'Active Co', slug: 'active-' + Date.now(), orderType: 'delivery', segment: 'cafe',
      owner: { name: 'O', email: `a${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true, customMonthlyPrice: 3000, billingInterval: 'monthly' },
    });
    await Restaurant.create({
      name: 'Suspended Co', slug: 'susp-' + Date.now(), orderType: 'delivery', segment: 'qsr',
      owner: { name: 'O', email: `s${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true }, isSuspended: true,
    });
  });

  test('root sees the full key set', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    for (const key of ['totalRestaurants', 'newThisMonth', 'activeTrials', 'expiringTrials',
      'needsAttention', 'recentActivity', 'mrr', 'pendingPayments', 'ordersToday',
      'ordersYesterday', 'revenueBySegment']) {
      assert.ok(key in res.body, `missing key: ${key}`);
    }
  });

  test('counts every non-test restaurant', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    assert.equal(res.body.totalRestaurants, 2);
  });

  test('root MRR sums active monthly plans', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    assert.equal(res.body.mrr, 3000);
  });

  test('sales sees no financial keys', async () => {
    const res = await supertest(app).get('/dashboard/sales').expect(200);
    assert.ok(!('mrr' in res.body));
    assert.ok(!('revenueBySegment' in res.body));
    assert.ok(Array.isArray(res.body.expiringTrials));
  });

  test('support sees order counts but no MRR', async () => {
    const res = await supertest(app).get('/dashboard/support').expect(200);
    assert.ok('ordersToday' in res.body);
    assert.ok(!('mrr' in res.body));
  });
});
```

- [ ] **Step 2: Run against the current implementation**

Run: `cd server && MONGOMS_STARTUP_TIMEOUT=120000 node --test src/controllers/superadminDashboard.parity.test.js`
Expected: PASS — this pins the shape the rewrite must preserve. Do not proceed until it is green against the *existing* controller.

- [ ] **Step 3: Replace the restaurant scan with a `$facet` pipeline**

In `server/src/controllers/superadminDashboard.controller.js`, replace the `Restaurant.find(testFilter).select(...).lean()` call and the JS `filter`/loop blocks that derive `active`, `trials`, `suspended`, `newThisMonth`, `mrr` and `revenueBySegment` with one aggregation:

```js
    const [facets] = await Restaurant.aggregate([
      { $match: testFilter },
      {
        $facet: {
          counts: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                active: { $sum: { $cond: [{ $and: ['$plan.isActive', { $ne: ['$isSuspended', true] }] }, 1, 0] } },
                suspended: { $sum: { $cond: [{ $eq: ['$isSuspended', true] }, 1, 0] } },
                trials: { $sum: { $cond: [{ $and: [{ $ne: ['$plan.isActive', true] }, { $ne: ['$plan.trialEndsAt', null] }, { $ne: ['$isSuspended', true] }] }, 1, 0] } },
                overdue: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'overdue'] }, 1, 0] } },
                newThisMonth: { $sum: { $cond: [{ $gte: ['$createdAt', monthStart] }, 1, 0] } },
              },
            },
          ],
          revenueBySegment: [
            { $match: { 'plan.isActive': true, isSuspended: { $ne: true } } },
            {
              $group: {
                _id: { $ifNull: ['$segment', 'other'] },
                revenue: {
                  $sum: {
                    $cond: [
                      { $eq: ['$plan.billingInterval', 'yearly'] },
                      { $divide: [{ $ifNull: ['$plan.customMonthlyPrice', 0] }, 12] },
                      { $ifNull: ['$plan.customMonthlyPrice', 0] },
                    ],
                  },
                },
              },
            },
            { $project: { _id: 0, segment: '$_id', revenue: 1 } },
            { $sort: { revenue: -1 } },
          ],
          expiringTrials: [
            { $match: { 'plan.isActive': { $ne: true }, isSuspended: { $ne: true }, 'plan.trialEndsAt': { $gt: now, $lte: sevenDaysAhead } } },
            { $project: { name: 1, trialEndsAt: '$plan.trialEndsAt' } },
          ],
          lowHealth: [
            { $match: { healthScore: { $ne: null, $lt: 40 }, isSuspended: { $ne: true } } },
            { $project: { name: 1, healthScore: 1 } },
          ],
        },
      },
    ]);
```

Add `const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);` and `const sevenDaysAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);` alongside the existing date constants, then derive the response fields from `facets` instead of the in-memory arrays. `mrr` becomes `Math.round(facets.revenueBySegment.reduce((s, r) => s + r.revenue, 0))`, and `expiringTrials` maps to the existing `{ _id, name, daysLeft }` shape.

- [ ] **Step 4: Run the parity test against the rewrite**

Run: `cd server && MONGOMS_STARTUP_TIMEOUT=120000 node --test src/controllers/superadminDashboard.parity.test.js`
Expected: PASS — all 5 tests, unchanged.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/superadminDashboard.controller.js server/src/controllers/superadminDashboard.parity.test.js
git commit -m "perf(superadmin): aggregate the dashboard instead of scanning every restaurant

getDashboard pulled every restaurant into Node and computed MRR, segment
revenue, trial expiry and health buckets in JS loops. It now uses a single
\$facet pipeline, following todayReport.controller.js.

The response shape is unchanged and pinned by a parity test, so the UI is
untouched and the query rewrite stays independently reviewable."
```

---

### Task 11: Global search

Resolves **P4**. Specced in 2026-03-22 §9.2 and never built.

**Files:**
- Create: `server/src/controllers/superadminSearch.controller.js`
- Create: `server/src/controllers/superadminSearch.controller.test.js`
- Modify: `server/src/routes/superadmin.routes.js`

**Interfaces:**
- Consumes: `ADMIN_PERMISSIONS` semantics via `requirePermission`.
- Produces: `GET /superadmin/search?q=` → `{ restaurants: [], orders: [], tickets: [], leads: [] }`, max 5 per group.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/superadminSearch.controller.test.js`:

```js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('superadmin global search', () => {
  let mongoServer, app, Restaurant, supertest;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ default: supertest } = await import('supertest'));
    const { globalSearch } = await import('./superadminSearch.controller.js');
    app = express();
    app.get('/search/:role', (req, res, next) => {
      req.user = { role: req.params.role, permissions: req.query.perms ? req.query.perms.split(',') : [] };
      next();
    }, globalSearch);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    for (let i = 0; i < 8; i++) {
      await Restaurant.create({
        name: `Kebabji ${i}`, slug: `keb-${i}-${Date.now()}`, orderType: 'delivery',
        owner: { name: 'O', email: `k${i}-${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
      });
    }
  });

  test('finds restaurants by name', async () => {
    const res = await supertest(app).get('/search/root?q=Kebabji').expect(200);
    assert.ok(res.body.restaurants.length > 0);
    assert.ok(res.body.restaurants[0].name.includes('Kebabji'));
  });

  test('caps each category at five results', async () => {
    const res = await supertest(app).get('/search/root?q=Kebabji').expect(200);
    assert.equal(res.body.restaurants.length, 5);
  });

  test('an empty query returns empty groups, not everything', async () => {
    const res = await supertest(app).get('/search/root?q=').expect(200);
    assert.deepEqual(res.body.restaurants, []);
  });

  test('treats regex metacharacters as literal text', async () => {
    const res = await supertest(app).get('/search/root?q=' + encodeURIComponent('Kebabji.*')).expect(200);
    assert.deepEqual(res.body.restaurants, []);
  });

  test('omits categories the caller lacks permission for', async () => {
    const res = await supertest(app).get('/search/sales?q=Kebabji&perms=restaurants').expect(200);
    assert.ok(Array.isArray(res.body.restaurants));
    assert.deepEqual(res.body.tickets, []);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_STARTUP_TIMEOUT=120000 node --test src/controllers/superadminSearch.controller.test.js`
Expected: FAIL — `Cannot find module './superadminSearch.controller.js'`.

- [ ] **Step 3: Write minimal implementation**

Create `server/src/controllers/superadminSearch.controller.js`:

```js
// server/src/controllers/superadminSearch.controller.js
import Restaurant from '../models/Restaurant.js';
import Order from '../models/Order.js';
import SupportTicket from '../models/SupportTicket.js';
import Lead from '../models/Lead.js';

const PER_CATEGORY = 5;

/** Escape regex metacharacters so a query is matched as literal text. */
function literalRegex(term) {
  return new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
}

function can(user, permission) {
  if (!user) return false;
  if (user.role === 'root') return true;
  return (user.permissions || []).includes(permission);
}

/**
 * One search box across the panel. Support staff currently have to guess which
 * list a thing lives in before they can look for it.
 *
 * Each category is permission-filtered, so results never leak a surface the
 * caller could not open anyway.
 */
export async function globalSearch(req, res, next) {
  try {
    const term = (req.query.q || '').trim();
    const empty = { restaurants: [], orders: [], tickets: [], leads: [] };
    if (!term) return res.json(empty);

    const re = literalRegex(term);
    const out = { ...empty };

    const jobs = [];

    if (can(req.user, 'restaurants')) {
      jobs.push(
        Restaurant.find({ $or: [{ name: re }, { 'owner.email': re }, { 'owner.phone': re }, { slug: re }] })
          .select('name slug owner.email')
          .limit(PER_CATEGORY)
          .lean()
          .then((r) => { out.restaurants = r; })
      );
    }

    if (can(req.user, 'restaurants')) {
      jobs.push(
        Order.find({ orderNumber: re })
          .select('orderNumber restaurantId total status createdAt')
          .limit(PER_CATEGORY)
          .lean()
          .then((r) => { out.orders = r; })
      );
    }

    if (can(req.user, 'support_queue')) {
      jobs.push(
        SupportTicket.find({ subject: re })
          .select('subject status priority restaurantId createdAt')
          .limit(PER_CATEGORY)
          .lean()
          .then((r) => { out.tickets = r; })
      );
    }

    if (can(req.user, 'leads')) {
      jobs.push(
        Lead.find({ $or: [{ name: re }, { restaurantName: re }, { email: re }, { phone: re }] })
          .select('name restaurantName stage email')
          .limit(PER_CATEGORY)
          .lean()
          .then((r) => { out.leads = r; })
      );
    }

    await Promise.all(jobs);
    res.json(out);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_STARTUP_TIMEOUT=120000 node --test src/controllers/superadminSearch.controller.test.js`
Expected: PASS — 5 tests.

If `SupportTicket`'s searchable field is not `subject`, or `Lead`'s is not `restaurantName`, read the model and use the real field name rather than adding one.

- [ ] **Step 5: Mount the route**

In `server/src/routes/superadmin.routes.js`, add the import and the route beside `/system-health`:

```js
import { globalSearch } from '../controllers/superadminSearch.controller.js';

router.get('/search', ...requirePermission('dashboard'), globalSearch);
```

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/superadminSearch.controller.js server/src/controllers/superadminSearch.controller.test.js server/src/routes/superadmin.routes.js
git commit -m "feat(superadmin): global search across restaurants, orders, tickets and leads

Designed in the 2026-03-22 panel spec and never built. Five results per
category, each category gated on the caller's own permission, and the query is
escaped so regex metacharacters are matched literally."
```

---

### Task 12: Paginate the remaining list endpoints

Completes **P1**. Spec §3.1 puts Payments, Leads and Alerts on the same contract as Restaurants. (Support Queue returns a composed queue rather than one collection, and Audit Log has no page yet — both are handled in the Phase 3 plan.)

**Files:**
- Modify: `server/src/controllers/superadminPayment.controller.js` (`listPayments`)
- Modify: `server/src/controllers/lead.controller.js` (`listLeads`)
- Modify: `server/src/controllers/alert.controller.js` (`listAlerts`)
- Create: `server/src/controllers/superadminLists.pagination.test.js`
- Modify: `client/src/pages/superadmin/PaymentsPage.jsx`, `LeadsPage.jsx`, `AlertsPage.jsx`

**Interfaces:**
- Consumes: `parsePagination`, `paginated` (Task 8).
- Produces: `GET /superadmin/payments`, `/leads`, `/alerts` each returning `{ items, total, page, limit }`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/superadminLists.pagination.test.js`:

```js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('superadmin list endpoints share one pagination envelope', () => {
  let mongoServer, app, Lead, supertest;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
    await mongoose.connect(mongoServer.getUri());
    Lead = (await import('../models/Lead.js')).default;
    ({ default: supertest } = await import('supertest'));
    const { listLeads } = await import('./lead.controller.js');
    app = express();
    app.get('/leads', (req, res, next) => { req.user = { role: 'root' }; next(); }, listLeads);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Lead.deleteMany({});
    for (let i = 0; i < 7; i++) {
      await Lead.create({ name: `Lead ${i}`, restaurantName: `R${i}`, phone: '0000000000' });
    }
  });

  test('leads return the standard envelope', async () => {
    const res = await supertest(app).get('/leads').expect(200);
    assert.ok(Array.isArray(res.body.items));
    assert.equal(res.body.total, 7);
    assert.equal(res.body.page, 1);
    assert.equal(res.body.limit, 50);
  });

  test('leads honour page and limit', async () => {
    const res = await supertest(app).get('/leads?page=2&limit=3').expect(200);
    assert.equal(res.body.items.length, 3);
    assert.equal(res.body.total, 7);
  });
});
```

Read each model before writing its fixture — if `Lead` requires fields beyond `name`/`restaurantName`/`phone`, supply them rather than loosening the schema.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_STARTUP_TIMEOUT=120000 node --test src/controllers/superadminLists.pagination.test.js`
Expected: FAIL — `listLeads` returns a bare array, so `res.body.items` is undefined.

- [ ] **Step 3: Apply the same change to all three controllers**

In each of `listPayments`, `listLeads` and `listAlerts`, import the helper:

```js
import { parsePagination, paginated } from '../utils/pagination.js';
```

Then, keeping each controller's existing `filter` construction untouched, replace its unbounded find with a counted, paged pair and wrap the response. For `listLeads`:

```js
    const { page, limit, skip, sort } = parsePagination(req.query);

    const [total, items] = await Promise.all([
      Lead.countDocuments(filter),
      Lead.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    ]);

    res.json(paginated(items, total, { page, limit }));
```

Apply the identical shape in `listPayments` (over `Payment`) and `listAlerts` (over `AggregatorAlert`), preserving whatever `.select()` and `.populate()` calls each already has.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_STARTUP_TIMEOUT=120000 node --test src/controllers/superadminLists.pagination.test.js`
Expected: PASS — 2 tests.

- [ ] **Step 5: Update the three client pages to read the envelope**

Each page currently assigns the response body straight into state. In `PaymentsPage.jsx`, `LeadsPage.jsx` and `AlertsPage.jsx`, change each fetch to read `data.items`:

```js
      const { data } = await api.get('/superadmin/leads', { params: { ...filters, page, limit: 50 } });
      setLeads(data.items);
      setTotal(data.total);
```

- [ ] **Step 6: Verify the pages still render**

Run: `cd client && npm test`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/superadminPayment.controller.js server/src/controllers/lead.controller.js server/src/controllers/alert.controller.js server/src/controllers/superadminLists.pagination.test.js client/src/pages/superadmin/PaymentsPage.jsx client/src/pages/superadmin/LeadsPage.jsx client/src/pages/superadmin/AlertsPage.jsx
git commit -m "perf(superadmin): paginate payments, leads and alerts

Completes the pagination contract across the panel's list endpoints. All three
returned every matching row; they now share the same { items, total, page,
limit } envelope as restaurants."
```

---

### Task 13: Client test script

Resolves **T1**.

**Files:**
- Modify: `client/package.json`

**Interfaces:**
- Consumes: nothing.
- Produces: `npm test` and `npm run test:watch` in `client/`.

- [ ] **Step 1: Add the scripts**

In `client/package.json`, add to `scripts`:

```json
    "test": "vitest run",
    "test:watch": "vitest",
```

- [ ] **Step 2: Run the whole client suite**

Run: `cd client && npm test`
Expected: PASS — the pre-existing `GroupsPage`, `RestaurantDetailFlags` and `format` tests, plus everything added in Tasks 3–6.

- [ ] **Step 3: Commit**

```bash
git add client/package.json
git commit -m "chore(client): add the missing test script

vitest and @testing-library/react were installed and tests existed, but there
was no npm test script, so nothing ran them by convention."
```

---

### Task 14: Phase verification

**Files:** none — verification only.

- [ ] **Step 1: Run the superadmin server suites in one batch**

```bash
cd server && MONGOMS_STARTUP_TIMEOUT=120000 node --test \
  src/config/adminPermissions.test.js \
  src/middleware/permissionMatrix.test.js \
  src/utils/pagination.test.js \
  src/controllers/listRestaurants.pagination.test.js \
  src/controllers/superadminDashboard.parity.test.js \
  src/controllers/superadminSearch.controller.test.js \
  src/controllers/superadminLists.pagination.test.js \
  src/controllers/superadmin.controller.test.js \
  src/controllers/superadmin.serviceModel.test.js
```

Expected: all pass. Do not pipe through `tail`.

- [ ] **Step 2: Run the client suite**

Run: `cd client && npm test`
Expected: all pass.

- [ ] **Step 3: Confirm the three known failures are untouched**

```bash
cd server && MONGOMS_STARTUP_TIMEOUT=120000 node --test \
  src/controllers/analytics.internalExclusion.test.js \
  src/controllers/brainAdvisor.test.js \
  src/controllers/expenses.controller.test.js
```

Expected: the same 3 pre-existing failures as the baseline, unchanged in character. They are not ours and must not be repaired here.

- [ ] **Step 4: Manual smoke, all three roles**

Start the app (`cd server && npm run dev`, `cd client && npm run dev`), sign in as root, then as a support admin, then as a sales admin. For each: the sidebar shows grouped sections, contains no destination that 403s on click, and every visible entry has an icon in both expanded and collapsed rail. At 375px width the bottom tab bar renders with a working More sheet.

- [ ] **Step 5: Push**

```bash
git push origin super-admin-rework
```

---

## Out of scope for this plan

Phases 3–5 of the spec — the cockpit restyle, the shared component consolidation, page-by-page migration, and flag removal — get their own plan once this foundation lands. That plan can be written concretely only after the shell exists.

Three items from Phases 1–2 are deliberately carried into that plan because they depend on Phase 3 surfaces that do not exist yet:

- **Badge counts (spec §3.4)** — feeds the notification bell, which arrives with the Phase 3 top bar. Building the endpoint now would ship a consumer-less query.
- **The Audit Log page** — the `AuditLog` model and data exist, but the page is Phase 3. Its nav entry is deliberately withheld until then; a registry entry without a route falls through to the catch-all redirect and bounces the admin to `/login`.
- **Support Queue pagination** — that endpoint composes complaints and tickets into one queue rather than paging a single collection, so it needs the shared table's shape before its contract is settled.

Also deferred, per the spec's non-goals: Live Support Desk, the onboarding wizard, Sales CRM, business telemetry / Feature Adoption, and photo→menu extraction.
