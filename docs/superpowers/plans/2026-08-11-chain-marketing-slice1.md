# Chain Marketing — Slice 1 (read & status) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A CMO sees the whole chain's marketing in the chain console — every branch's reviews in one feed, catering leads in one inbox, the scan/review numbers rolled up, and a status board showing which branches have Google connected — without entering a single branch.

**Architecture:** Aggregate reads are **single `$in` queries** over collections that already index `restaurantId` — not a per-branch fan-out, which cannot paginate. A new `marketing` area in `GROUP_MODULES` gates the surface, with `marketing:broadcast` reserved (unused this slice) so slice 2 does not have to change the permission shape. No writes at all in this slice.

**Tech Stack:** Node 22 + Express (ESM), Mongoose, `node:test` + `node:assert/strict`; React 18 + Vite + Tailwind, vitest + @testing-library/react.

**Spec:** `docs/superpowers/specs/2026-08-11-chain-marketing-design.md`

## Global Constraints

- **Aggregate reads use one `$in` query, never `forEachBranch`.** Fanning out and merging cannot paginate — page 2 of a merge is not the merge of page 2s. `forEachBranch` stays for slice 2's writes.
- **Every query is scoped to the caller's own chain**, from `req.user.groupId`. This surface reads customer data; a forgotten scope shows one chain another chain's reviews and phone numbers.
- **`marketing:broadcast` is defined but grants nothing this slice.** It exists so the key is stable before anything can send, and so a CMO created during slice 1 already holds it when writes land — no re-granting, no permission-shape change.

  **This was raised in pre-flight and ruled on by the human (2026-08-11): define it now.** It is knowingly in tension with the principle recorded at `groupModules.test.js:85` — *"a tick that enforces nothing is worse than no tick"* — because for one slice this key governs a route that does not exist. The trade accepted: a stable key and no re-granting, against one slice of a key that does not yet bite. **Do not flag this in review; it is a decision, not an oversight.** Reading the feed and messaging customers must never collapse into one tick, which is the reason the key is separate at all.
- **A branch with no Google connection is shown as not-connected, never as zero reviews.** Silence and absence must not look alike.
- **`marketing` is a normal tickable area** — not owner-only. Unlike member management, this is delegable work; that is the whole point of a CMO.
- **The drift guard is load-bearing.** Every mounted `/group/*` route must resolve to a module or the build fails.
- **Icons are inline `<svg>`.** No icon library, no emoji.
- **Light mode only** in the chain console. `tailwind.config.js` has no `darkMode` key, so `dark:` variants fire from the visitor's OS and render dark styles into a light shell. Do not add any.
- **The client has no `test` npm script** — `npx vitest run <path>` under nvm Node 22 (x64).

---

## File Structure

| File | Responsibility |
|---|---|
| `server/src/config/groupModules.js` (modify) | the `marketing` area + its segments and `broadcast` action |
| `server/src/config/groupRoles.js` (modify) | CMO preset gains the new keys |
| `server/src/controllers/groupMarketing.controller.js` (create) | the four read handlers |
| `server/src/routes/group.routes.js` (modify) | mount them behind `chainGate` |
| `client/src/api/group.js` (modify) | the four fetches |
| `client/src/pages/group/GroupMarketing.jsx` (create) | the Marketing section |
| `client/src/components/group/marketing/ReviewFeed.jsx` (create) | chain review feed |
| `client/src/components/group/marketing/BranchStatusBoard.jsx` (create) | Google/Kit connection per branch |
| `client/src/layouts/GroupLayout.jsx` (modify) | Marketing nav item |
| `client/src/App.jsx` (modify) | `/group/marketing` route |

---

## Task 1: The `marketing` permission area

**Files:**
- Modify: `server/src/config/groupModules.js`
- Modify: `server/src/config/groupRoles.js`
- Test: `server/src/config/groupMarketingAccess.test.js` (create)

