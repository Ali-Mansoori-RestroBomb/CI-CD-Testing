# Chain Multi-Owner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a chain have several owner accounts, created and removed only by superadmin, without letting any owner create, edit or remove another owner.

**Architecture:** Owners become `GroupMember` rows with an immutable `isOwner: true`. Every chain token carries an explicit `chainTier: 'owner' | 'member'`, and `isChainOwner` is the only owner test. Executive-management handlers filter owners out, and owners get a superadmin-only CRUD surface. A one-time migration turns each legacy `RestaurantGroup.owner` into an owner row and revokes the old group-keyed sessions.

**Tech Stack:** Node.js ESM, Express, Mongoose 8, `node:test` and `mongodb-memory-server` (server); React 18, Vite, Vitest and Testing Library (client).

**Spec:** `docs/superpowers/specs/2026-10-04-issue-2-multi-owner-chains-design.md`

## Global Constraints

- **Branch and pushing:** work in `/Users/swatitiwari/Desktop/restrobomb.worktrees/chain-multi-owner` on branch `feat/chain-multi-owner`. Commit locally after each task. **Never push.**
- **Server tests:** `cd server && node --test <file…>`. Server test files import `node:test`.
- **Client tests:** `cd client && npx vitest run <file…>`.
- **Commit trailer:** every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **The owner test:** `chainTier === 'owner'` (via `isChainOwner`) is the only way to decide "is this a chain owner". Never use `role`, and never use the absence of `groupMemberId`.
- **Exact copy.** Use these strings verbatim:
  - LAST_OWNER: `A chain needs at least one active owner. Add another owner first, or deactivate the chain.`
  - Owner 404: `Owner not found`
  - Member 404: `Member not found`
  - Deactivated login: `Account deactivated.`
  - Team owners note: `Owners are added and removed by RestroBomb. Contact support to change who owns this chain.`
  - Team intro: `The people who can sign in to your chain console. Owners can add or remove them.`
- **Pre-existing failures.** Before Task 1, record a baseline: run the chain suite command from Task 1 Step 1 and save the list of failing tests. A test that fails at baseline is not a regression. In a sibling branch with identical chain code, these chain-area tests were seen failing at baseline: `groupLeaderboard` "leaderboard ranks branches by sales", `groupOffers` "item-scoped fan-out rejected 400", `groupSummary` "getGroupSummary sums two branches", and `groupMemberAdmin` "a preset counts as providing permissions".
- **Deviations from the spec**, recorded in the spec in Task 10:
  - The legacy `owner.email` unique index is dropped, not made partial. Nothing writes `owner.email` any more.
  - The "no active owner" check is `migrate-group-owners.js --check`, not `npm run preflight`. Preflight has no database connection.

## Review Focus

1. **Owner A against owner B.** Owner A calls `/group/members/:mid` with owner B's id (PATCH, DELETE, reactivate or reset-password). It must get 404, and B's row, password hash and sessions must not change. The test is in Task 3.
2. **Racing deactivations.** Two superadmins deactivate a chain's last two owners at the same moment. At least one owner must remain active. The deactivate-then-verify logic is in Task 4. Its test runs the two deactivations sequentially against one active owner and expects the second to be refused and reverted.
3. **Executive switching branches.** An executive inside a branch switches to another branch. Today's `role === 'group_member'` check sends their branch token down the owner path. They must get a member branch token. The test is in Task 5.
4. **Legacy tokens.** A token minted before deploy has no `chainTier`. On an owner-only route it must get 403 (test in Task 2). On `/group/resume` it must get 403 "Sign in again…" (test in Task 5).
5. **Migration collisions.** A legacy owner whose email already belongs to an executive must be skipped and reported. The migration must create nothing for that chain, keep going for the other chains, and still revoke that chain's old sessions. The test is in Task 7.

---

### Task 1: Schema — owner flag, optional legacy owner, audit enums

**Files:**
- Modify: `server/src/models/GroupMember.js` (add the field after `branches`, and a new index after the phone index)
- Modify: `server/src/models/RestaurantGroup.js:19-28` (the `owner` subdocument)
- Modify: `server/src/models/ChainAuditLog.js` (the `action` and `target.type` enums)
- Modify: `server/src/models/RestaurantGroup.test.js` (the owner-required assertion)
- Test: `server/src/models/groupMemberOwner.test.js` (new)

**Interfaces:**
- Produces: `GroupMember.isOwner: Boolean` (default `false`, immutable). `ChainAuditLog` gains actions `owner.created|owner.updated|owner.deactivated|owner.reactivated|owner.password_reset` and target type `'owner'`. `RestaurantGroup.owner.*` is no longer required, and `owner.email` is no longer unique.

- [ ] **Step 1: Record the baseline**

Run:
```bash
cd server && node --test $(grep -rlE "GroupMember|RestaurantGroup|group_owner|chainAudit|groupPermissions" src --include='*.test.js') 2>&1 | grep -E "^✖|^ℹ (pass|fail)" > /tmp/chain-baseline.txt; tail -3 /tmp/chain-baseline.txt
```
Keep `/tmp/chain-baseline.txt` and compare against it after every task.

- [ ] **Step 2: Write the failing test**

Create `server/src/models/groupMemberOwner.test.js`:
```js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from './GroupMember.js';
import RestaurantGroup from './RestaurantGroup.js';
import ChainAuditLog from './ChainAuditLog.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([GroupMember.deleteMany({}), RestaurantGroup.deleteMany({})]); });

const gid = () => new mongoose.Types.ObjectId();

test('isOwner defaults to false', async () => {
  const m = await GroupMember.create({ groupId: gid(), email: 'a@x.com', passwordHash: 'h' });
  assert.equal(m.isOwner, false);
});

test('isOwner can be set at creation', async () => {
  const m = await GroupMember.create({ groupId: gid(), email: 'o@x.com', passwordHash: 'h', isOwner: true });
  assert.equal(m.isOwner, true);
});

test('isOwner cannot be flipped by updateOne, findOneAndUpdate or save', async () => {
  const exec = await GroupMember.create({ groupId: gid(), email: 'e@x.com', passwordHash: 'h' });
  await GroupMember.updateOne({ _id: exec._id }, { $set: { isOwner: true } });
  await GroupMember.findOneAndUpdate({ _id: exec._id }, { $set: { isOwner: true } });
  const doc = await GroupMember.findById(exec._id);
  doc.isOwner = true;
  await doc.save();
  assert.equal((await GroupMember.findById(exec._id).lean()).isOwner, false);

  const owner = await GroupMember.create({ groupId: gid(), email: 'o2@x.com', passwordHash: 'h', isOwner: true });
  await GroupMember.updateOne({ _id: owner._id }, { $set: { isOwner: false } });
  assert.equal((await GroupMember.findById(owner._id).lean()).isOwner, true);
});

test('a group can be created without the legacy embedded owner, twice', async () => {
  await RestaurantGroup.syncIndexes();
  await RestaurantGroup.create({ name: 'One' });
  await RestaurantGroup.create({ name: 'Two' });
  assert.equal(await RestaurantGroup.countDocuments(), 2);
});

test('the audit log accepts owner actions and the owner target type', async () => {
  const row = new ChainAuditLog({
    groupId: gid(), actor: { kind: 'superadmin', name: 'Asha' },
    action: 'owner.created', target: { type: 'owner', id: gid(), label: 'Ravi (Owner)' },
  });
  await row.validate();
  for (const action of ['owner.updated', 'owner.deactivated', 'owner.reactivated', 'owner.password_reset']) {
    row.action = action;
    await row.validate();
  }
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `cd server && node --test src/models/groupMemberOwner.test.js`
Expected: FAIL. `isOwner` is undefined, the group create throws `owner.name: Path ... is required`, and the audit validation throws an enum error.

- [ ] **Step 4: Implement**

In `server/src/models/GroupMember.js`, add after the `branches` line:
```js
    /**
     * Chain tier — true for an OWNER of this chain (spec 2026-10-04 §4.1).
     *
     * immutable: set once at creation. Mongoose strips it from every later
     * update and ignores it on save(), so no controller bug can promote an
     * executive or demote an owner. Owners are created only through
     * services/groupOwner.service.js (superadmin and the migration).
     */
    isOwner: { type: Boolean, default: false, immutable: true },
```
and after the phone index:
```js
// Owner listing and the last-owner count.
GroupMemberSchema.index({ groupId: 1, isOwner: 1, isActive: 1 });
```

In `server/src/models/RestaurantGroup.js`, replace the `owner` block (lines 19-28) with:
```js
    /**
     * DEPRECATED — TODO(multi-owner-cleanup). Owners are GroupMember rows with
     * isOwner: true (spec 2026-10-04). Kept only so a rollback to the previous
     * release can still sign in, and as the migration's source. Nothing reads
     * it after deploy; remove one release later together with ownerLastLoginAt.
     */
    owner: {
      name: { type: String },
      email: { type: String, lowercase: true, trim: true },
      phone: { type: String },
      passwordHash: { type: String },
      otpCode: { type: String },
      otpExpiresAt: { type: Date },
      otpAttempts: { type: Number, default: 0 },
      otpLockedUntil: { type: Date },
    },
```

In `server/src/models/ChainAuditLog.js`:
- Add the five owner actions to the `action` enum, after `'member.reactivated', 'member.password_reset',`:
```js
      // Chain owners — written only by superadmin (spec 2026-10-04 §4.4).
      'owner.created', 'owner.updated', 'owner.deactivated', 'owner.reactivated', 'owner.password_reset',
```
- Change the target type enum to `enum: ['member', 'owner', 'expense', 'offer', 'target']`.

In `server/src/models/RestaurantGroup.test.js`, find the test asserting that the owner fields are required. Replace its body so it asserts that `name` is required and that a group with no `owner` validates:
```js
  const g = new RestaurantGroup({});
  const err = g.validateSync();
  assert.ok(err.errors.name, 'name is required');
  assert.equal(err.errors['owner.email'], undefined, 'the legacy owner is optional');
```
Keep the test's existing name if it still describes this; otherwise rename it to `'name is required; the legacy owner is optional'`.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `cd server && node --test src/models/groupMemberOwner.test.js src/models/RestaurantGroup.test.js src/models/groupMember.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/models
git commit -m "feat(chain): GroupMember.isOwner (immutable); legacy group owner optional; owner audit actions

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Explicit chain tier in tokens and gates

**Files:**
- Modify: `server/src/middleware/groupPermissions.middleware.js` (`isChainMember`, `requireChainOwner`, plus new exports)
- Modify: `server/src/middleware/auth.middleware.js` (the `req.user` allow-list, after `groupMemberId`)
- Modify: `server/src/controllers/auth.controller.js` (`buildGroupMemberToken` and the group-owner login token)
- Modify: `server/src/controllers/group.controller.js` (`buildBranchToken`, the owner token in `enterBranch`, the owner token in `resumeGroup`)
- Modify: `server/src/controllers/groupTarget.controller.js:6,83`
- Modify: `server/src/config/groupOwnerOnly.test.js` (the `requireChainOwner` describe)
- Modify: `server/src/middleware/__tests__/groupClaims.test.js`
- Modify: any other test whose owner fixture now fails (rule in Step 6)

**Interfaces:**
- Produces:
  - `isChainOwner(user): boolean` and `isChainMember(user): boolean`, both exported from `groupPermissions.middleware.js`
  - constants `CHAIN_TIER_OWNER = 'owner'` and `CHAIN_TIER_MEMBER = 'member'`
  - `req.user.chainTier: 'owner'|'member'|null`
  - every chain token minted carries `chainTier`

- [ ] **Step 1: Write the failing tests**

In `server/src/config/groupOwnerOnly.test.js`, replace the whole `describe('requireChainOwner', …)` block with:
```js
describe('requireChainOwner', () => {
  test('an owner console token passes', () => {
    assert.equal(runGate({ role: 'group_owner', groupId: 'g1', chainTier: 'owner' }).passed, true);
  });

  test('an owner inside a branch passes, even though it carries groupMemberId', () => {
    assert.equal(runGate({
      role: 'owner', groupId: 'g1', actingAs: 'group', restaurantId: 'r1', groupMemberId: 'o1', chainTier: 'owner',
    }).passed, true);
  });

  test('a pre-deploy owner token with no chainTier is refused', () => {
    const r = runGate({ role: 'group_owner', groupId: 'g1' });
    assert.equal(r.passed, false);
    assert.equal(r.code, 403);
    assert.equal(runGate({ role: 'owner', groupId: 'g1', actingAs: 'group', restaurantId: 'r1' }).passed, false);
  });

  test('a console-session executive is refused', () => {
    const r = runGate({ role: 'group_member', groupId: 'g1', chainTier: 'member', groupPerms: ['overview', 'finance'] });
    assert.equal(r.passed, false);
    assert.equal(r.code, 403);
  });

  test('an executive INSIDE a branch is refused, including the CEO preset whose branch role is owner', () => {
    assert.equal(runGate({ role: 'custom', groupId: 'g1', groupMemberId: 'm1', actingAs: 'group', chainTier: 'member' }).passed, false);
    assert.equal(runGate({ role: 'owner', groupId: 'g1', groupMemberId: 'm1', actingAs: 'group', chainTier: 'member' }).passed, false);
  });

  test('chainTier owner without a groupId is refused', () => {
    assert.equal(runGate({ role: 'owner', restaurantId: 'r1', chainTier: 'owner' }).passed, false);
  });

  test('a non-chain identity is refused', () => {
    assert.equal(runGate({ role: 'owner', restaurantId: 'r1' }).passed, false);
    assert.equal(runGate(undefined).passed, false);
  });
});

describe('chain tier classifiers', () => {
  test('isChainOwner and isChainMember partition every token with a groupId', async () => {
    const { isChainOwner, isChainMember } = await import('../middleware/groupPermissions.middleware.js');
    const owner = { groupId: 'g', chainTier: 'owner' };
    const exec = { groupId: 'g', chainTier: 'member' };
    const legacy = { groupId: 'g', role: 'group_owner' };
    assert.deepEqual([isChainOwner(owner), isChainMember(owner)], [true, false]);
    assert.deepEqual([isChainOwner(exec), isChainMember(exec)], [false, true]);
    assert.deepEqual([isChainOwner(legacy), isChainMember(legacy)], [false, true], 'no tier fails closed onto the tick layer');
    assert.deepEqual([isChainOwner({ role: 'owner' }), isChainMember({ role: 'owner' })], [false, false]);
    assert.deepEqual([isChainOwner(undefined), isChainMember(undefined)], [false, false]);
  });
});
```

