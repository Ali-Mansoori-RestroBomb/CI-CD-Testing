# Marketing Kit — Plan 1: Customer-Facing Core — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the `marketing` plan tier plus the entire customer-facing Marketing Kit: AI Google-review engine with anti-spam layer, browse-only QR menu with Today's Special, Instagram-follow instant reward voucher, and customer capture — so a scanned T-stand/triangle QR works end-to-end.

**Architecture:** New public routes under `/api/v1/public` (existing `publicLimiter` + `validateObjectId` patterns), three new Mongoose models, one AI service calling Claude Haiku via the existing `claudeClient.js`/`claudeBudget.js` pattern, and two new lazy-loaded pages in `customer-pwa` (`/rev/:restaurantId`, `/menu/:restaurantId`). Owner dashboard, superadmin wizard, Places refresh, weekly report are Plans 2–3.

**Tech Stack:** Node/Express/Mongoose (ES modules), `@anthropic-ai/sdk` (Haiku via `AI_MODELS.fast`), React + Vite + Tailwind (customer-pwa), `node --test` + `mongodb-memory-server` + `supertest`.

**Spec:** `docs/superpowers/specs/2026-07-15-marketing-kit-design.md`

## Global Constraints

- Server is ES modules (`"type": "module"`); use `import`/`export`.
- API error shape is `{ error: 'message' }`; controllers are `export async function fn(req, res, next)` with `try { ... } catch (err) { next(err); }`.
- UI must use real icons (inline `<svg>`), NEVER emoji characters. (Generated review *text* may contain emoji when the variance seed allows — that rule is about UI chrome only.)
- Compliance (from spec, non-negotiable): the Google option is offered to every reviewer when under the daily target (no review gating); rewards attach to scan/follow, never to posting a Google review; generated text never mentions discounts/offers/being asked to review.
- No SEO stuffing in prompts: dish names woven naturally; NEVER "best <dish> in <area>" phrasing.
- Server tests on this Mac need `MONGOMS_ARCH=arm64` (x64 node under Rosetta): `cd server && MONGOMS_ARCH=arm64 node --test <file>`.
- Do NOT push to origin. Commit locally only.
- New plan-feature keys MUST be added to `ALL_FALSE` in `server/src/config/plans.js` (the featureOverrides whitelist is derived from it).

---

### Task 1: `marketing` plan tier + `marketingKit` feature key

**Files:**
- Modify: `server/src/config/plans.js`
- Modify: `server/src/services/claudeBudget.js`
- Test: `server/src/config/plans.marketing.test.js`

**Interfaces:**
- Produces: `PLAN_FEATURES.marketing` tier; feature key `marketingKit` (true for marketing/starter/growth/pro/enterprise, false for custom); `PLAN_PRICES_INR.marketing = { monthly: null, yearly: 1500 }`; `DAILY_BUDGET.marketing = 250` in claudeBudget.
- Consumes: existing `getPlanFeatures` / `hasPlanFeature` (unchanged).

- [ ] **Step 1: Write the failing test**

Create `server/src/config/plans.marketing.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PLAN_FEATURES, getPlanFeatures, hasPlanFeature, PLAN_PRICES_INR } from './plans.js';

describe('marketing tier', () => {
  test('marketing tier exists and has ONLY marketingKit enabled', () => {
    const m = PLAN_FEATURES.marketing;
    assert.ok(m, 'marketing tier missing');
    assert.equal(m.marketingKit, true);
    assert.equal(m.tableLimit, 0);
    // every other boolean feature must be false
    for (const [key, val] of Object.entries(m)) {
      if (key === 'marketingKit' || key === 'tableLimit' || key === 'orderLimit') continue;
      assert.equal(val, false, `${key} should be false on marketing tier`);
    }
  });

  test('marketingKit is bundled into all paid tiers', () => {
    for (const tier of ['starter', 'growth', 'pro', 'enterprise']) {
      assert.equal(PLAN_FEATURES[tier].marketingKit, true, `${tier} should include marketingKit`);
    }
  });

  test('hasPlanFeature works for a marketing-tier restaurant', () => {
    const restaurant = { plan: { tier: 'marketing' } };
    assert.equal(hasPlanFeature(restaurant, 'marketingKit'), true);
    assert.equal(hasPlanFeature(restaurant, 'fastPos'), false);
  });

  test('marketingKit is overridable via featureOverrides (whitelist check)', () => {
    const restaurant = { plan: { tier: 'custom', featureOverrides: { marketingKit: true } } };
    assert.equal(getPlanFeatures(restaurant).marketingKit, true);
  });

  test('marketing yearly price present', () => {
    assert.equal(PLAN_PRICES_INR.marketing.yearly, 1500);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/config/plans.marketing.test.js`
Expected: FAIL — `marketing tier missing` and `marketingKit should be...` assertions.

- [ ] **Step 3: Implement in `server/src/config/plans.js`**

3a. Add to the END of the `ALL_FALSE` object (after `offlineMode: false,`):

```js
  marketingKit: false,
```

3b. Add a `marketing` tier entry to `PLAN_FEATURES` (after the `custom` entry, before the closing `};` of `PLAN_FEATURES`):

```js
  marketing: {
    ...ALL_FALSE,
    tableLimit: 0,
    orderLimit: null,
    marketingKit: true,
  },
```

3c. `starter` and `custom` spread `...ALL_FALSE`, so they auto-pick up `marketingKit: false`. Enable it on the paid tiers: add `marketingKit: true,` inside the `starter` override block, and inside each of the `growth`, `pro`, and `enterprise` blocks (these three list every key explicitly and do NOT spread `ALL_FALSE` — add the line to each). Leave `custom` as false (superadmin can flip via featureOverrides).

3d. Add to `PLAN_PRICES_INR`:

```js
  marketing: { monthly: null, yearly: 1500 },
```

- [ ] **Step 4: Add marketing budget in `server/src/services/claudeBudget.js`**

Change the `DAILY_BUDGET` constant to include marketing (used later by review generation — one budget unit per HTTP generate request):

```js
const DAILY_BUDGET = { marketing: 250, growth: 50, pro: 200, enterprise: 1000 };
```

Note: `marketing: 250` is intentionally higher than growth — this counter caps the public review-generation endpoint (spec: ~200 generations/day + headroom), not owner-initiated AI.

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd server && node --test src/config/plans.marketing.test.js`
Expected: PASS (5 tests).

Also run the existing plans test to catch regressions: `cd server && node --test src/config/plans.pnl.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/config/plans.js server/src/config/plans.marketing.test.js server/src/services/claudeBudget.js
git commit -m "feat(marketing-kit): add marketing plan tier + marketingKit feature key"
```

---

### Task 2: `Restaurant.settings.marketing` subdocument

**Files:**
- Modify: `server/src/models/Restaurant.js`
- Test: `server/src/models/restaurantMarketingSettings.test.js`

**Interfaces:**
- Produces: `restaurant.settings.marketing` with fields `googleReviewUrl: String`, `googlePlaceId: String`, `instagramHandle: String`, `followRewardEnabled: Boolean (default true)`, `followRewardText: String (default '')`, `dailyGoogleTarget: Number (default 8)`, `reviewDailyCap: Number (default 200)`, `todaySpecial: { text: String, updatedAt: Date }`, `finderRestaurantId: ObjectId ref FinderRestaurant`.

- [ ] **Step 1: Write the failing test**

Create `server/src/models/restaurantMarketingSettings.test.js`:

```js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Restaurant.settings.marketing', () => {
  let mongoServer; let Restaurant;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('./Restaurant.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('defaults: followRewardEnabled true, dailyGoogleTarget 8, reviewDailyCap 200', async () => {
    const r = await Restaurant.create({
      name: 'Marketing Test Cafe',
      owner: { name: 'O', email: 'mk-settings@test.com', phone: '9999999999', passwordHash: 'x' },
      plan: { tier: 'marketing' },
    });
    assert.equal(r.settings.marketing.followRewardEnabled, true);
    assert.equal(r.settings.marketing.dailyGoogleTarget, 8);
    assert.equal(r.settings.marketing.reviewDailyCap, 200);
  });

  test('stores google + instagram + special fields', async () => {
    const r = await Restaurant.create({
      name: 'Marketing Test Cafe 2',
      owner: { name: 'O', email: 'mk-settings2@test.com', phone: '9999999998', passwordHash: 'x' },
      plan: { tier: 'marketing' },
      settings: {
        marketing: {
          googleReviewUrl: 'https://g.page/r/abc/review',
          googlePlaceId: 'ChIJtest',
          instagramHandle: 'testcafe',
          followRewardText: 'Free cookie at the counter',
          todaySpecial: { text: 'Adrak chai + bun maska @ 99', updatedAt: new Date() },
        },
      },
    });
    assert.equal(r.settings.marketing.googleReviewUrl, 'https://g.page/r/abc/review');
    assert.equal(r.settings.marketing.instagramHandle, 'testcafe');
    assert.equal(r.settings.marketing.todaySpecial.text, 'Adrak chai + bun maska @ 99');
  });
});
```

Note: if `Restaurant.create` fails validation for other required fields, add the minimal missing fields to the test fixtures (check the error message) — keep the fixture minimal.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/models/restaurantMarketingSettings.test.js`
Expected: FAIL — `settings.marketing` is undefined.

- [ ] **Step 3: Implement**

In `server/src/models/Restaurant.js`, inside the `settings: { ... }` object, directly AFTER the existing `loyalty:` block (search for `redeemValuePerPoint`), add:

