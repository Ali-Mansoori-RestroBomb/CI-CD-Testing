# Chain Team Self-Serve Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a chain owner add, edit, deactivate and reactivate their own chain executives from the chain console, instead of asking platform superadmin to do it.

**Architecture:** A new `groupTeam.controller.js` adapts the member-CRUD helpers already written for superadmin (`buildMemberPayload`, `pickProvided`, `assertIdentityFree`, `revokeMemberSessions`) to take the group id from `req.user.groupId` instead of a URL param. Member management is gated by two independent checks — an `OWNER_ONLY` path list consulted before any tick logic, and a `requireChainOwner` identity middleware — because it is the one power that, done wrong, lets an executive promote themselves. The two existing React components are parameterised by a `basePath` prop so one implementation serves both screens.

**Tech Stack:** Node 22 + Express (ESM), Mongoose, `node:test` + `node:assert/strict` on the server; React 18 + Vite + Tailwind + Zustand, vitest + @testing-library/react on the client.

**Spec:** `docs/superpowers/specs/2026-08-10-chain-team-self-serve-design.md`

## Global Constraints

- **Member management is never a permission.** No tick may open `/group/members*`. The sentinel module key `chain-owner` must stay out of `ALL_GROUP_PERMISSION_KEYS`.
- **Two independent gates**, failing for different reasons: `OWNER_ONLY` by path (checked *before* the tick logic) and `requireChainOwner` by identity. Neither alone is sufficient.
- **`requireChainOwner` must reject on `groupMemberId`, not only on `role`.** An executive inside a branch carries their *branch* role; checking only the role is the exact hole that let a branch token escape the chain gate earlier on this branch.
- **The drift guard is load-bearing.** Every mounted `/group/*` route must resolve to a module or the build fails. New routes are mapped, never exempted, unless the honest answer is "every signed-in chain identity".
- **Icons are inline `<svg>`.** The client has no icon library. Emoji are never used in UI.
- **The client has no `test` npm script.** Run client tests with `cd client && npx vitest run <path>` under nvm Node 22 (x64).
- **Reuse, do not reimplement.** The permission-sanitising rules must not have a second copy.
- **Nobody loses access.** The superadmin Groups → Members screen keeps working identically.

---

## File Structure

| File | Responsibility |
|---|---|
| `server/src/config/groupModules.js` (modify) | `OWNER_ONLY` list, `OWNER_ONLY_MODULE` sentinel, `/group/me/*` in `ALWAYS_ALLOWED` |
| `server/src/middleware/groupPermissions.middleware.js` (modify) | `requireChainOwner` |
| `server/src/controllers/groupAdmin.controller.js` (modify) | export `assertIdentityFree`, `revokeMemberSessions`; add `reactivateMember` |
| `server/src/controllers/groupTeam.controller.js` (create) | chain-owner adapters + `changeMyPassword` |
| `server/src/routes/group.routes.js` (modify) | mount the owner-gated routes |
| `server/src/routes/superadmin.routes.js` (modify) | add reactivate to the superadmin surface too |
| `client/src/api/group.js` (modify) | chain Team API calls |
| `client/src/components/chain/GroupMembersPanel.jsx` (move + modify) | `basePath` prop; reactivate button |
| `client/src/components/chain/GroupMemberEditor.jsx` (move + modify) | `basePath` prop |
| `client/src/pages/group/GroupTeamPage.jsx` (create) | the owner's Team screen |
| `client/src/components/group/ChangePasswordCard.jsx` (create) | member self-service password change |
| `client/src/layouts/GroupLayout.jsx` (modify) | owner-only Team nav item |
| `client/src/App.jsx` (modify) | `/group/team` route |

---

## Task 1: Owner-only gating

Two gates that fail for different reasons. Nothing else in the feature is safe until these are.

**Files:**
- Modify: `server/src/config/groupModules.js`
- Modify: `server/src/middleware/groupPermissions.middleware.js`
- Test: `server/src/config/groupOwnerOnly.test.js` (create)

**Interfaces:**
- Produces: `OWNER_ONLY_MODULE` (the string `'chain-owner'`) exported from `groupModules.js`; `requireChainOwner(req, res, next)` exported from `groupPermissions.middleware.js`. Tasks 2 and 4 consume both.

- [ ] **Step 1: Write the failing test**

Create `server/src/config/groupOwnerOnly.test.js`:

```js
// Member management is the one chain power that must not be delegable. If a
// tick could open it, a CFO holding that tick could create a second account on
// the CEO preset and sign in as them. These tests assert the negative directly
// rather than trusting that no preset happens to grant it.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  canAccessGroupPath,
  groupModuleForPath,
  sanitizeGroupPermissions,
  ALL_GROUP_PERMISSION_KEYS,
  OWNER_ONLY_MODULE,
} from './groupModules.js';

const MEMBER_PATHS = [
  ['/group/members', 'GET'],
  ['/group/members', 'POST'],
  ['/group/members/64ab00000000000000000001', 'PATCH'],
  ['/group/members/64ab00000000000000000001', 'DELETE'],
  ['/group/members/64ab00000000000000000001/reactivate', 'POST'],
  ['/group/members/64ab00000000000000000001/reset-password', 'POST'],
  ['/group/members/meta', 'GET'],
];

describe('owner-only paths', () => {
  test('no tick list opens them — not even every key at once', () => {
    for (const [path, method] of MEMBER_PATHS) {
      assert.equal(
        canAccessGroupPath(ALL_GROUP_PERMISSION_KEYS, path, method),
        false,
        `${method} ${path} was opened by holding every permission key`
      );
    }
  });

  test('the sentinel is mapped, so the drift guard sees these routes', () => {
    for (const [path] of MEMBER_PATHS) {
      assert.equal(groupModuleForPath(path), OWNER_ONLY_MODULE, path);
    }
  });

  test('the sentinel can never be stored as a permission', () => {
    assert.equal(ALL_GROUP_PERMISSION_KEYS.includes(OWNER_ONLY_MODULE), false);
    assert.equal(sanitizeGroupPermissions([OWNER_ONLY_MODULE]), undefined);
    assert.equal(sanitizeGroupPermissions([`${OWNER_ONLY_MODULE}:view`]), undefined);
  });

  test('the rest of the console is unaffected', () => {
    assert.equal(canAccessGroupPath(['finance'], '/group/finance/pnl', 'GET'), true);
    assert.equal(canAccessGroupPath(['overview'], '/group/summary', 'GET'), true);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/config/groupOwnerOnly.test.js`
