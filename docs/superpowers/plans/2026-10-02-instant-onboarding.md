# Instant ("Zero-Day") Onboarding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An admin creates a working trial store (restaurant + N tables + owner login) from three inputs in one request and hands the owner a one-time credentials card.

**Architecture:** A new `services/quickOnboarding.service.js` owns creation (restaurant, tables, readable password, rollback). A thin superadmin controller exposes `POST /superadmin/restaurants/quick` and a status poll, gated by a new `onboarding` admin permission. Owner email becomes optional (partial unique index). Login gains a skippable forced-password-change signal. The public menu reports `menuPending` when a store has no items, and the PWA shows "Menu coming soon".

**Tech Stack:** Node/Express ES modules, Mongoose, `node:test` + `mongodb-memory-server` + `supertest` (server), React + Vite + Vitest + Testing Library (client, customer-pwa), Playwright (e2e).

**Spec:** `docs/superpowers/specs/2026-10-02-instant-onboarding-design.md`

## Global Constraints

- Inputs: `restaurantName` (2–80 chars), `ownerPhone` (valid Indian mobile via `utils/phone.js:isValidPhone`), `tableCount` (integer 1–100; 0 allowed only for `segment: 'cloud_kitchen'`). Optional: `ownerName`, `ownerEmail`, `segment`, `city`.
- Plan on create: `{ tier: 'starter', billingInterval: 'monthly', isActive: false, trialEndsAt: now + 14 days, trialTableLimit: tableCount, tableLimitOverride: tableCount }`.
- The generated password appears in exactly one HTTP response. Never stored in plaintext, never logged, never in `AuditLog`, never returned by `/status`.
- Password change on first login is **skippable** and re-prompted at every login until done.
- Sales admins use the new `onboarding` permission; `requirePermission('onboarding', 'restaurants')` admits either key; root bypasses.
- Phone already owning a store and no `ownerEmail` → `409 { code: 'OWNER_PHONE_TAKEN' }`.
- Quick-create rate limit: 20 requests / hour / admin.
- `qrToken` is set **at insert time** for every table (see `table.controller.js:create` comment about E11000 on null tokens).
- Server tests: `node:test` files run with `cd server && node --test <file>`. Client: `cd client && npx vitest run <file>`. PWA: `cd customer-pwa && npx vitest run <file>`.
- Commits local only — **do not push** (branch `super-admin-rework` is local-only until all work is done).

## Deviations from the spec (simplifications, apply to spec in Task 1)

1. **§6.4 readable password:** no 2,000-word list file. Use pronounceable CVCV chunks: consonants `bdfghjkmnprstvwz` (16) × vowels `aeiou` (5) × 16 × 5 = 6,400 per chunk; three chunks + two digits = log2(6400³ × 100) ≈ 44.6 bits. Example `tamo-rike-basu-42`. Meets the ≥ 38-bit bar with no data file.
2. **§7 menu pending:** no `settings.menuPending` flag. `getPublicMenu` derives `menuPending: items.length === 0`. Nothing to clear, cannot go stale.

## Review Focus

1. **Owner with an existing single-store phone signs into the NEW store by phone** — they cannot; we refuse at create (409) unless an email is given, and the email becomes their login for the new store. Test in Task 4 asserts login by email works for the second store.
2. **Admin double-taps "Create store" on a slow connection** — second request must 409 (phone now taken), never create a second store. Test in Task 5.
3. **Empty-string email from the optional field** (`ownerEmail: ''`) must save as absent, and two such stores must both save. Test in Task 2.
4. **Quick-created owner logs in with the phone formatted differently** (`+91 98765 43210`) — normalised lookup must still find them. Test in Task 6.
5. **Diner scans a QR on day zero** — PWA must show "Menu coming soon", not an empty list or a crash on `items: []`. Test in Task 7.

---

## File Structure

| File | Responsibility |
|---|---|
| `server/src/config/adminPermissions.js` | add `onboarding`, `support_chat` keys (support_chat used by the other plan; adding both here avoids two edits racing) |
| `server/src/controllers/auth.controller.js` | root permission list; owner login signals; `setOwnerPassword` |
| `server/src/models/Restaurant.js` | optional email, partial unique index, `owner.mustChangePassword`, `onboarding.source/createdByAdmin/firstOwnerLoginAt` |
| `server/src/scripts/migrate-owner-email-index.js` | one-shot index swap |
| `server/src/services/readablePassword.js` | `generateReadablePassword()` |
| `server/src/services/quickOnboarding.service.js` | `quickCreateRestaurant()`, `getQuickStatus()` |
| `server/src/controllers/quickOnboarding.controller.js` | HTTP adapters + audit |
| `server/src/routes/superadmin.routes.js` | mount routes + limiter |
| `server/src/middleware/creatorOrPermission.js` | `onboarding` admins reach QR PDFs / menu extraction only for stores they created |
| `server/src/controllers/public.controller.js` | `menuPending` |
| `customer-pwa/src/components/MenuComingSoon.jsx`, `customer-pwa/src/MenuPage.jsx` | day-zero diner screen |
| `client/src/api/quickOnboarding.js` | API helpers |
| `client/src/pages/superadmin/QuickCreatePage.jsx`, `client/src/pages/superadmin/quickCreate/CredentialsCard.jsx` | admin UI |
| `client/src/pages/owner/SetPasswordPage.jsx`, `client/src/pages/owner/OwnerLogin.jsx` | first-login prompt |
| `e2e/tests/instant-onboarding.spec.js` | full flow |

---

### Task 1: Permission key + spec deviations

**Files:**
- Modify: `server/src/config/adminPermissions.js`
- Modify: `server/src/controllers/auth.controller.js` (root `permissions` array in `adminLogin`, ~line 510)
- Modify: `docs/superpowers/specs/2026-10-02-instant-onboarding-design.md` (§6.4, §7)
- Test: `server/src/config/adminPermissions.test.js` (existing — must stay green)

**Interfaces:**
- Produces: permission keys `'onboarding'` and `'support_chat'` valid in `Admin.permissions`.

- [ ] **Step 1: Write the failing test** — append to `server/src/config/adminPermissions.test.js`:

```js
test('onboarding and support_chat are grantable', async () => {
  const { ADMIN_PERMISSIONS } = await import('./adminPermissions.js');
  assert.ok(ADMIN_PERMISSIONS.includes('onboarding'));
  assert.ok(ADMIN_PERMISSIONS.includes('support_chat'));
});
```