In `server/src/middleware/__tests__/groupClaims.test.js`, add `chainTier: 'owner'` to the payload passed to `mkReq` in the first test, and add this assertion after `assert.equal(req.user.access, 'view');`:
```js
  assert.equal(req.user.chainTier, 'owner');
```

Add this to `server/src/controllers/groupMemberLogin.test.js`, which already imports `buildGroupMemberToken`:
```js
test('an executive token says chainTier member', () => {
  const t = buildGroupMemberToken({ _id: 'm1', groupId: 'g1', permissions: ['overview'], email: 'e@x.com' });
  assert.equal(t.chainTier, 'member');
});
```

Add this to `server/src/controllers/groupBranchEntry.test.js`, which already imports `buildBranchToken`:
```js
test('a member branch token says chainTier member', () => {
  const t = buildBranchToken({ _id: 'm1', permissions: [], email: 'e@x.com' },
    { restaurantId: 'r1', role: 'custom', access: 'full', permissions: [] }, { access: 'full' }, 'g1');
  assert.equal(t.chainTier, 'member');
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/config/groupOwnerOnly.test.js src/middleware/__tests__/groupClaims.test.js src/controllers/groupMemberLogin.test.js src/controllers/groupBranchEntry.test.js`
Expected: FAIL. `isChainOwner` is not exported, legacy owner tokens pass the gate, and `chainTier` is undefined.

- [ ] **Step 3: Implement the classifiers and gate**

In `server/src/middleware/groupPermissions.middleware.js`, replace `isChainMember` and its doc comment, and the body of `requireChainOwner`, with:
```js
export const CHAIN_TIER_OWNER = 'owner';
export const CHAIN_TIER_MEMBER = 'member';

/**
 * Is this token a chain OWNER? The ONLY owner test (spec 2026-10-04 §4.2).
 *
 * Positive and explicit: the token must say chainTier 'owner'. Never decide it
 * from `role` (an executive inside a branch can carry the branch role 'owner')
 * or from a missing groupMemberId (owner branch tokens carry one now). A token
 * minted before this field existed has no tier and is therefore NOT an owner.
 */
export function isChainOwner(user) {
  return Boolean(user?.groupId) && user?.chainTier === CHAIN_TIER_OWNER;
}

/**
 * Anything in a chain that is not provably an owner is an executive, so an
 * unknown or missing tier fails CLOSED onto the tick layer below.
 */
export function isChainMember(user) {
  return Boolean(user?.groupId) && !isChainOwner(user);
}
```
and the body of `requireChainOwner` becomes:
```js
export function requireChainOwner(req, res, next) {
  if (isChainOwner(req.user)) return next();
  return res.status(403).json({
    // Generic on purpose: this gate covers member management, history and
    // target decisions alike.
    error: 'Only the chain owner can do this.',
    code: 'CHAIN_OWNER_ONLY',
  });
}
```
Keep `requireChainOwner`'s existing doc comment, but change its last paragraph to say it checks `isChainOwner`.

In `server/src/middleware/auth.middleware.js`, add to the `req.user` allow-list right after `groupMemberId: decoded.groupMemberId || null,`:
```js
      // Chain tier (spec 2026-10-04). Without it every owner reads as an
      // executive — this object is an allow-list, see groupPerms above.
      chainTier: decoded.chainTier || null,
```

- [ ] **Step 4: Stamp the tier on every chain token minted today**

In `server/src/controllers/auth.controller.js`:
- In `buildGroupMemberToken`, add `chainTier: 'member',` after `restaurantId: null,`.
- In the group-owner login block (`if (roleHint === 'owner') {`), add `chainTier: 'owner',` to the `signToken({ … })` object after `restaurantId: null,`.

In `server/src/controllers/group.controller.js`:
- In `buildBranchToken`, add `chainTier: 'member',` after `groupMemberId: String(member._id),`.
- In `enterBranch`'s owner `signToken({ … })`, add `chainTier: 'owner',` after `groupId: group._id.toString(),`.
- In `resumeGroup`'s owner `signToken({ … })`, add `chainTier: 'owner',` after `restaurantId: null,`.

In `server/src/controllers/groupTarget.controller.js`:
- Change the import to `import { isChainOwner } from '../middleware/groupPermissions.middleware.js';`.
- Replace lines 81-83 with:
```js
    // Owners write directly; anyone else in the chain proposes.
    const isOwner = isChainOwner(req.user);
```

- [ ] **Step 5: Run the task's tests**

Run: `cd server && node --test src/config/groupOwnerOnly.test.js src/middleware/__tests__/groupClaims.test.js src/controllers/groupMemberLogin.test.js src/controllers/groupBranchEntry.test.js src/middleware/groupPermissions.middleware.test.js src/middleware/__tests__/requireGroupContext.test.js`
Expected: PASS. If `groupPermissions.middleware.test.js` fails on an owner fixture, apply the Step 6 rule to it.

- [ ] **Step 6: Bring owner fixtures up to the new token shape**

Run the baseline command from Task 1 Step 1 again and compare it with `/tmp/chain-baseline.txt`. For every **new** failure, open the test file and apply this rule:
- Any object literal that stands for the chain owner gains `chainTier: 'owner'`. That means `role: 'group_owner'` with a `groupId`, or `role: 'owner'` with `actingAs: 'group'` and no `groupMemberId`. Change nothing else.
- Any literal for an executive (`role: 'group_member'`, or a branch token with `groupMemberId`) gains `chainTier: 'member'`.

Expected files, from the classifier callers: `src/services/chainAuditActor.test.js`, `src/services/chainAudit.service.test.js`, `src/controllers/chainAuditGaps.test.js`, `chainAuditMembers.test.js`, `chainAuditMoney.test.js`, `chainAuditRead.test.js`, `groupTarget.controller.test.js`, `groupTargetOwner.test.js`, `groupOwnPasswordRoundtrip.test.js`, `groupTeam.controller.test.js`, `groupTeamTenancy.test.js` and `groupMarketing.controller.test.js`. Re-run until the failures match the baseline exactly.

- [ ] **Step 7: Commit**

```bash
git add server/src
git commit -m "feat(chain): explicit chainTier on every chain token; requireChainOwner is a positive check

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Close the escalation on the executive surface

**Files:**
- Modify: `server/src/controllers/groupAdmin.controller.js` (`createMember`, `listMembers`, `updateMember`, `deactivateMember`, `reactivateMember`, `resetMemberPassword`)
- Test: `server/src/controllers/groupOwnerEscalation.test.js` (new)

**Interfaces:**
- Consumes: `GroupMember.isOwner` (Task 1), and `chainTier` on `req.user` (Task 2).
- Produces: `EXECUTIVES_ONLY` (exported const `{ isOwner: { $ne: true } }`) in `groupAdmin.controller.js`. Every executive handler 404s on an owner id.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupOwnerEscalation.test.js`:
```js
// Spec 2026-10-04 §4.3 — no owner can mint, edit, reset or remove a peer
// through the executive surface, on either the chain or the superadmin path.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Session from '../models/Session.js';
import {
  listMyMembers, createMyMember, updateMyMember, deactivateMyMember,
  reactivateMyMember, resetMyMemberPassword,
} from './groupTeam.controller.js';
import { updateMember, deactivateMember, resetMemberPassword, listMembers, buildMemberPayload, pickProvided } from './groupAdmin.controller.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
const run = async (handler, req) => { const res = mkRes(); await handler(req, res, (e) => { throw e; }); return res; };

let chain, ownerA, ownerB, exec;
beforeEach(async () => {
  await Promise.all([GroupMember.deleteMany({}), RestaurantGroup.deleteMany({}), Session.deleteMany({})]);
  chain = await RestaurantGroup.create({ name: 'Chain' });
  ownerA = await GroupMember.create({ groupId: chain._id, email: 'a@x.com', passwordHash: 'hash-a', isOwner: true, title: 'Owner' });
  ownerB = await GroupMember.create({ groupId: chain._id, email: 'b@x.com', passwordHash: 'hash-b', isOwner: true, title: 'Owner' });
  exec = await GroupMember.create({ groupId: chain._id, email: 'cfo@x.com', passwordHash: 'hash-c', title: 'CFO' });
  await Session.create({ userId: ownerB._id, userModel: 'RestaurantGroup', tokenHash: 'b-session' });
});

const asOwnerA = (mid, body = {}) => ({
  user: { id: String(ownerA._id), role: 'group_owner', groupId: String(chain._id), chainTier: 'owner', email: 'a@x.com' },
  params: { mid: String(mid) }, body, headers: {}, ip: '1.1.1.1',
});
const asSuperadmin = (mid, body = {}) => ({
  user: { id: String(new mongoose.Types.ObjectId()), role: 'root', displayName: 'Root' },
  params: { id: String(chain._id), mid: String(mid) }, body, headers: {}, ip: '1.1.1.1',
});

test('builder and picker never carry isOwner', () => {
  const payload = buildMemberPayload({ email: 'x@x.com', isOwner: true }, String(chain._id));
  assert.equal('isOwner' in payload, false);
  assert.equal('isOwner' in pickProvided({ isOwner: true, name: 'n' }, payload), false);
});

test('an owner creating a member with isOwner:true gets an executive', async () => {
  const res = await run(createMyMember, asOwnerA('', { email: 'peer@x.com', password: 'secret123', isOwner: true }));
  assert.equal(res.code, 201);
  const row = await GroupMember.findOne({ email: 'peer@x.com' }).lean();
  assert.equal(row.isOwner, false);
});

test('an owner cannot promote an executive through PATCH', async () => {
  await run(updateMyMember, asOwnerA(exec._id, { isOwner: true, name: 'Promoted?' }));
  assert.equal((await GroupMember.findById(exec._id).lean()).isOwner, false);
});

test('owner A cannot touch owner B through any executive handler', async () => {
  for (const [handler, body] of [
    [updateMyMember, { name: 'Hijacked', email: 'evil@x.com' }],
    [deactivateMyMember, {}],
    [reactivateMyMember, {}],
    [resetMyMemberPassword, { password: 'attacker-pass' }],
  ]) {
    const res = await run(handler, asOwnerA(ownerB._id, body));
    assert.equal(res.code, 404, handler.name);
    assert.equal(res.body.error, 'Member not found');
  }
  const b = await GroupMember.findById(ownerB._id).lean();
  assert.equal(b.email, 'b@x.com');
  assert.equal(b.passwordHash, 'hash-b');
  assert.equal(b.isActive, true);
  assert.equal(await Session.countDocuments({ userId: ownerB._id, isRevoked: false }), 1);
});

test('the superadmin executive routes also refuse owner ids', async () => {
  for (const [handler, body] of [[updateMember, { name: 'x' }], [deactivateMember, {}], [resetMemberPassword, { password: 'whatever12' }]]) {
    const res = await run(handler, asSuperadmin(ownerB._id, body));
    assert.equal(res.code, 404, handler.name);
  }
});

test('member lists never include owners', async () => {
  const mine = await run(listMyMembers, asOwnerA(''));
  assert.deepEqual(mine.body.members.map((m) => m.email), ['cfo@x.com']);
  const admin = await run(listMembers, asSuperadmin(''));
  assert.deepEqual(admin.body.members.map((m) => m.email), ['cfo@x.com']);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/controllers/groupOwnerEscalation.test.js`
Expected: FAIL. Owner B is editable and deactivatable, and the lists include the owners.

- [ ] **Step 3: Implement**

In `server/src/controllers/groupAdmin.controller.js`, add above `export async function listMembers`:
```js
/**
 * The executive surface never sees an owner (spec 2026-10-04 §4.3). Owners have
 * their own superadmin-only routes (groupOwners.controller.js). Without this
 * filter, owner A could reset owner B's password through /group/members/:mid —
 * an account takeover between peers. 404, not 403, so the response does not
 * reveal which tier an id belongs to.
 */
export const EXECUTIVES_ONLY = { isOwner: { $ne: true } };
```
Then make these changes:
- `listMembers`: `GroupMember.find({ groupId: req.params.id, ...EXECUTIVES_ONLY })`.
- `createMember`: after `payload.createdBy = req.user?.id;` add `payload.isOwner = false; // never from the body`.
- `updateMember`: both queries use `{ _id: req.params.mid, groupId: req.params.id, ...EXECUTIVES_ONLY }`. That is the `existing` pre-read and the `findOneAndUpdate`.
- `deactivateMember`, `reactivateMember` and `resetMemberPassword`: each `findOneAndUpdate` filter becomes `{ _id: req.params.mid, groupId: req.params.id, ...EXECUTIVES_ONLY }`.