Expected: FAIL — `OWNER_ONLY_MODULE` is not exported.

- [ ] **Step 3: Add the owner-only list**

In `server/src/config/groupModules.js`, immediately after the `ALWAYS_ALLOWED` array:

```js
/**
 * The chain owner's alone — never grantable to an executive by any tick.
 *
 * Managing members is deliberately NOT a permission. If it were, a CFO holding
 * it could create a second account for themselves on the CEO preset, which is
 * a straight escalation and precisely the bug class this feature has already
 * produced twice. Owner-only is the only shape that cannot be turned into
 * self-promotion.
 *
 * The pure group owner never reaches this check at all — enforceGroupPermissions
 * returns early for anyone who is not a chain member — so listing a path here
 * means "executives refused, owner unaffected".
 */
const OWNER_ONLY = [
  /^\/group\/members(\/|$)/,
];

/**
 * Mapped so the drift guard is satisfied, absent from ALL_GROUP_PERMISSION_KEYS
 * so it can never be ticked. Governed in fact, ungrantable by construction.
 */
export const OWNER_ONLY_MODULE = 'chain-owner';
```

- [ ] **Step 4: Resolve owner-only paths to the sentinel**

Replace the body of `groupModuleForPath` in the same file:

```js
export function groupModuleForPath(pathname) {
  const path = String(pathname || '').split('?')[0];
  const parts = path.split('/').filter(Boolean);
  if (parts[0] !== 'group' || !parts[1]) return null;
  if (OWNER_ONLY.some((rx) => rx.test(path))) return OWNER_ONLY_MODULE;
  const area = parts[1];
  if (area === 'summary') return 'overview';
  if (MODULE_BY_KEY.has(area)) return area;
  return null;
}
```

- [ ] **Step 5: Refuse members before the tick logic runs**

In `canAccessGroupPath`, immediately after the `ALWAYS_ALLOWED` check and **before** the empty-permissions check:

```js
  // Before the tick check, not after: no list of ticks can ever open these.
  if (OWNER_ONLY.some((rx) => rx.test(path))) return false;
```

- [ ] **Step 6: Add the identity gate**

In `server/src/middleware/groupPermissions.middleware.js`, above `enforceGroupPermissions`:

```js
/**
 * Belt-and-braces gate for the chain owner's own routes.
 *
 * `canAccessGroupPath` already refuses executives on OWNER_ONLY paths, so this
 * is a second, independent check rather than the only one. Managing who holds
 * the CFO seat is the one power where a single gate is not enough: getting it
 * wrong lets an executive promote themselves.
 *
 * Rejects on `groupMemberId` as well as `role`, because an executive inside a
 * branch carries their BRANCH role — checking only the role is exactly how a
 * branch token escaped the chain gate earlier on this branch.
 */
export function requireChainOwner(req, res, next) {
  const u = req.user;
  const isExecutive = u?.role === GROUP_MEMBER_ROLE || Boolean(u?.groupMemberId);
  if (u?.groupId && !isExecutive) return next();
  return res.status(403).json({
    error: 'Only the chain owner can manage chain members.',
    code: 'CHAIN_OWNER_ONLY',
  });
}
```

- [ ] **Step 7: Test the identity gate**

Append to `server/src/config/groupOwnerOnly.test.js`:

```js
import { requireChainOwner } from '../middleware/groupPermissions.middleware.js';

const runGate = (user) => {
  let passed = false;
  const res = { code: null, status(c) { this.code = c; return this; }, json() { return this; } };
  requireChainOwner({ user }, res, () => { passed = true; });
  return { passed, code: res.code };
};

describe('requireChainOwner', () => {
  test('the chain owner passes', () => {
    assert.equal(runGate({ role: 'group_owner', groupId: 'g1' }).passed, true);
  });

  test('a console-session executive is refused', () => {
    const r = runGate({ role: 'group_member', groupId: 'g1', groupPerms: ['overview', 'finance'] });
    assert.equal(r.passed, false);
    assert.equal(r.code, 403);
  });

  test('an executive INSIDE a branch is refused', () => {
    // Their role is now 'custom' (or 'owner' for a CEO), not 'group_member' —
    // a role-only check would wave this straight through.
    assert.equal(runGate({ role: 'custom', groupId: 'g1', groupMemberId: 'm1', actingAs: 'group' }).passed, false);
    assert.equal(runGate({ role: 'owner', groupId: 'g1', groupMemberId: 'm1', actingAs: 'group' }).passed, false);
  });

  test('a non-chain identity is refused', () => {
    assert.equal(runGate({ role: 'owner', restaurantId: 'r1' }).passed, false);
    assert.equal(runGate(undefined).passed, false);
  });
});
```