(Use the file's existing `test`/`assert` imports; if it uses vitest `expect`, write `expect(ADMIN_PERMISSIONS).toContain('onboarding')` instead.)

- [ ] **Step 2: Run, verify FAIL** — `cd server && node --test src/config/adminPermissions.test.js` (or `npx vitest run src/config/adminPermissions.test.js` if the file has no `node:test` import). Expected: assertion failure.

- [ ] **Step 3: Implement** — in `ADMIN_PERMISSIONS` add after `'business_metrics'`:

```js
  // Instant onboarding (2026-10-02 spec): Sales can quick-create stores and
  // reach QR PDFs / menu extraction for stores they created — nothing else
  // that `restaurants` unlocks.
  'onboarding',
  // Support chat pool (2026-10-02 spec). Separate from support_queue so Sales
  // can work chats without access to the customer-complaints queue.
  'support_chat',
```

In `auth.controller.js` root list, append `'onboarding', 'support_chat'` to the array literal.

- [ ] **Step 4: Update spec** — replace §6.4 body with the CVCV scheme from "Deviations" item 1; replace §7 first bullet's flag sentence with: "`getPublicMenu` returns `menuPending: true` whenever the restaurant has zero menu items; there is no stored flag." In §6.1 step 4 delete `, settings.menuPending: true (B4)`.

- [ ] **Step 5: Run, verify PASS**, then `cd server && npx vitest run src/models src/config 2>&1 | tail -5` to confirm no regression.

- [ ] **Step 6: Commit**

```bash
git add server/src/config/adminPermissions.js server/src/config/adminPermissions.test.js server/src/controllers/auth.controller.js docs/superpowers/specs/2026-10-02-instant-onboarding-design.md
git commit -m "feat(superadmin): add onboarding and support_chat admin permissions"
```

---

### Task 2: Owner email optional + onboarding fields + index migration

**Files:**
- Modify: `server/src/models/Restaurant.js` (`owner` block ~line 12; `onboarding` block ~line 708; index declarations near end of schema)
- Create: `server/src/scripts/migrate-owner-email-index.js`
- Test: `server/src/models/restaurantOwnerEmail.test.js`

**Interfaces:**
- Produces: `owner.email` optional; `owner.mustChangePassword: Boolean (default false)`; `onboarding.source: 'self'|'admin_full'|'admin_quick'`; `onboarding.createdByAdmin: ObjectId`; `onboarding.firstOwnerLoginAt: Date`.

- [ ] **Step 1: Write the failing test** — `server/src/models/restaurantOwnerEmail.test.js`:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Restaurant.owner.email optional', () => {
  let mongoServer, Restaurant;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('./Restaurant.js')).default;
    await Restaurant.syncIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  const base = (slug, owner = {}) => ({
    name: 'R', slug, owner: { name: 'O', phone: '9876543210', passwordHash: 'h', ...owner },
    plan: { tier: 'starter' },
  });

  test('two stores without email both save', async () => {
    await Restaurant.create(base('a1'));
    await Restaurant.create(base('a2'));
    assert.equal(await Restaurant.countDocuments(), 2);
  });

  test('empty-string email is stored as absent', async () => {
    await Restaurant.create(base('b1', { email: '' }));
    await Restaurant.create(base('b2', { email: '   ' }));
    const docs = await Restaurant.find().lean();
    assert.ok(docs.every((d) => d.owner.email === undefined));
  });

  test('duplicate real email still refused', async () => {
    await Restaurant.create(base('c1', { email: 'x@y.com' }));
    await assert.rejects(Restaurant.create(base('c2', { email: 'x@y.com' })), /E11000/);
  });

  test('new owner/onboarding fields default sensibly', async () => {
    const r = await Restaurant.create(base('d1'));
    assert.equal(r.owner.mustChangePassword, false);
    assert.equal(r.onboarding.firstOwnerLoginAt, undefined);
  });
});
```

- [ ] **Step 2: Run, verify FAIL** — `cd server && node --test src/models/restaurantOwnerEmail.test.js`. Expected: validation error "owner.email: Path `email` is required".

- [ ] **Step 3: Implement** in `Restaurant.js`:

Owner block:
```js
    owner: {
      name: { type: String, required: true },
      // Optional since instant onboarding (2026-10-02): many owners have no
      // email to hand. Uniqueness is a partial index below — a field-level
      // `unique` would collide on every absent value.
      email: {
        type: String,
        set: (v) => {
          if (v == null) return undefined;
          const t = String(v).trim();
          return t === '' ? undefined : t;
        },
      },
      phone: { type: String, required: true },
      passwordHash: { type: String, required: true },
      // Set when an admin generated the password (they have seen it). Login
      // reports it; the owner may skip, and is asked again next login.
      mustChangePassword: { type: Boolean, default: false },
```
(keep the existing `otp*` fields after).

Onboarding block, add after `phase`:
```js
      source: { type: String, enum: ['self', 'admin_full', 'admin_quick'] },
      createdByAdmin: { type: Schema.Types.ObjectId, ref: 'Admin' },
      firstOwnerLoginAt: { type: Date },
```

Indexes (beside the other `RestaurantSchema.index` calls):
```js
RestaurantSchema.index(
  { 'owner.email': 1 },
  { unique: true, partialFilterExpression: { 'owner.email': { $type: 'string' } } }
);
```

- [ ] **Step 4: Run, verify PASS.**

- [ ] **Step 5: Write migration** — `server/src/scripts/migrate-owner-email-index.js`:

```js
// One-shot, idempotent. Replaces the field-level unique index on owner.email
// with a partial one so stores without an email can coexist (2026-10-02
// instant onboarding). Run once on deploy BEFORE any quick-create:
//   cd server && node src/scripts/migrate-owner-email-index.js
import 'dotenv/config';
import mongoose from 'mongoose';

const uri = process.env.MONGODB_URI;
if (!uri) { console.error('MONGODB_URI not set'); process.exit(1); }
await mongoose.connect(uri);
const coll = mongoose.connection.collection('restaurants');
const indexes = await coll.indexes();
const old = indexes.find((i) => i.key?.['owner.email'] === 1 && !i.partialFilterExpression);
if (old) {
  await coll.dropIndex(old.name);
  console.log(`dropped ${old.name}`);
}
const hasPartial = indexes.some((i) => i.key?.['owner.email'] === 1 && i.partialFilterExpression);
if (!hasPartial) {
  await coll.createIndex(
    { 'owner.email': 1 },
    { unique: true, partialFilterExpression: { 'owner.email': { $type: 'string' } }, name: 'owner.email_partial_unique' }
  );
  console.log('created owner.email_partial_unique');
}
console.log('done');
await mongoose.disconnect();
```

- [ ] **Step 6: Find every `owner.email` reader that assumes presence** — run:

```bash
cd server && grep -rn "owner\.email\|owner?\.email" src --include='*.js' | grep -v "\.test\." | grep -v "models/Restaurant.js"
```

For each hit that **sends mail** or **calls a string method** on it, add a guard. Known patterns and fixes:
- Sending mail: `if (!restaurant.owner?.email) return;` (or `continue` in a loop) before the send.
- `.toLowerCase()` / `.trim()` on it: `(restaurant.owner?.email || '')`.
- `createRestaurant`'s `Restaurant.findOne({ 'owner.email': email })`: unchanged (it requires email).
Record each touched file in the commit message body.

- [ ] **Step 7: Run broad suite** — `cd server && npm run test:node 2>&1 | tail -15`. Expected: no new failures vs. `git stash`-free baseline (compare against a run on the previous commit if any fail).

- [ ] **Step 8: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/restaurantOwnerEmail.test.js server/src/scripts/migrate-owner-email-index.js <guarded files>
git commit -m "feat(restaurant): owner email optional with partial unique index"
```

---

### Task 3: Readable password generator

**Files:**
- Create: `server/src/services/readablePassword.js`
- Test: `server/src/services/readablePassword.test.js`

**Interfaces:**
- Produces: `generateReadablePassword(): string` matching `/^([bdfghjkmnprstvwz][aeiou]){2}(-([bdfghjkmnprstvwz][aeiou]){2}){2}-\d{2}$/`; `READABLE_PASSWORD_BITS: number`.

- [ ] **Step 1: Write the failing test**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateReadablePassword, READABLE_PASSWORD_BITS } from './readablePassword.js';

const SHAPE = /^([bdfghjkmnprstvwz][aeiou]){2}(-([bdfghjkmnprstvwz][aeiou]){2}){2}-\d{2}$/;

test('shape is three CVCV chunks and two digits', () => {
  for (let i = 0; i < 200; i++) assert.match(generateReadablePassword(), SHAPE);
});

test('entropy is at least 38 bits', () => {
  assert.ok(READABLE_PASSWORD_BITS >= 38, `got ${READABLE_PASSWORD_BITS}`);
});

test('no repeats in 2000 draws', () => {
  const seen = new Set();
  for (let i = 0; i < 2000; i++) seen.add(generateReadablePassword());
  assert.equal(seen.size, 2000);
});
```

- [ ] **Step 2: Run, verify FAIL** — `cd server && node --test src/services/readablePassword.test.js` → module not found.

- [ ] **Step 3: Implement**

```js
import { randomInt } from 'node:crypto';

// A password an admin reads aloud and an owner types on a phone. Pronounceable
// CVCV chunks instead of a word list: no data file, no obscure words.
// Ambiguous letters (c, l, q, x, y) are left out.
const CONSONANTS = 'bdfghjkmnprstvwz';
const VOWELS = 'aeiou';
const CHUNKS = 3;

const pick = (s) => s[randomInt(s.length)];
const chunk = () => pick(CONSONANTS) + pick(VOWELS) + pick(CONSONANTS) + pick(VOWELS);

export const READABLE_PASSWORD_BITS =
  CHUNKS * Math.log2((CONSONANTS.length * VOWELS.length) ** 2) + Math.log2(100);

export function generateReadablePassword() {
  const parts = Array.from({ length: CHUNKS }, chunk);
  parts.push(String(randomInt(100)).padStart(2, '0'));
  return parts.join('-');
}
```

- [ ] **Step 4: Run, verify PASS.**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/readablePassword.js server/src/services/readablePassword.test.js
git commit -m "feat(auth): readable generated passwords for in-person handoff"
```

---

### Task 4: `quickCreateRestaurant` service

**Files:**
- Create: `server/src/services/quickOnboarding.service.js`
- Test: `server/src/services/quickOnboarding.service.test.js`

**Interfaces:**
- Consumes: `generateReadablePassword()` (Task 3); `hashPassword` (`services/auth.service.js`); `slugify`, `ensureUniqueSlug` (`utils/slug.js`); `generateTableToken`, `getQrUrlForToken` (`services/qr.service.js`); `normalizePhone`, `isValidPhone` (`utils/phone.js`); `applySegmentTemplate` (`config/plans.js`); `deriveServiceModel` (`utils/serviceModel.js`).
- Produces:
  - `quickCreateRestaurant(input, { adminId }) → Promise<{ restaurant, tableCount, password }>`; throws `QuickOnboardingError` with `.status` and optional `.code`.
  - `class QuickOnboardingError extends Error { constructor(status, message, code) }`
  - `getQuickStatus(restaurantId) → Promise<{ ownerSignedIn, firstOwnerLoginAt, passwordChanged, menuItemCount, tableCount } | null>`