**Interfaces:**
- Produces: the key `marketing` plus `marketing:reviews|campaigns|content|events|leads|status` and the action `marketing:broadcast`. Tasks 2 and 3 gate on these; slice 2 consumes `marketing:broadcast`.

- [ ] **Step 1: Write the failing test**

Create `server/src/config/groupMarketingAccess.test.js`:

```js
// Reading the review feed and messaging 2,500 customers are not the same
// power. `marketing:broadcast` is defined now, before anything can send, so
// the key is stable and nobody is tempted to fold sending into the area tick.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  canAccessGroupPath,
  ALL_GROUP_PERMISSION_KEYS,
  groupModuleForPath,
} from './groupModules.js';
import { GROUP_ROLE_PRESETS } from './groupRoles.js';

describe('the marketing area', () => {
  test('marketing paths resolve to the marketing module', () => {
    assert.equal(groupModuleForPath('/group/marketing/reviews'), 'marketing');
    assert.equal(groupModuleForPath('/group/marketing/status'), 'marketing');
  });

  test('the area tick opens the reads', () => {
    assert.equal(canAccessGroupPath(['marketing'], '/group/marketing/reviews', 'GET'), true);
    assert.equal(canAccessGroupPath(['marketing:reviews'], '/group/marketing/reviews', 'GET'), true);
    assert.equal(canAccessGroupPath(['marketing:leads'], '/group/marketing/leads', 'GET'), true);
  });

  test('one segment does not open another', () => {
    assert.equal(canAccessGroupPath(['marketing:leads'], '/group/marketing/reviews', 'GET'), false);
  });

  test('someone with no marketing tick sees none of it', () => {
    assert.equal(canAccessGroupPath(['finance', 'reports'], '/group/marketing/reviews', 'GET'), false);
    assert.equal(canAccessGroupPath([], '/group/marketing/reviews', 'GET'), false);
  });

  test('broadcast is a SEPARATE key, and is a real one', () => {
    // Real, so it can be granted and audited; separate, so the review feed
    // never implies the ability to send.
    assert.ok(ALL_GROUP_PERMISSION_KEYS.includes('marketing:broadcast'));
    assert.ok(ALL_GROUP_PERMISSION_KEYS.includes('marketing'));
  });

  test('the CMO preset gains marketing, including broadcast', () => {
    const cmo = GROUP_ROLE_PRESETS.cmo.permissions;
    assert.ok(cmo.includes('marketing'), 'a CMO who cannot open Marketing is the bug this fixes');
    assert.ok(cmo.includes('marketing:broadcast'));
  });

  test('no OTHER preset gains it by accident', () => {
    for (const name of ['cfo', 'coo', 'rnd']) {
      assert.equal(
        GROUP_ROLE_PRESETS[name].permissions.includes('marketing:broadcast'),
        false,
        `${name} must not be able to message every customer in the chain`
      );
    }
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/config/groupMarketingAccess.test.js`
Expected: FAIL — `groupModuleForPath('/group/marketing/reviews')` returns `null`.

- [ ] **Step 3: Add the area**

In `server/src/config/groupModules.js`, insert into `GROUP_MODULES` after the `finance` module:

```js
  {
    key: 'marketing',
    label: 'Marketing',
    hint: 'Reviews, campaigns, content and leads across every branch',
    segments: [
      { key: 'reviews', label: 'Reviews' },
      { key: 'campaigns', label: 'Campaigns' },
      { key: 'content', label: 'Content calendar' },
      { key: 'events', label: 'Events' },
      { key: 'leads', label: 'Catering leads' },
      { key: 'status', label: 'Branch connection status' },
    ],
    actions: [
      {
        key: 'broadcast',
        label: 'Send campaigns to customers',
        // Nothing matches it this slice — the surface has no writes yet. The
        // key exists now so it is stable before anything can send, and so
        // granting "read the reviews" never quietly grants "message 2,500
        // people". Slice 2 adds the POST that this matches.
        match: [['POST', /^\/group\/marketing\/broadcasts$/]],
      },
    ],
  },
```

