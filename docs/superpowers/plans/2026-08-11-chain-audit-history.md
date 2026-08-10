# Chain Access & Action History Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One timeline answering "who was given this power" and "what did they do with it" — member grants and revokes, plus expense approvals and offer publishes.

**Architecture:** A `ChainAuditLog` collection scoped by `groupId`, deliberately separate from the platform `AuditLog`. A `chainAudit.service.js` exposes `resolveActor(req)` and `record(...)`; every writer calls `record` and none of them can be broken by it failing. The member-management handlers are shared by the superadmin and chain-owner surfaces, so a single writer in each handler covers both — `resolveActor` reports which actor it was.

**Tech Stack:** Node 22 + Express (ESM), Mongoose, `node:test` + `node:assert/strict`; React 18 + Vite + Tailwind, vitest + @testing-library/react.

**Spec:** `docs/superpowers/specs/2026-08-11-chain-audit-history-design.md`

## Global Constraints

- **Writing must never break the action.** Every `record` call is wrapped; a failure is reported and swallowed, and the request succeeds. Refusing to deactivate a departing CFO because a log insert failed is the worse outcome.
- **Every query is scoped by `groupId`.** This collection is customer-readable. A read that forgets the scope shows one chain another chain's history.
- **`/group/history` is owner-only and NOT a permission.** It goes in `OWNER_ONLY` beside `/group/members`, and no tick may open it. The drift guard fails the build until it is mapped.
- **Access changes store a diff, not two full lists.** Nobody diffs twelve-item arrays by eye at the moment they need the answer.
- **Existing `expense.approval.byName` rows are not rewritten.** Guessing a name in an audit context is worse than an honest gap.
- **The actor's name and title are denormalised** onto every row. A log that says "deactivated by (deleted account)" is useless exactly when it matters.
- **Icons are inline `<svg>`.** No icon library, no emoji.
- **The client has no `test` npm script** — `npx vitest run <path>` under nvm Node 22 (x64).

---

## File Structure

| File | Responsibility |
|---|---|
| `server/src/models/ChainAuditLog.js` (create) | the collection, its indexes and TTL |
| `server/src/services/chainAudit.service.js` (create) | `resolveActor`, `record`, `diffPermissions` |
| `server/src/controllers/groupAdmin.controller.js` (modify) | writers on all five member actions |
| `server/src/controllers/groupFinance.controller.js` (modify) | approval writer + the `byName` fix |
| `server/src/controllers/group.controller.js` (modify) | offer-publish writer |
| `server/src/controllers/groupTeam.controller.js` (modify) | `listMyHistory` |
| `server/src/config/groupModules.js` (modify) | `/group/history` in `OWNER_ONLY` |
| `server/src/routes/group.routes.js` (modify) | mount the read route |
| `client/src/api/group.js` (modify) | history fetch |
| `client/src/components/chain/MemberHistory.jsx` (create) | one member's timeline, on the Team screen |
| `client/src/pages/group/GroupHistoryPage.jsx` (create) | the chain-wide timeline |
| `client/src/layouts/GroupLayout.jsx` (modify) | owner-only History nav item |
| `client/src/App.jsx` (modify) | `/group/history` route |

---

## Task 1: The collection and the writer

**Files:**
- Create: `server/src/models/ChainAuditLog.js`
- Create: `server/src/services/chainAudit.service.js`
- Test: `server/src/services/chainAudit.service.test.js`

**Interfaces:**
- Produces: default export `ChainAuditLog`; `resolveActor(req) -> Promise<{kind,id,name,title}>`, `record(req, {groupId, action, target, ...}) -> Promise<void>`, `diffPermissions(before, after) -> {added, removed} | undefined`. Tasks 2-4 consume all three.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/chainAudit.service.test.js`:

```js
// The log is customer-readable and it is the record of who holds power, so the
// two properties that matter are: it never breaks the action it describes, and
// it says something true about who acted.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { diffPermissions } from './chainAudit.service.js';

