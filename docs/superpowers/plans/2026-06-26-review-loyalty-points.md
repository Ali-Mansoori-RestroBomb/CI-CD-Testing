# Review Loyalty Points + AI-Drafted Reviews + Google Funnel — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reward customers with loyalty points for an approved review, let the Brain draft the review text (stars + chips + a few Hinglish words → polished review), and offer a one-tap "post to Google too" funnel — across a new standalone review QR and the existing after-order review flow.

**Architecture:** A new **earn source** plugged into the loyalty program that already exists on `origin/main` (`loyalty.service.js`, `LoyaltyTransaction`, `Customer.loyaltyPoints`, redeem-at-settle is untouched). Points are flat, owner-set, credited on owner **approval** of a review, capped to one per phone per 7 days. AI drafting is a new public, rate-limited Brain endpoint (`review_drafter.py`) reachable via a Node proxy. The Google step is a compliant copy-to-clipboard + deep-link (no Google API), and points are **never** conditioned on it.

**Tech Stack:** Node/Express (ESM) + Mongoose + Socket.IO (server); Python FastAPI + LangGraph/LLMRouter (Brain); React + Vite + Tailwind (client + customer-pwa). Server tests `node --test` + `mongodb-memory-server`; Brain `pytest`; client `vitest`.

## Global Constraints

- **Work in the repairtree worktree** `/Users/dashdub/Documents/SaaS/restrobomb.nosync/.worktrees/repairtree` (branch `repairtree`). The loyalty code is NOT on the stale local `main`. Before starting, `git pull` / rebase repairtree onto `origin/main` (it is 30 behind) so `loyalty.service.js` is present.
- **ES modules** server-side (`import`/`export`), `node --watch` for dev.
- **Default-preserving:** `settings.loyalty.reviewPoints` defaults `0` and `settings.reviews.qrEnabled` defaults `false` ⇒ every existing restaurant is byte-unchanged (no QR, no points, identical review flow).
- **Plan-gated** on the existing `loyaltyProgram` feature (Growth+, already in `server/src/config/plans.js`) AND `settings.loyalty.enabled === true`.
- Loyalty work is **best-effort** (try/catch) — a loyalty error never blocks review submit/approval.
- **Points never conditioned on the Google post** (Google's no-incentivized-reviews policy). The Google step is always optional + unverified.
- **NO emoji anywhere** — inline SVG icons only (the `client` has no icon lib).
- API error shape: `{ error: 'message' }`.
- Reuse, don't duplicate: `loyalty.service.js` (earn/ledger), `resolveCustomer`, `Customer` (phone-keyed), `qr.service.js`, the public review endpoint, the Finder Hinglish detector. Don't re-implement balances or bill math.

---

### Task 1: `LoyaltyTransaction` — add `reviewId` + partial-unique index

**Files:**
- Modify: `server/src/models/LoyaltyTransaction.js`
- Test: `server/src/models/reviewLoyaltyTxn.test.js` (Create)

**Interfaces:**
- Consumes: existing `LoyaltyTransaction` schema (type enum `earn|redeem|adjust`, signed `points`, partial-unique on `orderId`/`sessionId`).
- Produces: `LoyaltyTransaction` accepts `reviewId: ObjectId`; a partial-unique index `{ restaurantId, reviewId, type:'earn' }` so one review earns at most once.

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/reviewLoyaltyTxn.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import LoyaltyTransaction from './LoyaltyTransaction.js';

let mongo;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await LoyaltyTransaction.syncIndexes();
});
after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test('stores reviewId on an earn txn', async () => {
  const restaurantId = new mongoose.Types.ObjectId();
  const customerId = new mongoose.Types.ObjectId();
  const reviewId = new mongoose.Types.ObjectId();
  const txn = await LoyaltyTransaction.create({
    restaurantId, customerId, type: 'earn', points: 50, balanceAfter: 50, reviewId,
  });
  assert.equal(txn.reviewId.toString(), reviewId.toString());
});

