# Chain / Multi-Branch Group — Foundation + Consolidated Dashboard — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let one login (a "group owner") see all their branches consolidated under one roof, enter any branch with full or view-only powers, while each branch's own owner experience is untouched.

**Architecture:** A new `RestaurantGroup` collection holds the group owner login and a `branches[]` membership list with a per-branch access level. Group login issues a `group_owner` JWT; a `POST /group/branches/:rid/enter` endpoint re-validates membership and mints a branch-scoped `owner` token carrying `access`. A single global `enforceViewOnly` middleware hard-blocks writes on view-only branches. A consolidated dashboard endpoint reuses the extracted per-branch today-summary aggregation across all branches. Superadmin CRUD provisions groups and attaches/detaches branches.

**Tech Stack:** Node.js + Express (ES modules, `node --test`), Mongoose, JWT (HS256), React + Vite + Zustand (client), vitest.

## Global Constraints

- **ES modules only** (`import`/`export`) on the server.
- **Server tests:** run with `MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test <file>`.
- **Client tests:** run under nvm node 22 (x64): `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run <file>`.
- **No emoji in UI** — real inline `<svg>` icons only (client has no icon library).
- **API error shape:** `{ error: 'message' }`.
- **JWT:** sign via `signToken(payload)` from `server/src/services/auth.service.js`; decode happens in `authenticate` middleware.
- **Membership source of truth:** `RestaurantGroup.branches[]`. `Restaurant.groupId` is a denormalized cache kept in sync on every attach/detach.
- **Access enum:** `'full' | 'view'`, default `'full'`.
- **Work happens in the `feat/chain-group` worktree.** Commit after every task.

---

## File Structure

**Server — create:**
- `server/src/models/RestaurantGroup.js` — group schema
- `server/src/models/RestaurantGroup.test.js` — model tests
- `server/src/middleware/viewOnly.middleware.js` — `enforceViewOnly`
- `server/src/controllers/group.controller.js` — group-owner endpoints (`me`, `enter`, `summary`)
- `server/src/routes/group.routes.js` — `/api/v1/group/*`
- `server/src/controllers/groupAdmin.controller.js` — superadmin group CRUD
- `server/src/utils/todaySummary.js` — extracted `computeTodaySummary`
- `server/src/controllers/__tests__/group.controller.test.js` — group endpoint tests
- `server/src/middleware/__tests__/viewOnly.middleware.test.js` — middleware unit test
- `server/src/controllers/__tests__/groupAdmin.controller.test.js` — admin CRUD tests

**Server — modify:**
- `server/src/models/Restaurant.js` — add `groupId`
- `server/src/services/auth.service.js` — (no change; reused)
- `server/src/middleware/auth.middleware.js` — pass `actingAs`, `groupId`, `access` onto `req.user`; add `requireGroupOwner`
- `server/src/controllers/auth.controller.js` — group-owner branch in `login`
- `server/src/controllers/todayReport.controller.js` — call extracted `computeTodaySummary`
- `server/src/app.js` — mount `enforceViewOnly` + `groupRoutes`; wire admin routes
- `server/src/routes/superadmin.routes.js` — mount group admin routes

**Client — create:**
- `client/src/api/group.js` — group API helpers
- `client/src/pages/group/GroupHome.jsx` — consolidated dashboard
- `client/src/components/group/BranchCard.jsx` — one branch tile
- `client/src/components/group/BranchSwitcher.jsx` — top-bar switcher
- `client/src/components/group/GroupBanner.jsx` — "acting as group" in-branch bar
- `client/src/pages/superadmin/GroupsPage.jsx` — superadmin management
- `client/src/pages/group/GroupHome.test.jsx` — render test
- `client/src/store/__tests__/groupAuth.test.js` — store flow test

**Client — modify:**
- `client/src/store/authStore.js` — group session shape + enter/back-to-group token swap
- `client/src/App.jsx` — route group owner to GroupHome; superadmin groups route

---

## PART 1 — SERVER: DATA MODEL

### Task 1: `RestaurantGroup` model

**Files:**
- Create: `server/src/models/RestaurantGroup.js`
- Test: `server/src/models/RestaurantGroup.test.js`

**Interfaces:**
- Produces: default-exported Mongoose model `RestaurantGroup` with fields `name`, `slug`, `logo`, `owner{name,email,phone,passwordHash,otpCode,otpExpiresAt,otpAttempts,otpLockedUntil}`, `branches[{restaurantId, access, addedAt}]`, `createdBy`, `isActive`, `ownerLastLoginAt`, timestamps. `owner.email` unique; `branches.access` enum `['full','view']` default `'full'`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/RestaurantGroup.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import RestaurantGroup from './RestaurantGroup.js';

test('RestaurantGroup requires name and owner fields', () => {
  const g = new RestaurantGroup({});
  const err = g.validateSync();
  assert.ok(err.errors.name, 'name required');
  assert.ok(err.errors['owner.email'], 'owner.email required');
  assert.ok(err.errors['owner.passwordHash'], 'owner.passwordHash required');
});

test('branches.access defaults to full and enforces enum', () => {
  const g = new RestaurantGroup({
    name: 'Kebab Co',
    owner: { name: 'A', email: 'a@x.com', phone: '9', passwordHash: 'h' },
    branches: [{ restaurantId: new mongoose.Types.ObjectId() }],
  });
  assert.equal(g.validateSync(), undefined, 'valid doc');
  assert.equal(g.branches[0].access, 'full');

  g.branches.push({ restaurantId: new mongoose.Types.ObjectId(), access: 'nope' });
  const err = g.validateSync();
  assert.ok(err.errors['branches.1.access'], 'access enum enforced');
});