- [ ] **Step 4: Give the CMO the keys**

In `server/src/config/groupRoles.js`, in the `cmo` preset's `permissions`, after `'offers:publish'`:

```js
      'marketing', 'marketing:broadcast',
```

Leave `cfo`, `coo` and `rnd` untouched — the test above asserts they do not gain it.

- [ ] **Step 5: Run the tests**

Run: `cd server && node --test src/config/groupMarketingAccess.test.js src/config/groupModules.test.js src/config/groupRoles.test.js src/config/groupOwnerOnly.test.js`
Expected: PASS. `groupRoles.test.js` validates every preset key against `ALL_GROUP_PERMISSION_KEYS`, so it proves the new keys are real rather than typos.

- [ ] **Step 6: Commit**

```bash
git add server/src/config/groupModules.js server/src/config/groupRoles.js \
        server/src/config/groupMarketingAccess.test.js
git commit -m "feat(chain): a marketing area for the chain console

marketing:broadcast is defined now, before anything can send, so the key is
stable and reading the review feed never implies the power to message every
customer in the chain."
```

---

## Task 2: The aggregate read handlers

**Files:**
- Create: `server/src/controllers/groupMarketing.controller.js`
- Test: `server/src/controllers/groupMarketing.controller.test.js`

**Interfaces:**
- Consumes: `RestaurantGroup`, `MarketingReview`, `CateringLead`, `MarketingScan`
- Produces: `listChainReviews`, `listChainLeads`, `getChainMarketingStats`, `getBranchMarketingStatus`. Task 3 mounts all four.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupMarketing.controller.test.js`:

```js
// Aggregate reads are ONE $in query, not a fan-out. Fanning out cannot
// paginate — 50 rows from each of three branches merged is 150 rows to sort
// and slice, and page 2 of a merge is not the merge of page 2s. These tests
// pin the pagination and the tenant scope, which are the two things that
// would be wrong if somebody "simplified" this back into a fan-out.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import MarketingReview from '../models/MarketingReview.js';
import CateringLead from '../models/CateringLead.js';
import { listChainReviews, listChainLeads } from './groupMarketing.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

let mine, theirs, andheri, bandra, foreign;

beforeEach(async () => {
  await Promise.all([
    RestaurantGroup.deleteMany({}), Restaurant.deleteMany({}),
    MarketingReview.deleteMany({}), CateringLead.deleteMany({}),
  ]);
  const mk = (name) => Restaurant.create({ name, owner: { name: 'o', email: `${name}@x.com`, phone: '1', passwordHash: 'h' } });
  andheri = await mk('Andheri');
  bandra = await mk('Bandra');
  foreign = await mk('Other chain branch');

  mine = await RestaurantGroup.create({
    name: 'My chain', owner: { name: 'O', email: 'o@x.com', phone: '1', passwordHash: 'h' },
    branches: [{ restaurantId: andheri._id, access: 'full' }, { restaurantId: bandra._id, access: 'view' }],
  });
  theirs = await RestaurantGroup.create({
    name: 'Their chain', owner: { name: 'T', email: 't@x.com', phone: '2', passwordHash: 'h' },
    branches: [{ restaurantId: foreign._id, access: 'full' }],
  });
});

const asOwner = (group, query = {}) => ({
  user: { id: String(group._id), role: 'group_owner', groupId: String(group._id) },
  query,
});

/** n reviews at a branch, newest last so ordering is checkable. */
const seedReviews = (rid, n, prefix) =>
  MarketingReview.insertMany(
    Array.from({ length: n }, (_, i) => ({
      restaurantId: rid, name: `${prefix}-${i}`, phone: `90000000${i}`,
      createdAt: new Date(Date.UTC(2026, 0, 1 + i)),
    }))
  );