- [ ] **Step 8: Run the tests**

Run: `cd server && node --test src/config/groupOwnerOnly.test.js src/config/groupModules.test.js src/config/groupRoles.test.js`
Expected: PASS. The drift guard in `groupModules.test.js` must still report zero orphans.

- [ ] **Step 9: Commit**

```bash
git add server/src/config/groupModules.js server/src/middleware/groupPermissions.middleware.js \
        server/src/config/groupOwnerOnly.test.js
git commit -m "feat(chain): owner-only gating for member management

Two gates that fail for different reasons: an OWNER_ONLY path list consulted
before any tick logic, and an identity check that also catches the in-branch
token shape. Member management is deliberately not a permission — if it were,
a CFO holding it could create themselves a CEO account."
```

---

## Task 2: Chain-owner member routes

**Files:**
- Modify: `server/src/controllers/groupAdmin.controller.js` (export two helpers)
- Create: `server/src/controllers/groupTeam.controller.js`
- Modify: `server/src/routes/group.routes.js`
- Test: `server/src/controllers/groupTeam.controller.test.js` (create)

**Interfaces:**
- Consumes: `buildMemberPayload`, `pickProvided`, `assertIdentityFree`, `revokeMemberSessions` from `groupAdmin.controller.js`; `requireChainOwner` (Task 1)
- Produces: `listMyMembers`, `createMyMember`, `updateMyMember`, `deactivateMyMember`, `resetMyMemberPassword`, `getTeamMeta` from `groupTeam.controller.js`; the helper `groupScopedReq(req)`

- [ ] **Step 1: Export the two helpers that are currently module-private**

In `server/src/controllers/groupAdmin.controller.js`, change two declarations. Nothing else in that file changes:

```js
export async function assertIdentityFree(email, phone, excludeId = null) {
```

```js
export async function revokeMemberSessions(memberId) {
```

- [ ] **Step 2: Write the failing test**

Create `server/src/controllers/groupTeam.controller.test.js`:

```js
// The chain-owner surface must be the SAME logic as the superadmin one, with
// the group id coming from the token instead of the URL. A second copy of the
// permission-sanitising rules would drift, and these are the last rules that
// should have two implementations.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { groupScopedReq } from './groupTeam.controller.js';

describe('groupScopedReq', () => {
  test('the group id comes from the TOKEN, never the URL', () => {
    const req = {
      user: { groupId: 'g-real', role: 'group_owner' },
      params: { id: 'g-attacker', mid: 'm1' },
      body: { name: 'x' },
    };
    const scoped = groupScopedReq(req);
    assert.equal(scoped.params.id, 'g-real');
    assert.equal(scoped.params.mid, 'm1');
  });

  test('body and user pass through untouched', () => {
    const req = { user: { groupId: 'g1', id: 'u1' }, params: {}, body: { name: 'Asha' } };
    const scoped = groupScopedReq(req);
    assert.deepEqual(scoped.body, { name: 'Asha' });
    assert.equal(scoped.user.id, 'u1');
  });

  test('the request itself is passed through, not copied', () => {
    // A shallow copy loses req.ip, req.get() and req.headers — they live on the
    // prototype. Nothing here needs them yet; createLoginSession does, so the
    // first handler that grows a session write would record a blank device.
    // Pinning identity is the cheapest way to stop that being reintroduced.
    class FakeReq {
      constructor() { this.params = {}; this.user = { groupId: 'g1' }; }
      get ip() { return '1.2.3.4'; }        // prototype getter, as Express has
      get(h) { return `hdr:${h}`; }         // prototype method, as Express has
    }
    const req = new FakeReq();
    const scoped = groupScopedReq(req);
    assert.equal(scoped, req, 'must be the same object, not a copy');
    assert.equal(scoped.ip, '1.2.3.4');
    assert.equal(typeof scoped.get, 'function');
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `cd server && node --test src/controllers/groupTeam.controller.test.js`
Expected: FAIL — module not found.

- [ ] **Step 4: Write the controller**

Create `server/src/controllers/groupTeam.controller.js`:

```js
import {
  listMembers,
  createMember,
  updateMember,
  deactivateMember,
  reactivateMember,
  resetMemberPassword,
} from './groupAdmin.controller.js';
import { GROUP_ROLE_PRESETS } from '../config/groupRoles.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';

/**
 * The chain owner's own Team screen.
 *
 * Every handler here is the superadmin handler with the group id taken from
 * the TOKEN instead of the URL. That is the whole difference, and it is the
 * security-relevant one: a chain owner must never be able to reach another
 * chain by editing a path. Reusing the handlers keeps one implementation of
 * the permission-sanitising rules, which is where a second copy would hurt
 * most.
 */

/**
 * Point this request's `params.id` at the caller's OWN group, whatever the URL said.
 *
 * Assigns onto the real request rather than returning `{ ...req }`. Spreading
 * an Express request is badly lossy — `req.ip`, `req.get()` and `req.headers`
 * all live on the prototype and vanish from a shallow copy (verified against a
 * live Express request). None of the six handlers below needs them today, but
 * `createLoginSession` reads `req.headers['user-agent']` and `req.ip`, so the
 * first handler that grows a session write would silently record a blank
 * device and IP. Mutating `params` is ordinary Express practice; losing half
 * the request object is not.
 *
 * @returns {object} the same req, for call-site convenience.
 */
