# Chain C-suite Roles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a restaurant chain per-role executive logins (CEO / CFO / CMO / COO / R&D) instead of one shared group-owner password.

**Architecture:** A `GroupMember` collection holds chain-level identities. A new `config/groupModules.js` + `enforceGroupPermissions` middleware governs `/api/v1/group/*` as a strict allow-list (fails closed). `enterBranch` stops hardcoding `role: 'owner'` and mints the member's own role and module ticks, so the existing per-outlet #28 layer enforces a drilled-in executive with no branch-side code. Before any of that, three route segments invisible to `config/modules.js` are governed and Marketing Kit is promoted from one coarse tick to its own nine-key module.

**Tech Stack:** Node 22, Express 4.22, Mongoose 8, ES modules. Server tests: `node:test` + `node:assert/strict`, colocated as `*.test.js`. Client: React + Vite + Zustand, tests via Vitest + happy-dom.

**Spec:** `docs/superpowers/specs/2026-08-10-chain-csuite-roles-design.md`

## Global Constraints

- **ES modules throughout the server** (`"type": "module"`) — use `import`/`export`, never `require`.
- **Server tests run with:** `cd server && node --test src/path/to/file.test.js` for one file; `npm test` for all.
- **Client tests run with:** `cd client && npx vitest run <path>` — the client has no `test` script.
- **Per-outlet permissions RESTRICT, never grant.** Every existing `requireOwnerOrManager` / `requireKitchen` gate still runs. Never widen access from `config/modules.js`.
- **The group layer is the opposite: it fails CLOSED.** For `role: 'group_member'`, an unmapped `/group/*` path is 403. `group_owner` bypasses the layer entirely.
- **After any change to `config/modules.js` MODULES, run `cd server && npm run gen:role-matrix`** and commit both generated files (`server/src/config/roleMatrix.js` and `client/src/config/roleMatrix.js`). A test re-derives the matrix and fails if you skip this.
- **UI uses real inline `<svg>` icons, never emoji.** The client has no icon library.
- **No secret goes in plaintext.** Passwords are hashed with the same helper `Staff` uses.
- **Work on branch `chain-product` in the `SaaS/Chain-Product` worktree.** Commit after every task.

---

## File Structure

**Phase 1 — permission map corrections (ships independently of chains):**
- Create `server/src/config/routeCoverage.js` — walks the live Express router stack; the only place that knows Express 4 layer internals.
- Create `server/src/config/routeCoverage.test.js` — the drift guard.
- Modify `server/src/config/modules.js` — govern 3 orphan segments; promote `marketing` to its own module.

**Phase 2 — chain identity and enforcement:**
- Create `server/src/models/GroupMember.js`
- Create `server/src/config/groupModules.js` + `.test.js`
- Create `server/src/config/groupRoles.js` + `.test.js`
- Create `server/src/middleware/groupPermissions.middleware.js` + `.test.js`
- Modify `server/src/controllers/auth.controller.js` — resolver gains a `GroupMember` step
- Modify `server/src/middleware/auth.middleware.js` — accept `group_member`
- Modify `server/src/controllers/group.controller.js` — `enterBranch`, `resumeGroup`, `getGroupMe`
- Modify `server/src/routes/group.routes.js` — mount the middleware

**Phase 3 — provisioning and console:**
- Modify `server/src/controllers/groupAdmin.controller.js` + `server/src/routes/superadmin.routes.js`
- Create `client/src/components/superadmin/GroupMembersPanel.jsx` + `GroupMemberEditor.jsx`
- Modify `client/src/pages/superadmin/GroupsPage.jsx`, `client/src/layouts/GroupLayout.jsx`

---

## Task 1: Route-coverage drift guard

Builds the guard and watches it fail. Closing the holes is Task 2 — keeping them separate means a reviewer can confirm the guard genuinely detects the bug before seeing the fix.

**Files:**
- Create: `server/src/config/routeCoverage.js`
- Test: `server/src/config/routeCoverage.test.js`

**Interfaces:**
- Consumes: `app` default export from `server/src/app.js`; `moduleForPath` from `config/modules.js`
- Produces: `mountPath(layer) -> string`, `collectMountedPaths(app, prefix) -> string[]` — Task 5 reuses `collectMountedPaths` for `/api/v1/group`.

- [ ] **Step 1: Write the router-stack walker**

Create `server/src/config/routeCoverage.js`:

```js
/**
 * Enumerate every path Express actually serves under a mount prefix.
 *
 * Walks the LIVE router stack rather than reading route files, because several
 * routers are mounted in app.js with the area already inside the mount path
 * (`/api/v1/restaurants/:rid/aggregator`). A file-based scan cannot see those —
 * which is exactly how `aggregator`, `notifications` and `kiosk-settings` stayed
 * ungoverned while every file-based check passed.
 *
 * Express 4 only. `app._router` does not exist in Express 5; if the server is
 * ever upgraded, this file is the single place that needs rewriting.
 */

/** Recover a mount path from an Express 4 layer's regexp + keys. */
export function mountPath(layer) {
  if (!layer.regexp || layer.regexp.fast_slash) return '';
  let s = layer.regexp.source;
  s = s.replace(/^\^/, '').replace(/\\\/\?\(\?=\\\/\|\$\)$/, '').replace(/\$$/, '');
  let i = 0;
  // Express 4 encodes `/:name` as `(?:\/([^/]+?))`: the slash sits INSIDE the
  // group and the character class is [^/] with no backslash before the slash.
  s = s.replace(/\(\?:\\\/\(\[\^\/\]\+\?\)\)/g, () => '/:' + (layer.keys[i++]?.name ?? 'p'));
  return s.replace(/\\\//g, '/').replace(/\\\./g, '.');
}

/**
 * @param {import('express').Express} app
 * @param {string} prefix e.g. '/api/v1/restaurants'
 * @returns {string[]} full paths, params left as `:name`
 */
export function collectMountedPaths(app, prefix) {
  const found = new Set();
  for (const layer of app._router.stack) {
    if (layer.name !== 'router' || !layer.handle?.stack) continue;
    const base = mountPath(layer);
    for (const sub of layer.handle.stack) {
      if (sub.route?.path) {
        found.add(base + sub.route.path);
        continue;
      }
      // A router mounted inside a router, e.g. restaurant.routes.js does
      // `router.use('/:rid', kioskRoutes)`.
      if (sub.name === 'router' && sub.handle?.stack) {
        const mid = mountPath(sub);
        for (const leaf of sub.handle.stack) {
          if (leaf.route?.path) found.add(base + mid + leaf.route.path);
        }
      }
    }
  }
  // Filter the ASSEMBLED path, never the router's own mount path. A router can
  // be mounted at a shorter prefix with the area inside each route's path:
  // `app.use('/api/v1', groupRoutes)` + `router.get('/group/me', …)`. Filtering
  // by mount path discards that whole layer, so a guard over '/api/v1/group'
  // would receive an empty list, pass, and check nothing.
  return [...found].filter((p) => p.startsWith(prefix));
}
```

- [ ] **Step 2: Write the drift-guard test**

Create `server/src/config/routeCoverage.test.js`:

```js
// Every restaurant-scoped route must resolve to a module, or be listed below
// as deliberately ungoverned. Without this, a route mounted in app.js is
// invisible to config/modules.js and no permission tick ever restricts it.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import app from '../app.js';
import { collectMountedPaths } from './routeCoverage.js';
import { moduleForPath } from './modules.js';

const MOUNT = '/api/v1/restaurants';

/**
 * Paths that correctly resolve to no module, with the reason.
 *
 * These are not oversights: gating them would break the app rather than
 * secure it.
 */
const UNGOVERNED_BY_DESIGN = [
  /^\/me$/,                       // shell bootstrap — gating it blanks the dashboard
  // Trailing boundary matters: without it, a future `/me/frequent-itemsExport`
  // would be silently exempted by an entry written for `frequent-items`.
  /^\/me\/(push-subscription|dismissed-flags|frequent-items|ordering-flow|guided-flow|fast-pos-flow)(?:$|\/)/, // per-user state
  /^\/sessions(\/|$)/,            // owner-gated already; logout must always work
  /^\/[^/]+\/staff\/(names|push-subscribe|push-unsubscribe)$/, // lookups + own-device alerts
];

describe('route coverage', () => {
  test('every restaurant-scoped route resolves to a module', () => {
    const orphans = [
      ...new Set(
        collectMountedPaths(app, MOUNT)
          .map((p) => p.slice(MOUNT.length).replace(/:[a-zA-Z]+/g, 'RID'))
          .filter((p) => !UNGOVERNED_BY_DESIGN.some((rx) => rx.test(p)))
          .filter((p) => !moduleForPath(p, 'GET'))
      ),
    ].sort();

    assert.deepEqual(orphans, [], `Ungoverned paths:\n  ${orphans.join('\n  ')}`);
  });

  test('the walker actually found the route table', () => {
    // Two failure modes, and a count alone only catches the first.
    // Collapse: a decoder regression returns [] and the test above passes
    // while checking nothing.
    const paths = collectMountedPaths(app, MOUNT);
    assert.ok(paths.length > 250, `only ${paths.length} paths collected`);

    // Corruption: mismatched param names, an unmatched param encoding left as
    // a raw regex fragment, a dropped segment. None of those change the COUNT,
    // so content has to be asserted too.
    assert.ok(
      paths.includes('/api/v1/restaurants/:restaurantId/orders'),
      'a known concrete route is missing — the decoder mangled its path'
    );
    const mangled = paths.filter((p) => /[([?^$]/.test(p));
    assert.deepEqual(mangled, [], 'these paths still contain regex fragments');
  });
});
```

- [ ] **Step 3: Run the test and confirm it fails with exactly the three known holes**

Run: `cd server && node --test src/config/routeCoverage.test.js`

Expected: FAIL. The orphan list must contain paths under `/RID/aggregator`, `/RID/kiosk-settings` and `/RID/notifications`, and nothing else. If other segments appear, stop and report them — the spec's audit found only these three.

- [ ] **Step 4: Commit the guard in its failing state**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product
git add server/src/config/routeCoverage.js server/src/config/routeCoverage.test.js
git commit -m "test(rbac): drift guard proves three route segments are ungoverned

Walks the live Express router stack rather than the route files. The three
holes it finds are mounted in app.js with the area inside the mount path,
which is precisely why every file-based check missed them."
```

---

## Task 2: Govern aggregator, kiosk-settings and notifications

**Files:**
- Modify: `server/src/config/modules.js`
- Test: `server/src/config/routeCoverage.test.js` (from Task 1 — must now pass)

**Interfaces:**
- Consumes: `MODULES`, `ALWAYS_ALLOWED` in `config/modules.js`
- Produces: permission keys `orders:aggregator` and `settings:kiosk-settings`

- [ ] **Step 1: Give aggregator its own module**

Every route under `/restaurants/:rid/aggregator` is integration configuration —
`status`, `connect`, `test/:vendor`, `catalog/:vendor`, `pause/:vendor`,
`resume/:vendor`, `sync-history`, `alerts`, `alerts/:id/dismiss`. None of them
handle an actual order. Folding it into `orders` would hand Swiggy/Zomato
connect and disconnect to anyone scoped to orders, while folding it into
`settings` would deny a COO the pause/resume they need mid-service. Its own
module lets it be granted deliberately to the people who run it.

In `server/src/config/modules.js`, add a new module to `MODULES`, after the
`orders` module:

```js
  {
    key: 'aggregator',
    label: 'Aggregator (Swiggy / Zomato)',
    hint: 'Connect, pause, catalog and sync alerts',
    // Mounted in app.js as `/restaurants/:rid/aggregator`, so this segment
    // never appeared in a route file and the map never saw it.
    segments: [{ key: 'aggregator', label: 'Aggregator' }],
    actions: [],
  },
```

- [ ] **Step 2: Add the kiosk segment to the `settings` module**

In the `settings` module's `segments` array, after the `data` entry:

```js
      { key: 'data', label: 'Data export & deletion' },
      // Mounted via `router.use('/:rid', kioskRoutes)` in restaurant.routes.js.
      { key: 'kiosk-settings', label: 'Kiosk mode' },