- [ ] **Step 1: Write the failing test**

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('quickCreateRestaurant', () => {
  let mongoServer, Restaurant, Table, MenuItem, svc;
  const adminId = new mongoose.Types.ObjectId();
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    await Restaurant.syncIndexes();
    svc = await import('./quickOnboarding.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); await Table.deleteMany({}); });

  const input = (o = {}) => ({ restaurantName: 'Sharma Dhaba', tableCount: 12, ownerPhone: '+91 98765 43210', ...o });

  test('creates trial store, N tables with unique tokens, owner flags', async () => {
    const { restaurant, tableCount, password } = await svc.quickCreateRestaurant(input(), { adminId });
    assert.equal(tableCount, 12);
    assert.match(password, /-\d{2}$/);
    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.owner.phone, '9876543210');
    assert.equal(r.owner.name, 'Sharma Dhaba');
    assert.equal(r.owner.email, undefined);
    assert.equal(r.owner.mustChangePassword, true);
    assert.notEqual(r.owner.passwordHash, password);
    assert.equal(r.plan.tier, 'starter');
    assert.equal(r.plan.isActive, false);
    assert.equal(r.plan.trialTableLimit, 12);
    assert.equal(r.plan.tableLimitOverride, 12);
    const days = (new Date(r.plan.trialEndsAt) - Date.now()) / 86400000;
    assert.ok(days > 13.9 && days <= 14);
    assert.equal(r.onboarding.phase, 'menu');
    assert.equal(r.onboarding.source, 'admin_quick');
    assert.equal(String(r.onboarding.createdByAdmin), String(adminId));
    const tables = await Table.find({ restaurantId: r._id }).sort({ tableNumber: 1 }).lean();
    assert.deepEqual(tables.map((t) => t.tableNumber), [1,2,3,4,5,6,7,8,9,10,11,12]);
    assert.equal(new Set(tables.map((t) => t.qrToken)).size, 12);
    assert.ok(tables.every((t) => t.qrUrl));
  });

  test('phone already owning a store without email → 409 OWNER_PHONE_TAKEN', async () => {
    await svc.quickCreateRestaurant(input(), { adminId });
    await assert.rejects(
      svc.quickCreateRestaurant(input({ restaurantName: 'Second' }), { adminId }),
      (e) => e.status === 409 && e.code === 'OWNER_PHONE_TAKEN'
    );
  });

  test('same phone with a new email is allowed', async () => {
    await svc.quickCreateRestaurant(input(), { adminId });
    const { restaurant } = await svc.quickCreateRestaurant(input({ restaurantName: 'Second', ownerEmail: 'two@x.com' }), { adminId });
    assert.equal(restaurant.owner.email, 'two@x.com');
  });

  test('existing email → 409', async () => {
    await svc.quickCreateRestaurant(input({ ownerEmail: 'a@x.com' }), { adminId });
    await assert.rejects(
      svc.quickCreateRestaurant(input({ ownerPhone: '9123456789', ownerEmail: 'a@x.com' }), { adminId }),
      (e) => e.status === 409
    );
  });

  test('validation', async () => {
    const bad = [
      input({ restaurantName: 'A' }),
      input({ tableCount: 0 }),
      input({ tableCount: 101 }),
      input({ tableCount: 2.5 }),
      input({ ownerPhone: '12345' }),
    ];
    for (const b of bad) await assert.rejects(svc.quickCreateRestaurant(b, { adminId }), (e) => e.status === 400);
  });

  test('cloud_kitchen allows zero tables', async () => {
    const { tableCount } = await svc.quickCreateRestaurant(input({ tableCount: 0, segment: 'cloud_kitchen' }), { adminId });
    assert.equal(tableCount, 0);
  });

  test('table insert failure rolls back the restaurant', async () => {
    const orig = Table.insertMany;
    Table.insertMany = async () => { throw new Error('boom'); };
    try {
      await assert.rejects(svc.quickCreateRestaurant(input(), { adminId }), /boom/);
    } finally { Table.insertMany = orig; }
    assert.equal(await Restaurant.countDocuments(), 0);
    assert.equal(await Table.countDocuments(), 0);
  });

  test('getQuickStatus reports booleans only', async () => {
    const { restaurant } = await svc.quickCreateRestaurant(input(), { adminId });
    const s = await svc.getQuickStatus(restaurant._id);
    assert.deepEqual(Object.keys(s).sort(), ['firstOwnerLoginAt', 'menuItemCount', 'ownerSignedIn', 'passwordChanged', 'tableCount']);
    assert.equal(s.ownerSignedIn, false);
    assert.equal(s.passwordChanged, false);
    assert.equal(s.tableCount, 12);
    assert.equal(s.menuItemCount, 0);
  });
});
```

- [ ] **Step 2: Run, verify FAIL** — `cd server && node --test src/services/quickOnboarding.service.test.js` → module not found.

- [ ] **Step 3: Implement** `server/src/services/quickOnboarding.service.js`:

```js
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import MenuItem from '../models/MenuItem.js';
import { hashPassword } from './auth.service.js';
import { generateReadablePassword } from './readablePassword.js';
import { slugify, ensureUniqueSlug } from '../utils/slug.js';
import { generateTableToken, getQrUrlForToken } from './qr.service.js';
import { normalizePhone, isValidPhone } from '../utils/phone.js';
import { applySegmentTemplate } from '../config/plans.js';
import { deriveServiceModel } from '../utils/serviceModel.js';
import { SEGMENT_ENUM } from '../models/Restaurant.js';

const TRIAL_DAYS = 14;

export class QuickOnboardingError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

function validate(input) {
  const name = String(input.restaurantName ?? '').trim();
  if (name.length < 2 || name.length > 80) throw new QuickOnboardingError(400, 'Restaurant name must be 2–80 characters');
  if (!isValidPhone(input.ownerPhone)) throw new QuickOnboardingError(400, 'Enter a valid 10-digit mobile number');
  const segment = SEGMENT_ENUM.includes(input.segment) ? input.segment : null;
  const n = Number(input.tableCount);
  const min = segment === 'cloud_kitchen' ? 0 : 1;
  if (!Number.isInteger(n) || n < min || n > 100) throw new QuickOnboardingError(400, `Tables must be a whole number from ${min} to 100`);
  const email = input.ownerEmail == null ? '' : String(input.ownerEmail).trim().toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new QuickOnboardingError(400, 'Email looks wrong');
  return {
    name,
    phone: normalizePhone(input.ownerPhone),
    tableCount: n,
    segment,
    email: email || undefined,
    ownerName: String(input.ownerName ?? '').trim().slice(0, 80) || name,
    city: String(input.city ?? '').trim().slice(0, 80) || undefined,
  };
}

export async function quickCreateRestaurant(input, { adminId }) {
  const v = validate(input);

  if (v.email) {
    if (await Restaurant.exists({ 'owner.email': v.email })) {
      throw new QuickOnboardingError(409, 'Email already registered');
    }
  } else if (await Restaurant.exists({ 'owner.phone': v.phone })) {
    // login() refuses a phone that answers for two stores (OWNER_PHONE_AMBIGUOUS),
    // so a second store on this phone needs an email as its login.
    throw new QuickOnboardingError(409, 'This number already has a store — add an email to use as the login for this one.', 'OWNER_PHONE_TAKEN');
  }

  const password = generateReadablePassword();
  const passwordHash = await hashPassword(password);
  const slug = await ensureUniqueSlug(slugify(v.name) || 'restaurant');

  const plan = {
    tier: 'starter',
    billingInterval: 'monthly',
    isActive: false,
    trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 86400000),
    trialTableLimit: v.tableCount,
    tableLimitOverride: v.tableCount,
  };
  if (v.segment === 'cloud_kitchen') {
    const t = applySegmentTemplate('cloud_starter');
    if (t?.featureOverrides) plan.featureOverrides = t.featureOverrides;
  }

  const restaurant = await Restaurant.create({
    name: v.name,
    slug,
    city: v.city,
    segment: v.segment,
    owner: { name: v.ownerName, email: v.email, phone: v.phone, passwordHash, mustChangePassword: true },
    settings: {
      ...(v.segment === 'cloud_kitchen' ? { deliveryEnabled: true } : {}),
      serviceModel: deriveServiceModel(v.segment),
    },
    flags: (v.segment === 'cafe' || v.segment === 'qsr') ? { spotMapOrdering: true } : {},
    plan,
    onboarding: { phase: 'menu', source: 'admin_quick', createdByAdmin: adminId },
  });

  try {
    if (v.tableCount > 0) {
      const docs = Array.from({ length: v.tableCount }, (_, i) => {
        const token = generateTableToken();
        return {
          restaurantId: restaurant._id,
          tableNumber: i + 1,
          qrToken: token,
          qrUrl: getQrUrlForToken(restaurant._id, token, slug),
        };
      });
      await Table.insertMany(docs, { ordered: true });
    }
  } catch (err) {
    // A store with no tables is worse than a retry. No transactions in this
    // codebase, so undo by hand.
    await Table.deleteMany({ restaurantId: restaurant._id });
    await Restaurant.deleteOne({ _id: restaurant._id });
    throw err;
  }

  return { restaurant, tableCount: v.tableCount, password };
}

export async function getQuickStatus(restaurantId) {
  const r = await Restaurant.findById(restaurantId)
    .select('owner.mustChangePassword onboarding.firstOwnerLoginAt')
    .lean();
  if (!r) return null;
  const [menuItemCount, tableCount] = await Promise.all([
    MenuItem.countDocuments({ restaurantId }),
    Table.countDocuments({ restaurantId }),
  ]);
  const firstOwnerLoginAt = r.onboarding?.firstOwnerLoginAt ?? null;
  return {
    ownerSignedIn: !!firstOwnerLoginAt,
    firstOwnerLoginAt,
    passwordChanged: r.owner?.mustChangePassword === false,
    menuItemCount,
    tableCount,
  };
}
```

If `SEGMENT_ENUM` is not exported from `models/Restaurant.js`, import it from wherever `superadmin.controller.js` gets it (`grep -n "SEGMENT_ENUM" server/src/controllers/superadmin.controller.js`).

- [ ] **Step 4: Run, verify PASS.**

- [ ] **Step 5: Commit**

```bash
git add server/src/services/quickOnboarding.service.js server/src/services/quickOnboarding.service.test.js
git commit -m "feat(onboarding): quickCreateRestaurant service with rollback"
```

---

### Task 5: Quick-create routes, rate limit, audit

**Files:**
- Create: `server/src/controllers/quickOnboarding.controller.js`
- Modify: `server/src/routes/superadmin.routes.js` (add before `router.post('/restaurants', ...)` at ~line 61 so `/restaurants/quick` is not captured by `/restaurants/:id` routers)
- Test: `server/src/controllers/quickOnboarding.controller.test.js`

**Interfaces:**
- Consumes: `quickCreateRestaurant`, `getQuickStatus`, `QuickOnboardingError` (Task 4); `req.audit(action, category, targetType, targetId, targetLabel, details)` from `injectAuditHelper`.
- Produces:
  - `POST /api/v1/superadmin/restaurants/quick` → 201 `{ restaurant: { _id, name, slug, plan }, tables: { count, qrPdfUrl }, credentials: { loginUrl, loginId, password, shownOnce: true } }`
  - `GET /api/v1/superadmin/restaurants/quick/:id/status` → 200 status object (Task 4 shape) or 404.

- [ ] **Step 1: Write the failing test**

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('quick onboarding controller', () => {
  let mongoServer, app, Restaurant, AuditLog, supertest;
  before(async () => {
    process.env.CLIENT_URL = 'https://app.example.com';
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    AuditLog = (await import('../models/AuditLog.js')).default;
    await Restaurant.syncIndexes();
    const ctrl = await import('./quickOnboarding.controller.js');
    const { injectAuditHelper } = await import('../middleware/adminAudit.middleware.js');
    supertest = (await import('supertest')).default;
    app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { id: new mongoose.Types.ObjectId().toString(), role: 'sales', displayName: 'Asha', permissions: ['onboarding'] }; next(); });
    app.use(injectAuditHelper);
    app.post('/quick', ctrl.quickCreate);
    app.get('/quick/:id/status', ctrl.quickStatus);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); await AuditLog.deleteMany({}); });

  test('201 with one-time credentials; audit has no password', async () => {
    const res = await supertest(app).post('/quick').send({ restaurantName: 'Sharma Dhaba', tableCount: 3, ownerPhone: '9876543210' });
    assert.equal(res.status, 201);
    const { credentials, tables, restaurant } = res.body;
    assert.equal(credentials.loginId, '9876543210');
    assert.equal(credentials.shownOnce, true);
    assert.equal(credentials.loginUrl, 'https://app.example.com/login?u=9876543210');
    assert.equal(tables.count, 3);
    assert.ok(restaurant._id);
    assert.equal(restaurant.owner, undefined, 'owner subdoc (with hash) must not be returned');
    const audits = await AuditLog.find().lean();
    assert.equal(audits.length, 1);
    assert.equal(audits[0].action, 'restaurant.quick_created');
    assert.ok(!JSON.stringify(audits).includes(credentials.password));
  });

  test('email given → loginId is the email', async () => {
    const res = await supertest(app).post('/quick').send({ restaurantName: 'Two', tableCount: 1, ownerPhone: '9876543210', ownerEmail: 'A@X.com' });
    assert.equal(res.body.credentials.loginId, 'a@x.com');
  });

  test('double submit → second is 409, one store exists', async () => {
    const body = { restaurantName: 'Dup', tableCount: 2, ownerPhone: '9123456789' };
    const [a, b] = await Promise.all([supertest(app).post('/quick').send(body), supertest(app).post('/quick').send(body)]);
    const statuses = [a.status, b.status].sort();
    // Concurrent: either 201+409, or (index race) 201+500 is NOT acceptable.
    assert.deepEqual(statuses, [201, 409]);
    assert.equal(await Restaurant.countDocuments(), 1);
  });

  test('400 maps from service error with code passthrough', async () => {
    const res = await supertest(app).post('/quick').send({ restaurantName: 'X', tableCount: 2, ownerPhone: '9876543210' });
    assert.equal(res.status, 400);
    assert.ok(res.body.error);
  });

  test('status never contains password and 404s for unknown id', async () => {
    const created = await supertest(app).post('/quick').send({ restaurantName: 'S', tableCount: 1, ownerPhone: '9988776655' });
    const s = await supertest(app).get(`/quick/${created.body.restaurant._id}/status`);
    assert.equal(s.status, 200);
    assert.ok(!JSON.stringify(s.body).includes(created.body.credentials.password));
    const missing = await supertest(app).get(`/quick/${new mongoose.Types.ObjectId()}/status`);
    assert.equal(missing.status, 404);
  });
});
```