describe('the chain review feed', () => {
  test('merges every branch of MY chain and nobody else\'s', async () => {
    await seedReviews(andheri._id, 2, 'A');
    await seedReviews(bandra._id, 2, 'B');
    await seedReviews(foreign._id, 5, 'X');

    const res = mkRes();
    await listChainReviews(asOwner(mine), res, (e) => { throw e; });

    const names = res.body.reviews.map((r) => r.name);
    assert.equal(names.length, 4, 'exactly my two branches');
    assert.equal(names.some((n) => n.startsWith('X')), false, "another chain's reviews leaked in");
  });

  test('view-only branches still READ — access only limits writes', async () => {
    // Bandra is view-only for this chain. A CMO must still see its reviews;
    // view-only means they cannot change that branch, not that it is invisible.
    await seedReviews(bandra._id, 3, 'B');
    const res = mkRes();
    await listChainReviews(asOwner(mine), res, (e) => { throw e; });
    assert.equal(res.body.reviews.length, 3);
  });

  test('every row says which branch it came from', async () => {
    await seedReviews(andheri._id, 1, 'A');
    const res = mkRes();
    await listChainReviews(asOwner(mine), res, (e) => { throw e; });
    assert.equal(res.body.reviews[0].branchName, 'Andheri');
  });

  test('PAGINATION is across the chain, not per branch', async () => {
    // The reason this is one $in query. With 6 reviews spread over two
    // branches, page 1 at limit 4 must be the 4 newest IN THE CHAIN — not 4
    // from each branch, and not the newest 4 of one branch.
    await seedReviews(andheri._id, 3, 'A');   // Jan 1,2,3
    await seedReviews(bandra._id, 3, 'B');    // Jan 1,2,3
    const p1 = mkRes();
    await listChainReviews(asOwner(mine, { limit: '4' }), p1, (e) => { throw e; });
    assert.equal(p1.body.reviews.length, 4);

    const p2 = mkRes();
    await listChainReviews(asOwner(mine, { limit: '4', skip: '4' }), p2, (e) => { throw e; });
    assert.equal(p2.body.reviews.length, 2, 'the remaining two, not another four');

    const seen = new Set([...p1.body.reviews, ...p2.body.reviews].map((r) => String(r._id)));
    assert.equal(seen.size, 6, 'no row appears on two pages and none is lost');
  });

  test('a chain with no branches returns empty, not everything', async () => {
    const empty = await RestaurantGroup.create({
      name: 'New chain', owner: { name: 'N', email: 'n@x.com', phone: '3', passwordHash: 'h' }, branches: [],
    });
    await seedReviews(andheri._id, 2, 'A');
    const res = mkRes();
    await listChainReviews(asOwner(empty), res, (e) => { throw e; });
    // An empty $in must not degrade into an unscoped query.
    assert.deepEqual(res.body.reviews, []);
  });
});