```js
      marketing: {
        googleReviewUrl: { type: String, default: '' },
        googlePlaceId: { type: String, default: '' },
        instagramHandle: { type: String, default: '' },
        followRewardEnabled: { type: Boolean, default: true },
        followRewardText: { type: String, default: '' },
        /** Soft daily cap on "Post on Google" offers — velocity smoothing (spec anti-spam §5). */
        dailyGoogleTarget: { type: Number, default: 8 },
        /** Hard daily cap on AI review generations (abuse control). */
        reviewDailyCap: { type: Number, default: 200 },
        todaySpecial: {
          text: { type: String, default: '' },
          updatedAt: { type: Date },
        },
        finderRestaurantId: { type: Schema.Types.ObjectId, ref: 'FinderRestaurant', default: null },
      },
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/models/restaurantMarketingSettings.test.js`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/Restaurant.js server/src/models/restaurantMarketingSettings.test.js
git commit -m "feat(marketing-kit): Restaurant.settings.marketing subdocument"
```

---

### Task 3: `MarketingReview` + `MarketingScan` models

**Files:**
- Create: `server/src/models/MarketingReview.js`
- Create: `server/src/models/MarketingScan.js`
- Test: `server/src/models/marketingModels.test.js`

**Interfaces:**
- Produces: `MarketingReview` (default export) with fields listed below, incl. `ymdIST: String` (IST calendar-day key, set by caller) used for daily-target/cap counting; `MarketingScan` (default export).
- Consumed by Task 5 (service reads recent `variants`) and Task 6/7 (controllers create/count).

- [ ] **Step 1: Write the failing test**

Create `server/src/models/marketingModels.test.js`:

```js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('MarketingReview + MarketingScan models', () => {
  let mongoServer; let MarketingReview; let MarketingScan;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    MarketingReview = (await import('./MarketingReview.js')).default;
    MarketingScan = (await import('./MarketingScan.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('MarketingReview stores aspects, dishes, variants, ymdIST', async () => {
    const rid = new mongoose.Types.ObjectId();
    const doc = await MarketingReview.create({
      restaurantId: rid,
      name: 'Asha',
      phone: '9876543210',
      aspects: ['food', 'service'],
      dishes: [{ menuItemId: new mongoose.Types.ObjectId(), name: 'Paneer Momos' }],
      variants: ['Momos ekdum mast the!', 'Loved the paneer momos, quick service too.'],
      googleOffered: true,
      ymdIST: '2026-07-15',
    });
    assert.equal(doc.aspects.length, 2);
    assert.equal(doc.googleClicked, false);
    assert.equal(doc.selectedText, '');
  });

  test('MarketingReview rejects invalid aspect', async () => {
    const doc = new MarketingReview({
      restaurantId: new mongoose.Types.ObjectId(),
      aspects: ['vibes'],
      ymdIST: '2026-07-15',
    });
    await assert.rejects(() => doc.validate());
  });

  test('MarketingScan stores surface + ref', async () => {
    const doc = await MarketingScan.create({
      restaurantId: new mongoose.Types.ObjectId(),
      phone: '9876543210',
      surface: 'review',
      ref: 'ABC123',
    });
    assert.equal(doc.surface, 'review');
  });

  test('MarketingScan rejects invalid surface', async () => {
    const doc = new MarketingScan({ restaurantId: new mongoose.Types.ObjectId(), surface: 'homepage' });
    await assert.rejects(() => doc.validate());
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/models/marketingModels.test.js`
Expected: FAIL — cannot find module `./MarketingReview.js`.

- [ ] **Step 3: Create `server/src/models/MarketingReview.js`**

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * A Marketing Kit review capture (NOT the order-tied Review model — marketing-tier
 * restaurants have no orders). One doc per completed AI generation.
 */
const MarketingReviewSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    name: { type: String, default: '' },
    phone: { type: String, default: '' },
    aspects: [{ type: String, enum: ['ambience', 'food', 'service'] }],
    dishes: [
      {
        menuItemId: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
        name: { type: String },
      },
    ],
    freeText: { type: String, maxlength: 300, default: '' },
    variants: [{ type: String }],
    selectedText: { type: String, default: '' },
    /** Whether the "Post on Google" step was shown (false once dailyGoogleTarget is met). */
    googleOffered: { type: Boolean, default: false },
    /** Customer tapped "Copy & post on Google" (self-reported click, not proof of posting). */
    googleClicked: { type: Boolean, default: false },
    /** IST calendar day 'YYYY-MM-DD' — set by the controller; drives daily target/cap counts. */
    ymdIST: { type: String, required: true },
  },
  { timestamps: true }
);

MarketingReviewSchema.index({ restaurantId: 1, createdAt: -1 });
MarketingReviewSchema.index({ restaurantId: 1, ymdIST: 1 });

export default mongoose.models.MarketingReview || mongoose.model('MarketingReview', MarketingReviewSchema);
```

- [ ] **Step 4: Create `server/src/models/MarketingScan.js`**

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/** One row per Marketing Kit QR scan — drives stats, win-back timing (Plan 3), referral (Phase 2). */
const MarketingScanSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    phone: { type: String, default: '' },
    surface: { type: String, enum: ['review', 'menu'], required: true },
    /** Referral code of the sharer, when arriving via a share link (Phase 2). */
    ref: { type: String, default: '' },
  },
  { timestamps: true }
);

MarketingScanSchema.index({ restaurantId: 1, phone: 1, createdAt: -1 });

export default mongoose.models.MarketingScan || mongoose.model('MarketingScan', MarketingScanSchema);
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/models/marketingModels.test.js`
Expected: PASS (4 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/models/MarketingReview.js server/src/models/MarketingScan.js server/src/models/marketingModels.test.js
git commit -m "feat(marketing-kit): MarketingReview + MarketingScan models"
```

---

### Task 4: `Voucher` model + code issuance helper

**Files:**
- Create: `server/src/models/Voucher.js`
- Create: `server/src/services/voucher.service.js`
- Test: `server/src/services/voucher.service.test.js`

**Interfaces:**
- Consumes: `generateShortCode` from `server/src/utils/shortCode.js` (existing: 6-char Crockford, no 0/O/1/I/L).
- Produces: `Voucher` model (default export); `issueVoucher({ restaurantId, phone, customerId, source, rewardText, expiresInDays = 30 })` → Voucher doc (retries code collisions); throws `err.status = 409` with message `'Already claimed'` on a duplicate follow claim.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/voucher.service.test.js`:

```js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('voucher.service', () => {
  let mongoServer; let Voucher; let issueVoucher;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Voucher = (await import('../models/Voucher.js')).default;
    ({ issueVoucher } = await import('./voucher.service.js'));
    await Voucher.syncIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('issues a follow voucher with 6-char code and expiry', async () => {
    const rid = new mongoose.Types.ObjectId();
    const v = await issueVoucher({
      restaurantId: rid,
      phone: '9876543210',
      source: 'follow',
      rewardText: 'Free cookie',
    });
    assert.match(v.code, /^[A-Z2-9]{6}$/);
    assert.equal(v.status, 'active');
    assert.ok(v.expiresAt > new Date());
  });

  test('second follow claim for same phone+restaurant throws 409', async () => {
    const rid = new mongoose.Types.ObjectId();
    await issueVoucher({ restaurantId: rid, phone: '9876500000', source: 'follow', rewardText: 'Free cookie' });
    await assert.rejects(
      () => issueVoucher({ restaurantId: rid, phone: '9876500000', source: 'follow', rewardText: 'Free cookie' }),
      (err) => err.status === 409
    );
  });

  test('same phone can claim follow voucher at a DIFFERENT restaurant', async () => {
    const v = await issueVoucher({
      restaurantId: new mongoose.Types.ObjectId(),
      phone: '9876500000',
      source: 'follow',
      rewardText: 'Free cookie',
    });
    assert.equal(v.status, 'active');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/voucher.service.test.js`
Expected: FAIL — cannot find module `../models/Voucher.js`.

- [ ] **Step 3: Create `server/src/models/Voucher.js`**

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/** Marketing Kit reward voucher — redeemed at the counter via the owner Redeem screen. */
const VoucherSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    customerId: { type: Schema.Types.ObjectId, ref: 'Customer' },
    phone: { type: String, default: '' },
    /** 6-char Crockford code (utils/shortCode.js alphabet), unique per restaurant. */
    code: { type: String, required: true, uppercase: true },
    source: { type: String, enum: ['follow', 'points', 'winback', 'referral'], required: true },
    rewardText: { type: String, default: '' },
    status: { type: String, enum: ['active', 'used', 'expired'], default: 'active' },
    expiresAt: { type: Date, required: true },
    redeemedAt: { type: Date },
    redeemedBy: {
      userId: { type: Schema.Types.ObjectId },
      name: { type: String },
    },
  },
  { timestamps: true }
);

VoucherSchema.index({ restaurantId: 1, code: 1 }, { unique: true });
/** One follow-reward per phone per restaurant (race-safe at the index). */
VoucherSchema.index(
  { restaurantId: 1, phone: 1, source: 1 },
  { unique: true, partialFilterExpression: { source: 'follow' } }
);
VoucherSchema.index({ restaurantId: 1, phone: 1, status: 1 });

export default mongoose.models.Voucher || mongoose.model('Voucher', VoucherSchema);
```

- [ ] **Step 4: Create `server/src/services/voucher.service.js`**

```js
import Voucher from '../models/Voucher.js';
import { generateShortCode } from '../utils/shortCode.js';

const CODE_RETRIES = 5;

/**
 * Issue a Marketing Kit voucher. Retries on code collision (unique {restaurantId, code}).
 * Throws err.status=409 when a follow voucher already exists for this phone+restaurant.
 */
export async function issueVoucher({
  restaurantId,
  phone = '',
  customerId = null,
  source,
  rewardText = '',
  expiresInDays = 30,
}) {
  const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
  for (let attempt = 0; attempt < CODE_RETRIES; attempt++) {
    try {
      return await Voucher.create({
        restaurantId,
        phone,
        customerId: customerId || undefined,
        code: generateShortCode(),
        source,
        rewardText,
        expiresAt,
      });
    } catch (err) {
      if (err?.code === 11000) {
        // Which unique index collided? Follow-claim dup → 409; code dup → retry.
        const keys = Object.keys(err.keyPattern || {});
        if (keys.includes('source')) {
          const dup = new Error('Already claimed');
          dup.status = 409;
          throw dup;
        }
        continue;
      }
      throw err;
    }
  }
  const exhausted = new Error('Could not generate a unique voucher code');
  exhausted.status = 500;
  throw exhausted;
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/voucher.service.test.js`
Expected: PASS (3 tests).

- [ ] **Step 6: Commit**

```bash
git add server/src/models/Voucher.js server/src/services/voucher.service.js server/src/services/voucher.service.test.js
git commit -m "feat(marketing-kit): Voucher model + issueVoucher service"
```

---

### Task 5: AI review-generation service with anti-spam variance engine

**Files:**
- Create: `server/src/services/marketingReview.service.js`
- Test: `server/src/services/marketingReview.service.test.js`

**Interfaces:**
- Consumes: `client` (default export) + `AI_MODELS` from `server/src/services/claudeClient.js`.
- Produces:
  - `trigramSimilarity(a, b)` → number 0..1 (Jaccard over char-trigrams of normalized text)
  - `pickSeed(rng, language)` → `{ tone, length: {label, hint}, language: {label, hint}, emoji: boolean }`
  - `buildReviewPrompt({ restaurantName, area, aspects, dishNames, freeText, seed, recentOpenings })` → string
  - `generateReviewVariants({ restaurantName, area, aspects, dishNames, freeText, recentTexts }, deps = {})` → `Promise<string[]>` (2 variants: index 0 Hinglish-leaning, index 1 English-leaning). `deps.claude` (Anthropic-client-shaped, for tests) and `deps.rng` are injectable.

- [ ] **Step 1: Write the failing test**

Create `server/src/services/marketingReview.service.test.js` (pure unit tests — no DB, fake Claude client):

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  trigramSimilarity,
  pickSeed,
  buildReviewPrompt,
  generateReviewVariants,
} from './marketingReview.service.js';

function fakeClaude(responses) {
  let i = 0;
  return {
    messages: {
      create: async () => ({ content: [{ type: 'text', text: responses[Math.min(i++, responses.length - 1)] }] }),
    },
  };
}

describe('marketingReview.service', () => {
  test('trigramSimilarity: identical ≈ 1, unrelated ≈ 0', () => {
    assert.ok(trigramSimilarity('great food yaar', 'great food yaar') > 0.99);
    assert.ok(trigramSimilarity('amazing ambience and momos', 'terrible parking experience') < 0.2);
  });

  test('pickSeed respects forced language and returns full shape', () => {
    const seed = pickSeed(() => 0.5, 'hinglish');
    assert.equal(seed.language.label, 'hinglish');
    assert.ok(seed.tone);
    assert.ok(seed.length.hint);
    assert.equal(typeof seed.emoji, 'boolean');
  });

  test('prompt contains restaurant, aspects, dishes, negative openings, and the no-SEO rule', () => {
    const prompt = buildReviewPrompt({
      restaurantName: 'K-Town Cafe',
      area: 'Malad',
      aspects: ['food', 'service'],
      dishNames: ['Paneer Momos'],
      freeText: '',
      seed: pickSeed(() => 0.5, 'english'),
      recentOpenings: ['Amazing food and'],
    });
    assert.match(prompt, /K-Town Cafe/);
    assert.match(prompt, /Paneer Momos/);
    assert.match(prompt, /Amazing food and/);
    assert.match(prompt, /NEVER write SEO phrases/i);
    assert.doesNotMatch(prompt, /best .* in Malad/i);
  });

  test('generateReviewVariants returns 2 variants from the fake client', async () => {
    const claude = fakeClaude(['Momos ekdum mast the, service bhi fast!', 'Really enjoyed the momos, quick friendly service.']);
    const variants = await generateReviewVariants(
      { restaurantName: 'K-Town Cafe', area: 'Malad', aspects: ['food'], dishNames: ['Paneer Momos'], freeText: '', recentTexts: [] },
      { claude, rng: () => 0.5 }
    );
    assert.equal(variants.length, 2);
    assert.equal(variants[0], 'Momos ekdum mast the, service bhi fast!');
  });

  test('similarity gate: regenerates when first output collides with recentTexts', async () => {
    const dup = 'Amazing food and great ambience, loved it totally!';
    const fresh = 'Chai break sorted — adrak wali chai is spot on.';
    const claude = fakeClaude([dup, fresh, 'Nice place, good quick service and tasty food overall.']);
    const variants = await generateReviewVariants(
      { restaurantName: 'K-Town Cafe', area: '', aspects: ['food'], dishNames: [], freeText: '', recentTexts: [dup] },
      { claude, rng: () => 0.5 }
    );
    assert.notEqual(variants[0], dup);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/marketingReview.service.test.js`
Expected: FAIL — cannot find module `./marketingReview.service.js`.

- [ ] **Step 3: Create `server/src/services/marketingReview.service.js`**

```js
import realClient, { AI_MODELS } from './claudeClient.js';

/**
 * Marketing Kit AI review generation — variance engine + similarity gate.
 * Anti-spam rules (spec 2026-07-15-marketing-kit-design.md):
 * randomized tone/length/language/emoji seeds, recent-opening negative examples,
 * trigram similarity gate vs the restaurant's recent generations, no SEO phrasing.
 */

const TONES = [
  'chill and casual',
  'genuinely enthusiastic',
  'matter-of-fact',
  'warm and friendly',
  'slightly foodie-nerdy',
];

/** Bias short — most real Google reviews are 1-2 lines. */
const LENGTHS = [
  { label: 'very short', hint: 'one short sentence, under 15 words', weight: 0.4 },
  { label: 'short', hint: '1-2 sentences, 15-30 words', weight: 0.4 },
  { label: 'medium', hint: '2-3 sentences, 30-60 words', weight: 0.2 },
];

const LANGUAGES = {
  hinglish: {
    label: 'hinglish',
    hint: 'Casual Hinglish — Hindi words in Latin script mixed naturally with English (e.g. "ekdum mast", "bahut tasty")',
  },
  english: {
    label: 'english',
    hint: 'Simple, natural Indian English',
  },
};

const SIMILARITY_THRESHOLD = 0.55;

function normalizeForTrigrams(text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9ऀ-ॿ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function trigramSimilarity(a, b) {
  const grams = (s) => {
    const t = normalizeForTrigrams(s);
    const set = new Set();
    for (let i = 0; i <= t.length - 3; i++) set.add(t.slice(i, i + 3));
    return set;
  };
  const ga = grams(a);
  const gb = grams(b);
  if (ga.size === 0 || gb.size === 0) return 0;
  let inter = 0;
  for (const g of ga) if (gb.has(g)) inter++;
  return inter / (ga.size + gb.size - inter);
}

function weightedPick(items, rng) {
  const total = items.reduce((s, it) => s + (it.weight ?? 1), 0);
  let roll = rng() * total;
  for (const it of items) {
    roll -= it.weight ?? 1;
    if (roll <= 0) return it;
  }
  return items[items.length - 1];
}

export function pickSeed(rng, language) {
  return {
    tone: TONES[Math.floor(rng() * TONES.length)],
    length: weightedPick(LENGTHS, rng),
    language: LANGUAGES[language] || LANGUAGES.english,
    emoji: rng() < 0.3,
  };
}

const ASPECT_TEXT = {
  ambience: 'the ambience/vibe of the place',
  food: 'the food',
  service: 'the service/staff',
};

export function buildReviewPrompt({ restaurantName, area, aspects, dishNames, freeText, seed, recentOpenings }) {
  const aspectsText = (aspects || []).map((a) => ASPECT_TEXT[a] || a).join(' and ');
  const lines = [
    'You write short Google reviews in the voice of a real Indian restaurant customer who just visited.',
    '',
    `Restaurant: ${restaurantName}${area ? ` (${area})` : ''}`,
    `The customer loved: ${aspectsText || 'the overall experience'}`,
  ];
  if (dishNames?.length) lines.push(`Dishes they picked out: ${dishNames.join(', ')}`);
  if (freeText) lines.push(`In their own words: "${freeText}"`);
  lines.push(
    '',
    'Write ONE review only. Style seed (follow strictly):',
    `- Tone: ${seed.tone}`,
    `- Length: ${seed.length.hint}`,
    `- Language: ${seed.language.hint}`,
    seed.emoji ? '- You may use at most 1-2 emoji.' : '- Do not use any emoji.',
    '',
    'Hard rules:',
    '- Sound like a real person, not an advertisement. No marketing superlatives like "best in town" or "a must visit for everyone".',
    '- Mention dishes naturally if provided. NEVER write SEO phrases like "best <dish> in <locality>".',
    '- Never mention discounts, offers, rewards, or being asked to write a review.',
  );
  if (recentOpenings?.length) {
    lines.push(`- Do NOT start the review with any of these openings: ${recentOpenings.map((o) => `"${o}"`).join(', ')}`);
  }
  lines.push('- Output only the review text, nothing else.');
  return lines.join('\n');
}

function maxSimilarity(text, recentTexts) {
  let max = 0;
  for (const r of recentTexts || []) {
    const s = trigramSimilarity(text, r);
    if (s > max) max = s;
  }
  return max;
}

function openingOf(text, words = 5) {
  return String(text || '').split(/\s+/).slice(0, words).join(' ');
}

async function generateOne({ restaurantName, area, aspects, dishNames, freeText, recentTexts, language }, { claude, rng }) {
  const recentOpenings = (recentTexts || []).slice(0, 30).map((t) => openingOf(t)).filter(Boolean).slice(0, 12);
  let attempt = 0;
  let text = '';
  while (attempt < 2) {
    const seed = pickSeed(rng, language);
    const prompt = buildReviewPrompt({ restaurantName, area, aspects, dishNames, freeText, seed, recentOpenings });
    const message = await claude.messages.create({
      max_tokens: 200,
      model: AI_MODELS.fast,
      messages: [{ role: 'user', content: prompt }],
    });
    text = message.content?.[0]?.type === 'text' ? message.content[0].text.trim() : '';
    if (text && maxSimilarity(text, recentTexts) < SIMILARITY_THRESHOLD) return text;
    attempt++;
  }
  return text; // keep the last attempt even if similar — never block the customer
}

/**
 * Generate the 2 review variants (index 0 Hinglish-leaning, index 1 English-leaning).
 * @param {{restaurantName, area, aspects, dishNames, freeText, recentTexts}} input
 * @param {{claude?, rng?}} deps — injectable for tests
 */
export async function generateReviewVariants(input, deps = {}) {
  const claude = deps.claude || realClient;
  const rng = deps.rng || Math.random;
  const hinglish = await generateOne({ ...input, language: 'hinglish' }, { claude, rng });
  const english = await generateOne({ ...input, language: 'english', recentTexts: [...(input.recentTexts || []), hinglish] }, { claude, rng });
  return [hinglish, english];
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/marketingReview.service.test.js`
Expected: PASS (5 tests). If the similarity-gate test is flaky against the threshold, verify the dup string really scores > 0.55 against itself (it does — identical text ≈ 1.0).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/marketingReview.service.js server/src/services/marketingReview.service.test.js
git commit -m "feat(marketing-kit): AI review generation service with variance engine + similarity gate"
```

---

### Task 6: Public marketing routes — config, scan, follow claim, vouchers

**Files:**
- Create: `server/src/controllers/marketingPublic.controller.js`
- Create: `server/src/routes/marketingPublic.routes.js`
- Modify: `server/src/app.js`
- Test: `server/src/routes/marketingPublic.routes.test.js`

**Interfaces:**
- Consumes: `hasPlanFeature` (Task 1), `settings.marketing` (Task 2), `MarketingScan` (Task 3), `issueVoucher` (Task 4), existing `Customer` + `normalizePhoneForLookup`, existing `WhatsappOptIn`, existing `validateObjectId` middleware.
- Produces public endpoints (all under `/api/v1/public`):
  - `GET  /restaurants/:restaurantId/marketing/config` → `{ restaurantId, name, instagramHandle, followRewardEnabled, followRewardText, todaySpecial }`
  - `POST /restaurants/:restaurantId/marketing/scan` body `{ phone?, name?, surface: 'review'|'menu', ref?, whatsappOptIn? }` → `{ ok: true, customerId }`
  - `POST /restaurants/:restaurantId/marketing/follow/claim` body `{ phone, name? }` → `{ code, rewardText, expiresAt }` (409 if claimed)
  - `GET  /restaurants/:restaurantId/marketing/vouchers?phone=` → `{ vouchers: [{ code, rewardText, source, status, expiresAt }] }`
- Also produces the shared helper `upsertMarketingCustomer(restaurantId, { phone, name, whatsappOptIn })` → `Customer|null` (exported for Task 7's reuse).

- [ ] **Step 1: Write the failing test**

Create `server/src/routes/marketingPublic.routes.test.js`:

```js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import express from 'express';
import request from 'supertest';

describe('marketing public routes', () => {
  let mongoServer; let app; let Restaurant; let Customer; let rid;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Customer = (await import('../models/Customer.js')).default;
    const Voucher = (await import('../models/Voucher.js')).default;
    await Voucher.syncIndexes();
    const marketingRoutes = (await import('./marketingPublic.routes.js')).default;

    app = express();
    app.use(express.json());
    app.use('/api/v1/public', marketingRoutes);
    app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));

    const r = await Restaurant.create({
      name: 'MK Cafe',
      owner: { name: 'O', email: 'mk-routes@test.com', phone: '9999999990', passwordHash: 'x' },
      plan: { tier: 'marketing' },
      settings: {
        marketing: {
          googleReviewUrl: 'https://g.page/r/abc/review',
          instagramHandle: 'mkcafe',
          followRewardText: 'Free cookie',
          todaySpecial: { text: 'Chai + bun @ 49', updatedAt: new Date() },
        },
      },
    });
    rid = r._id.toString();
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('GET config returns public marketing info, no googleReviewUrl', async () => {
    const res = await request(app).get(`/api/v1/public/restaurants/${rid}/marketing/config`);
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'MK Cafe');
    assert.equal(res.body.instagramHandle, 'mkcafe');
    assert.equal(res.body.todaySpecial.text, 'Chai + bun @ 49');
    assert.equal(res.body.googleReviewUrl, undefined);
  });

  test('config 403 for a tier without marketingKit', async () => {
    const r2 = await Restaurant.create({
      name: 'No Kit',
      owner: { name: 'O', email: 'mk-nokit@test.com', phone: '9999999991', passwordHash: 'x' },
      plan: { tier: 'custom' },
    });
    const res = await request(app).get(`/api/v1/public/restaurants/${r2._id}/marketing/config`);
    assert.equal(res.status, 403);
  });

  test('POST scan upserts customer and records scan', async () => {
    const res = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/scan`)
      .send({ phone: '98765 43210', name: 'Asha', surface: 'review', whatsappOptIn: true });
    assert.equal(res.status, 200);
    assert.ok(res.body.customerId);
    const c = await Customer.findOne({ restaurantId: rid, phone: '9876543210' });
    assert.equal(c.name, 'Asha');
  });

  test('POST scan rejects bad surface', async () => {
    const res = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/scan`)
      .send({ surface: 'homepage' });
    assert.equal(res.status, 400);
  });

  test('follow claim issues voucher once, then 409', async () => {
    const first = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/follow/claim`)
      .send({ phone: '9876543210', name: 'Asha' });
    assert.equal(first.status, 201);
    assert.match(first.body.code, /^[A-Z2-9]{6}$/);
    assert.equal(first.body.rewardText, 'Free cookie');

    const second = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/follow/claim`)
      .send({ phone: '9876543210' });
    assert.equal(second.status, 409);
  });

  test('GET vouchers lists active vouchers for phone', async () => {
    const res = await request(app).get(`/api/v1/public/restaurants/${rid}/marketing/vouchers?phone=9876543210`);
    assert.equal(res.status, 200);
    assert.equal(res.body.vouchers.length, 1);
    assert.equal(res.body.vouchers[0].source, 'follow');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/routes/marketingPublic.routes.test.js`
Expected: FAIL — cannot find module `./marketingPublic.routes.js`.

- [ ] **Step 3: Create `server/src/controllers/marketingPublic.controller.js`**

```js
import Restaurant from '../models/Restaurant.js';
import Customer, { normalizePhoneForLookup } from '../models/Customer.js';
import WhatsappOptIn from '../models/WhatsappOptIn.js';
import MarketingScan from '../models/MarketingScan.js';
import Voucher from '../models/Voucher.js';
import { hasPlanFeature } from '../config/plans.js';
import { issueVoucher } from '../services/voucher.service.js';

/** Load restaurant + gate on marketingKit. Returns doc or sends the error response (then returns null). */
async function loadKitRestaurant(req, res) {
  const restaurant = await Restaurant.findById(req.params.restaurantId)
    .select('name isSuspended plan settings.marketing address.area address.city')
    .lean();
  if (!restaurant) {
    res.status(404).json({ error: 'Restaurant not found' });
    return null;
  }
  if (restaurant.isSuspended) {
    res.status(403).json({ error: 'Restaurant unavailable' });
    return null;
  }
  if (!hasPlanFeature(restaurant, 'marketingKit')) {
    res.status(403).json({ error: 'Marketing Kit is not enabled for this restaurant' });
    return null;
  }
  return restaurant;
}

/** Upsert the captured customer; handles phone normalization + WhatsApp opt-in. Exported for reuse. */
export async function upsertMarketingCustomer(restaurantId, { phone, name, whatsappOptIn }) {
  const normalized = normalizePhoneForLookup(String(phone || ''));
  if (!normalized || normalized.length < 10) return null;
  const now = new Date();
  const update = { $set: { lastSeenAt: now }, $setOnInsert: { phone: normalized, firstSeenAt: now } };
  if (name && String(name).trim()) update.$set.name = String(name).trim().slice(0, 80);
  const customer = await Customer.findOneAndUpdate(
    { restaurantId, phone: normalized },
    update,
    { new: true, upsert: true }
  );
  if (whatsappOptIn === true) {
    await WhatsappOptIn.findOneAndUpdate(
      { restaurantId, phone: normalized },
      { $set: { status: 'in', source: 'marketing_kit' } },
      { upsert: true }
    );
  }
  return customer;
}

export async function getMarketingConfig(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const m = restaurant.settings?.marketing || {};
    return res.json({
      restaurantId: restaurant._id,
      name: restaurant.name,
      instagramHandle: m.instagramHandle || '',
      followRewardEnabled: m.followRewardEnabled !== false && !!m.instagramHandle,
      followRewardText: m.followRewardText || '',
      todaySpecial: m.todaySpecial?.text ? { text: m.todaySpecial.text, updatedAt: m.todaySpecial.updatedAt } : null,
    });
  } catch (err) {
    next(err);
  }
}

export async function recordScan(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const { phone, name, surface, ref, whatsappOptIn } = req.body || {};
    if (!['review', 'menu'].includes(surface)) {
      return res.status(400).json({ error: 'surface must be review or menu' });
    }
    const customer = await upsertMarketingCustomer(restaurant._id, { phone, name, whatsappOptIn });
    await MarketingScan.create({
      restaurantId: restaurant._id,
      customerId: customer?._id,
      phone: customer?.phone || '',
      surface,
      ref: ref ? String(ref).trim().slice(0, 20) : '',
    });
    return res.json({ ok: true, customerId: customer?._id || null });
  } catch (err) {
    next(err);
  }
}

export async function claimFollowReward(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const m = restaurant.settings?.marketing || {};
    if (m.followRewardEnabled === false || !m.instagramHandle) {
      return res.status(400).json({ error: 'Follow reward is not available' });
    }
    const { phone, name } = req.body || {};
    const customer = await upsertMarketingCustomer(restaurant._id, { phone, name });
    if (!customer) return res.status(400).json({ error: 'Valid phone required' });
    const voucher = await issueVoucher({
      restaurantId: restaurant._id,
      phone: customer.phone,
      customerId: customer._id,
      source: 'follow',
      rewardText: m.followRewardText || 'Follower reward — show at the counter',
    });
    return res.status(201).json({ code: voucher.code, rewardText: voucher.rewardText, expiresAt: voucher.expiresAt });
  } catch (err) {
    if (err.status === 409) return res.status(409).json({ error: 'Already claimed' });
    next(err);
  }
}

export async function listVouchers(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const normalized = normalizePhoneForLookup(String(req.query.phone || ''));
    if (!normalized) return res.status(400).json({ error: 'phone required' });
    const vouchers = await Voucher.find({ restaurantId: restaurant._id, phone: normalized, status: 'active' })
      .sort({ createdAt: -1 })
      .select('code rewardText source status expiresAt')
      .lean();
    return res.json({ vouchers });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Create `server/src/routes/marketingPublic.routes.js`**

```js
import express from 'express';
import rateLimit from 'express-rate-limit';
import { validateObjectId } from '../middleware/validateObjectId.js';
import * as marketingController from '../controllers/marketingPublic.controller.js';

const router = express.Router();
router.use(validateObjectId('restaurantId'));

/** Mirrors the print-agent pair-claim 5/min pattern (routes/pairing.routes.js). */
const followClaimLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests' },
});

router.get('/restaurants/:restaurantId/marketing/config', marketingController.getMarketingConfig);
router.post('/restaurants/:restaurantId/marketing/scan', marketingController.recordScan);
router.post(
  '/restaurants/:restaurantId/marketing/follow/claim',
  followClaimLimiter,
  marketingController.claimFollowReward
);
router.get('/restaurants/:restaurantId/marketing/vouchers', marketingController.listVouchers);

export default router;
```

- [ ] **Step 5: Mount in `server/src/app.js`**

Add the import near the other route imports:

```js
import marketingPublicRoutes from './routes/marketingPublic.routes.js';
```

Add the mount alongside the existing `/api/v1/public` mounts (next to `app.use('/api/v1/public', publicLimiter, publicRoutes);`):

```js
app.use('/api/v1/public', publicLimiter, marketingPublicRoutes);
```

- [ ] **Step 6: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/routes/marketingPublic.routes.test.js`
Expected: PASS (6 tests).

Note: the rate limiter allows 5 follow-claims/min/IP — the test makes only 2, so no interference. If a 429 appears, the test is making more claims than planned; do not raise the limit in production code for test convenience (construct the router per-test with a higher env-driven max only if genuinely needed — it should not be).

- [ ] **Step 7: Boot check + commit**

Run: `cd server && node --check src/app.js && node --check src/routes/marketingPublic.routes.js && node --check src/controllers/marketingPublic.controller.js`
Expected: no output (syntax OK).

```bash
git add server/src/controllers/marketingPublic.controller.js server/src/routes/marketingPublic.routes.js server/src/app.js server/src/routes/marketingPublic.routes.test.js
git commit -m "feat(marketing-kit): public config/scan/follow/vouchers endpoints"
```

---

### Task 7: Public review-generation + submit endpoints

**Files:**
- Modify: `server/src/controllers/marketingPublic.controller.js`
- Modify: `server/src/routes/marketingPublic.routes.js`
- Test: `server/src/routes/marketingReview.routes.test.js`

**Interfaces:**
- Consumes: `generateReviewVariants` (Task 5), `MarketingReview` (Task 3), `checkAndIncrementBudget` from `server/src/services/claudeBudget.js`, `upsertMarketingCustomer` (Task 6), `MenuItem` model.
- Produces:
  - `POST /restaurants/:restaurantId/marketing/review/generate` body `{ aspects: string[], dishIds?: string[], freeText?, phone?, name?, whatsappOptIn? }` → `{ reviewId, variants: [hinglish, english], offerGoogle, googleReviewUrl|null, instagramHandle }` (429 on caps; 503 on AI failure)
  - `POST /restaurants/:restaurantId/marketing/review/:reviewId/submit` body `{ selectedText?, googleClicked? }` → `{ ok: true }`
  - Exported helper `ymdIST(date?)` → `'YYYY-MM-DD'` in Asia/Kolkata.
- Test seam: controller module exports `_setGenerateForTests(fn)` to swap the generator (route tests must not call Claude).

- [ ] **Step 1: Write the failing test**

Create `server/src/routes/marketingReview.routes.test.js`:

```js
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import express from 'express';
import request from 'supertest';

describe('marketing review generate/submit routes', () => {
  let mongoServer; let app; let rid; let MarketingReview;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    const Restaurant = (await import('../models/Restaurant.js')).default;
    MarketingReview = (await import('../models/MarketingReview.js')).default;
    const controller = await import('../controllers/marketingPublic.controller.js');
    controller._setGenerateForTests(async () => ['Mast momos yaar!', 'Great momos, friendly staff.']);
    const marketingRoutes = (await import('./marketingPublic.routes.js')).default;

    app = express();
    app.use(express.json());
    app.use('/api/v1/public', marketingRoutes);
    app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));

    const r = await Restaurant.create({
      name: 'MK Cafe',
      owner: { name: 'O', email: 'mk-rev@test.com', phone: '9999999992', passwordHash: 'x' },
      plan: { tier: 'marketing' },
      settings: {
        marketing: {
          googleReviewUrl: 'https://g.page/r/abc/review',
          instagramHandle: 'mkcafe',
          dailyGoogleTarget: 2,
        },
      },
    });
    rid = r._id.toString();
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('generate returns 2 variants + google offer + stores MarketingReview', async () => {
    const res = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/review/generate`)
      .send({ aspects: ['food'], phone: '9876543210', name: 'Asha' });
    assert.equal(res.status, 200);
    assert.equal(res.body.variants.length, 2);
    assert.equal(res.body.offerGoogle, true);
    assert.equal(res.body.googleReviewUrl, 'https://g.page/r/abc/review');
    const doc = await MarketingReview.findById(res.body.reviewId);
    assert.equal(doc.googleOffered, true);
    assert.ok(doc.ymdIST);
  });

  test('generate 400 without aspects', async () => {
    const res = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/review/generate`)
      .send({ aspects: [] });
    assert.equal(res.status, 400);
  });

  test('google offer stops after dailyGoogleTarget (2)', async () => {
    // one more generate → hits target of 2 (first test consumed 1)
    await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/review/generate`)
      .send({ aspects: ['ambience'] });
    const third = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/review/generate`)
      .send({ aspects: ['service'] });
    assert.equal(third.status, 200);
    assert.equal(third.body.offerGoogle, false);
    assert.equal(third.body.googleReviewUrl, null);
  });

  test('submit stores selectedText + googleClicked', async () => {
    const gen = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/review/generate`)
      .send({ aspects: ['food'] });
    const res = await request(app)
      .post(`/api/v1/public/restaurants/${rid}/marketing/review/${gen.body.reviewId}/submit`)
      .send({ selectedText: 'Mast momos yaar!', googleClicked: true });
    assert.equal(res.status, 200);
    const doc = await MarketingReview.findById(gen.body.reviewId);
    assert.equal(doc.selectedText, 'Mast momos yaar!');
    assert.equal(doc.googleClicked, true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/routes/marketingReview.routes.test.js`
Expected: FAIL — `_setGenerateForTests` is not a function.

- [ ] **Step 3: Extend `server/src/controllers/marketingPublic.controller.js`**

Add imports at the top:

```js
import MarketingReview from '../models/MarketingReview.js';
import MenuItem from '../models/MenuItem.js';
import { generateReviewVariants } from '../services/marketingReview.service.js';
import { checkAndIncrementBudget } from '../services/claudeBudget.js';
```

Add below the imports:

```js
/** IST calendar-day key 'YYYY-MM-DD' (same convention as cron.service getTodayYmdIST). */
export function ymdIST(date = new Date()) {
  return date.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/** Test seam — route tests swap the generator so they never call Claude. */
let _generate = generateReviewVariants;
export function _setGenerateForTests(fn) {
  _generate = fn || generateReviewVariants;
}
```

Add the two controller functions:

```js
const VALID_ASPECTS = ['ambience', 'food', 'service'];

export async function generateReview(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const m = restaurant.settings?.marketing || {};
    const { aspects, dishIds, freeText, phone, name, whatsappOptIn } = req.body || {};

    const cleanAspects = Array.isArray(aspects) ? aspects.filter((a) => VALID_ASPECTS.includes(a)) : [];
    if (!cleanAspects.length) {
      return res.status(400).json({ error: 'Pick at least one of ambience, food, service' });
    }

    const today = ymdIST();
    const generatedToday = await MarketingReview.countDocuments({ restaurantId: restaurant._id, ymdIST: today });
    const reviewDailyCap = m.reviewDailyCap ?? 200;
    if (generatedToday >= reviewDailyCap) {
      return res.status(429).json({ error: 'Daily review limit reached, please try tomorrow' });
    }
    const budget = await checkAndIncrementBudget(restaurant._id.toString(), restaurant.plan?.tier || 'marketing');
    if (!budget.allowed) {
      return res.status(429).json({ error: 'Daily AI limit reached, please try tomorrow' });
    }

    let dishes = [];
    if (Array.isArray(dishIds) && dishIds.length) {
      const validIds = dishIds.filter((id) => mongooseIsValidId(id)).slice(0, 5);
      const items = await MenuItem.find({ _id: { $in: validIds }, restaurantId: restaurant._id })
        .select('name')
        .lean();
      dishes = items.map((it) => ({ menuItemId: it._id, name: it.name }));
    }

    const recentDocs = await MarketingReview.find({ restaurantId: restaurant._id })
      .sort({ createdAt: -1 })
      .limit(30)
      .select('variants selectedText')
      .lean();
    const recentTexts = recentDocs.flatMap((d) => (d.selectedText ? [d.selectedText] : d.variants?.slice(0, 1) || []));

    let variants;
    try {
      variants = await _generate({
        restaurantName: restaurant.name,
        area: restaurant.address?.area || restaurant.address?.city || '',
        aspects: cleanAspects,
        dishNames: dishes.map((d) => d.name),
        freeText: freeText ? String(freeText).trim().slice(0, 300) : '',
        recentTexts,
      });
    } catch (aiErr) {
      console.error('[marketing] review generation failed:', aiErr.message);
      return res.status(503).json({ error: 'Review writer is busy, please try again' });
    }

    const googleUrl = m.googleReviewUrl || '';
    const offeredToday = await MarketingReview.countDocuments({
      restaurantId: restaurant._id,
      ymdIST: today,
      googleOffered: true,
    });
    const dailyGoogleTarget = m.dailyGoogleTarget ?? 8;
    const offerGoogle = !!googleUrl && offeredToday < dailyGoogleTarget;

    const customer = await upsertMarketingCustomer(restaurant._id, { phone, name, whatsappOptIn });
    const doc = await MarketingReview.create({
      restaurantId: restaurant._id,
      customerId: customer?._id,
      name: customer?.name || (name ? String(name).trim().slice(0, 80) : ''),
      phone: customer?.phone || '',
      aspects: cleanAspects,
      dishes,
      freeText: freeText ? String(freeText).trim().slice(0, 300) : '',
      variants,
      googleOffered: offerGoogle,
      ymdIST: today,
    });

    return res.json({
      reviewId: doc._id,
      customerId: customer?._id || null,
      variants,
      offerGoogle,
      googleReviewUrl: offerGoogle ? googleUrl : null,
      instagramHandle: m.instagramHandle || '',
    });
  } catch (err) {
    next(err);
  }
}

export async function submitReview(req, res, next) {
  try {
    const restaurant = await loadKitRestaurant(req, res);
    if (!restaurant) return;
    const { selectedText, googleClicked } = req.body || {};
    const update = {};
    if (selectedText != null) update.selectedText = String(selectedText).trim().slice(0, 1200);
    if (googleClicked === true) update.googleClicked = true;
    if (!Object.keys(update).length) return res.status(400).json({ error: 'Nothing to update' });
    const doc = await MarketingReview.findOneAndUpdate(
      { _id: req.params.reviewId, restaurantId: restaurant._id },
      { $set: update },
      { new: true }
    );
    if (!doc) return res.status(404).json({ error: 'Review not found' });
    return res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}
```

Also add this small helper near the top of the file (mongoose is not yet imported there):

```js
import mongoose from 'mongoose';

function mongooseIsValidId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}
```

- [ ] **Step 4: Register routes in `server/src/routes/marketingPublic.routes.js`**

Update the `validateObjectId` line to include `reviewId`:

```js
router.use(validateObjectId('restaurantId', 'reviewId'));
```

Add a generation limiter and the routes:

```js
/** 5 generations per hour per IP — abuse control on the public AI endpoint (spec §cost envelope). */
const reviewGenerateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try later' },
});

router.post(
  '/restaurants/:restaurantId/marketing/review/generate',
  reviewGenerateLimiter,
  marketingController.generateReview
);
router.post('/restaurants/:restaurantId/marketing/review/:reviewId/submit', marketingController.submitReview);
```

CAUTION: the test file makes 4 generate calls from one IP — under the 5/hr limit. If you add more generate calls to tests, bump awareness of this limit (tests share one IP via supertest).

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/routes/marketingReview.routes.test.js src/routes/marketingPublic.routes.test.js`
Expected: PASS (all tests in both files).

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/marketingPublic.controller.js server/src/routes/marketingPublic.routes.js server/src/routes/marketingReview.routes.test.js
git commit -m "feat(marketing-kit): AI review generate + submit public endpoints with caps"
```

---

### Task 8: PWA marketing API module + browse-only menu page

**Files:**
- Create: `customer-pwa/src/marketingApi.js`
- Create: `customer-pwa/src/pages/marketing/MarketingMenuPage.jsx`
- Modify: `customer-pwa/src/App.jsx`

**Interfaces:**
- Consumes: `api` from `customer-pwa/src/api.js` (existing axios instance), `getPublicMenu(restaurantId)` from `customer-pwa/src/api.js` (existing).
- Produces: route `/menu/:restaurantId` (triangle-tent QR target); `marketingApi.js` exports `getMarketingConfig`, `recordScan`, `generateReview`, `submitReview`, `claimFollowReward`, `getVouchers` — consumed by Task 9.

- [ ] **Step 1: Create `customer-pwa/src/marketingApi.js`**

```js
import { api } from './api.js';

export function getMarketingConfig(restaurantId) {
  return api.get(`/public/restaurants/${restaurantId}/marketing/config`).then((r) => r.data);
}

export function recordScan(restaurantId, payload) {
  return api.post(`/public/restaurants/${restaurantId}/marketing/scan`, payload).then((r) => r.data);
}

export function generateReview(restaurantId, payload) {
  return api.post(`/public/restaurants/${restaurantId}/marketing/review/generate`, payload).then((r) => r.data);
}

export function submitReview(restaurantId, reviewId, payload) {
  return api.post(`/public/restaurants/${restaurantId}/marketing/review/${reviewId}/submit`, payload).then((r) => r.data);
}

export function claimFollowReward(restaurantId, payload) {
  return api.post(`/public/restaurants/${restaurantId}/marketing/follow/claim`, payload).then((r) => r.data);
}

export function getVouchers(restaurantId, phone) {
  return api
    .get(`/public/restaurants/${restaurantId}/marketing/vouchers`, { params: { phone } })
    .then((r) => r.data);
}
```

- [ ] **Step 2: Create `customer-pwa/src/pages/marketing/MarketingMenuPage.jsx`**

Browse-only menu (modeled on `MenuPreviewPage.jsx` but richer: images, variants, special banner). Verbatim:

```jsx
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getPublicMenu } from '../../api.js';
import { getMarketingConfig, recordScan } from '../../marketingApi.js';

function ForkKnifeIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M7 3v7a2 2 0 0 0 2 2v9M7 3v4M11 3v4M16 3c-1.5 0-2.5 2-2.5 5s1 4 2.5 4v9" strokeLinecap="round" />
    </svg>
  );
}

function itemPriceLabel(item) {
  if (item.priceVariants?.length) {
    const prices = item.priceVariants.map((v) => Number(v.price)).filter((p) => !Number.isNaN(p));
    if (prices.length) return `₹${Math.min(...prices)} onwards`;
  }
  return item.price != null ? `₹${item.price}` : '—';
}

export default function MarketingMenuPage() {
  const { restaurantId } = useParams();
  const [menu, setMenu] = useState(null);
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    Promise.all([getPublicMenu(restaurantId), getMarketingConfig(restaurantId)])
      .then(([m, c]) => {
        if (!alive) return;
        setMenu(m);
        setConfig(c);
      })
      .catch(() => alive && setError('Could not load the menu. Please try again.'));
    recordScan(restaurantId, { surface: 'menu' }).catch(() => {});
    return () => { alive = false; };
  }, [restaurantId]);

  const grouped = useMemo(() => {
    const items = (menu?.items || []).filter((it) => it.isAvailable !== false);
    const byCat = new Map();
    for (const it of items) {
      const cat = it.category || 'Menu';
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat).push(it);
    }
    return [...byCat.entries()];
  }, [menu]);

  if (error) return <div className="p-6 text-center text-sm text-gray-500">{error}</div>;
  if (!menu || !config) return <div className="p-6 text-center text-sm text-gray-400">Loading menu…</div>;

  return (
    <div className="mx-auto max-w-lg pb-16">
      <header className="px-4 pt-6 pb-2">
        <h1 className="text-xl font-bold text-gray-900">{config.name}</h1>
        <p className="text-xs text-gray-500">Menu</p>
      </header>

      {config.todaySpecial?.text ? (
        <div className="mx-4 mb-3 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">Today's special</p>
          <p className="text-sm text-amber-900">{config.todaySpecial.text}</p>
        </div>
      ) : null}

      {grouped.map(([category, items]) => (
        <section key={category} className="px-4 py-2">
          <h2 className="text-sm font-semibold text-gray-700 mb-2">{category}</h2>
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={item._id} className="flex items-center gap-3 rounded-xl border border-gray-100 bg-white p-2 shadow-sm">
                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-gray-100 flex items-center justify-center text-gray-300">
                  {item.imageUrl ? (
                    <img src={item.imageUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <ForkKnifeIcon className="h-6 w-6" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-gray-900">{item.name}</p>
                  {item.description ? <p className="truncate text-xs text-gray-500">{item.description}</p> : null}
                </div>
                <span className="shrink-0 text-sm font-semibold text-gray-800">{itemPriceLabel(item)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}

      <footer className="mt-6 px-4 text-center">
        <Link to={`/rev/${restaurantId}`} className="text-sm font-medium text-primary-600 underline">
          Loved it? Rate us
        </Link>
      </footer>
    </div>
  );
}
```

Note: check the actual menu payload once running — if `getPublicMenu` returns `{ menu: { items } }` instead of `{ items }`, adapt the `menu?.items` access accordingly (MenuPreviewPage.jsx shows the working access pattern; mirror it exactly).

- [ ] **Step 3: Add the route in `customer-pwa/src/App.jsx`**

Add the lazy import next to the other `lazy(...)` declarations:

```jsx
const MarketingMenuPage = lazy(() => import('./pages/marketing/MarketingMenuPage.jsx'));
```

Add the route inside `<Routes>` (before the `/` catch-alls):

```jsx
<Route
  path="/menu/:restaurantId"
  element={
    <Suspense fallback={<SessionFallback />}>
      <MarketingMenuPage />
    </Suspense>
  }
/>
```

- [ ] **Step 4: Build check**

Run: `cd customer-pwa && npm run build`
Expected: build succeeds. (If this Mac hits the rollup arch issue, run under nvm node 22 x64 per repo memory: `nvm use 22` first.)

- [ ] **Step 5: Commit**

```bash
git add customer-pwa/src/marketingApi.js customer-pwa/src/pages/marketing/MarketingMenuPage.jsx customer-pwa/src/App.jsx
git commit -m "feat(marketing-kit): PWA browse-only menu page at /menu/:restaurantId"
```

---

### Task 9: PWA review flow page (`/rev/:restaurantId`)

**Files:**
- Create: `customer-pwa/src/pages/marketing/MarketingReviewPage.jsx`
- Modify: `customer-pwa/src/App.jsx`

**Interfaces:**
- Consumes: everything from `marketingApi.js` (Task 8), `getPublicMenu` from `api.js`, `loadCustomerForRestaurant` / `saveCustomerForRestaurant` from `customer-pwa/src/orderStorage.js` (existing signatures: `loadCustomerForRestaurant(restaurantId)` → `{ customerId, phone, name } | null`; `saveCustomerForRestaurant(restaurantId, customer)` expects `customer._id`).
- Produces: route `/rev/:restaurantId` — the T-stand QR target. Steps: identity → aspects (+dish picker) → variants → Google/thank-you + Instagram follow + voucher.

- [ ] **Step 1: Create `customer-pwa/src/pages/marketing/MarketingReviewPage.jsx`**

```jsx
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getPublicMenu } from '../../api.js';
import {
  getMarketingConfig,
  recordScan,
  generateReview,
  submitReview,
  claimFollowReward,
} from '../../marketingApi.js';
import { loadCustomerForRestaurant, saveCustomerForRestaurant } from '../../orderStorage.js';

const ASPECTS = [
  { key: 'ambience', label: 'Ambience' },
  { key: 'food', label: 'Food' },
  { key: 'service', label: 'Service' },
];

function StarIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5-5.9-3.3-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" />
    </svg>
  );
}

function CopyIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h9" strokeLinecap="round" />
    </svg>
  );
}

function InstagramIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.2" cy="6.8" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

function CheckIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path d="M5 13l4 4 10-10" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      return true;
    } catch {
      return false;
    }
  }
}

export default function MarketingReviewPage() {
  const { restaurantId } = useParams();
  const saved = useMemo(() => loadCustomerForRestaurant(restaurantId), [restaurantId]);

  const [config, setConfig] = useState(null);
  const [step, setStep] = useState('identity'); // identity | aspects | generating | variants | done
  const [error, setError] = useState('');

  const [name, setName] = useState(saved?.name || '');
  const [phone, setPhone] = useState(saved?.phone || '');
  const [optIn, setOptIn] = useState(true);

  const [aspects, setAspects] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [dishSearch, setDishSearch] = useState('');
  const [dishIds, setDishIds] = useState([]);
  const [freeText, setFreeText] = useState('');

  const [result, setResult] = useState(null); // { reviewId, variants, offerGoogle, googleReviewUrl, instagramHandle }
  const [picked, setPicked] = useState(0);
  const [editedText, setEditedText] = useState('');
  const [copied, setCopied] = useState(false);

  const [voucher, setVoucher] = useState(null);
  const [claimState, setClaimState] = useState('idle'); // idle | opened | claiming | claimed | already

  useEffect(() => {
    getMarketingConfig(restaurantId)
      .then(setConfig)
      .catch(() => setError('This link is not active. Please ask the staff.'));
    recordScan(restaurantId, { surface: 'review' }).catch(() => {});
  }, [restaurantId]);

  useEffect(() => {
    if (aspects.includes('food') && !menuItems.length) {
      getPublicMenu(restaurantId)
        .then((m) => setMenuItems((m?.items || []).filter((it) => it.isAvailable !== false)))
        .catch(() => {});
    }
  }, [aspects, restaurantId, menuItems.length]);

  const filteredDishes = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    const items = q ? menuItems.filter((it) => it.name?.toLowerCase().includes(q)) : menuItems;
    return items.slice(0, 30);
  }, [menuItems, dishSearch]);

  function toggle(list, setList, value, max = 5) {
    setList(list.includes(value) ? list.filter((v) => v !== value) : list.length < max ? [...list, value] : list);
  }

  async function handleGenerate() {
    setError('');
    setStep('generating');
    try {
      const data = await generateReview(restaurantId, {
        aspects,
        dishIds,
        freeText: freeText.trim() || undefined,
        phone: phone.trim() || undefined,
        name: name.trim() || undefined,
        whatsappOptIn: phone.trim() ? optIn : undefined,
      });
      setResult(data);
      setPicked(0);
      setEditedText(data.variants[0] || '');
      setStep('variants');
      if (data.customerId) {
        saveCustomerForRestaurant(restaurantId, { _id: data.customerId, phone: phone.trim(), name: name.trim() });
      }
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not write your review, please try again.');
      setStep('aspects');
    }
  }

  async function handleCopyAndGoogle() {
    const ok = await copyText(editedText);
    setCopied(ok);
    submitReview(restaurantId, result.reviewId, { selectedText: editedText, googleClicked: true }).catch(() => {});
    if (result.googleReviewUrl) window.open(result.googleReviewUrl, '_blank', 'noopener');
    setStep('done');
  }

  function handleSkipGoogle() {
    submitReview(restaurantId, result.reviewId, { selectedText: editedText }).catch(() => {});
    setStep('done');
  }

  async function handleClaim() {
    setClaimState('claiming');
    try {
      const v = await claimFollowReward(restaurantId, { phone: phone.trim(), name: name.trim() || undefined });
      setVoucher(v);
      setClaimState('claimed');
    } catch (err) {
      if (err?.response?.status === 409) setClaimState('already');
      else {
        setClaimState('opened');
        setError(err?.response?.data?.error || 'Could not claim right now.');
      }
    }
  }

  if (error && !config) return <div className="p-6 text-center text-sm text-gray-500">{error}</div>;
  if (!config) return <div className="p-6 text-center text-sm text-gray-400">Loading…</div>;

  return (
    <div className="mx-auto max-w-lg px-4 pb-16 pt-8">
      <header className="mb-6 text-center">
        <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-amber-100 text-amber-500">
          <StarIcon className="h-6 w-6" />
        </div>
        <h1 className="text-lg font-bold text-gray-900">{config.name}</h1>
        <p className="text-xs text-gray-500">Loved your visit? Tell the world in 30 seconds.</p>
      </header>

      {step === 'identity' && (
        <div className="space-y-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
            className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm"
          />
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="Phone number"
            inputMode="tel"
            className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm"
          />
          <label className="flex items-start gap-2 text-xs text-gray-500">
            <input type="checkbox" checked={optIn} onChange={(e) => setOptIn(e.target.checked)} className="mt-0.5" />
            <span>Send me offers from {config.name} on WhatsApp</span>
          </label>
          <button
            onClick={() => setStep('aspects')}
            className="w-full rounded-xl bg-gray-900 py-3 text-sm font-semibold text-white"
          >
            Continue
          </button>
          <button onClick={() => setStep('aspects')} className="w-full py-1 text-xs text-gray-400 underline">
            Skip
          </button>
        </div>
      )}

      {step === 'aspects' && (
        <div className="space-y-4">
          <div>
            <p className="mb-2 text-sm font-medium text-gray-800">What did you love?</p>
            <div className="flex gap-2">
              {ASPECTS.map((a) => (
                <button
                  key={a.key}
                  onClick={() => toggle(aspects, setAspects, a.key, 3)}
                  className={`flex-1 rounded-xl border px-3 py-3 text-sm font-medium ${
                    aspects.includes(a.key)
                      ? 'border-gray-900 bg-gray-900 text-white'
                      : 'border-gray-200 bg-white text-gray-700'
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </div>
          </div>

          {aspects.includes('food') && (
            <div>
              <p className="mb-2 text-sm font-medium text-gray-800">Which dishes? (up to 5)</p>
              <input
                value={dishSearch}
                onChange={(e) => setDishSearch(e.target.value)}
                placeholder="Search the menu…"
                className="mb-2 w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm"
              />
              <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto">
                {filteredDishes.map((it) => (
                  <button
                    key={it._id}
                    onClick={() => toggle(dishIds, setDishIds, it._id, 5)}
                    className={`rounded-full border px-3 py-1.5 text-xs ${
                      dishIds.includes(it._id)
                        ? 'border-gray-900 bg-gray-900 text-white'
                        : 'border-gray-200 bg-white text-gray-700'
                    }`}
                  >
                    {it.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <textarea
            value={freeText}
            onChange={(e) => setFreeText(e.target.value)}
            maxLength={300}
            rows={2}
            placeholder="Anything else? (optional)"
            className="w-full rounded-xl border border-gray-200 px-4 py-3 text-sm"
          />

          {error ? <p className="text-xs text-red-500">{error}</p> : null}
          <button
            onClick={handleGenerate}
            disabled={!aspects.length}
            className="w-full rounded-xl bg-gray-900 py-3 text-sm font-semibold text-white disabled:opacity-40"
          >
            Write my review
          </button>
        </div>
      )}

      {step === 'generating' && (
        <div className="py-12 text-center">
          <p className="text-sm text-gray-500">Writing your review…</p>
        </div>
      )}

      {step === 'variants' && result && (
        <div className="space-y-3">
          <p className="text-sm font-medium text-gray-800">Pick one (tap to edit):</p>
          {result.variants.map((v, i) => (
            <button
              key={i}
              onClick={() => {
                setPicked(i);
                setEditedText(v);
              }}
              className={`w-full rounded-xl border p-3 text-left text-sm ${
                picked === i ? 'border-gray-900 bg-gray-50' : 'border-gray-200 bg-white'
              }`}
            >
              {v}
            </button>
          ))}
          <textarea
            value={editedText}
            onChange={(e) => setEditedText(e.target.value)}
            rows={3}
            className="w-full rounded-xl border border-gray-300 px-4 py-3 text-sm"
          />
          <p className="text-[11px] text-gray-400">Tip: add one line of your own — it makes the review truly yours.</p>

          {result.offerGoogle && result.googleReviewUrl ? (
            <button
              onClick={handleCopyAndGoogle}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-gray-900 py-3 text-sm font-semibold text-white"
            >
              <CopyIcon className="h-4 w-4" /> Copy & post on Google
            </button>
          ) : null}
          <button onClick={handleSkipGoogle} className="w-full py-1 text-xs text-gray-400 underline">
            {result.offerGoogle ? 'Skip for now' : 'Done'}
          </button>
        </div>
      )}

      {step === 'done' && (
        <div className="space-y-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-green-100 text-green-600">
            <CheckIcon className="h-6 w-6" />
          </div>
          <h2 className="text-base font-semibold text-gray-900">
            {copied ? 'Review copied — just paste it on Google!' : 'Thank you!'}
          </h2>

          {config.followRewardEnabled && config.instagramHandle ? (
            <div className="rounded-2xl border border-gray-200 bg-white p-4 text-left">
              <div className="mb-2 flex items-center gap-2">
                <InstagramIcon className="h-5 w-5 text-pink-500" />
                <p className="text-sm font-semibold text-gray-900">Follow us, get a treat</p>
              </div>
              {config.followRewardText ? (
                <p className="mb-3 text-xs text-gray-500">{config.followRewardText}</p>
              ) : null}

              {claimState === 'idle' && (
                <a
                  href={`https://instagram.com/${config.instagramHandle}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setClaimState('opened')}
                  className="block w-full rounded-xl bg-pink-500 py-2.5 text-center text-sm font-semibold text-white"
                >
                  Follow @{config.instagramHandle}
                </a>
              )}
              {claimState === 'opened' && (
                <div className="space-y-2">
                  {!phone.trim() && (
                    <input
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="Phone number for your reward"
                      inputMode="tel"
                      className="w-full rounded-xl border border-gray-200 px-4 py-2.5 text-sm"
                    />
                  )}
                  <button
                    onClick={handleClaim}
                    disabled={!phone.trim()}
                    className="w-full rounded-xl bg-gray-900 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
                  >
                    I followed — claim my reward
                  </button>
                  {error ? <p className="text-xs text-red-500">{error}</p> : null}
                </div>
              )}
              {claimState === 'claiming' && <p className="text-center text-xs text-gray-400">Claiming…</p>}
              {claimState === 'claimed' && voucher && (
                <div className="rounded-xl bg-gray-50 p-3 text-center">
                  <p className="text-[11px] uppercase tracking-wide text-gray-500">Show this at the counter</p>
                  <p className="text-2xl font-bold tracking-[0.3em] text-gray-900">{voucher.code}</p>
                  <p className="text-xs text-gray-500">{voucher.rewardText}</p>
                </div>
              )}
              {claimState === 'already' && (
                <p className="text-center text-xs text-gray-500">You've already claimed your follower reward here.</p>
              )}
            </div>
          ) : null}

          <Link to={`/menu/${restaurantId}`} className="block text-xs text-gray-400 underline">
            See the menu
          </Link>
        </div>
      )}
    </div>
  );
}
```

Note: `generateReview`'s response includes `customerId` (Task 7) — `saveCustomerForRestaurant` expects `{ _id, phone, name }`, hence `{ _id: data.customerId, phone, name }`.

- [ ] **Step 2: Add the route in `customer-pwa/src/App.jsx`**

```jsx
const MarketingReviewPage = lazy(() => import('./pages/marketing/MarketingReviewPage.jsx'));
```

```jsx
<Route
  path="/rev/:restaurantId"
  element={
    <Suspense fallback={<SessionFallback />}>
      <MarketingReviewPage />
    </Suspense>
  }