Note on the double-submit test: two concurrent requests can both pass the `exists` check. Make it deterministic in the controller by serialising per-phone with an in-process lock (below). Cluster mode across workers can still race; the cost is two stores for one owner, recoverable by root, and the UI disables the button after the first click — documented in the controller comment.

- [ ] **Step 2: Run, verify FAIL** — `cd server && node --test src/controllers/quickOnboarding.controller.test.js` → module not found.

- [ ] **Step 3: Implement** `server/src/controllers/quickOnboarding.controller.js`:

```js
import { quickCreateRestaurant, getQuickStatus, QuickOnboardingError } from '../services/quickOnboarding.service.js';
import { normalizePhone } from '../utils/phone.js';

// Serialises quick-creates for the same phone inside one process, so a
// double-tap cannot pass the service's "phone already has a store" check twice.
// Across cluster workers this can still race (two stores, recoverable by root);
// the page also disables the button after the first click.
const inFlight = new Map();
async function withPhoneLock(phone, fn) {
  while (inFlight.has(phone)) await inFlight.get(phone).catch(() => {});
  const p = fn();
  inFlight.set(phone, p);
  try { return await p; } finally { inFlight.delete(phone); }
}

function loginBase() {
  return (process.env.LOGIN_URL || process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/$/, '');
}

/** POST /superadmin/restaurants/quick */
export async function quickCreate(req, res, next) {
  try {
    const phone = normalizePhone(req.body?.ownerPhone);
    const { restaurant, tableCount, password } = await withPhoneLock(phone, () =>
      quickCreateRestaurant(req.body || {}, { adminId: req.user.id })
    );
    await req.audit('restaurant.quick_created', 'restaurant', 'restaurant', restaurant._id, restaurant.name, {
      after: { tableCount, slug: restaurant.slug, ownerPhone: restaurant.owner.phone },
    });
    const loginId = restaurant.owner.email || restaurant.owner.phone;
    res.status(201).json({
      restaurant: { _id: restaurant._id, name: restaurant.name, slug: restaurant.slug, plan: restaurant.plan },
      tables: { count: tableCount, qrPdfUrl: `/api/v1/superadmin/marketing-kits/${restaurant._id}/qr-pdfs` },
      credentials: {
        loginUrl: `${loginBase()}/login?u=${encodeURIComponent(loginId)}`,
        loginId,
        password,
        shownOnce: true,
      },
    });
  } catch (err) {
    if (err instanceof QuickOnboardingError) {
      return res.status(err.status).json({ error: err.message, ...(err.code ? { code: err.code } : {}) });
    }
    if (err?.code === 11000) return res.status(409).json({ error: 'Email already registered' });
    next(err);
  }
}

/** GET /superadmin/restaurants/quick/:id/status */
export async function quickStatus(req, res, next) {
  try {
    const s = await getQuickStatus(req.params.id);
    if (!s) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(s);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Mount routes** in `server/src/routes/superadmin.routes.js`. Add import `import rateLimit from 'express-rate-limit';` and `import * as quickOnboarding from '../controllers/quickOnboarding.controller.js';`, then **above** `router.post('/restaurants', ...)`:

```js
// Instant onboarding. Mints working logins, so: rate-limited per admin, audited
// in the controller. `onboarding` (Sales) or `restaurants` admits.
const quickCreateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  keyGenerator: (req) => `quick:${req.user?.id || req.ip}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many stores created in the last hour. Try again later.' },
});
router.post('/restaurants/quick', ...requirePermission('onboarding', 'restaurants'), quickCreateLimiter, quickOnboarding.quickCreate);
router.get('/restaurants/quick/:id/status', ...requirePermission('onboarding', 'restaurants'), quickOnboarding.quickStatus);
```

Check `router.use(validateObjectId('id'))` at line 22 — it validates `:id`, which `/quick/:id/status` uses correctly. Confirm `/restaurants/quick` isn't swallowed by `router.patch('/restaurants/:id')` (different method) or `router.use('/restaurants/:id', restaurantDetailRouter)` — the `use` with `:id` = `quick` would hit `validateObjectId` and 400; mounting the quick routes **above** that `use` line prevents it.