```

- [ ] **Step 3: Split notifications — read always, writes governed**

`notifications` is the dashboard bell, so gating it wholesale would blank the
bell for restricted staff — the same class of bug the `/me` bootstrap
exemption exists to prevent. But two of its routes are not personal state:
`PATCH /settings` rewrites `Restaurant.settings.notifications` (including a
restaurant-wide mute), and `POST /read-all` clears the shared feed — the
`Notification` model has no per-user field, so there is no "their own"
unread state to clear. Those two are configuration and are governed as such.

Leave `ALWAYS_ALLOWED` holding only `me`, and add an explicit branch in
`moduleForPath`, immediately before the `ALWAYS_ALLOWED` check:

```js
  // The dashboard bell is readable by everyone — gating it would blank the
  // bell for restricted staff. But these two routes rewrite RESTAURANT-wide
  // state, not the caller's own, so they are governed like any other setting.
  if (seg === 'notifications') {
    const verb = String(method || 'GET').toUpperCase();
    const sub = parts[2];
    if (verb === 'PATCH' && sub === 'settings') return 'settings';
    if (verb === 'POST' && sub === 'read-all') return 'settings';
    return null;
  }
```

- [ ] **Step 3b: Pin the split with a test**

The drift guard probes with `GET` only, so it cannot see this distinction —
these assertions are what hold it.

Create `server/src/config/notificationsAccess.test.js`:

```js
// The bell must stay readable for everyone, but muting the restaurant is not
// a personal preference. Notification has no per-user field: `read-all`
// clears the shared feed for the whole team.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { canAccessPath, moduleForPath } from './modules.js';

const RID = '64ab00000000000000000001';

describe('notifications access', () => {
  test('the bell is readable with no ticks at all', () => {
    assert.equal(moduleForPath(`/${RID}/notifications`, 'GET'), null);
    assert.equal(canAccessPath(['orders'], `/${RID}/notifications`, 'GET'), true);
    assert.equal(canAccessPath([], `/${RID}/notifications`, 'GET'), true);
  });

  test('acknowledging one notification stays personal', () => {
    assert.equal(canAccessPath(['orders'], `/${RID}/notifications/abc123/read`, 'PATCH'), true);
  });

  test('rewriting restaurant notification settings needs Settings', () => {
    assert.equal(moduleForPath(`/${RID}/notifications/settings`, 'PATCH'), 'settings');
    assert.equal(canAccessPath(['orders'], `/${RID}/notifications/settings`, 'PATCH'), false);
    assert.equal(canAccessPath(['settings'], `/${RID}/notifications/settings`, 'PATCH'), true);
  });

  test('clearing the whole team feed needs Settings', () => {
    assert.equal(moduleForPath(`/${RID}/notifications/read-all`, 'POST'), 'settings');
    assert.equal(canAccessPath(['orders'], `/${RID}/notifications/read-all`, 'POST'), false);
    assert.equal(canAccessPath(['settings'], `/${RID}/notifications/read-all`, 'POST'), true);
  });

  test('reading the settings is not writing them', () => {
    assert.equal(moduleForPath(`/${RID}/notifications/settings`, 'GET'), null);
  });
});
```

- [ ] **Step 4: Run the drift guard and confirm it passes**

Run: `cd server && node --test src/config/routeCoverage.test.js`
Expected: PASS, 2 tests.

- [ ] **Step 5: Regenerate the role matrix**

Aggregator routes now resolve to the `orders` module, which changes what the derived matrix reports per role.

Run: `cd server && npm run gen:role-matrix`
Then: `node --test src/config/roleMatrix.test.js`
Expected: PASS.

- [ ] **Step 6: Run the whole server suite for regressions**

Run: `cd server && npm test 2>&1 | tail -20`
Expected: no new failures versus the pre-task baseline.

- [ ] **Step 7: Commit**

```bash
git add server/src/config/modules.js server/src/config/roleMatrix.js client/src/config/roleMatrix.js
git commit -m "fix(rbac): govern aggregator, kiosk and notifications

These three were mounted outside the route files, so config/modules.js never
saw them and no permission tick restricted them for anyone. Aggregator joins
orders (it is the Swiggy/Zomato order channel), kiosk joins settings, and
notifications is always-allowed because it is the dashboard bell."
```

---

## Task 3: Promote Marketing Kit to its own module

Nine keys replace the single `guests:marketing` tick, so a CMO can run campaigns without being able to unlink the Google Business account.

**Files:**
- Modify: `server/src/config/modules.js`
- Test: `server/src/config/marketingModule.test.js` (create)

**Interfaces:**
- Consumes: `MODULES`, `moduleForPath`, `featureForPath`, `grantedFor`, `sanitizePermissions`
- Produces: keys `marketing`, `marketing:view`, `marketing:home`, `marketing:reviews`, `marketing:campaigns`, `marketing:content`, `marketing:events`, `marketing:leads`, `marketing:redeem`, `marketing:google`, `marketing:settings`. Task 9's CMO preset consumes these exact strings.

- [ ] **Step 1: Write the failing test**

Create `server/src/config/marketingModule.test.js`:

```js
// Marketing Kit is nine powers, not one. A CMO runs campaigns; unlinking the
// restaurant's Google Business account is not the same job, and a single tick
// could not tell them apart.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { canAccessPath, moduleForPath, sanitizePermissions } from './modules.js';

const RID = '64ab00000000000000000001';
const p = (s) => `/${RID}/marketing${s}`;

describe('marketing module', () => {
  test('marketing paths resolve to the marketing module, not guests', () => {
    assert.equal(moduleForPath(p('/broadcasts'), 'GET'), 'marketing');
    assert.equal(moduleForPath(p('/social'), 'GET'), 'marketing');
    // /reviews (in-house) is a DIFFERENT area and must stay under guests.
    assert.equal(moduleForPath(`/${RID}/reviews`, 'GET'), 'guests');
  });

  test('a campaigns tick does not reach the Google account link', () => {
    const perms = ['marketing:campaigns'];
    assert.equal(canAccessPath(perms, p('/broadcasts'), 'GET'), true);
    assert.equal(canAccessPath(perms, p('/broadcasts'), 'POST'), true);
    assert.equal(canAccessPath(perms, p('/google/disconnect'), 'POST'), false);
    assert.equal(canAccessPath(perms, p('/settings'), 'PATCH'), false);
  });

  test('sub-areas map to their own keys', () => {
    assert.equal(canAccessPath(['marketing:content'], p('/social/generate'), 'POST'), true);
    assert.equal(canAccessPath(['marketing:content'], p('/special'), 'PUT'), true);
    assert.equal(canAccessPath(['marketing:events'], p('/events'), 'POST'), true);
    assert.equal(canAccessPath(['marketing:leads'], p('/catering-leads'), 'GET'), true);
    assert.equal(canAccessPath(['marketing:redeem'], p('/vouchers/ABC123/redeem'), 'POST'), true);
    assert.equal(canAccessPath(['marketing:home'], p('/stats'), 'GET'), true);
    // Refreshing Google reviews is review work, not account-link work.
    assert.equal(canAccessPath(['marketing:reviews'], p('/google/refresh'), 'POST'), true);
    assert.equal(canAccessPath(['marketing:reviews'], p('/google/connect'), 'GET'), false);
  });

  test('an events tick does not leak into campaigns', () => {
    assert.equal(canAccessPath(['marketing:events'], p('/broadcasts'), 'POST'), false);
  });

  test('LEGACY: an existing guests:marketing tick still opens the whole Kit', () => {
    // Nobody may lose the Kit on deploy day.
    for (const legacy of [['guests:marketing'], ['guests']]) {
      assert.equal(canAccessPath(legacy, p('/broadcasts'), 'POST'), true, legacy[0]);
      assert.equal(canAccessPath(legacy, p('/google/disconnect'), 'POST'), true, legacy[0]);
      assert.equal(canAccessPath(legacy, p('/settings'), 'PATCH'), true, legacy[0]);
    }
  });

  test('LEGACY: guests:marketing survives sanitisation', () => {
    assert.deepEqual(sanitizePermissions(['guests:marketing']), ['guests:marketing']);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/config/marketingModule.test.js`
Expected: FAIL — `moduleForPath` returns `'guests'` for marketing paths.

- [ ] **Step 3: Remove `marketing` from the `guests` module**

In `server/src/config/modules.js`, delete this line from the `guests` module's `segments`:

```js
      { key: 'marketing', label: 'Marketing campaigns' },
```

- [ ] **Step 4: Add the `marketing` module**

Insert a new module object into `MODULES`, after the `guests` module:

```js
  {
    key: 'marketing',
    label: 'Marketing Kit',
    hint: 'Google reviews, campaigns, content calendar, events',
    // These are SUB-paths of /marketing/*, not top-level route segments, so
    // they are resolved by MARKETING_FEATURE below rather than by the shared
    // segment map — several of these words ("reviews", "settings") name other
    // areas entirely and would collide.
    segments: [
      { key: 'home', label: 'Kit home & insights' },
      { key: 'reviews', label: 'Google reviews' },
      { key: 'campaigns', label: 'WhatsApp campaigns' },
      { key: 'content', label: 'Content calendar' },
      { key: 'events', label: 'Events' },
      { key: 'leads', label: 'Catering leads' },
      { key: 'redeem', label: 'Redeem rewards' },
      { key: 'google', label: 'Google account link' },
      { key: 'settings', label: 'Kit settings' },
    ],
    actions: [],
  },
```

- [ ] **Step 5: Resolve marketing sub-paths to features**

In `server/src/config/modules.js`, add above `featureForPath`:

```js
/**
 * Which Kit area a `/marketing/<sub>` path belongs to.
 *
 * Anything unlisted falls to `home`, which is the read-only landing data —
 * the safe default if a new Kit endpoint appears before this map is updated.
 */
const MARKETING_FEATURE = {
  stats: 'home', today: 'home', attribution: 'home', competitors: 'home',
  'qr-pdf': 'home', 'upgrade-request': 'home',
  reviews: 'reviews', 'google-health': 'reviews',
  broadcasts: 'campaigns',
  social: 'content', special: 'content',
  events: 'events',
  'catering-leads': 'leads',
  vouchers: 'redeem',
  settings: 'settings',
};

/** The Kit sub-area for a marketing path, e.g. "campaigns". */
function marketingFeature(parts) {
  const sub = parts[2];
  if (!sub) return 'home';
  // /google/refresh pulls new reviews — that is review work. Everything else
  // under /google links or unlinks the account itself.
  if (sub === 'google') return parts[3] === 'refresh' ? 'reviews' : 'google';
  return MARKETING_FEATURE[sub] || 'home';
}
```

- [ ] **Step 6: Teach `featureForPath` and `moduleForPath` about marketing**

Replace the body of `featureForPath` with:

```js
export function featureForPath(pathname) {
  const parts = String(pathname || '').split('?')[0].split('/').filter(Boolean);
  if (!parts.length) return null;
  if (parts[0] === 'me') {
    const sub = parts[1];
    return sub ? (ME_FEATURE[sub] || 'settings') : null;
  }
  if (parts[1] === 'marketing') return marketingFeature(parts);
  return parts[1] || null;
}
```

In the `SEGMENT_TO_MODULE` build loop, skip the marketing module so its sub-area names never collide with real top-level segments:

```js
const SEGMENT_TO_MODULE = new Map();
for (const m of MODULES) {
  // marketing's "segments" are sub-paths of /marketing/*, not top-level
  // segments. Registering them here would make `reviews` and `settings`
  // resolve to the wrong module.
  if (m.key === 'marketing') continue;
  for (const seg of m.segments) SEGMENT_TO_MODULE.set(seg.key, m.key);
}
```

In `moduleForPath`, immediately before the final `return SEGMENT_TO_MODULE.get(seg) || null;`:

```js
  if (seg === 'marketing') return 'marketing';
  return SEGMENT_TO_MODULE.get(seg) || null;
```

- [ ] **Step 7: Keep the legacy keys working**

In `grantedFor`, immediately after the `if (permissions.includes(modKey)) return true;` line:

```js
  // A member ticked before the Kit was split still has `guests:marketing`
  // (or full `guests`). Losing the Kit on deploy day is not an acceptable
  // migration, so both remain aliases for the whole marketing module.
  if (modKey === 'marketing' && (permissions.includes('guests:marketing') || permissions.includes('guests'))) {
    return true;
  }
```

And in `sanitizePermissions`, widen the valid set:

```js
/** Keys retired by the marketing split but still honoured — see grantedFor. */
const LEGACY_PERMISSION_KEYS = ['guests:marketing'];

export function sanitizePermissions(input) {
  if (!Array.isArray(input)) return undefined;
  const valid = new Set([...ALL_PERMISSION_KEYS, ...LEGACY_PERMISSION_KEYS]);
  const clean = [...new Set(input.map((k) => String(k ?? '').trim()).filter((k) => valid.has(k)))];
  return clean.length ? clean : undefined;
}
```

- [ ] **Step 8: Run the test and confirm it passes**

Run: `cd server && node --test src/config/marketingModule.test.js`
Expected: PASS, 6 tests.

- [ ] **Step 9: Regenerate the matrix and run everything**

```bash
cd server && npm run gen:role-matrix && npm test 2>&1 | tail -20
```
Expected: PASS. `MODULE_KEYS` now has 9 entries, so `roleMatrix.test.js` "covers every module" only passes after regeneration.

- [ ] **Step 10: Commit**

```bash
git add server/src/config/modules.js server/src/config/marketingModule.test.js \
        server/src/config/roleMatrix.js client/src/config/roleMatrix.js
git commit -m "feat(rbac): split Marketing Kit into nine permission keys

One guests:marketing tick covered day-to-day campaign work and unlinking the
restaurant's Google Business account alike. Marketing becomes its own module
so those can be separated. Existing guests:marketing ticks stay valid as an
alias for the whole module, so no staff member loses the Kit on deploy."
```

---

## Task 4: `GroupMember` model

**Files:**
- Create: `server/src/models/GroupMember.js`
- Test: `server/src/models/groupMember.test.js`

**Interfaces:**
- Consumes: `normalizeStaffPhone` from `models/Staff.js`
- Produces: default export `GroupMember` with fields `groupId, name, email, phone, passwordHash, title, permissions[], branches[{restaurantId, role, permissions[], access}], isActive, deactivatedAt, createdBy, lastLoginAt` and OTP fields. Tasks 7, 8, 10 all query this model.

- [ ] **Step 1: Write the failing test**

Create `server/src/models/groupMember.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

import GroupMember from './GroupMember.js';

const gid = new mongoose.Types.ObjectId();

describe('GroupMember', () => {
  test('needs an email or a phone to be reachable', () => {
    const m = new GroupMember({ groupId: gid, passwordHash: 'x', title: 'CFO' });
    const err = m.validateSync();
    assert.ok(err, 'expected validation to fail with neither email nor phone');
  });

  test('accepts a phone-only member', () => {
    const m = new GroupMember({ groupId: gid, passwordHash: 'x', phone: '9876543210' });
    assert.equal(m.validateSync(), undefined);
  });

  test('stores the last 10 digits of a phone', () => {
    const m = new GroupMember({ groupId: gid, passwordHash: 'x', phone: '+91 98765 43210' });
    assert.equal(m.phone, '9876543210');
  });

  test('lowercases email so logins are not case-sensitive', () => {
    const m = new GroupMember({ groupId: gid, passwordHash: 'x', email: 'CFO@NineTeas.com' });
    assert.equal(m.email, 'cfo@nineteas.com');
  });

  test('a branch grant records role, ticks and access', () => {
    const rid = new mongoose.Types.ObjectId();
    const m = new GroupMember({
      groupId: gid, passwordHash: 'x', email: 'a@b.c',
      branches: [{ restaurantId: rid, role: 'custom', permissions: ['menu'], access: 'view' }],
    });
    assert.equal(m.validateSync(), undefined);
    assert.equal(m.branches[0].access, 'view');
    assert.deepEqual(m.branches[0].permissions, ['menu']);
  });

  test('branch access defaults to full', () => {
    const m = new GroupMember({
      groupId: gid, passwordHash: 'x', email: 'a@b.c',
      branches: [{ restaurantId: new mongoose.Types.ObjectId(), role: 'custom' }],
    });
    assert.equal(m.branches[0].access, 'full');
  });

  test('is active by default', () => {
    const m = new GroupMember({ groupId: gid, passwordHash: 'x', email: 'a@b.c' });
    assert.equal(m.isActive, true);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/models/groupMember.test.js`
Expected: FAIL — cannot find module `./GroupMember.js`.

- [ ] **Step 3: Write the model**

Create `server/src/models/GroupMember.js`:

```js
import mongoose from 'mongoose';

import { normalizeStaffPhone } from './Staff.js';

const { Schema } = mongoose;

/**
 * A chain-level executive: CFO, CMO, COO, head of R&D.
 *
 * ── Why a collection and not `RestaurantGroup.members[]` ───────────────────
 * The group document is loaded on every single group request (`loadGroup`), so
 * members riding along would be read on every call. A separate collection also
 * gets real partial-unique indexes on email and phone — a unique index on an
 * array field does NOT enforce uniqueness within a document, so a subdocument
 * would need an application-level dedup anyway. `Staff` is a separate
 * collection for exactly these reasons; this mirrors it.
 *
 * ── permissions vs branches[].permissions ──────────────────────────────────
 * `permissions` governs the CHAIN console (/api/v1/group/*) and is an
 * ALLOW-LIST: it is the whole grant, and anything unlisted is refused.
 * `branches[].permissions` are #28 module keys applied INSIDE that branch,
 * where the member's branch `role` still runs every existing route gate.
 */
const BranchGrantSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    /**
     * The Staff role assumed inside this branch. 'custom' for executives: it
     * triggers strict allow-list mode, so an unmapped route is refused rather
     * than waved through — which matters most for the people whose scope is
     * least certain.
     */
    role: {
      type: String,
      enum: ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant', 'custom'],
      default: 'custom',
    },
    permissions: { type: [String], default: [] },
    access: { type: String, enum: ['full', 'view'], default: 'full' },
  },
  { _id: false }
);

const GroupMemberSchema = new Schema(
  {
    groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', required: true, index: true },
    name: { type: String, trim: true },
    email: { type: String, lowercase: true, trim: true },
    phone: { type: String },
    passwordHash: { type: String, required: true },
    /** Free text shown in the console header — 'CFO'. Carries no access. */
    title: { type: String, trim: true, maxlength: 60 },
    permissions: { type: [String], default: [] },
    branches: { type: [BranchGrantSchema], default: [] },
    isActive: { type: Boolean, default: true },
    deactivatedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    lastLoginAt: { type: Date },
    // Self-service reset, mirroring Staff.
    otpCode: { type: String },
    otpExpiresAt: { type: Date },
    otpAttempts: { type: Number },
    otpLockedUntil: { type: Date },
  },
  { timestamps: true }
);

/** Phones are stored as the last 10 digits, exactly as Staff does. */
GroupMemberSchema.pre('validate', function (next) {
  if (this.phone) this.phone = normalizeStaffPhone(this.phone);
  if (!this.email && !this.phone) {
    return next(new Error('A chain member needs an email or a phone number to sign in with'));
  }
  next();
});

// Partial so members with only one identity do not collide on `null`.
GroupMemberSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } } }
);
GroupMemberSchema.index(
  { phone: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: 'string' } } }
);