export function groupScopedReq(req) {
  req.params = { ...req.params, id: String(req.user?.groupId || '') };
  return req;
}

const scoped = (handler) => (req, res, next) => handler(groupScopedReq(req), res, next);

export const listMyMembers = scoped(listMembers);
export const createMyMember = scoped(createMember);
export const updateMyMember = scoped(updateMember);
export const deactivateMyMember = scoped(deactivateMember);
export const reactivateMyMember = scoped(reactivateMember);
export const resetMyMemberPassword = scoped(resetMemberPassword);

/**
 * What the editor needs to draw itself: the presets, and this chain's branches.
 *
 * Presets stay server-side so the client can never offer a tick list the
 * server would not accept.
 */
export async function getTeamMeta(req, res, next) {
  try {
    const group = await RestaurantGroup.findById(req.user.groupId).select('branches').lean();
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = (group.branches || []).map((b) => b.restaurantId);
    const restos = await Restaurant.find({ _id: { $in: ids } }).select('name city').lean();
    const byId = Object.fromEntries(restos.map((r) => [String(r._id), r]));
    res.json({
      presets: GROUP_ROLE_PRESETS,
      branches: (group.branches || []).map((b) => ({
        restaurantId: String(b.restaurantId),
        name: byId[String(b.restaurantId)]?.name || 'Unknown branch',
        access: b.access,
      })),
    });
  } catch (err) { next(err); }
}
```

- [ ] **Step 5: Mount the routes**

In `server/src/routes/group.routes.js`, add the import beside the existing middleware import:

```js
import { enforceGroupPermissions, requireChainOwner } from '../middleware/groupPermissions.middleware.js';
import * as groupTeam from '../controllers/groupTeam.controller.js';
```

Then, immediately after the `/group/offers` routes:

```js
/**
 * The chain owner's Team screen. Two independent gates: OWNER_ONLY in
 * groupModules refuses executives by path, requireChainOwner refuses them by
 * identity. `/meta` sits UNDER /group/members on purpose — a sibling like
 * /group/members-meta would match neither the OWNER_ONLY regex nor the drift
 * guard, and would ship ungoverned.
 */
const ownerGate = [...chainGate, requireChainOwner];
router.get('/group/members/meta', ...ownerGate, groupTeam.getTeamMeta);
router.get('/group/members', ...ownerGate, groupTeam.listMyMembers);
router.post('/group/members', ...ownerGate, groupTeam.createMyMember);
router.patch('/group/members/:mid', ...ownerGate, groupTeam.updateMyMember);
router.delete('/group/members/:mid', ...ownerGate, groupTeam.deactivateMyMember);
router.post('/group/members/:mid/reactivate', ...ownerGate, groupTeam.reactivateMyMember);
router.post('/group/members/:mid/reset-password', ...ownerGate, groupTeam.resetMyMemberPassword);
```

`/group/members/meta` is declared **before** `/group/members/:mid` so the literal wins over the parameter.

- [ ] **Step 6: Run the tests**

Run: `cd server && node --test src/controllers/groupTeam.controller.test.js src/config/groupModules.test.js src/config/groupOwnerOnly.test.js`
Expected: PASS. The drift guard must still report zero orphans **with the new routes mounted** — that is the check that proves they are governed.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/groupTeam.controller.js server/src/controllers/groupAdmin.controller.js \
        server/src/routes/group.routes.js server/src/controllers/groupTeam.controller.test.js
git commit -m "feat(chain): chain-owner member routes

Same handlers as the superadmin surface, with the group id taken from the
token instead of the URL — so an owner cannot reach another chain by editing
a path, and the permission-sanitising rules keep one implementation."
```

---

## Task 3: Reactivate

`deactivateMember` has no inverse anywhere today. An owner who deactivates the wrong person cannot undo it.

**Files:**
- Modify: `server/src/controllers/groupAdmin.controller.js`
- Modify: `server/src/routes/superadmin.routes.js`
- Test: `server/src/controllers/groupMemberLifecycle.test.js` (create)