- [ ] **Step 5: Run, verify PASS**, then `cd server && npm run preflight 2>&1 | tail -5` (route sanity).

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/quickOnboarding.controller.js server/src/controllers/quickOnboarding.controller.test.js server/src/routes/superadmin.routes.js
git commit -m "feat(superadmin): POST /restaurants/quick and status poll"
```

---

### Task 6: Owner login signals + set-password endpoint

**Files:**
- Modify: `server/src/controllers/auth.controller.js` (`login`, owner-success branch ~line 245–270; new `setOwnerPassword`)
- Modify: `server/src/routes/auth.routes.js`
- Test: `server/src/controllers/ownerFirstLogin.test.js`

**Interfaces:**
- Produces:
  - Owner login JSON gains `mustChangePassword: boolean` and `quickOnboardingPending: boolean` (`onboarding.source === 'admin_quick' && onboarding.phase === 'menu'`).
  - Login sets `onboarding.firstOwnerLoginAt` once (conditional update on `$exists: false`).
  - `POST /api/v1/auth/owner/set-password` (`requireOwner`) body `{ newPassword, email? }` → 200 `{ ok: true }`; 400 if `newPassword.length < 8`; 409 if `email` taken.

- [ ] **Step 1: Write the failing test** — model on `adminLogin.test.js` for app/cookie setup (read it first: `sed -n 1,60p server/src/controllers/adminLogin.test.js`). Core cases:

```js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('owner first login', () => {
  let mongoServer, app, Restaurant, supertest, svc;
  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    await Restaurant.syncIndexes();
    svc = await import('../services/quickOnboarding.service.js');
    const auth = await import('./auth.controller.js');
    const { requireOwner } = await import('../middleware/auth.middleware.js');
    supertest = (await import('supertest')).default;
    app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.post('/login', auth.login);
    app.post('/owner/set-password', ...requireOwner, auth.setOwnerPassword);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => { await Restaurant.deleteMany({}); });

  async function quick(o = {}) {
    return svc.quickCreateRestaurant({ restaurantName: 'Sharma', tableCount: 2, ownerPhone: '9876543210', ...o }, { adminId: new mongoose.Types.ObjectId() });
  }

  test('formatted phone logs in; signals set; firstOwnerLoginAt stamped once', async () => {
    const { restaurant, password } = await quick();
    const res = await supertest(app).post('/login').send({ email: '+91 98765-43210', password });
    assert.equal(res.status, 200);
    assert.equal(res.body.mustChangePassword, true);
    assert.equal(res.body.quickOnboardingPending, true);
    const first = (await Restaurant.findById(restaurant._id).lean()).onboarding.firstOwnerLoginAt;
    assert.ok(first);
    await supertest(app).post('/login').send({ email: '9876543210', password });
    const again = (await Restaurant.findById(restaurant._id).lean()).onboarding.firstOwnerLoginAt;
    assert.equal(String(again), String(first));
  });

  test('second store on same phone logs in by its email', async () => {
    await quick();
    const { password } = await quick({ restaurantName: 'Two', ownerEmail: 'two@x.com' });
    const res = await supertest(app).post('/login').send({ email: 'two@x.com', password });
    assert.equal(res.status, 200);
  });

  test('set-password clears the flag and accepts an email; skip keeps it', async () => {
    const { password } = await quick();
    const agent = supertest.agent(app);
    await agent.post('/login').send({ email: '9876543210', password });
    const short = await agent.post('/owner/set-password').send({ newPassword: 'short' });
    assert.equal(short.status, 400);
    const ok = await agent.post('/owner/set-password').send({ newPassword: 'a-good-pass-1', email: 'me@x.com' });
    assert.equal(ok.status, 200);
    const relog = await supertest(app).post('/login').send({ email: 'me@x.com', password: 'a-good-pass-1' });
    assert.equal(relog.status, 200);
    assert.equal(relog.body.mustChangePassword, false);
  });

  test('self-registered owner gets mustChangePassword false', async () => {
    const { hashPassword } = await import('../services/auth.service.js');
    await Restaurant.create({ name: 'S', slug: 's', owner: { name: 'o', email: 's@x.com', phone: '9000000001', passwordHash: await hashPassword('pw-123456') }, plan: { tier: 'starter' } });
    const res = await supertest(app).post('/login').send({ email: 's@x.com', password: 'pw-123456' });
    assert.equal(res.body.mustChangePassword, false);
    assert.equal(res.body.quickOnboardingPending, false);
  });
});
```

If the auth middleware reads the token only from `Authorization` and not the cookie in tests, set the header from the login response's `Set-Cookie` value instead of using `agent` (check `authenticate` in `auth.middleware.js`).

- [ ] **Step 2: Run, verify FAIL** — `cd server && node --test src/controllers/ownerFirstLogin.test.js`.

- [ ] **Step 3: Implement in `login`** — inside `if (restaurant && ownerMatch) {`, after the `ownerLastLoginAt` update:

```js
      // First owner sign-in, stamped once — drives the admin's "Owner signed in ✓".
      Restaurant.updateOne(
        { _id: restaurant._id, 'onboarding.firstOwnerLoginAt': { $exists: false } },
        { $set: { 'onboarding.firstOwnerLoginAt': new Date() } }
      ).catch(() => {});
```

and extend the `res.json` object:

```js
        onboardingPhase: ownerOnboardingPhaseDoc(restaurant),
        // An admin generated this password and has seen it. Skippable; asked
        // again on every login until changed.
        mustChangePassword: restaurant.owner?.mustChangePassword === true,
        quickOnboardingPending: restaurant.onboarding?.source === 'admin_quick'
          && restaurant.onboarding?.phase === 'menu',
```

Note: `firstOwnerLoginAt` is fire-and-forget like `ownerLastLoginAt`; the test reads it after the response — if flaky, `await` it (it is one indexed update).

- [ ] **Step 4: Implement `setOwnerPassword`** (append to `auth.controller.js`):

```js
/** POST /auth/owner/set-password — owner replaces an admin-generated password; may add an email. */
export async function setOwnerPassword(req, res, next) {
  try {
    const { newPassword, email } = req.body || {};
    if (typeof newPassword !== 'string' || newPassword.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }
    const set = {
      'owner.passwordHash': await hashPassword(newPassword),
      'owner.mustChangePassword': false,
    };
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (cleanEmail) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) return res.status(400).json({ error: 'Email looks wrong' });
      const taken = await Restaurant.exists({ 'owner.email': cleanEmail, _id: { $ne: req.user.restaurantId } });
      if (taken) return res.status(409).json({ error: 'Email already registered' });
      set['owner.email'] = cleanEmail;
    }
    const r = await Restaurant.updateOne({ _id: req.user.restaurantId }, { $set: set });
    if (!r.matchedCount) return res.status(404).json({ error: 'Restaurant not found' });
    res.json({ ok: true });
  } catch (err) {
    if (err?.code === 11000) return res.status(409).json({ error: 'Email already registered' });
    next(err);
  }
}
```

Confirm `hashPassword` is already imported in `auth.controller.js` (`grep -n "hashPassword" server/src/controllers/auth.controller.js`); add to the existing `auth.service.js` import if not.

- [ ] **Step 5: Route** — `server/src/routes/auth.routes.js`, import `requireOwner` from `../middleware/auth.middleware.js` and add:

```js
router.post('/owner/set-password', ...requireOwner, authController.setOwnerPassword);
```

- [ ] **Step 6: Run, verify PASS**; then `cd server && node --test src/controllers/adminLogin.test.js` and any `*login*.test.js` to confirm no regression.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/auth.controller.js server/src/routes/auth.routes.js server/src/controllers/ownerFirstLogin.test.js
git commit -m "feat(auth): first-login password prompt and quick-onboarding landing signal"
```

---

### Task 7: Menu pending — server flag + PWA screen

**Files:**
- Modify: `server/src/controllers/public.controller.js:852` (`getPublicMenu` response)
- Create: `customer-pwa/src/components/MenuComingSoon.jsx`
- Modify: `customer-pwa/src/MenuPage.jsx` (render branch after `menu` is loaded)
- Test: `server/src/controllers/publicMenuPending.test.js`, `customer-pwa/src/components/__tests__/MenuComingSoon.test.jsx`

**Interfaces:**
- Produces: `getPublicMenu` JSON gains `menuPending: boolean`. `<MenuComingSoon restaurantName={string} />`.

- [ ] **Step 1: Write failing server test** (`publicMenuPending.test.js`) — same MongoMemory setup as Task 4; mount `app.get('/menu/:restaurantId', getPublicMenu)`:

```js
test('menuPending true with zero items, false after one item', async () => {
  const r = await Restaurant.create({ name: 'R', slug: 'r', owner: { name: 'o', phone: '9876543210', passwordHash: 'h' }, plan: { tier: 'starter' } });
  let res = await supertest(app).get(`/menu/${r._id}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.menuPending, true);
  assert.deepEqual(res.body.items, []);
  await MenuItem.create({ restaurantId: r._id, name: 'Dal', price: 100, category: 'Mains' });
  res = await supertest(app).get(`/menu/${r._id}`);
  assert.equal(res.body.menuPending, false);
});
```

If `MenuItem.create` needs more required fields, read `server/src/models/MenuItem.js` and add them.

- [ ] **Step 2: Run, verify FAIL** — `menuPending` undefined.

- [ ] **Step 3: Implement** — in `getPublicMenu`'s `res.json({ ... })` after `items: itemsOut,` add:

```js
      // Zero-day stores (instant onboarding) go live before their menu exists.
      // Derived, not stored: the first item ends it with nothing to remember.
      menuPending: items.length === 0,
```

- [ ] **Step 4: Run, verify PASS.**

- [ ] **Step 5: Write failing PWA test** — `customer-pwa/src/components/__tests__/MenuComingSoon.test.jsx`:

```jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import MenuComingSoon from '../MenuComingSoon.jsx';

describe('MenuComingSoon', () => {
  it('names the restaurant and tells the diner to order with staff', () => {
    render(<MenuComingSoon restaurantName="Sharma Dhaba" />);
    expect(screen.getByText('Sharma Dhaba')).toBeTruthy();
    expect(screen.getByText(/menu coming soon/i)).toBeTruthy();
    expect(screen.getByText(/order with staff/i)).toBeTruthy();
  });
});
```

- [ ] **Step 6: Run, verify FAIL** — `cd customer-pwa && npx vitest run src/components/__tests__/MenuComingSoon.test.jsx`.

- [ ] **Step 7: Implement** `customer-pwa/src/components/MenuComingSoon.jsx`:

```jsx
/** Day-zero diner screen: store is live, menu not uploaded yet (menuPending). */
export default function MenuComingSoon({ restaurantName }) {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 text-center">
      <h1 className="text-xl font-semibold text-gray-900">{restaurantName}</h1>
      <p className="mt-3 text-base text-gray-700">Menu coming soon</p>
      <p className="mt-1 text-sm text-gray-500">Please order with staff for now.</p>
    </div>
  );
}
```

In `MenuPage.jsx`, import it and add an early return right before the main JSX `return (` (after all hooks, so hook order is unchanged):

```jsx
  if (menu?.menuPending) {
    return <MenuComingSoon restaurantName={menu.restaurantName} />;
  }
```

- [ ] **Step 8: Run PWA test + full PWA suite** — `cd customer-pwa && npx vitest run 2>&1 | tail -5`. Expected PASS.

- [ ] **Step 9: Commit**

```bash
git add server/src/controllers/public.controller.js server/src/controllers/publicMenuPending.test.js customer-pwa/src/components/MenuComingSoon.jsx customer-pwa/src/components/__tests__/MenuComingSoon.test.jsx customer-pwa/src/MenuPage.jsx
git commit -m "feat(pwa): 'Menu coming soon' for stores with no items yet"
```

---

### Task 8: `onboarding` admins reach QR PDFs + menu extraction for stores they created

**Files:**
- Create: `server/src/middleware/creatorOrPermission.js`
- Modify: `server/src/routes/superadmin.routes.js:65` (qr-pdfs route), `server/src/routes/menuExtraction.routes.js` (its gate)
- Test: `server/src/middleware/creatorOrPermission.test.js`

**Interfaces:**
- Produces: `requireRestaurantsOrCreator(paramName)` → middleware array. Admits root, any admin with `restaurants`, or an admin with `onboarding` whose id equals `Restaurant.onboarding.createdByAdmin` for `req.params[paramName]`. Else 403.

- [ ] **Step 1: Write the failing test**

```js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('requireRestaurantsOrCreator', () => {
  let mongoServer, Restaurant, check, supertest;
  const creator = new mongoose.Types.ObjectId().toString();
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ creatorCheck: check } = await import('./creatorOrPermission.js'));
    supertest = (await import('supertest')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  function appAs(user) {
    const app = express();
    app.use((req, _res, next) => { req.user = user; next(); });
    app.get('/r/:rid', check('rid'), (_req, res) => res.json({ ok: true }));
    return app;
  }

  test('creator with onboarding passes; other onboarding admin 403; restaurants passes; root passes', async () => {
    const r = await Restaurant.create({ name: 'R', slug: 'cr', owner: { name: 'o', phone: '9876543210', passwordHash: 'h' }, plan: { tier: 'starter' }, onboarding: { phase: 'menu', source: 'admin_quick', createdByAdmin: creator } });
    assert.equal((await supertest(appAs({ id: creator, role: 'sales', permissions: ['onboarding'] })).get(`/r/${r._id}`)).status, 200);
    assert.equal((await supertest(appAs({ id: new mongoose.Types.ObjectId().toString(), role: 'sales', permissions: ['onboarding'] })).get(`/r/${r._id}`)).status, 403);
    assert.equal((await supertest(appAs({ id: 'x', role: 'support', permissions: ['restaurants'] })).get(`/r/${r._id}`)).status, 200);
    assert.equal((await supertest(appAs({ id: 'x', role: 'root', permissions: [] })).get(`/r/${r._id}`)).status, 200);
  });
});
```

- [ ] **Step 2: Run, verify FAIL.**

- [ ] **Step 3: Implement**

```js
import Restaurant from '../models/Restaurant.js';
import { authenticate } from './auth.middleware.js';