test('isActive defaults to true', () => {
  const g = new RestaurantGroup({
    name: 'X', owner: { name: 'A', email: 'a@x.com', phone: '9', passwordHash: 'h' },
  });
  assert.equal(g.isActive, true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/RestaurantGroup.test.js`
Expected: FAIL — cannot find module `./RestaurantGroup.js`.

- [ ] **Step 3: Write the model**

```js
// server/src/models/RestaurantGroup.js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const BranchLinkSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    access: { type: String, enum: ['full', 'view'], default: 'full' },
    addedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const RestaurantGroupSchema = new Schema(
  {
    name: { type: String, required: true },
    slug: { type: String, unique: true, sparse: true },
    logo: { type: String },
    owner: {
      name: { type: String, required: true },
      email: { type: String, required: true, unique: true, lowercase: true, trim: true },
      phone: { type: String, required: true },
      passwordHash: { type: String, required: true },
      otpCode: { type: String },
      otpExpiresAt: { type: Date },
      otpAttempts: { type: Number, default: 0 },
      otpLockedUntil: { type: Date },
    },
    branches: { type: [BranchLinkSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: 'Admin' },
    isActive: { type: Boolean, default: true },
    ownerLastLoginAt: { type: Date },
  },
  { timestamps: true }
);

RestaurantGroupSchema.index({ 'branches.restaurantId': 1 });

export default mongoose.model('RestaurantGroup', RestaurantGroupSchema);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/RestaurantGroup.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/RestaurantGroup.js server/src/models/RestaurantGroup.test.js
git commit -m "feat(chain): RestaurantGroup model"
```

---

### Task 2: `Restaurant.groupId` denormalized field

**Files:**
- Modify: `server/src/models/Restaurant.js`
- Test: `server/src/models/__tests__/restaurantGroupId.test.js` (create)

**Interfaces:**
- Produces: `Restaurant.groupId` (`ObjectId ref 'RestaurantGroup'`, indexed, default `null`).

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/__tests__/restaurantGroupId.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import Restaurant from '../Restaurant.js';

test('Restaurant has a groupId path defaulting to null', () => {
  const path = Restaurant.schema.path('groupId');
  assert.ok(path, 'groupId path exists');
  assert.equal(path.instance, 'ObjectId');
  const r = new Restaurant({
    name: 'B', owner: { name: 'o', email: 'o@x.com', phone: '9', passwordHash: 'h' },
  });
  assert.equal(r.groupId, null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/__tests__/restaurantGroupId.test.js`
Expected: FAIL — `groupId path exists` assertion fails.

- [ ] **Step 3: Add the field**

In `server/src/models/Restaurant.js`, immediately after the `slug` field (line ~7, before the `owner` subdoc), add:

```js
    /** Denormalized chain membership. Source of truth is RestaurantGroup.branches[]; kept in sync on attach/detach. */
    groupId: { type: Schema.Types.ObjectId, ref: 'RestaurantGroup', default: null, index: true },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/models/__tests__/restaurantGroupId.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/__tests__/restaurantGroupId.test.js
git commit -m "feat(chain): Restaurant.groupId denormalized field"
```

---

## PART 2 — SERVER: AUTH & MIDDLEWARE

### Task 3: `authenticate` carries group claims + `requireGroupOwner`

**Files:**
- Modify: `server/src/middleware/auth.middleware.js`
- Test: `server/src/middleware/__tests__/groupClaims.test.js` (create)

**Interfaces:**
- Consumes: `verifyToken` (existing).
- Produces: after `authenticate`, `req.user` includes `actingAs` (or `null`), `groupId` (or `null`), `access` (or `null`). New export `requireGroupOwner = [authenticate, authorize('group_owner')]`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/middleware/__tests__/groupClaims.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { authenticate, requireGroupOwner } from '../auth.middleware.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

function mkReq(payload) {
  const token = jwt.sign(payload, process.env.JWT_SECRET, { algorithm: 'HS256' });
  return { cookies: {}, headers: { authorization: `Bearer ${token}` } };
}
function mkRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}

test('authenticate copies actingAs/groupId/access onto req.user', async () => {
  // superadmin-style role skips Session lookup; use a role in the admin skip-list is not group_owner,
  // so instead stub: group tokens are NOT in the admin list and WOULD hit Session. Use role superadmin path?
  // For a pure unit test we bypass Session by using role 'superadmin' is wrong. Instead assert on a
  // group_owner token by mocking Session via env: authenticate requires a Session for non-admin roles.
  // We validate the claim-copy for an admin role that skips Session.
  const req = mkReq({ id: 'g1', role: 'superadmin', groupId: 'g1', actingAs: 'group', access: 'view' });
  const res = mkRes();
  let called = false;
  await authenticate(req, res, () => { called = true; });
  assert.equal(called, true);
  assert.equal(req.user.actingAs, 'group');
  assert.equal(req.user.groupId, 'g1');
  assert.equal(req.user.access, 'view');
});

test('requireGroupOwner is an array ending in an authorize guard', () => {
  assert.ok(Array.isArray(requireGroupOwner));
  assert.equal(requireGroupOwner.length, 2);
  assert.equal(typeof requireGroupOwner[1], 'function');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/middleware/__tests__/groupClaims.test.js`
Expected: FAIL — `req.user.actingAs` undefined and/or `requireGroupOwner` not exported.

- [ ] **Step 3: Implement**

In `server/src/middleware/auth.middleware.js`, extend the `req.user` assignment inside `authenticate` (the object literal at ~line 43) to:

```js
    req.user = {
      id: decoded.id,
      email: decoded.email,
      role: decoded.role,
      restaurantId: decoded.restaurantId || null,
      permissions: decoded.permissions || [],
      actingAs: decoded.actingAs || null,
      groupId: decoded.groupId || null,
      access: decoded.access || null,
    };
```

Also add `'group_owner'` to the `isAdmin` skip-list check so group tokens (which have no restaurant Session at login time... actually group login DOES create a Session). Leave the skip-list unchanged; instead add near the other exports:

```js
export const requireGroupOwner = [authenticate, authorize('group_owner')];
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/middleware/__tests__/groupClaims.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/middleware/auth.middleware.js server/src/middleware/__tests__/groupClaims.test.js
git commit -m "feat(chain): auth carries group claims + requireGroupOwner"
```

---

### Task 4: `enforceViewOnly` middleware

**Files:**
- Create: `server/src/middleware/viewOnly.middleware.js`
- Test: `server/src/middleware/__tests__/viewOnly.middleware.test.js`

**Interfaces:**
- Produces: named export `enforceViewOnly(req, res, next)`. When `req.user?.access === 'view'` and `req.method ∈ {POST,PUT,PATCH,DELETE}`, responds `403 { error: 'This branch is view-only for your group account.' }`. Otherwise calls `next()`. Safe no-op when `req.user` absent.

- [ ] **Step 1: Write the failing test**

```js
// server/src/middleware/__tests__/viewOnly.middleware.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enforceViewOnly } from '../viewOnly.middleware.js';

function res() {
  return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
}

test('blocks POST on view-only session', () => {
  const r = res(); let nexted = false;
  enforceViewOnly({ method: 'POST', user: { access: 'view' } }, r, () => { nexted = true; });
  assert.equal(nexted, false);
  assert.equal(r.code, 403);
  assert.match(r.body.error, /view-only/i);
});

test('allows GET on view-only session', () => {
  const r = res(); let nexted = false;
  enforceViewOnly({ method: 'GET', user: { access: 'view' } }, r, () => { nexted = true; });
  assert.equal(nexted, true);
});

test('allows POST for full-access session', () => {
  const r = res(); let nexted = false;
  enforceViewOnly({ method: 'POST', user: { access: 'full' } }, r, () => { nexted = true; });
  assert.equal(nexted, true);
});

test('no-op when no user (public/unauthed)', () => {
  const r = res(); let nexted = false;
  enforceViewOnly({ method: 'POST', user: undefined }, r, () => { nexted = true; });
  assert.equal(nexted, true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/middleware/__tests__/viewOnly.middleware.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// server/src/middleware/viewOnly.middleware.js
const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Read-like POSTs a view-only group session should still be allowed to hit.
// Empty at launch; add exact paths here if any read endpoint uses POST.
const READ_ALLOWLIST = new Set([]);

/**
 * Hard gate for group "view-only" branch sessions. A branch token minted with
 * access:'view' may only read. Mounted globally after token decode; a no-op for
 * every session that lacks `access` (normal owners, staff, public).
 */
export function enforceViewOnly(req, res, next) {
  if (req.user?.access === 'view' && MUTATING.has(req.method) && !READ_ALLOWLIST.has(req.path)) {
    return res.status(403).json({ error: 'This branch is view-only for your group account.' });
  }
  return next();
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/middleware/__tests__/viewOnly.middleware.test.js`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/middleware/viewOnly.middleware.js server/src/middleware/__tests__/viewOnly.middleware.test.js
git commit -m "feat(chain): enforceViewOnly write-gate middleware"
```

---

## PART 3 — SERVER: GROUP LOGIN + ENDPOINTS

### Task 5: Group-owner branch in `login`

**Files:**
- Modify: `server/src/controllers/auth.controller.js`
- Test: `server/src/controllers/__tests__/groupLogin.test.js` (create)

**Interfaces:**
- Consumes: `RestaurantGroup` model, `comparePassword`, `signToken`, `createSession`, `setAuthCookie`.
- Produces: `login` resolves a `RestaurantGroup.owner` after Restaurant-owner match fails but before/at the Staff stage; on match issues token `{ id, role:'group_owner', groupId, restaurantId:null, email }`, creates a Session with `userModel:'RestaurantGroup'`, returns `{ user:{ id, role:'group_owner', groupId, email }, kind:'group' }`.

Implementation note: insert the group check **after** the Restaurant-owner block and **before** the Staff block, guarded by `roleHint === 'owner'` (group owners log in from the owner tab). This preserves branch/staff precedence.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/groupLogin.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import { hashPassword } from '../../services/auth.service.js';
import { login } from '../auth.controller.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() {
  return { code: 200, body: null, cookies: [],
    status(c){ this.code = c; return this; },
    json(b){ this.body = b; return this; },
    cookie(...a){ this.cookies.push(a); return this; },
    clearCookie(){ return this; } };
}

test('group owner logs in and gets a group_owner token payload', async () => {
  const g = await RestaurantGroup.create({
    name: 'Kebab Co',
    owner: { name: 'G', email: 'group@x.com', phone: '900', passwordHash: await hashPassword('secret12') },
  });
  const req = { body: { email: 'group@x.com', password: 'secret12', role: 'owner' }, headers: {}, ip: '1.1.1.1' };
  const res = mkRes();
  await login(req, res, (e) => { throw e; });
  assert.equal(res.code, 200);
  assert.equal(res.body.user.role, 'group_owner');
  assert.equal(String(res.body.user.groupId), String(g._id));
  assert.equal(res.body.kind, 'group');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/groupLogin.test.js`
Expected: FAIL — falls through to Staff branch → 401 `Invalid email or password`.

- [ ] **Step 3: Implement**

At the top of `server/src/controllers/auth.controller.js`, add the import:

```js
import RestaurantGroup from '../models/RestaurantGroup.js';
```

In `login`, immediately **after** the Restaurant-owner `if (restaurant && ownerMatch) { ... }` block and **before** `const staff = await Staff.findOne(...)`, insert:

```js
    // Chain group owner (owner tab only). Branch/staff logins are checked first, so
    // group emails — kept distinct at create time — resolve unambiguously here.
    if (roleHint === 'owner') {
      const group = await RestaurantGroup.findOne({ 'owner.email': ownerEmailRegexExact(email) });
      const groupHash = group?.owner?.passwordHash || DUMMY_HASH;
      const groupMatch = await comparePassword(password, groupHash);
      if (group && groupMatch) {
        if (group.isActive === false) return res.status(403).json({ error: 'Account deactivated.' });
        const token = signToken({
          id: group._id.toString(),
          role: 'group_owner',
          groupId: group._id.toString(),
          restaurantId: null,
          email: group.owner.email,
        });
        RestaurantGroup.updateOne({ _id: group._id }, { $set: { ownerLastLoginAt: new Date() } }).catch(() => {});
        await createSession(token, group._id, 'RestaurantGroup', null, req);
        setAuthCookie(res, AUTH_COOKIE, token, 7 * 24 * 60 * 60 * 1000);
        return res.json({
          kind: 'group',
          user: { id: group._id, role: 'group_owner', groupId: group._id, email: group.owner.email },
        });
      }
    }
```

Note: `Session` schema's `userModel` must accept `'RestaurantGroup'`. If it is an enum, add `'RestaurantGroup'`. Verify by reading `server/src/models/Session.js`; if `userModel` has an `enum`, extend it (and note it in the commit). If it has no enum, no change needed.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/groupLogin.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/auth.controller.js server/src/controllers/__tests__/groupLogin.test.js server/src/models/Session.js
git commit -m "feat(chain): group owner login issues group_owner token"
```

---

### Task 6: Group controller — `getGroupMe` + `enterBranch`

**Files:**
- Create: `server/src/controllers/group.controller.js`
- Create: `server/src/routes/group.routes.js`
- Modify: `server/src/app.js` (mount route + `enforceViewOnly`)
- Test: `server/src/controllers/__tests__/group.controller.test.js`

**Interfaces:**
- Consumes: `RestaurantGroup`, `Restaurant`, `signToken`, `createSession` is NOT exported — instead these branch tokens are stateless owner tokens; **do create a Session** so `authenticate`'s Session check passes. Export a small `createSession`-equivalent OR reuse. Since `createSession` in `auth.controller.js` is not exported, add a shared helper.
- Produces:
  - `getGroupMe(req,res)` → `{ group:{ id,name,logo }, branches:[{ restaurantId, name, city, access, isActive }] }`.
  - `enterBranch(req,res)` → validates `:rid ∈ group.branches`; on success signs `{ id:groupId, role:'owner', restaurantId:rid, actingAs:'group', groupId, access }`, creates a Session (`userModel:'Restaurant'`, restaurantId=rid), sets the auth cookie, returns `{ token, restaurantId, access }`. 403 if not a member; 404 if branch missing/inactive.

**Sub-step 6a — shared session helper.** To avoid duplicating `createSession`, add an exported helper in a new util and use it from both controllers.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/group.controller.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import { verifyToken } from '../../services/auth.service.js';
import { getGroupMe, enterBranch } from '../group.controller.js';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() {
  return { code: 200, body: null,
    status(c){ this.code = c; return this; },
    json(b){ this.body = b; return this; },
    cookie(){ return this; } };
}
async function seed() {
  const rA = await Restaurant.create({ name: 'Branch A', city: 'Mumbai', owner: { name: 'o', email: `a${Date.now()}@x.com`, phone: '1', passwordHash: 'h' } });
  const rB = await Restaurant.create({ name: 'Branch B', city: 'Pune', owner: { name: 'o', email: `b${Date.now()}@x.com`, phone: '2', passwordHash: 'h' } });
  const g = await RestaurantGroup.create({
    name: 'Chain', owner: { name: 'G', email: `g${Date.now()}@x.com`, phone: '9', passwordHash: 'h' },
    branches: [{ restaurantId: rA._id, access: 'full' }, { restaurantId: rB._id, access: 'view' }],
  });
  return { g, rA, rB };
}

test('getGroupMe returns branches with access', async () => {
  const { g } = await seed();
  const req = { user: { role: 'group_owner', groupId: String(g._id) }, headers: {} };
  const res = mkRes();
  await getGroupMe(req, res, (e) => { throw e; });
  assert.equal(res.body.branches.length, 2);
  const accessById = Object.fromEntries(res.body.branches.map(b => [b.name, b.access]));
  assert.equal(accessById['Branch A'], 'full');
  assert.equal(accessById['Branch B'], 'view');
});

test('enterBranch mints a scoped owner token with access', async () => {
  const { g, rB } = await seed();
  const req = { user: { role: 'group_owner', groupId: String(g._id), id: String(g._id) }, params: { rid: String(rB._id) }, headers: {}, ip: '1.1.1.1' };
  const res = mkRes();
  await enterBranch(req, res, (e) => { throw e; });
  assert.equal(res.code, 200);
  const payload = verifyToken(res.body.token);
  assert.equal(payload.role, 'owner');
  assert.equal(String(payload.restaurantId), String(rB._id));
  assert.equal(payload.access, 'view');
  assert.equal(payload.actingAs, 'group');
});

test('enterBranch 403 for non-member branch', async () => {
  const { g } = await seed();
  const stranger = await Restaurant.create({ name: 'Other', owner: { name: 'o', email: `z${Date.now()}@x.com`, phone: '3', passwordHash: 'h' } });
  const req = { user: { role: 'group_owner', groupId: String(g._id), id: String(g._id) }, params: { rid: String(stranger._id) }, headers: {}, ip: '1' };
  const res = mkRes();
  await enterBranch(req, res, (e) => { throw e; });
  assert.equal(res.code, 403);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/group.controller.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3a: Create the shared session helper**

Create `server/src/services/sessionCreate.js`:

```js
// server/src/services/sessionCreate.js
import crypto from 'crypto';
import { UAParser } from 'ua-parser-js';
import Session from '../models/Session.js';

function parseDevice(userAgent) {
  const p = new UAParser(userAgent || '');
  const b = p.getBrowser(), o = p.getOS(), d = p.getDevice();
  const deviceType = d.type === 'mobile' ? 'Mobile' : d.type === 'tablet' ? 'Tablet' : 'Desktop';
  const browser = [b.name, b.version?.split('.')[0]].filter(Boolean).join(' ') || 'Unknown';
  const os = [o.name, o.version].filter(Boolean).join(' ') || 'Unknown';
  return { browser, os, deviceType };
}

/** Create a login Session row for a freshly signed token. Shared by owner/group login + branch-enter. */
export async function createLoginSession(token, userId, userModel, restaurantId, req) {
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const { browser, os, deviceType } = parseDevice(req.headers?.['user-agent']);
  const ip = req.ip || req.headers?.['x-forwarded-for']?.split(',')[0]?.trim() || '';
  await Session.create({ userId, userModel, restaurantId, tokenHash, browser, os, deviceType, ip });
}
```

- [ ] **Step 3b: Create the group controller**

```js
// server/src/controllers/group.controller.js
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import { signToken } from '../services/auth.service.js';
import { createLoginSession } from '../services/sessionCreate.js';
import { setAuthCookie, AUTH_COOKIE } from '../services/cookieAuth.js';

async function loadGroup(req) {
  const groupId = req.user?.groupId;
  if (!groupId) return null;
  return RestaurantGroup.findById(groupId);
}

export async function getGroupMe(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = group.branches.map((b) => b.restaurantId);
    const restos = await Restaurant.find({ _id: { $in: ids } })
      .select('name city isActive logo').lean();
    const byId = Object.fromEntries(restos.map((r) => [String(r._id), r]));
    const branches = group.branches.map((b) => {
      const r = byId[String(b.restaurantId)] || {};
      return {
        restaurantId: String(b.restaurantId),
        name: r.name || 'Unknown branch',
        city: r.city || null,
        logo: r.logo || null,
        access: b.access,
        isActive: r.isActive !== false,
      };
    });
    res.json({ group: { id: String(group._id), name: group.name, logo: group.logo || null }, branches });
  } catch (err) { next(err); }
}

export async function enterBranch(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const rid = String(req.params.rid);
    const link = group.branches.find((b) => String(b.restaurantId) === rid);
    if (!link) return res.status(403).json({ error: 'Not a branch of your group.' });
    const resto = await Restaurant.findById(rid).select('name isActive').lean();
    if (!resto) return res.status(404).json({ error: 'Branch not found' });

    const token = signToken({
      id: group._id.toString(),
      role: 'owner',
      restaurantId: rid,
      actingAs: 'group',
      groupId: group._id.toString(),
      access: link.access,
      email: group.owner.email,
    });
    await createLoginSession(token, group._id, 'Restaurant', rid, req);
    setAuthCookie(res, AUTH_COOKIE, token, 7 * 24 * 60 * 60 * 1000);
    res.json({ token, restaurantId: rid, access: link.access, branchName: resto.name });
  } catch (err) { next(err); }
}
```

- [ ] **Step 3c: Create the route file**

```js
// server/src/routes/group.routes.js
import { Router } from 'express';
import { requireGroupOwner } from '../middleware/auth.middleware.js';
import { getGroupMe, enterBranch, getGroupSummary } from '../controllers/group.controller.js';

const router = Router();

router.get('/group/me', ...requireGroupOwner, getGroupMe);
router.post('/group/branches/:rid/enter', ...requireGroupOwner, enterBranch);
router.get('/group/summary', ...requireGroupOwner, getGroupSummary);

export default router;
```

Note: `getGroupSummary` is added in Task 8. To keep this task's route file compiling before Task 8 exists, define a temporary stub export in `group.controller.js` now:

```js
export async function getGroupSummary(req, res) { res.json({ branches: [], totals: {} }); }
```

Task 8 replaces the stub body.

- [ ] **Step 3d: Mount in `app.js`**

In `server/src/app.js`:
1. Add imports near the other route imports:
   ```js
   import groupRoutes from './routes/group.routes.js';
   import { enforceViewOnly } from './middleware/viewOnly.middleware.js';
   ```
2. Mount `enforceViewOnly` globally **after** `app.use(sanitizeBody);` (line ~245) and **before** the first `/api/v1/restaurants` route mount:
   ```js
   app.use(enforceViewOnly);
   ```
   (It reads `req.user`, which is set per-route by `authenticate`; mounting it app-wide is safe because it is a no-op until a route's `authenticate` has populated `req.user`. Because `authenticate` runs inside each route's middleware chain, `enforceViewOnly` at the app level runs BEFORE `req.user` exists — so instead mount it at the router boundary.)

   **Correction — mount inside the restaurant router chain instead.** Because `authenticate` populates `req.user` per-route (not globally), the app-level position would see no `req.user`. Mount `enforceViewOnly` in `group.routes.js`? No — the writes we gate are on `/api/v1/restaurants/*`. The correct, minimal placement: add `enforceViewOnly` to the shared restaurant-auth guards. Simplest robust approach: wrap it right after `authenticate` by editing `authenticate` to call it? Keep separation — instead register it as global but make it defer: it already no-ops when `req.user` is undefined, and by the time route handlers run, `authenticate` (inside the route chain) has set `req.user`. **However** app-level middleware runs before route-level `authenticate`. Therefore mount `enforceViewOnly` as the FIRST element of each restaurant route file's chain is impractical.

   **Final decision (implement this):** Mount `enforceViewOnly` globally, but have it re-derive access from the token itself rather than depend on `req.user`. Update the middleware to decode the token when `req.user` is absent:

   Replace the body of `enforceViewOnly` (Task 4 file) with a version that reads access from `req.user` OR from the bearer/cookie token:

   ```js
   import { verifyToken } from '../services/auth.service.js';
   import { AUTH_COOKIE } from '../services/cookieAuth.js';

   const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

   function accessFromReq(req) {
     if (req.user?.access) return req.user.access;
     let token = req.cookies?.[AUTH_COOKIE];
     if (!token) {
       const h = req.headers?.authorization;
       if (h?.startsWith('Bearer ')) token = h.slice(7);
     }
     if (!token) return null;
     try { return verifyToken(token).access || null; } catch { return null; }
   }

   export function enforceViewOnly(req, res, next) {
     if (MUTATING.has(req.method) && accessFromReq(req) === 'view') {
       return res.status(403).json({ error: 'This branch is view-only for your group account.' });
     }
     return next();
   }
   ```

   Then mount globally after `app.use(sanitizeBody);`:
   ```js
   app.use(enforceViewOnly);
   ```
   Update the Task 4 unit test: the four existing cases still hold (they pass `req.user`), and add one case exercising the token path is optional. **Re-run the Task 4 test after this change to confirm still green.**
3. Mount the group router alongside the other `/api/v1` mounts:
   ```js
   app.use('/api/v1', groupRoutes);
   ```

- [ ] **Step 4: Run tests**

Run:
```
cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/group.controller.test.js src/middleware/__tests__/viewOnly.middleware.test.js
```
Expected: PASS (group: 3, viewOnly: 4).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/group.controller.js server/src/routes/group.routes.js server/src/services/sessionCreate.js server/src/middleware/viewOnly.middleware.js server/src/app.js server/src/controllers/__tests__/group.controller.test.js
git commit -m "feat(chain): group /me + branch enter + global view-only gate"
```

---

## PART 4 — SERVER: CONSOLIDATED DASHBOARD

### Task 7: Extract `computeTodaySummary`

**Files:**
- Create: `server/src/utils/todaySummary.js`
- Modify: `server/src/controllers/todayReport.controller.js`
- Test: `server/src/utils/__tests__/todaySummary.test.js`

**Interfaces:**
- Produces: `computeTodaySummary(restaurantId, { start, end }) → { totals:{orders,revenue,aov,cancelled}, pipeline:{received,preparing,ready}, byChannel, byPayment, topItems:[{name,qty,revenue}] }`. Pure DB read; caller supplies the resolved window.
- The existing `getTodaySummary` controller calls this for the single-restaurant path (its extra fields — hourly, serviceSpeed, byTimeSlot — remain in the controller; the group rollup does not need them).

Scope note: to keep risk low, `computeTodaySummary` extracts **only** the `$facet` for totals/cancelledTotals/pipeline/byChannel/byPayment/topItems and the post-processing into `totals/pipeline/byChannel/byPayment/topItems`. The controller keeps computing hourly/byTimeSlot/serviceSpeed/deliveryStats itself and merges.

- [ ] **Step 1: Write the failing test**

```js
// server/src/utils/__tests__/todaySummary.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Order from '../../models/Order.js';
import { computeTodaySummary } from '../todaySummary.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

test('computeTodaySummary rolls up live orders at bill level', async () => {
  const rid = new mongoose.Types.ObjectId();
  const now = new Date();
  await Order.create([
    { restaurantId: rid, status: 'served', total: 200, paymentMethod: 'cash', orderType: 'dine_in', createdAt: now, items: [{ name: 'Tea', quantity: 2, price: 100 }] },
    { restaurantId: rid, status: 'cancelled', total: 999, createdAt: now, items: [] },
  ]);
  const start = new Date(now.getTime() - 3600e3);
  const end = new Date(now.getTime() + 3600e3);
  const s = await computeTodaySummary(rid, { start, end });
  assert.equal(s.totals.orders, 1);       // cancelled excluded
  assert.equal(s.totals.revenue, 200);
  assert.equal(s.totals.cancelled, 1);
  assert.equal(s.byPayment.cash.revenue, 200);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/utils/__tests__/todaySummary.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `computeTodaySummary`**

Create `server/src/utils/todaySummary.js`. Move the relevant aggregation + post-processing out of `todayReport.controller.js` (the totals/cancelledTotals/pipeline/byChannel/byPayment/topItems facets and their template loops). Reuse the shared rollup helpers:

```js
// server/src/utils/todaySummary.js
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import { LIVE_STATUSES, billKeyAddFields } from './orderRollup.js';

const PIPELINE_STATUSES = ['received', 'preparing', 'ready'];

/**
 * Core per-restaurant "today" rollup shared by the dashboard controller and the
 * group consolidated dashboard. Caller supplies the resolved [start,end) window.
 */
export async function computeTodaySummary(restaurantId, { start, end }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const baseMatch = {
    restaurantId: rid,
    createdAt: { $gte: start, $lt: end },
    isPlaceholder: { $ne: true },
    isDummy: { $ne: true },
    'internal.isInternal': { $ne: true },
  };
  const [agg] = await Order.aggregate([
    { $match: baseMatch },
    billKeyAddFields,
    { $facet: {
      totals: [
        { $match: { status: { $in: LIVE_STATUSES } } },
        { $group: { _id: '$_billKey', total: { $sum: { $ifNull: ['$total', 0] } } } },
        { $group: { _id: null, orders: { $sum: 1 }, revenue: { $sum: '$total' } } },
      ],
      cancelledTotals: [
        { $match: { status: 'cancelled' } },
        { $group: { _id: null, cancelled: { $sum: 1 }, cancelledAmount: { $sum: { $ifNull: ['$total', 0] } } } },
      ],
      pipeline: [
        { $match: { status: { $in: PIPELINE_STATUSES } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ],
      byChannel: [
        { $match: { status: { $in: LIVE_STATUSES } } },
        { $group: { _id: { ch: { $cond: [{ $eq: ['$tableType', 'room'] }, 'room', { $ifNull: ['$orderType', 'dine_in'] }] }, bill: '$_billKey' }, total: { $sum: { $ifNull: ['$total', 0] } } } },
        { $group: { _id: '$_id.ch', orders: { $sum: 1 }, revenue: { $sum: '$total' } } },
      ],
      byPayment: [
        { $match: { status: { $in: LIVE_STATUSES } } },
        { $group: { _id: { $ifNull: ['$paymentMethod', 'unpaid'] }, orders: { $sum: 1 }, revenue: { $sum: { $ifNull: ['$total', 0] } } } },
      ],
      topItems: [
        { $match: { status: { $in: LIVE_STATUSES } } },
        { $unwind: '$items' },
        { $group: { _id: { menuItemId: '$items.menuItemId', name: '$items.name' }, qty: { $sum: { $ifNull: ['$items.quantity', 0] } }, revenue: { $sum: { $multiply: [{ $ifNull: ['$items.price', 0] }, { $ifNull: ['$items.quantity', 0] }] } } } },
        { $sort: { qty: -1 } },
        { $limit: 5 },
      ],
    } },
  ]);

  const totalsRaw = agg?.totals?.[0] || {};
  const cancelledRaw = agg?.cancelledTotals?.[0] || {};
  const orders = totalsRaw.orders || 0;
  const revenue = totalsRaw.revenue || 0;
  const totals = {
    orders, revenue,
    aov: orders > 0 ? Math.round((revenue / orders) * 100) / 100 : 0,
    cancelled: cancelledRaw.cancelled || 0,
    cancelledAmount: cancelledRaw.cancelledAmount || 0,
  };
  const pipeline = { received: 0, preparing: 0, ready: 0 };
  for (const row of agg?.pipeline || []) if (pipeline[row._id] !== undefined) pipeline[row._id] = row.count || 0;

  const byChannel = { dine_in: { orders: 0, revenue: 0 }, delivery: { orders: 0, revenue: 0 }, counter: { orders: 0, revenue: 0 }, room: { orders: 0, revenue: 0 } };
  for (const row of agg?.byChannel || []) { const k = row._id || 'dine_in'; byChannel[k] = { orders: row.orders || 0, revenue: row.revenue || 0 }; }

  const byPayment = { cash: { orders: 0, revenue: 0 }, upi: { orders: 0, revenue: 0 }, card: { orders: 0, revenue: 0 }, online: { orders: 0, revenue: 0 }, unpaid: { orders: 0, revenue: 0 } };
  for (const row of agg?.byPayment || []) { let k = row._id || 'unpaid'; if (k === 'manual') k = 'cash'; if (!byPayment[k]) byPayment[k] = { orders: 0, revenue: 0 }; byPayment[k].orders += row.orders || 0; byPayment[k].revenue += row.revenue || 0; }

  const topItems = (agg?.topItems || []).map((it) => ({ menuItemId: it._id?.menuItemId ? String(it._id.menuItemId) : null, name: it._id?.name || 'Unknown item', qty: it.qty || 0, revenue: it.revenue || 0 }));

  return { totals, pipeline, byChannel, byPayment, topItems };
}
```

Then refactor `getTodaySummary` in `todayReport.controller.js` to call `computeTodaySummary(restaurantId, { start, end })` and spread its result into the response, keeping the controller's own hourly/byTimeSlot/serviceSpeed/deliveryStats computation. **Run the existing `todayReport.controller.test.js` to confirm no regression.**

- [ ] **Step 4: Run tests**

Run:
```
cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/utils/__tests__/todaySummary.test.js src/controllers/__tests__/todayReport.controller.test.js
```
Expected: PASS (new test + existing today-report suite still green).

- [ ] **Step 5: Commit**

```bash
git add server/src/utils/todaySummary.js server/src/controllers/todayReport.controller.js server/src/utils/__tests__/todaySummary.test.js
git commit -m "refactor(reports): extract computeTodaySummary; reuse in dashboard"
```

---

### Task 8: `getGroupSummary` consolidated endpoint

**Files:**
- Modify: `server/src/controllers/group.controller.js` (replace the stub)
- Test: `server/src/controllers/__tests__/groupSummary.test.js`

**Interfaces:**
- Consumes: `computeTodaySummary`, `dateRangeInTZ` (`server/src/utils/dateRange.js`), `RestaurantGroup`, `Restaurant`.
- Produces: `getGroupSummary(req,res)` → `{ date, totals:{ sales, orders, avgOrderValue, branchCount }, pipeline:{received,preparing,ready}, branches:[{ restaurantId, name, city, access, sales, orders, trendPct, live }], topItems:[{name,qty,sales}] }`. `?date=YYYY-MM-DD` optional (defaults today per branch tz). A branch that throws contributes zeros + `live:false`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/groupSummary.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { getGroupSummary } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c){ this.code=c; return this; }, json(b){ this.body=b; return this; } }; }

test('getGroupSummary sums two branches', async () => {
  const now = new Date();
  const rA = await Restaurant.create({ name: 'A', city: 'Mumbai', owner: { name:'o', email:`a${Date.now()}@x.com`, phone:'1', passwordHash:'h' }, settings: { timezone: 'Asia/Kolkata' } });
  const rB = await Restaurant.create({ name: 'B', city: 'Pune', owner: { name:'o', email:`b${Date.now()}@x.com`, phone:'2', passwordHash:'h' }, settings: { timezone: 'Asia/Kolkata' } });
  await Order.create([
    { restaurantId: rA._id, status: 'served', total: 300, paymentMethod: 'cash', orderType: 'dine_in', createdAt: now, items: [{ name: 'X', quantity: 1, price: 300 }] },
    { restaurantId: rB._id, status: 'served', total: 200, paymentMethod: 'upi', orderType: 'dine_in', createdAt: now, items: [{ name: 'X', quantity: 1, price: 200 }] },
  ]);
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}@x.com`, phone:'9', passwordHash:'h' }, branches: [{ restaurantId: rA._id, access:'full' }, { restaurantId: rB._id, access:'view' }] });
  const req = { user: { role: 'group_owner', groupId: String(g._id) }, query: {} };
  const res = mkRes();
  await getGroupSummary(req, res, (e) => { throw e; });
  assert.equal(res.body.totals.branchCount, 2);
  assert.equal(res.body.totals.sales, 500);
  assert.equal(res.body.totals.orders, 2);
  const names = res.body.branches.map(b => b.name).sort();
  assert.deepEqual(names, ['A', 'B']);
  assert.equal(res.body.topItems[0].name, 'X');
  assert.equal(res.body.topItems[0].qty, 2);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/groupSummary.test.js`
Expected: FAIL — stub returns empty totals.

- [ ] **Step 3: Implement**

Add imports to `group.controller.js`:

```js
import { computeTodaySummary } from '../utils/todaySummary.js';
import { dateRangeInTZ } from '../utils/dateRange.js';
```

Replace the stub `getGroupSummary` with:

```js
export async function getGroupSummary(req, res, next) {
  try {
    const group = await loadGroup(req);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = group.branches.map((b) => b.restaurantId);
    const restos = await Restaurant.find({ _id: { $in: ids } })
      .select('name city isActive settings.timezone').lean();
    const byId = Object.fromEntries(restos.map((r) => [String(r._id), r]));
    const dateStr = (req.query.date && String(req.query.date).trim()) || null;

    const rows = await Promise.all(group.branches.map(async (link) => {
      const r = byId[String(link.restaurantId)];
      const base = { restaurantId: String(link.restaurantId), name: r?.name || 'Unknown', city: r?.city || null, access: link.access };
      if (!r) return { ...base, sales: 0, orders: 0, trendPct: null, live: false, _top: [] };
      try {
        const tz = r.settings?.timezone || 'Asia/Kolkata';
        const ymd = dateStr || new Date().toLocaleDateString('en-CA', { timeZone: tz });
        const { start, end } = dateRangeInTZ(ymd, tz);
        const prevYmd = new Date(new Date(`${ymd}T00:00:00`).getTime() - 86400e3).toLocaleDateString('en-CA');
        const prev = dateRangeInTZ(prevYmd, tz);
        const [today, yest] = await Promise.all([
          computeTodaySummary(r._id, { start, end }),
          computeTodaySummary(r._id, { start: prev.start, end: prev.end }),
        ]);
        const ySales = yest.totals.revenue || 0;
        const trendPct = ySales > 0 ? Math.round(((today.totals.revenue - ySales) / ySales) * 100) : null;
        return { ...base, sales: today.totals.revenue, orders: today.totals.orders, trendPct, live: true, _top: today.topItems };
      } catch {
        return { ...base, sales: 0, orders: 0, trendPct: null, live: false, _top: [] };
      }
    }));

    const sales = rows.reduce((s, b) => s + (b.sales || 0), 0);
    const orders = rows.reduce((s, b) => s + (b.orders || 0), 0);
    const topMap = new Map();
    for (const b of rows) for (const it of b._top || []) {
      const cur = topMap.get(it.name) || { name: it.name, qty: 0, sales: 0 };
      cur.qty += it.qty || 0; cur.sales += it.revenue || 0; topMap.set(it.name, cur);
    }
    const topItems = [...topMap.values()].sort((a, b) => b.qty - a.qty).slice(0, 5);
    const branches = rows.map(({ _top, ...b }) => b);

    res.json({
      date: dateStr || new Date().toLocaleDateString('en-CA'),
      totals: { sales, orders, avgOrderValue: orders ? Math.round((sales / orders) * 100) / 100 : 0, branchCount: rows.length },
      pipeline: { received: 0, preparing: 0, ready: 0 },
      branches, topItems,
    });
  } catch (err) { next(err); }
}
```

Note: pipeline rollup across branches is intentionally zeroed here (live-chip aggregation across branches is a spec #2 nicety, not required by the summary test). If desired, sum `today.pipeline` the same way as sales — but keep it optional to avoid scope creep. **Implement the sum** for completeness: accumulate `pipeline.received/preparing/ready` from each branch's `computeTodaySummary` result (add `pl` alongside `_top` in the row and reduce). Keep the response shape identical.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/groupSummary.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/group.controller.js server/src/controllers/__tests__/groupSummary.test.js
git commit -m "feat(chain): consolidated group summary endpoint"
```

---

## PART 5 — SERVER: SUPERADMIN GROUP MANAGEMENT

### Task 9: Superadmin group CRUD

**Files:**
- Create: `server/src/controllers/groupAdmin.controller.js`
- Modify: `server/src/routes/superadmin.routes.js`
- Test: `server/src/controllers/__tests__/groupAdmin.controller.test.js`

**Interfaces:**
- Consumes: `RestaurantGroup`, `Restaurant`, `Staff`, `hashPassword`.
- Produces controllers: `listGroups`, `createGroup`, `getGroup`, `updateGroup`, `attachBranch`, `updateBranchAccess`, `detachBranch`, `resetGroupPassword`. Email-collision check across `Restaurant.owner.email` + `Staff.email` + `RestaurantGroup.owner.email` (case-insensitive) on create. `attachBranch` rejects a branch already in another group and sets `Restaurant.groupId`; `detachBranch` clears it.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/__tests__/groupAdmin.controller.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import { createGroup, attachBranch, detachBranch, updateBranchAccess } from '../groupAdmin.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c){ this.code=c; return this; }, json(b){ this.body=b; return this; } }; }

test('createGroup rejects an email already used by a branch owner', async () => {
  await Restaurant.create({ name: 'X', owner: { name:'o', email:'dup@x.com', phone:'1', passwordHash:'h' } });
  const req = { body: { name: 'C', ownerName: 'G', ownerEmail: 'DUP@x.com', ownerPhone: '9', password: 'secret12' }, user: { id: new mongoose.Types.ObjectId() } };
  const res = mkRes();
  await createGroup(req, res, (e) => { throw e; });
  assert.equal(res.code, 409);
});

test('attach then detach keeps Restaurant.groupId in sync', async () => {
  const r = await Restaurant.create({ name: 'Br', owner: { name:'o', email:`br${Date.now()}@x.com`, phone:'1', passwordHash:'h' } });
  const g = await RestaurantGroup.create({ name: 'C2', owner: { name:'G', email:`g${Date.now()}@x.com`, phone:'9', passwordHash:'h' } });

  let res = mkRes();
  await attachBranch({ params: { id: String(g._id) }, body: { restaurantId: String(r._id), access: 'view' } }, res, (e) => { throw e; });
  assert.equal(res.code, 200);
  let rr = await Restaurant.findById(r._id).lean();
  assert.equal(String(rr.groupId), String(g._id));
  let gg = await RestaurantGroup.findById(g._id).lean();
  assert.equal(gg.branches[0].access, 'view');

  res = mkRes();
  await updateBranchAccess({ params: { id: String(g._id), rid: String(r._id) }, body: { access: 'full' } }, res, (e) => { throw e; });
  gg = await RestaurantGroup.findById(g._id).lean();
  assert.equal(gg.branches[0].access, 'full');

  res = mkRes();
  await detachBranch({ params: { id: String(g._id), rid: String(r._id) } }, res, (e) => { throw e; });
  rr = await Restaurant.findById(r._id).lean();
  assert.equal(rr.groupId, null);
});

test('attachBranch rejects a branch already in another group', async () => {
  const r = await Restaurant.create({ name: 'Br2', owner: { name:'o', email:`br2${Date.now()}@x.com`, phone:'1', passwordHash:'h' } });
  const g1 = await RestaurantGroup.create({ name: 'G1', owner: { name:'G', email:`g1${Date.now()}@x.com`, phone:'9', passwordHash:'h' } });
  const g2 = await RestaurantGroup.create({ name: 'G2', owner: { name:'G', email:`g2${Date.now()}@x.com`, phone:'9', passwordHash:'h' } });
  let res = mkRes();
  await attachBranch({ params: { id: String(g1._id) }, body: { restaurantId: String(r._id) } }, res, (e) => { throw e; });
  res = mkRes();
  await attachBranch({ params: { id: String(g2._id) }, body: { restaurantId: String(r._id) } }, res, (e) => { throw e; });
  assert.equal(res.code, 409);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/groupAdmin.controller.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

```js
// server/src/controllers/groupAdmin.controller.js
import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import Staff from '../models/Staff.js';
import { hashPassword } from '../services/auth.service.js';

function emailRegexExact(raw) {
  const escaped = String(raw).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`, 'i');
}

async function emailTaken(email) {
  const rx = emailRegexExact(email);
  const [r, s, g] = await Promise.all([
    Restaurant.findOne({ 'owner.email': rx }).select('_id').lean(),
    Staff.findOne({ email: rx }).select('_id').lean(),
    RestaurantGroup.findOne({ 'owner.email': rx }).select('_id').lean(),
  ]);
  return Boolean(r || s || g);
}

export async function listGroups(req, res, next) {
  try {
    const groups = await RestaurantGroup.find().select('name owner.email owner.name branches isActive createdAt').lean();
    res.json({ groups: groups.map((g) => ({ id: String(g._id), name: g.name, ownerEmail: g.owner?.email, ownerName: g.owner?.name, branchCount: g.branches?.length || 0, isActive: g.isActive, createdAt: g.createdAt })) });
  } catch (err) { next(err); }
}

export async function createGroup(req, res, next) {
  try {
    const { name, ownerName, ownerEmail, ownerPhone, password } = req.body;
    if (!name || !ownerName || !ownerEmail || !ownerPhone || !password) return res.status(400).json({ error: 'Missing required fields' });
    if (String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    if (await emailTaken(ownerEmail)) return res.status(409).json({ error: 'Email already in use by another account' });
    const group = await RestaurantGroup.create({
      name, createdBy: req.user?.id,
      owner: { name: ownerName, email: String(ownerEmail).trim().toLowerCase(), phone: ownerPhone, passwordHash: await hashPassword(password) },
    });
    res.status(201).json({ id: String(group._id), name: group.name });
  } catch (err) { next(err); }
}

export async function getGroup(req, res, next) {
  try {
    const group = await RestaurantGroup.findById(req.params.id).lean();
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const ids = group.branches.map((b) => b.restaurantId);
    const restos = await Restaurant.find({ _id: { $in: ids } }).select('name city').lean();
    const byId = Object.fromEntries(restos.map((r) => [String(r._id), r]));
    res.json({ id: String(group._id), name: group.name, isActive: group.isActive,
      owner: { name: group.owner?.name, email: group.owner?.email, phone: group.owner?.phone },
      branches: group.branches.map((b) => ({ restaurantId: String(b.restaurantId), name: byId[String(b.restaurantId)]?.name || 'Unknown', city: byId[String(b.restaurantId)]?.city || null, access: b.access })) });
  } catch (err) { next(err); }
}

export async function updateGroup(req, res, next) {
  try {
    const { name, isActive } = req.body;
    const set = {};
    if (name !== undefined) set.name = name;
    if (isActive !== undefined) set.isActive = !!isActive;
    const group = await RestaurantGroup.findByIdAndUpdate(req.params.id, { $set: set }, { new: true });
    if (!group) return res.status(404).json({ error: 'Group not found' });
    res.json({ id: String(group._id), name: group.name, isActive: group.isActive });
  } catch (err) { next(err); }
}

export async function attachBranch(req, res, next) {
  try {
    const { restaurantId, access } = req.body;
    if (!restaurantId) return res.status(400).json({ error: 'restaurantId required' });
    const resto = await Restaurant.findById(restaurantId).select('groupId').lean();
    if (!resto) return res.status(404).json({ error: 'Restaurant not found' });
    if (resto.groupId) return res.status(409).json({ error: 'Branch already belongs to a group' });
    const group = await RestaurantGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    if (group.branches.some((b) => String(b.restaurantId) === String(restaurantId))) return res.status(409).json({ error: 'Already attached' });
    group.branches.push({ restaurantId, access: access === 'view' ? 'view' : 'full' });
    await group.save();
    await Restaurant.updateOne({ _id: restaurantId }, { $set: { groupId: group._id } });
    res.json({ ok: true, branchCount: group.branches.length });
  } catch (err) { next(err); }
}

export async function updateBranchAccess(req, res, next) {
  try {
    const { access } = req.body;
    const group = await RestaurantGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    const link = group.branches.find((b) => String(b.restaurantId) === String(req.params.rid));
    if (!link) return res.status(404).json({ error: 'Branch not in group' });
    link.access = access === 'view' ? 'view' : 'full';
    await group.save();
    res.json({ ok: true, access: link.access });
  } catch (err) { next(err); }
}

export async function detachBranch(req, res, next) {
  try {
    const group = await RestaurantGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    group.branches = group.branches.filter((b) => String(b.restaurantId) !== String(req.params.rid));
    await group.save();
    await Restaurant.updateOne({ _id: req.params.rid, groupId: group._id }, { $set: { groupId: null } });
    res.json({ ok: true, branchCount: group.branches.length });
  } catch (err) { next(err); }
}

export async function resetGroupPassword(req, res, next) {
  try {
    const { password } = req.body;
    if (!password || String(password).length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
    const group = await RestaurantGroup.findById(req.params.id);
    if (!group) return res.status(404).json({ error: 'Group not found' });
    group.owner.passwordHash = await hashPassword(password);
    await group.save();
    res.json({ ok: true });
  } catch (err) { next(err); }
}
```

In `server/src/routes/superadmin.routes.js`, add imports and routes (use the existing `requirePermission('restaurants')` guard pattern seen on other routes; match the import style already present in the file):

```js
import * as groupAdmin from '../controllers/groupAdmin.controller.js';
// ...
router.get('/groups', ...requirePermission('restaurants'), groupAdmin.listGroups);
router.post('/groups', ...requirePermission('restaurants'), groupAdmin.createGroup);
router.get('/groups/:id', ...requirePermission('restaurants'), groupAdmin.getGroup);
router.patch('/groups/:id', ...requirePermission('restaurants'), groupAdmin.updateGroup);
router.post('/groups/:id/branches', ...requirePermission('restaurants'), groupAdmin.attachBranch);
router.patch('/groups/:id/branches/:rid', ...requirePermission('restaurants'), groupAdmin.updateBranchAccess);
router.delete('/groups/:id/branches/:rid', ...requirePermission('restaurants'), groupAdmin.detachBranch);
router.post('/groups/:id/reset-password', ...requirePermission('restaurants'), groupAdmin.resetGroupPassword);
```

(Confirm the exact `requirePermission` spread syntax by matching neighboring lines in the file.)

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/__tests__/groupAdmin.controller.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/groupAdmin.controller.js server/src/routes/superadmin.routes.js server/src/controllers/__tests__/groupAdmin.controller.test.js
git commit -m "feat(chain): superadmin group CRUD + branch attach/detach"
```

---

## PART 6 — CLIENT: AUTH STORE + ROUTING

### Task 10: authStore group session + token swap

**Files:**
- Modify: `client/src/store/authStore.js`
- Test: `client/src/store/__tests__/groupAuth.test.js` (create)

**Interfaces:**
- Consumes: existing store shape (JWT token, user).
- Produces: store additions — `isGroup` (bool), `group` (object|null), `groupToken` (string|null, the original group_owner token kept for "back to group"), `activeBranch` ({restaurantId,name,access}|null). Actions: `setGroupSession({ token, group })`, `enterBranch({ token, restaurantId, name, access })` (swaps active token to the branch token, keeps `groupToken`), `backToGroup()` (restores `groupToken`, clears `activeBranch`), and existing `logout()` clears all. Persisted under the existing `tableos-auth` key.

- [ ] **Step 1: Read the current store, then write the failing test**

First read `client/src/store/authStore.js` to match its exact Zustand + persist shape (getters/setters, how `token`/`user` are stored). Then:

```js
// client/src/store/__tests__/groupAuth.test.js
import { describe, it, expect, beforeEach } from 'vitest';
import { useAuthStore } from '../authStore.js';

beforeEach(() => { localStorage.clear(); useAuthStore.getState().logout?.(); });

describe('group session', () => {
  it('sets a group session and marks isGroup', () => {
    useAuthStore.getState().setGroupSession({ token: 'gtok', group: { id: 'g1', name: 'Chain' } });
    const s = useAuthStore.getState();
    expect(s.isGroup).toBe(true);
    expect(s.group.name).toBe('Chain');
    expect(s.token).toBe('gtok');
    expect(s.groupToken).toBe('gtok');
  });

  it('enterBranch swaps active token but keeps groupToken; backToGroup restores it', () => {
    const st = useAuthStore.getState();
    st.setGroupSession({ token: 'gtok', group: { id: 'g1', name: 'Chain' } });
    st.enterBranch({ token: 'btok', restaurantId: 'r1', name: 'Branch A', access: 'view' });
    let s = useAuthStore.getState();
    expect(s.token).toBe('btok');
    expect(s.groupToken).toBe('gtok');
    expect(s.activeBranch.access).toBe('view');
    st.backToGroup();
    s = useAuthStore.getState();
    expect(s.token).toBe('gtok');
    expect(s.activeBranch).toBe(null);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/store/__tests__/groupAuth.test.js`
Expected: FAIL — `setGroupSession` is not a function.

- [ ] **Step 3: Implement the store additions**

Add to the Zustand store state defaults: `isGroup: false, group: null, groupToken: null, activeBranch: null`. Add actions (adapt to the store's existing `set`/`get` idiom and its token/user field names):

```js
  setGroupSession: ({ token, group }) => set({
    isGroup: true, group, groupToken: token, token, activeBranch: null,
    user: { role: 'group_owner', groupId: group.id, email: group.ownerEmail || null },
  }),
  enterBranch: ({ token, restaurantId, name, access }) => set({
    token, activeBranch: { restaurantId, name, access },
    user: { ...(get().user || {}), role: 'owner', restaurantId, actingAs: 'group', access },
  }),
  backToGroup: () => set((s) => ({ token: s.groupToken, activeBranch: null,
    user: { role: 'group_owner', groupId: s.group?.id, email: s.group?.ownerEmail || null } })),
```

Ensure `logout` also resets `isGroup/group/groupToken/activeBranch`. Confirm the persist `partialize` (if any) includes the new fields so a refresh keeps the group session.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/store/__tests__/groupAuth.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/store/authStore.js client/src/store/__tests__/groupAuth.test.js
git commit -m "feat(chain): authStore group session + branch token swap"
```

---

### Task 11: Group API helpers + login routing

**Files:**
- Create: `client/src/api/group.js`
- Modify: `client/src/store/authStore.js` (login handler recognizes `kind:'group'`) OR the login page component that calls login. Read `client/src/api/` and the login flow first to find where the `/auth/login` response is consumed.
- Test: covered via Task 12 render test (no separate unit test — this is thin glue).

**Interfaces:**
- Produces `client/src/api/group.js`:
  - `getGroupMe()` → `GET /group/me`
  - `getGroupSummary(date?)` → `GET /group/summary?date=`
  - `enterBranchApi(restaurantId)` → `POST /group/branches/:rid/enter` → `{ token, restaurantId, access, branchName }`
  - Superadmin: `listGroups`, `createGroup`, `getGroup`, `attachBranch`, `updateBranchAccess`, `detachBranch`, `resetGroupPassword` under `/superadmin/groups`.
- Login glue: when the `/auth/login` response has `kind === 'group'`, call `getGroupMe()`, then `setGroupSession` and navigate to `/group`.

- [ ] **Step 1: Implement `client/src/api/group.js`**

Match the existing axios instance import used by other files in `client/src/api/` (e.g. `import api from './axios'` or similar — read a sibling file first):

```js
// client/src/api/group.js
import api from './client'; // ← match the actual axios instance path used by siblings

export const getGroupMe = () => api.get('/group/me').then((r) => r.data);
export const getGroupSummary = (date) => api.get('/group/summary', { params: date ? { date } : {} }).then((r) => r.data);
export const enterBranchApi = (rid) => api.post(`/group/branches/${rid}/enter`).then((r) => r.data);

// Superadmin
export const listGroups = () => api.get('/superadmin/groups').then((r) => r.data);
export const createGroup = (body) => api.post('/superadmin/groups', body).then((r) => r.data);
export const getGroup = (id) => api.get(`/superadmin/groups/${id}`).then((r) => r.data);
export const attachBranch = (id, body) => api.post(`/superadmin/groups/${id}/branches`, body).then((r) => r.data);
export const updateBranchAccess = (id, rid, access) => api.patch(`/superadmin/groups/${id}/branches/${rid}`, { access }).then((r) => r.data);
export const detachBranch = (id, rid) => api.delete(`/superadmin/groups/${id}/branches/${rid}`).then((r) => r.data);
export const resetGroupPassword = (id, password) => api.post(`/superadmin/groups/${id}/reset-password`, { password }).then((r) => r.data);
```

- [ ] **Step 2: Wire login routing**

In the login submit handler (find it: `grep -rn "auth/login\|login(" client/src` — likely `client/src/pages/*Login*` or the store), after a successful login response `data`, add:

```js
if (data?.kind === 'group') {
  const me = await getGroupMe();
  useAuthStore.getState().setGroupSession({ token: /* the token/cookie already set */ data.token || useAuthStore.getState().token, group: { ...me.group, ownerEmail: data.user?.email } });
  navigate('/group');
  return;
}
```

Because auth uses httpOnly cookies, the token may not be in the JSON — the store may already treat the session as cookie-based. Adapt: `setGroupSession` can accept `token: null` and still work (the cookie carries auth); the store's `groupToken`/`token` may be a sentinel. Read how the existing owner login stores the session and mirror it (cookie-based → store just holds `user` + a flag; branch enter returns an explicit `token` used as Bearer for that branch).

- [ ] **Step 3: Manual smoke (no automated test here)**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npm run build`
Expected: build succeeds (imports resolve).

- [ ] **Step 4: Commit**

```bash
git add client/src/api/group.js client/src/store/authStore.js client/src/pages
git commit -m "feat(chain): group API helpers + login routes group owner to /group"
```

---

## PART 7 — CLIENT: GROUP HOME UI

### Task 12: Group Home + BranchCard

**Files:**
- Create: `client/src/pages/group/GroupHome.jsx`
- Create: `client/src/components/group/BranchCard.jsx`
- Modify: `client/src/App.jsx` (add `/group` route)
- Test: `client/src/pages/group/GroupHome.test.jsx`

**Interfaces:**
- Consumes: `getGroupSummary`, `enterBranchApi`, `useAuthStore` (`enterBranch`).
- Produces: `GroupHome` fetches summary on mount, renders header KPIs (sales, orders, branchCount, avg) + a list of `BranchCard`. Sorting (`sales|orders|name`) + show/hide persisted in `localStorage['rb_group_layout_'+groupId]`. `BranchCard` shows name, city, sales, orders, trend arrow, live dot, and an **Open** button (calls `enterBranchApi` → `enterBranch` store action → navigate to `/dashboard`); a `view` branch shows a "View only" pill.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/group/GroupHome.test.jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../api/group.js', () => ({
  getGroupSummary: vi.fn().mockResolvedValue({
    date: '2026-07-12',
    totals: { sales: 500, orders: 2, avgOrderValue: 250, branchCount: 2 },
    branches: [
      { restaurantId: 'r1', name: 'Branch A', city: 'Mumbai', access: 'full', sales: 300, orders: 1, trendPct: 10, live: true },
      { restaurantId: 'r2', name: 'Branch B', city: 'Pune', access: 'view', sales: 200, orders: 1, trendPct: -5, live: true },
    ],
    topItems: [{ name: 'X', qty: 2, sales: 500 }],
  }),
  enterBranchApi: vi.fn(),
}));
vi.mock('../../store/authStore.js', () => ({ useAuthStore: Object.assign(() => ({}), { getState: () => ({ enterBranch: vi.fn(), group: { id: 'g1' } }) }) }));

import GroupHome from './GroupHome.jsx';

describe('GroupHome', () => {
  beforeEach(() => localStorage.clear());
  it('renders consolidated KPIs and branch cards', async () => {
    render(<MemoryRouter><GroupHome /></MemoryRouter>);
    expect(await screen.findByText('Branch A')).toBeInTheDocument();
    expect(screen.getByText('Branch B')).toBeInTheDocument();
    expect(screen.getByText(/View only/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/GroupHome.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `BranchCard.jsx` then `GroupHome.jsx`**

`BranchCard.jsx` — a focused card. Use inline SVG for the trend arrow and live dot (no emoji). Props: `{ branch, onOpen }`. Render name, city, `₹{sales}`, `{orders} orders`, trend arrow up/down colored by sign, a green/gray live dot, an **Open** button, and a "View only" pill when `branch.access === 'view'`.

`GroupHome.jsx`:
```jsx
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupSummary, enterBranchApi } from '../../api/group.js';
import { useAuthStore } from '../../store/authStore.js';
import BranchCard from '../../components/group/BranchCard.jsx';

const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

export default function GroupHome() {
  const navigate = useNavigate();
  const groupId = useAuthStore.getState().group?.id || 'anon';
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [layout, setLayout] = useState(() => {
    try { return JSON.parse(localStorage.getItem('rb_group_layout_' + groupId) || '{}'); } catch { return {}; }
  });
  const sortBy = layout.sortBy || 'sales';
  const hidden = layout.hidden || [];

  useEffect(() => { getGroupSummary().then(setData).catch((e) => setErr(e?.message || 'Failed to load')); }, []);

  const saveLayout = (next) => { const merged = { ...layout, ...next }; setLayout(merged); localStorage.setItem('rb_group_layout_' + groupId, JSON.stringify(merged)); };

  const branches = useMemo(() => {
    const list = (data?.branches || []).filter((b) => !hidden.includes(b.restaurantId));
    const cmp = { sales: (a, b) => b.sales - a.sales, orders: (a, b) => b.orders - a.orders, name: (a, b) => a.name.localeCompare(b.name) }[sortBy];
    return [...list].sort(cmp);
  }, [data, sortBy, hidden]);

  const open = async (b) => {
    const r = await enterBranchApi(b.restaurantId);
    useAuthStore.getState().enterBranch({ token: r.token, restaurantId: r.restaurantId, name: r.branchName || b.name, access: r.access });
    navigate('/dashboard');
  };

  if (err) return <div className="p-6 text-red-600">{err}</div>;
  if (!data) return <div className="p-6 text-gray-400">Loading…</div>;
  const t = data.totals;

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto">
      <h1 className="text-xl font-bold text-gray-900">{useAuthStore.getState().group?.name || 'Your group'}</h1>
      <p className="text-sm text-gray-500 mb-4">Today across {t.branchCount} branches</p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-6">
        {[['Sales', money(t.sales)], ['Orders', t.orders], ['Branches', t.branchCount], ['Avg / order', money(t.avgOrderValue)]].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-gray-100 bg-white p-4">
            <p className="text-xs text-gray-500">{k}</p>
            <p className="mt-1 text-lg font-bold text-gray-900">{v}</p>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2 mb-3">
        <span className="text-xs text-gray-500">Sort by</span>
        {['sales', 'orders', 'name'].map((s) => (
          <button key={s} onClick={() => saveLayout({ sortBy: s })}
            className={`rounded-md px-2 py-1 text-xs font-semibold ${sortBy === s ? 'bg-primary-600 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>{s}</button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {branches.map((b) => <BranchCard key={b.restaurantId} branch={b} onOpen={() => open(b)} />)}
      </div>
    </div>
  );
}
```

In `client/src/App.jsx`, add a route rendering `GroupHome` at `/group` for group sessions. Read `App.jsx` to place it correctly (a lightweight layout, not the branch `OwnerLayout`). If the app gates routes by role, allow `group_owner`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/group/GroupHome.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/group/GroupHome.jsx client/src/components/group/BranchCard.jsx client/src/App.jsx client/src/pages/group/GroupHome.test.jsx
git commit -m "feat(chain): Group Home consolidated dashboard + branch cards"
```

---

### Task 13: Branch switcher + "acting as group" banner

**Files:**
- Create: `client/src/components/group/BranchSwitcher.jsx`
- Create: `client/src/components/group/GroupBanner.jsx`
- Modify: `client/src/layouts/OwnerLayout.jsx` (render banner + switcher when `activeBranch` set)
- Test: none automated (visual glue); verify via build.

**Interfaces:**
- Consumes: `useAuthStore` (`activeBranch`, `isGroup`, `backToGroup`, `enterBranch`), `getGroupMe`, `enterBranchApi`.
- Produces:
  - `GroupBanner` — a slim bar shown at the top of `OwnerLayout` **only when** `activeBranch` is set: "Viewing **{activeBranch.name}** · Group account" + a "View only" pill when `activeBranch.access === 'view'` + a **Back to group** button (`backToGroup()` → navigate `/group`).
  - `BranchSwitcher` — a dropdown (fetches `getGroupMe` once) listing branches; selecting one calls `enterBranchApi` → `enterBranch` → stays on the current route (or navigate `/dashboard`).

- [ ] **Step 1: Implement `GroupBanner.jsx`**

```jsx
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore.js';

export default function GroupBanner() {
  const navigate = useNavigate();
  const activeBranch = useAuthStore((s) => s.activeBranch);
  const backToGroup = useAuthStore((s) => s.backToGroup);
  if (!activeBranch) return null;
  return (
    <div className="flex items-center justify-between gap-3 bg-primary-50 px-4 py-2 text-sm">
      <span className="text-primary-800">
        Viewing <span className="font-semibold">{activeBranch.name}</span> · Group account
        {activeBranch.access === 'view' && (
          <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">View only</span>
        )}
      </span>
      <button onClick={() => { backToGroup(); navigate('/group'); }}
        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-100">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M15 18l-6-6 6-6" /></svg>
        Back to group
      </button>
    </div>
  );
}
```

- [ ] **Step 2: Implement `BranchSwitcher.jsx`**

A dropdown button; on open, `getGroupMe()` once, list branches; on select, `enterBranchApi(rid)` → `useAuthStore.getState().enterBranch({...})`. Use inline SVG chevron. (Full component code — mirror `GroupBanner` styling; keep it under ~60 lines.)

- [ ] **Step 3: Wire into `OwnerLayout.jsx`**

Render `<GroupBanner />` at the very top of the layout's main column (above the existing header), and place `<BranchSwitcher />` in the top bar when `useAuthStore.getState().isGroup` is true. Read `OwnerLayout.jsx` to find the header slot.

- [ ] **Step 4: Verify build**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npm run build`
Expected: build succeeds.

- [ ] **Step 5: Commit**

```bash
git add client/src/components/group/GroupBanner.jsx client/src/components/group/BranchSwitcher.jsx client/src/layouts/OwnerLayout.jsx
git commit -m "feat(chain): in-branch group banner + branch switcher"
```

---

## PART 8 — CLIENT: SUPERADMIN GROUP MANAGEMENT

### Task 14: Superadmin GroupsPage

**Files:**
- Create: `client/src/pages/superadmin/GroupsPage.jsx`
- Modify: `client/src/App.jsx` (superadmin route) + superadmin nav (find the superadmin sidebar/menu and add a "Chains" link)
- Test: `client/src/pages/superadmin/GroupsPage.test.jsx`

**Interfaces:**
- Consumes: `listGroups`, `createGroup`, `getGroup`, `attachBranch`, `updateBranchAccess`, `detachBranch`, `resetGroupPassword` from `client/src/api/group.js`; a restaurant-search API to pick branches (reuse the existing superadmin restaurants list endpoint — read `client/src/api` for it).
- Produces: `GroupsPage` — list of groups + "New chain" modal (name + owner name/email/phone/password) + a detail drawer/section to attach a branch (search restaurant → pick access) / change access / detach / reset password. Real SVG icons.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/superadmin/GroupsPage.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../api/group.js', () => ({
  listGroups: vi.fn().mockResolvedValue({ groups: [{ id: 'g1', name: 'Kebab Co', ownerEmail: 'g@x.com', branchCount: 3, isActive: true }] }),
  createGroup: vi.fn(), getGroup: vi.fn(), attachBranch: vi.fn(), updateBranchAccess: vi.fn(), detachBranch: vi.fn(), resetGroupPassword: vi.fn(),
}));

import GroupsPage from './GroupsPage.jsx';

describe('GroupsPage', () => {
  it('lists existing chains', async () => {
    render(<GroupsPage />);
    expect(await screen.findByText('Kebab Co')).toBeInTheDocument();
    expect(screen.getByText(/3/)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/superadmin/GroupsPage.test.jsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `GroupsPage.jsx`**

Build the list + create-modal + detail as described. Fetch `listGroups()` on mount; a "New chain" button opens a modal posting `createGroup`; clicking a row opens detail (`getGroup`) with attach/detach/access/reset controls. Keep components focused; real inline SVG icons only. Add the route in `App.jsx` under the superadmin layout and a nav link in the superadmin menu.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/superadmin/GroupsPage.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/superadmin/GroupsPage.jsx client/src/App.jsx client/src/pages/group/GroupHome.test.jsx
git commit -m "feat(chain): superadmin Chains management page"
```

---

## PART 9 — VERIFICATION

### Task 15: Full server suite + client build + review

**Files:** none (verification only)

- [ ] **Step 1: Run the full new server test set**

Run:
```
cd server && MONGOMS_ARCH=arm64 MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test \
  src/models/RestaurantGroup.test.js \
  src/models/__tests__/restaurantGroupId.test.js \
  src/middleware/__tests__/groupClaims.test.js \
  src/middleware/__tests__/viewOnly.middleware.test.js \
  src/controllers/__tests__/groupLogin.test.js \
  src/controllers/__tests__/group.controller.test.js \
  src/controllers/__tests__/groupSummary.test.js \
  src/controllers/__tests__/groupAdmin.controller.test.js \
  src/utils/__tests__/todaySummary.test.js \
  src/controllers/__tests__/todayReport.controller.test.js
```
Expected: all PASS.

- [ ] **Step 2: Confirm server boots (no import cycle / route wiring error)**

Run: `cd server && node -e "import('./src/app.js').then(()=>{console.log('app import OK');process.exit(0)}).catch(e=>{console.error(e);process.exit(1)})"`
Expected: `app import OK` (requires env; if it needs `PAYMENT_ENCRYPTION_KEY`/`JWT_SECRET`, pass throwaway values: `JWT_SECRET=$(node -e "console.log('x'.repeat(40))") PAYMENT_ENCRYPTION_KEY=$(node -e "console.log('0'.repeat(64))") node -e ...`).

- [ ] **Step 3: Client build**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npm run build`
Expected: build succeeds.

- [ ] **Step 4: Client group tests**

Run: `cd client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/store/__tests__/groupAuth.test.js src/pages/group/GroupHome.test.jsx src/pages/superadmin/GroupsPage.test.jsx`
Expected: all PASS.

- [ ] **Step 5: Final commit (if any verification fixups)**

```bash
git add -A && git commit -m "chore(chain): verification fixups" || echo "nothing to commit"
```

---

## Self-Review Notes (coverage map)

- Spec A (RestaurantGroup + groupId + email-collision) → Tasks 1, 2, 9.
- Spec B (group login, requireGroupOwner, enter, view-only gate) → Tasks 3, 4, 5, 6.
- Spec C (computeTodaySummary + /group/summary) → Tasks 7, 8.
- Spec D (Group Home, branch switcher, in-branch chrome, arrange) → Tasks 10, 11, 12, 13.
- Spec E (superadmin management) → Tasks 9 (backend) + 14 (client).
- Spec F (testing) → every task is TDD; Task 15 is the full-suite gate.

**Known adaptation points the implementer must resolve by reading neighbors** (not placeholders — the surrounding code dictates the exact form): the axios instance import path in `client/src/api/group.js`; the `requirePermission` spread syntax in `superadmin.routes.js`; the login-response consumer location for group routing; `Session.userModel` enum (extend only if enumerated); the exact Zustand `set/get` idiom + persist `partialize` in `authStore.js`; and the header slot in `OwnerLayout.jsx`. Each is called out inline in its task.