`updateMember` calls `assertIdentityFree` before the lookup, so an owner id with a free email still reaches the filtered `findOneAndUpdate` and returns 404. Do not reorder the calls.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd server && node --test src/controllers/groupOwnerEscalation.test.js src/controllers/groupTeamTenancy.test.js src/controllers/groupMemberLifecycle.test.js src/controllers/groupEscalationGuards.test.js src/controllers/groupMemberAdmin.test.js src/controllers/chainAuditMembers.test.js`
Expected: PASS, except for any baseline failures.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers
git commit -m "fix(chain): executive handlers never touch an owner row; isOwner never from a body

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Superadmin owner management

**Files:**
- Create: `server/src/services/groupOwner.service.js`
- Create: `server/src/controllers/groupOwners.controller.js`
- Modify: `server/src/controllers/groupAdmin.controller.js` (`emailTaken`, `listGroups`, `createGroup`, `getGroup`; delete `resetGroupPassword`)
- Modify: `server/src/routes/superadmin.routes.js:42-51` (owner routes; remove the group reset-password route; fix the stale comment)
- Modify: `server/src/controllers/__tests__/groupAdmin.controller.test.js` (`createGroup` expectations)
- Test: `server/src/controllers/groupOwners.controller.test.js` (new)

**Interfaces:**
- Consumes: `assertIdentityFree(email, phone, excludeId)`, `revokeMemberSessions(memberId)` and `EXECUTIVES_ONLY` from `groupAdmin.controller.js`; `record(req, entry)` from `chainAudit.service.js`.
- Produces (`groupOwner.service.js`):
  - `OWNER_PRIVATE_FIELDS: string`
  - `ownerLabel(o): string`
  - `createOwnerRow({ groupId, name, email, phone, title, passwordHash, createdBy, lastLoginAt }): Promise<GroupMember>`
  - `listOwners(groupId): Promise<object[]>`, oldest first, private fields excluded
  - `countActiveOwners(groupId): Promise<number>`
- Produces (`groupOwners.controller.js`): `listGroupOwners`, `createGroupOwner`, `updateGroupOwner`, `deactivateGroupOwner`, `reactivateGroupOwner`, `resetGroupOwnerPassword`, and `buildOwnerPayload(body)`.
- Produces (HTTP):
  - `GET|POST /superadmin/groups/:id/owners`
  - `PATCH|DELETE /superadmin/groups/:id/owners/:oid`
  - `POST /superadmin/groups/:id/owners/:oid/reactivate`
  - `POST /superadmin/groups/:id/owners/:oid/reset-password`
  - `GET /superadmin/groups/:id` returns `owners: [...]` instead of `owner`
  - `GET /superadmin/groups` rows carry `ownerEmail` and `ownerCount`

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupOwners.controller.test.js`:
```js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Session from '../models/Session.js';
import ChainAuditLog from '../models/ChainAuditLog.js';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { comparePassword } from '../services/auth.service.js';
import {
  listGroupOwners, createGroupOwner, updateGroupOwner, deactivateGroupOwner,
  reactivateGroupOwner, resetGroupOwnerPassword,
} from './groupOwners.controller.js';
import { createGroup, getGroup, listGroups } from './groupAdmin.controller.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
const run = async (handler, req) => { const res = mkRes(); let err; await handler(req, res, (e) => { err = e; }); if (err) { res.code = err.status || 500; res.body = { error: err.message }; } return res; };
const admin = { id: String(new mongoose.Types.ObjectId()), role: 'root', displayName: 'Asha' };
const req = (params, body = {}) => ({ user: admin, params, body, headers: {}, ip: '1.1.1.1' });

let chain;
beforeEach(async () => {
  await Promise.all([GroupMember, RestaurantGroup, Session, ChainAuditLog, Restaurant, Staff].map((m) => m.deleteMany({})));
  chain = await RestaurantGroup.create({ name: 'Chain' });
});
const gid = () => String(chain._id);
const addOwner = (body) => run(createGroupOwner, req({ id: gid() }, { password: 'secret123', ...body }));

test('create: owner row with empty access, default title, audit row, no hash in the response', async () => {
  const res = await addOwner({ name: 'Ravi', email: 'Ravi@X.com', phone: '+91 98765 43210' });
  assert.equal(res.code, 201);
  assert.equal(res.body.owner.passwordHash, undefined);
  const row = await GroupMember.findOne({ email: 'ravi@x.com' }).lean();
  assert.equal(row.isOwner, true);
  assert.equal(row.title, 'Owner');
  assert.equal(row.phone, '9876543210');
  assert.deepEqual([row.permissions, row.branches], [[], []]);
  assert.ok(await comparePassword('secret123', row.passwordHash));
  const audit = await ChainAuditLog.findOne({ action: 'owner.created' }).lean();
  assert.equal(audit.actor.kind, 'superadmin');
  assert.equal(audit.target.type, 'owner');
});

test('create: needs an identity and a password; refuses a taken email; 404 for a missing group', async () => {
  assert.equal((await addOwner({ name: 'No id' })).code, 400);
  assert.equal((await run(createGroupOwner, req({ id: gid() }, { email: 'a@x.com', password: 'short' }))).code, 400);
  await GroupMember.create({ groupId: chain._id, email: 'taken@x.com', passwordHash: 'h' });
  assert.equal((await addOwner({ email: 'taken@x.com' })).code, 409);
  assert.equal((await run(createGroupOwner, req({ id: String(new mongoose.Types.ObjectId()) }, { email: 'n@x.com', password: 'secret123' }))).code, 404);
});

test('list returns owners only, oldest first, without secrets', async () => {
  await addOwner({ email: 'first@x.com' });
  await addOwner({ email: 'second@x.com' });
  await GroupMember.create({ groupId: chain._id, email: 'cfo@x.com', passwordHash: 'h' });
  const res = await run(listGroupOwners, req({ id: gid() }));
  assert.deepEqual(res.body.owners.map((o) => o.email), ['first@x.com', 'second@x.com']);
  assert.equal(res.body.owners[0].passwordHash, undefined);
});

test('update: edits identity fields only; unchanged email is not a clash; executive id is 404', async () => {
  const { body } = await addOwner({ name: 'Old', email: 'o@x.com' });
  const oid = String(body.owner._id);
  const res = await run(updateGroupOwner, req({ id: gid(), oid }, { name: 'New', email: 'o@x.com', title: 'Co-founder', isOwner: false, permissions: ['finance'] }));
  assert.equal(res.code, 200);
  const row = await GroupMember.findById(oid).lean();
  assert.deepEqual([row.name, row.title, row.isOwner, row.permissions], ['New', 'Co-founder', true, []]);
  const exec = await GroupMember.create({ groupId: chain._id, email: 'cfo@x.com', passwordHash: 'h' });
  assert.equal((await run(updateGroupOwner, req({ id: gid(), oid: String(exec._id) }, { name: 'x' }))).code, 404);
  assert.equal((await run(updateGroupOwner, req({ id: gid(), oid }, { email: '' }))).code, 400, 'removing the only identity is refused');
});

test('deactivate: refuses the last active owner of an active chain and leaves them active', async () => {
  const { body } = await addOwner({ email: 'solo@x.com' });
  const res = await run(deactivateGroupOwner, req({ id: gid(), oid: String(body.owner._id) }));
  assert.equal(res.code, 409);
  assert.equal(res.body.code, 'LAST_OWNER');
  assert.equal(res.body.error, 'A chain needs at least one active owner. Add another owner first, or deactivate the chain.');
  assert.equal((await GroupMember.findById(body.owner._id).lean()).isActive, true);
});

test('deactivate: allowed with a second owner — revokes sessions, audits; then the remaining one is protected', async () => {
  const a = (await addOwner({ email: 'a@x.com' })).body.owner;
  const b = (await addOwner({ email: 'b@x.com' })).body.owner;
  await Session.create({ userId: a._id, userModel: 'RestaurantGroup', tokenHash: 'ta' });
  const first = await run(deactivateGroupOwner, req({ id: gid(), oid: String(a._id) }));
  assert.equal(first.code, 200);
  assert.equal(await Session.countDocuments({ userId: a._id, isRevoked: false }), 0);
  assert.ok(await ChainAuditLog.exists({ action: 'owner.deactivated' }));
  const second = await run(deactivateGroupOwner, req({ id: gid(), oid: String(b._id) }));
  assert.equal(second.code, 409, 'the sequential half of a race leaves one owner standing');
  assert.equal((await GroupMember.findById(b._id).lean()).isActive, true);
});

test('deactivate: the last owner of an INACTIVE chain may go', async () => {
  const { body } = await addOwner({ email: 'solo@x.com' });
  await RestaurantGroup.updateOne({ _id: chain._id }, { $set: { isActive: false } });
  assert.equal((await run(deactivateGroupOwner, req({ id: gid(), oid: String(body.owner._id) }))).code, 200);
});

test('reactivate restores the account but not sessions; reset-password revokes sessions', async () => {
  const a = (await addOwner({ email: 'a@x.com' })).body.owner;
  await addOwner({ email: 'b@x.com' });
  await run(deactivateGroupOwner, req({ id: gid(), oid: String(a._id) }));
  const r = await run(reactivateGroupOwner, req({ id: gid(), oid: String(a._id) }));
  assert.equal(r.code, 200);
  assert.equal((await GroupMember.findById(a._id).lean()).isActive, true);
  await Session.create({ userId: a._id, userModel: 'RestaurantGroup', tokenHash: 'ta2' });
  const p = await run(resetGroupOwnerPassword, req({ id: gid(), oid: String(a._id) }, { password: 'brand-new-1' }));
  assert.equal(p.code, 200);
  assert.ok(await comparePassword('brand-new-1', (await GroupMember.findById(a._id).lean()).passwordHash));
  assert.equal(await Session.countDocuments({ userId: a._id, isRevoked: false }), 0);
  assert.ok(await ChainAuditLog.exists({ action: 'owner.password_reset' }));
  assert.ok(await ChainAuditLog.exists({ action: 'owner.reactivated' }));
});

test('createGroup creates the first owner row and no embedded owner; getGroup and listGroups show owners', async () => {
  const res = await run(createGroup, req({}, { name: 'New Chain', ownerName: 'Meera', ownerEmail: 'Meera@X.com', ownerPhone: '9876500000', password: 'secret123' }));
  assert.equal(res.code, 201);
  const g = await RestaurantGroup.findById(res.body.id).lean();
  assert.equal(g.owner?.email, undefined);
  const owner = await GroupMember.findOne({ groupId: g._id, isOwner: true }).lean();
  assert.equal(owner.email, 'meera@x.com');
  const detail = await run(getGroup, req({ id: String(g._id) }));
  assert.deepEqual(detail.body.owners.map((o) => o.email), ['meera@x.com']);
  assert.equal(detail.body.owner, undefined);
  const list = await run(listGroups, req({}));
  const row = list.body.groups.find((x) => x.id === String(g._id));
  assert.deepEqual([row.ownerEmail, row.ownerCount], ['meera@x.com', 1]);
});

test('createGroup refuses an identity already used by an executive, and leaves no group behind', async () => {
  await GroupMember.create({ groupId: chain._id, email: 'cfo@x.com', passwordHash: 'h' });
  const before = await RestaurantGroup.countDocuments();
  const res = await run(createGroup, req({}, { name: 'Dup', ownerName: 'X', ownerEmail: 'cfo@x.com', ownerPhone: '9876500001', password: 'secret123' }));
  assert.equal(res.code, 409);
  assert.equal(await RestaurantGroup.countDocuments(), before);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/controllers/groupOwners.controller.test.js`
Expected: FAIL with `Cannot find module './groupOwners.controller.js'`.

- [ ] **Step 3: Create the service**

Create `server/src/services/groupOwner.service.js`:
```js
import GroupMember from '../models/GroupMember.js';

/**
 * Chain owners (spec 2026-10-04). An owner is a GroupMember with isOwner: true.
 * This file is the ONLY place that creates one — superadmin routes, createGroup,
 * the migration and the seed scripts all come through createOwnerRow.
 */
export const OWNER_PRIVATE_FIELDS = '-passwordHash -otpCode -otpExpiresAt -otpAttempts -otpLockedUntil';

export const ownerLabel = (o) => `${o.name || o.email || o.phone || 'Owner'}${o.title ? ` (${o.title})` : ''}`;

export async function createOwnerRow({ groupId, name, email, phone, title, passwordHash, createdBy = null, lastLoginAt }) {
  return GroupMember.create({
    groupId,
    name,
    email: email || undefined,
    phone: phone || undefined,
    title: title || 'Owner',
    passwordHash,
    isOwner: true,
    // Owners bypass the tick layer and enter branches through the group's own
    // links, so neither list means anything for them. Stored empty, not absent.
    permissions: [],
    branches: [],
    createdBy,
    ...(lastLoginAt ? { lastLoginAt } : {}),
  });
}

export function listOwners(groupId) {
  return GroupMember.find({ groupId, isOwner: true })
    .select(OWNER_PRIVATE_FIELDS).sort({ createdAt: 1, _id: 1 }).lean();
}

export function countActiveOwners(groupId) {
  return GroupMember.countDocuments({ groupId, isOwner: true, isActive: true });
}
```

- [ ] **Step 4: Create the controller**