/**
 * `onboarding` (Sales) admins may follow up on stores THEY created — QR PDFs,
 * menu-from-photos — without getting `restaurants`, which also unlocks plans,
 * warnings and Dyno tokens on every store.
 */
export function creatorCheck(paramName) {
  return async (req, res, next) => {
    const u = req.user;
    if (!u || !['root', 'support', 'sales'].includes(u.role)) return res.status(403).json({ error: 'Forbidden' });
    if (u.role === 'root') return next();
    const perms = u.permissions || [];
    if (perms.includes('restaurants')) return next();
    if (!perms.includes('onboarding')) return res.status(403).json({ error: 'Insufficient permissions' });
    try {
      const r = await Restaurant.findById(req.params[paramName]).select('onboarding.createdByAdmin').lean();
      if (r && String(r.onboarding?.createdByAdmin) === String(u.id)) return next();
      return res.status(403).json({ error: 'Insufficient permissions' });
    } catch (err) { next(err); }
  };
}

export const requireRestaurantsOrCreator = (paramName) => [authenticate, creatorCheck(paramName)];
```

Confirm `authenticate` is exported from `auth.middleware.js` (`grep -n "export.*authenticate" server/src/middleware/auth.middleware.js`).

- [ ] **Step 4: Wire it**
  - `superadmin.routes.js` qr-pdfs line: replace `...requirePermission('restaurants')` with `...requireRestaurantsOrCreator('restaurantId')`.
  - `menuExtraction.routes.js`: read its gate (`sed -n 1,40p server/src/routes/menuExtraction.routes.js`). It is mounted at `/restaurants/:id/menu-extractions` (with `mergeParams` or reading `req.params.id`). Replace its `requirePermission('restaurants')` with `requireRestaurantsOrCreator('id')`.

- [ ] **Step 5: Run** new test + `cd server && node --test $(grep -rl "menuExtraction" src --include='*.test.js' | xargs grep -l "node:test")` — expected PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/middleware/creatorOrPermission.js server/src/middleware/creatorOrPermission.test.js server/src/routes/superadmin.routes.js server/src/routes/menuExtraction.routes.js
git commit -m "feat(superadmin): onboarding admins follow up on stores they created"
```

---

### Task 9: Admin UI — QuickCreatePage + CredentialsCard

**Files:**
- Create: `client/src/api/quickOnboarding.js`
- Create: `client/src/pages/superadmin/quickCreate/CredentialsCard.jsx`
- Create: `client/src/pages/superadmin/QuickCreatePage.jsx`
- Modify: `client/src/App.jsx` (route `restaurants/quick` inside `/superadmin`, **above** `restaurants/:id`)
- Modify: `client/src/pages/superadmin/RestaurantsPage.jsx` (two buttons: "Quick create" primary → `/superadmin/restaurants/quick`, "Full setup" → `/superadmin/restaurants/new`; "Never logged in" badge)
- Modify: `client/src/layouts/SuperadminLayout.jsx` (nav entry visible for `onboarding` OR `restaurants`)
- Modify: `server/src/controllers/superadmin.controller.js:listRestaurants` (include `onboarding.firstOwnerLoginAt` in the projection if it uses `.select`)
- Test: `client/src/pages/superadmin/quickCreate/__tests__/CredentialsCard.test.jsx`, `client/src/pages/superadmin/__tests__/QuickCreatePage.test.jsx`

**Interfaces:**
- Consumes: Task 5 endpoints.
- Produces:
  - `quickCreate(body) → Promise<{ restaurant, tables, credentials }>`; `getQuickStatus(rid) → Promise<status>`.
  - `<CredentialsCard result={{ restaurant, tables, credentials }} pollStatus={fn} />`
  - `buildWhatsAppLink(phone, credentials, restaurantName) → string` (exported from CredentialsCard.jsx for testing).

- [ ] **Step 1: API module** — `client/src/api/quickOnboarding.js`:

```js
import axios from './axiosInstance.js';

// Instant onboarding. Server: controllers/quickOnboarding.controller.js.
export const quickCreate = (body) => axios.post('/superadmin/restaurants/quick', body).then((r) => r.data);
export const getQuickStatus = (rid) => axios.get(`/superadmin/restaurants/quick/${rid}/status`).then((r) => r.data);
```

- [ ] **Step 2: Write failing CredentialsCard test**

```jsx
import { render, screen, act } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import CredentialsCard, { buildWhatsAppLink } from '../CredentialsCard.jsx';

const result = {
  restaurant: { _id: 'r1', name: 'Sharma Dhaba' },
  tables: { count: 12, qrPdfUrl: '/api/v1/superadmin/marketing-kits/r1/qr-pdfs' },
  credentials: { loginUrl: 'https://app.x/login?u=9876543210', loginId: '9876543210', password: 'tamo-rike-basu-42', shownOnce: true },
};

describe('CredentialsCard', () => {
  it('shows login id and password once, warns it will not be shown again', () => {
    render(<CredentialsCard result={result} pollStatus={vi.fn().mockResolvedValue({ ownerSignedIn: false })} />);
    expect(screen.getByText('9876543210')).toBeTruthy();
    expect(screen.getByText('tamo-rike-basu-42')).toBeTruthy();
    expect(screen.getByText(/won't be shown again/i)).toBeTruthy();
  });

  it('login QR encodes the URL only, never the password', () => {
    const { container } = render(<CredentialsCard result={result} pollStatus={vi.fn().mockResolvedValue({})} />);
    const qr = container.querySelector('[data-testid="login-qr"]');
    expect(qr.getAttribute('data-value')).toBe(result.credentials.loginUrl);
    expect(qr.getAttribute('data-value')).not.toContain('tamo');
  });

  it('WhatsApp link targets the owner with +91 and includes credentials', () => {
    const link = buildWhatsAppLink('9876543210', result.credentials, 'Sharma Dhaba');
    expect(link.startsWith('https://wa.me/919876543210?text=')).toBe(true);
    const text = decodeURIComponent(link.split('text=')[1]);
    expect(text).toContain('tamo-rike-basu-42');
    expect(text).toContain('https://app.x/login?u=9876543210');
  });

  it('flips to signed in when the poll says so', async () => {
    vi.useFakeTimers();
    const poll = vi.fn().mockResolvedValue({ ownerSignedIn: true, passwordChanged: true });
    render(<CredentialsCard result={result} pollStatus={poll} ownerPhone="9876543210" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(screen.getByText(/owner signed in/i)).toBeTruthy();
    vi.useRealTimers();
  });
});
```

- [ ] **Step 3: Run, verify FAIL** — `cd client && npx vitest run src/pages/superadmin/quickCreate`.

- [ ] **Step 4: Implement CredentialsCard** — uses `qrcode.react` (already a client dependency via `PairNewDeviceModal`; check the import there: `grep -rn "qrcode.react" client/src | head -2`):

```jsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';

const POLL_MS = 5000;
const POLL_FOR_MS = 10 * 60 * 1000;

export function buildWhatsAppLink(phone, credentials, restaurantName) {
  const text = [
    `Your RestroBomb login for ${restaurantName}`,
    `Sign in: ${credentials.loginUrl}`,
    `Login: ${credentials.loginId}`,
    `Password: ${credentials.password}`,
    'You will be asked to choose your own password when you sign in.',
  ].join('\n');
  return `https://wa.me/91${phone}?text=${encodeURIComponent(text)}`;
}