test('partial-unique blocks a second earn for the same reviewId', async () => {
  const restaurantId = new mongoose.Types.ObjectId();
  const customerId = new mongoose.Types.ObjectId();
  const reviewId = new mongoose.Types.ObjectId();
  await LoyaltyTransaction.create({ restaurantId, customerId, type: 'earn', points: 50, balanceAfter: 50, reviewId });
  await assert.rejects(
    () => LoyaltyTransaction.create({ restaurantId, customerId, type: 'earn', points: 50, balanceAfter: 100, reviewId }),
    (e) => e.code === 11000,
  );
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/reviewLoyaltyTxn.test.js`
Expected: FAIL — `reviewId` is stripped (not in schema) so the second create succeeds (no 11000).

- [ ] **Step 3: Add the field + index**

In `server/src/models/LoyaltyTransaction.js`, add inside the schema object (next to `orderId`/`sessionId`):

```js
    reviewId:     { type: Schema.Types.ObjectId, ref: 'Review' },
```

And add this index alongside the existing partial-unique indexes:

```js
/**
 * Partial-unique: one earn per (restaurantId, reviewId) pair.
 * Only applies when reviewId is present AND type is 'earn'.
 */
LoyaltyTransactionSchema.index(
  { restaurantId: 1, reviewId: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: { reviewId: { $exists: true }, type: 'earn' },
  }
);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/reviewLoyaltyTxn.test.js`
Expected: PASS (both tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/LoyaltyTransaction.js server/src/models/reviewLoyaltyTxn.test.js
git commit -m "feat(loyalty): LoyaltyTransaction reviewId + one-earn-per-review index"
```

---

### Task 2: `Review` model — optional order, standalone fields, loyalty bookkeeping

**Files:**
- Modify: `server/src/models/Review.js`
- Test: `server/src/models/reviewSchema.test.js` (Create)

**Interfaces:**
- Produces: `Review` accepts `orderId` optional (partial-unique when present), `source: 'order'|'qr'`, `overallRating` (1-5), `tags: [String]`, `comment` (≤500), `draftedByAI: Boolean`, `loyalty: { eligible, awarded, points, customerId, awardedAt }`, `googleShareClickedAt: Date`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/models/reviewSchema.test.js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Review from './Review.js';

let mongo;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Review.syncIndexes();
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('creates a standalone QR review with no orderId', async () => {
  const r = await Review.create({
    restaurantId: new mongoose.Types.ObjectId(),
    source: 'qr',
    overallRating: 5,
    tags: ['tasty', 'fast-service'],
    comment: 'Bohot mast experience tha!',
    draftedByAI: true,
    customerPhone: '9876543210',
  });
  assert.equal(r.source, 'qr');
  assert.equal(r.overallRating, 5);
  assert.equal(r.loyalty.awarded, false); // default
});

test('two standalone reviews (no orderId) coexist; two order reviews collide', async () => {
  const restaurantId = new mongoose.Types.ObjectId();
  await Review.create({ restaurantId, source: 'qr', overallRating: 4 });
  await Review.create({ restaurantId, source: 'qr', overallRating: 3 }); // ok, no orderId
  const orderId = new mongoose.Types.ObjectId();
  await Review.create({ restaurantId, orderId, source: 'order' });
  await assert.rejects(
    () => Review.create({ restaurantId, orderId, source: 'order' }),
    (e) => e.code === 11000,
  );
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/models/reviewSchema.test.js`
Expected: FAIL — `orderId` is `required: true` so the QR review create throws a validation error.

- [ ] **Step 3: Edit the model**

In `server/src/models/Review.js`, change the `orderId` line and add fields. Replace:

```js
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, unique: true },
```

with:

```js
    orderId: { type: Schema.Types.ObjectId, ref: 'Order' },
    source: { type: String, enum: ['order', 'qr'], default: 'order' },
    overallRating: { type: Number, min: 1, max: 5 },
    tags: { type: [String], default: undefined },
    comment: { type: String, maxlength: 500 },
    draftedByAI: { type: Boolean, default: false },
    loyalty: {
      eligible: { type: Boolean, default: false },
      awarded: { type: Boolean, default: false },
      points: { type: Number, default: 0 },
      customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
      awardedAt: { type: Date },
    },
    googleShareClickedAt: { type: Date },
```

Then replace the bare `ReviewSchema.index({ restaurantId: 1 });` line by adding the partial-unique index next to it:

```js
ReviewSchema.index({ restaurantId: 1 });
ReviewSchema.index(
  { orderId: 1 },
  { unique: true, partialFilterExpression: { orderId: { $exists: true } } }
);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/models/reviewSchema.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Review.js server/src/models/reviewSchema.test.js
git commit -m "feat(reviews): optional order, standalone QR fields, loyalty bookkeeping"
```

---

### Task 3: Settings — `loyalty.reviewPoints` + `reviews{}` + nested-merge in controller

**Files:**
- Modify: `server/src/models/Restaurant.js:209` (the `loyalty` block)
- Modify: `server/src/controllers/restaurant.controller.js:~204` (the settings merge in `updateMySettings`)
- Test: `server/src/controllers/reviewSettings.test.js` (Create)

**Interfaces:**
- Produces: `settings.loyalty.reviewPoints` (Number, default 0); `settings.reviews = { qrEnabled: Boolean=false, googleReviewUrl: String='' }`. The settings PATCH **deep-merges** `loyalty` and `reviews` (does not clobber sibling keys).

> **Why a controller change:** `updateMySettings` does a shallow `{ ...current.settings, ...incoming }` merge with explicit nested handling only for `kitchen`/`billLayout`. Sending `settings.loyalty.reviewPoints` alone would otherwise REPLACE the whole `loyalty` object (wiping `earnPointsPer100` etc.). We add `loyalty` + `reviews` to the nested-merge list.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/reviewSettings.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeReviewLoyaltySettings } from './restaurant.controller.js';

test('reviewPoints merge preserves sibling loyalty keys', () => {
  const current = { loyalty: { enabled: true, earnPointsPer100: 10, redeemValuePerPoint: 1, minRedeemPoints: 50 } };
  const incoming = { loyalty: { reviewPoints: 25 } };
  const merged = mergeReviewLoyaltySettings(current, incoming);
  assert.equal(merged.loyalty.reviewPoints, 25);
  assert.equal(merged.loyalty.earnPointsPer100, 10); // preserved
});

test('reviews block merges and sanitizes', () => {
  const current = {};
  const incoming = { reviews: { qrEnabled: true, googleReviewUrl: 'https://g.page/r/abc' } };
  const merged = mergeReviewLoyaltySettings(current, incoming);
  assert.equal(merged.reviews.qrEnabled, true);
  assert.equal(merged.reviews.googleReviewUrl, 'https://g.page/r/abc');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/reviewSettings.test.js`
Expected: FAIL — `mergeReviewLoyaltySettings` is not exported.

- [ ] **Step 3a: Extend the Restaurant model**

In `server/src/models/Restaurant.js`, change the `loyalty` block (line ~209) to add `reviewPoints`, and add a `reviews` block right after it:

```js
      loyalty: {
        enabled:             { type: Boolean, default: false },
        earnPointsPer100:    { type: Number, default: 0 },
        redeemValuePerPoint: { type: Number, default: 0 },
        minRedeemPoints:     { type: Number, default: 0 },
        reviewPoints:        { type: Number, default: 0 },
      },
      reviews: {
        qrEnabled:       { type: Boolean, default: false },
        googleReviewUrl: { type: String, default: '' },
      },
```

- [ ] **Step 3b: Add the merge helper + wire it into `updateMySettings`**

In `server/src/controllers/restaurant.controller.js`, add this exported pure helper near the top (after imports):

```js
/**
 * Deep-merge the loyalty.reviewPoints and reviews{} settings onto current,
 * preserving sibling keys (the PATCH /settings merge is otherwise shallow).
 * Pure + exported for unit testing.
 */
export function mergeReviewLoyaltySettings(current, incoming) {
  const out = { ...incoming };
  if (incoming.loyalty && typeof incoming.loyalty === 'object') {
    const lo = incoming.loyalty;
    const merged = { ...(current?.loyalty || {}) };
    if (Number.isFinite(Number(lo.reviewPoints))) merged.reviewPoints = Math.max(0, Math.floor(Number(lo.reviewPoints)));
    if (typeof lo.enabled === 'boolean') merged.enabled = lo.enabled;
    if (Number.isFinite(Number(lo.earnPointsPer100))) merged.earnPointsPer100 = Number(lo.earnPointsPer100);
    if (Number.isFinite(Number(lo.redeemValuePerPoint))) merged.redeemValuePerPoint = Number(lo.redeemValuePerPoint);
    if (Number.isFinite(Number(lo.minRedeemPoints))) merged.minRedeemPoints = Number(lo.minRedeemPoints);
    out.loyalty = merged;
  }
  if (incoming.reviews && typeof incoming.reviews === 'object') {
    const rv = incoming.reviews;
    const merged = { ...(current?.reviews || {}) };
    if (typeof rv.qrEnabled === 'boolean') merged.qrEnabled = rv.qrEnabled;
    if (typeof rv.googleReviewUrl === 'string') merged.googleReviewUrl = rv.googleReviewUrl.trim().slice(0, 500);
    out.reviews = merged;
  }
  return out;
}
```

Then, inside `updateMySettings`, just before the line `updates.settings = { ...(current?.settings || {}), ...incoming };`, insert:

```js
      Object.assign(incoming, mergeReviewLoyaltySettings(current?.settings || {}, incoming));
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/reviewSettings.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/controllers/restaurant.controller.js server/src/controllers/reviewSettings.test.js
git commit -m "feat(settings): loyalty.reviewPoints + reviews{} block with deep-merge"
```

---

### Task 4: `loyalty.service` — `creditReviewPoints` (flat, idempotent, 7-day cap)

**Files:**
- Modify: `server/src/services/loyalty.service.js`
- Test: `server/src/services/creditReviewPoints.test.js` (Create)

**Interfaces:**
- Consumes: `enabled(restaurant)` (existing private helper — reuse), `resolveCustomer`, `Customer`, `LoyaltyTransaction` (now with `reviewId`).
- Produces: `creditReviewPoints({ restaurant, review, customer, performedBy }) -> Promise<number|null>` — credits `floor(settings.loyalty.reviewPoints)`; null if disabled / no customer / 0 points / already earned for this review / 7-day cap hit.
- Produces: `hasRecentReviewEarn(restaurantId, customerId) -> Promise<boolean>` (exported for the eligibility check in Task 5).

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/creditReviewPoints.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Customer from '../models/Customer.js';
import LoyaltyTransaction from '../models/LoyaltyTransaction.js';
import { creditReviewPoints, hasRecentReviewEarn } from './loyalty.service.js';

let mongo;
const restaurant = (over = {}) => ({
  _id: new mongoose.Types.ObjectId(),
  plan: { tier: 'growth', isActive: true },
  settings: { loyalty: { enabled: true, reviewPoints: 50, ...over } },
});
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); await LoyaltyTransaction.syncIndexes(); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Customer.deleteMany({}); await LoyaltyTransaction.deleteMany({}); });

test('credits flat reviewPoints and writes an earn txn', async () => {
  const r = restaurant();
  const cust = await Customer.create({ restaurantId: r._id, phone: '9990001111', loyaltyPoints: 0 });
  const review = { _id: new mongoose.Types.ObjectId() };
  const pts = await creditReviewPoints({ restaurant: r, review, customer: cust });
  assert.equal(pts, 50);
  const fresh = await Customer.findById(cust._id);
  assert.equal(fresh.loyaltyPoints, 50);
  const txn = await LoyaltyTransaction.findOne({ reviewId: review._id });
  assert.equal(txn.type, 'earn');
  assert.equal(txn.points, 50);
});

test('idempotent for the same review', async () => {
  const r = restaurant();
  const cust = await Customer.create({ restaurantId: r._id, phone: '9990002222', loyaltyPoints: 0 });
  const review = { _id: new mongoose.Types.ObjectId() };
  await creditReviewPoints({ restaurant: r, review, customer: cust });
  const second = await creditReviewPoints({ restaurant: r, review, customer: cust });
  assert.equal(second, null);
  const fresh = await Customer.findById(cust._id);
  assert.equal(fresh.loyaltyPoints, 50);
});

test('7-day cap: a second review by the same customer credits 0', async () => {
  const r = restaurant();
  const cust = await Customer.create({ restaurantId: r._id, phone: '9990003333', loyaltyPoints: 0 });
  await creditReviewPoints({ restaurant: r, review: { _id: new mongoose.Types.ObjectId() }, customer: cust });
  const capped = await creditReviewPoints({ restaurant: r, review: { _id: new mongoose.Types.ObjectId() }, customer: cust });
  assert.equal(capped, null);
  assert.equal(await hasRecentReviewEarn(r._id, cust._id), true);
});