/>
```

- [ ] **Step 3: Build check**

Run: `cd customer-pwa && npm run build`
Expected: build succeeds.

- [ ] **Step 4: Commit**

```bash
git add customer-pwa/src/pages/marketing/MarketingReviewPage.jsx customer-pwa/src/App.jsx server/src/controllers/marketingPublic.controller.js
git commit -m "feat(marketing-kit): PWA review flow at /rev/:restaurantId (aspects → AI variants → Google → follow reward)"
```

---

### Task 10: End-to-end verification + full server test sweep

**Files:**
- No new files — verification only. Fix anything found; fixes get their own commits.

- [ ] **Step 1: Full server test suite**

Run: `cd server && MONGOMS_ARCH=arm64 npm test`
Expected: all tests pass, including the 5 new test files. Any pre-existing failures: note them, confirm they also fail on the base commit (`git stash` if needed), and leave them alone.

- [ ] **Step 2: Seed a marketing-tier test restaurant**

The live-store rule: only Sip & Kush may be touched in prod — but this verification runs on the LOCAL dev DB. Create a quick seed script `server/src/scripts/seed-marketing-kit-test.js`:

```js
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

await mongoose.connect(process.env.MONGODB_URI);
const existing = await Restaurant.findOne({ 'owner.email': 'mk-demo@restrobomb.com' });
if (existing) {
  console.log('exists:', existing._id.toString());
} else {
  const r = await Restaurant.create({
    name: 'MK Demo Cafe',
    owner: { name: 'MK Demo', email: 'mk-demo@restrobomb.com', phone: '9999900000', passwordHash: 'seed-only' },
    plan: { tier: 'marketing', isActive: true },
    settings: {
      marketing: {
        googleReviewUrl: 'https://search.google.com/local/writereview?placeid=ChIJdemo',
        instagramHandle: 'restrobomb',
        followRewardText: 'Free cookie with your next chai',
        todaySpecial: { text: 'Adrak chai + bun maska @ 99', updatedAt: new Date() },
      },
    },
  });
  console.log('created:', r._id.toString());
}
await mongoose.disconnect();
```

Run: `cd server && node src/scripts/seed-marketing-kit-test.js` (against the LOCAL dev MONGODB_URI — verify `.env` points local before running).
Expected: prints a restaurant id. Add a few menu items to it via the dashboard or an existing seed pattern if the dish picker needs data.

- [ ] **Step 3: Walk the flow in the browser**

1. Start: `cd server && npm run dev` and `cd customer-pwa && npm run dev`.
2. Open `http://localhost:5174/menu/<restaurantId>` — menu renders, Today's Special banner shows, "Loved it? Rate us" links to `/rev/...`.
3. Open `http://localhost:5174/rev/<restaurantId>` — identity step → aspects (pick Food → dish chips appear) → "Write my review" → two variants render (needs `CLAUDE_API_KEY` in `server/.env`) → edit → "Copy & post on Google" opens the Google URL with text on the clipboard → thank-you → "Follow @handle" → "I followed" → 6-char voucher code renders.
4. Re-claim from the same phone → "already claimed" message.
5. Verify in Mongo: `MarketingReview` doc has `variants`, `googleOffered`, `ymdIST`; `MarketingScan` rows exist for both surfaces; `Customer` upserted; `WhatsappOptIn` row when the box was ticked; `Voucher` row `source: 'follow'`.
6. Set the restaurant's `settings.marketing.dailyGoogleTarget` to 1 in Mongo, generate twice → second generation shows no Google button (velocity smoothing works).