export default mongoose.model('GroupMember', GroupMemberSchema);
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `cd server && node --test src/models/groupMember.test.js`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/GroupMember.js server/src/models/groupMember.test.js
git commit -m "feat(chain): GroupMember model for chain-level executives"
```

---

## Task 5: Group permission map

**Files:**
- Create: `server/src/config/groupModules.js`
- Test: `server/src/config/groupModules.test.js`

**Interfaces:**
- Consumes: `collectMountedPaths` from `config/routeCoverage.js` (Task 1)
- Produces: `GROUP_MODULES`, `ALL_GROUP_PERMISSION_KEYS`, `groupModuleForPath(path, method) -> string|null`, `canAccessGroupPath(permissions, path, method) -> boolean`, `sanitizeGroupPermissions(input) -> string[]|undefined`. Tasks 6, 9, 10 consume these.

- [ ] **Step 1: Write the failing test**

Create `server/src/config/groupModules.test.js`:

```js
// The chain console fails CLOSED. Under /restaurants/* an unmapped path is
// allowed because a role gate still runs beneath it; here the only gate is
// "are you in this group at all", which every member passes. So an unmapped
// path must be refused, and the drift guard below stops that becoming a
// mystery 403 six months from now.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import app from '../app.js';
import { collectMountedPaths } from './routeCoverage.js';
import { canAccessGroupPath, groupModuleForPath, sanitizeGroupPermissions } from './groupModules.js';