Create `server/src/controllers/groupOwners.controller.js`:
```js
import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import { normalizeStaffPhone } from '../models/Staff.js';
import { hashPassword } from '../services/auth.service.js';
import { record } from '../services/chainAudit.service.js';
import {
  OWNER_PRIVATE_FIELDS, ownerLabel, createOwnerRow, listOwners, countActiveOwners,
} from '../services/groupOwner.service.js';
import { assertIdentityFree, revokeMemberSessions } from './groupAdmin.controller.js';

/**
 * Superadmin-only owner management (spec 2026-10-04 §4.4). Mounted under
 * /superadmin/groups/:id/owners behind requirePermission('restaurants'). There
 * is deliberately no chain-side route: only we mint or remove an owner.
 */

const LAST_OWNER_MESSAGE = 'A chain needs at least one active owner. Add another owner first, or deactivate the chain.';

/** Identity fields only. Tier, access, password and status are never read from here. */
export function buildOwnerPayload(body = {}) {
  return {
    name: typeof body.name === 'string' ? body.name.trim() : undefined,
    email: typeof body.email === 'string' && body.email.trim() ? body.email.trim().toLowerCase() : undefined,
    phone: body.phone ? normalizeStaffPhone(body.phone) || undefined : undefined,
    title: typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 60) : undefined,
  };
}

const ownerFilter = (req) => ({ _id: req.params.oid, groupId: req.params.id, isOwner: true });
const auditTarget = (o) => ({ type: 'owner', id: o._id, label: ownerLabel(o) });

export async function listGroupOwners(req, res, next) {
  try {
    res.json({ owners: await listOwners(req.params.id) });
  } catch (err) { next(err); }
}

export async function createGroupOwner(req, res, next) {
  try {
    if (!(await RestaurantGroup.exists({ _id: req.params.id }))) return res.status(404).json({ error: 'Group not found' });
    const p = buildOwnerPayload(req.body);
    if (!p.email && !p.phone) return res.status(400).json({ error: 'An owner needs an email or a phone number to sign in with.' });
    const { password } = req.body || {};
    if (!password || String(password).length < 8) return res.status(400).json({ error: 'A password of at least 8 characters is required.' });
    await assertIdentityFree(p.email, p.phone);
    const created = await createOwnerRow({
      groupId: req.params.id, ...p, passwordHash: await hashPassword(password), createdBy: req.user?.id,
    });
    const owner = await GroupMember.findById(created._id).select(OWNER_PRIVATE_FIELDS).lean();
    await record(req, { groupId: req.params.id, action: 'owner.created', target: auditTarget(owner) });
    res.status(201).json({ owner });
  } catch (err) { next(err); }
}

export async function updateGroupOwner(req, res, next) {
  try {
    const owner = await GroupMember.findOne(ownerFilter(req));
    if (!owner) return res.status(404).json({ error: 'Owner not found' });
    const body = req.body || {};
    const p = buildOwnerPayload(body);
    const nextEmail = 'email' in body ? p.email : owner.email;
    const nextPhone = 'phone' in body ? p.phone : owner.phone;
    if (!nextEmail && !nextPhone) return res.status(400).json({ error: 'An owner needs an email or a phone number to sign in with.' });
    // Only CHANGED identities are checked: re-sending your own email is not a clash.
    await assertIdentityFree(
      'email' in body && p.email !== owner.email ? p.email : null,
      'phone' in body && p.phone !== owner.phone ? p.phone : null,
      owner._id,
    );
    if ('name' in body) owner.name = p.name;
    if ('email' in body) owner.email = p.email;
    if ('phone' in body) owner.phone = p.phone;
    if ('title' in body) owner.title = p.title || 'Owner';
    await owner.save();
    const out = await GroupMember.findById(owner._id).select(OWNER_PRIVATE_FIELDS).lean();
    await record(req, { groupId: req.params.id, action: 'owner.updated', target: auditTarget(out) });
    res.json({ owner: out });
  } catch (err) { next(err); }
}

/**
 * Deactivate, then verify. Counting first and then deactivating lets two
 * concurrent requests each see "one other owner left" and remove both. Here
 * each request deactivates first and re-counts: if no active owner remains on
 * an active chain, it puts its own owner back. Two racing requests can at
 * worst both revert — never both succeed.
 */
export async function deactivateGroupOwner(req, res, next) {
  try {
    const owner = await GroupMember.findOneAndUpdate(
      { ...ownerFilter(req), isActive: true },
      { $set: { isActive: false, deactivatedAt: new Date() } },
      { new: true },
    ).select(OWNER_PRIVATE_FIELDS);
    if (!owner) {
      const existing = await GroupMember.findOne(ownerFilter(req)).select(OWNER_PRIVATE_FIELDS).lean();
      if (!existing) return res.status(404).json({ error: 'Owner not found' });
      return res.json({ owner: existing }); // already inactive — idempotent
    }
    const group = await RestaurantGroup.findById(req.params.id).select('isActive').lean();
    if (group?.isActive !== false && (await countActiveOwners(req.params.id)) === 0) {
      await GroupMember.updateOne({ _id: owner._id }, { $set: { isActive: true, deactivatedAt: null } });
      return res.status(409).json({ error: LAST_OWNER_MESSAGE, code: 'LAST_OWNER' });
    }
    await revokeMemberSessions(owner._id);
    await record(req, { groupId: req.params.id, action: 'owner.deactivated', target: auditTarget(owner) });
    res.json({ owner });
  } catch (err) { next(err); }
}

export async function reactivateGroupOwner(req, res, next) {
  try {
    const owner = await GroupMember.findOneAndUpdate(
      ownerFilter(req), { $set: { isActive: true, deactivatedAt: null } }, { new: true },
    ).select(OWNER_PRIVATE_FIELDS);
    if (!owner) return res.status(404).json({ error: 'Owner not found' });
    // Sessions stay revoked, same as executives: a killed token must not return.
    await record(req, { groupId: req.params.id, action: 'owner.reactivated', target: auditTarget(owner) });
    res.json({ owner });
  } catch (err) { next(err); }
}

export async function resetGroupOwnerPassword(req, res, next) {
  try {
    const { password } = req.body || {};
    if (!password || String(password).length < 8) return res.status(400).json({ error: 'A password of at least 8 characters is required.' });
    const owner = await GroupMember.findOneAndUpdate(
      ownerFilter(req), { $set: { passwordHash: await hashPassword(password) } }, { new: true },
    ).select(OWNER_PRIVATE_FIELDS);
    if (!owner) return res.status(404).json({ error: 'Owner not found' });
    await revokeMemberSessions(owner._id);
    await record(req, { groupId: req.params.id, action: 'owner.password_reset', target: auditTarget(owner) });
    res.json({ ok: true });
  } catch (err) { next(err); }
}
```

- [ ] **Step 5: Rewrite the group create, read and list paths, and remove the legacy reset**

In `server/src/controllers/groupAdmin.controller.js`:
- Add these imports:
```js
import { createOwnerRow, listOwners, ownerLabel } from '../services/groupOwner.service.js';
```
- In `emailTaken`, drop the `RestaurantGroup` lookup. Owners are GroupMember rows now, and `assertIdentityFree` checks those:
```js
async function emailTaken(email) {
  const rx = emailRegexExact(email);
  const [r, s] = await Promise.all([
    Restaurant.findOne({ 'owner.email': rx }).select('_id').lean(),
    Staff.findOne({ email: rx }).select('_id').lean(),
  ]);
  return Boolean(r || s);
}
```
  Also update the `assertIdentityFree` doc comment: it reuses `emailTaken` (restaurant owners and staff) and checks every GroupMember, owners included.
- Replace `listGroups`:
```js
export async function listGroups(req, res, next) {
  try {
    const groups = await RestaurantGroup.find().select('name branches isActive createdAt').lean();
    const owners = await GroupMember.find({ groupId: { $in: groups.map((g) => g._id) }, isOwner: true, isActive: true })
      .select('groupId email phone name').sort({ createdAt: 1, _id: 1 }).lean();
    const byGroup = new Map();
    for (const o of owners) {
      const k = String(o.groupId);
      if (!byGroup.has(k)) byGroup.set(k, []);
      byGroup.get(k).push(o);
    }
    res.json({ groups: groups.map((g) => {
      const own = byGroup.get(String(g._id)) || [];
      return { id: String(g._id), name: g.name, ownerEmail: own[0]?.email || own[0]?.phone || null, ownerName: own[0]?.name || null, ownerCount: own.length, branchCount: g.branches?.length || 0, isActive: g.isActive, createdAt: g.createdAt };
    }) });
  } catch (err) { next(err); }
}
```
- Replace `createGroup`:
```js
export async function createGroup(req, res, next) {
  try {
    const { name, ownerName, ownerEmail, ownerPhone, password } = req.body;
    if (!name || !ownerName || !ownerEmail || !ownerPhone || !password) return res.status(400).json({ error: 'Missing required fields' });
    if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    const email = String(ownerEmail).trim().toLowerCase();
    const phone = normalizeStaffPhone(ownerPhone) || undefined;
    await assertIdentityFree(email, phone);
    const group = await RestaurantGroup.create({ name, createdBy: req.user?.id });
    let owner;
    try {
      owner = await createOwnerRow({ groupId: group._id, name: ownerName, email, phone, passwordHash: await hashPassword(password), createdBy: req.user?.id });
    } catch (err) {
      // No ownerless chain left behind by a failed first owner.
      await RestaurantGroup.deleteOne({ _id: group._id });
      throw err;
    }
    await record(req, { groupId: group._id, action: 'owner.created', target: { type: 'owner', id: owner._id, label: ownerLabel(owner) } });
    res.status(201).json({ id: String(group._id), name: group.name });
  } catch (err) { next(err); }
}
```
- In `getGroup`, replace the `owner: { … },` line with:
```js
      owners: await listOwners(group._id),
```
- Delete the whole `resetGroupPassword` function.

`assertIdentityFree` is declared later in the same file with `export async function`. Hoisting makes it callable from `createGroup`.

- [ ] **Step 6: Routes**

In `server/src/routes/superadmin.routes.js`:
- Add `import * as groupOwners from '../controllers/groupOwners.controller.js';` beside the `groupAdmin` import.
- Delete the line `router.post('/groups/:id/reset-password', …)`.
- Replace the comment `// Chain executives (CEO/CFO/CMO/COO/R&D). Superadmin provisions them; the group owner's own self-serve Team screen is a later slice.` with `// Chain executives. Superadmin and the chain's owners (via /group/members) manage them.`
- After the `/group-role-presets/:key` line, add:
```js
// Chain OWNERS — superadmin only; there is no chain-side equivalent (spec 2026-10-04).
router.get('/groups/:id/owners', ...requirePermission('restaurants'), groupOwners.listGroupOwners);
router.post('/groups/:id/owners', ...requirePermission('restaurants'), groupOwners.createGroupOwner);
router.patch('/groups/:id/owners/:oid', validateObjectId('oid'), ...requirePermission('restaurants'), groupOwners.updateGroupOwner);
router.delete('/groups/:id/owners/:oid', validateObjectId('oid'), ...requirePermission('restaurants'), groupOwners.deactivateGroupOwner);
router.post('/groups/:id/owners/:oid/reactivate', validateObjectId('oid'), ...requirePermission('restaurants'), groupOwners.reactivateGroupOwner);
router.post('/groups/:id/owners/:oid/reset-password', validateObjectId('oid'), ...requirePermission('restaurants'), groupOwners.resetGroupOwnerPassword);
```

- [ ] **Step 7: Update the legacy `createGroup` test**

In `server/src/controllers/__tests__/groupAdmin.controller.test.js`, the test "createGroup rejects an email already used by a branch owner" stays. If any assertion reads `group.owner.email` after a successful create, change it to read the owner row: `(await GroupMember.findOne({ groupId: <id>, isOwner: true }).lean()).email`. Remove any test that calls `resetGroupPassword`.

- [ ] **Step 8: Run the tests**

Run: `cd server && node --test src/controllers/groupOwners.controller.test.js src/controllers/__tests__/groupAdmin.controller.test.js src/controllers/groupOwnerEscalation.test.js`
Expected: PASS.

Then run: `grep -rn "resetGroupPassword" server/src`
Expected: no matches.

- [ ] **Step 9: Commit**

```bash
git add server/src
git commit -m "feat(chain): superadmin owner management; createGroup makes the first owner row

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Owner identity — login, branch entry, resume, console me, password

**Files:**
- Modify: `server/src/controllers/auth.controller.js` (`buildGroupMemberToken`; `login` chain blocks at ~278-355)
- Modify: `server/src/controllers/group.controller.js` (`getGroupMe`, `enterBranch`, `resumeGroup`; new `buildOwnerBranchToken`)
- Modify: `server/src/controllers/groupTeam.controller.js` (`changeMyPassword`, `getTeamMeta`)
- Modify: `server/src/controllers/__tests__/groupLogin.test.js`, `server/src/controllers/__tests__/groupResume.test.js`, `server/src/controllers/groupOwnPasswordRoundtrip.test.js`, `server/src/controllers/__tests__/group.controller.test.js` (owner fixtures)
- Test: `server/src/controllers/groupOwnerIdentity.test.js` (new)

**Interfaces:**
- Consumes: `isChainOwner` (Task 2), `createOwnerRow` and `listOwners` (Task 4).
- Produces:
  - `buildGroupMemberToken(member)`: an owner row gets `role 'group_owner'`, `chainTier 'owner'` and `groupPerms []`; otherwise the token is unchanged with `chainTier 'member'`.
  - `buildOwnerBranchToken(owner, link, groupId, rid)` in `group.controller.js`.
  - `GET /group/me` adds `tier: 'owner'|'member'` and `me: { name, title } | null`. `member` stays (null for owners).
  - `GET /group/members/meta` adds `owners: [{ _id, name, title, email, phone, lastLoginAt, isActive }]`.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/groupOwnerIdentity.test.js`:
```js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import Session from '../models/Session.js';
import { hashPassword, verifyToken, comparePassword } from '../services/auth.service.js';
import { createOwnerRow } from '../services/groupOwner.service.js';
import { login } from './auth.controller.js';
import { enterBranch, resumeGroup, getGroupMe } from './group.controller.js';
import { changeMyPassword, getTeamMeta } from './groupTeam.controller.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() {
  return { code: 200, body: null, cookies: [],
    status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; },
    cookie(...a) { this.cookies.push(a); return this; }, clearCookie() { return this; } };
}
const run = async (h, req) => { const res = mkRes(); await h({ headers: {}, ip: '1.1.1.1', ...req }, res, (e) => { throw e; }); return res; };

let chain, branchA, branchB, ownerA, ownerB, exec;
beforeEach(async () => {
  await Promise.all([GroupMember, RestaurantGroup, Restaurant, Session].map((m) => m.deleteMany({})));
  branchA = await Restaurant.create({ name: 'A', city: 'Pune', owner: { name: 'o', email: `ra${Date.now()}@x.com`, phone: '1', passwordHash: 'h' } });
  branchB = await Restaurant.create({ name: 'B', city: 'Pune', owner: { name: 'o', email: `rb${Date.now()}@x.com`, phone: '2', passwordHash: 'h' } });
  chain = await RestaurantGroup.create({ name: 'Chain', branches: [{ restaurantId: branchA._id, access: 'full' }, { restaurantId: branchB._id, access: 'view' }] });
  ownerA = await createOwnerRow({ groupId: chain._id, name: 'Asha', email: 'asha@x.com', phone: '9876500011', passwordHash: await hashPassword('secret123') });
  ownerB = await createOwnerRow({ groupId: chain._id, name: 'Bala', email: 'bala@x.com', passwordHash: await hashPassword('secret456'), title: 'Co-founder' });
  exec = await GroupMember.create({ groupId: chain._id, name: 'Cfo', email: 'cfo@x.com', passwordHash: await hashPassword('secret789'), permissions: ['overview'],
    branches: [{ restaurantId: branchA._id, role: 'custom', access: 'full' }, { restaurantId: branchB._id, role: 'custom', access: 'full' }] });
});

const tokenOf = (res) => verifyToken(res.cookies[0][1]);
const ownerUser = (o) => ({ id: String(o._id), role: 'group_owner', groupId: String(chain._id), chainTier: 'owner', email: o.email });

test('an owner signs in by email and by phone and gets an owner console token for their own row', async () => {
  for (const id of ['asha@x.com', '9876500011']) {
    const res = await run(login, { body: { email: id, password: 'secret123', role: 'owner' } });
    assert.equal(res.code, 200, id);
    assert.equal(res.body.kind, 'group');
    assert.equal(res.body.user.role, 'group_owner');
    const t = tokenOf(res);
    assert.deepEqual([t.id, t.chainTier, t.role, t.groupId], [String(ownerA._id), 'owner', 'group_owner', String(chain._id)]);
    assert.deepEqual(t.groupPerms, []);
  }
});

test('an executive signs in with chainTier member', async () => {
  const t = tokenOf(await run(login, { body: { email: 'cfo@x.com', password: 'secret789' } }));
  assert.deepEqual([t.role, t.chainTier], ['group_member', 'member']);
});

test('a deactivated owner cannot sign in; a deactivated chain refuses both tiers', async () => {
  await GroupMember.updateOne({ _id: ownerB._id }, { $set: { isActive: false } });
  assert.equal((await run(login, { body: { email: 'bala@x.com', password: 'secret456' } })).code, 401);
  await RestaurantGroup.updateOne({ _id: chain._id }, { $set: { isActive: false } });
  for (const [email, password] of [['asha@x.com', 'secret123'], ['cfo@x.com', 'secret789']]) {
    const res = await run(login, { body: { email, password } });
    assert.equal(res.code, 403, email);
    assert.equal(res.body.error, 'Account deactivated.');
  }
});

test('an owner enters a branch as themselves, with the link\'s access, and resumes to the owner console', async () => {
  const entered = await run(enterBranch, { user: ownerUser(ownerA), params: { rid: String(branchB._id) } });
  assert.equal(entered.code, 200);
  const bt = tokenOf(entered);
  assert.deepEqual([bt.id, bt.role, bt.chainTier, bt.groupMemberId, bt.access], [String(ownerA._id), 'owner', 'owner', String(ownerA._id), 'view']);
  assert.ok(await Session.exists({ userId: ownerA._id, userModel: 'Restaurant' }));

  const resumed = await run(resumeGroup, { user: { ...bt } });
  assert.equal(resumed.code, 200);
  const rt = tokenOf(resumed);
  assert.deepEqual([rt.id, rt.role, rt.chainTier], [String(ownerA._id), 'group_owner', 'owner']);
});

test('a deactivated owner cannot enter a branch or resume', async () => {
  const bt = tokenOf(await run(enterBranch, { user: ownerUser(ownerA), params: { rid: String(branchA._id) } }));
  await GroupMember.updateOne({ _id: ownerA._id }, { $set: { isActive: false } });
  assert.equal((await run(enterBranch, { user: ownerUser(ownerA), params: { rid: String(branchA._id) } })).code, 403);
  assert.equal((await run(resumeGroup, { user: bt })).code, 403);
});

test('an executive switching branches from INSIDE a branch gets a member token, never an owner one', async () => {
  const execBranch = { id: String(exec._id), role: 'custom', restaurantId: String(branchA._id), actingAs: 'group',
    groupId: String(chain._id), groupMemberId: String(exec._id), chainTier: 'member' };
  const res = await run(enterBranch, { user: execBranch, params: { rid: String(branchB._id) } });
  assert.equal(res.code, 200);
  const t = tokenOf(res);
  assert.deepEqual([t.role, t.chainTier, t.id], ['custom', 'member', String(exec._id)]);
});

test('a pre-deploy owner branch token (no groupMemberId) cannot resume', async () => {
  const legacy = { id: String(chain._id), role: 'owner', groupId: String(chain._id), actingAs: 'group', restaurantId: String(branchA._id) };
  const res = await run(resumeGroup, { user: legacy });
  assert.equal(res.code, 403);
  assert.match(res.body.error, /Sign in again/);
});

test('getGroupMe reports the tier and the caller\'s own profile', async () => {
  const o = await run(getGroupMe, { user: ownerUser(ownerB) });
  assert.deepEqual([o.body.tier, o.body.member, o.body.me], ['owner', null, { name: 'Bala', title: 'Co-founder' }]);
  const e = await run(getGroupMe, { user: { id: String(exec._id), role: 'group_member', groupId: String(chain._id), chainTier: 'member' } });
  assert.equal(e.body.tier, 'member');
  assert.deepEqual(e.body.member.permissions, ['overview']);
});

test('an owner changes their own password on their own row only', async () => {
  const res = await run(changeMyPassword, { user: ownerUser(ownerA), body: { currentPassword: 'secret123', newPassword: 'changed-99' } });
  assert.equal(res.code, 200);
  assert.ok(await comparePassword('changed-99', (await GroupMember.findById(ownerA._id).lean()).passwordHash));
  assert.ok(await comparePassword('secret456', (await GroupMember.findById(ownerB._id).lean()).passwordHash));
});

test('team meta lists the chain\'s owners without secrets', async () => {
  const res = await run(getTeamMeta, { user: ownerUser(ownerA) });
  assert.deepEqual(res.body.owners.map((o) => o.email), ['asha@x.com', 'bala@x.com']);
  assert.equal(res.body.owners[0].passwordHash, undefined);
  assert.ok(!res.body.owners.some((o) => o.email === 'cfo@x.com'));
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/controllers/groupOwnerIdentity.test.js`
Expected: FAIL. Owner login returns 401 (the owner path still reads `RestaurantGroup.owner`), `tier` is undefined, and `owners` is undefined.

- [ ] **Step 3: Tokens and login**

In `server/src/controllers/auth.controller.js`, replace `buildGroupMemberToken` with:
```js
/**
 * The CONSOLE JWT claims for any chain identity — owner or executive (spec
 * 2026-10-04 §4.2). The tier comes only from the row's immutable isOwner, so an
 * executive's token can never say group_owner or chainTier 'owner'.
 */
export function buildGroupMemberToken(member) {
  const owner = member.isOwner === true;
  return {
    id: String(member._id),
    role: owner ? 'group_owner' : GROUP_MEMBER_ROLE,
    groupId: String(member.groupId),
    restaurantId: null,
    chainTier: owner ? 'owner' : 'member',
    // Owners bypass the chain tick layer; their row stores no ticks anyway.
    groupPerms: owner ? [] : (member.permissions || []),
    email: member.email,
  };
}
```
In `login`:
- Delete the whole block that begins with the comment `// Chain group owner (owner tab only).` and ends with its closing `}`. That is the `if (roleHint === 'owner') { … }` block reading `RestaurantGroup.findOne({ 'owner.email': … })`.
- In the chain-executive block, replace the comment above `if (!matches.length) {` with:
```js
    // Chain identities — owners AND executives (spec 2026-10-04) — resolve
    // after restaurant owners and staff. assertIdentityFree keeps chain and
    // branch identities disjoint, so the order never decides between two
    // accounts. Not gated on roleHint: the chip is a hint, never a gate.
```
- Replace the inner `if (member && (await comparePassword(…))) { … }` body with:
```js
      if (member && (await comparePassword(password, member.passwordHash))) {
        const chain = await RestaurantGroup.findById(member.groupId).select('isActive').lean();
        if (!chain || chain.isActive === false) return res.status(403).json({ error: 'Account deactivated.' });
        const claims = buildGroupMemberToken(member);
        const token = signToken(claims);
        await createSession(token, member._id, 'RestaurantGroup', null, req);
        setAuthCookie(res, AUTH_COOKIE, token, DEFAULT_JWT_EXPIRY_MS);
        GroupMember.updateOne({ _id: member._id }, { $set: { lastLoginAt: new Date() } }).catch(() => {});
        return res.json({
          kind: 'group',
          user: {
            id: member._id,
            role: claims.role,
            groupId: member.groupId,
            email: member.email,
            name: member.name,
            title: member.title,
          },
        });
      }
```
Keep the `RestaurantGroup` import: it is still used here.

- [ ] **Step 4: Branch entry, resume and me**

In `server/src/controllers/group.controller.js`:
- Add `import { isChainOwner } from '../middleware/groupPermissions.middleware.js';`.
- Add after `buildBranchToken`:
```js
/**
 * The branch token for a chain OWNER (spec 2026-10-04 §4.2). Names the person
 * (id + groupMemberId) so audit and session revocation are per-owner, and says
 * chainTier 'owner' so requireChainOwner still passes inside the branch.
 */
export function buildOwnerBranchToken(owner, link, groupId, rid) {
  return {
    id: String(owner._id),
    role: 'owner',
    restaurantId: String(rid),
    actingAs: 'group',
    groupId: String(groupId),
    groupMemberId: String(owner._id),
    chainTier: 'owner',
    access: link.access,
    email: owner.email,
  };
}
```
- In `enterBranch`:
  - Replace `if (req.user?.role === 'group_member') {` with `if (!isChainOwner(req.user)) {`. Anything not provably an owner takes the executive path, including an executive's branch token switching branches.
  - Change the member lookup's `_id: req.user.id` to `_id: req.user.groupMemberId || req.user.id`.
  - Replace everything after that `if` block's closing brace up to the end of the `try` with:
```js
    const owner = await GroupMember.findOne({
      _id: req.user.groupMemberId || req.user.id, groupId: group._id, isOwner: true, isActive: true,
    });
    if (!owner) return res.status(403).json({ error: 'Your chain account is not active.' });
    const token = signToken(buildOwnerBranchToken(owner, link, group._id, rid));
    await createLoginSession(token, owner._id, 'Restaurant', rid, req);
    setAuthCookie(res, AUTH_COOKIE, token, 7 * 24 * 60 * 60 * 1000);
    // The owner genuinely does enter as an unrestricted owner; saying so
    // explicitly means the client never has to assume it.
    res.json({ token, restaurantId: rid, access: link.access, branchName: resto.name, role: 'owner', modulePerms: [] });
```
- Replace the whole body of `resumeGroup`'s `try` with:
```js
    if (!(req.user?.groupId && req.user?.actingAs === 'group')) {
      return res.status(403).json({ error: 'Not in a group branch session.' });
    }
    // Every branch token minted since 2026-10-04 names its person. One that
    // does not is a pre-deploy owner token: send them through login rather than
    // guess who they are.
    if (!req.user.groupMemberId) {
      return res.status(403).json({ error: 'Sign in again to return to your chain console.' });
    }
    const group = await RestaurantGroup.findById(req.user.groupId).select('isActive').lean();
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (group.isActive === false) return res.status(403).json({ error: 'Account deactivated.' });
    const row = await GroupMember.findOne({ _id: req.user.groupMemberId, groupId: req.user.groupId, isActive: true });
    if (!row) return res.status(403).json({ error: 'Your chain account is not active.' });
    // Come back as the SAME tier you left as — never upgraded on the way.
    if ((row.isOwner === true) !== isChainOwner(req.user)) {
      return res.status(403).json({ error: 'Your chain account is not active.' });
    }
    const claims = buildGroupMemberToken(row);
    const token = signToken(claims);
    await createLoginSession(token, row._id, 'RestaurantGroup', null, req);
    setAuthCookie(res, AUTH_COOKIE, token, 7 * 24 * 60 * 60 * 1000);
    res.json({
      user: {
        id: String(row._id), role: claims.role, groupId: String(row.groupId),
        email: row.email, name: row.name, title: row.title,
      },
    });
```
- In `getGroupMe`, replace the `// Absent for the group owner…` block through the `res.json({ … })` with:
```js
    const tier = isChainOwner(req.user) ? 'owner' : 'member';
    const row = await GroupMember.findOne({ _id: req.user.groupMemberId || req.user.id, groupId: group._id })
      .select('name title permissions branches').lean().catch(() => null);
    // `member` keeps its old contract — the executive's grant, null for an owner.
    const member = tier === 'member' && row
      ? { title: row.title, permissions: row.permissions || [], branches: (row.branches || []).map((b) => String(b.restaurantId)) }
      : null;

    res.json({
      group: { id: String(group._id), name: group.name, logo: group.logo || null },
      branches,
      tier,
      me: row ? { name: row.name || null, title: row.title || null } : null,
      member,
    });
```

- [ ] **Step 5: Password and team meta**

In `server/src/controllers/groupTeam.controller.js`:
- Add `import { listOwners } from '../services/groupOwner.service.js';`.
- Remove `isChainMember` from the import list if nothing else uses it.
- Replace the body of `changeMyPassword`'s `try` from `// Two identities reach this route…` through `else account.owner.passwordHash = nextHash;` with:
```js
    // Owners and executives are both GroupMember rows (spec 2026-10-04), and
    // every chain token names its person — groupMemberId inside a branch, id
    // in the console.
    const account = await GroupMember.findOne({
      _id: req.user.groupMemberId || req.user.id, groupId: req.user.groupId, isActive: true,
    });
    if (!account) return res.status(404).json({ error: 'Account not found' });

    if (!(await comparePassword(String(currentPassword || ''), String(account.passwordHash || '')))) {
      return res.status(401).json({ error: 'That is not your current password.' });
    }

    account.passwordHash = await hashPassword(newPassword);
```
  Keep the following `await account.save();` and the session revocation unchanged.
- In `getTeamMeta`, add this to the `res.json({ … })` object after `branches`:
```js
      owners: (await listOwners(req.user.groupId)).map((o) => ({
        _id: o._id, name: o.name || null, title: o.title || 'Owner', email: o.email || null,
        phone: o.phone || null, lastLoginAt: o.lastLoginAt || null, isActive: o.isActive !== false,
      })),
```