export default function CredentialsCard({ result, pollStatus, ownerPhone }) {
  const { restaurant, tables, credentials } = result;
  const [status, setStatus] = useState(null);
  const [timedOut, setTimedOut] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const started = Date.now();
    let stopped = false;
    const id = setInterval(async () => {
      if (Date.now() - started > POLL_FOR_MS) { clearInterval(id); setTimedOut(true); return; }
      try {
        const s = await pollStatus(restaurant._id);
        if (stopped) return;
        setStatus(s);
        if (s?.ownerSignedIn && s?.passwordChanged) clearInterval(id);
      } catch { /* keep polling */ }
    }, POLL_MS);
    return () => { stopped = true; clearInterval(id); };
  }, [pollStatus, restaurant._id]);

  // The password is unrecoverable once this page is left.
  useEffect(() => {
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  const copy = async () => {
    await navigator.clipboard?.writeText(`Login: ${credentials.loginId}\nPassword: ${credentials.password}\n${credentials.loginUrl}`);
    setCopied(true);
  };

  return (
    <div className="credentials-card mx-auto max-w-md rounded-xl border border-gray-200 bg-white p-5 print:border-0">
      <h2 className="text-lg font-semibold text-gray-900">{restaurant.name} is live ✓</h2>
      <div className="mt-4 flex gap-4">
        <div data-testid="login-qr" data-value={credentials.loginUrl}>
          <QRCodeSVG value={credentials.loginUrl} size={112} />
        </div>
        <dl className="text-sm">
          <dt className="text-gray-500">Login</dt>
          <dd className="font-mono text-base text-gray-900">{credentials.loginId}</dd>
          <dt className="mt-2 text-gray-500">Password</dt>
          <dd className="font-mono text-base text-gray-900">{credentials.password}</dd>
        </dl>
      </div>
      <div className="mt-4 flex flex-wrap gap-2 print:hidden">
        <button type="button" onClick={copy} className="rounded border px-3 py-1.5 text-sm">{copied ? 'Copied' : 'Copy'}</button>
        {ownerPhone && (
          <a href={buildWhatsAppLink(ownerPhone, credentials, restaurant.name)} target="_blank" rel="noreferrer" className="rounded border px-3 py-1.5 text-sm">Send on WhatsApp</a>
        )}
        <button type="button" onClick={() => window.print()} className="rounded border px-3 py-1.5 text-sm">Print card</button>
      </div>
      <p className="mt-4 text-sm print:hidden">
        {status?.ownerSignedIn
          ? `✓ Owner signed in${status.passwordChanged ? ' · password set' : ''}`
          : timedOut ? 'Not signed in yet — the card still works.' : '⏳ Waiting for owner to sign in…'}
      </p>
      <div className="mt-4 flex flex-wrap gap-2 text-sm print:hidden">
        <Link to={`/superadmin/restaurants/${restaurant._id}?tab=menu-extraction`} className="text-indigo-600">Add menu from photos</Link>
        {tables.count > 0 && <a href={tables.qrPdfUrl} className="text-indigo-600">QR PDFs ({tables.count} tables)</a>}
        <Link to={`/superadmin/restaurants/${restaurant._id}`} className="text-indigo-600">Open full settings</Link>
      </div>
      <p className="mt-4 text-xs text-amber-700 print:hidden">⚠ Password won't be shown again.</p>
    </div>
  );
}
```

Check how `RestaurantDetailPage` opens the photo-extraction panel (`grep -n "menuExtraction\|tab" client/src/pages/superadmin/RestaurantDetailPage.jsx | head`) and use its actual query/tab key in the "Add menu from photos" link.

- [ ] **Step 5: Run CredentialsCard tests, verify PASS.**

- [ ] **Step 6: Write failing QuickCreatePage test**

```jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../api/quickOnboarding.js', () => ({
  quickCreate: vi.fn(),
  getQuickStatus: vi.fn().mockResolvedValue({ ownerSignedIn: false }),
}));
import { quickCreate } from '../../../api/quickOnboarding.js';
import QuickCreatePage from '../QuickCreatePage.jsx';

const ui = () => render(<MemoryRouter><QuickCreatePage /></MemoryRouter>);

describe('QuickCreatePage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('submits the three fields and disables the button while in flight', async () => {
    let resolve;
    quickCreate.mockReturnValue(new Promise((r) => { resolve = r; }));
    ui();
    fireEvent.change(screen.getByLabelText(/restaurant name/i), { target: { value: 'Sharma Dhaba' } });
    fireEvent.change(screen.getByLabelText(/owner phone/i), { target: { value: '9876543210' } });
    fireEvent.change(screen.getByLabelText(/tables/i), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: /create store/i }));
    expect(screen.getByRole('button', { name: /creating/i }).disabled).toBe(true);
    expect(quickCreate).toHaveBeenCalledWith({ restaurantName: 'Sharma Dhaba', ownerPhone: '9876543210', tableCount: 12 });
    resolve({ restaurant: { _id: 'r1', name: 'Sharma Dhaba' }, tables: { count: 12, qrPdfUrl: '/x' }, credentials: { loginUrl: 'u', loginId: '9876543210', password: 'tamo-rike-basu-42', shownOnce: true } });
    await waitFor(() => expect(screen.getByText('tamo-rike-basu-42')).toBeTruthy());
  });

  it('OWNER_PHONE_TAKEN opens the optional section and focuses email', async () => {
    quickCreate.mockRejectedValue({ response: { status: 409, data: { code: 'OWNER_PHONE_TAKEN', error: 'This number already has a store — add an email to use as the login for this one.' } } });
    ui();
    fireEvent.change(screen.getByLabelText(/restaurant name/i), { target: { value: 'Two' } });
    fireEvent.change(screen.getByLabelText(/owner phone/i), { target: { value: '9876543210' } });
    fireEvent.click(screen.getByRole('button', { name: /create store/i }));
    await waitFor(() => expect(screen.getByLabelText(/owner email/i)).toBeTruthy());
    expect(screen.getByText(/already has a store/i)).toBeTruthy();
  });
});
```

- [ ] **Step 7: Run, verify FAIL.**

- [ ] **Step 8: Implement `QuickCreatePage.jsx`**

```jsx
import { useRef, useState } from 'react';
import { quickCreate, getQuickStatus } from '../../api/quickOnboarding.js';
import CredentialsCard from './quickCreate/CredentialsCard.jsx';

const SEGMENTS = [
  ['', '— Not set —'], ['cafe', 'Cafe'], ['qsr', 'QSR'], ['cloud_kitchen', 'Cloud Kitchen'],
  ['restro', 'Restaurant'], ['restro_hotel', 'Restro + Hotel'], ['bar_restro', 'Bar + Restro'],
  ['bar_restro_hotel', 'Bar + Restro + Hotel'], ['other', 'Other'],
];