test('no-op when disabled or reviewPoints is 0', async () => {
  const cust = await Customer.create({ restaurantId: new mongoose.Types.ObjectId(), phone: '9990004444' });
  assert.equal(await creditReviewPoints({ restaurant: restaurant({ enabled: false }), review: { _id: new mongoose.Types.ObjectId() }, customer: cust }), null);
  assert.equal(await creditReviewPoints({ restaurant: restaurant({ reviewPoints: 0 }), review: { _id: new mongoose.Types.ObjectId() }, customer: cust }), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/creditReviewPoints.test.js`
Expected: FAIL — `creditReviewPoints`/`hasRecentReviewEarn` not exported.

> Note: `enabled()` checks `hasPlanFeature(restaurant, 'loyaltyProgram')`. The test restaurant uses `plan.tier: 'growth'` which has `loyaltyProgram: true` in `config/plans.js`. Confirm `hasPlanFeature` reads `restaurant.plan.tier`; if it needs a different shape, mirror the existing `loyalty.service.test.js` fixture exactly.

- [ ] **Step 3: Implement**

Append to `server/src/services/loyalty.service.js`:

```js
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * True if this customer already earned points from a review in the last 7 days
 * for this restaurant (drives the per-phone weekly review-reward cap).
 */
export async function hasRecentReviewEarn(restaurantId, customerId) {
  const since = new Date(Date.now() - SEVEN_DAYS_MS);
  const recent = await LoyaltyTransaction.findOne({
    restaurantId,
    customerId,
    type: 'earn',
    reviewId: { $exists: true },
    createdAt: { $gte: since },
  }).lean();
  return !!recent;
}

/**
 * Idempotent flat earn for an approved review.
 * Credits floor(settings.loyalty.reviewPoints). De-dup key is review._id.
 * Returns null when skipped (disabled / no customer / 0 points / already earned / 7-day cap).
 */
export async function creditReviewPoints({ restaurant, review, customer, performedBy }) {
  if (!enabled(restaurant) || !customer || !review?._id) return null;

  const points = Math.floor(Number(restaurant.settings.loyalty.reviewPoints) || 0);
  if (points <= 0) return null;

  const restaurantId = restaurant._id;

  // Already earned for this review?
  if (await LoyaltyTransaction.findOne({ restaurantId, reviewId: review._id, type: 'earn' }).lean()) return null;

  // 7-day per-customer cap.
  if (await hasRecentReviewEarn(restaurantId, customer._id)) return null;

  const updated = await Customer.findByIdAndUpdate(
    customer._id,
    { $inc: { loyaltyPoints: points } },
    { new: true }
  );

  try {
    await LoyaltyTransaction.create({
      restaurantId,
      customerId: customer._id,
      type: 'earn',
      points,
      balanceAfter: updated.loyaltyPoints,
      reviewId: review._id,
      note: 'Review reward',
      performedBy,
    });
  } catch (e) {
    if (e?.code === 11000) {
      await Customer.findByIdAndUpdate(customer._id, { $inc: { loyaltyPoints: -points } });
      return null;
    }
    throw e;
  }

  return points;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/creditReviewPoints.test.js`
Expected: PASS (4 tests). Also run the existing suite for no-regression: `node --test src/services/loyalty.service.test.js` → PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/loyalty.service.js server/src/services/creditReviewPoints.test.js
git commit -m "feat(loyalty): creditReviewPoints (flat, idempotent, 7-day cap)"
```

---

### Task 5: Public submit — standalone QR review + eligibility + customer resolve

**Files:**
- Modify: `server/src/controllers/public.controller.js` (`submitReview`, ~line 2110)
- Modify: `server/src/routes/public.routes.js` (add the google-shared route, ~line 43)
- Test: `server/src/controllers/submitReviewStandalone.test.js` (Create)

**Interfaces:**
- Consumes: `resolveCustomer`, `hasRecentReviewEarn` (Task 4), `Review` (Task 2), `Restaurant`.
- Produces: `POST /public/reviews` accepts `source:'qr'` with `overallRating` (no `orderId`, no served/delivered gate); resolves/creates the `Customer` by phone; sets `review.loyalty.{eligible, customerId, points}`. Also `POST /public/reviews/:reviewId/google-shared` stamps `googleShareClickedAt`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/submitReviewStandalone.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import Review from '../models/Review.js';
import Customer from '../models/Customer.js';
import { submitReview } from './public.controller.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); await Review.syncIndexes(); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Promise.all([Restaurant.deleteMany({}), Review.deleteMany({}), Customer.deleteMany({})]); });

function mockRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}

test('standalone QR review: no order, sets loyalty eligibility, resolves customer', async () => {
  const r = await Restaurant.create({
    name: 'T', plan: { tier: 'growth', isActive: true },
    settings: { loyalty: { enabled: true, reviewPoints: 30 }, reviews: { qrEnabled: true } },
  });
  const req = { body: { restaurantId: r._id.toString(), source: 'qr', overallRating: 5, tags: ['tasty'], comment: 'mast!', customerPhone: '9876500000', customerName: 'Asha', draftedByAI: true } };
  const res = mockRes();
  await submitReview(req, res, (e) => { throw e; });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.source, 'qr');
  assert.equal(res.body.loyalty.eligible, true);
  assert.equal(res.body.loyalty.points, 30);
  const cust = await Customer.findOne({ restaurantId: r._id, phone: '9876500000' });
  assert.ok(cust, 'customer created by phone');
  assert.equal(res.body.loyalty.customerId.toString(), cust._id.toString());
});

test('standalone QR review requires overallRating', async () => {
  const r = await Restaurant.create({ name: 'T', plan: { tier: 'growth', isActive: true }, settings: { reviews: { qrEnabled: true } } });
  const res = mockRes();
  await submitReview({ body: { restaurantId: r._id.toString(), source: 'qr', customerPhone: '9876500001' } }, res, (e) => { throw e; });
  assert.equal(res.statusCode, 400);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/submitReviewStandalone.test.js`
Expected: FAIL — current `submitReview` returns 400 `orderId required` for the QR payload.

- [ ] **Step 3a: Branch `submitReview` for the standalone source**

In `server/src/controllers/public.controller.js`, add the import at the top (with the other service imports):

```js
import { resolveCustomer, hasRecentReviewEarn } from '../services/loyalty.service.js';
import Restaurant from '../models/Restaurant.js';
```

Replace the early `if (!orderId) { return res.status(400)... }` block and the `const order = ...` lookup so the QR branch is handled first. Insert at the very start of the `try`:

```js
    const { source, overallRating, tags, comment, draftedByAI } = req.body;

    // --- Standalone QR review (no order) ---
    if (source === 'qr') {
      const { restaurantId, customerName, customerPhone } = req.body;
      if (!restaurantId) return res.status(400).json({ error: 'restaurantId required' });
      const rating = Math.floor(Number(overallRating) || 0);
      if (rating < 1 || rating > 5) return res.status(400).json({ error: 'overallRating (1-5) required' });
      const restaurant = await Restaurant.findById(restaurantId);
      if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

      const phone = customerPhone ? String(customerPhone).slice(0, 20) : undefined;
      let loyalty = { eligible: false, awarded: false, points: 0 };
      if (phone && restaurant.settings?.loyalty?.enabled && Number(restaurant.settings.loyalty.reviewPoints) > 0) {
        const customer = await resolveCustomer(restaurantId, { phone, name: customerName });
        if (customer) {
          const capped = await hasRecentReviewEarn(restaurantId, customer._id);
          loyalty = {
            eligible: !capped,
            awarded: false,
            points: Math.floor(Number(restaurant.settings.loyalty.reviewPoints)),
            customerId: customer._id,
          };
        }
      }

      const review = await Review.create({
        restaurantId,
        source: 'qr',
        overallRating: rating,
        tags: Array.isArray(tags) ? tags.slice(0, 12).map((t) => String(t).slice(0, 40)) : undefined,
        comment: comment ? String(comment).slice(0, 500) : undefined,
        draftedByAI: !!draftedByAI,
        customerName: customerName ? String(customerName).slice(0, 100) : 'Anonymous',
        customerPhone: phone,
        status: 'pending',
        loyalty,
      });
      return res.status(201).json(review);
    }
    // --- end standalone branch; existing order-tied flow continues below ---
```

> The existing order-tied code below stays intact (it already reads `orderId` from `req.body`). Leave it as-is.

- [ ] **Step 3b: Add the google-shared analytics endpoint**

In `server/src/controllers/public.controller.js`, add:

```js
export async function markReviewGoogleShared(req, res, next) {
  try {
    const { reviewId } = req.params;
    await Review.updateOne({ _id: reviewId }, { $set: { googleShareClickedAt: new Date() } });
    res.json({ ok: true });
  } catch (err) { next(err); }
}
```

In `server/src/routes/public.routes.js`, add after the `router.post('/reviews', ...)` line:

```js
router.post('/reviews/:reviewId/google-shared', publicController.markReviewGoogleShared);
```

(`reviewId` is already covered by the `validateObjectId` list? No — add it: change line 8 to include `'reviewId'`.)

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/submitReviewStandalone.test.js`
Expected: PASS. Then no-regression on the order-tied path if a test exists: `node --test src/controllers/*review*.test.js` → PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/public.controller.js server/src/routes/public.routes.js server/src/controllers/submitReviewStandalone.test.js
git commit -m "feat(reviews): standalone QR submit + eligibility + google-shared ping"
```

---

### Task 6: Award points on owner approval

**Files:**
- Modify: `server/src/controllers/review.controller.js` (`updateReview`)
- Test: `server/src/controllers/reviewApprovalAward.test.js` (Create)

**Interfaces:**
- Consumes: `creditReviewPoints` (Task 4), `Customer`, `Restaurant`.
- Produces: when `updateReview` sets `status: 'approved'` on an `eligible && !awarded` review, points are credited once and `loyalty.awarded`/`awardedAt` are set.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/reviewApprovalAward.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import Review from '../models/Review.js';
import Customer from '../models/Customer.js';
import LoyaltyTransaction from '../models/LoyaltyTransaction.js';
import { updateReview } from './review.controller.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); await LoyaltyTransaction.syncIndexes(); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Promise.all([Restaurant.deleteMany({}), Review.deleteMany({}), Customer.deleteMany({}), LoyaltyTransaction.deleteMany({})]); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

test('approving an eligible review credits points once', async () => {
  const r = await Restaurant.create({ name: 'T', plan: { tier: 'growth', isActive: true }, settings: { loyalty: { enabled: true, reviewPoints: 40 } } });
  const cust = await Customer.create({ restaurantId: r._id, phone: '9871234567', loyaltyPoints: 0 });
  const review = await Review.create({ restaurantId: r._id, source: 'qr', overallRating: 5, customerPhone: '9871234567', status: 'pending', loyalty: { eligible: true, awarded: false, points: 40, customerId: cust._id } });
  const req = { params: { restaurantId: r._id.toString(), reviewId: review._id.toString() }, body: { status: 'approved' }, user: { restaurantId: r._id.toString(), id: new mongoose.Types.ObjectId().toString(), name: 'Owner', role: 'owner' } };
  const res = mockRes();
  await updateReview(req, res, (e) => { throw e; });
  assert.equal(res.statusCode, 200);
  const fresh = await Customer.findById(cust._id);
  assert.equal(fresh.loyaltyPoints, 40);
  // re-approve must not double-credit
  await updateReview(req, mockRes(), (e) => { throw e; });
  assert.equal((await Customer.findById(cust._id)).loyaltyPoints, 40);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/reviewApprovalAward.test.js`
Expected: FAIL — points not credited (no award hook yet).

- [ ] **Step 3: Add the award hook**

In `server/src/controllers/review.controller.js`, add imports:

```js
import Restaurant from '../models/Restaurant.js';
import Customer from '../models/Customer.js';
import { creditReviewPoints } from '../services/loyalty.service.js';
```

In `updateReview`, after the existing `findOneAndUpdate` returns `review` (and before `res.json(review)`), insert:

```js
    // Award loyalty points on approval (best-effort, idempotent).
    if (update.status === 'approved' && review?.loyalty?.eligible && !review.loyalty.awarded && review.loyalty.customerId) {
      try {
        const restaurant = await Restaurant.findById(restaurantId);
        const customer = await Customer.findById(review.loyalty.customerId);
        const credited = await creditReviewPoints({
          restaurant, review: { _id: review._id }, customer,
          performedBy: { userId: req.user.id, name: req.user.name, role: req.user.role },
        });
        if (credited) {
          await Review.updateOne({ _id: review._id }, { $set: { 'loyalty.awarded': true, 'loyalty.awardedAt': new Date() } });
          review.loyalty.awarded = true;
        }
      } catch (e) {
        console.error('[review approve] loyalty credit failed:', e.message);
      }
    }
```

> Note: `updateReview` currently fetches `review` with `.lean()` — keep `.lean()`; the mutation of `review.loyalty.awarded` is only for the response echo. The `findOneAndUpdate` `update` object must expose `status`; it already builds `update.status`.

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/reviewApprovalAward.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/review.controller.js server/src/controllers/reviewApprovalAward.test.js
git commit -m "feat(reviews): credit loyalty points on owner approval"
```

---

### Task 7: Brain — `review_drafter` orchestrator + route

**Files:**
- Create: `sling-agentic-module/src/orchestrator/review_drafter.py`
- Modify: `sling-agentic-module/src/routes/review.py`
- Test: `sling-agentic-module/tests/test_review_drafter.py` (Create)

**Interfaces:**
- Consumes: `LLMRouter().generate(task_type, system, user_msg, max_tokens, temperature) -> LLMResponse(.text)`; `_looks_hinglish` from `src/services/finder/concierge_llm.py`.
- Produces: `draft_review(restaurant_id, overall_rating, tags=[], words='', dish_names=[], lang='auto') -> { 'draft': str, 'lang': 'hinglish'|'en' }`; route `POST /brain/review-draft`.

- [ ] **Step 1: Write the failing test**

```python
# sling-agentic-module/tests/test_review_drafter.py
import pytest
from src.orchestrator import review_drafter


@pytest.mark.asyncio
async def test_template_fallback_is_rating_honest(monkeypatch):
    # Force the LLM path off so the deterministic fallback runs.
    monkeypatch.setattr(review_drafter, "_llm_available", lambda: False)
    out = await review_drafter.draft_review("rid", overall_rating=2, tags=["slow-service"], words="")
    assert isinstance(out["draft"], str) and out["draft"]
    assert out["lang"] in ("en", "hinglish")
    # 2-star fallback should not be glowing.
    assert "amazing" not in out["draft"].lower()


@pytest.mark.asyncio
async def test_hinglish_input_sets_hinglish_lang(monkeypatch):
    monkeypatch.setattr(review_drafter, "_llm_available", lambda: False)
    out = await review_drafter.draft_review("rid", overall_rating=5, tags=["tasty"], words="biryani ekdum mast tha")
    assert out["lang"] == "hinglish"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd sling-agentic-module && source .venv/bin/activate && pytest tests/test_review_drafter.py -v`
(If no `.venv` here, use the brain venv per memory `project_brain_env_loading_gotcha`.)
Expected: FAIL — module does not exist.

- [ ] **Step 3: Implement the orchestrator**

```python
# sling-agentic-module/src/orchestrator/review_drafter.py
"""Customer-facing AI review drafting — turn stars + chips + a few words into a
short, natural, rating-honest review. Hinglish-aware. NOT the owner-reply path."""

from __future__ import annotations

import structlog

from src.config.settings import settings
from src.llm.router import LLMRouter
from src.services.finder.concierge_llm import _looks_hinglish

log = structlog.get_logger()

_router: LLMRouter | None = None


def _get_router() -> LLMRouter:
    global _router
    if _router is None:
        _router = LLMRouter()
    return _router


def _llm_available() -> bool:
    return bool(settings.anthropic_api_key)


def _detect_lang(words: str, lang: str) -> str:
    if lang in ("hinglish", "en"):
        return lang
    return "hinglish" if _looks_hinglish(words or "") else "en"


def _fallback(overall_rating: int, tags: list[str], lang: str) -> str:
    tag_str = ", ".join(tags[:3]) if tags else ""
    if overall_rating >= 4:
        base = f"Really enjoyed it{(' — ' + tag_str) if tag_str else ''}. Would happily come back."
        hin = f"Bahut accha laga{(' — ' + tag_str) if tag_str else ''}. Dobara zaroor aayenge."
    elif overall_rating <= 2:
        base = f"It was just okay{(' — ' + tag_str) if tag_str else ''}. Hope it improves."
        hin = f"Theek-thaak tha{(' — ' + tag_str) if tag_str else ''}. Thoda improve karein toh accha rahega."
    else:
        base = f"Decent experience{(' — ' + tag_str) if tag_str else ''}."
        hin = f"Theek tha{(' — ' + tag_str) if tag_str else ''}."
    return hin if lang == "hinglish" else base


async def draft_review(
    restaurant_id: str,
    overall_rating: int = 5,
    tags: list[str] | None = None,
    words: str = "",
    dish_names: list[str] | None = None,
    lang: str = "auto",
) -> dict:
    tags = tags or []
    dish_names = dish_names or []
    rating = max(1, min(5, int(overall_rating or 5)))
    chosen = _detect_lang(words, lang)

    if not _llm_available():
        return {"draft": _fallback(rating, tags, chosen), "lang": chosen}

    register = (
        "natural Mumbai Hinglish, like a friend texting (NOT pure Hindi, NOT stiff translated English)"
        if chosen == "hinglish"
        else "clean, natural English"
    )
    dish_hint = f" They mentioned: {', '.join(dish_names[:4])}." if dish_names else ""
    system = (
        "You write SHORT first-person customer reviews for a restaurant. "
        "35-55 words, one short paragraph, honest to the star rating "
        "(do NOT praise a low rating, do NOT trash a high one). "
        "Use ONLY what the customer implied — never invent specific dishes, prices, or events. "
        f"Write in {register}. Output ONLY the review text, no preamble, no quotes."
    )
    user_msg = (
        f"Star rating: {rating}/5.\n"
        f"Quick tags they tapped: {', '.join(tags) if tags else '(none)'}.\n"
        f"Their rough words: {words or '(none)'}.{dish_hint}\n"
        "Write the review."
    )

    try:
        resp = await _get_router().generate(
            task_type="generation",
            system=system,
            user_msg=user_msg,
            max_tokens=180,
            temperature=0.7,
        )
        text = (resp.text or "").strip().strip('"')
        if not text:
            return {"draft": _fallback(rating, tags, chosen), "lang": chosen}
        return {"draft": text, "lang": chosen}
    except Exception as e:  # noqa: BLE001
        log.warning("review_drafter.llm_failed", error=str(e))
        return {"draft": _fallback(rating, tags, chosen), "lang": chosen}
```

- [ ] **Step 4: Add the route**

In `sling-agentic-module/src/routes/review.py`, add below the existing route:

```python
from src.orchestrator.review_drafter import draft_review


class ReviewDraftRequest(BaseModel):
    restaurant_id: str
    overall_rating: int = 5
    tags: list[str] = []
    words: str = ""
    dish_names: list[str] = []
    lang: str = "auto"


@router.post("/brain/review-draft")
async def review_draft_route(req: ReviewDraftRequest):
    return await draft_review(
        req.restaurant_id,
        overall_rating=req.overall_rating,
        tags=req.tags,
        words=req.words,
        dish_names=req.dish_names,
        lang=req.lang,
    )
```

- [ ] **Step 5: Run test to verify it passes + commit**

Run: `cd sling-agentic-module && pytest tests/test_review_drafter.py -v`
Expected: PASS (2 tests).

```bash
git add sling-agentic-module/src/orchestrator/review_drafter.py sling-agentic-module/src/routes/review.py sling-agentic-module/tests/test_review_drafter.py
git commit -m "feat(brain): customer-facing review_drafter (Hinglish-aware) + route"
```

---

### Task 8: Node proxy — `POST /public/reviews/draft` (rate-limited)

**Files:**
- Modify: `server/src/services/brainClient.js` (add `reviewDraft`)
- Modify: `server/src/controllers/public.controller.js` (add `draftReview`)
- Modify: `server/src/routes/public.routes.js` (add the route + a tight rate limiter)
- Test: `server/src/controllers/draftReview.test.js` (Create)

**Interfaces:**
- Consumes: `brain.reviewDraft(data) -> Promise<{ draft, lang }|null>`; `Restaurant`; `hasPlanFeature`.
- Produces: `POST /public/reviews/draft { restaurantId, overallRating, tags, words, lang }` → `{ draft, lang }`; 503 when brain is down; 403 when `loyaltyProgram` is off.

- [ ] **Step 1: Write the failing test**

```js
// server/src/controllers/draftReview.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { brain } from '../services/brainClient.js';
import { draftReview } from './public.controller.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

test('returns the brain draft for a loyalty-enabled restaurant', async (t) => {
  const r = await Restaurant.create({ name: 'T', plan: { tier: 'growth', isActive: true }, settings: { reviews: { qrEnabled: true } } });
  t.mock.method(brain, 'reviewDraft', async () => ({ draft: 'Lovely food.', lang: 'en' }));
  const res = mockRes();
  await draftReview({ body: { restaurantId: r._id.toString(), overallRating: 5, tags: ['tasty'], words: '' } }, res, (e) => { throw e; });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.draft, 'Lovely food.');
});

test('503 when brain returns null', async (t) => {
  const r = await Restaurant.create({ name: 'T', plan: { tier: 'growth', isActive: true }, settings: { reviews: { qrEnabled: true } } });
  t.mock.method(brain, 'reviewDraft', async () => null);
  const res = mockRes();
  await draftReview({ body: { restaurantId: r._id.toString(), overallRating: 4 } }, res, (e) => { throw e; });
  assert.equal(res.statusCode, 503);
});

test('403 when plan lacks loyaltyProgram', async () => {
  const r = await Restaurant.create({ name: 'T', plan: { tier: 'starter', isActive: true }, settings: { reviews: { qrEnabled: true } } });
  const res = mockRes();
  await draftReview({ body: { restaurantId: r._id.toString(), overallRating: 4 } }, res, (e) => { throw e; });
  assert.equal(res.statusCode, 403);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/controllers/draftReview.test.js`
Expected: FAIL — `brain.reviewDraft` and `draftReview` don't exist.

- [ ] **Step 3a: Add the brainClient method**

In `server/src/services/brainClient.js`, inside the exported `brain` object (next to `reviewResponse`), add:

```js
  reviewDraft: (data) => post('/brain/review-draft', data, BRAIN_REVIEW_TIMEOUT_MS),
```

- [ ] **Step 3b: Add the controller**

In `server/src/controllers/public.controller.js` add (ensure `import { hasPlanFeature } from '../config/plans.js';` exists; `Restaurant` + `brain` may already be imported — add if missing: `import { brain } from '../services/brainClient.js';`):

```js
export async function draftReview(req, res, next) {
  try {
    const { restaurantId, overallRating, tags, words, lang, dishNames } = req.body;
    if (!restaurantId) return res.status(400).json({ error: 'restaurantId required' });
    const restaurant = await Restaurant.findById(restaurantId).select('plan settings').lean();
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });
    if (!hasPlanFeature(restaurant, 'loyaltyProgram')) return res.status(403).json({ error: 'Not available' });

    const result = await brain.reviewDraft({
      restaurant_id: restaurantId,
      overall_rating: Math.floor(Number(overallRating) || 5),
      tags: Array.isArray(tags) ? tags.slice(0, 12).map((t) => String(t).slice(0, 40)) : [],
      words: words ? String(words).slice(0, 400) : '',
      dish_names: Array.isArray(dishNames) ? dishNames.slice(0, 6).map((d) => String(d).slice(0, 60)) : [],
      lang: ['auto', 'en', 'hinglish'].includes(lang) ? lang : 'auto',
    });
    if (!result) return res.status(503).json({ error: 'Draft service unavailable' });
    res.json(result);
  } catch (err) { next(err); }
}
```

- [ ] **Step 3c: Add the route + rate limiter**

In `server/src/routes/public.routes.js`, near the top add (reuse `express-rate-limit`, already a dependency used elsewhere):

```js
import rateLimit from 'express-rate-limit';
const draftLimiter = rateLimit({ windowMs: 60_000, max: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many draft requests, slow down' } });
```

Then add (after the `/reviews` routes):

```js
router.post('/reviews/draft', draftLimiter, publicController.draftReview);
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/controllers/draftReview.test.js`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/brainClient.js server/src/controllers/public.controller.js server/src/routes/public.routes.js server/src/controllers/draftReview.test.js
git commit -m "feat(reviews): public AI review-draft proxy (rate-limited, plan-gated)"
```

---

### Task 9: Owner UI — review reward in Loyalty settings

**Files:**
- Modify: `client/src/components/owner/LoyaltySettings.jsx`
- Test: `client/src/components/owner/__tests__/loyaltyReviewPoints.test.jsx` (Create)

**Interfaces:**
- Consumes: the same settings save shape the component already uses (`settings.loyalty`).
- Produces: a `reviewPoints` number input whose value rides in `settings.loyalty.reviewPoints` on save.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/owner/__tests__/loyaltyReviewPoints.test.jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import LoyaltySettings from '../LoyaltySettings.jsx';

describe('LoyaltySettings review reward', () => {
  it('renders a review points input bound to loyalty.reviewPoints', () => {
    render(<LoyaltySettings value={{ enabled: true, earnPointsPer100: 10, redeemValuePerPoint: 1, minRedeemPoints: 50, reviewPoints: 25 }} onChange={() => {}} />);
    const input = screen.getByLabelText(/points per (approved )?review/i);
    expect(input).toBeTruthy();
    expect(Number(input.value)).toBe(25);
  });
});
```

> Adapt props (`value`/`onChange`) to the component's actual prop contract — open `LoyaltySettings.jsx` first and mirror its existing field wiring (it already renders `earnPointsPer100` etc.).

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/components/owner/__tests__/loyaltyReviewPoints.test.jsx`
Expected: FAIL — no review-points input.

- [ ] **Step 3: Add the field**

In `client/src/components/owner/LoyaltySettings.jsx`, mirror the existing `earnPointsPer100` field block. Add a new field (match the file's existing markup/handlers — example shape):

```jsx
<label className="block">
  <span className="text-sm font-medium text-gray-700">Points per approved review</span>
  <input
    type="number" min="0" step="1"
    aria-label="Points per approved review"
    className="mt-1 w-full rounded-lg border px-3 py-2"
    value={value.reviewPoints ?? 0}
    onChange={(e) => onChange({ ...value, reviewPoints: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
  />
  <span className="mt-1 block text-xs text-gray-500">
    Awarded once the review is approved. Example: 25 points per review; with 100 points = ₹10 off, five reviews earn ₹12.50.
  </span>
</label>
```

- [ ] **Step 4: Run test to verify it passes + commit**

Run: `cd client && npx vitest run src/components/owner/__tests__/loyaltyReviewPoints.test.jsx`
Expected: PASS.

```bash
git add client/src/components/owner/LoyaltySettings.jsx client/src/components/owner/__tests__/loyaltyReviewPoints.test.jsx
git commit -m "feat(client): review reward points in Loyalty settings"
```

---

### Task 10: Owner UI + server — Reviews settings (Google link + QR enable + QR download)

**Files:**
- Create: `client/src/components/owner/ReviewQrSettings.jsx`
- Modify: a Reviews/Settings host page to render `<ReviewQrSettings />` (e.g. `client/src/pages/owner/ReviewsPage.jsx` or the Settings page — match where Loyalty settings render).
- Modify: `server/src/services/qr.service.js` (add `getReviewUrl` + `generateReviewQRPng`)
- Modify: `server/src/controllers/restaurant.controller.js` (add `getReviewQr`)
- Modify: `server/src/routes/restaurant.routes.js` (add `GET /me/review-qr`)
- Test: `server/src/services/reviewQrUrl.test.js` (Create)

**Interfaces:**
- Produces: `getReviewUrl(restaurantId, slug) -> string` (`${pwaBase}/r/${restaurantId}/review`); `generateReviewQRPng(restaurantId, slug, size) -> Buffer`; `GET /restaurants/me/review-qr` → image/png (owner). Client component edits `settings.reviews.googleReviewUrl` + `qrEnabled` and links the QR download.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/reviewQrUrl.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getReviewUrl } from './qr.service.js';

test('review URL points at the standalone review route', () => {
  const url = getReviewUrl('507f1f77bcf86cd799439011', null);
  assert.match(url, /\/r\/507f1f77bcf86cd799439011\/review$/);
  assert.match(url, /^https?:\/\//);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/reviewQrUrl.test.js`
Expected: FAIL — `getReviewUrl` not exported.

- [ ] **Step 3a: Add the qr.service helpers**

In `server/src/services/qr.service.js` (it already imports `QRCode` and has `getPwaBaseUrl(slug)`), add:

```js
export function getReviewUrl(restaurantId, slug = null) {
  return `${getPwaBaseUrl(slug)}/r/${restaurantId}/review`;
}

export async function generateReviewQRPng(restaurantId, slug = null, size = 'medium') {
  const px = size === 'large' ? 600 : size === 'small' ? 240 : 400;
  const url = getReviewUrl(restaurantId, slug);
  return QRCode.toBuffer(url, { width: px, margin: 2, type: 'png' });
}
```

- [ ] **Step 3b: Add the owner controller + route**

In `server/src/controllers/restaurant.controller.js` add (mirror the existing delivery-QR handler if present):

```js
import { generateReviewQRPng } from '../services/qr.service.js';

export async function getReviewQr(req, res, next) {
  try {
    const restaurant = await Restaurant.findById(req.user.restaurantId).select('slug').lean();
    const png = await generateReviewQRPng(req.user.restaurantId, restaurant?.slug || null, req.query.size);
    res.setHeader('Content-Type', 'image/png');
    res.send(png);
  } catch (err) { next(err); }
}
```

In `server/src/routes/restaurant.routes.js` add (with the other `/me/*` owner routes):

```js
router.get('/me/review-qr', requireOwner, requireActivePlan, restaurantController.getReviewQr);
```

- [ ] **Step 3c: Build the client component**

`client/src/components/owner/ReviewQrSettings.jsx` — a Google-link input + QR enable toggle + a "Download review QR" link (`<a href="{API}/restaurants/me/review-qr" download>`), saving via the existing settings PATCH helper. NO emoji (inline SVG for any icon). Mirror how `LoyaltySettings` reads/writes `settings`. Gate the whole card behind `hasPlanFeature(restaurant, 'loyaltyProgram')` with an upgrade hint when off. Render it on the host page next to Loyalty settings.

```jsx
import { useState } from 'react';

export default function ReviewQrSettings({ value = {}, onChange, apiBase, hasLoyalty }) {
  const [v, setV] = useState({ qrEnabled: false, googleReviewUrl: '', ...value });
  const update = (patch) => { const next = { ...v, ...patch }; setV(next); onChange?.(next); };
  if (!hasLoyalty) return <div className="rounded-lg border p-4 text-sm text-gray-500">Review rewards are available on Growth and above.</div>;
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <h3 className="font-semibold">Review QR & Google</h3>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={!!v.qrEnabled} onChange={(e) => update({ qrEnabled: e.target.checked })} />
        <span className="text-sm">Enable the standalone review QR</span>
      </label>
      <label className="block">
        <span className="text-sm font-medium text-gray-700">Your Google review link</span>
        <input type="url" placeholder="https://g.page/r/..." aria-label="Google review link"
          className="mt-1 w-full rounded-lg border px-3 py-2"
          value={v.googleReviewUrl || ''} onChange={(e) => update({ googleReviewUrl: e.target.value })} />
        <span className="mt-1 block text-xs text-gray-500">Customers are offered a one-tap “post on Google too” after reviewing.</span>
      </label>
      {v.qrEnabled && (
        <a className="inline-block rounded-lg border px-3 py-2 text-sm font-medium" href={`${apiBase}/restaurants/me/review-qr?size=large`} target="_blank" rel="noreferrer">
          Download review QR
        </a>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run test to verify it passes + commit**

Run: `cd server && node --test src/services/reviewQrUrl.test.js`
Expected: PASS.

```bash
git add server/src/services/qr.service.js server/src/services/reviewQrUrl.test.js server/src/controllers/restaurant.controller.js server/src/routes/restaurant.routes.js client/src/components/owner/ReviewQrSettings.jsx client/src/pages/owner/ReviewsPage.jsx
git commit -m "feat(reviews): owner Google-link + review-QR settings and download"
```

---

### Task 11: Owner UI — moderation list badges

**Files:**
- Modify: the reviews moderation list component (e.g. `client/src/pages/owner/ReviewsPage.jsx`)
- Test: `client/src/pages/owner/__tests__/reviewsBadges.test.jsx` (Create)

**Interfaces:**
- Consumes: review objects from `GET /restaurants/:rid/reviews` now carrying `source`, `draftedByAI`, `loyalty.eligible`, `loyalty.awarded`, `overallRating`.
- Produces: a "QR" badge for `source==='qr'`, an "AI-drafted" badge for `draftedByAI`, and a "+N pts on approve" hint when `loyalty.eligible && !loyalty.awarded`.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/pages/owner/__tests__/reviewsBadges.test.jsx
import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import ReviewRow from '../ReviewRow.jsx'; // extract a row component if the page renders inline

describe('review row badges', () => {
  it('shows QR, AI, and points-pending hints', () => {
    render(<ReviewRow review={{ source: 'qr', draftedByAI: true, overallRating: 5, comment: 'great', status: 'pending', loyalty: { eligible: true, awarded: false, points: 30 } }} />);
    expect(screen.getByText(/QR/i)).toBeTruthy();
    expect(screen.getByText(/AI/i)).toBeTruthy();
    expect(screen.getByText(/30 pts/i)).toBeTruthy();
  });
});
```

> If the page renders rows inline, first extract a small `ReviewRow.jsx` (pure, props-only) and render it from the page — this keeps the row independently testable.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd client && npx vitest run src/pages/owner/__tests__/reviewsBadges.test.jsx`
Expected: FAIL — `ReviewRow` / badges missing.

- [ ] **Step 3: Implement `ReviewRow` badges**

Render small badge spans (NO emoji — text + inline SVG only):

```jsx
{review.source === 'qr' && <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs">QR</span>}
{review.draftedByAI && <span className="rounded bg-violet-100 px-1.5 py-0.5 text-xs text-violet-700">AI-drafted</span>}
{review.loyalty?.eligible && !review.loyalty?.awarded && (
  <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-700">+{review.loyalty.points} pts on approve</span>
)}
{review.loyalty?.awarded && <span className="rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-700">+{review.loyalty.points} pts awarded</span>}
```

- [ ] **Step 4: Run test to verify it passes + commit**

Run: `cd client && npx vitest run src/pages/owner/__tests__/reviewsBadges.test.jsx`
Expected: PASS.

```bash
git add client/src/pages/owner/ReviewRow.jsx client/src/pages/owner/ReviewsPage.jsx client/src/pages/owner/__tests__/reviewsBadges.test.jsx
git commit -m "feat(client): review moderation badges (QR / AI / points)"
```

---

### Task 12: Customer PWA — API helpers

**Files:**
- Modify: `customer-pwa/src/api.js`
- Test: `customer-pwa/src/__tests__/reviewApi.test.js` (Create)

**Interfaces:**
- Produces: `draftReview(payload) -> Promise<{draft,lang}>` → `POST /public/reviews/draft`; `submitStandaloneReview(payload) -> Promise<Review>` (posts `source:'qr'`); `markReviewGoogleShared(reviewId) -> Promise<{ok}>`. (`submitReview` already exists.)

- [ ] **Step 1: Write the failing test**

```js
// customer-pwa/src/__tests__/reviewApi.test.js
import { describe, it, expect, vi } from 'vitest';
import { api, draftReview, submitStandaloneReview, markReviewGoogleShared } from '../api.js';

describe('review api helpers', () => {
  it('draftReview posts to /public/reviews/draft', async () => {
    const spy = vi.spyOn(api, 'post').mockResolvedValue({ data: { draft: 'x', lang: 'en' } });
    const out = await draftReview({ restaurantId: 'r1', overallRating: 5 });
    expect(spy).toHaveBeenCalledWith('/public/reviews/draft', { restaurantId: 'r1', overallRating: 5 });
    expect(out.draft).toBe('x');
  });
  it('submitStandaloneReview sends source qr', async () => {
    const spy = vi.spyOn(api, 'post').mockResolvedValue({ data: { _id: 'rev1' } });
    await submitStandaloneReview({ restaurantId: 'r1', overallRating: 4 });
    expect(spy).toHaveBeenCalledWith('/public/reviews', { source: 'qr', restaurantId: 'r1', overallRating: 4 });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd customer-pwa && npx vitest run src/__tests__/reviewApi.test.js`
Expected: FAIL — helpers not exported.

- [ ] **Step 3: Add the helpers**

In `customer-pwa/src/api.js`, after the existing `submitReview`:

```js
export function draftReview(payload) {
  return api.post('/public/reviews/draft', payload).then((r) => r.data);
}
export function submitStandaloneReview(payload) {
  return api.post('/public/reviews', { source: 'qr', ...payload }).then((r) => r.data);
}
export function markReviewGoogleShared(reviewId) {
  return api.post(`/public/reviews/${reviewId}/google-shared`).then((r) => r.data);
}
```

- [ ] **Step 4: Run test to verify it passes + commit**

Run: `cd customer-pwa && npx vitest run src/__tests__/reviewApi.test.js`
Expected: PASS.

```bash
git add customer-pwa/src/api.js customer-pwa/src/__tests__/reviewApi.test.js
git commit -m "feat(pwa): review draft + standalone submit + google-shared api helpers"
```

---

### Task 13: Customer PWA — standalone review page + route + Google funnel

**Files:**
- Create: `customer-pwa/src/pages/StandaloneReview.jsx`
- Modify: `customer-pwa/src/App.jsx` (add the route)
- Test: `customer-pwa/src/__tests__/standaloneReview.test.jsx` (Create)

**Interfaces:**
- Consumes: `draftReview`, `submitStandaloneReview`, `markReviewGoogleShared` (Task 12); `getRestaurantManifest` (existing — to read `settings.reviews.googleReviewUrl` for the funnel; if the manifest doesn't expose it, add `googleReviewUrl` to the public manifest payload as a sub-step).
- Produces: route `/r/:restaurantId/review` rendering the rate → chips → "write it for me" → phone → submit → success-with-Google-funnel flow.

- [ ] **Step 1: Write the failing test**

```jsx
// customer-pwa/src/__tests__/standaloneReview.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';
import * as apiMod from '../api.js';
import StandaloneReview from '../pages/StandaloneReview.jsx';

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/r/:restaurantId/review" element={<StandaloneReview />} /></Routes>
    </MemoryRouter>
  );
}

describe('StandaloneReview', () => {
  it('drafts text then submits and shows success', async () => {
    vi.spyOn(apiMod, 'getRestaurantManifest').mockResolvedValue({ name: 'Cafe', settings: { reviews: { googleReviewUrl: 'https://g.page/r/abc' } } });
    vi.spyOn(apiMod, 'draftReview').mockResolvedValue({ draft: 'Loved the biryani.', lang: 'en' });
    vi.spyOn(apiMod, 'submitStandaloneReview').mockResolvedValue({ _id: 'rev1', loyalty: { eligible: true, points: 30 } });
    renderAt('/r/r1/review');
    fireEvent.click(await screen.findByLabelText(/rate 5/i));
    fireEvent.click(screen.getByRole('button', { name: /write it for me/i }));
    await waitFor(() => expect(screen.getByDisplayValue(/loved the biryani/i)).toBeTruthy());
    fireEvent.change(screen.getByLabelText(/phone/i), { target: { value: '9876500000' } });
    fireEvent.click(screen.getByRole('button', { name: /submit/i }));
    await waitFor(() => expect(screen.getByText(/post on google/i)).toBeTruthy());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd customer-pwa && npx vitest run src/__tests__/standaloneReview.test.jsx`
Expected: FAIL — page/route missing.

- [ ] **Step 3a: Build the page**

`customer-pwa/src/pages/StandaloneReview.jsx` — a single-screen flow. Default chips: positive `['Tasty','Value for money','Fast service','Great ambience','Will return']`; on rating ≤ 2 also show `['Slow service','Food was cold','Too pricey']`. NO emoji; stars are inline SVG buttons with `aria-label="Rate N"`. Steps: stars → chips → optional words textarea → "Write it for me" (calls `draftReview`, fills an editable textarea labelled with `lang`) → name + phone → Submit (`submitStandaloneReview`) → success screen showing "N points pending approval" (from the response `loyalty`) and, when a `googleReviewUrl` exists, a **"Post on Google too"** button that copies the comment to clipboard (`navigator.clipboard.writeText`), opens the URL in a new tab (`window.open`), and calls `markReviewGoogleShared(reviewId)`. Brain-down: the draft button surfaces a small "couldn't draft — type it yourself" note and the textarea stays editable.

```jsx
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { getRestaurantManifest, draftReview, submitStandaloneReview, markReviewGoogleShared } from '../api.js';

const POS_CHIPS = ['Tasty', 'Value for money', 'Fast service', 'Great ambience', 'Will return'];
const NEG_CHIPS = ['Slow service', 'Food was cold', 'Too pricey'];

export default function StandaloneReview() {
  const { restaurantId } = useParams();
  const [manifest, setManifest] = useState(null);
  const [rating, setRating] = useState(0);
  const [tags, setTags] = useState([]);
  const [words, setWords] = useState('');
  const [comment, setComment] = useState('');
  const [lang, setLang] = useState('en');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [draftErr, setDraftErr] = useState('');
  const [submitted, setSubmitted] = useState(null);

  useEffect(() => { getRestaurantManifest(restaurantId).then(setManifest).catch(() => {}); }, [restaurantId]);

  const toggleTag = (t) => setTags((cur) => cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]);

  async function handleDraft() {
    setDrafting(true); setDraftErr('');
    try {
      const { draft, lang: l } = await draftReview({ restaurantId, overallRating: rating || 5, tags, words });
      setComment(draft); setLang(l);
    } catch { setDraftErr("Couldn't draft right now — type it yourself below."); }
    finally { setDrafting(false); }
  }

  async function handleSubmit() {
    const rev = await submitStandaloneReview({ restaurantId, overallRating: rating, tags, comment, words, draftedByAI: !!comment && !draftErr, customerName: name, customerPhone: phone });
    setSubmitted(rev);
  }

  async function postToGoogle() {
    const url = manifest?.settings?.reviews?.googleReviewUrl;
    if (!url) return;
    try { await navigator.clipboard.writeText(comment || ''); } catch { /* ignore */ }
    if (submitted?._id) markReviewGoogleShared(submitted._id).catch(() => {});
    window.open(url, '_blank', 'noopener');
  }

  const chips = rating && rating <= 2 ? [...POS_CHIPS, ...NEG_CHIPS] : POS_CHIPS;
  const googleUrl = manifest?.settings?.reviews?.googleReviewUrl;

  if (submitted) {
    return (
      <div className="mx-auto max-w-md p-6 text-center">
        <h1 className="text-xl font-semibold">Review submitted!</h1>
        {submitted.loyalty?.eligible
          ? <p className="mt-2 text-sm text-gray-600">{submitted.loyalty.points} points pending — they’ll be added once the restaurant approves your review.</p>
          : <p className="mt-2 text-sm text-gray-600">Thanks for the feedback.</p>}
        {googleUrl && (
          <button onClick={postToGoogle} className="mt-5 w-full rounded-lg bg-black px-4 py-3 font-medium text-white">
            Post on Google too
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md space-y-4 p-6">
      <h1 className="text-xl font-semibold">{manifest?.name ? `Review ${manifest.name}` : 'Leave a review'}</h1>
      <div className="flex gap-1" role="group" aria-label="Overall rating">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} aria-label={`Rate ${n}`} onClick={() => setRating(n)} className="p-1">
            <svg width="32" height="32" viewBox="0 0 24 24" fill={n <= rating ? '#f59e0b' : 'none'} stroke="#f59e0b" strokeWidth="1.5">
              <path d="M12 2l2.9 6.3 6.9.7-5.1 4.6 1.4 6.8L12 17.8 5.9 20.4l1.4-6.8L2.2 9l6.9-.7z" />
            </svg>
          </button>
        ))}
      </div>
      {rating > 0 && (
        <>
          <div className="flex flex-wrap gap-2">
            {chips.map((t) => (
              <button key={t} onClick={() => toggleTag(t)} className={`rounded-full border px-3 py-1 text-sm ${tags.includes(t) ? 'bg-black text-white' : ''}`}>{t}</button>
            ))}
          </div>
          <textarea aria-label="A few words" placeholder="Say it however you like (Hinglish is fine)" value={words} onChange={(e) => setWords(e.target.value)} className="w-full rounded-lg border p-3" rows={2} />
          <button onClick={handleDraft} disabled={drafting} className="rounded-lg border px-3 py-2 text-sm font-medium">{drafting ? 'Writing…' : 'Write it for me'}</button>
          {draftErr && <p className="text-xs text-red-600">{draftErr}</p>}
          <textarea aria-label="Your review" value={comment} onChange={(e) => setComment(e.target.value)} className="w-full rounded-lg border p-3" rows={4} placeholder="Your review" />
          <input aria-label="Name" placeholder="Name (optional)" value={name} onChange={(e) => setName(e.target.value)} className="w-full rounded-lg border p-3" />
          <input aria-label="Phone" placeholder="Phone (to earn points)" value={phone} onChange={(e) => setPhone(e.target.value)} className="w-full rounded-lg border p-3" />
          <button onClick={handleSubmit} disabled={!rating} className="w-full rounded-lg bg-black px-4 py-3 font-medium text-white">Submit review</button>
        </>
      )}
    </div>
  );
}
```

- [ ] **Step 3b: Add the route**

In `customer-pwa/src/App.jsx`, alongside the other top-level `/r/:restaurantId/...` routes (near line 81), add:

```jsx
<Route path="/r/:restaurantId/review" element={<StandaloneReview />} />
```

Import it at the top: `import StandaloneReview from './pages/StandaloneReview.jsx';` (lazy-load if the file follows the lazy pattern of its neighbours).

- [ ] **Step 3c (if needed): expose `googleReviewUrl` in the public manifest**

If `getRestaurantManifest` / `getPublicMenu`'s manifest doesn't already include `settings.reviews`, add `reviews: { googleReviewUrl }` to the manifest payload in `public.controller.js` (`getRestaurantManifest`). Only the URL — never anything secret.

- [ ] **Step 4: Run test to verify it passes + commit**

Run: `cd customer-pwa && npx vitest run src/__tests__/standaloneReview.test.jsx`
Expected: PASS.

```bash
git add customer-pwa/src/pages/StandaloneReview.jsx customer-pwa/src/App.jsx customer-pwa/src/__tests__/standaloneReview.test.jsx server/src/controllers/public.controller.js
git commit -m "feat(pwa): standalone review page (AI draft + points + Google funnel)"
```

---

### Task 14: Customer PWA — AI draft + Google funnel on the after-order review

**Files:**
- Modify: `customer-pwa/src/components/menu/OrderConfirmation.jsx`
- Test: `customer-pwa/src/components/menu/__tests__/orderConfirmationDraft.test.jsx` (Create)

**Interfaces:**
- Consumes: `draftReview`, `markReviewGoogleShared` (Task 12); the existing `submitReview` (order-tied). The manifest's `googleReviewUrl`.
- Produces: a "Write it for me" button that drafts a `comment` from the dish stars + tags (passing `orderId` so the brain can name dishes via `dishNames`), points messaging, and the Google funnel on the post-submit confirmation state.

- [ ] **Step 1: Write the failing test**

```jsx
// customer-pwa/src/components/menu/__tests__/orderConfirmationDraft.test.jsx
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import * as apiMod from '../../../api.js';
import OrderConfirmation from '../OrderConfirmation.jsx';

describe('OrderConfirmation AI draft', () => {
  it('drafts an overall comment from dish ratings', async () => {
    vi.spyOn(apiMod, 'draftReview').mockResolvedValue({ draft: 'Great meal, fast service.', lang: 'en' });
    // Render with the minimal props the component needs to show its review form (mirror existing usage).
    render(<OrderConfirmation order={{ _id: 'o1', restaurantId: 'r1', status: 'served', items: [{ menuItemName: 'Biryani' }] }} />);
    fireEvent.click(await screen.findByRole('button', { name: /write it for me/i }));
    await waitFor(() => expect(screen.getByDisplayValue(/great meal/i)).toBeTruthy());
  });
});
```

> Open `OrderConfirmation.jsx` and mirror the prop/state names it already uses for the review form before finalizing this test's props.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd customer-pwa && npx vitest run src/components/menu/__tests__/orderConfirmationDraft.test.jsx`
Expected: FAIL — no draft button.

- [ ] **Step 3: Wire draft + funnel into the existing form**

In `OrderConfirmation.jsx`: add a `comment` state for the overall review body and a "Write it for me" button that calls `draftReview({ restaurantId, overallRating: <avg of dish stars rounded>, tags: <any chips>, words: '', dishNames: order.items.map(i => i.menuItemName) })` and fills the comment box. Include the `comment` in the existing `submitReview` payload. After submit, if the manifest has `googleReviewUrl`, show the same "Post on Google too" button (copy `comment` + open URL + `markReviewGoogleShared`). Show "earn N points once approved" when loyalty is enabled (read from the manifest/order context). NO emoji.

- [ ] **Step 4: Run test to verify it passes + commit**

Run: `cd customer-pwa && npx vitest run src/components/menu/__tests__/orderConfirmationDraft.test.jsx`
Expected: PASS.

```bash
git add customer-pwa/src/components/menu/OrderConfirmation.jsx customer-pwa/src/components/menu/__tests__/orderConfirmationDraft.test.jsx
git commit -m "feat(pwa): AI draft + Google funnel on after-order review"
```

---

### Task 15: Full-suite verification + docs

**Files:**
- Modify: `CLAUDE.md` (one line under the reviews/loyalty area noting the new earn source + review QR)

- [ ] **Step 1: Run the server suite**

Run: `cd server && node --test src/**/*.test.js`
Expected: PASS, no regressions in loyalty/settle/customers/reviews suites.

- [ ] **Step 2: Run the client + pwa suites**

Run: `cd client && npx vitest run` then `cd customer-pwa && npx vitest run`
Expected: PASS.

- [ ] **Step 3: Run the brain tests**

Run: `cd sling-agentic-module && pytest tests/test_review_drafter.py -v`
Expected: PASS.

- [ ] **Step 4: Build the front-ends**

Run: `cd client && npm run build` then `cd customer-pwa && npm run build`
Expected: both builds succeed.

- [ ] **Step 5: Document + commit**

Add one line to `CLAUDE.md` near the reviews/loyalty description: reviews now have a standalone QR (`/r/:rid/review`), AI drafting (`POST /public/reviews/draft` → brain `review_drafter`), a compliant Google deep-link funnel, and a `review` earn source feeding the existing loyalty program (flat `settings.loyalty.reviewPoints`, credited on approval, 7-day per-phone cap).

```bash
git add CLAUDE.md
git commit -m "docs: review loyalty points + AI drafting + Google funnel"
```

---

## Self-Review (completed during authoring)

- **Spec coverage:** A1→Tasks 2; A2/A3→Task 3; A4→Task 1; B1/B2→Task 7; B3→Task 8; C1→Task 4; C2→Task 5; C3→Task 6; D1→Task 9; D2→Task 10; D3→Task 11; E→Tasks 12-13; F→Task 14; G→Task 5; H (gating/defaults)→enforced in Tasks 3/4/8/10; I (testing)→every task + Task 15; Phase 2 items intentionally excluded.
- **Placeholder scan:** No TBD/TODO. Two tasks (9, 11, 14) explicitly say "mirror the existing component's prop wiring" because the exact JSX contract must be read from the file at execution time — the code shown is the concrete shape to adapt, not a placeholder.
- **Type consistency:** `creditReviewPoints({ restaurant, review, customer, performedBy })` and `hasRecentReviewEarn(restaurantId, customerId)` used identically in Tasks 4/5/6. `brain.reviewDraft` ↔ `/brain/review-draft` ↔ `draft_review` parameter names (`overall_rating`, `tags`, `words`, `dish_names`, `lang`) consistent across Tasks 7/8. PWA helpers `draftReview`/`submitStandaloneReview`/`markReviewGoogleShared` consistent across Tasks 12/13/14.
- **Open decisions from spec §K** resolved here: chip set fixed (POS_CHIPS/NEG_CHIPS in Task 13); Reviews settings live on the Reviews page (Task 10); draft rate-limit = 10/min/IP (Task 8); `overallRating` stored on order reviews is derived (rounded dish-star average, Task 14).