- [ ] **Step 6: Move the existing tests to owner rows**

Apply these changes:
- **`server/src/controllers/__tests__/groupLogin.test.js`**: replace the `RestaurantGroup.create({ … owner: … })` fixture with:
```js
  const g = await RestaurantGroup.create({ name: 'Kebab Co' });
  await createOwnerRow({ groupId: g._id, name: 'G', email: 'group@x.com', passwordHash: await hashPassword('secret12') });
```
  Import `createOwnerRow` from `'../../services/groupOwner.service.js'`. The assertions are unchanged.
- **`server/src/controllers/__tests__/groupResume.test.js`**:
  - In `seed()`, create the group without `owner`, then create `const o = await createOwnerRow({ groupId: g._id, name: 'G', email: \`g${Date.now()}@x.com\`, passwordHash: 'h' });` and return `{ g, rA, o }`.
  - In the first test, set the user to `{ role: 'owner', groupId: String(g._id), actingAs: 'group', restaurantId: String(rA._id), access: 'full', id: String(o._id), groupMemberId: String(o._id), chainTier: 'owner' }` and assert `res.body.user.id === String(o._id)`.
  - In the "404 when group no longer exists" test, add `groupMemberId: String(new mongoose.Types.ObjectId())` to the user.
- **`server/src/controllers/groupOwnPasswordRoundtrip.test.js`**: where the chain OWNER's account is created through `RestaurantGroup.create({ owner: { passwordHash } })` and the owner request uses `id: group._id`, create the owner with `createOwnerRow` instead. Use `{ id: String(owner._id), role: 'group_owner', groupId: String(group._id), chainTier: 'owner' }` and assert against the owner row's `passwordHash`. Session fixtures keyed on `group._id` become keyed on `owner._id`.
- **`server/src/controllers/__tests__/group.controller.test.js`**: any `enterBranch`/`resumeGroup` call made as the owner (user id = group id) gets an owner row from `createOwnerRow`, and the user becomes `{ id: String(owner._id), role: 'group_owner', groupId, chainTier: 'owner' }`. Owner branch-token assertions expect `id` to be the owner row id.

- [ ] **Step 7: Run the tests**

Run: `cd server && node --test src/controllers/groupOwnerIdentity.test.js src/controllers/__tests__/groupLogin.test.js src/controllers/__tests__/groupResume.test.js src/controllers/groupOwnPasswordRoundtrip.test.js src/controllers/__tests__/group.controller.test.js src/controllers/groupBranchEntry.test.js src/controllers/groupMemberLogin.test.js src/controllers/groupTeamTenancy.test.js`
Expected: PASS.

Then run: `grep -n "owner.email\|owner.passwordHash\|role === 'group_member'" server/src/controllers/auth.controller.js server/src/controllers/group.controller.js server/src/controllers/groupTeam.controller.js`
Expected: no group-owner matches. Restaurant-owner `restaurant.owner.email` lines in `auth.controller.js` are fine.

- [ ] **Step 8: Commit**

```bash
git add server/src
git commit -m "feat(chain): owners sign in, enter branches and resume as their own GroupMember row

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Audit actor names the owner

**Files:**
- Modify: `server/src/services/chainAudit.service.js` (`resolveActor`)
- Modify: `server/src/services/chainAuditActor.test.js`

**Interfaces:**
- Consumes: `isChainOwner` and `isChainMember` (Task 2), and owner rows (Task 1).
- Produces: `resolveActor(req)` gives an owner `{ kind: 'owner', id: <owner row _id>, name, title }`. It falls back to the legacy `group.owner` name with `id = groupId` only when no owner row matches.

- [ ] **Step 1: Write the failing tests**

Add to `server/src/services/chainAuditActor.test.js`. It already connects to an in-memory Mongo; reuse its setup and import `createOwnerRow` from `'./groupOwner.service.js'`:
```js
test('two owners of one chain resolve to themselves, console and branch alike', async () => {
  const g = await RestaurantGroup.create({ name: 'Two owners' });
  const a = await createOwnerRow({ groupId: g._id, name: 'Asha', email: `asha${Date.now()}@x.com`, passwordHash: 'h' });
  const b = await createOwnerRow({ groupId: g._id, name: 'Bala', email: `bala${Date.now()}@x.com`, passwordHash: 'h', title: 'Co-founder' });
  const console_ = await resolveActor({ user: { id: String(a._id), role: 'group_owner', groupId: String(g._id), chainTier: 'owner' } });
  assert.deepEqual([console_.kind, String(console_.id), console_.name, console_.title], ['owner', String(a._id), 'Asha', 'Owner']);
  const branch = await resolveActor({ user: { id: String(b._id), role: 'owner', groupId: String(g._id), actingAs: 'group', groupMemberId: String(b._id), chainTier: 'owner' } });
  assert.deepEqual([branch.kind, String(branch.id), branch.name, branch.title], ['owner', String(b._id), 'Bala', 'Co-founder']);
});