**Interfaces:**
- Produces: `reactivateMember(req, res, next)` from `groupAdmin.controller.js`. Task 2 already imports it.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupMemberLifecycle.test.js`. This is a real round trip against an in-memory Mongo, following the pattern already used in `src/controllers/__tests__/groupAdmin.controller.test.js` — asserting only that the function is exported would prove nothing about whether deactivation can actually be undone:

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import Session from '../models/Session.js';
import { deactivateMember, reactivateMember } from './groupAdmin.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

const gid = new mongoose.Types.ObjectId();

test('deactivate then reactivate restores the account', async () => {
  const m = await GroupMember.create({ groupId: gid, email: 'cfo@x.com', passwordHash: 'h', title: 'CFO' });
  await Session.create({ userId: m._id, userModel: 'RestaurantGroup', tokenHash: 'th1', isRevoked: false });

  const req = { params: { id: String(gid), mid: String(m._id) } };

  await deactivateMember(req, mkRes(), (e) => { throw e; });
  let after1 = await GroupMember.findById(m._id).lean();
  assert.equal(after1.isActive, false);
  assert.ok(after1.deactivatedAt, 'deactivatedAt should be stamped');
  const sess = await Session.findOne({ userId: m._id }).lean();
  assert.equal(sess.isRevoked, true, 'deactivating must kill live sessions');

  await reactivateMember(req, mkRes(), (e) => { throw e; });
  const after2 = await GroupMember.findById(m._id).lean();
  assert.equal(after2.isActive, true);
  assert.equal(after2.deactivatedAt, null, 'deactivatedAt must be cleared, not left stale');
});

test('reactivating does NOT resurrect revoked sessions', async () => {
  // A revoked session stays revoked. The member signs in again — otherwise a
  // token that was deliberately killed comes back to life.
  const m = await GroupMember.create({ groupId: gid, email: 'cmo@x.com', passwordHash: 'h' });
  await Session.create({ userId: m._id, userModel: 'RestaurantGroup', tokenHash: 'th2', isRevoked: true, revokedAt: new Date() });
  await reactivateMember({ params: { id: String(gid), mid: String(m._id) } }, mkRes(), (e) => { throw e; });
  const sess = await Session.findOne({ userId: m._id, tokenHash: 'th2' }).lean();
  assert.equal(sess.isRevoked, true);
});

test('a member of another chain cannot be reactivated through this group', async () => {
  const other = await GroupMember.create({ groupId: new mongoose.Types.ObjectId(), email: 'x@y.com', passwordHash: 'h', isActive: false });
  const res = mkRes();
  await reactivateMember({ params: { id: String(gid), mid: String(other._id) } }, res, (e) => { throw e; });
  assert.equal(res.code, 404);
  const still = await GroupMember.findById(other._id).lean();
  assert.equal(still.isActive, false);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/groupMemberLifecycle.test.js`
Expected: FAIL — `reactivateMember` is not exported.

Note: `mongodb-memory-server` uses a cached x64 `mongod` on this machine; `MONGOMS_ARCH` should not be set. If the suite appears to hang, do not pipe its output to `tail` or `grep` — buffering makes a running suite look stuck. Redirect to a file instead.

- [ ] **Step 3: Write the handler**

In `server/src/controllers/groupAdmin.controller.js`, immediately after `deactivateMember`:

```js
export async function reactivateMember(req, res, next) {
  try {
    const member = await GroupMember.findOneAndUpdate(
      { _id: req.params.mid, groupId: req.params.id },
      { $set: { isActive: true, deactivatedAt: null } },
      { new: true }
    ).select('-passwordHash');
    if (!member) return res.status(404).json({ error: 'Member not found' });
    // Sessions are deliberately NOT restored. They were revoked when the
    // member was deactivated, and a revoked session should stay revoked — the
    // member signs in again.
    res.json({ member });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Add the superadmin route**

In `server/src/routes/superadmin.routes.js`, immediately after the members `DELETE` route:

```js
router.post('/groups/:id/members/:mid/reactivate', ...requirePermission('restaurants'), groupAdmin.reactivateMember);
```

- [ ] **Step 5: Run the tests**

Run: `cd server && node --test src/controllers/groupMemberLifecycle.test.js src/controllers/groupMemberAdmin.test.js src/controllers/groupTeam.controller.test.js`
Expected: PASS, 3 new lifecycle tests among them.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/groupAdmin.controller.js server/src/routes/superadmin.routes.js \
        server/src/controllers/groupMemberLifecycle.test.js
git commit -m "feat(chain): reactivate a deactivated chain member

Deactivation had no inverse on either surface. Sessions stay revoked — the
member signs in again."
```

---

## Task 4: Member self-service password change

**Files:**
- Modify: `server/src/config/groupModules.js`
- Modify: `server/src/config/groupModules.test.js` (the drift-guard exemption)
- Modify: `server/src/controllers/groupTeam.controller.js`
- Modify: `server/src/routes/group.routes.js`
- Test: `server/src/controllers/groupOwnPassword.test.js` (create)

**Interfaces:**
- Consumes: `comparePassword`, `hashPassword` from `services/auth.service.js`; `GroupMember`; `Session`
- Produces: `changeMyPassword(req, res, next)` from `groupTeam.controller.js`

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupOwnPassword.test.js`:

```js
// The owner sets the first password and tells the member. The member must be
// able to replace it — otherwise the owner permanently knows their executives'
// credentials.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { canAccessGroupPath, groupModuleForPath } from '../config/groupModules.js';