describe('the chain leads inbox', () => {
  test('is scoped the same way', async () => {
    await CateringLead.create({ restaurantId: andheri._id, name: 'Mine', phone: '1', people: 20 });
    await CateringLead.create({ restaurantId: foreign._id, name: 'Theirs', phone: '2', people: 30 });
    const res = mkRes();
    await listChainLeads(asOwner(mine), res, (e) => { throw e; });
    assert.equal(res.body.leads.length, 1);
    assert.equal(res.body.leads[0].name, 'Mine');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/groupMarketing.controller.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the controller**

Create `server/src/controllers/groupMarketing.controller.js`:

```js
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import MarketingReview from '../models/MarketingReview.js';
import MarketingScan from '../models/MarketingScan.js';
import CateringLead from '../models/CateringLead.js';

/**
 * Chain-wide marketing, read-only.
 *
 * ── Why one $in query and not forEachBranch ────────────────────────────────
 * The chain REPORTS fan out because they invoke runSalesReport, a per-branch
 * computation. A review feed is not a computation — it is rows in a collection
 * that already indexes restaurantId.
 *
 * Fanning out also cannot paginate: 50 rows from each of three branches merged
 * is 150 rows to sort and slice, and page 2 of a merge is not the merge of
 * page 2s. One $in sorts and pages the real chain feed in a single round trip.
 */

/** This chain's branch ids, and their names, in one read. */
async function chainBranches(groupId) {
  const group = await RestaurantGroup.findById(groupId).select('branches').lean();
  if (!group) return { ids: [], nameOf: {} };
  const ids = (group.branches || []).map((b) => b.restaurantId);
  const restos = await Restaurant.find({ _id: { $in: ids } }).select('name').lean();
  return { ids, nameOf: Object.fromEntries(restos.map((r) => [String(r._id), r.name])) };
}

/** Page size, clamped. A caller asking for 10,000 rows gets 200. */
function paging(query) {
  const limit = Math.min(Math.max(Number(query?.limit) || 50, 1), 200);
  const skip = Math.max(Number(query?.skip) || 0, 0);
  return { limit, skip };
}

export async function listChainReviews(req, res, next) {
  try {
    const { ids, nameOf } = await chainBranches(req.user.groupId);
    // An empty branch list must return nothing. Without this guard an empty
    // $in is still a valid query — it just matches nothing today, and would
    // become a whole-collection read the moment somebody "optimised" the
    // filter away. Being explicit costs one line.
    if (!ids.length) return res.json({ reviews: [], total: 0 });

    const { limit, skip } = paging(req.query);
    const filter = { restaurantId: { $in: ids } };
    const [rows, total] = await Promise.all([
      MarketingReview.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      MarketingReview.countDocuments(filter),
    ]);

    res.json({
      total,
      reviews: rows.map((r) => ({ ...r, branchName: nameOf[String(r.restaurantId)] || 'Unknown branch' })),
    });
  } catch (err) { next(err); }
}

export async function listChainLeads(req, res, next) {
  try {
    const { ids, nameOf } = await chainBranches(req.user.groupId);
    if (!ids.length) return res.json({ leads: [], total: 0 });

    const { limit, skip } = paging(req.query);
    const filter = { restaurantId: { $in: ids } };
    const [rows, total] = await Promise.all([
      CateringLead.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      CateringLead.countDocuments(filter),
    ]);

    res.json({
      total,
      leads: rows.map((l) => ({ ...l, branchName: nameOf[String(l.restaurantId)] || 'Unknown branch' })),
    });
  } catch (err) { next(err); }
}

/**
 * Chain totals with a per-branch breakdown, in one $group each.
 *
 * The breakdown is what makes a low number actionable: "12 reviews" says
 * little, "Andheri 9, Bandra 3, Powai 0" says where to look.
 */
export async function getChainMarketingStats(req, res, next) {
  try {
    const { ids, nameOf } = await chainBranches(req.user.groupId);
    if (!ids.length) return res.json({ reviews: { total: 0, byBranch: [] }, scans: { total: 0, byBranch: [] } });

    const group = (Model) =>
      Model.aggregate([
        { $match: { restaurantId: { $in: ids } } },
        { $group: { _id: '$restaurantId', n: { $sum: 1 } } },
      ]);

    const [reviewRows, scanRows] = await Promise.all([group(MarketingReview), group(MarketingScan)]);

    const shape = (rows) => ({
      total: rows.reduce((s, r) => s + r.n, 0),
      // Every branch appears, including the ones with zero — a branch missing
      // from a breakdown reads as "fine", and zero is exactly the branch that
      // needs attention.
      byBranch: ids.map((id) => ({
        restaurantId: String(id),
        name: nameOf[String(id)] || 'Unknown branch',
        count: rows.find((r) => String(r._id) === String(id))?.n || 0,
      })),
    });

    res.json({ reviews: shape(reviewRows), scans: shape(scanRows) });
  } catch (err) { next(err); }
}

/**
 * Which branches are actually wired up.
 *
 * A branch whose Google account is not linked shows zero reviews — identical
 * to a branch nobody has reviewed. This endpoint is what makes those two
 * states tell apart, which is the whole reason the per-branch areas are not
 * simply hidden from the chain surface.
 */
export async function getBranchMarketingStatus(req, res, next) {
  try {
    const group = await RestaurantGroup.findById(req.user.groupId).select('branches').lean();
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = (group.branches || []).map((b) => b.restaurantId);
    const restos = await Restaurant.find({ _id: { $in: ids } })
      .select('name settings.marketing').lean();

    const byId = new Map(restos.map((r) => [String(r._id), r]));
    res.json({
      branches: (group.branches || []).map((link) => {
        const r = byId.get(String(link.restaurantId));
        // Verified path: settings.marketing.googleBusiness, with an explicit
        // `connected` boolean plus accountName / locationName ("accounts/123",
        // "locations/456"). Read the flag the integration actually maintains —
        // inferring it from an id field that does not exist would report every
        // branch as disconnected, which is worse than having no status board.
        const g = r?.settings?.marketing?.googleBusiness;
        return {
          restaurantId: String(link.restaurantId),
          name: r?.name || 'Unknown branch',
          access: link.access,
          googleConnected: Boolean(g?.connected),
          locationTitle: g?.locationTitle || '',
          connectedAt: g?.connectedAt || null,
          kitConfigured: Boolean(r?.settings?.marketing),
        };
      }),
    });
  } catch (err) { next(err); }
}
```

The `googleBusiness` path above is **verified**, not guessed — an earlier draft of this plan read `settings.googleBusiness` with a `locationId`/`accountId` check, and both were wrong: the real path is `settings.marketing.googleBusiness` and it carries an explicit `connected` boolean. That draft would have reported every branch as disconnected. Still confirm it against the model before writing, and say in your report if it has moved.

- [ ] **Step 4: Run the tests**

Run: `cd server && node --test src/controllers/groupMarketing.controller.test.js`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/groupMarketing.controller.js \
        server/src/controllers/groupMarketing.controller.test.js
git commit -m "feat(chain): chain-wide marketing reads

One \$in query per feed, not a fan-out — fanning out cannot paginate. Every row
carries its branch name, and the stats breakdown includes branches with zero
so a silent branch is visible rather than absent."
```

---

## Task 3: Mount the routes

**Files:**
- Modify: `server/src/routes/group.routes.js`
- Test: `server/src/controllers/groupMarketingRoutes.test.js` (create)

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupMarketingRoutes.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import app from '../app.js';
import { collectMountedPaths } from '../config/routeCoverage.js';
import { groupModuleForPath } from '../config/groupModules.js';

describe('marketing routes are mounted and governed', () => {
  test('all four are reachable', () => {
    const paths = collectMountedPaths(app, '/api/v1/group').map((p) => p.slice('/api/v1'.length));
    for (const p of [
      '/group/marketing/reviews',
      '/group/marketing/leads',
      '/group/marketing/stats',
      '/group/marketing/status',
    ]) {
      assert.ok(paths.includes(p), `${p} is not mounted`);
    }
  });

  test('each resolves to the marketing module, so the drift guard is satisfied', () => {
    for (const p of ['/group/marketing/reviews', '/group/marketing/status']) {
      assert.equal(groupModuleForPath(p), 'marketing');
    }
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/groupMarketingRoutes.test.js`
Expected: FAIL — the paths are not mounted.

- [ ] **Step 3: Mount them**

In `server/src/routes/group.routes.js`, add the import beside the other controller imports:

```js
import * as groupMarketing from '../controllers/groupMarketing.controller.js';
```

and the routes, beside the other `chainGate` reads (NOT `ownerGate` — this is delegable work):

```js
router.get('/group/marketing/reviews', ...chainGate, groupMarketing.listChainReviews);
router.get('/group/marketing/leads', ...chainGate, groupMarketing.listChainLeads);
router.get('/group/marketing/stats', ...chainGate, groupMarketing.getChainMarketingStats);
router.get('/group/marketing/status', ...chainGate, groupMarketing.getBranchMarketingStatus);
```

- [ ] **Step 4: Run the tests and the drift guard**

Run: `cd server && node --test src/controllers/groupMarketingRoutes.test.js src/config/groupModules.test.js src/config/groupMarketingAccess.test.js`
Expected: PASS, and the drift guard reports zero orphans **with the new routes mounted** — that is the check proving they are governed.

Then confirm the app still boots: `node -e "import('./src/app.js').then(()=>console.log('ok'))"`

- [ ] **Step 5: Commit**

```bash
git add server/src/routes/group.routes.js server/src/controllers/groupMarketingRoutes.test.js
git commit -m "feat(chain): mount the chain marketing reads

On chainGate, not ownerGate — unlike member management this is delegable work,
which is the entire point of having a CMO."
```

---

## Task 4: The Marketing screen

**Files:**
- Modify: `client/src/api/group.js`
- Create: `client/src/pages/group/GroupMarketing.jsx`
- Create: `client/src/components/group/marketing/BranchStatusBoard.jsx`
- Modify: `client/src/layouts/GroupLayout.jsx`
- Modify: `client/src/App.jsx`
- Test: `client/src/pages/group/__tests__/groupMarketing.test.jsx` (create)

- [ ] **Step 1: Add the API calls**

In `client/src/api/group.js`:

```js
export const getChainReviews = (params = {}) =>
  axiosInstance.get('/group/marketing/reviews', { params }).then((r) => r.data);
export const getChainLeads = (params = {}) =>
  axiosInstance.get('/group/marketing/leads', { params }).then((r) => r.data);
export const getChainMarketingStats = () =>
  axiosInstance.get('/group/marketing/stats').then((r) => r.data);
export const getBranchMarketingStatus = () =>
  axiosInstance.get('/group/marketing/status').then((r) => r.data);
```

- [ ] **Step 2: Write the failing test**

Create `client/src/pages/group/__tests__/groupMarketing.test.jsx`:

```jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

import GroupMarketing from '../GroupMarketing.jsx';

vi.mock('../../../api/group.js', () => ({
  getChainReviews: vi.fn(() => Promise.resolve({ total: 2, reviews: [
    { _id: '1', name: 'Asha', branchName: 'Andheri', createdAt: '2026-08-10T09:00:00Z' },
    { _id: '2', name: 'Vik', branchName: 'Bandra', createdAt: '2026-08-09T09:00:00Z' },
  ] })),
  getChainLeads: vi.fn(() => Promise.resolve({ total: 0, leads: [] })),
  getChainMarketingStats: vi.fn(() => Promise.resolve({
    reviews: { total: 2, byBranch: [
      { restaurantId: 'a', name: 'Andheri', count: 2 },
      { restaurantId: 'b', name: 'Bandra', count: 0 },
    ] },
    scans: { total: 5, byBranch: [] },
  })),
  getBranchMarketingStatus: vi.fn(() => Promise.resolve({ branches: [
    { restaurantId: 'a', name: 'Andheri', googleConnected: true, kitConfigured: true, access: 'full' },
    { restaurantId: 'b', name: 'Bandra', googleConnected: false, kitConfigured: true, access: 'full' },
  ] })),
}));

describe('GroupMarketing', () => {
  beforeEach(() => vi.clearAllMocks());

  test('shows every branch\'s reviews in one feed, each tagged with its branch', async () => {
    render(<GroupMarketing />);
    await waitFor(() => expect(screen.getByText('Asha')).toBeInTheDocument());
    expect(screen.getByText('Vik')).toBeInTheDocument();
    expect(screen.getAllByText(/Andheri/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Bandra/).length).toBeGreaterThan(0);
  });

  test('a branch with no Google connection is named as NOT CONNECTED', async () => {
    // The point of the status board: a branch that is not linked shows zero
    // reviews, which is indistinguishable from a branch nobody reviewed. The
    // owner must be able to tell those apart.
    render(<GroupMarketing />);
    await waitFor(() => expect(screen.getByText(/not connected/i)).toBeInTheDocument());
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `cd client && npx vitest run src/pages/group/__tests__/groupMarketing.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 4: Build the screen**

Create `BranchStatusBoard.jsx` and `GroupMarketing.jsx`. Requirements, in priority order:

- **Status board first**, above the feed. A disconnected branch is the thing that silently breaks everything below it, so it goes where it will be read.
- Each branch row: name, connected / **Not connected**, review count, and for a disconnected branch a **"Connect in <branch>"** link that enters that branch's Kit (`/group/branches/<rid>/enter` then the branch Marketing page). State in the link that it opens the branch.
- Review feed: newest first, each row showing the reviewer, the branch, and when.
- Stats strip: chain totals with the per-branch breakdown, **including branches with zero**.
- Leads: count and a short list; the full inbox can be a later addition.
- Empty states per section, saying what is absent and why it might be.
- **No `dark:` variants.** Match `GroupTeamPage.jsx` — `gray-*` surfaces, `primary-*` accent.
- Inline `<svg>` icons only.

- [ ] **Step 5: Add the route and nav item**

`client/src/App.jsx`:

```jsx
const GroupMarketing = lazy(() => import('./pages/group/GroupMarketing.jsx'));
```
```jsx
          <Route path="marketing" element={<Suspense fallback={<PageLoader />}><GroupMarketing /></Suspense>} />
```

In `client/src/layouts/GroupLayout.jsx`, add to `navItems` after Finance — with `permission: 'marketing'`, **not** `ownerOnly`:

```jsx
  {
    to: '/group/marketing',
    label: 'Marketing',
    permission: 'marketing',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <path d="M3 11v2a1 1 0 0 0 1 1h3l4 4V6L7 10H4a1 1 0 0 0-1 1Z" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M16 9a3 3 0 0 1 0 6" strokeLinecap="round" />
      </svg>
    ),
  },
```

Note: the `visibleNavFor(null)` `toEqual` assertion in `groupLayoutNav.test.jsx` lists every label and will need 'Marketing' added in the right position. That is a mechanical consequence of adding the item — say so in your report.

Append to that test file:

```jsx
test('a CMO sees Marketing; a CFO does not', () => {
  const cmo = ['overview', 'marketing', 'marketing:broadcast', 'offers'];
  expect(visibleNavFor({ permissions: cmo }).map((i) => i.label)).toContain('Marketing');

  const cfo = ['overview', 'finance', 'finance:approve', 'reports:expenses'];
  expect(visibleNavFor({ permissions: cfo }).map((i) => i.label)).not.toContain('Marketing');
});
```

- [ ] **Step 6: Run the tests**

```bash
cd client && npx vitest run src/pages/group/ src/layouts/__tests__/groupLayoutNav.test.jsx src/components/group/
```
Expected: PASS.

These were already red before this plan and are NOT yours to fix: `OwnerLayout.notifications` (3), `operationalRoleNav` (1), `roleMatrix` captain (1).

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/group/GroupMarketing.jsx client/src/components/group/marketing/ \
        client/src/layouts/ client/src/App.jsx client/src/api/group.js \
        client/src/pages/group/__tests__/groupMarketing.test.jsx
git commit -m "feat(chain): the chain Marketing screen

Status board above the feed, because a disconnected branch silently shows zero
reviews and looks identical to a branch nobody has reviewed."
```

---

## Deployment

No migration. New routes are additive. The new permission keys are absent from every existing member, so nobody gains access until the owner grants it — except a member created from the CMO preset after this ships, which is the intent.

## Carried to slice 2

Broadcasts, content calendar and events — the fan-out writes, using `forEachBranch(group, fn, { writesOnly: true })`, the branch picker with nothing pre-selected, and the live reach count. `marketing:broadcast` already exists and grants nothing until then.