export default function QuickCreatePage() {
  const [form, setForm] = useState({ restaurantName: '', ownerPhone: '', tableCount: 4, ownerName: '', ownerEmail: '', segment: '', city: '' });
  const [showMore, setShowMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const emailRef = useRef(null);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    setLoading(true);
    const body = { restaurantName: form.restaurantName.trim(), ownerPhone: form.ownerPhone.trim(), tableCount: Number(form.tableCount) };
    for (const k of ['ownerName', 'ownerEmail', 'segment', 'city']) if (form[k].trim()) body[k] = form[k].trim();
    try {
      setResult(await quickCreate(body));
    } catch (err) {
      const data = err.response?.data || {};
      setError(data.error || 'Could not create the store. Try again.');
      if (data.code === 'OWNER_PHONE_TAKEN') {
        setShowMore(true);
        setTimeout(() => emailRef.current?.focus(), 0);
      }
    } finally {
      setLoading(false);
    }
  };

  if (result) return <div className="p-4"><CredentialsCard result={result} pollStatus={getQuickStatus} ownerPhone={form.ownerPhone.replace(/\D/g, '').slice(-10)} /></div>;

  const field = 'mt-1 w-full rounded border border-gray-300 px-3 py-2';
  return (
    <form onSubmit={submit} className="mx-auto max-w-md p-4">
      <h1 className="text-xl font-semibold text-gray-900">New store in 2 minutes</h1>
      <label className="mt-4 block text-sm">Restaurant name
        <input className={field} value={form.restaurantName} onChange={set('restaurantName')} required minLength={2} maxLength={80} />
      </label>
      <label className="mt-3 block text-sm">Tables
        <input className={field} type="number" inputMode="numeric" min={form.segment === 'cloud_kitchen' ? 0 : 1} max={100} value={form.tableCount} onChange={set('tableCount')} required />
      </label>
      <label className="mt-3 block text-sm">Owner phone
        <input className={field} type="tel" inputMode="tel" value={form.ownerPhone} onChange={set('ownerPhone')} required placeholder="98765 43210" />
      </label>
      <button type="button" className="mt-3 text-sm text-indigo-600" onClick={() => setShowMore((v) => !v)}>
        {showMore ? '▾' : '▸'} More (optional)
      </button>
      {showMore && (
        <div className="mt-2 space-y-3">
          <label className="block text-sm">Owner name<input className={field} value={form.ownerName} onChange={set('ownerName')} /></label>
          <label className="block text-sm">Owner email<input ref={emailRef} className={field} type="email" value={form.ownerEmail} onChange={set('ownerEmail')} /></label>
          <label className="block text-sm">Segment
            <select className={field} value={form.segment} onChange={set('segment')}>
              {SEGMENTS.map(([v, l]) => <option key={v || 'none'} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="block text-sm">City<input className={field} value={form.city} onChange={set('city')} /></label>
        </div>
      )}
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
      <button type="submit" disabled={loading} className="mt-5 w-full rounded bg-indigo-600 py-2.5 font-medium text-white disabled:opacity-60">
        {loading ? 'Creating…' : 'Create store'}
      </button>
    </form>
  );
}
```

- [ ] **Step 9: Routes + nav + list badge**
  - `App.jsx`: add `const QuickCreatePage = lazy(() => import('./pages/superadmin/QuickCreatePage.jsx'));` near the other superadmin lazies and `<Route path="restaurants/quick" element={<QuickCreatePage />} />` directly after `restaurants/new`.
  - `SuperadminLayout.jsx`: read how nav items declare a permission (`grep -n "permission" client/src/layouts/SuperadminLayout.jsx | head`); add an entry "Quick create" → `/superadmin/restaurants/quick` with permission `['onboarding', 'restaurants']` (match the file's any-of convention).
  - `RestaurantsPage.jsx`: header buttons as described; in the row render, show `<span className="rounded bg-amber-100 px-1.5 text-xs text-amber-800">Never logged in</span>` when `r.onboarding?.source === 'admin_quick' && !r.onboarding?.firstOwnerLoginAt && Date.now() - new Date(r.createdAt) > 86400000`.
  - `listRestaurants`: if it uses `.select(...)`, add `onboarding.source onboarding.firstOwnerLoginAt createdAt`.
  - Print styles: in `client/src/index.css` add
    ```css
    @media print {
      body * { visibility: hidden; }
      .credentials-card, .credentials-card * { visibility: visible; }
      .credentials-card { position: absolute; left: 0; top: 0; width: 105mm; }
    }
    ```

- [ ] **Step 10: Run** `cd client && npx vitest run src/pages/superadmin src/layouts 2>&1 | tail -8` — PASS.

- [ ] **Step 11: Commit**

```bash
git add client/src/api/quickOnboarding.js client/src/pages/superadmin/QuickCreatePage.jsx client/src/pages/superadmin/quickCreate client/src/pages/superadmin/__tests__/QuickCreatePage.test.jsx client/src/App.jsx client/src/layouts/SuperadminLayout.jsx client/src/pages/superadmin/RestaurantsPage.jsx client/src/index.css server/src/controllers/superadmin.controller.js
git commit -m "feat(superadmin): quick create page with one-time credentials card"
```

---

### Task 10: Owner first-login UI — SetPasswordPage + login redirect

**Files:**
- Create: `client/src/pages/owner/SetPasswordPage.jsx`
- Modify: `client/src/pages/owner/OwnerLogin.jsx` (`handleSubmit`, ~line 255; prefill identity from `?u=`)
- Modify: `client/src/App.jsx` (route `/set-password` outside `OwnerLayout`, beside `/login`)
- Test: `client/src/pages/owner/__tests__/SetPasswordPage.test.jsx`, extend `client/src/pages/owner/__tests__/OwnerLogin.redirect.test.jsx`

**Interfaces:**
- Consumes: login JSON `mustChangePassword`, `quickOnboardingPending` (Task 6); `POST /auth/owner/set-password`.
- Produces: route `/set-password?next=<path>`.

- [ ] **Step 1: Write failing tests**

`SetPasswordPage.test.jsx`:
```jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../../api/axiosInstance.js', () => ({ default: { post: vi.fn().mockResolvedValue({ data: { ok: true } }) } }));
import axios from '../../../api/axiosInstance.js';
import SetPasswordPage from '../SetPasswordPage.jsx';

const ui = () => render(
  <MemoryRouter initialEntries={['/set-password?next=/onboarding/menu']}>
    <Routes>
      <Route path="/set-password" element={<SetPasswordPage />} />
      <Route path="/onboarding/menu" element={<p>menu step</p>} />
    </Routes>
  </MemoryRouter>
);

describe('SetPasswordPage', () => {
  it('Later skips straight to next without calling the API', () => {
    ui();
    fireEvent.click(screen.getByRole('button', { name: /later/i }));
    expect(screen.getByText('menu step')).toBeTruthy();
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('refuses mismatched passwords; saves and continues when they match', async () => {
    ui();
    fireEvent.change(screen.getByLabelText(/^new password/i), { target: { value: 'a-good-pass-1' } });
    fireEvent.change(screen.getByLabelText(/confirm/i), { target: { value: 'different' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    expect(screen.getByText(/don't match/i)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/confirm/i), { target: { value: 'a-good-pass-1' } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(screen.getByText('menu step')).toBeTruthy());
    expect(axios.post).toHaveBeenCalledWith('/auth/owner/set-password', { newPassword: 'a-good-pass-1' });
  });
});
```

In `OwnerLogin.redirect.test.jsx`, follow its existing mock pattern and add: login response `{ user: { role: 'owner', ... }, mustChangePassword: true, quickOnboardingPending: true }` → navigates to `/set-password?next=%2Fonboarding%2Fmenu`; `{ mustChangePassword: false, quickOnboardingPending: true }` → `/onboarding/menu`; both false → `/dashboard` (existing).

- [ ] **Step 2: Run, verify FAIL** — `cd client && npx vitest run src/pages/owner/__tests__/SetPasswordPage.test.jsx src/pages/owner/__tests__/OwnerLogin.redirect.test.jsx`.

- [ ] **Step 3: Implement `SetPasswordPage.jsx`**

```jsx
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';

/** First sign-in after an admin created the store. Skippable; login asks again until done. */
export default function SetPasswordPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next') || '/dashboard';
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    if (pw.length < 8) return setError('Use at least 8 characters.');
    if (pw !== confirm) return setError("Passwords don't match.");
    setSaving(true);
    try {
      const body = { newPassword: pw };
      if (email.trim()) body.email = email.trim();
      await axios.post('/auth/owner/set-password', body);
      navigate(next, { replace: true });
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const field = 'mt-1 w-full rounded border border-gray-300 px-3 py-2';
  return (
    <form onSubmit={save} className="mx-auto max-w-sm p-6">
      <h1 className="text-xl font-semibold text-gray-900">Choose your password</h1>
      <p className="mt-1 text-sm text-gray-600">Someone from RestroBomb set a temporary one for you.</p>
      <label className="mt-4 block text-sm">New password<input className={field} type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></label>
      <label className="mt-3 block text-sm">Confirm password<input className={field} type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /></label>
      <label className="mt-3 block text-sm">Email (optional — for invoices and password reset)<input className={field} type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
      <div className="mt-5 flex gap-3">
        <button type="submit" disabled={saving} className="flex-1 rounded bg-indigo-600 py-2.5 font-medium text-white disabled:opacity-60">{saving ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={() => navigate(next, { replace: true })} className="rounded border px-4 py-2.5">Later</button>
      </div>
    </form>
  );
}
```

Note the test asserts the body is exactly `{ newPassword }` when email is blank — the code only adds `email` when non-empty.

- [ ] **Step 4: Wire login** — in `OwnerLogin.jsx` `handleSubmit`, replace the final `else navigate('/dashboard', { replace: true });` with:

```jsx
      else {
        const landing = data.quickOnboardingPending ? '/onboarding/menu' : '/dashboard';
        if (data.mustChangePassword) navigate(`/set-password?next=${encodeURIComponent(landing)}`, { replace: true });
        else navigate(landing, { replace: true });
      }
```

Prefill from `?u=` (the credentials-card QR): change `const [identity, setIdentity] = useState('');` to

```jsx
  const [identity, setIdentity] = useState(() => new URLSearchParams(location.search).get('u') || '');
```

(`location` must be declared above this line — move `const location = useLocation();` up if needed.) The existing `?reset=success` effect only matches that exact string, so `?u=` is unaffected.

`App.jsx`: lazy import `SetPasswordPage` and add `<Route path="/set-password" element={<SetPasswordPage />} />` next to `/login`.

- [ ] **Step 5: Run, verify PASS** — plus `cd client && npx vitest run src/pages/owner 2>&1 | tail -5`.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/SetPasswordPage.jsx client/src/pages/owner/__tests__/SetPasswordPage.test.jsx client/src/pages/owner/OwnerLogin.jsx client/src/pages/owner/__tests__/OwnerLogin.redirect.test.jsx client/src/App.jsx
git commit -m "feat(owner): skippable first-login password prompt; land on menu step"
```

---

### Task 11: E2E + docs

**Files:**
- Create: `e2e/tests/instant-onboarding.spec.js`
- Modify: `CLAUDE.md` (short "Instant onboarding" section under Architecture; deploy script line under "Deploy migration scripts")

- [ ] **Step 1: Write the e2e spec** — read an existing superadmin spec first (`ls e2e/tests | head -30`; pick one that logs in as superadmin and reuse its helper). Flow:

```js
import { test, expect } from '@playwright/test';
// import { loginAsSuperadmin } from './helpers/...'  ← use the helper the existing specs use

test('admin quick-creates a store and the owner signs in on day zero', async ({ browser }) => {
  const admin = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await loginAsSuperadmin(admin);
  await admin.goto(`${process.env.E2E_BASE_URL_DASHBOARD}/superadmin/restaurants/quick`);
  const phone = `9${String(Date.now()).slice(-9)}`;
  await admin.getByLabel(/restaurant name/i).fill(`E2E Quick ${Date.now()}`);
  await admin.getByLabel(/tables/i).fill('3');
  await admin.getByLabel(/owner phone/i).fill(phone);
  await admin.getByRole('button', { name: /create store/i }).click();
  const password = (await admin.locator('dd.font-mono').nth(1).textContent()).trim();
  expect(password).toMatch(/-\d{2}$/);

  const ownerCtx = await browser.newContext();
  const owner = await ownerCtx.newPage();
  await owner.goto(`${process.env.E2E_BASE_URL_DASHBOARD}/login?u=${phone}`);
  await owner.getByLabel(/password/i).first().fill(password);
  await owner.getByRole('button', { name: /sign in/i }).click();
  await expect(owner).toHaveURL(/\/set-password/);
  await owner.getByLabel(/^new password/i).fill('e2e-owner-pass-1');
  await owner.getByLabel(/confirm/i).fill('e2e-owner-pass-1');
  await owner.getByRole('button', { name: /save/i }).click();
  await expect(owner).toHaveURL(/\/onboarding\/menu/);

  await expect(admin.getByText(/owner signed in/i)).toBeVisible({ timeout: 15000 });
});
```

Adjust selectors to the real OwnerLogin labels/button text (`grep -n "label\|<button" client/src/pages/owner/OwnerLogin.jsx | head`).

- [ ] **Step 2: Run** — `cd e2e && npx playwright test tests/instant-onboarding.spec.js` against a local stack (server + client running, migration script run). Expected PASS. If no local stack is available, state that in the task report rather than claiming it passed.

- [ ] **Step 3: CLAUDE.md** — add under Architecture:

```markdown
### Instant onboarding

Spec: `docs/superpowers/specs/2026-10-02-instant-onboarding-design.md`. `POST /superadmin/restaurants/quick` (`onboarding` or `restaurants` permission, 20/h/admin) creates a 14-day `starter` trial, N tables with QR tokens, and an owner whose readable password (`services/readablePassword.js`) is returned **once** and never stored or logged. `owner.email` is optional (partial unique index — run `node src/scripts/migrate-owner-email-index.js` once on deploy). A phone that already owns a store needs an email (`OWNER_PHONE_TAKEN`) because login refuses ambiguous phones. Login returns `mustChangePassword` (skippable, re-asked every login) and `quickOnboardingPending`. `getPublicMenu` returns `menuPending` when a store has zero items; the PWA shows "Menu coming soon". `onboarding` admins reach QR PDFs and menu extraction only for stores they created (`middleware/creatorOrPermission.js`).
```

and under "Deploy migration scripts": `- cd server && node src/scripts/migrate-owner-email-index.js — owner.email unique → partial unique; required before any quick-create`.

- [ ] **Step 4: Full suites** — `cd server && npm test 2>&1 | tail -15`; `cd client && npm test 2>&1 | tail -8`; `cd customer-pwa && npm test 2>&1 | tail -8`. All PASS (report any pre-existing failures separately with evidence they fail on the parent commit too).

- [ ] **Step 5: Commit**

```bash
git add e2e/tests/instant-onboarding.spec.js CLAUDE.md
git commit -m "test(e2e): instant onboarding day-zero flow; document it"
```