describe('diffPermissions', () => {
  test('reports only what moved', () => {
    const d = diffPermissions(
      ['overview', 'finance', 'finance:approve'],
      ['overview', 'finance', 'reports:sales']
    );
    assert.deepEqual(d.added, ['reports:sales']);
    assert.deepEqual(d.removed, ['finance:approve']);
  });

  test('an unchanged list produces NO entry at all', () => {
    // A rename must not appear as an access change. If it did, the timeline
    // would fill with rows that say nothing happened, and the rows that matter
    // would be lost among them.
    assert.equal(diffPermissions(['overview'], ['overview']), undefined);
    assert.equal(diffPermissions([], []), undefined);
    assert.equal(diffPermissions(undefined, undefined), undefined);
  });

  test('order does not count as a change', () => {
    assert.equal(diffPermissions(['a', 'b'], ['b', 'a']), undefined);
  });

  test('a first grant reads as added, not as a diff against nothing', () => {
    const d = diffPermissions(undefined, ['overview', 'finance']);
    assert.deepEqual(d.added, ['finance', 'overview']);
    assert.deepEqual(d.removed, []);
  });

  test('losing everything reads as removed', () => {
    const d = diffPermissions(['overview'], []);
    assert.deepEqual(d.added, []);
    assert.deepEqual(d.removed, ['overview']);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/services/chainAudit.service.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the model**

Create `server/src/models/ChainAuditLog.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Who did what on a chain.
 *
 * A separate collection from the platform `AuditLog` on purpose. That one is
 * read by our superadmins; this one is read by customers. Separate collections
 * make tenant scoping structural rather than a filter somebody has to
 * remember — and this codebase has already shipped two fail-open permission
 * bugs that were exactly "a check somebody forgot".
 *
 * `AuditLog` is also the wrong shape: its `adminId` is a required ref to
 * `Admin`, and a chain owner is a `RestaurantGroup`.
 *
 * Nothing here is authoritative. The books live on the `Expense` document.
 * This is a timeline for humans, which is why a 365-day TTL is acceptable.
 */
const ChainAuditLogSchema = new Schema({
  groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', required: true },

  /**
   * `kind` matters as much as the id: 'superadmin' is us acting on the
   * customer's chain, and an owner must be able to tell that apart from their
   * own action — otherwise a support fix looks like it came from nowhere.
   *
   * name and title are DENORMALISED. A log that renders "deactivated by
   * (deleted account)" is useless at exactly the moment it matters.
   */
  actor: {
    kind: { type: String, enum: ['owner', 'superadmin', 'member'], required: true },
    id: { type: Schema.Types.ObjectId, default: null },
    name: { type: String, default: '' },
    title: { type: String, default: '' },
  },

  action: {
    type: String,
    required: true,
    enum: [
      'member.created', 'member.updated', 'member.deactivated',
      'member.reactivated', 'member.password_reset',
      'finance.approved', 'finance.rejected',
      'offer.published',
    ],
  },

  target: {
    type: { type: String, enum: ['member', 'expense', 'offer'], required: true },
    id: { type: Schema.Types.ObjectId, default: null },
    label: { type: String, default: '' },
  },

  // Access changes only, and only when something actually moved.
  changes: {
    added: { type: [String], default: undefined },
    removed: { type: [String], default: undefined },
    branches: { type: Schema.Types.Mixed, default: undefined },
  },

  // Money actions only.
  amount: { type: Number, default: null },
  restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', default: null },
  note: { type: String, default: '' },

  at: { type: Date, default: Date.now },
  ip: { type: String, default: '' },
});

ChainAuditLogSchema.index({ groupId: 1, at: -1 });
ChainAuditLogSchema.index({ 'target.id': 1, at: -1 });
// Matches the platform AuditLog. Safe because nothing here is the record of
// truth — see the header.
ChainAuditLogSchema.index({ at: 1 }, { expireAfterSeconds: 365 * 24 * 60 * 60 });

export default mongoose.model('ChainAuditLog', ChainAuditLogSchema);
```

- [ ] **Step 4: Write the service**

Create `server/src/services/chainAudit.service.js`:

```js
import ChainAuditLog from '../models/ChainAuditLog.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import GroupMember from '../models/GroupMember.js';
import { isChainMember } from '../middleware/groupPermissions.middleware.js';

/** Platform roles. Anyone holding one is US, acting on a customer's chain. */
const ADMIN_ROLES = new Set(['root', 'superadmin', 'support', 'sales']);

/**
 * Who is acting, in a form the log can keep forever.
 *
 * Cached on the request: several handlers write more than one row, and this
 * costs a lookup for the two identities whose name is not in the token.
 */
export async function resolveActor(req) {
  if (req._chainActor) return req._chainActor;
  const u = req.user || {};
  let actor;

  if (ADMIN_ROLES.has(u.role)) {
    // Same source adminAudit.middleware.js already uses.
    actor = { kind: 'superadmin', id: u.id || null, name: u.displayName || u.email || 'Platform admin', title: u.role || '' };
  } else if (isChainMember(u)) {
    const m = await GroupMember.findById(u.groupMemberId || u.id).select('name title').lean().catch(() => null);
    actor = { kind: 'member', id: u.groupMemberId || u.id || null, name: m?.name || u.email || 'Chain member', title: m?.title || '' };
  } else {
    const g = await RestaurantGroup.findById(u.groupId).select('owner.name owner.email').lean().catch(() => null);
    actor = { kind: 'owner', id: u.groupId || null, name: g?.owner?.name || g?.owner?.email || u.email || 'Chain owner', title: 'Owner' };
  }

  req._chainActor = actor;
  return actor;
}

/**
 * What actually moved between two tick lists.
 *
 * @returns {{added: string[], removed: string[]}|undefined} undefined when
 *   nothing changed — a rename must not appear as an access change, or the
 *   timeline fills with rows that say nothing and buries the ones that matter.
 */
export function diffPermissions(before, after) {
  if (before === undefined && after === undefined) return undefined;
  const b = new Set(before || []);
  const a = new Set(after || []);
  const added = [...a].filter((k) => !b.has(k)).sort();
  const removed = [...b].filter((k) => !a.has(k)).sort();
  if (!added.length && !removed.length) return undefined;
  return { added, removed };
}

/**
 * Write one row. NEVER throws.
 *
 * Refusing to deactivate a departing CFO because a log insert failed would be
 * a worse outcome than a missing row — and every action here already leaves
 * its own state behind, so the log is a convenience, not the evidence.
 */
export async function record(req, entry) {
  try {
    if (!entry?.groupId) return;
    const actor = await resolveActor(req);
    await ChainAuditLog.create({
      ...entry,
      actor,
      ip: req.ip || '',
      at: new Date(),
    });
  } catch (err) {
    // Surfaced, not silent — a log that quietly stops recording is worse than
    // one that never existed, because it looks like nothing happened.
    console.error('[chainAudit] failed to record', entry?.action, err?.message);
  }
}
```

- [ ] **Step 5: Run the tests**

Run: `cd server && node --test src/services/chainAudit.service.test.js`
Expected: PASS, 5 tests.

- [ ] **Step 6: Prove `record` cannot break its caller**

Append to the test file:

```js
import { record } from './chainAudit.service.js';

describe('record never throws', () => {
  test('a missing groupId is ignored, not thrown', async () => {
    await record({ user: { role: 'group_owner' } }, { action: 'member.created' });
  });

  test('a write failure is swallowed, not thrown at the caller', async () => {
    // An INVALID document, deliberately: with no mongoose connection a VALID
    // one does not reject — Mongoose buffers it and the test would sit for the
    // full 10s buffer timeout. Verified: invalid fails validation client-side
    // in ~8ms, valid was still hanging at 6000ms. Same catch either way, so
    // take the deterministic route.
    //
    // `action` is required and absent here.
    await record(
      { user: { role: 'root', displayName: 'Root' }, ip: '1.2.3.4' },
      { groupId: '64ab00000000000000000001', target: { type: 'member' } }
    );
  });
});
```

Run again. Expected: PASS, 7 tests — no unhandled rejection, no failure.

- [ ] **Step 7: Commit**

```bash
git add server/src/models/ChainAuditLog.js server/src/services/chainAudit.service.js \
        server/src/services/chainAudit.service.test.js
git commit -m "feat(chain): ChainAuditLog collection and its writer

Separate from the platform AuditLog: that one is read by superadmins, this by
customers, so keeping them apart makes tenant scoping structural. record()
never throws — a failed log must not block the action it describes."
```

---

## Task 2: Member management writers

**Files:**
- Modify: `server/src/controllers/groupAdmin.controller.js`
- Test: `server/src/controllers/chainAuditMembers.test.js` (create)

**Interfaces:**
- Consumes: `record`, `diffPermissions` (Task 1)
- Produces: rows for `member.created`, `member.updated`, `member.deactivated`, `member.reactivated`, `member.password_reset` — from BOTH the superadmin and chain-owner surfaces, because these handlers serve both.

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/chainAuditMembers.test.js`:

```js
// These handlers are shared by the superadmin routes and the chain-owner
// routes, so one writer covers both surfaces — and resolveActor is what makes
// the rows tell them apart. An owner must be able to see that WE changed
// something on their chain, or a support fix looks like it came from nowhere.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import ChainAuditLog from '../models/ChainAuditLog.js';
import { createMember, updateMember, deactivateMember } from './groupAdmin.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

let group;
beforeEach(async () => {
  await Promise.all([GroupMember.deleteMany({}), ChainAuditLog.deleteMany({}), RestaurantGroup.deleteMany({})]);
  group = await RestaurantGroup.create({
    name: 'Chain', owner: { name: 'Owner Name', email: 'o@x.com', phone: '1', passwordHash: 'h' },
  });
});

const asOwner = (extra = {}) => ({
  user: { id: String(group._id), role: 'group_owner', groupId: String(group._id) },
  params: { id: String(group._id) }, body: {}, ...extra,
});

describe('member management is recorded', () => {
  test('creating a member records who created them, by name', async () => {
    await createMember(asOwner({ body: { name: 'Asha', title: 'CFO', email: 'a@x.com', password: 'password1', preset: 'cfo' } }), mkRes(), (e) => { throw e; });
    const rows = await ChainAuditLog.find({ groupId: group._id }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].action, 'member.created');
    assert.equal(rows[0].actor.kind, 'owner');
    assert.equal(rows[0].actor.name, 'Owner Name');
    assert.match(rows[0].target.label, /Asha/);
  });

  test('a SUPERADMIN doing the same is recorded as superadmin', async () => {
    // The owner must be able to tell our support action apart from their own.
    await createMember({
      user: { id: new mongoose.Types.ObjectId().toString(), role: 'root', displayName: 'Root Admin' },
      params: { id: String(group._id) },
      body: { name: 'Vik', email: 'v@x.com', password: 'password1' },
    }, mkRes(), (e) => { throw e; });
    const row = await ChainAuditLog.findOne({ groupId: group._id }).lean();
    assert.equal(row.actor.kind, 'superadmin');
    assert.equal(row.actor.name, 'Root Admin');
  });

  test('an edit records the DIFF, not the whole list', async () => {
    const m = await GroupMember.create({ groupId: group._id, email: 'c@x.com', passwordHash: 'h', permissions: ['overview', 'finance', 'finance:approve'] });
    await updateMember(asOwner({ params: { id: String(group._id), mid: String(m._id) }, body: { permissions: ['overview', 'finance'] } }), mkRes(), (e) => { throw e; });
    const row = await ChainAuditLog.findOne({ action: 'member.updated' }).lean();
    assert.deepEqual(row.changes.removed, ['finance:approve']);
    assert.deepEqual(row.changes.added, []);
  });

  test('a rename records NO access change', async () => {
    const m = await GroupMember.create({ groupId: group._id, email: 'd@x.com', passwordHash: 'h', permissions: ['overview'] });
    await updateMember(asOwner({ params: { id: String(group._id), mid: String(m._id) }, body: { name: 'New Name' } }), mkRes(), (e) => { throw e; });
    const row = await ChainAuditLog.findOne({ action: 'member.updated' }).lean();
    assert.equal(row.changes?.added, undefined, 'a rename must not read as an access change');
    assert.equal(row.changes?.removed, undefined);
  });

  test('deactivation is recorded', async () => {
    const m = await GroupMember.create({ groupId: group._id, email: 'e@x.com', passwordHash: 'h' });
    await deactivateMember(asOwner({ params: { id: String(group._id), mid: String(m._id) } }), mkRes(), (e) => { throw e; });
    assert.ok(await ChainAuditLog.findOne({ action: 'member.deactivated' }));
  });

  test('a failed action writes NO row', async () => {
    // Nothing happened, so the timeline must not claim it did.
    const other = await GroupMember.create({ groupId: new mongoose.Types.ObjectId(), email: 'f@x.com', passwordHash: 'h' });
    await deactivateMember(asOwner({ params: { id: String(group._id), mid: String(other._id) } }), mkRes(), (e) => { throw e; });
    assert.equal(await ChainAuditLog.countDocuments({}), 0);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/chainAuditMembers.test.js`
Expected: FAIL — no rows are written.

- [ ] **Step 3: Import the service**

At the top of `server/src/controllers/groupAdmin.controller.js`:

```js
import { record, diffPermissions } from '../services/chainAudit.service.js';
```

- [ ] **Step 4: Record on create**

In `createMember`, after `GroupMember.create(payload)` succeeds and before the response:

```js
    await record(req, {
      groupId: req.params.id,
      action: 'member.created',
      target: { type: 'member', id: member._id, label: `${member.name || member.email}${member.title ? ` (${member.title})` : ''}` },
      changes: diffPermissions(undefined, member.permissions),
    });
```

- [ ] **Step 5: Record on update — and load the member FIRST**

`updateMember` currently calls `findOneAndUpdate` with `{ new: true }`, which returns the state AFTER the change. The diff needs the state before, so read it first. Replace the body of `updateMember` between `pickProvided` and the response:

```js
    // Read before writing: the diff needs the previous tick list, and
    // findOneAndUpdate with { new: true } has already discarded it.
    const existing = await GroupMember.findOne({ _id: req.params.mid, groupId: req.params.id })
      .select('permissions name email title').lean();

    const member = await GroupMember.findOneAndUpdate(
      { _id: req.params.mid, groupId: req.params.id },
      { $set: update },
      { new: true, runValidators: true }
    ).select('-passwordHash');
    if (!member) return res.status(404).json({ error: 'Member not found' });

    if ('permissions' in update || 'branches' in update) {
      await revokeMemberSessions(member._id);
    }

    await record(req, {
      groupId: req.params.id,
      action: 'member.updated',
      target: { type: 'member', id: member._id, label: `${member.name || member.email}${member.title ? ` (${member.title})` : ''}` },
      // undefined when nothing moved, so a rename records no access change.
      changes: 'permissions' in update ? diffPermissions(existing?.permissions, member.permissions) : undefined,
    });
```

- [ ] **Step 6: Record on deactivate, reactivate and password reset**

In each of the three, immediately after the `if (!member) return res.status(404)` guard — so a failed action writes nothing:

```js
    await record(req, {
      groupId: req.params.id,
      action: 'member.deactivated',   // 'member.reactivated' / 'member.password_reset'
      target: { type: 'member', id: member._id, label: `${member.name || member.email}${member.title ? ` (${member.title})` : ''}` },
    });
```

- [ ] **Step 7: Run the tests**

Run: `cd server && node --test src/controllers/chainAuditMembers.test.js src/controllers/groupTeamTenancy.test.js src/controllers/groupMemberLifecycle.test.js src/controllers/groupMemberAdmin.test.js`
Expected: PASS. The existing member tests must not regress — they now write audit rows as a side effect, which is fine.

- [ ] **Step 8: Commit**

```bash
git add server/src/controllers/groupAdmin.controller.js server/src/controllers/chainAuditMembers.test.js
git commit -m "feat(chain): record every member-management action

One writer per handler covers both surfaces, because superadmin and the chain
owner share these handlers; resolveActor is what tells the rows apart. Edits
record a diff, so a rename does not read as an access change, and a failed
action records nothing."
```

---

## Task 3: Money actions, and the `byName` fix

**Files:**
- Modify: `server/src/controllers/groupFinance.controller.js`
- Modify: `server/src/controllers/group.controller.js`
- Test: `server/src/controllers/chainAuditMoney.test.js` (create)

**Interfaces:**
- Consumes: `record`, `resolveActor` (Task 1)
- Produces: rows for `finance.approved`, `finance.rejected`, `offer.published`; `expense.approval.byName` becomes the real actor

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/chainAuditMoney.test.js`:

```js
// groupFinance.controller.js hardcoded expense.approval.byName to 'Group
// owner'. The id was right, the name was a lie — every expense a CFO approved
// was recorded as approved by the owner. An audit trail over a record that
// already misattributes the actor is worth very little, so both are fixed here.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import GroupMember from '../models/GroupMember.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import Expense from '../models/Expense.js';
import ChainAuditLog from '../models/ChainAuditLog.js';
import { actGroupApproval } from './groupFinance.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

let group, resto, cfo;
beforeEach(async () => {
  await Promise.all([ChainAuditLog.deleteMany({}), Expense.deleteMany({}), GroupMember.deleteMany({}), RestaurantGroup.deleteMany({}), Restaurant.deleteMany({})]);
  resto = await Restaurant.create({ name: 'Andheri', owner: { name: 'o', email: 'r@x.com', phone: '1', passwordHash: 'h' } });
  group = await RestaurantGroup.create({
    name: 'Chain', owner: { name: 'Owner Name', email: 'o@x.com', phone: '1', passwordHash: 'h' },
    branches: [{ restaurantId: resto._id, access: 'full' }],
  });
  cfo = await GroupMember.create({ groupId: group._id, email: 'cfo@x.com', passwordHash: 'h', name: 'Asha Nair', title: 'CFO' });
});

// `type` and `paymentMode` are both required with enums (Expense.js:8,15).
// Omitting them fails validation before any assertion is reached.
const pendingExpense = () => Expense.create({
  restaurantId: resto._id,
  type: 'expense',
  paymentMode: 'cash',
  amount: 12400,
  notes: 'Vendor payment',
  approval: { status: 'pending' },
});

describe('expense approval', () => {
  test('records the REAL approver, not "Group owner"', async () => {
    const e = await pendingExpense();
    await actGroupApproval({
      user: { id: String(cfo._id), role: 'group_member', groupId: String(group._id), groupPerms: ['finance', 'finance:approve'] },
      params: { rid: String(resto._id), expenseId: String(e._id) },
      body: { action: 'approve' },
    }, mkRes(), (err) => { throw err; });

    const after = await Expense.findById(e._id).lean();
    assert.equal(after.approval.status, 'approved');
    assert.match(after.approval.byName, /Asha Nair/, 'the approver must be named, not called "Group owner"');
    assert.equal(String(after.approval.by), String(cfo._id));
  });

  test('and writes a timeline row with the amount and branch', async () => {
    const e = await pendingExpense();
    await actGroupApproval({
      user: { id: String(cfo._id), role: 'group_member', groupId: String(group._id), groupPerms: ['finance', 'finance:approve'] },
      params: { rid: String(resto._id), expenseId: String(e._id) },
      body: { action: 'approve', note: 'Sept' },
    }, mkRes(), (err) => { throw err; });

    const row = await ChainAuditLog.findOne({ action: 'finance.approved' }).lean();
    assert.ok(row, 'an approval must appear on the timeline');
    assert.equal(row.actor.kind, 'member');
    assert.equal(row.actor.name, 'Asha Nair');
    assert.equal(row.actor.title, 'CFO');
    assert.equal(row.amount, 12400);
    assert.equal(String(row.restaurantId), String(resto._id));
  });

  test('a rejection is a different action, not a silent one', async () => {
    const e = await pendingExpense();
    await actGroupApproval({
      user: { id: String(group._id), role: 'group_owner', groupId: String(group._id) },
      params: { rid: String(resto._id), expenseId: String(e._id) },
      body: { action: 'reject' },
    }, mkRes(), (err) => { throw err; });
    assert.ok(await ChainAuditLog.findOne({ action: 'finance.rejected' }));
  });

  test('a refused approval writes nothing', async () => {
    const e = await pendingExpense();
    const res = mkRes();
    await actGroupApproval({
      user: { id: String(group._id), role: 'group_owner', groupId: String(group._id) },
      params: { rid: new mongoose.Types.ObjectId().toString(), expenseId: String(e._id) },
      body: { action: 'approve' },
    }, res, (err) => { throw err; });
    assert.equal(res.code, 403);
    assert.equal(await ChainAuditLog.countDocuments({}), 0);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/chainAuditMoney.test.js`
Expected: FAIL — `byName` is `'Group owner'` and no rows are written.

- [ ] **Step 3: Fix `byName` and record the approval**

In `server/src/controllers/groupFinance.controller.js`, add the import:

```js
import { record, resolveActor } from '../services/chainAudit.service.js';
```

then replace the hardcoded block in `actGroupApproval`:

```js
    const actor = await resolveActor(req);
    expense.approval.status = action === 'approve' ? 'approved' : 'rejected';
    expense.approval.by = req.user.id;
    // Was hardcoded to 'Group owner', which became a lie the moment chain
    // executives existed: every expense a CFO approved was recorded against
    // the owner. Existing rows are left as they are — guessing a name in an
    // audit context is worse than an honest gap.
    expense.approval.byName = actor.title ? `${actor.name} (${actor.title})` : actor.name;
    expense.approval.at = new Date();
    expense.approval.note = note || '';
    await expense.save();

    await record(req, {
      groupId: req.user.groupId,
      action: action === 'approve' ? 'finance.approved' : 'finance.rejected',
      target: { type: 'expense', id: expense._id, label: expense.notes || 'Expense' },
      amount: expense.amount,
      restaurantId: expense.restaurantId,
      note: note || '',
    });
```

- [ ] **Step 4: Record offer publishes**

In `server/src/controllers/group.controller.js`, add the same import, then in `createGroupOffers` and `toggleGroupOffers` — after the action succeeds, before the response:

```js
    await record(req, {
      groupId: group._id,
      action: 'offer.published',
      target: { type: 'offer', id: null, label: offerLabel },
    });
```

**Where `offerLabel` comes from.** `createGroupOffers` destructures `const { restaurantIds, ...offerBody } = req.body || {}`, and the `Offer` model has no top-level `title` — its human name lives at `name` inside the nested block (`Offer.js:22`), with an optional `code` at the top level (`Offer.js:12`). So:

```js
    const offerLabel = offerBody?.name || offerBody?.code || 'Chain offer';
```

Read the handler before writing this: if it already builds a display name for its response, use that instead. Do not invent a field — a label that renders as `undefined` on the timeline is worse than the generic fallback.

- [ ] **Step 5: Run the tests**

**One existing assertion pins the bug and must change.** `server/src/controllers/__tests__/groupApprovals.test.js:58` reads:

```js
  assert.equal(freshA.approval.byName, 'Group owner');
```

That test runs as the chain **owner**, so the correct new value is the owner's real name and title. Update it to match what `resolveActor` produces for that fixture rather than deleting the assertion — an approval with no named approver is the thing this task exists to prevent. Say in your report that you changed a pre-existing test and why.

Run: `cd server && node --test src/controllers/chainAuditMoney.test.js src/controllers/__tests__/groupApprovals.test.js src/controllers/__tests__/groupOffers.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/groupFinance.controller.js server/src/controllers/group.controller.js \
        server/src/controllers/chainAuditMoney.test.js
git commit -m "fix(chain): record the real approver, and put money actions on the timeline

expense.approval.byName was hardcoded to 'Group owner', so every expense a CFO
approved was attributed to the owner. Existing rows are left alone."
```

---

## Task 4: The owner-only read route

**Files:**
- Modify: `server/src/config/groupModules.js`
- Modify: `server/src/controllers/groupTeam.controller.js`
- Modify: `server/src/routes/group.routes.js`
- Test: `server/src/controllers/chainAuditRead.test.js` (create)

**Interfaces:**
- Produces: `GET /group/history` and `GET /group/history?memberId=…`, owner-only

- [ ] **Step 1: Write the failing test**

Create `server/src/controllers/chainAuditRead.test.js`:

```js
// The history is the record of who holds power, so it belongs to the person
// who grants it. Owner-only, and NOT a permission — no tick may reveal it.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import ChainAuditLog from '../models/ChainAuditLog.js';
import { listMyHistory } from './groupTeam.controller.js';
import { canAccessGroupPath, ALL_GROUP_PERMISSION_KEYS, OWNER_ONLY_MODULE, groupModuleForPath } from '../config/groupModules.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

const gidA = new mongoose.Types.ObjectId();
const gidB = new mongoose.Types.ObjectId();

beforeEach(async () => {
  await ChainAuditLog.deleteMany({});
  const base = { actor: { kind: 'owner', name: 'O' }, target: { type: 'member' } };
  await ChainAuditLog.create({ ...base, groupId: gidA, action: 'member.created' });
  await ChainAuditLog.create({ ...base, groupId: gidB, action: 'member.deactivated' });
});

describe('owner-only, by both gates', () => {
  test('no tick list opens it — not even every key at once', () => {
    for (const m of ['GET']) {
      assert.equal(canAccessGroupPath(ALL_GROUP_PERMISSION_KEYS, '/group/history', m), false);
    }
  });

  test('it maps to the owner-only sentinel, so the drift guard sees it', () => {
    assert.equal(groupModuleForPath('/group/history'), OWNER_ONLY_MODULE);
  });
});

describe('reading is scoped to your own chain', () => {
  test('chain A sees only chain A', async () => {
    const res = mkRes();
    await listMyHistory({ user: { groupId: String(gidA), role: 'group_owner' }, query: {} }, res, (e) => { throw e; });
    assert.equal(res.body.entries.length, 1);
    assert.equal(res.body.entries[0].action, 'member.created');
  });

  test('a memberId filter cannot widen the scope', async () => {
    // The filter narrows within your chain; it must never reach outside it.
    const foreign = await ChainAuditLog.findOne({ groupId: gidB }).lean();
    const res = mkRes();
    await listMyHistory(
      { user: { groupId: String(gidA), role: 'group_owner' }, query: { memberId: String(foreign._id) } },
      res, (e) => { throw e; }
    );
    assert.equal(res.body.entries.length, 0);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/chainAuditRead.test.js`
Expected: FAIL — `listMyHistory` does not exist and `/group/history` maps to null.

- [ ] **Step 3: Map the path as owner-only**

In `server/src/config/groupModules.js`, extend `OWNER_ONLY`:

```js
const OWNER_ONLY = [
  /^\/group\/members(\/|$)/,
  // The record of who holds power belongs to the person who grants it. Same
  // tier as member management, and for the same reason.
  /^\/group\/history(\/|$)/,
];
```

- [ ] **Step 4: Write the handler**

In `server/src/controllers/groupTeam.controller.js`:

```js
import ChainAuditLog from '../models/ChainAuditLog.js';
```

```js
/**
 * This chain's history, newest first.
 *
 * groupId comes from the token and is applied to EVERY query — `memberId`
 * only narrows within it. A filter that could widen the scope would turn a
 * convenience parameter into a cross-tenant read.
 */
export async function listMyHistory(req, res, next) {
  try {
    const limit = Math.min(Number(req.query?.limit) || 50, 200);
    const q = { groupId: req.user.groupId };
    if (req.query?.memberId) q['target.id'] = req.query.memberId;
    const entries = await ChainAuditLog.find(q).sort({ at: -1 }).limit(limit).lean();
    res.json({ entries });
  } catch (err) { next(err); }
}
```

- [ ] **Step 5: Mount it**

In `server/src/routes/group.routes.js`, beside the other owner-gated routes:

```js
router.get('/group/history', ...ownerGate, groupTeam.listMyHistory);
```

- [ ] **Step 6: Run the tests**

Run: `cd server && node --test src/controllers/chainAuditRead.test.js src/config/groupModules.test.js src/config/groupOwnerOnly.test.js`
Expected: PASS, and the drift guard still reports zero orphans **with the new route mounted**.

- [ ] **Step 7: Commit**

```bash
git add server/src/config/groupModules.js server/src/controllers/groupTeam.controller.js \
        server/src/routes/group.routes.js server/src/controllers/chainAuditRead.test.js
git commit -m "feat(chain): owner-only history read route

Same tier as member management: the record of who holds power belongs to the
person who grants it. memberId narrows within your chain and can never widen
past it."
```

---

## Task 5: The history UI

**Files:**
- Modify: `client/src/api/group.js`
- Create: `client/src/components/chain/MemberHistory.jsx`
- Create: `client/src/pages/group/GroupHistoryPage.jsx`
- Modify: `client/src/layouts/GroupLayout.jsx`
- Modify: `client/src/App.jsx`
- Test: `client/src/components/chain/__tests__/memberHistory.test.jsx` (create)

**Interfaces:**
- Consumes: `GET /group/history` (Task 4)

- [ ] **Step 1: Add the API call**

In `client/src/api/group.js`:

```js
export const getChainHistory = (params = {}) =>
  axiosInstance.get('/group/history', { params }).then((r) => r.data);
```

- [ ] **Step 2: Write the failing test**

Create `client/src/components/chain/__tests__/memberHistory.test.jsx`:

```jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

import MemberHistory from '../MemberHistory.jsx';

vi.mock('../../../api/group.js', () => ({
  getChainHistory: vi.fn(() => Promise.resolve({
    entries: [
      { _id: '1', action: 'member.updated', at: '2026-08-11T09:00:00Z',
        actor: { kind: 'owner', name: 'Owner Name', title: 'Owner' },
        target: { type: 'member', label: 'Asha Nair (CFO)' },
        changes: { added: [], removed: ['finance:approve'] } },
      { _id: '2', action: 'member.created', at: '2026-08-01T09:00:00Z',
        actor: { kind: 'superadmin', name: 'Root Admin', title: 'root' },
        target: { type: 'member', label: 'Asha Nair (CFO)' } },
    ],
  })),
}));

describe('MemberHistory', () => {
  beforeEach(() => vi.clearAllMocks());

  test('names what changed, not just that something did', async () => {
    render(<MemberHistory memberId="m1" />);
    await waitFor(() => expect(screen.getByText(/finance:approve/)).toBeInTheDocument());
  });

  test('shows when it was US, so a support action is not mistaken for their own', async () => {
    render(<MemberHistory memberId="m1" />);
    await waitFor(() => expect(screen.getByText(/Root Admin/)).toBeInTheDocument());
    expect(screen.getByText(/RestroBomb support/i)).toBeInTheDocument();
  });

  test('an empty history says so rather than rendering nothing', async () => {
    const { getChainHistory } = await import('../../../api/group.js');
    getChainHistory.mockResolvedValueOnce({ entries: [] });
    render(<MemberHistory memberId="m1" />);
    await waitFor(() => expect(screen.getByText(/No changes recorded/i)).toBeInTheDocument());
  });
});
```

- [ ] **Step 3: Run it and watch it fail**

Run: `cd client && npx vitest run src/components/chain/__tests__/memberHistory.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 4: Write `MemberHistory`**

Create `client/src/components/chain/MemberHistory.jsx`. It renders one timeline; `memberId` is optional, and omitting it shows the whole chain.

Requirements the test pins, plus the styling rules:
- Each row: when, who (with `RestroBomb support` shown for `actor.kind === 'superadmin'`), and what.
- Access changes render the named keys — "Removed `finance:approve`" — never a raw array dump.
- Money rows render the amount with `₹` and the branch.
- Empty state reads "No changes recorded yet."
- Match the card and table styling already used in `GroupMembersPanel.jsx`; inline `<svg>` only, no emoji.

- [ ] **Step 5: Write the chain-wide page and wire the route**

Create `client/src/pages/group/GroupHistoryPage.jsx` rendering `<MemberHistory />` with no `memberId`, headed "History" with the line "Every change to who can sign in, and every approval they made."

In `client/src/App.jsx`:

```jsx
const GroupHistoryPage = lazy(() => import('./pages/group/GroupHistoryPage.jsx'));
```
```jsx
          <Route path="history" element={<Suspense fallback={<PageLoader />}><GroupHistoryPage /></Suspense>} />
```

- [ ] **Step 6: Add the owner-only nav item**

In `client/src/layouts/GroupLayout.jsx`, append to `navItems` after Team, with `ownerOnly: true` and an inline `<svg>` clock icon. `visibleNavFor` already hides `ownerOnly` items from every executive — no change to that function.

Append to `client/src/layouts/__tests__/groupLayoutNav.test.jsx`:

```jsx
test('History is owner-only too', () => {
  expect(visibleNavFor(null).map((i) => i.label)).toContain('History');
  const everything = ['overview', 'reports', 'finance', 'finance:approve', 'offers', 'offers:publish', 'branches:enter'];
  expect(visibleNavFor({ permissions: everything }).map((i) => i.label)).not.toContain('History');
});
```

Note: the `visibleNavFor(null)` `toEqual` assertion at the top of that file lists every label and will need "History" appended. That is a mechanical consequence of adding the item, not an unrelated fix — say so in your report.

- [ ] **Step 7: Show it on the Team screen**

In `client/src/components/chain/GroupMembersPanel.jsx`, render `<MemberHistory memberId={m._id} />` inside the expanded row for a member, or behind a "History" toggle on each row — match whatever disclosure pattern the file already uses rather than introducing a new one.

- [ ] **Step 8: Run the tests**

```bash
cd client && npx vitest run src/components/chain/ src/pages/group/ src/layouts/__tests__/groupLayoutNav.test.jsx
```
Expected: PASS.

These were already red before this plan and are NOT yours to fix: client `OwnerLayout.notifications` (3), `operationalRoleNav` (1), `roleMatrix` captain (1).

- [ ] **Step 9: Commit**

```bash
git add client/src/components/chain/ client/src/pages/group/GroupHistoryPage.jsx \
        client/src/layouts/ client/src/App.jsx client/src/api/group.js
git commit -m "feat(chain): history UI, owner-only

One timeline component serving both the per-member panel and the chain-wide
page. Support actions are labelled as ours, so an owner is never left thinking
a change came from nowhere."
```

---

## Deployment

No migration. The collection starts empty, so history begins at deploy. The only behaviour change to anything existing is `expense.approval.byName`, which starts recording the real approver for new approvals; existing rows keep saying "Group owner" because that is what was recorded.

## Open question carried from the spec

Should a deactivated executive's rows survive the 365-day TTL? The TTL is on `at`, so an old grant expires even while the member is still active. Probably right for a chain — but if a longer audit window is ever needed, the TTL is the knob, and it should be a deliberate change rather than a discovery.