test('an owner token whose row is missing falls back to the legacy group owner name', async () => {
  const g = await RestaurantGroup.create({ name: 'Legacy', owner: { name: 'Old Owner', email: `old${Date.now()}@x.com`, phone: '1', passwordHash: 'h' } });
  const actor = await resolveActor({ user: { id: String(g._id), role: 'group_owner', groupId: String(g._id), chainTier: 'owner' } });
  assert.deepEqual([actor.kind, String(actor.id), actor.name], ['owner', String(g._id), 'Old Owner']);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/services/chainAuditActor.test.js`
Expected: FAIL. The owner resolves to `id = groupId` and to the legacy name.

- [ ] **Step 3: Implement**

In `server/src/services/chainAudit.service.js`:
- Add `import mongoose from 'mongoose';`.
- Change the middleware import to `import { isChainOwner, isChainMember } from '../middleware/groupPermissions.middleware.js';`.
- Replace the `else if (isChainMember(u)) { … } else if (u.groupId) { … }` chain with:
```js
  } else if (isChainOwner(u)) {
    // kind stays 'owner' — the tier the actor acted as (spec 2026-10-04 §4.5);
    // the id and name are now the PERSON, not the chain.
    const oid = u.groupMemberId || u.id;
    const o = mongoose.isValidObjectId(oid)
      ? await GroupMember.findOne({ _id: oid, groupId: u.groupId, isOwner: true }).select('name email title').lean().catch(() => null)
      : null;
    if (o) {
      actor = { kind: 'owner', id: o._id, name: o.name || o.email || 'Chain owner', title: o.title || 'Owner' };
    } else {
      // No owner row (an unmigrated chain): the legacy single owner.
      const g = await RestaurantGroup.findById(u.groupId).select('owner.name owner.email').lean().catch(() => null);
      actor = { kind: 'owner', id: u.groupId || null, name: g?.owner?.name || g?.owner?.email || u.email || 'Chain owner', title: 'Owner' };
    }
  } else if (isChainMember(u)) {
    const m = await GroupMember.findById(u.groupMemberId || u.id).select('name title').lean().catch(() => null);
    actor = { kind: 'member', id: u.groupMemberId || u.id || null, name: m?.name || u.email || 'Chain member', title: m?.title || '' };
```
The final `else` (non-chain identities) is unchanged.

- [ ] **Step 4: Run the audit suites**

Run: `cd server && node --test src/services/chainAuditActor.test.js src/services/chainAudit.service.test.js src/controllers/chainAuditGaps.test.js src/controllers/chainAuditMembers.test.js src/controllers/chainAuditMoney.test.js src/controllers/chainAuditRead.test.js src/controllers/groupTargetOwner.test.js src/controllers/groupTarget.controller.test.js`
Expected: PASS, except for baseline failures.

Some of these tests assert `actor.id === groupId` for an owner fixture that has **no** owner row. They still pass through the legacy fallback. Do not change those assertions.

- [ ] **Step 5: Commit**

```bash
git add server/src/services
git commit -m "feat(chain): audit rows name the acting owner, not the chain

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Migration — legacy owners to owner rows

**Files:**
- Create: `server/src/scripts/migrate-group-owners.js`
- Test: `server/src/scripts/migrate-group-owners.test.js`

**Interfaces:**
- Consumes: `createOwnerRow` (Task 4), and `normalizeStaffPhone` from `models/Staff.js`.
- Produces:
  - `migrateOneGroup(rawGroup): Promise<{ groupId, name, status: 'created'|'created_without_phone'|'exists'|'no_owner'|'collision', reason?, sessionsRevoked }>`
  - `runMigration(): Promise<{ results, indexDropped }>`
  - `findGroupsWithoutActiveOwner(): Promise<{ groupId, name }[]>`
  - `dropLegacyOwnerEmailIndex(): Promise<boolean>`
  - CLI `node src/scripts/migrate-group-owners.js [--check]`

- [ ] **Step 1: Write the failing test**

Create `server/src/scripts/migrate-group-owners.test.js`:
```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('migrate-group-owners', () => {
  let mongod, RestaurantGroup, GroupMember, Session, Staff, m;

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    RestaurantGroup = (await import('../models/RestaurantGroup.js')).default;
    GroupMember = (await import('../models/GroupMember.js')).default;
    Session = (await import('../models/Session.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    m = await import('./migrate-group-owners.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await Promise.all([RestaurantGroup, GroupMember, Session, Staff].map((x) => x.deleteMany({}))); });

  // Raw insert: the legacy shape, as it sits in production.
  const legacy = async (extra = {}) => {
    const { insertedId } = await RestaurantGroup.collection.insertOne({
      name: 'Legacy', isActive: true, branches: [], createdAt: new Date(),
      owner: { name: 'Old Owner', email: 'Old@X.com', phone: '+91 98765-43210', passwordHash: 'legacy-hash' },
      ownerLastLoginAt: new Date('2026-09-01'), ...extra,
    });
    return insertedId;
  };

  test('creates one owner row with the copied hash and normalised identity, and revokes group-keyed sessions', async () => {
    const id = await legacy();
    await Session.create({ userId: id, userModel: 'RestaurantGroup', tokenHash: 'old-console' });
    await Session.create({ userId: id, userModel: 'Restaurant', tokenHash: 'old-branch' });
    const { results } = await m.runMigration();
    assert.equal(results[0].status, 'created');
    assert.equal(results[0].sessionsRevoked, 2);
    const o = await GroupMember.findOne({ groupId: id }).lean();
    assert.deepEqual([o.isOwner, o.email, o.phone, o.passwordHash, o.name, o.title], [true, 'old@x.com', '9876543210', 'legacy-hash', 'Old Owner', 'Owner']);
    assert.equal(o.lastLoginAt.toISOString(), '2026-09-01T00:00:00.000Z');
  });

  test('is idempotent', async () => {
    await legacy();
    await m.runMigration();
    const second = await m.runMigration();
    assert.equal(second.results[0].status, 'exists');
    assert.equal(await GroupMember.countDocuments(), 1);
  });

  test('an email already held by an executive is skipped and reported; other chains still migrate', async () => {
    const clash = await legacy();
    await GroupMember.create({ groupId: new mongoose.Types.ObjectId(), email: 'old@x.com', passwordHash: 'h' });
    await Session.create({ userId: clash, userModel: 'RestaurantGroup', tokenHash: 'clash-session' });
    const ok = await legacy({ owner: { name: 'Fine', email: 'fine@x.com', phone: '9876500002', passwordHash: 'h2' } });
    const { results } = await m.runMigration();
    const byId = Object.fromEntries(results.map((r) => [r.groupId, r]));
    assert.deepEqual([byId[String(clash)].status, byId[String(clash)].reason], ['collision', 'email']);
    assert.equal(byId[String(clash)].sessionsRevoked, 1, 'old sessions die even when the row cannot be made');
    assert.equal(await GroupMember.countDocuments({ groupId: clash }), 0);
    assert.equal(byId[String(ok)].status, 'created');
  });

  test('a phone held elsewhere is dropped, not fatal — the owner still signs in by email', async () => {
    const id = await legacy();
    await Staff.collection.insertOne({ name: 's', phone: '9876543210', restaurantId: new mongoose.Types.ObjectId(), role: 'cashier', passwordHash: 'h' });
    const { results } = await m.runMigration();
    assert.equal(results[0].status, 'created_without_phone');
    const o = await GroupMember.findOne({ groupId: id }).lean();
    assert.equal(o.phone, undefined);
    assert.equal(o.email, 'old@x.com');
  });

  test('a group with no legacy owner reports no_owner and the check lists it', async () => {
    const id = await legacy({ owner: undefined });
    const { results } = await m.runMigration();
    assert.equal(results[0].status, 'no_owner');
    assert.deepEqual((await m.findGroupsWithoutActiveOwner()).map((g) => g.groupId), [String(id)]);
  });

  test('drops the legacy unique owner.email index', async () => {
    await RestaurantGroup.collection.createIndex({ 'owner.email': 1 }, { unique: true });
    await legacy();
    const { indexDropped } = await m.runMigration();
    assert.equal(indexDropped, true);
    const idx = await RestaurantGroup.collection.indexes();
    assert.equal(idx.some((i) => i.key['owner.email'] === 1), false);
    assert.equal(await m.dropLegacyOwnerEmailIndex(), false, 'second run finds nothing to drop');
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/scripts/migrate-group-owners.test.js`
Expected: FAIL with `Cannot find module './migrate-group-owners.js'`.

- [ ] **Step 3: Implement**

Create `server/src/scripts/migrate-group-owners.js`:
```js
import mongoose from 'mongoose';
import RestaurantGroup from '../models/RestaurantGroup.js';
import GroupMember from '../models/GroupMember.js';
import Session from '../models/Session.js';
import Staff, { normalizeStaffPhone } from '../models/Staff.js';
import { createOwnerRow } from '../services/groupOwner.service.js';

/**
 * One-time migration for chain multi-owner (spec 2026-10-04 §7). Idempotent.
 *
 * For every chain: if it has no owner row yet, copy the legacy embedded
 * RestaurantGroup.owner into one (password hash copied as-is, so the old
 * password keeps working). Then — for EVERY chain, migrated or not — revoke the
 * sessions keyed on the group's own _id: those are pre-deploy owner tokens,
 * which carry no chainTier and must not linger. Finally drop the legacy unique
 * index on owner.email (nothing writes that field any more, and a unique index
 * on a missing field collides on the second ownerless chain).
 *
 * Run once, from a single process, right after deploy:
 *   cd server && node src/scripts/migrate-group-owners.js
 * Read-only health check afterwards (exit 1 if any active chain has no active owner):
 *   cd server && node src/scripts/migrate-group-owners.js --check
 */

async function revokeGroupKeyedSessions(groupId) {
  const r = await Session.updateMany({ userId: groupId, isRevoked: false }, { $set: { isRevoked: true, revokedAt: new Date() } });
  return r.modifiedCount || 0;
}

export async function migrateOneGroup(g) {
  const base = { groupId: String(g._id), name: g.name };
  let status;
  let reason;
  if (await GroupMember.exists({ groupId: g._id, isOwner: true })) {
    status = 'exists';
  } else if (!g.owner?.email || !g.owner?.passwordHash) {
    status = 'no_owner';
  } else {
    const email = String(g.owner.email).trim().toLowerCase();
    let phone = g.owner.phone ? normalizeStaffPhone(g.owner.phone) || undefined : undefined;
    if (await GroupMember.exists({ email })) {
      status = 'collision';
      reason = 'email';
    } else {
      if (phone && ((await GroupMember.exists({ phone })) || (await Staff.exists({ phone })))) phone = undefined;
      await createOwnerRow({
        groupId: g._id, name: g.owner.name, email, phone, passwordHash: g.owner.passwordHash,
        createdBy: g.createdBy || null, lastLoginAt: g.ownerLastLoginAt,
      });
      status = phone || !g.owner.phone ? 'created' : 'created_without_phone';
    }
  }
  const sessionsRevoked = await revokeGroupKeyedSessions(g._id);
  return { ...base, status, ...(reason ? { reason } : {}), sessionsRevoked };
}

export async function dropLegacyOwnerEmailIndex() {
  let indexes;
  try { indexes = await RestaurantGroup.collection.indexes(); } catch { return false; }
  const legacy = indexes.find((i) => i.key && i.key['owner.email'] === 1);
  if (!legacy) return false;
  await RestaurantGroup.collection.dropIndex(legacy.name);
  return true;
}

export async function runMigration() {
  const results = [];
  // Raw driver read: the schema no longer requires the legacy owner, and this
  // must see exactly what is stored.
  for await (const g of RestaurantGroup.collection.find({})) {
    results.push(await migrateOneGroup(g));
  }
  const indexDropped = await dropLegacyOwnerEmailIndex();
  return { results, indexDropped };
}

export async function findGroupsWithoutActiveOwner() {
  const groups = await RestaurantGroup.find({ isActive: { $ne: false } }).select('name').lean();
  const missing = [];
  for (const g of groups) {
    if (!(await GroupMember.exists({ groupId: g._id, isOwner: true, isActive: true }))) {
      missing.push({ groupId: String(g._id), name: g.name });
    }
  }
  return missing;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(uri);
  if (process.argv.includes('--check')) {
    const missing = await findGroupsWithoutActiveOwner();
    if (missing.length) console.error('Active chains with NO active owner (they cannot sign in):', JSON.stringify(missing, null, 2));
    else console.log('Every active chain has an active owner.');
    await mongoose.disconnect();
    process.exit(missing.length ? 1 : 0);
  }
  const { results, indexDropped } = await runMigration();
  for (const r of results) console.log(`${r.status.padEnd(22)} ${r.groupId} ${r.name}${r.reason ? ` (${r.reason} already used)` : ''} — ${r.sessionsRevoked} old sessions revoked`);
  console.log(`Legacy owner.email index dropped: ${indexDropped}`);
  const skipped = results.filter((r) => r.status === 'collision' || r.status === 'no_owner');
  if (skipped.length) console.error(`\n${skipped.length} chain(s) need a superadmin to add an owner: Groups → detail → Owners.`);
  await mongoose.disconnect();
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd server && node --test src/scripts/migrate-group-owners.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/migrate-group-owners.js server/src/scripts/migrate-group-owners.test.js
git commit -m "feat(chain): migrate legacy group owners to owner rows; --check for ownerless chains

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Chain console client — tier-driven nav and read-only owners on Team

**Files:**
- Modify: `client/src/layouts/GroupLayout.jsx` (new export `navMemberFrom`; `setMember` call)
- Create: `client/src/components/group/ChainOwnersList.jsx`
- Modify: `client/src/pages/group/GroupTeamPage.jsx`
- Modify: `client/src/layouts/__tests__/groupLayoutNav.test.jsx`
- Test: `client/src/components/group/__tests__/chainOwnersList.test.jsx` (new)

**Interfaces:**
- Consumes: `GET /group/me` → `{ tier, me, member }` and `GET /group/members/meta` → `{ owners }` (Task 5).
- Produces: `navMemberFrom(me): undefined | null | object`, and `<ChainOwnersList owners={[]} />`.

- [ ] **Step 1: Write the failing tests**

Append to `client/src/layouts/__tests__/groupLayoutNav.test.jsx` (change the import to `import { visibleNavFor, navMemberFrom } from '../GroupLayout.jsx';`):
```js
describe('navMemberFrom', () => {
  test('an owner gets the whole nav', () => {
    expect(navMemberFrom({ tier: 'owner', member: null })).toBeNull();
  });
  test('an executive gets their grant', () => {
    const m = { permissions: ['overview'] };
    expect(navMemberFrom({ tier: 'member', member: m })).toBe(m);
  });
  test('an executive whose profile is missing gets no tabs, not the owner nav', () => {
    expect(visibleNavFor(navMemberFrom({ tier: 'member', member: null }))).toEqual([]);
  });
  test('no answer yet stays undefined', () => {
    expect(navMemberFrom(undefined)).toBeUndefined();
  });
});
```

Create `client/src/components/group/__tests__/chainOwnersList.test.jsx`:
```jsx
import { render, screen } from '@testing-library/react';
import { describe, test, expect } from 'vitest';
import ChainOwnersList from '../ChainOwnersList.jsx';

const owners = [
  { _id: 'o1', name: 'Asha', title: 'Owner', email: 'asha@x.com', phone: null, lastLoginAt: '2026-10-01T10:00:00Z', isActive: true },
  { _id: 'o2', name: 'Bala', title: 'Co-founder', email: null, phone: '9876500011', lastLoginAt: null, isActive: false },
];

describe('ChainOwnersList', () => {
  test('lists every owner read-only, with the support note', () => {
    render(<ChainOwnersList owners={owners} />);
    expect(screen.getByText('Asha')).toBeTruthy();
    expect(screen.getByText('asha@x.com')).toBeTruthy();
    expect(screen.getByText('9876500011')).toBeTruthy();
    expect(screen.getByText('Co-founder')).toBeTruthy();
    expect(screen.getByText('Inactive')).toBeTruthy();
    expect(screen.getByText('Never signed in')).toBeTruthy();
    expect(screen.getByText('Owners are added and removed by RestroBomb. Contact support to change who owns this chain.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
  test('renders nothing until owners arrive', () => {
    const { container } = render(<ChainOwnersList owners={null} />);
    expect(container.textContent).toBe('');
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd client && npx vitest run src/layouts/__tests__/groupLayoutNav.test.jsx src/components/group/__tests__/chainOwnersList.test.jsx`
Expected: FAIL. `navMemberFrom` is not exported, and `ChainOwnersList.jsx` does not exist.

- [ ] **Step 3: Implement**

In `client/src/layouts/GroupLayout.jsx`, add after `visibleNavFor`:
```js
/**
 * What visibleNavFor should get for a /group/me answer (spec 2026-10-04).
 * The tier decides — not the absence of a member profile, which used to mean
 * "owner". An executive whose profile is missing fails closed to no tabs.
 */
export function navMemberFrom(me) {
  if (!me) return undefined;
  if (me.tier === 'owner') return null;
  return me.member ?? {};
}
```
and in the effect replace `setMember(me?.member ?? null);` and the comment above it with:
```js
        setMember(navMemberFrom(me));
```

Create `client/src/components/group/ChainOwnersList.jsx`:
```jsx
/**
 * The chain's owners, read-only (spec 2026-10-04 §4.6). Owners are created and
 * removed only by RestroBomb superadmin, so there are no controls here.
 */
export default function ChainOwnersList({ owners }) {
  if (!owners) return null;
  return (
    <section className="mb-6 rounded-lg border border-gray-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-gray-900">Owners</h2>
      <p className="mb-3 text-xs text-gray-500">
        Owners are added and removed by RestroBomb. Contact support to change who owns this chain.
      </p>
      <ul className="divide-y divide-gray-100">
        {owners.map((o) => (
          <li key={o._id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <div className="min-w-0">
              <p className="font-medium text-gray-900">
                {o.name || o.email || o.phone}
                {!o.isActive && <span className="ml-2 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-500">Inactive</span>}
              </p>
              <p className="text-xs text-gray-500">{o.title || 'Owner'}</p>
            </div>
            <div className="text-right text-xs text-gray-500">
              <p>{o.email || o.phone}</p>
              <p>{o.lastLoginAt ? `Last signed in ${new Date(o.lastLoginAt).toLocaleDateString()}` : 'Never signed in'}</p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
```

In `client/src/pages/group/GroupTeamPage.jsx`:
- Import `ChainOwnersList from '../../components/group/ChainOwnersList.jsx'`.
- Add state `const [owners, setOwners] = useState(null);`.
- In the `.then`, also call `setOwners(d.owners || []);`.
- Change the intro sentence to `The people who can sign in to your chain console. Owners can add or remove them.`
- Render `<ChainOwnersList owners={owners} />` immediately before `<GroupMembersPanel … />`.

- [ ] **Step 4: Run the tests**

Run: `cd client && npx vitest run src/layouts/__tests__/groupLayoutNav.test.jsx src/components/group/__tests__/chainOwnersList.test.jsx src/layouts/GroupLayout.test.jsx src/components/chain/__tests__/groupMembersPanel.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src
git commit -m "feat(chain): nav follows the tier; Team shows the chain's owners read-only

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: Superadmin client — Owners panel

**Files:**
- Modify: `client/src/api/group.js` (replace `resetGroupPassword` with the owner functions)
- Create: `client/src/components/chain/GroupOwnersPanel.jsx`
- Modify: `client/src/pages/superadmin/GroupsPage.jsx` (`GroupDetail` owner block and reset section; list column)
- Test: `client/src/components/chain/__tests__/groupOwnersPanel.test.jsx` (new)

**Interfaces:**
- Consumes: the Task 4 HTTP routes.
- Produces (`api/group.js`): `createGroupOwner(id, body)`, `updateGroupOwner(id, oid, body)`, `deactivateGroupOwner(id, oid)`, `reactivateGroupOwner(id, oid)`, `resetGroupOwnerPassword(id, oid, password)`. Also `<GroupOwnersPanel groupId owners onChanged />`.

- [ ] **Step 1: Write the failing test**

Create `client/src/components/chain/__tests__/groupOwnersPanel.test.jsx`:
```jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/group.js', () => ({
  createGroupOwner: vi.fn(), updateGroupOwner: vi.fn(), deactivateGroupOwner: vi.fn(),
  reactivateGroupOwner: vi.fn(), resetGroupOwnerPassword: vi.fn(),
}));
import * as api from '../../../api/group.js';
import GroupOwnersPanel from '../GroupOwnersPanel.jsx';

const owners = [
  { _id: 'o1', name: 'Asha', title: 'Owner', email: 'asha@x.com', isActive: true },
  { _id: 'o2', name: 'Bala', title: 'Co-founder', phone: '9876500011', isActive: false },
];

describe('GroupOwnersPanel', () => {
  beforeEach(() => vi.clearAllMocks());

  test('lists owners with per-row actions', () => {
    render(<GroupOwnersPanel groupId="g1" owners={owners} onChanged={() => {}} />);
    expect(screen.getByText('Asha')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Deactivate Asha' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reactivate Bala' })).toBeTruthy();
  });

  test('shows the LAST_OWNER message when deactivation is refused', async () => {
    api.deactivateGroupOwner.mockRejectedValue({ response: { status: 409, data: { code: 'LAST_OWNER', error: 'server text' } } });
    render(<GroupOwnersPanel groupId="g1" owners={[owners[0]]} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate Asha' }));
    await waitFor(() => expect(screen.getByText('A chain needs at least one active owner. Add another owner first, or deactivate the chain.')).toBeTruthy());
  });

  test('adds an owner and refreshes', async () => {
    api.createGroupOwner.mockResolvedValue({ owner: { _id: 'o3' } });
    const onChanged = vi.fn();
    render(<GroupOwnersPanel groupId="g1" owners={owners} onChanged={onChanged} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add owner' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Chitra' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'chitra@x.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create owner' }));
    await waitFor(() => expect(api.createGroupOwner).toHaveBeenCalledWith('g1', { name: 'Chitra', email: 'chitra@x.com', phone: '', title: '', password: 'secret123' }));
    expect(onChanged).toHaveBeenCalled();
  });

  test('resets one owner\'s password', async () => {
    api.resetGroupOwnerPassword.mockResolvedValue({ ok: true });
    render(<GroupOwnersPanel groupId="g1" owners={[owners[0]]} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset password for Asha' }));
    fireEvent.change(screen.getByLabelText('New password for Asha'), { target: { value: 'brand-new-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save password for Asha' }));
    await waitFor(() => expect(api.resetGroupOwnerPassword).toHaveBeenCalledWith('g1', 'o1', 'brand-new-1'));
    expect(screen.getByText('Password reset. Their other sessions were signed out.')).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd client && npx vitest run src/components/chain/__tests__/groupOwnersPanel.test.jsx`
Expected: FAIL because the module was not found.

- [ ] **Step 3: API functions**

In `client/src/api/group.js`, replace the `resetGroupPassword` export with:
```js
// Chain owners — superadmin only (spec 2026-10-04).
export const createGroupOwner = (id, body) => axiosInstance.post(`/superadmin/groups/${id}/owners`, body).then((r) => r.data);
export const updateGroupOwner = (id, oid, body) => axiosInstance.patch(`/superadmin/groups/${id}/owners/${oid}`, body).then((r) => r.data);
export const deactivateGroupOwner = (id, oid) => axiosInstance.delete(`/superadmin/groups/${id}/owners/${oid}`).then((r) => r.data);
export const reactivateGroupOwner = (id, oid) => axiosInstance.post(`/superadmin/groups/${id}/owners/${oid}/reactivate`).then((r) => r.data);
export const resetGroupOwnerPassword = (id, oid, password) =>
  axiosInstance.post(`/superadmin/groups/${id}/owners/${oid}/reset-password`, { password }).then((r) => r.data);
```

- [ ] **Step 4: The panel**

Create `client/src/components/chain/GroupOwnersPanel.jsx`:
```jsx
import { useState } from 'react';
import {
  createGroupOwner, deactivateGroupOwner, reactivateGroupOwner, resetGroupOwnerPassword,
} from '../../api/group.js';

const LAST_OWNER = 'A chain needs at least one active owner. Add another owner first, or deactivate the chain.';
const EMPTY = { name: '', email: '', phone: '', title: '', password: '' };
const errorOf = (err, fallback) => (err?.response?.data?.code === 'LAST_OWNER' ? LAST_OWNER : err?.response?.data?.error || fallback);
const labelOf = (o) => o.name || o.email || o.phone;

/**
 * Superadmin: a chain's owners (spec 2026-10-04 §4.6). The only place an owner
 * is created, deactivated, reactivated or has their password reset.
 */
export default function GroupOwnersPanel({ groupId, owners, onChanged }) {
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetFor, setResetFor] = useState(null);
  const [resetValue, setResetValue] = useState('');
  const [notice, setNotice] = useState('');

  const act = async (fn, fallback) => {
    setError(''); setNotice(''); setBusy(true);
    try { await fn(); onChanged(); return true; } catch (err) { setError(errorOf(err, fallback)); return false; } finally { setBusy(false); }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (await act(() => createGroupOwner(groupId, form), 'Could not add the owner')) { setForm(EMPTY); setAdding(false); }
  };

  const saveReset = async (o) => {
    if (await act(() => resetGroupOwnerPassword(groupId, o._id, resetValue), 'Could not reset the password')) {
      setResetFor(null); setResetValue(''); setNotice('Password reset. Their other sessions were signed out.');
    }
  };

  const field = (key, label, type = 'text') => (
    <label className="block text-xs text-neutral-600">
      {label}
      <input aria-label={label} type={type} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        className="mt-1 w-full rounded-md border border-neutral-300 bg-transparent px-2 py-1.5 text-sm" />
    </label>
  );

  return (
    <section className="mb-6">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-neutral-700">Owners ({owners?.length || 0})</h3>
        <button type="button" onClick={() => setAdding((v) => !v)} className="text-sm text-orange-600 hover:text-orange-700">Add owner</button>
      </div>
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      {notice && <p className="mb-2 text-sm text-green-600">{notice}</p>}
      {adding && (
        <form onSubmit={submit} className="mb-3 grid grid-cols-2 gap-2 rounded-md border border-neutral-200 p-3">
          {field('name', 'Name')}
          {field('title', 'Title')}
          {field('email', 'Email', 'email')}
          {field('phone', 'Phone')}
          {field('password', 'Password', 'password')}
          <div className="col-span-2 flex justify-end">
            <button type="submit" disabled={busy} className="rounded-md bg-orange-500 px-3 py-1.5 text-sm text-white disabled:opacity-50">Create owner</button>
          </div>
        </form>
      )}
      <ul className="space-y-2">
        {(owners || []).map((o) => (
          <li key={o._id} className="rounded-md border border-neutral-200 px-3 py-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-medium">{labelOf(o)}{!o.isActive && <span className="ml-2 text-xs text-neutral-500">Inactive</span>}</p>
                <p className="text-xs text-neutral-500">{o.title || 'Owner'} · {o.email || o.phone}</p>
              </div>
              <div className="flex gap-3 text-xs">
                <button type="button" aria-label={`Reset password for ${labelOf(o)}`} onClick={() => { setResetFor(o._id); setResetValue(''); }} className="text-neutral-600 hover:text-neutral-900">Reset password</button>
                {o.isActive ? (
                  <button type="button" aria-label={`Deactivate ${labelOf(o)}`} disabled={busy}
                    onClick={() => act(() => deactivateGroupOwner(groupId, o._id), 'Could not deactivate the owner')} className="text-red-600 hover:text-red-700">Deactivate</button>
                ) : (
                  <button type="button" aria-label={`Reactivate ${labelOf(o)}`} disabled={busy}
                    onClick={() => act(() => reactivateGroupOwner(groupId, o._id), 'Could not reactivate the owner')} className="text-green-700 hover:text-green-800">Reactivate</button>
                )}
              </div>
            </div>
            {resetFor === o._id && (
              <div className="mt-2 flex items-center gap-2">
                <input aria-label={`New password for ${labelOf(o)}`} type="password" minLength={8} value={resetValue}
                  onChange={(e) => setResetValue(e.target.value)} className="flex-1 rounded-md border border-neutral-300 bg-transparent px-2 py-1 text-sm" />
                <button type="button" aria-label={`Save password for ${labelOf(o)}`} disabled={busy} onClick={() => saveReset(o)}
                  className="rounded-md bg-orange-500 px-3 py-1 text-xs text-white disabled:opacity-50">Save</button>
              </div>
            )}
          </li>
        ))}
        {(!owners || owners.length === 0) && <li className="text-sm text-red-600">This chain has no owner — nobody can sign in to its console. Add one.</li>}
      </ul>
    </section>
  );
}
```
Editing an owner's name, email or title (`updateGroupOwner`) is available through the API. It is deliberately not part of this panel's first version, to keep it small. Record that as a follow-up in Task 10's CLAUDE.md note.

- [ ] **Step 5: Wire it into GroupDetail and the list**

In `client/src/pages/superadmin/GroupsPage.jsx`:
- Remove `resetGroupPassword` from the `../../api/group.js` import, and add `import GroupOwnersPanel from '../../components/chain/GroupOwnersPanel.jsx';`.
- In `GroupDetail`, delete the `resetPassword`, `resetError`, `resetting` and `resetOk` state and `handleResetPassword`.
- Replace the `<div className="mb-6 rounded-md border …">` Owner block with `<GroupOwnersPanel groupId={groupId} owners={detail.owners || []} onChanged={() => { refresh(); onChanged(); }} />`.
- Delete the whole `<div className="mt-6">` "Reset owner password" section.
- If `IconKey` is now unused, delete its definition.
- In the list table, change the header `Owner email` to `Owners`, and the cell to `{g.ownerEmail || '—'}{g.ownerCount > 1 ? ` +${g.ownerCount - 1}` : ''}`.

- [ ] **Step 6: Run the tests**

Run: `cd client && npx vitest run src/components/chain/__tests__/groupOwnersPanel.test.jsx src/components/chain/__tests__/groupMembersPanel.test.jsx`
Expected: PASS.

Then run: `grep -rn "resetGroupPassword" client/src`
Expected: no matches.

- [ ] **Step 7: Commit**

```bash
git add client/src
git commit -m "feat(superadmin): Owners panel on chain detail — add, deactivate, reactivate, reset password

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Scripts, docs and full verification

**Files:**
- Modify: `server/src/scripts/seed-chain-demo.js:78-85`
- Modify: `server/src/scripts/chain/provision-9teas-chain.js:280-290`
- Modify: `server/src/scripts/chain/verify-chain.js:87-88`
- Modify: `server/src/scripts/chain/inspect-source.js:93`
- Modify: `CLAUDE.md` (new subsection under the Data Model Quick Reference)
- Modify: `docs/superpowers/specs/2026-10-04-issue-2-multi-owner-chains-design.md` (record the deviations)

**Interfaces:**
- Consumes: `createOwnerRow` and `listOwners` (Task 4).

- [ ] **Step 1: Seed and provision scripts create owner rows**

In `server/src/scripts/seed-chain-demo.js`, replace the group find-or-create (lines 78-85, `let group = await RestaurantGroup.findOne({ 'owner.email': 'group@demo.test' }); …`) with:
```js
  let ownerRow = await GroupMember.findOne({ email: 'group@demo.test', isOwner: true });
  let group = ownerRow ? await RestaurantGroup.findById(ownerRow.groupId) : null;
  if (!group) {
    group = await RestaurantGroup.create({ name: 'Chai Junction' });
    ownerRow = await createOwnerRow({ groupId: group._id, name: 'Chai Junction HQ', email: 'group@demo.test', phone: '9000000000', passwordHash: pwHash });
  }
```
Keep whatever `name` the existing create used, and keep any branch-attachment code after it unchanged. Add the imports `import GroupMember from '../models/GroupMember.js';` and `import { createOwnerRow } from '../services/groupOwner.service.js';` if they are missing.

Make the same change in `server/src/scripts/chain/provision-9teas-chain.js` around lines 282-290. Find the group through `GroupMember.findOne({ email: GROUP.ownerEmail, isOwner: true })` and its `groupId`. When creating, call `RestaurantGroup.create({ … everything except owner … })` and then `createOwnerRow({ groupId: group._id, name: GROUP.ownerName, email: GROUP.ownerEmail, phone: GROUP.ownerPhone, passwordHash: await hashPassword(GROUP.password) })`. The import paths are `'../../models/GroupMember.js'` and `'../../services/groupOwner.service.js'`.

In `server/src/scripts/chain/verify-chain.js`, replace lines 87-88 with:
```js
  const ownerRow = await GroupMember.findOne({ email: 'superuser@restrobomb.com', isOwner: true }).lean();
  const grp = ownerRow ? await RestaurantGroup.findById(ownerRow.groupId).lean() : null;
  const owners = grp ? await listOwners(grp._id) : [];
  console.log(`\nGroup: ${grp ? `"${grp.name}" owners=${owners.map((o) => o.email || o.phone).join(',')} branches=${grp.branches.length} access=${[...new Set(grp.branches.map((b) => b.access))].join(',')}` : 'NOT FOUND'}`);
```
with the imports `GroupMember` and `listOwners` from `'../../models/GroupMember.js'` and `'../../services/groupOwner.service.js'`.

In `server/src/scripts/chain/inspect-source.js:93`, change the select to `'name branches'`. If line 94 or later prints `grp.owner.email`, replace that with `(await listOwners(grp._id)).map((o) => o.email || o.phone).join(',')`, importing `listOwners`.

Verify: `cd server && node --check src/scripts/seed-chain-demo.js && node --check src/scripts/chain/provision-9teas-chain.js && node --check src/scripts/chain/verify-chain.js && node --check src/scripts/chain/inspect-source.js`
Expected: no output (the syntax is OK).

Then run: `grep -rn "'owner.email'" server/src/scripts | grep -iv restaurant`
Expected: no group-owner lookups left. Restaurant-owner lookups are fine.

- [ ] **Step 2: CLAUDE.md**

In `CLAUDE.md`, under `## Data Model Quick Reference`, after the `Restaurant.printAgents[]` bullet, add:
```markdown
- **Chain owners** (spec `2026-10-04-issue-2-multi-owner-chains-design.md`) are `GroupMember` rows with `isOwner: true` — **immutable**, set only by `services/groupOwner.service.js:createOwnerRow` (superadmin `/superadmin/groups/:id/owners*`, `createGroup`, the migration, seed scripts). `RestaurantGroup.owner` is deprecated (`TODO(multi-owner-cleanup)`). Every chain token carries `chainTier: 'owner'|'member'`; **`isChainOwner(req.user)` is the only owner test** — never `role`, never "no `groupMemberId`" (owner branch tokens carry one). Executive handlers filter `EXECUTIVES_ONLY`, so an owner id is 404 on `/…/members/:mid` — one owner can never edit, reset or deactivate another. Deactivating a chain's last active owner is 409 `LAST_OWNER` unless the chain itself is inactive. Deploy: run `cd server && node src/scripts/migrate-group-owners.js` once right after deploy (owners cannot sign in until it runs), then `… --check`. Follow-up: owner name/email edit UI in `GroupOwnersPanel` (the PATCH route exists).
```

- [ ] **Step 3: Record the spec deviations**

In the spec, append to section 7 (Deployment):
```markdown

**Implementation notes (2026-10-04 plan):**
- The legacy `owner.email` unique index is **dropped**, not made partial — nothing writes `owner.email` after deploy, and the migration drops it.
- The "no active owner" check is `node src/scripts/migrate-group-owners.js --check` (exit 1 when any active chain lacks one), not `npm run preflight`, which has no database connection.
- `enterBranch` now routes on `isChainOwner`, which also fixes an executive switching branches from inside a branch being sent down the owner path.
```

- [ ] **Step 4: Full verification**

Run the chain server suite and compare it with the baseline:
```bash
cd server && node --test $(grep -rlE "GroupMember|RestaurantGroup|group_owner|chainAudit|groupPermissions|groupOwner" src --include='*.test.js') 2>&1 | grep -E "^✖|^ℹ (pass|fail)" > /tmp/chain-after.txt; diff <(grep "^✖" /tmp/chain-baseline.txt | sort -u) <(grep "^✖" /tmp/chain-after.txt | sort -u)
```
Expected: no line beginning `>`. A `<` line (a baseline failure that now passes) is fine.

Run the client suites this plan touched:
```bash
cd client && npx vitest run src/layouts src/components/group src/components/chain src/pages/group src/store/__tests__/groupAuth.test.js src/pages/owner/__tests__/OwnerLogin.redirect.test.jsx
```
Expected: PASS.

Run the client build: `cd client && npm run build`
Expected: the build succeeds.

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts CLAUDE.md docs/superpowers/specs/2026-10-04-issue-2-multi-owner-chains-design.md
git commit -m "chore(chain): scripts create owner rows; document multi-owner and its deploy step

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```