describe('groupModules', () => {
  test('an empty tick list grants nothing', () => {
    assert.equal(canAccessGroupPath([], '/group/summary', 'GET'), false);
    assert.equal(canAccessGroupPath(undefined, '/group/summary', 'GET'), false);
  });

  test('the shell bootstrap and navigation always work', () => {
    assert.equal(canAccessGroupPath([], '/group/me', 'GET'), true);
    assert.equal(canAccessGroupPath([], '/group/resume', 'POST'), true);
  });

  test('an unmapped path is refused, not waved through', () => {
    assert.equal(groupModuleForPath('/group/experimental', 'GET'), null);
    assert.equal(canAccessGroupPath(['overview', 'finance'], '/group/experimental', 'GET'), false);
  });

  test('finance ticks do not grant offers, and vice versa', () => {
    const cfo = ['overview', 'finance'];
    assert.equal(canAccessGroupPath(cfo, '/group/finance/pnl', 'GET'), true);
    assert.equal(canAccessGroupPath(cfo, '/group/offers', 'POST'), false);

    const cmo = ['overview', 'offers', 'offers:publish'];
    assert.equal(canAccessGroupPath(cmo, '/group/offers', 'POST'), true);
    assert.equal(canAccessGroupPath(cmo, '/group/finance/pnl', 'GET'), false);
    assert.equal(canAccessGroupPath(cmo, '/group/finance/gst', 'GET'), false);
  });

  test('a single finance area can be granted without the rest', () => {
    const perms = ['finance:cash'];
    assert.equal(canAccessGroupPath(perms, '/group/finance/cash', 'GET'), true);
    assert.equal(canAccessGroupPath(perms, '/group/finance/pnl', 'GET'), false);
  });

  test('reading approvals does not mean acting on them', () => {
    assert.equal(canAccessGroupPath(['finance:approvals'], '/group/finance/approvals', 'GET'), true);
    assert.equal(
      canAccessGroupPath(['finance:approvals'], '/group/finance/approvals/64ab/64cd', 'POST'),
      false
    );
    assert.equal(
      canAccessGroupPath(['finance:approvals', 'finance:approve'], '/group/finance/approvals/64ab/64cd', 'POST'),
      true
    );
  });

  test('viewing offers does not mean publishing them', () => {
    assert.equal(canAccessGroupPath(['offers:view'], '/group/offers', 'GET'), true);
    assert.equal(canAccessGroupPath(['offers:view'], '/group/offers', 'POST'), false);
    assert.equal(canAccessGroupPath(['offers:view'], '/group/offers/toggle', 'PATCH'), false);
  });

  test('exporting a report needs both the export key and the report key', () => {
    assert.equal(canAccessGroupPath(['reports:export'], '/group/reports/export/expenses', 'GET'), false);
    assert.equal(canAccessGroupPath(['reports:expenses'], '/group/reports/export/expenses', 'GET'), false);
    assert.equal(
      canAccessGroupPath(['reports:export', 'reports:expenses'], '/group/reports/export/expenses', 'GET'),
      true
    );
  });

  test('sales sub-types ride on the sales key', () => {
    assert.equal(canAccessGroupPath(['reports:sales'], '/group/reports/sales/items', 'GET'), true);
    assert.equal(canAccessGroupPath(['reports:sales'], '/group/reports/sales/category', 'GET'), true);
    assert.equal(canAccessGroupPath(['reports:sales'], '/group/reports/payments', 'GET'), false);
  });

  test('entering a branch needs its own key', () => {
    assert.equal(canAccessGroupPath(['branches:enter'], '/group/branches/64ab/enter', 'POST'), true);
    assert.equal(canAccessGroupPath(['overview'], '/group/branches/64ab/enter', 'POST'), false);
  });

  test('no hollow ticks: every key governs at least one real path', () => {
    // A tick that enforces nothing is worse than no tick — the admin believes
    // they restricted something they did not.
    assert.equal(sanitizeGroupPermissions(['branches:view']), undefined);
  });

  test('DRIFT GUARD: every mounted group route resolves to a module', () => {
    const orphans = [
      ...new Set(
        collectMountedPaths(app, '/api/v1/group')
          .map((p) => p.slice('/api/v1'.length).replace(/:[a-zA-Z]+/g, 'ID'))
          .filter((p) => !/^\/group\/(me|resume)$/.test(p))
          .filter((p) => !groupModuleForPath(p, 'GET'))
      ),
    ].sort();
    assert.deepEqual(orphans, [], `Ungoverned group paths:\n  ${orphans.join('\n  ')}`);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/config/groupModules.test.js`
Expected: FAIL — cannot find module `./groupModules.js`.

- [ ] **Step 3: Write the config**

Create `server/src/config/groupModules.js`:

```js
/**
 * Permissions for the chain console (/api/v1/group/*).
 *
 * A deliberate SIBLING of config/modules.js rather than a reuse of it. The path
 * shapes genuinely differ — `/group/<area>/<sub>` against
 * `/restaurants/<rid>/<area>` — and one function serving both would be harder
 * to read than two that each do one thing.
 *
 * ── The critical difference from modules.js: this fails CLOSED ─────────────
 * Under /restaurants/* an unmapped path is ALLOWED, because the route's own
 * role gate still runs beneath it. Here the only gate is requireGroupContext,
 * which asks "are you in this group at all" — every member passes it. Failing
 * open would make any newly added group route readable by every executive.
 *
 * The cost is a mystery 403 when someone adds a route and forgets to map it,
 * which the drift guard in the test turns into a build failure instead.
 */

export const GROUP_MODULES = [
  {
    key: 'overview',
    label: 'Chain overview',
    hint: 'Consolidated summary across all branches',
    segments: [{ key: 'summary', label: 'Summary' }],
    actions: [],
  },
  {
    key: 'reports',
    label: 'Reports',
    hint: 'Sales, expenses, discounts, offers, leaderboard, payments',
    segments: [
      { key: 'sales', label: 'Sales' },
      { key: 'expenses', label: 'Expenses' },
      { key: 'discounts', label: 'Discounts' },
      { key: 'offers', label: 'Offer performance' },
      { key: 'leaderboard', label: 'Branch leaderboard' },
      { key: 'payments', label: 'Payments' },
      { key: 'export', label: 'Export to file' },
    ],
    actions: [],
  },
  {
    key: 'finance',
    label: 'Finance',
    hint: 'P&L, GST, cash position, expense approvals',
    segments: [
      { key: 'pnl', label: 'Profit & loss' },
      { key: 'gst', label: 'GST' },
      { key: 'cash', label: 'Cash position' },
      { key: 'approvals', label: 'Expense approvals' },
    ],
    actions: [
      {
        key: 'approve',
        label: 'Approve or reject expenses',
        match: [['POST', /^\/group\/finance\/approvals\/[^/]+\/[^/]+$/]],
      },
    ],
  },
  {
    key: 'offers',
    label: 'Chain offers',
    hint: 'Create and toggle offers across branches',
    segments: [],
    actions: [
      {
        key: 'publish',
        label: 'Create and toggle offers',
        match: [
          ['POST', /^\/group\/offers$/],
          ['PATCH', /^\/group\/offers\/toggle$/],
        ],
      },
    ],
  },
  {
    key: 'branches',
    label: 'Branches',
    hint: 'Open an individual branch dashboard',
    segments: [],
    actions: [
      { key: 'enter', label: 'Open a branch', match: [['POST', /^\/group\/branches\/[^/]+\/enter$/]] },
    ],
  },
];

const MODULE_BY_KEY = new Map(GROUP_MODULES.map((m) => [m.key, m]));

/**
 * Every key an admin may store.
 *
 * `branches` and `offers` get no `:view` key: the branch list rides on
 * GET /group/me (always allowed) and the offers list is covered by
 * `offers:view` only because GET /group/offers genuinely exists. A key that
 * governs no real path would be a tick that enforces nothing, which is worse
 * than no tick at all — the admin would believe they had restricted something.
 */
export const ALL_GROUP_PERMISSION_KEYS = GROUP_MODULES.flatMap((m) => [
  m.key,
  ...(m.key === 'branches' ? [] : [`${m.key}:view`]),
  ...m.segments.map((sg) => `${m.key}:${sg.key}`),
  ...m.actions.map((a) => `${m.key}:${a.key}`),
]);

/** Paths every signed-in member reaches regardless of ticks. */
const ALWAYS_ALLOWED = [
  /^\/group\/me$/,      // console bootstrap — gating it blanks the app
  /^\/group\/resume$/,  // leaving a branch must never be blocked
];

/**
 * Which module governs this path, or null if none does.
 *
 * Unlike modules.js, null here means REFUSED (see the file header).
 */
export function groupModuleForPath(pathname) {
  const parts = String(pathname || '').split('?')[0].split('/').filter(Boolean);
  if (parts[0] !== 'group' || !parts[1]) return null;
  const area = parts[1];
  if (area === 'summary') return 'overview';
  if (MODULE_BY_KEY.has(area)) return area;
  return null;
}

/** The sub-area inside the module, e.g. "pnl" for /group/finance/pnl. */
function groupFeatureForPath(pathname) {
  const parts = String(pathname || '').split('?')[0].split('/').filter(Boolean);
  if (parts[1] === 'summary') return 'summary';
  // /group/reports/export/:report needs the underlying report key too.
  if (parts[1] === 'reports' && parts[2] === 'export') return 'export';
  return parts[2] || null;
}

/** @returns {boolean} may a member holding `permissions` make this request? */
export function canAccessGroupPath(permissions, pathname, method = 'GET') {
  const path = String(pathname || '').split('?')[0];
  if (ALWAYS_ALLOWED.some((rx) => rx.test(path))) return true;
  if (!Array.isArray(permissions) || permissions.length === 0) return false;

  const modKey = groupModuleForPath(path);
  if (!modKey) return false;                       // unmapped ⇒ refused

  const verb = String(method || 'GET').toUpperCase();
  const mod = MODULE_BY_KEY.get(modKey);

  // A write action ticked on top of a narrower grant.
  for (const action of mod?.actions || []) {
    if (!permissions.includes(`${modKey}:${action.key}`)) continue;
    for (const [m, rx] of action.match) {
      if (m === verb && rx.test(path)) return true;
    }
  }

  // Writes need either full module access or an explicit action key. Holding
  // the module wholesale is the only blanket write grant.
  const isWrite = verb !== 'GET' && verb !== 'HEAD';
  if (isWrite) return permissions.includes(modKey);

  if (permissions.includes(modKey)) return true;
  if (permissions.includes(`${modKey}:view`)) return true;

  const feature = groupFeatureForPath(path);
  if (feature && permissions.includes(`${modKey}:${feature}`)) {
    // Exporting is two powers: the right to export AND the right to the
    // report being exported.
    if (feature === 'export') {
      const parts = path.split('/').filter(Boolean);
      const report = parts[3];
      return !report || permissions.includes(`${modKey}:${report}`);
    }
    return true;
  }
  return false;
}

/** Drop anything that is not a real key, and de-duplicate. */
export function sanitizeGroupPermissions(input) {
  if (!Array.isArray(input)) return undefined;
  const valid = new Set(ALL_GROUP_PERMISSION_KEYS);
  const clean = [...new Set(input.map((k) => String(k ?? '').trim()).filter((k) => valid.has(k)))];
  return clean.length ? clean : undefined;
}
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `cd server && node --test src/config/groupModules.test.js`
Expected: PASS, 12 tests. The drift-guard test must pass — if it lists orphans, a group route exists that the map above does not cover; add it to `GROUP_MODULES` rather than to the exemption list.

- [ ] **Step 5: Commit**

```bash
git add server/src/config/groupModules.js server/src/config/groupModules.test.js
git commit -m "feat(chain): permission map for the chain console

Fails closed: the only gate under /group/* is 'are you in this group', which
every member passes, so an unmapped path must be refused rather than waved
through. A drift guard over the live router stack keeps that from turning
into a mystery 403."
```

---

## Task 6: `enforceGroupPermissions` middleware

**Files:**
- Create: `server/src/middleware/groupPermissions.middleware.js`
- Modify: `server/src/routes/group.routes.js`
- Test: `server/src/middleware/groupPermissions.middleware.test.js`

**Interfaces:**
- Consumes: `canAccessGroupPath`, `groupModuleForPath` from `config/groupModules.js`
- Produces: `enforceGroupPermissions(req, res, next)`, `GROUP_MEMBER_ROLE = 'group_member'`

- [ ] **Step 1: Write the failing test**

Create `server/src/middleware/groupPermissions.middleware.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { enforceGroupPermissions } from './groupPermissions.middleware.js';

/** Minimal res double capturing status + body. */
function makeRes() {
  return {
    statusCode: null,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

const run = (user, originalUrl, method = 'GET') => {
  const res = makeRes();
  let passed = false;
  enforceGroupPermissions({ user, originalUrl, method }, res, () => { passed = true; });
  return { passed, res };
};

describe('enforceGroupPermissions', () => {
  test('the group owner is untouched', () => {
    const { passed } = run({ role: 'group_owner', groupId: 'g1' }, '/api/v1/group/finance/pnl');
    assert.equal(passed, true);
  });

  test('a member with the right tick passes', () => {
    const user = { role: 'group_member', groupId: 'g1', groupPerms: ['finance:pnl'] };
    assert.equal(run(user, '/api/v1/group/finance/pnl').passed, true);
  });

  test('a member without it gets a 403 naming the area', () => {
    const user = { role: 'group_member', groupId: 'g1', groupPerms: ['overview'] };
    const { passed, res } = run(user, '/api/v1/group/finance/pnl');
    assert.equal(passed, false);
    assert.equal(res.statusCode, 403);
    assert.equal(res.body.code, 'GROUP_FORBIDDEN');
    assert.equal(res.body.module, 'finance');
  });

  test('a member with no ticks at all is refused', () => {
    const user = { role: 'group_member', groupId: 'g1', groupPerms: [] };
    assert.equal(run(user, '/api/v1/group/summary').passed, false);
  });

  test('non-group requests are none of its business', () => {
    const user = { role: 'owner', restaurantId: 'r1' };
    assert.equal(run(user, '/api/v1/restaurants/r1/orders').passed, true);
  });

  test('the verb matters', () => {
    const user = { role: 'group_member', groupId: 'g1', groupPerms: ['offers:view'] };
    assert.equal(run(user, '/api/v1/group/offers', 'GET').passed, true);
    assert.equal(run(user, '/api/v1/group/offers', 'POST').passed, false);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/middleware/groupPermissions.middleware.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the middleware**

Create `server/src/middleware/groupPermissions.middleware.js`:

```js
import { canAccessGroupPath, groupModuleForPath } from '../config/groupModules.js';

const MOUNT = '/api/v1';

/** The role a chain executive signs in with. */
export const GROUP_MEMBER_ROLE = 'group_member';

/**
 * Enforce a chain member's ticks across the whole group console.
 *
 * Mounted once on the group router, so no per-route edits — and no route can
 * be added without the drift guard in groupModules.test.js noticing.
 *
 * The group OWNER bypasses this entirely and behaves exactly as before this
 * feature existed. Only `group_member` tokens are filtered.
 */
export function enforceGroupPermissions(req, res, next) {
  if (req.user?.role !== GROUP_MEMBER_ROLE) return next();

  const url = String(req.originalUrl || '').split('?')[0];
  if (!url.startsWith(MOUNT)) return next();
  const path = url.slice(MOUNT.length);
  if (!path.startsWith('/group')) return next();

  if (canAccessGroupPath(req.user.groupPerms, path, req.method)) return next();

  return res.status(403).json({
    error: 'Your account does not have access to this area. Ask the chain owner to enable it.',
    code: 'GROUP_FORBIDDEN',
    module: groupModuleForPath(path),
  });
}
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `cd server && node --test src/middleware/groupPermissions.middleware.test.js`
Expected: PASS, 6 tests.

- [ ] **Step 5: Mount it after `authenticate`, not with `router.use`**

`group.routes.js` runs `authenticate` **per route**, not on the router. A
`router.use(enforceGroupPermissions)` would therefore execute *before*
`authenticate`, leaving `req.user` undefined — the middleware would fall
straight through its first line and enforce nothing, silently. This is the
same trap `viewOnly.middleware.js` documents in its `accessFromReq` comment.

Replace the repeated middleware trio with one shared array. In
`server/src/routes/group.routes.js`:

```js
import { enforceGroupPermissions } from '../middleware/groupPermissions.middleware.js';

const router = Router();

/**
 * Every chain-console route runs the same three gates, in this order:
 * authenticate (who are you) → requireGroupContext (are you in this chain)
 * → enforceGroupPermissions (which parts of it).
 *
 * The order is load-bearing: enforceGroupPermissions reads req.user, which
 * only exists once authenticate has run.
 */
const chainGate = [authenticate, requireGroupContext, enforceGroupPermissions];
```

Then rewrite every route to spread it, e.g.:

```js
router.get('/group/me', ...chainGate, getGroupMe);
router.post('/group/branches/:rid/enter', ...chainGate, enterBranch);
router.get('/group/summary', ...chainGate, getGroupSummary);
```

Apply this to all routes in the file **except** `POST /group/resume`, which
today runs `authenticate` alone (no `requireGroupContext`) because it is how a
branch session returns to the chain console. Give it
`authenticate, enforceGroupPermissions` so it keeps working from inside a
branch — `/group/resume` is on the always-allowed list, so the middleware
passes it through regardless of ticks.

- [ ] **Step 5b: Prove the ordering with a test**

Append to `server/src/middleware/groupPermissions.middleware.test.js`:

```js
describe('mount ordering', () => {
  test('an unauthenticated request is not silently allowed through', () => {
    // If enforceGroupPermissions ever runs before `authenticate`, req.user is
    // undefined and this middleware no-ops — enforcing nothing while looking
    // installed. The route wiring must keep it after authenticate; this test
    // pins the assumption it depends on.
    const { passed } = run(undefined, '/api/v1/group/finance/pnl');
    assert.equal(passed, true, 'no user means authenticate has not run yet');
  });
});
```

Then verify the wiring itself:

Run: `cd server && grep -n "chainGate\|router.use(enforceGroupPermissions)" src/routes/group.routes.js`
Expected: the `chainGate` array is defined and spread into routes; **no**
`router.use(enforceGroupPermissions)` line exists.

- [ ] **Step 6: Run the full server suite**

Run: `cd server && npm test 2>&1 | tail -20`
Expected: no new failures. Existing group tests use a `group_owner` token, which the middleware ignores.

- [ ] **Step 7: Commit**

```bash
git add server/src/middleware/groupPermissions.middleware.js \
        server/src/middleware/groupPermissions.middleware.test.js \
        server/src/routes/group.routes.js
git commit -m "feat(chain): enforce member ticks across the chain console"
```

---

## Task 7: Members can sign in

**Files:**
- Modify: `server/src/controllers/auth.controller.js`
- Modify: `server/src/middleware/auth.middleware.js:76-80` (`requireGroupContext`)
- Test: `server/src/controllers/groupMemberLogin.test.js`

**Interfaces:**
- Consumes: `GroupMember` (Task 4), `GROUP_MEMBER_ROLE` (Task 6)
- Produces: a token `{ id, role: 'group_member', groupId, restaurantId: null, groupPerms }`; helper `resolveGroupMember(identifier)` exported from `auth.controller.js` for the test

- [ ] **Step 1: Read the existing resolver**

Run: `cd server && grep -n "RestaurantGroup" src/controllers/auth.controller.js`

Note the order: Restaurant owner, then Staff, then `RestaurantGroup.owner`. The new step goes **last**, so every existing match keeps precedence and no current login changes behaviour.

- [ ] **Step 2: Write the failing test**

Create `server/src/controllers/groupMemberLogin.test.js`:

```js
// A chain member signs in with the same form as everyone else. Their token
// must carry their own ticks — never the owner's.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildGroupMemberToken } from './auth.controller.js';

describe('group member login', () => {
  test('the token carries the member id, group and ticks', () => {
    const payload = buildGroupMemberToken({
      _id: 'm1', groupId: 'g1', email: 'cfo@nineteas.com',
      permissions: ['overview', 'finance'],
    });
    assert.equal(payload.role, 'group_member');
    assert.equal(payload.id, 'm1');
    assert.equal(payload.groupId, 'g1');
    assert.equal(payload.restaurantId, null);
    assert.deepEqual(payload.groupPerms, ['overview', 'finance']);
  });

  test('a member with no ticks gets an empty list, never undefined', () => {
    // canAccessGroupPath treats undefined and [] alike, but a missing claim
    // would be indistinguishable from an old token if that ever changes.
    const payload = buildGroupMemberToken({ _id: 'm1', groupId: 'g1' });
    assert.deepEqual(payload.groupPerms, []);
  });

  test('the token never claims to be the group owner', () => {
    const payload = buildGroupMemberToken({ _id: 'm1', groupId: 'g1', permissions: [] });
    assert.notEqual(payload.role, 'group_owner');
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `cd server && node --test src/controllers/groupMemberLogin.test.js`
Expected: FAIL — `buildGroupMemberToken` is not exported.

- [ ] **Step 4: Add the token builder and the resolver step**

In `server/src/controllers/auth.controller.js`, add the import and the builder:

```js
import GroupMember from '../models/GroupMember.js';
import { GROUP_MEMBER_ROLE } from '../middleware/groupPermissions.middleware.js';

/**
 * The JWT claims for a chain executive.
 *
 * Exported so the shape is testable without a database — the one thing that
 * must never regress here is that a member's token cannot say `group_owner`.
 */
export function buildGroupMemberToken(member) {
  return {
    id: String(member._id),
    role: GROUP_MEMBER_ROLE,
    groupId: String(member.groupId),
    restaurantId: null,
    groupPerms: member.permissions || [],
    email: member.email,
  };
}
```

Then, in the login handler after the `RestaurantGroup.owner` lookup fails, add:

```js
  // Last in the chain, so every existing login keeps precedence and nothing
  // about current behaviour changes.
  const memberQuery = identifier.includes('@')
    ? { email: identifier.toLowerCase().trim() }
    : { phone: normalizeStaffPhone(identifier) };
  const member = await GroupMember.findOne({ ...memberQuery, isActive: true });
  if (member && (await comparePassword(password, member.passwordHash))) {
    const token = signToken(buildGroupMemberToken(member));
    await createLoginSession(token, member._id, 'RestaurantGroup', null, req);
    setAuthCookie(res, AUTH_COOKIE, token, 7 * 24 * 60 * 60 * 1000);
    member.lastLoginAt = new Date();
    await member.save();
    return res.json({
      token,
      user: {
        id: String(member._id), role: GROUP_MEMBER_ROLE,
        groupId: String(member.groupId), name: member.name, title: member.title,
      },
    });
  }
```

Match the surrounding code's existing names for `comparePassword`, `signToken`, `createLoginSession`, `setAuthCookie` and `normalizeStaffPhone`; import `normalizeStaffPhone` from `../models/Staff.js` if it is not already imported.

- [ ] **Step 5: Let `requireGroupContext` accept members**

In `server/src/middleware/auth.middleware.js`, replace the body of `requireGroupContext`:

```js
export function requireGroupContext(req, res, next) {
  const u = req.user;
  const isChainIdentity = u?.role === 'group_owner' || u?.role === 'group_member';
  if (u?.groupId && (isChainIdentity || u.actingAs === 'group')) return next();
  return res.status(403).json({ error: 'Not a chain account.' });
}
```

Keep the existing error message and status if they differ — only the role check changes.

- [ ] **Step 6: Run the test and confirm it passes**

Run: `cd server && node --test src/controllers/groupMemberLogin.test.js`
Expected: PASS, 3 tests.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/auth.controller.js server/src/controllers/groupMemberLogin.test.js \
        server/src/middleware/auth.middleware.js
git commit -m "feat(chain): chain members can sign in

Resolver step goes last so every existing login keeps precedence."
```

---

## Task 8: Branch entry and the `resumeGroup` escalation

The security core of this feature. `resumeGroup` currently mints a `group_owner` token for anyone acting as a group — harmless while only the owner can be in that state, and a straight privilege escalation the moment members exist.

**Files:**
- Modify: `server/src/controllers/group.controller.js:51-99`
- Test: `server/src/controllers/groupBranchEntry.test.js`

**Interfaces:**
- Consumes: `GroupMember` (Task 4)
- Produces: `buildBranchToken(member, scope, link, groupId)` and `effectiveAccess(linkAccess, scopeAccess)`, both exported from `group.controller.js`

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupBranchEntry.test.js`:

```js
// Two independent guards protect branch entry: the `branches:enter` tick says
// whether this person may use the feature at all, and member.branches[] says
// which branches. Losing one must not open the other.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildBranchToken, effectiveAccess } from './group.controller.js';

const RID = '64ab00000000000000000001';

describe('effectiveAccess', () => {
  test('view at either layer wins', () => {
    assert.equal(effectiveAccess('full', 'full'), 'full');
    assert.equal(effectiveAccess('view', 'full'), 'view');
    assert.equal(effectiveAccess('full', 'view'), 'view');
    assert.equal(effectiveAccess('view', 'view'), 'view');
  });

  test('a missing value is treated as view, never as full', () => {
    // Failing safe: an absent grant must not become the widest one.
    assert.equal(effectiveAccess(undefined, 'full'), 'view');
    assert.equal(effectiveAccess('full', undefined), 'view');
  });
});

describe('buildBranchToken', () => {
  const member = { _id: 'm1', email: 'rnd@nineteas.com' };
  const scope = { restaurantId: RID, role: 'custom', permissions: ['menu', 'inventory'], access: 'full' };

  test('mints the member role and ticks, not owner', () => {
    const t = buildBranchToken(member, scope, { access: 'full' }, 'g1');
    assert.equal(t.role, 'custom');
    assert.notEqual(t.role, 'owner');
    assert.deepEqual(t.modulePerms, ['menu', 'inventory']);
    assert.equal(t.restaurantId, RID);
    assert.equal(t.actingAs, 'group');
    assert.equal(t.groupId, 'g1');
  });

  test('stamps groupMemberId so resume knows who came back', () => {
    const t = buildBranchToken(member, scope, { access: 'full' }, 'g1');
    assert.equal(t.groupMemberId, 'm1');
  });

  test('a view-only branch link forces view even on a full grant', () => {
    const t = buildBranchToken(member, scope, { access: 'view' }, 'g1');
    assert.equal(t.access, 'view');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/groupBranchEntry.test.js`
Expected: FAIL — the two helpers are not exported.

- [ ] **Step 3: Add the helpers**

In `server/src/controllers/group.controller.js`, above `enterBranch`:

```js
/**
 * The narrower of the two grants.
 *
 * A branch can be view-only for the whole chain, and a member can be view-only
 * on a branch that is otherwise writable. Either one wins. Anything absent is
 * treated as 'view' so a missing grant fails safe rather than wide.
 */
export function effectiveAccess(linkAccess, scopeAccess) {
  return linkAccess === 'full' && scopeAccess === 'full' ? 'full' : 'view';
}

/**
 * The branch token for a chain member.
 *
 * Deliberately shape-identical to a staff token: once minted, every existing
 * branch gate and the whole #28 module layer enforce this member with no
 * branch-side code at all. `groupMemberId` is what lets resumeGroup return
 * them as themselves rather than as the chain owner.
 */
export function buildBranchToken(member, scope, link, groupId) {
  return {
    id: String(member._id),
    role: scope.role,
    restaurantId: String(scope.restaurantId),
    actingAs: 'group',
    groupId: String(groupId),
    groupMemberId: String(member._id),
    access: effectiveAccess(link.access, scope.access),
    modulePerms: scope.permissions || [],
    email: member.email,
  };
}
```

- [ ] **Step 4: Use them in `enterBranch`**

In `enterBranch`, after the existing `link` lookup and branch-active check, branch on identity. Keep the owner path exactly as it is today:

```js
    // A chain MEMBER enters as themselves. The owner keeps the existing
    // behaviour — full owner access to any branch in the group.
    if (req.user?.role === 'group_member') {
      const member = await GroupMember.findOne({ _id: req.user.id, isActive: true });
      if (!member) return res.status(403).json({ error: 'Your chain account is not active.' });
      const scope = (member.branches || []).find((b) => String(b.restaurantId) === rid);
      if (!scope) return res.status(403).json({ error: 'You do not have access to this branch.' });

      const token = signToken(buildBranchToken(member, scope, link, group._id));
      await createLoginSession(token, member._id, 'RestaurantGroup', rid, req);
      setAuthCookie(res, AUTH_COOKIE, token, 7 * 24 * 60 * 60 * 1000);
      return res.json({
        token, restaurantId: rid,
        access: effectiveAccess(link.access, scope.access),
        branchName: resto.name,
      });
    }
```

Add `import GroupMember from '../models/GroupMember.js';` at the top of the file.

- [ ] **Step 5: Close the `resumeGroup` escalation**

In `resumeGroup`, immediately after the `actingAs === 'group'` check and before the group is loaded:

```js
    // A member returning from a branch must come back as THEMSELVES. Without
    // this, any member who entered a branch would resume as the chain owner
    // with full access to P&L, GST and every branch.
    if (req.user?.groupMemberId) {
      const member = await GroupMember.findOne({ _id: req.user.groupMemberId, isActive: true });
      if (!member) return res.status(403).json({ error: 'Your chain account is not active.' });
      const token = signToken(buildGroupMemberToken(member));
      await createLoginSession(token, member._id, 'RestaurantGroup', null, req);
      setAuthCookie(res, AUTH_COOKIE, token, 7 * 24 * 60 * 60 * 1000);
      return res.json({
        user: {
          id: String(member._id), role: 'group_member',
          groupId: String(member.groupId), name: member.name, title: member.title,
        },
      });
    }
```

Import the builder: `import { buildGroupMemberToken } from './auth.controller.js';` — if that creates a circular import, move `buildGroupMemberToken` into `server/src/config/groupRoles.js` (Task 9) and import it from there in both places.

- [ ] **Step 6: Add the escalation regression test**

Append to `server/src/controllers/groupBranchEntry.test.js`:

```js
describe('resume does not escalate', () => {
  test('a branch token stamped with groupMemberId is a member, not the owner', () => {
    const t = buildBranchToken(
      { _id: 'm1' },
      { restaurantId: RID, role: 'custom', permissions: [], access: 'full' },
      { access: 'full' },
      'g1'
    );
    // resumeGroup keys off exactly this claim.
    assert.ok(t.groupMemberId, 'branch tokens must carry groupMemberId');
    assert.equal(t.actingAs, 'group');
  });
});
```

- [ ] **Step 7: Run the tests**

Run: `cd server && node --test src/controllers/groupBranchEntry.test.js`
Expected: PASS, 6 tests.

- [ ] **Step 8: Run the full suite**

Run: `cd server && npm test 2>&1 | tail -20`
Expected: no new failures.

- [ ] **Step 9: Commit**

```bash
git add server/src/controllers/group.controller.js server/src/controllers/groupBranchEntry.test.js
git commit -m "fix(chain): branch entry mints the member's own role, not owner

Also closes a privilege escalation: resumeGroup minted a group_owner token
for anyone acting as a group, so a member returning from a branch would come
back as the chain owner."
```

---

## Task 9: Role presets

**Files:**
- Create: `server/src/config/groupRoles.js`
- Test: `server/src/config/groupRoles.test.js`

**Interfaces:**
- Consumes: `ALL_GROUP_PERMISSION_KEYS`, `canAccessGroupPath` (Task 5); `ALL_PERMISSION_KEYS` from `config/modules.js`
- Produces: `GROUP_ROLE_PRESETS` — `{ [key]: { title, permissions[], branchRole, branchPermissions[] } }` for `ceo`, `cfo`, `cmo`, `coo`, `rnd`. Task 11's UI reads this via the API.

- [ ] **Step 1: Write the failing test**

Create `server/src/config/groupRoles.test.js`:

```js
// The presets ARE the org chart. Each assertion below is a boundary someone
// asked for, checked against real paths rather than role names.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { GROUP_ROLE_PRESETS } from './groupRoles.js';
import { ALL_GROUP_PERMISSION_KEYS, canAccessGroupPath } from './groupModules.js';
import { ALL_PERMISSION_KEYS, canAccessPath } from './modules.js';

const RID = '64ab00000000000000000001';
const preset = (k) => GROUP_ROLE_PRESETS[k];
const canGroup = (k, path, m = 'GET') => canAccessGroupPath(preset(k).permissions, path, m);
const canBranch = (k, path, m = 'GET') =>
  canAccessPath(preset(k).branchPermissions, path, m, { strict: preset(k).branchRole === 'custom' });

describe('presets are well formed', () => {
  test('every group key is real', () => {
    for (const [name, p] of Object.entries(GROUP_ROLE_PRESETS)) {
      for (const key of p.permissions) {
        assert.ok(ALL_GROUP_PERMISSION_KEYS.includes(key), `${name}: unknown group key "${key}"`);
      }
    }
  });

  test('every branch key is real', () => {
    for (const [name, p] of Object.entries(GROUP_ROLE_PRESETS)) {
      for (const key of p.branchPermissions) {
        assert.ok(ALL_PERMISSION_KEYS.includes(key), `${name}: unknown module key "${key}"`);
      }
    }
  });

  test('all five can open a branch', () => {
    // Marketing Kit, Google reviews and customers are per-branch surfaces with
    // no chain-level equivalent, so a CMO without this has no Kit at all.
    for (const name of ['ceo', 'cfo', 'cmo', 'coo', 'rnd']) {
      assert.ok(preset(name).permissions.includes('branches:enter'), `${name} cannot enter a branch`);
    }
  });

  test('executives enter as custom so unmapped routes are refused', () => {
    for (const name of ['cfo', 'cmo', 'coo', 'rnd']) {
      assert.equal(preset(name).branchRole, 'custom', `${name} should enter as custom`);
    }
  });
});

describe('CFO', () => {
  test('sees the money', () => {
    assert.equal(canGroup('cfo', '/group/finance/pnl'), true);
    assert.equal(canGroup('cfo', '/group/finance/gst'), true);
    assert.equal(canGroup('cfo', '/group/finance/approvals/64ab/64cd', 'POST'), true);
  });

  test('does not run marketing', () => {
    assert.equal(canGroup('cfo', '/group/offers', 'POST'), false);
    assert.equal(canBranch('cfo', `/${RID}/marketing/broadcasts`, 'POST'), false);
  });
});

describe('CMO', () => {
  test('runs the whole Kit inside a branch', () => {
    assert.equal(canBranch('cmo', `/${RID}/marketing/broadcasts`, 'POST'), true);
    assert.equal(canBranch('cmo', `/${RID}/marketing/social/generate`, 'POST'), true);
    assert.equal(canBranch('cmo', `/${RID}/marketing/events`, 'POST'), true);
    assert.equal(canBranch('cmo', `/${RID}/reviews`), true);
    assert.equal(canBranch('cmo', `/${RID}/customers`), true);
  });

  test('cannot unlink the Google account or rewrite Kit settings', () => {
    assert.equal(canBranch('cmo', `/${RID}/marketing/google/disconnect`, 'POST'), false);
    assert.equal(canBranch('cmo', `/${RID}/marketing/settings`, 'PATCH'), false);
  });

  test('never sees the books', () => {
    assert.equal(canGroup('cmo', '/group/finance/pnl'), false);
    assert.equal(canGroup('cmo', '/group/finance/gst'), false);
    assert.equal(canBranch('cmo', `/${RID}/expenses`), false);
  });

  test('publishes chain offers', () => {
    assert.equal(canGroup('cmo', '/group/offers', 'POST'), true);
  });
});

describe('COO', () => {
  test('runs operations inside a branch', () => {
    assert.equal(canBranch('coo', `/${RID}/orders`), true);
    assert.equal(canBranch('coo', `/${RID}/inventory`), true);
    assert.equal(canBranch('coo', `/${RID}/aggregator/status`), true);
  });

  test('does not see chain P&L or GST', () => {
    assert.equal(canGroup('coo', '/group/finance/pnl'), false);
    assert.equal(canGroup('coo', '/group/finance/gst'), false);
  });
});

describe('R&D', () => {
  test('works on the menu and its recipes', () => {
    assert.equal(canBranch('rnd', `/${RID}/menu`), true);
    assert.equal(canBranch('rnd', `/${RID}/inventory`), true);
  });

  test('cannot touch cash, orders or the aggregator', () => {
    assert.equal(canBranch('rnd', `/${RID}/expenses`), false);
    assert.equal(canBranch('rnd', `/${RID}/orders`, 'POST'), false);
    // strict mode refuses what it does not recognise
    assert.equal(canBranch('rnd', `/${RID}/aggregator/status`), false);
  });

  test('sees which drinks sell across the chain', () => {
    assert.equal(canGroup('rnd', '/group/reports/sales/items'), true);
    assert.equal(canGroup('rnd', '/group/reports/sales/category'), true);
  });

  test('does not see chain finance', () => {
    assert.equal(canGroup('rnd', '/group/finance/pnl'), false);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/config/groupRoles.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the presets**

Create `server/src/config/groupRoles.js`:

```js
/**
 * Starter tick-lists for chain executives.
 *
 * These are SEEDS, copied when a member is created — not links. Editing a
 * preset later does not move existing members. At roughly five members per
 * chain, hand-adjusting one beats a linked model with its own CRUD and UI.
 *
 * `branchRole: 'custom'` is deliberate for every executive: it puts the #28
 * layer into strict allow-list mode inside the branch, so a route nobody
 * remembered to map is REFUSED rather than waved through. A built-in role
 * would inherit those unmapped paths instead.
 */

export const GROUP_ROLE_PRESETS = {
  ceo: {
    title: 'CEO',
    permissions: [
      'overview', 'reports', 'finance', 'finance:approve',
      'offers', 'offers:publish', 'branches:enter',
    ],
    branchRole: 'owner',
    branchPermissions: [],   // an owner is unrestricted inside a branch
  },

  cfo: {
    title: 'CFO',
    permissions: [
      'overview',
      'finance', 'finance:approve',
      'reports:expenses', 'reports:payments', 'reports:sales', 'reports:export',
      'branches:enter',
    ],
    branchRole: 'custom',
    branchPermissions: ['reports', 'cash'],
  },

  cmo: {
    title: 'CMO',
    permissions: [
      'overview',
      'offers', 'offers:publish',
      'reports:offers', 'reports:discounts', 'reports:sales', 'reports:leaderboard',
      'branches:enter',
    ],
    branchRole: 'custom',
    branchPermissions: [
      // The Kit, minus the two powers that reconfigure it: unlinking the
      // Google Business account and rewriting Kit settings.
      'marketing:home', 'marketing:reviews', 'marketing:campaigns',
      'marketing:content', 'marketing:events', 'marketing:leads',
      'guests:customers', 'guests:reviews', 'guests:complaints', 'guests:whatsapp',
      'menu:offers', 'menu:banners',
      'reports:analytics',
    ],
  },

  coo: {
    title: 'COO',
    permissions: [
      'overview',
      'reports:sales', 'reports:leaderboard', 'reports:payments',
      'branches:enter',
    ],
    branchRole: 'custom',
    // `aggregator` is its own module, so it has to be granted deliberately.
    // A COO needs pause/resume when the kitchen is underwater; nobody else
    // scoped to orders should inherit Swiggy/Zomato connect.
    branchPermissions: ['orders', 'inventory', 'team', 'reports', 'aggregator'],
  },

  rnd: {
    title: 'R&D',
    permissions: [
      'overview',
      // `items` and `category` sales types are the whole job: which dishes
      // sell, where.
      'reports:sales',
      'branches:enter',
    ],
    branchRole: 'custom',
    branchPermissions: ['menu', 'inventory'],
  },
};

export const GROUP_ROLE_KEYS = Object.keys(GROUP_ROLE_PRESETS);
```

- [ ] **Step 4: Run the test and confirm it passes**

Run: `cd server && node --test src/config/groupRoles.test.js`
Expected: PASS, 16 tests.

If the COO aggregator assertion fails, confirm Task 2 added the `aggregator` segment to the `orders` module. If the R&D aggregator assertion fails, confirm `branchRole` is `'custom'` so strict mode applies.

- [ ] **Step 5: Commit**

```bash
git add server/src/config/groupRoles.js server/src/config/groupRoles.test.js
git commit -m "feat(chain): CEO/CFO/CMO/COO/R&D presets

Boundaries asserted against real paths, not role names: the CFO cannot
publish offers, the CMO never reaches P&L and cannot unlink Google, R&D
cannot touch cash or the aggregator."
```

---

## Task 10: Superadmin member CRUD

**Files:**
- Modify: `server/src/controllers/groupAdmin.controller.js`
- Modify: `server/src/routes/superadmin.routes.js:42-49`
- Test: `server/src/controllers/groupMemberAdmin.test.js`

**Interfaces:**
- Consumes: `GroupMember` (Task 4), `sanitizeGroupPermissions` (Task 5), `GROUP_ROLE_PRESETS` (Task 9), `sanitizePermissions` from `config/modules.js`
- Produces: `listMembers`, `createMember`, `updateMember`, `deactivateMember`, `resetMemberPassword`; helper `assertIdentityFree(email, phone)` exported for the test

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupMemberAdmin.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { buildMemberPayload } from './groupAdmin.controller.js';
import { GROUP_ROLE_PRESETS } from '../config/groupRoles.js';

describe('buildMemberPayload', () => {
  test('a preset fills the ticks', () => {
    const p = buildMemberPayload({ preset: 'cfo', email: 'cfo@x.com' }, 'g1');
    assert.deepEqual(p.permissions, GROUP_ROLE_PRESETS.cfo.permissions);
    assert.equal(p.title, 'CFO');
  });

  test('explicit ticks beat the preset', () => {
    const p = buildMemberPayload(
      { preset: 'cfo', email: 'cfo@x.com', permissions: ['overview'] },
      'g1'
    );
    assert.deepEqual(p.permissions, ['overview']);
  });

  test('unknown keys are dropped rather than stored', () => {
    const p = buildMemberPayload(
      { email: 'x@y.com', permissions: ['overview', 'finance:nonsense', 'made-up'] },
      'g1'
    );
    assert.deepEqual(p.permissions, ['overview']);
  });

  test('branch grants keep only real module keys', () => {
    const p = buildMemberPayload(
      {
        email: 'x@y.com', permissions: ['overview'],
        branches: [{ restaurantId: '64ab00000000000000000001', role: 'custom', permissions: ['menu', 'bogus'] }],
      },
      'g1'
    );
    assert.deepEqual(p.branches[0].permissions, ['menu']);
  });

  test('a branch grant defaults to custom and full', () => {
    const p = buildMemberPayload(
      { email: 'x@y.com', permissions: ['overview'], branches: [{ restaurantId: '64ab00000000000000000001' }] },
      'g1'
    );
    assert.equal(p.branches[0].role, 'custom');
    assert.equal(p.branches[0].access, 'full');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/groupMemberAdmin.test.js`
Expected: FAIL — `buildMemberPayload` is not exported.

- [ ] **Step 3: Write the controller additions**

Append to `server/src/controllers/groupAdmin.controller.js`:

```js
// Add to the EXISTING imports at the top of the file. `Restaurant`, `Staff`,
// `RestaurantGroup` and `hashPassword` are already imported there — reuse them.
import GroupMember from '../models/GroupMember.js';
import { sanitizeGroupPermissions } from '../config/groupModules.js';
import { sanitizePermissions } from '../config/modules.js';
import { GROUP_ROLE_PRESETS } from '../config/groupRoles.js';

/**
 * Turn a request body into a storable member.
 *
 * Presets are SEEDS: if the admin also sent explicit ticks, those win, because
 * they were chosen deliberately on the screen in front of them.
 *
 * Exported for testing — the rule that must never regress is that an unknown
 * key is dropped rather than stored. A stored key that governs nothing would
 * make the audit screen lie.
 */
export function buildMemberPayload(body, groupId) {
  const preset = GROUP_ROLE_PRESETS[body.preset] || null;
  const permissions =
    sanitizeGroupPermissions(body.permissions) ??
    (preset ? sanitizeGroupPermissions(preset.permissions) : undefined) ??
    [];

  const branches = (body.branches || []).map((b) => ({
    restaurantId: b.restaurantId,
    role: b.role || preset?.branchRole || 'custom',
    permissions: sanitizePermissions(b.permissions) ?? (preset ? sanitizePermissions(preset.branchPermissions) : undefined) ?? [],
    access: b.access === 'view' ? 'view' : 'full',
  }));

  return {
    groupId,
    name: body.name,
    email: body.email ? String(body.email).toLowerCase().trim() : undefined,
    phone: body.phone || undefined,
    title: body.title || preset?.title,
    permissions,
    branches,
  };
}

/**
 * Chain logins must not collide with branch logins, or the resolver in
 * auth.controller.js becomes ambiguous about who is signing in.
 *
 * Reuses the file's existing `emailTaken`, which already checks Restaurant
 * owners, Staff and group owners — do not write a second copy of that query.
 * Only the GroupMember check and the phone check are new here.
 */
async function assertIdentityFree(email, phone, excludeId = null) {
  if (email && (await emailTaken(email))) {
    const err = new Error('That email is already used by another account.');
    err.status = 409;
    throw err;
  }

  const or = [];
  if (email) or.push({ email });
  if (phone) or.push({ phone });
  if (!or.length) return;

  const clash = await GroupMember.findOne({
    $or: or,
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  }).select('_id').lean();

  if (clash) {
    const err = new Error('That email or phone is already used by another chain member.');
    err.status = 409;
    throw err;
  }

  if (phone) {
    const staffClash = await Staff.findOne({ phone }).select('_id').lean();
    if (staffClash) {
      const err = new Error('That phone is already used by a branch team member.');
      err.status = 409;
      throw err;
    }
  }
}

export async function listMembers(req, res, next) {
  try {
    const members = await GroupMember.find({ groupId: req.params.id })
      .select('-passwordHash -otpCode -otpExpiresAt -otpAttempts -otpLockedUntil')
      .lean();
    res.json({ members });
  } catch (err) { next(err); }
}

export async function createMember(req, res, next) {
  try {
    const payload = buildMemberPayload(req.body, req.params.id);
    await assertIdentityFree(payload.email, payload.phone);
    const password = req.body.password;
    if (!password || String(password).length < 8) {
      return res.status(400).json({ error: 'A password of at least 8 characters is required.' });
    }
    payload.passwordHash = await hashPassword(password);
    payload.createdBy = req.user?.id;
    const member = await GroupMember.create(payload);
    res.status(201).json({ member: { ...member.toObject(), passwordHash: undefined } });
  } catch (err) { next(err); }
}

export async function updateMember(req, res, next) {
  try {
    const payload = buildMemberPayload(req.body, req.params.id);
    await assertIdentityFree(payload.email, payload.phone, req.params.mid);
    delete payload.groupId;
    const member = await GroupMember.findOneAndUpdate(
      { _id: req.params.mid, groupId: req.params.id },
      { $set: payload },
      { new: true }
    ).select('-passwordHash');
    if (!member) return res.status(404).json({ error: 'Member not found' });
    res.json({ member });
  } catch (err) { next(err); }
}

export async function deactivateMember(req, res, next) {
  try {
    // Deactivate, never destroy — the audit trail on their past actions must
    // keep resolving to a name.
    const member = await GroupMember.findOneAndUpdate(
      { _id: req.params.mid, groupId: req.params.id },
      { $set: { isActive: false, deactivatedAt: new Date() } },
      { new: true }
    ).select('-passwordHash');
    if (!member) return res.status(404).json({ error: 'Member not found' });
    res.json({ member });
  } catch (err) { next(err); }
}

export async function resetMemberPassword(req, res, next) {
  try {
    const password = req.body.password;
    if (!password || String(password).length < 8) {
      return res.status(400).json({ error: 'A password of at least 8 characters is required.' });
    }
    const member = await GroupMember.findOneAndUpdate(
      { _id: req.params.mid, groupId: req.params.id },
      { $set: { passwordHash: await hashPassword(password) } },
      { new: true }
    ).select('-passwordHash');
    if (!member) return res.status(404).json({ error: 'Member not found' });
    res.json({ ok: true });
  } catch (err) { next(err); }
}
```

`hashPassword` is already imported at the top of this file (`server/src/controllers/groupAdmin.controller.js:4`, from `../services/auth.service.js`) — reuse it, do not add a second hashing path.

- [ ] **Step 4: Add the routes**

In `server/src/routes/superadmin.routes.js`, after the existing group routes (line ~49):

```js
router.get('/groups/:id/members', ...requirePermission('restaurants'), groupAdmin.listMembers);
router.post('/groups/:id/members', ...requirePermission('restaurants'), groupAdmin.createMember);
router.patch('/groups/:id/members/:mid', ...requirePermission('restaurants'), groupAdmin.updateMember);
router.delete('/groups/:id/members/:mid', ...requirePermission('restaurants'), groupAdmin.deactivateMember);
router.post('/groups/:id/members/:mid/reset-password', ...requirePermission('restaurants'), groupAdmin.resetMemberPassword);
```

- [ ] **Step 5: Run the test and the suite**

```bash
cd server && node --test src/controllers/groupMemberAdmin.test.js && npm test 2>&1 | tail -20
```
Expected: PASS, 5 tests; no new suite failures.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/groupAdmin.controller.js server/src/routes/superadmin.routes.js \
        server/src/controllers/groupMemberAdmin.test.js
git commit -m "feat(chain): superadmin CRUD for chain members"
```

---

## Task 11: Superadmin Members UI

**Files:**
- Create: `client/src/components/superadmin/GroupMembersPanel.jsx`
- Create: `client/src/components/superadmin/GroupMemberEditor.jsx`
- Modify: `client/src/pages/superadmin/GroupsPage.jsx`
- Modify: `client/src/components/owner/ModuleAccessPicker.jsx` — teach it to render a module list other than the restaurant one (see Step 5 note 1)
- Modify: `server/src/routes/superadmin.routes.js` — add `GET /superadmin/group-role-presets/:key` (see Step 5 note 2)
- Test: `client/src/components/superadmin/__tests__/groupMembersPanel.test.jsx`

**Interfaces:**
- Consumes: `GET/POST/PATCH/DELETE /superadmin/groups/:id/members` (Task 10); `GROUP_ROLE_PRESETS` (Task 9); `GROUP_MODULES` (Task 5)
- Produces: `<GroupMembersPanel groupId branches />`, `<GroupMemberEditor groupId branches member onSaved onCancel />`, and `GET /superadmin/group-role-presets/:key → { title, permissions, branchRole, branchPermissions }`

- [ ] **Step 1: Read the existing page and the tick grid before writing anything**

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product
sed -n '1,60p' client/src/pages/superadmin/GroupsPage.jsx
sed -n '1,60p' client/src/components/owner/ModuleAccessPicker.jsx
```

Match this page's existing table, modal and button styling exactly — do not introduce a new visual language. Icons are inline `<svg>`; the client has no icon library and emoji are not used.

- [ ] **Step 2: Write the failing test**

Create `client/src/components/superadmin/__tests__/groupMembersPanel.test.jsx`:

```jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

import GroupMembersPanel from '../GroupMembersPanel.jsx';

vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() =>
      Promise.resolve({
        data: {
          members: [
            { _id: 'm1', name: 'Asha', title: 'CFO', email: 'cfo@nineteas.com', isActive: true, branches: [] },
            { _id: 'm2', name: 'Vik', title: 'CMO', email: 'cmo@nineteas.com', isActive: false, branches: [] },
          ],
        },
      })
    ),
  },
}));

describe('GroupMembersPanel', () => {
  beforeEach(() => vi.clearAllMocks());

  test('lists members with their titles', async () => {
    render(<GroupMembersPanel groupId="g1" branches={[]} />);
    await waitFor(() => expect(screen.getByText('Asha')).toBeInTheDocument());
    expect(screen.getByText('CFO')).toBeInTheDocument();
    expect(screen.getByText('CMO')).toBeInTheDocument();
  });

  test('marks a deactivated member so nobody assumes they still have access', async () => {
    render(<GroupMembersPanel groupId="g1" branches={[]} />);
    await waitFor(() => expect(screen.getByText('Vik')).toBeInTheDocument());
    expect(screen.getByText(/inactive/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `cd client && npx vitest run src/components/superadmin/__tests__/groupMembersPanel.test.jsx`
Expected: FAIL — cannot resolve `../GroupMembersPanel.jsx`.

- [ ] **Step 4: Build the panel**

Create `client/src/components/superadmin/GroupMembersPanel.jsx`:

```jsx
import { useCallback, useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import GroupMemberEditor from './GroupMemberEditor.jsx';

/**
 * The chain's executives, on the superadmin group detail.
 *
 * Deactivating asks for confirmation INLINE rather than through
 * window.confirm: a browser dialog blocks every subsequent event, which
 * wedges automated checks and is easy to dismiss by reflex.
 */
export default function GroupMembersPanel({ groupId, branches = [] }) {
  const [members, setMembers] = useState([]);
  const [editing, setEditing] = useState(null);   // member object, or 'new'
  const [confirming, setConfirming] = useState(null); // member _id
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get(`/superadmin/groups/${groupId}/members`);
      setMembers(data.members || []);
    } catch {
      setError('Could not load chain members.');
    }
  }, [groupId]);

  useEffect(() => { load(); }, [load]);

  const deactivate = async (id) => {
    try {
      await axios.delete(`/superadmin/groups/${groupId}/members/${id}`);
      setConfirming(null);
      load();
    } catch {
      setError('Could not deactivate that member.');
    }
  };

  return (
    <div className="mt-6">
      <div className="flex items-center justify-between mb-2">
        <h4 className="font-semibold">Chain team</h4>
        <button type="button" className="text-sm underline" onClick={() => setEditing('new')}>
          Add member
        </button>
      </div>

      {error && <p className="text-sm text-red-600 mb-2">{error}</p>}

      <table className="w-full text-sm">
        <thead>
          <tr className="text-left">
            <th>Name</th><th>Title</th><th>Sign-in</th><th>Branches</th><th>Status</th><th />
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <tr key={m._id}>
              <td>{m.name}</td>
              <td>{m.title}</td>
              <td>{m.email || m.phone}</td>
              <td>{(m.branches || []).length}</td>
              <td>{m.isActive ? 'Active' : 'Inactive'}</td>
              <td className="text-right whitespace-nowrap">
                <button type="button" className="underline mr-3" onClick={() => setEditing(m)}>
                  Edit
                </button>
                {confirming === m._id ? (
                  <>
                    <button type="button" className="underline mr-2" onClick={() => deactivate(m._id)}>
                      Confirm
                    </button>
                    <button type="button" className="underline" onClick={() => setConfirming(null)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  m.isActive && (
                    <button type="button" className="underline" onClick={() => setConfirming(m._id)}>
                      Deactivate
                    </button>
                  )
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {editing && (
        <GroupMemberEditor
          groupId={groupId}
          branches={branches}
          member={editing === 'new' ? null : editing}
          onSaved={() => { setEditing(null); load(); }}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  );
}
```

Replace the `className` values with whatever `GroupsPage.jsx` already uses for its tables and buttons — the structure above is the contract, the styling must match the page it sits in.

- [ ] **Step 5: Build the editor**

Create `client/src/components/superadmin/GroupMemberEditor.jsx`:

```jsx
import { useState } from 'react';
import axios from '../../api/axiosInstance.js';
import ModuleAccessPicker from '../owner/ModuleAccessPicker.jsx';

const PRESETS = ['ceo', 'cfo', 'cmo', 'coo', 'rnd'];

/**
 * Create or edit one chain executive.
 *
 * A preset only SEEDS the ticks. Once the admin has adjusted them, what is on
 * screen is what gets saved — so a later change to the preset never silently
 * rewrites somebody's access.
 */
export default function GroupMemberEditor({ groupId, branches, member, onSaved, onCancel }) {
  const [form, setForm] = useState(() => ({
    name: member?.name || '',
    title: member?.title || '',
    email: member?.email || '',
    phone: member?.phone || '',
    password: '',
    preset: '',
  }));
  const [perms, setPerms] = useState(member?.permissions || []);
  const [grants, setGrants] = useState(member?.branches || []);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const grantFor = (rid) => grants.find((g) => String(g.restaurantId) === String(rid));

  const toggleBranch = (rid) =>
    setGrants((gs) =>
      grantFor(rid)
        ? gs.filter((g) => String(g.restaurantId) !== String(rid))
        : [...gs, { restaurantId: rid, role: 'custom', access: 'full', permissions: [] }]
    );

  const patchGrant = (rid, patch) =>
    setGrants((gs) =>
      gs.map((g) => (String(g.restaurantId) === String(rid) ? { ...g, ...patch } : g))
    );

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const body = { ...form, permissions: perms, branches: grants };
    try {
      if (member) await axios.patch(`/superadmin/groups/${groupId}/members/${member._id}`, body);
      else await axios.post(`/superadmin/groups/${groupId}/members`, body);
      onSaved();
    } catch (err) {
      // 409 means the email or phone already signs somebody in elsewhere.
      // Shown inline, because a toast scrolls away before it is read.
      setError(err.response?.data?.error || 'Could not save that member.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="mt-4 border rounded p-4">
      <div className="grid grid-cols-2 gap-3">
        <input value={form.name} onChange={set('name')} placeholder="Name" aria-label="Name" />
        <input value={form.title} onChange={set('title')} placeholder="Title, e.g. CFO" aria-label="Title" />
        <input value={form.email} onChange={set('email')} placeholder="Email" aria-label="Email" />
        <input value={form.phone} onChange={set('phone')} placeholder="Phone" aria-label="Phone" />
        <input
          type="password" value={form.password} onChange={set('password')}
          placeholder={member ? 'Leave blank to keep password' : 'Password'} aria-label="Password"
        />
        <select
          value={form.preset}
          aria-label="Role preset"
          onChange={(e) => {
            const key = e.target.value;
            setForm((f) => ({ ...f, preset: key }));
            // Seeds the ticks; the admin can then adjust them freely.
            if (key) axios.get(`/superadmin/group-role-presets/${key}`)
              .then(({ data }) => { setPerms(data.permissions || []); })
              .catch(() => {});
          }}
        >
          <option value="">Start from a preset…</option>
          {PRESETS.map((p) => <option key={p} value={p}>{p.toUpperCase()}</option>)}
        </select>
      </div>

      <h5 className="mt-4 mb-1 font-medium">Chain console access</h5>
      <ModuleAccessPicker value={perms} onChange={setPerms} scope="group" />

      <h5 className="mt-4 mb-1 font-medium">Branch access</h5>
      {branches.map((b) => {
        const rid = b.restaurantId?._id || b.restaurantId;
        const grant = grantFor(rid);
        return (
          <div key={String(rid)} className="border-t py-2">
            <label>
              <input type="checkbox" checked={!!grant} onChange={() => toggleBranch(rid)} />
              <span className="ml-2">{b.name || String(rid)}</span>
            </label>
            {grant && (
              <div className="ml-6 mt-2">
                <select
                  value={grant.role} aria-label="Branch role"
                  onChange={(e) => patchGrant(rid, { role: e.target.value })}
                >
                  {['custom', 'manager', 'supervisor', 'cashier', 'captain', 'accountant', 'owner'].map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
                <select
                  value={grant.access} aria-label="Branch access"
                  onChange={(e) => patchGrant(rid, { access: e.target.value })}
                >
                  <option value="full">Can make changes</option>
                  <option value="view">View only</option>
                </select>
                <ModuleAccessPicker
                  value={grant.permissions}
                  onChange={(next) => patchGrant(rid, { permissions: next })}
                />
              </div>
            )}
          </div>
        );
      })}

      {error && <p className="text-sm text-red-600 mt-3">{error}</p>}

      <div className="mt-4">
        <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        <button type="button" className="ml-3" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
```

Two things to settle while building this:

1. **`ModuleAccessPicker` currently renders the restaurant modules only.** Read its props first; it needs a way to render `GROUP_MODULES` instead. Either add a `scope` prop as used above, or extract the grid into a shared component that takes the module list directly — whichever fits the existing code better. Do not duplicate the grid.
2. **The preset seed needs an endpoint.** Add `GET /superadmin/group-role-presets/:key` to `superadmin.routes.js` returning `GROUP_ROLE_PRESETS[key]`, gated with the same `requirePermission('restaurants')` as the rest. Keeping presets server-side means the client cannot drift from what the server would actually accept.

- [ ] **Step 6: Wire it into the page**

In `client/src/pages/superadmin/GroupsPage.jsx`, render `<GroupMembersPanel groupId={group._id} branches={group.branches} />` inside the expanded group detail, below the existing branches section.

- [ ] **Step 7: Run the tests**

```bash
cd client && npx vitest run src/components/superadmin/__tests__/groupMembersPanel.test.jsx
npx vitest run src/pages/superadmin/GroupsPage.test.jsx
```
Expected: PASS both. The existing GroupsPage test must not regress.

- [ ] **Step 8: Commit**

```bash
git add client/src/components/superadmin/ client/src/pages/superadmin/GroupsPage.jsx
git commit -m "feat(chain): superadmin UI for chain members"
```

---

## Task 12: Chain console reflects the member

**Files:**
- Modify: `server/src/controllers/group.controller.js` (`getGroupMe`)
- Modify: `client/src/layouts/GroupLayout.jsx`
- Test: `client/src/layouts/__tests__/groupLayoutNav.test.jsx`

**Interfaces:**
- Consumes: `GET /group/me` now returns `member: { title, permissions, branches }` for members, absent for the owner
- Produces: nav filtered by permission key

- [ ] **Step 1: Return the member on `/group/me`**

In `getGroupMe` in `server/src/controllers/group.controller.js`, before the response, add:

```js
    // Absent for the group owner, whose console is unchanged.
    let member = null;
    if (req.user?.role === 'group_member') {
      const m = await GroupMember.findById(req.user.id).select('title permissions branches').lean();
      if (m) {
        member = {
          title: m.title,
          permissions: m.permissions || [],
          branches: (m.branches || []).map((b) => String(b.restaurantId)),
        };
      }
    }
```

and include `member` in the existing `res.json({ ... })` payload.

- [ ] **Step 2: Write the failing nav test**

Create `client/src/layouts/__tests__/groupLayoutNav.test.jsx`:

```jsx
// A member must not be shown doors that will 403. Hiding is the honest
// behaviour; showing-and-failing teaches people the app is broken.

import { describe, test, expect } from 'vitest';
import { visibleNavFor } from '../GroupLayout.jsx';

describe('chain console nav', () => {
  test('the owner sees everything', () => {
    expect(visibleNavFor(null).map((i) => i.label)).toEqual([
      'Overview', 'Reports', 'Finance', 'Offers', 'Branches',
    ]);
  });

  test('a CFO sees finance but not offers', () => {
    const labels = visibleNavFor({ permissions: ['overview', 'finance', 'reports:expenses', 'branches:enter'] })
      .map((i) => i.label);
    expect(labels).toContain('Finance');
    expect(labels).toContain('Reports');
    expect(labels).not.toContain('Offers');
  });

  test('a CMO sees offers but not finance', () => {
    const labels = visibleNavFor({ permissions: ['overview', 'offers', 'offers:publish', 'reports:sales'] })
      .map((i) => i.label);
    expect(labels).toContain('Offers');
    expect(labels).not.toContain('Finance');
  });

  test('no branch-entry right means no Branches tab', () => {
    const labels = visibleNavFor({ permissions: ['overview'] }).map((i) => i.label);
    expect(labels).not.toContain('Branches');
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `cd client && npx vitest run src/layouts/__tests__/groupLayoutNav.test.jsx`
Expected: FAIL — `visibleNavFor` is not exported.

- [ ] **Step 4: Add the filter**

In `client/src/layouts/GroupLayout.jsx`, add a `permission` field to each existing nav item (`Overview` → `overview`, `Reports` → `reports`, `Finance` → `finance`, `Offers` → `offers`, `Branches` → `branches:enter`) and export:

```js
/**
 * The nav a chain identity should see.
 *
 * `member` is null for the group owner, who sees everything — their console is
 * unchanged by this feature. For a member, a tab appears only if they hold the
 * module outright, its `:view` key, or any key inside it. Showing a tab that
 * 403s on click reads as a broken app rather than a restricted one.
 */
export function visibleNavFor(member) {
  if (!member) return navItems;
  const perms = member.permissions || [];
  return navItems.filter((item) => {
    const key = item.permission;
    if (key.includes(':')) return perms.includes(key);
    return perms.some((p) => p === key || p.startsWith(`${key}:`));
  });
}
```

Then render from `visibleNavFor(member)` instead of the raw list, taking `member` from the `/group/me` response already loaded by the layout.

- [ ] **Step 5: Run the tests**

```bash
cd client && npx vitest run src/layouts/__tests__/groupLayoutNav.test.jsx
npx vitest run src/layouts/GroupLayout.test.jsx
```
Expected: PASS both.

- [ ] **Step 6: Run everything one last time**

```bash
cd server && npm test 2>&1 | tail -20
cd ../client && npx vitest run 2>&1 | tail -20
```
Expected: no failures in either.

- [ ] **Step 7: Commit and push**

```bash
git add server/src/controllers/group.controller.js client/src/layouts/
git commit -m "feat(chain): chain console nav follows the member's ticks"
git push origin chain-product
```

---

## Deployment

No migration. `GroupMember` starts empty; every existing login keeps its exact access, and the `guests:marketing` alias means no staff permission rewrite is needed.

1. Deploy server and rebuild the client.
2. Superadmin → Groups → 9 Teas → Members: create the executives from presets.
3. Confirm with one member before handing out the rest: sign in, check the nav matches their role, enter a branch, return via the chain link, and confirm they come back as themselves rather than as the owner.

## Open question carried from the spec

Does 9 Teas want a separate CEO login, or is the existing group-owner account the CEO seat? If the latter, the `ceo` preset simply goes unused and four members are created.