describe('own-password route is reachable by every chain identity', () => {
  test('a member with NO ticks can still change their own password', () => {
    // Changing your own credentials is not a chain power and must not depend
    // on holding one. A member narrowed to nothing is exactly who most needs it.
    assert.equal(canAccessGroupPath([], '/group/me/password', 'POST'), true);
    assert.equal(canAccessGroupPath(undefined, '/group/me/password', 'POST'), true);
  });

  test('it is mapped, so the drift guard does not report it as an orphan', () => {
    // groupModuleForPath resolves by the segment after /group/, which here is
    // "me" — a segment that maps to no module. Without the ALWAYS_ALLOWED
    // entry this route would fail the build.
    assert.notEqual(groupModuleForPath('/group/me/password'), undefined);
  });

  test('it does not accidentally open the rest of /group/me', () => {
    // Only the password sub-path is exempt; nothing else under /me gains cover.
    assert.equal(canAccessGroupPath([], '/group/members', 'GET'), false);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/groupOwnPassword.test.js`
Expected: FAIL — `canAccessGroupPath([], '/group/me/password', 'POST')` returns `false`.

- [ ] **Step 3: Allow the route for every chain identity**

In `server/src/config/groupModules.js`, extend `ALWAYS_ALLOWED`:

```js
const ALWAYS_ALLOWED = [
  /^\/group\/me$/,               // console bootstrap — gating it blanks the app
  /^\/group\/me\/password$/,     // changing your OWN credentials is not a chain power
  /^\/group\/resume$/,           // leaving a branch must never be blocked
];
```

- [ ] **Step 4: Widen the drift-guard exemption**

In `server/src/config/groupModules.test.js`, the guard currently filters `/^\/group\/(me|resume)$/`. Change that one line to cover the sub-path:

```js
          .filter((p) => !/^\/group\/(me(\/password)?|resume)$/.test(p))
```

- [ ] **Step 5: Write the handler**

In `server/src/controllers/groupTeam.controller.js`, add the imports and the handler:

```js
import GroupMember from '../models/GroupMember.js';
import Session from '../models/Session.js';
import { comparePassword, hashPassword } from '../services/auth.service.js';
```

```js
/**
 * A chain member changes their OWN password.
 *
 * There is no id in the path — the identity comes from the token, so this
 * cannot be pointed at anyone else. The current password is required because
 * an attacker holding a live session must not be able to lock the real member
 * out of their own account.
 */
export async function changeMyPassword(req, res, next) {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (!newPassword || String(newPassword).length < 8) {
      return res.status(400).json({ error: 'A password of at least 8 characters is required.' });
    }
    const member = await GroupMember.findOne({ _id: req.user.id, isActive: true });
    if (!member) return res.status(404).json({ error: 'Account not found' });

    if (!(await comparePassword(String(currentPassword || ''), member.passwordHash))) {
      return res.status(401).json({ error: 'That is not your current password.' });
    }

    member.passwordHash = await hashPassword(newPassword);
    await member.save();

    // Every OTHER session goes; this one stays, so the member is not signed
    // out of the tab they just used. Mirrors staff.controller.js.
    await Session.updateMany(
      { userId: member._id, isRevoked: false, ...(req.tokenHash ? { tokenHash: { $ne: req.tokenHash } } : {}) },
      { $set: { isRevoked: true, revokedAt: new Date() } }
    );
    res.json({ ok: true });
  } catch (err) { next(err); }
}
```

- [ ] **Step 6: Mount the route**

In `server/src/routes/group.routes.js`, beside the other `/group/me` route:

```js
// Any chain identity, owner or executive, changing their own password.
// Not on ownerGate: an executive must be able to replace the password their
// owner typed for them.
router.post('/group/me/password', ...chainGate, groupTeam.changeMyPassword);
```

- [ ] **Step 7: Run the tests**

Run: `cd server && node --test src/controllers/groupOwnPassword.test.js src/config/groupModules.test.js src/config/groupOwnerOnly.test.js`
Expected: PASS, and the drift guard still reports zero orphans.

- [ ] **Step 8: Commit**

```bash
git add server/src/config/groupModules.js server/src/config/groupModules.test.js \
        server/src/controllers/groupTeam.controller.js server/src/routes/group.routes.js \
        server/src/controllers/groupOwnPassword.test.js
git commit -m "feat(chain): a chain member can change their own password

The owner sets the first one and tells them, so the member must be able to
replace it. No id in the path — the identity comes from the token. Current
password required, and every other session is revoked."
```

---

## Task 5: Parameterise the two member components

The spec claimed these were reusable unchanged. They are not — they hard-code `/superadmin/...` in four places.

**Files:**
- Move: `client/src/components/superadmin/GroupMembersPanel.jsx` → `client/src/components/chain/GroupMembersPanel.jsx`
- Move: `client/src/components/superadmin/GroupMemberEditor.jsx` → `client/src/components/chain/GroupMemberEditor.jsx`
- Move: `client/src/components/superadmin/__tests__/groupMembersPanel.test.jsx` → `client/src/components/chain/__tests__/groupMembersPanel.test.jsx`
- Modify: `client/src/pages/superadmin/GroupsPage.jsx` (one import line)

**Interfaces:**
- Produces: both components accept `basePath` (default `/superadmin/groups/${groupId}`), living at `components/chain/`. Task 6 imports from there and passes `/group`.

- [ ] **Step 0: Move them out of the superadmin folder first**

They serve two consoles now, and the owner's Team screen importing from
`components/superadmin/` reads as though it is part of the admin console. Move
before editing, so the diff shows a rename rather than a delete-plus-add:

```bash
cd /Users/dashdub/Documents/SaaS/Chain-Product/client
mkdir -p src/components/chain/__tests__
git mv src/components/superadmin/GroupMembersPanel.jsx src/components/chain/GroupMembersPanel.jsx
git mv src/components/superadmin/GroupMemberEditor.jsx src/components/chain/GroupMemberEditor.jsx
git mv src/components/superadmin/__tests__/groupMembersPanel.test.jsx src/components/chain/__tests__/groupMembersPanel.test.jsx
```

Then fix the two import paths that break:

- `client/src/pages/superadmin/GroupsPage.jsx` — `'../../components/superadmin/GroupMembersPanel.jsx'` becomes `'../../components/chain/GroupMembersPanel.jsx'`
- `client/src/components/chain/GroupMembersPanel.jsx` — its own `'./GroupMemberEditor.jsx'` is unchanged, but `'../../api/axiosInstance.js'` still resolves correctly from the new depth (both folders sit at `src/components/<x>/`), so no change is needed there. Verify rather than assume.

Confirm nothing else referenced them:

```bash
grep -rn "components/superadmin/GroupMember" src/ || echo "  no stale imports"
```

Run the moved test to prove the move is clean before changing behaviour:

```bash
npx vitest run src/components/chain/
```
Expected: PASS, unchanged.

- [ ] **Step 1: Write the failing test**

Append to `client/src/components/chain/__tests__/groupMembersPanel.test.jsx`:

```jsx
test('calls the chain-console path when given one', async () => {
  const axios = (await import('../../../api/axiosInstance.js')).default;
  render(<GroupMembersPanel basePath="/group" branches={[]} />);
  await waitFor(() => expect(axios.get).toHaveBeenCalledWith('/group/members'));
});

test('defaults to the superadmin path, so that screen is untouched', async () => {
  const axios = (await import('../../../api/axiosInstance.js')).default;
  render(<GroupMembersPanel groupId="g1" branches={[]} />);
  await waitFor(() => expect(axios.get).toHaveBeenCalledWith('/superadmin/groups/g1/members'));
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd client && npx vitest run src/components/chain/__tests__/groupMembersPanel.test.jsx`
Expected: FAIL — the component always calls the superadmin path.

- [ ] **Step 3: Add the prop to the panel**

In `client/src/components/chain/GroupMembersPanel.jsx`, change the signature and the two calls:

```jsx
/**
 * @param basePath where the member routes live. Superadmin scopes by group id
 *   in the URL; the chain console takes it from the token, so its base is just
 *   '/group'. One component, two mounts — a second copy would drift.
 */
export default function GroupMembersPanel({ groupId, branches = [], basePath }) {
  const root = basePath || `/superadmin/groups/${groupId}`;
```

```jsx
      const { data } = await axios.get(`${root}/members`);
```

```jsx
      await axios.delete(`${root}/members/${id}`);
```

Update the `load` callback's dependency array from `[groupId]` to `[root]`, and pass `basePath={basePath}` down to `<GroupMemberEditor>`.

- [ ] **Step 4: Add the prop to the editor**

In `client/src/components/chain/GroupMemberEditor.jsx`:

```jsx
export default function GroupMemberEditor({ groupId, branches, member, onSaved, onCancel, basePath }) {
  const root = basePath || `/superadmin/groups/${groupId}`;
```

```jsx
      if (member) await axios.patch(`${root}/members/${member._id}`, body);
      else await axios.post(`${root}/members`, body);
```

- [ ] **Step 5: Add the reactivate action to the panel**

Where the panel renders a deactivated member, offer the inverse. Inline `<svg>`, matching the existing button styling in the file:

```jsx
{!m.isActive && (
  <button
    type="button"
    onClick={() => reactivate(m._id)}
    className="rounded-md border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
  >
    Reactivate
  </button>
)}
```

with the handler beside `deactivate`:

```jsx
  const reactivate = async (id) => {
    try {
      await axios.post(`${root}/members/${id}/reactivate`);
      load();
    } catch {
      setError('Could not reactivate that member.');
    }
  };
```

- [ ] **Step 6: Run the tests**

```bash
cd client && npx vitest run src/components/chain/ src/pages/superadmin/
```
Expected: PASS. The superadmin screen must behave exactly as before — that is what the default-path test pins.

- [ ] **Step 7: Commit**

```bash
git add client/src/components/chain/ client/src/pages/superadmin/GroupsPage.jsx
git commit -m "refactor(chain): basePath prop on the member components

They hard-coded /superadmin/... in four places. One component serves both
screens; a second copy would drift. Default keeps the superadmin screen
byte-identical in behaviour."
```

---

## Task 6: The Team screen

**Files:**
- Modify: `client/src/api/group.js`
- Create: `client/src/pages/group/GroupTeamPage.jsx`
- Create: `client/src/components/group/ChangePasswordCard.jsx`
- Modify: `client/src/layouts/GroupLayout.jsx`
- Modify: `client/src/App.jsx`
- Test: `client/src/layouts/__tests__/groupLayoutNav.test.jsx` (append)

**Interfaces:**
- Consumes: `GroupMembersPanel` with `basePath="/group"` (Task 5); `GET /group/members/meta` (Task 2)

- [ ] **Step 1: Write the failing nav test**

Append to `client/src/layouts/__tests__/groupLayoutNav.test.jsx`:

```jsx
describe('Team is the owner\'s alone', () => {
  test('the owner sees it', () => {
    expect(visibleNavFor(null).map((i) => i.label)).toContain('Team');
  });

  test('no executive sees it, whatever they hold', () => {
    // Owner-only is not a permission, so no tick list can reveal it. Showing a
    // tab that 403s reads as a broken app rather than a restricted one.
    const everything = ['overview', 'reports', 'finance', 'finance:approve', 'offers', 'offers:publish', 'branches:enter'];
    expect(visibleNavFor({ permissions: everything }).map((i) => i.label)).not.toContain('Team');
    expect(visibleNavFor({ permissions: [] }).map((i) => i.label)).not.toContain('Team');
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd client && npx vitest run src/layouts/__tests__/groupLayoutNav.test.jsx`
Expected: FAIL — there is no Team item.

- [ ] **Step 3: Add the nav item**

In `client/src/layouts/GroupLayout.jsx`, append to `navItems` after Branches:

```jsx
  {
    to: '/group/team',
    label: 'Team',
    ownerOnly: true,
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-5 w-5">
        <path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="9.5" cy="7" r="3.5" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.5a4 4 0 0 1 0 7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
```

- [ ] **Step 4: Filter on it**

In the same file, in `visibleNavFor`, handle the flag before the permission logic:

```js
export function visibleNavFor(member) {
  if (!member) return navItems;
  const perms = member.permissions || [];
  return navItems.filter((item) => {
    // Owner-only is not a permission — see the spec. No tick reveals it.
    if (item.ownerOnly) return false;
    const key = item.permission;
    if (key.includes(':')) return perms.includes(key);
    return perms.some((p) => p === key || p.startsWith(`${key}:`));
  });
}
```

- [ ] **Step 5: Add the API calls**

In `client/src/api/group.js`:

```js
export const getGroupTeamMeta = () => axiosInstance.get('/group/members/meta').then((r) => r.data);
export const changeOwnPassword = (currentPassword, newPassword) =>
  axiosInstance.post('/group/me/password', { currentPassword, newPassword }).then((r) => r.data);
```

- [ ] **Step 6: Write the page**

Create `client/src/pages/group/GroupTeamPage.jsx`:

```jsx
import { useEffect, useState } from 'react';

import GroupMembersPanel from '../../components/chain/GroupMembersPanel.jsx';
import { getGroupTeamMeta } from '../../api/group.js';

/**
 * The chain owner's Team screen.
 *
 * Renders the same panel superadmin uses, pointed at /group instead. The
 * routes behind it are owner-only and ungrantable, so an executive who somehow
 * reaches this URL gets an empty panel and a 403 from every call — the nav
 * item is hidden from them in the first place.
 */
export default function GroupTeamPage() {
  const [branches, setBranches] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    getGroupTeamMeta()
      .then((d) => setBranches(d.branches || []))
      .catch(() => setError('Could not load your chain details.'));
  }, []);

  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6">
      <header className="mb-4">
        <h1 className="text-lg font-semibold text-gray-900">Team</h1>
        <p className="text-sm text-gray-500">
          The people who can sign in to your chain console. Only you can add or remove them.
        </p>
      </header>
      {error && <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <GroupMembersPanel basePath="/group" branches={branches} />
    </div>
  );
}
```

- [ ] **Step 7: Write the password card**

Create `client/src/components/group/ChangePasswordCard.jsx`:

```jsx
import { useState } from 'react';

import { changeOwnPassword } from '../../api/group.js';

/** Any chain identity changing their own password. No id — the token decides who. */
export default function ChangePasswordCard() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(''); setErr('');
    try {
      await changeOwnPassword(current, next);
      setMsg('Password changed. Your other devices have been signed out.');
      setCurrent(''); setNext('');
    } catch (e2) {
      setErr(e2?.response?.data?.error || 'Could not change your password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-lg border border-gray-200 bg-white p-4">
      <p className="mb-2 text-sm font-medium text-gray-800">Change your password</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <input
          type="password" value={current} onChange={(e) => setCurrent(e.target.value)}
          placeholder="Current password" autoComplete="current-password"
          className="rounded-md border border-gray-300 px-3 py-2 text-sm"
        />
        <input
          type="password" value={next} onChange={(e) => setNext(e.target.value)}
          placeholder="New password (min 8)" autoComplete="new-password"
          className="rounded-md border border-gray-300 px-3 py-2 text-sm"
        />
      </div>
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
      {msg && <p className="mt-2 text-sm text-green-700">{msg}</p>}
      <button
        type="submit" disabled={busy || !current || !next}
        className="mt-3 rounded-md bg-gray-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
      >
        {busy ? 'Saving…' : 'Change password'}
      </button>
    </form>
  );
}
```

Render it at the bottom of `GroupTeamPage`, and also on the console for executives — add it to `GroupHome.jsx` below the existing content so a member who has no Team screen can still reach it.

- [ ] **Step 8: Add the route**

In `client/src/App.jsx`, beside the other group pages:

```jsx
const GroupTeamPage = lazy(() => import('./pages/group/GroupTeamPage.jsx'));
```

and inside the `/group` route block:

```jsx
          <Route path="team" element={<Suspense fallback={<PageLoader />}><GroupTeamPage /></Suspense>} />
```

- [ ] **Step 9: Run everything**

```bash
cd server && npm test 2>&1 | tail -20
cd ../client && npx vitest run 2>&1 | tail -20
```

Expected: no NEW failures. These were already red before this plan started and are not yours to fix:
- server: `analytics.controller internal-punch exclusion`, `brain advisor proxy`
- client: 3× `OwnerLayout.notifications`, 1× `operationalRoleNav`, 1× `roleMatrix` captain

- [ ] **Step 10: Commit**

```bash
git add client/src/pages/group/GroupTeamPage.jsx client/src/components/group/ChangePasswordCard.jsx \
        client/src/layouts/GroupLayout.jsx client/src/App.jsx client/src/api/group.js \
        client/src/layouts/__tests__/groupLayoutNav.test.jsx
git commit -m "feat(chain): the chain owner's Team screen

Same panel superadmin uses, pointed at /group. The nav item is owner-only and
not a permission, so no tick reveals it."
```

---

## Deployment

No migration. No new collection. The routes are additive and the Team nav item is invisible to every account that is not a chain owner. A chain owner who previously had no Team screen now has one.

## Open question carried from the spec

Does 9 Teas want a separate CEO login, or is the group-owner account the CEO seat? Under owner-only, a separate CEO cannot manage the team. It changes who gets created, not what gets built.