- [ ] **Step 4: Commit the seed script**

```bash
git add server/src/scripts/seed-marketing-kit-test.js
git commit -m "chore(marketing-kit): local seed script for marketing-tier demo restaurant"
```

---

## Self-Review Notes

- **Spec coverage (Plan 1 scope):** tier+gating (T1), settings (T2), review capture models + scan capture (T3), voucher + follow instant reward (T4, T6), anti-spam variance engine/similarity gate/negative openings/velocity smoothing/no-SEO rule (T5, T7), review engine endpoints with per-IP + per-restaurant + budget caps (T7), menu page + Today's Special + no dead ends (T8), full review UX + Instagram follow + voucher display + customer capture with opt-in (T9), E2E verification (T10). NOT in Plan 1 (by design): owner panel/redeem screen/assisted replies/Places refresh (Plan 2), superadmin wizard/QR PDFs/weekly report (Plan 3), points/referral/broadcasts/win-back/nudges/radar (Phase 2).
- **Real-review style anchors** (spec anti-spam layer item 2) depend on Places data landing in FinderRestaurant — deferred to Plan 2 where the Places client is built; the service signature (`recentTexts`) already accommodates extra anchor inputs later.
- **Type consistency check:** `issueVoucher` args match T6 usage; `generateReviewVariants(input, deps)` matches T7's `_generate` call; `upsertMarketingCustomer` exported in T6, used in T7; PWA api function names match between `marketingApi.js` and both pages; `ymdIST` naming consistent between model field and helper.
