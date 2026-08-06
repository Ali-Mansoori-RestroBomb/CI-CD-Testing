# Inventory Redesign — Slice 1 (Foundation) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the v2 inventory data model (`ingredients_v2`, `recipes_v2`, `stocklogs_v2`), a single stock write path that keeps `stock === Σ ledger` true at all times, and an idempotent per-outlet migration that refuses to run unless that invariant and a rule-count check both hold.

**Architecture:** New Mongoose models under `server/src/models/v2/` bound to `_v2` collections, so the existing system keeps running untouched. One service, `stockLedger.service.js`, is the only code permitted to change `Ingredient.stock` — it converts every change (including "set to counted value") into a signed delta and writes a matching ledger row in the same call, which is what makes the invariant hold by construction. A migration script copies and converts existing data, then verifies before anything reads it. No UI and no behaviour change in this slice.

**Tech Stack:** Node ≥20, ES modules, Mongoose 8, `node:test` + `mongodb-memory-server` for tests.

**Spec:** `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md`
**Worktree:** `/Users/dashdub/Documents/SaaS/inventory-redesign` · branch `feat/inventory-redesign` · merge target `test`

## Global Constraints

- **ES modules throughout the server** (`"type": "module"`). Use `import`/`export`, never `require`.
- **User-facing vocabulary never changes.** Spec §2. This slice ships no UI, but any string that could reach a screen or a report must use today's words: *Ingredients · All stock · Recipes & mixes · Stock links · Packaging rules · Take today's stock · Daily register · Restock · Order supplies · Purchase orders · Log waste · Suppliers · Reports · Stock report.*
- **The five ledger type names are fixed and must not be renamed:** `purchase`, `consumption`, `waste`, `adjustment`, `production`. They are printed as Stock Report columns.
- **The invariant:** `Ingredient.stock` ≡ Σ(`StockLog.quantity`) for that ingredient, at all times. Every task that writes stock must preserve it, and every test suite asserts it.
- **One write path.** Only `stockLedger.service.js` may write `stock`. No `$set`/`$inc` on `stock` anywhere else, including scripts.
- **Collection names during cutover carry a `_v2` suffix** (`ingredients_v2`, `recipes_v2`, `stocklogs_v2`). The suffix is dropped in Slice 7, so nothing outside `models/v2/` should hard-code it.
- **Mongo binary on this Mac:** prefix every test command with `MONGOMS_ARCH=arm64`, otherwise `mongodb-memory-server` fails with `spawn Unknown system error -88`.
- **Commit after every task.** Never push to `origin/main`; pushing `feat/inventory-redesign` to its own remote is fine.

---

### Task 1: Split the two test runners

The server has 340 `node:test` files and 50 `vitest` files. `npm test` runs `node --test src/**/*.test.js`, which fails on every vitest file. Fix this first — the rest of this plan depends on a test command you can trust.

**Files:**
- Modify: `server/package.json` (the `scripts` block, lines 7–18)

**Interfaces:**
- Consumes: nothing
- Produces: `npm run test:node`, `npm run test:vitest`, `npm test` (runs both)

- [ ] **Step 1: Confirm the breakage**

Run:
```bash
cd server && node --test "$(grep -rl "from 'vitest'" src --include='*.test.js' | head -1)" 2>&1 | tail -5
```
Expected: `# fail 1` — a vitest-style file cannot run under `node --test`.

- [ ] **Step 2: Replace the scripts block**

In `server/package.json`, replace the `"test"` line with these three:

```json
    "test": "npm run test:node && npm run test:vitest",
    "test:node": "node --test $(grep -rl \"from 'node:test'\" src --include='*.test.js')",
    "test:vitest": "vitest run $(grep -rL \"from 'node:test'\" src --include='*.test.js')",
```

Two deliberate choices here.

Splitting by file *content* rather than by path: vitest files live in `__tests__` directories, but so do 35 `node:test` files, so no path glob can separate them.

Selecting vitest by **complement** (`grep -L`, capital L — files that do NOT contain the pattern) rather than by grepping for `from 'vitest'`: `server/vitest.config.js` sets `globals: true`, so 13 vitest files call `test`, `expect` and `beforeAll` as bare globals and import nothing at all. A positive grep for `from 'vitest'` cannot see them, and they would silently never run. The complement partitions the set exactly — every file either contains `from 'node:test'` or does not.

- [ ] **Step 3: Verify the selectors partition the suite with no gap**

Run:
```bash
cd server && find src -name '*.test.js' | wc -l && grep -rl "from 'node:test'" src --include='*.test.js' | wc -l && grep -rL "from 'node:test'" src --include='*.test.js' | wc -l
```
Expected: `403`, `340`, `63`. The second and third **must sum exactly to the first** — that equality is the whole point of the check. Counts drift as tests are added; the equality does not.

Then confirm a globals-mode file is now selected:
```bash
cd server && grep -rL "from 'node:test'" src --include='*.test.js' | grep ConnectAuditLog
```
Expected: one path printed.

- [ ] **Step 4: Run one file through each runner**

Run:
```bash
cd server && MONGOMS_ARCH=arm64 npm run test:node -- --test-name-pattern='computeMaxServable' 2>&1 | tail -5
```
Expected: passes, `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add server/package.json
git commit -m "test(server): split node:test and vitest runners

npm test ran node --test over every *.test.js, which fails on the 50
vitest-style files. Split by file content — path cannot separate them,
since both styles live in __tests__ directories."
```

---

### Task 2: Ingredient v2 model

**Files:**
- Create: `server/src/models/v2/Ingredient.js`
- Test: `server/src/models/v2/Ingredient.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: default export `IngredientV2` — a Mongoose model bound to collection `ingredients_v2`. Fields used by later tasks: `restaurantId`, `name`, `unit`, `kind`, `stock`, `par`, `cost`, `yieldPercent`, `location`, `countCadence`, `isPackaging`, `isActive`, `legacyId`.

- [ ] **Step 1: Write the failing test**

Create `server/src/models/v2/Ingredient.test.js`:

```js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'ingredientV2Test' });
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('IngredientV2 schema', () => {
  it('(a) binds to the ingredients_v2 collection', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    assert.equal(Ingredient.collection.collectionName, 'ingredients_v2');
  });

  it('(b) defaults kind=bought, yieldPercent=100, countCadence=weekly, stock=0', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    const ing = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(),
      name: 'Milk',
      unit: 'litre',
    });
    assert.equal(ing.kind, 'bought');
    assert.equal(ing.yieldPercent, 100);
    assert.equal(ing.countCadence, 'weekly');
    assert.equal(ing.location, 'unassigned');
    assert.equal(ing.stock, 0);
    assert.equal(ing.isPackaging, false);
    assert.equal(ing.isActive, true);
  });

  it('(c) rejects a countCadence outside the allowed set', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    await assert.rejects(
      Ingredient.create({
        restaurantId: new mongoose.Types.ObjectId(),
        name: 'Rice',
        unit: 'kg',
        countCadence: 'hourly',
      }),
      /countCadence/,
    );
  });

  it('(d) rejects yieldPercent outside 1..100', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    await assert.rejects(
      Ingredient.create({
        restaurantId: new mongoose.Types.ObjectId(),
        name: 'Onion',
        unit: 'kg',
        yieldPercent: 0,
      }),
      /yieldPercent/,
    );
  });

  it('(e) stores a made ingredient with purchase pack fields', async () => {
    const { default: Ingredient } = await import('./Ingredient.js');
    const ing = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(),
      name: 'Coconut chutney',
      unit: 'kg',
      kind: 'made',
      purchaseUnit: 'sack',
      packSize: 9.6,
      packLabel: '9.6 kg sack',
    });
    assert.equal(ing.kind, 'made');
    assert.equal(ing.packSize, 9.6);
    assert.equal(ing.packLabel, '9.6 kg sack');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/models/v2/Ingredient.test.js`
Expected: FAIL — `Cannot find module './Ingredient.js'`.

- [ ] **Step 3: Write the model**

Create `server/src/models/v2/Ingredient.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Ingredient (v2) — absorbs the legacy `Ingredient` AND `Preparation`.
 * A "mix" is simply kind: 'made'; its bill of materials lives in
 * recipes_v2 as a document with scope 'production'.
 *
 * `stock` is a cache of the ledger, never an independent source of truth:
 * Ingredient.stock === sum(StockLogV2.quantity) for this ingredient, always.
 * Only stockLedger.service.js may write it.
 */
const IngredientSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true, trim: true },
    unit: { type: String, required: true, trim: true },

    kind: { type: String, enum: ['bought', 'made'], default: 'bought' },

    // buying
    purchaseUnit: { type: String, trim: true },
    packSize: { type: Number },              // recipe units in one purchase unit
    packLabel: { type: String, trim: true }, // "9.6 kg sack"
    cost: { type: Number, default: 0 },      // per stock unit

    // control
    par: { type: Number, default: 0 },
    suggestedPar: { type: Number, default: null },
    suggestedParAt: { type: Date, default: null },
    suggestedParBasis: { type: String, default: null },

    // new in v2 (spec §4)
    yieldPercent: { type: Number, default: 100, min: 1, max: 100 },
    location: { type: String, default: 'unassigned', trim: true },
    countCadence: {
      type: String,
      enum: ['daily', 'weekly', 'monthly', 'never'],
      default: 'weekly',
    },

    isPackaging: { type: Boolean, default: false },
    stock: { type: Number, default: 0 },

    category: { type: String, default: 'Other', trim: true },
    categoryId: { type: Schema.Types.ObjectId, ref: 'IngredientCategory', default: null },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier' },
    expiryDate: { type: Date, default: null },
    isActive: { type: Boolean, default: true },

    /** _id of the legacy ingredient or preparation this row came from. Migration idempotency. */
    // No `default: null` — an explicit BSON null counts as present, which would
    // neutralise the sparse index below. Unset must mean genuinely absent.
    legacyId: { type: Schema.Types.ObjectId },
    legacySource: { type: String, enum: ['ingredient', 'preparation', null], default: null },
  },
  { timestamps: true },
);

IngredientSchema.index({ restaurantId: 1, isActive: 1 });
IngredientSchema.index({ restaurantId: 1, location: 1, name: 1 });
IngredientSchema.index({ restaurantId: 1, legacyId: 1 }, { sparse: true });

export default mongoose.model('IngredientV2', IngredientSchema, 'ingredients_v2');
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/models/v2/Ingredient.test.js`
Expected: PASS — `# pass 6`, `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/v2/Ingredient.js server/src/models/v2/Ingredient.test.js
git commit -m "feat(inventory-v2): Ingredient model absorbing Preparation

kind: made replaces Preparation. Adds the four fields from the industry
research — yieldPercent, location, countCadence — plus legacyId for
idempotent migration."
```

---

### Task 3: Recipe v2 model

**Files:**
- Create: `server/src/models/v2/Recipe.js`
- Test: `server/src/models/v2/Recipe.test.js`

**Interfaces:**
- Consumes: `IngredientV2` (Task 2) for line references
- Produces: default export `RecipeV2`, collection `recipes_v2`. Fields later tasks rely on: `scope`, `match`, `lines[].ingredientId`, `lines[].qty`, `lines[].unit`, `lines[].variants[]`, `yield`. Unique index on `(restaurantId, scope, match)`.

- [ ] **Step 1: Write the failing test**

Create `server/src/models/v2/Recipe.test.js`:

```js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'recipeV2Test' });
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('RecipeV2 schema', () => {
  it('(a) binds to the recipes_v2 collection', async () => {
    const { default: Recipe } = await import('./Recipe.js');
    assert.equal(Recipe.collection.collectionName, 'recipes_v2');
  });

  it('(b) accepts every scope in the spec', async () => {
    const { default: Recipe } = await import('./Recipe.js');
    const rid = new mongoose.Types.ObjectId();
    const scopes = ['item', 'option', 'category', 'bill', 'order_type', 'production'];
    for (const scope of scopes) {
      const doc = await Recipe.create({
        restaurantId: rid, scope, match: `m-${scope}`, lines: [],
      });
      assert.equal(doc.scope, scope);
    }
  });

  it('(c) rejects an unknown scope', async () => {
    const { default: Recipe } = await import('./Recipe.js');
    await assert.rejects(
      Recipe.create({
        restaurantId: new mongoose.Types.ObjectId(),
        scope: 'table',
        match: 'x',
      }),
      /scope/,
    );
  });

  it('(d) enforces one recipe per (restaurantId, scope, match)', async () => {
    const { default: Recipe } = await import('./Recipe.js');
    await Recipe.syncIndexes();
    const rid = new mongoose.Types.ObjectId();
    await Recipe.create({ restaurantId: rid, scope: 'item', match: 'dosa' });
    await assert.rejects(
      Recipe.create({ restaurantId: rid, scope: 'item', match: 'dosa' }),
      (err) => err.code === 11000,
    );
  });

  it('(e) stores lines with variants', async () => {
    const { default: Recipe } = await import('./Recipe.js');
    const rid = new mongoose.Types.ObjectId();
    const ingId = new mongoose.Types.ObjectId();
    const doc = await Recipe.create({
      restaurantId: rid,
      scope: 'item',
      match: 'masala-dosa',
      lines: [
        {
          ingredientId: ingId,
          qty: 100,
          unit: 'g',
          variants: [{ key: 'half', label: 'Half', qty: 60 }],
        },
      ],
    });
    assert.equal(doc.lines[0].qty, 100);
    assert.equal(doc.lines[0].unit, 'g');
    assert.equal(doc.lines[0].variants[0].qty, 60);
    assert.equal(doc.lines[0].variants[0].label, 'Half');
  });

  it('(f) a bill-scope recipe needs no match value', async () => {
    const { default: Recipe } = await import('./Recipe.js');
    const doc = await Recipe.create({
      restaurantId: new mongoose.Types.ObjectId(),
      scope: 'bill',
    });
    assert.equal(doc.match, '');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/models/v2/Recipe.test.js`
Expected: FAIL — `Cannot find module './Recipe.js'`.

- [ ] **Step 3: Write the model**

Create `server/src/models/v2/Recipe.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

const VariantQtySchema = new Schema(
  {
    key: { type: String },
    label: { type: String },
    qty: { type: Number },
  },
  { _id: false },
);

const LineSchema = new Schema(
  {
    ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', required: true },
    qty: { type: Number, required: true },
    unit: { type: String },
    variants: { type: [VariantQtySchema], default: undefined },
  },
  { _id: false },
);

/**
 * Recipe (v2) — the single expression of "this consumes that".
 *
 * Absorbs legacy Recipe, MenuItem.stockLink, Preparation-on-modifier,
 * modifier ingredientLink, PackagingRule and Ingredient.productionRecipe.
 *
 * `match` is stored as a string so one field can hold a menuItemId, an
 * option label, a categoryId, an orderType or an ingredientId. Callers
 * stringify ObjectIds before querying.
 *
 * The unique (restaurantId, scope, match) index is load-bearing: it is what
 * makes the legacy recipe-vs-stockLink precedence problem impossible, and
 * what stops one editor silently overwriting another's units.
 */
const RecipeSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    scope: {
      type: String,
      enum: ['item', 'option', 'category', 'bill', 'order_type', 'production'],
      required: true,
    },
    match: { type: String, default: '', trim: true },
    lines: { type: [LineSchema], default: [] },
    /** Batch divisor. Production scope only; 1 elsewhere. */
    yield: { type: Number, default: 1, min: 0.01 },

    // No `default: null` — an explicit BSON null counts as present, which would
    // neutralise the sparse index below. Unset must mean genuinely absent.
    legacyId: { type: Schema.Types.ObjectId },
    legacySource: {
      type: String,
      enum: ['recipe', 'stock_link', 'preparation_link', 'ingredient_link', 'packaging_rule', 'production_recipe', null],
      default: null,
    },
  },
  { timestamps: true },
);

RecipeSchema.index({ restaurantId: 1, scope: 1, match: 1 }, { unique: true });
RecipeSchema.index({ restaurantId: 1, 'lines.ingredientId': 1 });

export default mongoose.model('RecipeV2', RecipeSchema, 'recipes_v2');
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/models/v2/Recipe.test.js`
Expected: PASS — `# pass 6`, `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/v2/Recipe.js server/src/models/v2/Recipe.test.js
git commit -m "feat(inventory-v2): Recipe model with scope, absorbing five link types

Unique (restaurantId, scope, match) is load-bearing — it makes the
recipe-vs-stockLink precedence problem structurally impossible."
```

---

### Task 4: StockLog v2 model

**Files:**
- Create: `server/src/models/v2/StockLog.js`
- Test: `server/src/models/v2/StockLog.test.js`

**Interfaces:**
- Consumes: nothing
- Produces: default export `StockLogV2`, collection `stocklogs_v2`. Fields later tasks rely on: `restaurantId`, `ingredientId`, `type`, `quantity` (signed), `referenceType`, `referenceId`, `performedBy`, `note`.

- [ ] **Step 1: Write the failing test**

Create `server/src/models/v2/StockLog.test.js`:

```js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockLogV2Test' });
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('StockLogV2 schema', () => {
  it('(a) binds to the stocklogs_v2 collection', async () => {
    const { default: StockLog } = await import('./StockLog.js');
    assert.equal(StockLog.collection.collectionName, 'stocklogs_v2');
  });

  it('(b) keeps the five legacy type names unchanged', async () => {
    const { default: StockLog } = await import('./StockLog.js');
    const allowed = StockLog.schema.path('type').enumValues;
    assert.deepEqual(
      [...allowed].sort(),
      ['adjustment', 'consumption', 'production', 'purchase', 'waste'],
    );
  });

  it('(c) rejects a renamed type', async () => {
    const { default: StockLog } = await import('./StockLog.js');
    await assert.rejects(
      StockLog.create({
        restaurantId: new mongoose.Types.ObjectId(),
        ingredientId: new mongoose.Types.ObjectId(),
        type: 'receive',
        quantity: 1,
      }),
      /type/,
    );
  });

  it('(d) stores a negative quantity for consumption', async () => {
    const { default: StockLog } = await import('./StockLog.js');
    const row = await StockLog.create({
      restaurantId: new mongoose.Types.ObjectId(),
      ingredientId: new mongoose.Types.ObjectId(),
      type: 'consumption',
      quantity: -2.5,
      referenceType: 'order',
    });
    assert.equal(row.quantity, -2.5);
    assert.equal(row.referenceType, 'order');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/models/v2/StockLog.test.js`
Expected: FAIL — `Cannot find module './StockLog.js'`.

- [ ] **Step 3: Write the model**

Create `server/src/models/v2/StockLog.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * StockLog (v2) — the append-only ledger. Sum of `quantity` for an
 * ingredient IS that ingredient's stock; see stockLedger.service.js.
 *
 * The five type names are deliberately unchanged from v1: they are already
 * printed as Stock Report columns (Purchased · Consumed · Wasted ·
 * Adjusted · Produced). Renaming them would break a report people read.
 */
const StockLogSchema = new Schema(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    ingredientId: { type: Schema.Types.ObjectId, ref: 'IngredientV2', required: true },
    type: {
      type: String,
      enum: ['purchase', 'consumption', 'waste', 'adjustment', 'production'],
      required: true,
    },
    /** Signed. Negative for consumption and waste, positive for purchase and production. */
    quantity: { type: Number, required: true },
    unit: { type: String },
    referenceType: {
      type: String,
      enum: [
        'order', 'order_cancel', 'purchase_order', 'preparation', 'waste_log',
        'stock_take', 'manual', 'daily_stock', 'expense', 'expense_void',
        'opening_balance', 'migration',
      ],
    },
    referenceId: { type: Schema.Types.ObjectId },
    note: { type: String, maxlength: 500 },
    performedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

StockLogSchema.index({ restaurantId: 1, createdAt: -1 });
StockLogSchema.index({ restaurantId: 1, ingredientId: 1, createdAt: -1 });

export default mongoose.model('StockLogV2', StockLogSchema, 'stocklogs_v2');
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/models/v2/StockLog.test.js`
Expected: PASS — `# pass 4`, `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add server/src/models/v2/StockLog.js server/src/models/v2/StockLog.test.js
git commit -m "feat(inventory-v2): StockLog ledger, type names unchanged

Adds opening_balance and migration reference types; the five type names
stay as-is because they are Stock Report column headings."
```

---

### Task 5: `applyStockChange` — the one write path

Every change, including "set to the counted figure", becomes a signed delta applied with `$inc` **and** a matching ledger row, written in the same call. That is what makes the invariant hold rather than merely being asserted.

**Files:**
- Create: `server/src/services/v2/stockLedger.service.js`
- Test: `server/src/services/v2/stockLedger.service.test.js`

**Interfaces:**
- Consumes: `IngredientV2` (Task 2), `StockLogV2` (Task 4)
- Produces:
  - `applyStockChange(restaurantId, changes, meta) → Promise<{ applied: number, entries: Array<{ ingredientId: string, delta: number }> }>`
    - `changes`: `Array<{ ingredientId: string|ObjectId, delta?: number, set?: number }>`
    - `meta`: `{ type: 'purchase'|'consumption'|'waste'|'adjustment'|'production', referenceType?: string, referenceId?: ObjectId, performedBy?: string|ObjectId, note?: string }`

- [ ] **Step 1: Write the failing test**

Create `server/src/services/v2/stockLedger.service.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, svc;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockLedgerTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  svc = await import('./stockLedger.service.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Ingredient.deleteMany({});
  await StockLog.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();

async function makeIngredient(stock = 0) {
  return Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock });
}

describe('applyStockChange', () => {
  it('(a) a positive delta raises stock and writes one purchase row', async () => {
    const ing = await makeIngredient(10);
    const res = await svc.applyStockChange(
      RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' },
    );
    assert.equal(res.applied, 1);
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 15);
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].quantity, 5);
    assert.equal(rows[0].type, 'purchase');
  });

  it('(b) a negative delta lowers stock and writes a negative row', async () => {
    const ing = await makeIngredient(10);
    await svc.applyStockChange(
      RID, [{ ingredientId: ing._id, delta: -3 }], { type: 'consumption' },
    );
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 7);
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(rows[0].quantity, -3);
  });

  it('(c) `set` is converted to a delta, so stock and ledger stay in step', async () => {
    const ing = await makeIngredient(10);
    await svc.applyStockChange(
      RID, [{ ingredientId: ing._id, set: 4 }], { type: 'adjustment' },
    );
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 4);
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].quantity, -6, 'ledger records the delta, not the target');
  });

  it('(d) a zero-effect change writes nothing', async () => {
    const ing = await makeIngredient(10);
    const res = await svc.applyStockChange(
      RID, [{ ingredientId: ing._id, set: 10 }], { type: 'adjustment' },
    );
    assert.equal(res.applied, 0);
    assert.equal(await StockLog.countDocuments({ ingredientId: ing._id }), 0);
  });

  it('(e) rejects a type outside the five', async () => {
    const ing = await makeIngredient(10);
    await assert.rejects(
      svc.applyStockChange(RID, [{ ingredientId: ing._id, delta: 1 }], { type: 'receive' }),
      /type must be one of/,
    );
  });

  it('(f) will not touch an ingredient belonging to another restaurant', async () => {
    const ing = await makeIngredient(10);
    const otherRid = new mongoose.Types.ObjectId();
    const res = await svc.applyStockChange(
      otherRid, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' },
    );
    assert.equal(res.applied, 0);
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 10, 'cross-tenant write must be a no-op');
  });

  it('(h) an invalid referenceType throws BEFORE stock or ledger is touched', async () => {
    const ing = await makeIngredient(10);
    await assert.rejects(
      svc.applyStockChange(
        RID,
        [{ ingredientId: ing._id, delta: 5 }],
        { type: 'purchase', referenceType: 'not_a_real_reference' },
      ),
      /referenceType/,
    );
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 10, 'stock must not move when the ledger row is invalid');
    assert.equal(await StockLog.countDocuments({ ingredientId: ing._id }), 0);
  });

  it('(i) an over-long note throws before either write', async () => {
    const ing = await makeIngredient(10);
    await assert.rejects(
      svc.applyStockChange(
        RID,
        [{ ingredientId: ing._id, delta: 5 }],
        { type: 'purchase', note: 'x'.repeat(501) },
      ),
      /note/,
    );
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 10);
    assert.equal(await StockLog.countDocuments({ ingredientId: ing._id }), 0);
  });

  it('(g) after a mixed batch, stock still equals the ledger sum', async () => {
    const a = await makeIngredient(10);
    const b = await Ingredient.create({ restaurantId: RID, name: 'Rice', unit: 'kg', stock: 2 });
    await svc.applyStockChange(
      RID,
      [{ ingredientId: a._id, delta: -4 }, { ingredientId: b._id, set: 7 }],
      { type: 'adjustment' },
    );
    for (const id of [a._id, b._id]) {
      const ing = await Ingredient.findById(id).lean();
      const rows = await StockLog.find({ ingredientId: id }).lean();
      const sum = rows.reduce((s, r) => s + r.quantity, 0);
      // seeded stock has no ledger row here, so compare movement not absolute
      const seeded = String(id) === String(a._id) ? 10 : 2;
      assert.equal(ing.stock, seeded + sum);
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/stockLedger.service.test.js`
Expected: FAIL — `Cannot find module './stockLedger.service.js'`.

- [ ] **Step 3: Write the service**

Create `server/src/services/v2/stockLedger.service.js`:

```js
import mongoose from 'mongoose';
import Ingredient from '../../models/v2/Ingredient.js';
import StockLog from '../../models/v2/StockLog.js';

const LEDGER_TYPES = ['purchase', 'consumption', 'waste', 'adjustment', 'production'];

/** Rounding guard — stock quantities are meaningful to 3 decimal places. */
const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function toObjectId(id) {
  if (!id) return null;
  if (id instanceof mongoose.Types.ObjectId) return id;
  if (mongoose.Types.ObjectId.isValid(String(id))) return new mongoose.Types.ObjectId(String(id));
  return null;
}

/**
 * The ONLY function permitted to change Ingredient.stock.
 *
 * Every change is expressed as a signed delta and applied with $inc, while a
 * matching ledger row is inserted in the same call. `set` (used by counts) is
 * resolved to `target - prior` first, so the invariant
 *
 *     Ingredient.stock === sum(StockLog.quantity)
 *
 * holds by construction rather than by convention.
 *
 * @param {string|ObjectId} restaurantId
 * @param {Array<{ ingredientId: string|ObjectId, delta?: number, set?: number }>} changes
 * @param {{ type: string, referenceType?: string, referenceId?: any,
 *           performedBy?: string|ObjectId, note?: string }} meta
 * @returns {Promise<{ applied: number, entries: Array<{ ingredientId: string, delta: number }> }>}
 */
export async function applyStockChange(restaurantId, changes, meta = {}) {
  if (!LEDGER_TYPES.includes(meta.type)) {
    throw new Error(`applyStockChange: type must be one of ${LEDGER_TYPES.join(', ')}`);
  }
  const rid = toObjectId(restaurantId);
  if (!rid || !Array.isArray(changes) || changes.length === 0) {
    return { applied: 0, entries: [] };
  }

  // Only ingredients that belong to this restaurant may be touched.
  const requestedIds = changes.map((c) => toObjectId(c.ingredientId)).filter(Boolean);
  const owned = await Ingredient.find({ _id: { $in: requestedIds }, restaurantId: rid })
    .select('_id stock')
    .lean();
  const priorById = new Map(owned.map((i) => [String(i._id), Number(i.stock) || 0]));

  // Resolve every change to a signed delta.
  const entries = [];
  for (const c of changes) {
    const id = toObjectId(c.ingredientId);
    if (!id || !priorById.has(String(id))) continue;
    let delta;
    if (c.set !== undefined) {
      const target = Number(c.set);
      if (!Number.isFinite(target)) continue;
      delta = round3(target - priorById.get(String(id)));
    } else {
      delta = round3(c.delta);
    }
    if (!Number.isFinite(delta) || delta === 0) continue;
    entries.push({ ingredientId: String(id), delta });
  }
  if (entries.length === 0) return { applied: 0, entries: [] };

  const performedBy = toObjectId(meta.performedBy) || undefined;
  const rows = entries.map((e) => ({
    restaurantId: rid,
    ingredientId: new mongoose.Types.ObjectId(e.ingredientId),
    type: meta.type,
    quantity: e.delta,
    referenceType: meta.referenceType,
    referenceId: toObjectId(meta.referenceId) || undefined,
    performedBy,
    note: meta.note,
  }));

  // Validate every ledger row BEFORE either collection is touched. bulkWrite's
  // $inc runs no validators while insertMany does, so without this a bad
  // referenceType or an overlong note would move stock and then fail to record
  // it — breaking the one invariant this module exists to hold.
  for (const row of rows) {
    const err = new StockLog(row).validateSync();
    if (err) throw err;
  }

  // Ledger first, stock second. `stock` is a cache of the ledger, so if the pair
  // is interrupted the ledger must be the survivor: a stale cache is detectable
  // by verifyLedgerInvariant and repairable by recomputation, whereas stock with
  // no ledger row is neither.
  await StockLog.insertMany(rows, { ordered: true });

  await Ingredient.bulkWrite(
    entries.map((e) => ({
      updateOne: {
        filter: { _id: new mongoose.Types.ObjectId(e.ingredientId), restaurantId: rid },
        update: { $inc: { stock: e.delta } },
      },
    })),
    { ordered: false },
  );

  return { applied: entries.length, entries };
}

export { LEDGER_TYPES };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/stockLedger.service.test.js`
Expected: PASS — `# pass 9`, `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/stockLedger.service.js server/src/services/v2/stockLedger.service.test.js
git commit -m "feat(inventory-v2): applyStockChange, the single stock write path

set is resolved to target-minus-prior and applied with \$inc alongside its
ledger row, so stock and ledger cannot diverge. Cross-tenant writes no-op."
```

---

### Task 6: `createIngredient` writes an opening row

This closes the hole that makes `reopenDailyStock` destructive today: legacy ingredients are created with an opening `currentStock` and no ledger row, so recomputing stock from the ledger wipes them.

**Files:**
- Modify: `server/src/services/v2/stockLedger.service.js`
- Modify: `server/src/services/v2/stockLedger.service.test.js`

**Interfaces:**
- Consumes: `applyStockChange` (Task 5)
- Produces: `createIngredient(restaurantId, fields) → Promise<IngredientV2 document>`

- [ ] **Step 1: Write the failing test**

Append to `server/src/services/v2/stockLedger.service.test.js`:

```js
describe('createIngredient', () => {
  it('(a) an opening stock of 0 writes no ledger row', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Salt', unit: 'kg' });
    assert.equal(ing.stock, 0);
    assert.equal(await StockLog.countDocuments({ ingredientId: ing._id }), 0);
  });

  it('(b) a non-zero opening stock writes one opening_balance purchase row', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Sugar', unit: 'kg', stock: 8 });
    // The document is created with stock 0 and the opening applied as a delta,
    // so the returned object must be corrected to reflect it — callers in
    // Tasks 8-11 read .stock straight off this return value.
    assert.equal(ing.stock, 8, 'returned document must reflect the applied opening');
    const fresh = await Ingredient.findById(ing._id).lean();
    assert.equal(fresh.stock, 8);
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].quantity, 8);
    assert.equal(rows[0].type, 'purchase');
    assert.equal(rows[0].referenceType, 'opening_balance');
  });

  it('(c) the invariant holds immediately after creation', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Ghee', unit: 'kg', stock: 3.5 });
    assert.equal(ing.stock, 3.5, 'returned document must reflect the applied opening');
    const fresh = await Ingredient.findById(ing._id).lean();
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    const sum = rows.reduce((s, r) => s + r.quantity, 0);
    assert.equal(fresh.stock, sum);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/stockLedger.service.test.js`
Expected: FAIL — `svc.createIngredient is not a function`.

- [ ] **Step 3: Add the function**

Append to `server/src/services/v2/stockLedger.service.js`:

```js
/**
 * Create an ingredient such that the ledger invariant holds from the first
 * second. The document is always written with stock 0; any opening balance is
 * then applied through applyStockChange, which produces the matching row.
 *
 * Creating an ingredient with a stock figure and no ledger row is exactly the
 * defect that makes the legacy register reopen destructive. Do not bypass this.
 *
 * @param {string|ObjectId} restaurantId
 * @param {object} fields - IngredientV2 fields; `stock` is treated as the opening balance
 * @returns {Promise<import('mongoose').Document>}
 */
export async function createIngredient(restaurantId, fields = {}) {
  const rid = toObjectId(restaurantId);
  if (!rid) throw new Error('createIngredient: restaurantId is required');

  const opening = round3(fields.stock);
  const doc = await Ingredient.create({ ...fields, restaurantId: rid, stock: 0 });

  if (opening !== 0) {
    await applyStockChange(rid, [{ ingredientId: doc._id, delta: opening }], {
      type: 'purchase',
      referenceType: 'opening_balance',
      note: 'Opening balance',
    });
    doc.stock = opening;
  }
  return doc;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/stockLedger.service.test.js`
Expected: PASS — `# pass 12`, `# fail 0` (9 from Task 5 plus 3 here).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/stockLedger.service.js server/src/services/v2/stockLedger.service.test.js
git commit -m "feat(inventory-v2): createIngredient writes an opening_balance row

Legacy ingredients carry stock with no ledger row, which is why reopening
a register wipes them. Creation now goes through the ledger."
```

---

### Task 7: `verifyLedgerInvariant`

The audit check used by every later test suite and by the migration's abort gate.

**Files:**
- Modify: `server/src/services/v2/stockLedger.service.js`
- Modify: `server/src/services/v2/stockLedger.service.test.js`

**Interfaces:**
- Consumes: `IngredientV2`, `StockLogV2`
- Produces: `verifyLedgerInvariant(restaurantId) → Promise<{ ok: boolean, checked: number, mismatches: Array<{ ingredientId: string, name: string, stock: number, ledgerSum: number }> }>`

- [ ] **Step 1: Write the failing test**

Append to `server/src/services/v2/stockLedger.service.test.js`:

```js
describe('verifyLedgerInvariant', () => {
  it('(a) reports ok for ingredients created through the service', async () => {
    await svc.createIngredient(RID, { name: 'Tea', unit: 'kg', stock: 5 });
    await svc.createIngredient(RID, { name: 'Coffee', unit: 'kg', stock: 0 });
    const res = await svc.verifyLedgerInvariant(RID);
    assert.equal(res.ok, true);
    assert.equal(res.checked, 2);
    assert.deepEqual(res.mismatches, []);
  });

  it('(b) catches an ingredient whose stock was written behind the ledger', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Cocoa', unit: 'kg', stock: 2 });
    await Ingredient.updateOne({ _id: ing._id }, { $set: { stock: 99 } }); // simulates a bypass
    const res = await svc.verifyLedgerInvariant(RID);
    assert.equal(res.ok, false);
    assert.equal(res.mismatches.length, 1);
    assert.equal(res.mismatches[0].stock, 99);
    assert.equal(res.mismatches[0].ledgerSum, 2);
    assert.equal(res.mismatches[0].name, 'Cocoa');
  });

  it('(c) tolerates floating-point noise below 0.001', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Yeast', unit: 'kg', stock: 1 });
    await Ingredient.updateOne({ _id: ing._id }, { $set: { stock: 1.0000001 } });
    const res = await svc.verifyLedgerInvariant(RID);
    assert.equal(res.ok, true);
  });

  it('(d) scopes to one restaurant', async () => {
    const otherRid = new mongoose.Types.ObjectId();
    await svc.createIngredient(RID, { name: 'Flour', unit: 'kg', stock: 1 });
    await svc.createIngredient(otherRid, { name: 'Flour', unit: 'kg', stock: 1 });
    const res = await svc.verifyLedgerInvariant(RID);
    assert.equal(res.checked, 1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/stockLedger.service.test.js`
Expected: FAIL — `svc.verifyLedgerInvariant is not a function`.

- [ ] **Step 3: Add the function**

Append to `server/src/services/v2/stockLedger.service.js`:

```js
/** Anything smaller than this is float noise, not drift. */
const INVARIANT_TOLERANCE = 0.001;

/**
 * Audit: does Ingredient.stock still equal the sum of its ledger rows?
 *
 * This is the single check that would have caught the reopen-register
 * corruption, the missing opening balance, and the aggregator deduction leak.
 * Call it after every operation in tests, and as a migration abort gate.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<{ ok: boolean, checked: number,
 *   mismatches: Array<{ ingredientId: string, name: string, stock: number, ledgerSum: number }> }>}
 */
export async function verifyLedgerInvariant(restaurantId) {
  const rid = toObjectId(restaurantId);
  if (!rid) return { ok: false, checked: 0, mismatches: [] };

  const ingredients = await Ingredient.find({ restaurantId: rid }).select('_id name stock').lean();
  if (ingredients.length === 0) return { ok: true, checked: 0, mismatches: [] };

  const sums = await StockLog.aggregate([
    { $match: { restaurantId: rid } },
    { $group: { _id: '$ingredientId', total: { $sum: '$quantity' } } },
  ]);
  const sumById = new Map(sums.map((s) => [String(s._id), Number(s.total) || 0]));

  const mismatches = [];
  for (const ing of ingredients) {
    const stock = Number(ing.stock) || 0;
    const ledgerSum = sumById.get(String(ing._id)) || 0;
    if (Math.abs(stock - ledgerSum) > INVARIANT_TOLERANCE) {
      mismatches.push({
        ingredientId: String(ing._id),
        name: ing.name,
        stock: round3(stock),
        ledgerSum: round3(ledgerSum),
      });
    }
  }
  return { ok: mismatches.length === 0, checked: ingredients.length, mismatches };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/services/v2/stockLedger.service.test.js`
Expected: PASS — `# pass 18`, `# fail 0` (12 from Tasks 5-6 plus 6 here).

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/stockLedger.service.js server/src/services/v2/stockLedger.service.test.js
git commit -m "feat(inventory-v2): verifyLedgerInvariant audit

Returns per-ingredient drift between stock and ledger sum. Used as the
migration abort gate and asserted after every operation in tests."
```

---

### Task 8: Migrate ingredients and preparations

**Files:**
- Create: `server/src/scripts/migrate-inventory-v2.js`
- Test: `server/src/scripts/migrate-inventory-v2.test.js`

**Interfaces:**
- Consumes: `createIngredient`, `verifyLedgerInvariant` (Tasks 6–7)
- Produces: `migrateIngredients(restaurantId) → Promise<{ created: number, skipped: number }>`

Note: legacy `Preparation.price` is **not** carried over. The add-on charge already lives on the menu modifier option; the spec chose to fold Preparations in without a price field.

- [ ] **Step 1: Write the failing test**

Create `server/src/scripts/migrate-inventory-v2.test.js`:

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, LegacyIngredient, LegacyPreparation, IngredientV2, StockLogV2, mig, svc;

const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'migrateInvV2Test' });
  LegacyIngredient = (await import('../models/Ingredient.js')).default;
  LegacyPreparation = (await import('../models/Preparation.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  StockLogV2 = (await import('../models/v2/StockLog.js')).default;
  svc = await import('../services/v2/stockLedger.service.js');
  mig = await import('./migrate-inventory-v2.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    LegacyIngredient.deleteMany({}), LegacyPreparation.deleteMany({}),
    IngredientV2.deleteMany({}), StockLogV2.deleteMany({}),
  ]);
});

describe('migrateIngredients', () => {
  it('(a) copies a bought ingredient, renaming the legacy fields', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Milk', unit: 'litre',
      currentStock: 12, minimumStock: 5, costPerUnit: 60,
      purchase: { unit: 'crate', stockPerUnit: 12, packLabel: '12 L crate' },
    });
    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 1);
    const v2 = await IngredientV2.findOne({ restaurantId: RID, name: 'Milk' }).lean();
    assert.equal(v2.stock, 12);
    assert.equal(v2.par, 5);
    assert.equal(v2.cost, 60);
    assert.equal(v2.purchaseUnit, 'crate');
    assert.equal(v2.packSize, 12);
    assert.equal(v2.packLabel, '12 L crate');
    assert.equal(v2.kind, 'bought');
    assert.equal(v2.legacySource, 'ingredient');
  });

  it('(b) writes an opening_balance row so the invariant holds', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Rice', unit: 'kg', currentStock: 30,
    });
    await mig.migrateIngredients(RID);
    const inv = await svc.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
    const v2 = await IngredientV2.findOne({ name: 'Rice' }).lean();
    const rows = await StockLogV2.find({ ingredientId: v2._id }).lean();
    assert.equal(rows[0].referenceType, 'opening_balance');
  });

  it('(c) converts a Preparation into a made ingredient', async () => {
    await LegacyPreparation.create({
      restaurantId: RID, name: 'Coconut chutney', yield: 10, price: 20, isActive: true,
    });
    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 1);
    const v2 = await IngredientV2.findOne({ name: 'Coconut chutney' }).lean();
    assert.equal(v2.kind, 'made');
    assert.equal(v2.legacySource, 'preparation');
    assert.equal(v2.stock, 0, 'preparations hold no stock today');
    assert.equal(v2.price, undefined, 'Preparation.price is intentionally dropped');
  });

  it('(d) is idempotent — a second run creates nothing', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Sugar', unit: 'kg', currentStock: 4,
    });
    await mig.migrateIngredients(RID);
    const second = await mig.migrateIngredients(RID);
    assert.equal(second.created, 0);
    assert.equal(second.skipped, 1);
    assert.equal(await IngredientV2.countDocuments({ restaurantId: RID }), 1);
  });

  it('(e) does not migrate another restaurant\'s ingredients', async () => {
    await LegacyIngredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Elsewhere', unit: 'kg', currentStock: 1,
    });
    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/migrate-inventory-v2.test.js`
Expected: FAIL — `Cannot find module './migrate-inventory-v2.js'`.

- [ ] **Step 3: Write the migration**

Create `server/src/scripts/migrate-inventory-v2.js`:

```js
import mongoose from 'mongoose';
import LegacyIngredient from '../models/Ingredient.js';
import LegacyPreparation from '../models/Preparation.js';
import IngredientV2 from '../models/v2/Ingredient.js';
import { createIngredient } from '../services/v2/stockLedger.service.js';

/**
 * Seed a count cadence from stock value: expensive stock is counted often,
 * dry goods rarely. Owners can change it afterwards; this is only a starting
 * point so nobody faces 200 blank cadence fields on day one.
 */
function seedCadence(ing) {
  if (ing.isPackaging) return 'monthly';
  const value = (Number(ing.currentStock) || 0) * (Number(ing.costPerUnit) || 0);
  if (value >= 5000) return 'daily';
  if (value >= 500) return 'weekly';
  return 'monthly';
}

/**
 * Copy legacy ingredients AND preparations into ingredients_v2.
 * Idempotent: rows already carrying a matching legacyId are skipped.
 *
 * Opening balances go through createIngredient, so every migrated row has a
 * ledger entry and the invariant holds before anything reads the collection.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<{ created: number, skipped: number }>}
 */
export async function migrateIngredients(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  let created = 0;
  let skipped = 0;

  const existing = await IngredientV2.find({ restaurantId: rid })
    .select('legacyId')
    .lean();
  const done = new Set(existing.map((e) => String(e.legacyId)));

  const legacyIngredients = await LegacyIngredient.find({ restaurantId: rid }).lean();
  for (const ing of legacyIngredients) {
    if (done.has(String(ing._id))) { skipped++; continue; }
    await createIngredient(rid, {
      name: ing.name,
      unit: ing.unit,
      kind: ing.kind === 'made' ? 'made' : 'bought',
      purchaseUnit: ing.purchase?.unit,
      packSize: ing.purchase?.stockPerUnit,
      packLabel: ing.purchase?.packLabel,
      cost: ing.costPerUnit || 0,
      par: ing.minimumStock || 0,
      suggestedPar: ing.suggestedMinimumStock ?? null,
      suggestedParAt: ing.suggestedMinimumStockAt ?? null,
      suggestedParBasis: ing.suggestedMinimumStockBasis ?? null,
      yieldPercent: 100,
      location: 'unassigned',
      countCadence: seedCadence(ing),
      isPackaging: ing.isPackaging === true,
      category: ing.category || 'Other',
      categoryId: ing.categoryId || null,
      supplierId: ing.supplierId,
      expiryDate: ing.expiryDate || null,
      isActive: ing.isActive !== false,
      stock: Number(ing.currentStock) || 0,
      legacyId: ing._id,
      legacySource: 'ingredient',
    });
    created++;
  }

  // Preparations become made ingredients. They hold no stock today, so they
  // start at zero and are stocked by their first production batch.
  const preparations = await LegacyPreparation.find({ restaurantId: rid }).lean();
  for (const prep of preparations) {
    if (done.has(String(prep._id))) { skipped++; continue; }
    await createIngredient(rid, {
      name: prep.name,
      unit: 'piece',
      kind: 'made',
      cost: prep.calculatedCost || 0,
      yieldPercent: 100,
      location: 'unassigned',
      countCadence: 'weekly',
      category: prep.category || 'Other',
      isActive: prep.isActive !== false,
      stock: 0,
      legacyId: prep._id,
      legacySource: 'preparation',
    });
    created++;
  }

  return { created, skipped };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/migrate-inventory-v2.test.js`
Expected: PASS — `# pass 7`, `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/migrate-inventory-v2.js server/src/scripts/migrate-inventory-v2.test.js
git commit -m "feat(inventory-v2): migrate ingredients and preparations

Preparations become kind: made. Opening balances route through
createIngredient so the ledger invariant holds before anything reads."
```

---

### Task 9: Migrate the five link types into recipes_v2

**Files:**
- Modify: `server/src/scripts/migrate-inventory-v2.js`
- Modify: `server/src/scripts/migrate-inventory-v2.test.js`

**Interfaces:**
- Consumes: `migrateIngredients` (Task 8) — needs `legacyId` to map old ingredient ids to new ones
- Produces: `migrateRecipes(restaurantId) → Promise<{ created: number, merged: number, skipped: number, converted: number, flagged: Bucket[], dropped: Bucket[], partial: Bucket[] }>` where `Bucket = { reason: string, ref: string, detail: string }`

`converted` is the field Task 11's gate reconciles: it increments once per legacy link in **all three** upsert outcomes (created, merged into a same-run document, or already present from a prior run). Document counts cannot be used — several links legitimately merge into one rule.

`flagged` = a link a human must fix before it can convert. `dropped` = a link whose ingredient no longer exists, so there is nothing to convert. Task 11's count check consumes both, which is what stops one dangling reference from aborting an entire outlet's migration.

- [ ] **Step 1: Write the failing test**

Append to `server/src/scripts/migrate-inventory-v2.test.js`:

```js
describe('migrateRecipes', () => {
  let LegacyRecipe, MenuItem, PackagingRule, RecipeV2;

  before(async () => {
    LegacyRecipe = (await import('../models/Recipe.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    PackagingRule = (await import('../models/PackagingRule.js')).default;
    RecipeV2 = (await import('../models/v2/Recipe.js')).default;
  });

  beforeEach(async () => {
    await Promise.all([
      LegacyRecipe.deleteMany({}), MenuItem.deleteMany({}),
      PackagingRule.deleteMany({}), RecipeV2.deleteMany({}),
    ]);
  });

  async function seedIngredient(name) {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name, unit: 'kg', currentStock: 10,
    });
    await mig.migrateIngredients(RID);
    const v2 = await IngredientV2.findOne({ restaurantId: RID, legacyId: legacy._id }).lean();
    return { legacy, v2 };
  }

  it('(a) a legacy Recipe becomes scope: item', async () => {
    const { v2 } = await seedIngredient('Batter');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Masala Dosa', price: 90 });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [{ ingredientId: v2.legacyId, quantity: 100, unit: 'g' }],
      yield: 1,
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 1);
    const r = await RecipeV2.findOne({ restaurantId: RID, scope: 'item' }).lean();
    assert.equal(r.match, String(mi._id));
    assert.equal(r.lines.length, 1);
    assert.equal(String(r.lines[0].ingredientId), String(v2._id), 'points at the v2 ingredient');
    assert.equal(r.lines[0].qty, 100);
    assert.equal(r.lines[0].unit, 'g');
    assert.equal(r.legacySource, 'recipe');
  });

  it('(b) a stockLink with a unit becomes a one-line scope: item recipe', async () => {
    const { v2 } = await seedIngredient('Coke bottle');
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Coke', price: 40,
      stockLink: { ingredientId: v2.legacyId, quantityPerSale: 1, unit: 'piece' },
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 1);
    const r = await RecipeV2.findOne({ scope: 'item', match: String(mi._id) }).lean();
    assert.equal(r.lines[0].qty, 1);
    assert.equal(r.lines[0].unit, 'piece');
    assert.equal(r.legacySource, 'stock_link');
  });

  it('(c) a stockLink with NO unit is flagged, not migrated', async () => {
    const { v2 } = await seedIngredient('Loose tea');
    const mi = await MenuItem.create({
      restaurantId: RID, name: 'Chai', price: 20,
      stockLink: { ingredientId: v2.legacyId, quantityPerSale: 1 },
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 0);
    assert.equal(res.flagged.length, 1);
    assert.equal(res.flagged[0].reason, 'stock_link_missing_unit');
    assert.equal(res.flagged[0].ref, String(mi._id));
    assert.equal(await RecipeV2.countDocuments({ scope: 'item' }), 0);
  });

  it('(c2) a conditional PackagingRule is flagged, not migrated', async () => {
    const { v2 } = await seedIngredient('Waffle box');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Waffle', price: 150 });
    await PackagingRule.create({
      restaurantId: RID, scope: 'dish', match: String(mi._id), active: true,
      orderTypeMatch: 'dine_in',
      items: [{ ingredientId: v2.legacyId, quantity: 1 }],
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 0);
    assert.equal(res.flagged.length, 1);
    assert.equal(res.flagged[0].reason, 'packaging_rule_conditional');
    assert.equal(await RecipeV2.countDocuments({}), 0);
  });

  it('(c3) a link whose ingredient never migrated is dropped, not flagged', async () => {
    const orphanIngId = new mongoose.Types.ObjectId();
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Ghost', price: 10 });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [{ ingredientId: orphanIngId, quantity: 5, unit: 'g' }],
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 0);
    assert.equal(res.flagged.length, 0);
    assert.equal(res.dropped.length, 1);
    assert.equal(res.dropped[0].reason, 'ingredient_not_migrated');
  });

  it('(d) a modifier ingredientLink becomes scope: option keyed by label', async () => {
    const { v2 } = await seedIngredient('Cheese');
    await MenuItem.create({
      restaurantId: RID, name: 'Burger', price: 120,
      modifierGroups: [{
        id: 'g1', name: 'Add-ons',
        options: [{
          id: 'o1', label: 'Extra cheese', price: 30,
          ingredientLink: { ingredientId: v2.legacyId, quantity: 30, unit: 'g' },
        }],
      }],
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 1);
    const r = await RecipeV2.findOne({ scope: 'option' }).lean();
    assert.equal(r.match, 'Extra cheese');
    assert.equal(r.lines[0].qty, 30);
    assert.equal(r.legacySource, 'ingredient_link');
  });

  it('(e) a bill-scoped PackagingRule becomes scope: bill', async () => {
    const { v2 } = await seedIngredient('Tissue');
    await PackagingRule.create({
      restaurantId: RID, scope: 'bill', active: true,
      items: [{ ingredientId: v2.legacyId, quantity: 1 }],
    });
    const res = await mig.migrateRecipes(RID);
    assert.equal(res.created, 1);
    const r = await RecipeV2.findOne({ scope: 'bill' }).lean();
    assert.equal(r.match, '');
    assert.equal(r.lines[0].qty, 1);
    assert.equal(r.legacySource, 'packaging_rule');
  });

  it('(f) a productionRecipe becomes scope: production keyed by the made ingredient', async () => {
    const { v2: component } = await seedIngredient('Coconut');
    const madeLegacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Chutney', unit: 'kg', currentStock: 0, kind: 'made',
      productionRecipe: { components: [{ ingredientId: component.legacyId, quantity: 2 }], batchYield: 5 },
    });
    await mig.migrateIngredients(RID);
    const madeV2 = await IngredientV2.findOne({ legacyId: madeLegacy._id }).lean();
    const res = await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ scope: 'production' }).lean();
    assert.ok(res.created >= 1);
    assert.equal(r.match, String(madeV2._id));
    assert.equal(r.yield, 5);
    assert.equal(r.lines[0].qty, 2);
    assert.equal(r.legacySource, 'production_recipe');
  });

  it('(h) a preparation-linked modifier option points at the migrated mix', async () => {
    const { v2: coconut } = await seedIngredient('Coconut');
    const prep = await LegacyPreparation.create({
      restaurantId: RID, name: 'Green chutney', yield: 10, isActive: true,
      ingredients: [{ ingredientId: coconut.legacyId, quantity: 500, unit: 'g' }],
    });
    await mig.migrateIngredients(RID);
    const mix = await IngredientV2.findOne({ legacyId: prep._id }).lean();
    await MenuItem.create({
      restaurantId: RID, name: 'Idli', price: 60,
      modifierGroups: [{
        id: 'g1', name: 'Sides',
        options: [{ id: 'o1', label: 'Extra chutney', price: 15, preparationId: prep._id }],
      }],
    });

    await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ scope: 'option', match: 'Extra chutney' }).lean();
    assert.ok(r, 'a preparation-linked option must produce a rule');
    assert.equal(String(r.lines[0].ingredientId), String(mix._id), 'points at the migrated mix');
    assert.equal(r.lines[0].qty, 1);
    assert.equal(r.legacySource, 'preparation_link');
  });

  it('(i) a Preparation BOM becomes a production rule for the mix', async () => {
    const { v2: coconut } = await seedIngredient('Coconut');
    const prep = await LegacyPreparation.create({
      restaurantId: RID, name: 'Green chutney', yield: 10, isActive: true,
      ingredients: [{ ingredientId: coconut.legacyId, quantity: 500, unit: 'g' }],
    });
    await mig.migrateIngredients(RID);
    const mix = await IngredientV2.findOne({ legacyId: prep._id }).lean();

    await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ scope: 'production', match: String(mix._id) }).lean();
    assert.ok(r, 'a mix without a production rule can never be produced');
    assert.equal(r.yield, 10);
    assert.equal(r.lines[0].qty, 500);
    assert.equal(r.lines[0].unit, 'g');
    assert.equal(String(r.lines[0].ingredientId), String(coconut._id));
  });

  it('(g) is idempotent', async () => {
    const { v2 } = await seedIngredient('Batter');
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 80 });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [{ ingredientId: v2.legacyId, quantity: 100, unit: 'g' }],
    });
    await mig.migrateRecipes(RID);
    const second = await mig.migrateRecipes(RID);
    assert.equal(second.created, 0);
    assert.equal(second.skipped, 1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/migrate-inventory-v2.test.js`
Expected: FAIL — `mig.migrateRecipes is not a function`.

- [ ] **Step 3: Add the function**

Append to `server/src/scripts/migrate-inventory-v2.js` (and add the imports at the top of the file):

```js
import LegacyRecipe from '../models/Recipe.js';
import MenuItem from '../models/MenuItem.js';
import PackagingRule from '../models/PackagingRule.js';
import RecipeV2 from '../models/v2/Recipe.js';
```

```js
/** legacy ingredient/preparation _id → v2 ingredient _id */
async function buildIdMap(rid) {
  const rows = await IngredientV2.find({ restaurantId: rid }).select('_id legacyId').lean();
  return new Map(rows.filter((r) => r.legacyId).map((r) => [String(r.legacyId), r._id]));
}

function mapLines(sourceLines, idMap) {
  const out = [];
  for (const l of sourceLines) {
    const newId = idMap.get(String(l.ingredientId));
    if (!newId) continue; // ingredient never migrated (deleted or another tenant)
    out.push({
      ingredientId: newId,
      qty: Number(l.quantity) || 0,
      unit: l.unit,
      ...(Array.isArray(l.variantQuantities) && l.variantQuantities.length
        ? {
            variants: l.variantQuantities.map((v) => ({
              key: v.variantKey, label: v.variantLabel, qty: Number(v.quantity) || 0,
            })),
          }
        : {}),
    });
  }
  return out;
}

/**
 * Convert all five legacy link types plus productionRecipe into recipes_v2.
 * Idempotent via the unique (restaurantId, scope, match) index — an existing
 * document for the same key is counted as skipped, never overwritten.
 *
 * A stockLink with no `unit` is FLAGGED rather than migrated: those rows
 * silently deduct one whole base unit per sale today (toBaseQuantity falls
 * back to factor 1), and migrating them faithfully would carry the bug across.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<{ created: number, skipped: number,
 *   flagged: Array<{ reason: string, ref: string, detail: string }>,
 *   dropped: Array<{ reason: string, ref: string, detail: string }> }>}
 */
export async function migrateRecipes(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const idMap = await buildIdMap(rid);
  const flagged = [];
  const dropped = [];
  let created = 0;
  let skipped = 0;

  const upsert = async (scope, match, lines, yieldVal, legacySource, legacyId) => {
    const exists = await RecipeV2.findOne({ restaurantId: rid, scope, match: match || '' }).lean();
    if (exists) { skipped++; return; }
    await RecipeV2.create({
      restaurantId: rid, scope, match: match || '', lines,
      yield: yieldVal || 1, legacySource, legacyId: legacyId || null,
    });
    created++;
  };

  // 1. Recipes → scope: item
  for (const r of await LegacyRecipe.find({ restaurantId: rid }).lean()) {
    if (!(r.ingredients || []).length) continue; // empty shell, nothing to convert
    const lines = mapLines(r.ingredients, idMap);
    if (!lines.length) {
      dropped.push({
        reason: 'ingredient_not_migrated',
        ref: String(r.menuItemId),
        detail: 'Recipe references ingredients that no longer exist',
      });
      continue;
    }
    await upsert('item', String(r.menuItemId), lines, r.yield, 'recipe', r._id);
  }

  // 2. MenuItem.stockLink → scope: item (one line) · modifier links → scope: option
  const menuItems = await MenuItem.find({ restaurantId: rid })
    .select('_id name stockLink modifierGroups')
    .lean();
  const seenOptionLabels = new Set();
  for (const mi of menuItems) {
    const sl = mi.stockLink;
    if (sl?.ingredientId) {
      if (!sl.unit) {
        flagged.push({
          reason: 'stock_link_missing_unit',
          ref: String(mi._id),
          detail: `"${mi.name}" links to an ingredient with no entry unit — deducts one whole base unit per sale today. Set a unit before migrating.`,
        });
      } else {
        const lines = mapLines(
          [{
            ingredientId: sl.ingredientId,
            quantity: sl.quantityPerSale ?? 1,
            unit: sl.unit,
            variantQuantities: sl.variantQuantities,
          }],
          idMap,
        );
        if (lines.length) await upsert('item', String(mi._id), lines, 1, 'stock_link', mi._id);
        else dropped.push({ reason: 'ingredient_not_migrated', ref: String(mi._id), detail: `"${mi.name}" stock link points at a missing ingredient` });
      }
    }

    for (const g of mi.modifierGroups || []) {
      for (const o of g.options || []) {
        if (!o.label || seenOptionLabels.has(o.label)) continue;
        const link = o.ingredientLink;
        const prepId = o.preparationId;
        if (!link?.ingredientId && !prepId) continue;
        seenOptionLabels.add(o.label);

        // The legacy engine fires BOTH the preparation BOM and the ingredientLink
        // when an option carries both (see inventory.service.js:143 and :154), so
        // the converted rule must hold both kinds of line. v2 permits exactly one
        // rule per (scope, match), so they merge rather than compete.
        const sourceLines = [];
        // A preparation is a made ingredient now, so the option consumes one unit
        // of the mix itself — the mix's own BOM is a separate production rule.
        if (prepId) sourceLines.push({ ingredientId: prepId, quantity: 1 });
        if (link?.ingredientId) {
          sourceLines.push({ ingredientId: link.ingredientId, quantity: link.quantity, unit: link.unit });
        }

        const lines = mapLines(sourceLines, idMap);
        if (lines.length) {
          await upsert('option', o.label, lines, 1, prepId ? 'preparation_link' : 'ingredient_link', null);
        } else {
          dropped.push({ reason: 'ingredient_not_migrated', ref: o.label, detail: `Add-on "${o.label}" points at a missing ingredient or mix` });
        }
      }
    }
  }

  // 3. PackagingRule → scope bill | order_type | item
  for (const pr of await PackagingRule.find({ restaurantId: rid, active: true }).lean()) {
    // A v2 recipe line has no condition field, so a rule that only applies to
    // one order type or one variant cannot be expressed. Flag rather than
    // migrate it as unconditional, which would over-deduct on every sale.
    if (pr.orderTypeMatch || pr.variantMatch) {
      flagged.push({
        reason: 'packaging_rule_conditional',
        ref: String(pr.match || ''),
        detail: `Packaging rule carries a ${pr.orderTypeMatch ? 'order-type' : 'variant'} condition that v2 recipes cannot express. Re-create it as a scoped rule after cutover.`,
      });
      continue;
    }
    const lines = mapLines(pr.items || [], idMap);
    if (!lines.length) {
      dropped.push({
        reason: 'ingredient_not_migrated',
        ref: String(pr._id),
        detail: 'Packaging rule references ingredients that no longer exist',
      });
      continue;
    }
    const scope = pr.scope === 'dish' ? 'item' : pr.scope; // 'bill' | 'order_type' | 'item'
    await upsert(scope, pr.scope === 'bill' ? '' : String(pr.match || ''), lines, 1, 'packaging_rule', pr._id);
  }

  // 4. Ingredient.productionRecipe → scope: production, keyed by the v2 made ingredient
  const madeLegacy = await LegacyIngredient.find({
    restaurantId: rid,
    'productionRecipe.components.0': { $exists: true },
  }).lean();
  for (const m of madeLegacy) {
    const newId = idMap.get(String(m._id));
    if (!newId) continue;
    const lines = mapLines(m.productionRecipe.components || [], idMap);
    if (!lines.length) {
      dropped.push({
        reason: 'ingredient_not_migrated',
        ref: String(newId),
        detail: `"${m.name}" production recipe references components that no longer exist`,
      });
      continue;
    }
    await upsert('production', String(newId), lines, m.productionRecipe.batchYield, 'production_recipe', m._id);
  }

  // 5. Preparation BOM → scope: production, keyed by the migrated mix.
  //    Without this a mix reaches v2 with no components and no batch yield, so
  //    "make a batch" has nothing to consume and the mix can never be stocked.
  //    Task 8 migrated each Preparation with legacyId = prep._id, so idMap
  //    resolves it the same way it resolves an ingredient.
  for (const prep of await LegacyPreparation.find({ restaurantId: rid }).lean()) {
    const mixId = idMap.get(String(prep._id));
    if (!mixId) continue;
    const lines = mapLines(prep.ingredients || [], idMap);
    if (!lines.length) {
      dropped.push({
        reason: 'ingredient_not_migrated',
        ref: String(mixId),
        detail: `Mix "${prep.name}" has no convertible components`,
      });
      continue;
    }
    await upsert('production', String(mixId), lines, prep.yield, 'production_recipe', prep._id);
  }

  return { created, skipped, flagged, dropped };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/migrate-inventory-v2.test.js`
Expected: PASS — `# pass 20`, `# fail 0` (8 from Task 8 plus 12 here).

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/migrate-inventory-v2.js server/src/scripts/migrate-inventory-v2.test.js
git commit -m "feat(inventory-v2): migrate five link types into recipes_v2

Stock links with no entry unit are flagged rather than migrated — those
silently deduct one whole base unit per sale today."
```

---

### Task 10: Migrate the ledger history

**Files:**
- Modify: `server/src/scripts/migrate-inventory-v2.js`
- Modify: `server/src/scripts/migrate-inventory-v2.test.js`

**Interfaces:**
- Consumes: `migrateIngredients` (Task 8)
- Produces: `migrateLedger(restaurantId) → Promise<{ copied: number, reconciled: number }>`

Ingredient rows arrive from Task 8 with a single `opening_balance` row equal to today's `currentStock`. This task copies the historical rows in and then rewrites that opening row so the two together still sum to `currentStock` — history is preserved without double-counting.

- [ ] **Step 1: Write the failing test**

Append to `server/src/scripts/migrate-inventory-v2.test.js`:

```js
describe('migrateLedger', () => {
  let LegacyStockLog;

  before(async () => {
    LegacyStockLog = (await import('../models/StockLog.js')).default;
    // Required: mongodb-memory-server does not build indexes eagerly, and
    // StockLogV2 carries a partial unique index enforcing one opening_balance
    // row per ingredient. Without this, a regression that inserted before
    // deleting would slip through these tests unnoticed.
    await StockLogV2.syncIndexes();
  });

  beforeEach(async () => {
    await LegacyStockLog.deleteMany({});
  });

  it('(a) copies history and keeps the invariant', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Rice', unit: 'kg', currentStock: 30,
    });
    await LegacyStockLog.create([
      { restaurantId: RID, ingredientId: legacy._id, type: 'purchase', quantity: 50 },
      { restaurantId: RID, ingredientId: legacy._id, type: 'consumption', quantity: -25 },
    ]);
    await mig.migrateIngredients(RID);
    const res = await mig.migrateLedger(RID);

    assert.equal(res.copied, 2);
    const inv = await svc.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));

    const v2 = await IngredientV2.findOne({ legacyId: legacy._id }).lean();
    assert.equal(v2.stock, 30, 'stock is unchanged by ledger migration');
  });

  it('(b) rewrites the opening row to absorb the difference', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Oil', unit: 'litre', currentStock: 10,
    });
    // History sums to 4, but live stock is 10 — the 6 difference is the true opening.
    await LegacyStockLog.create([
      { restaurantId: RID, ingredientId: legacy._id, type: 'purchase', quantity: 4 },
    ]);
    await mig.migrateIngredients(RID);
    await mig.migrateLedger(RID);

    const v2 = await IngredientV2.findOne({ legacyId: legacy._id }).lean();
    const rows = await StockLogV2.find({ ingredientId: v2._id }).lean();
    const opening = rows.find((r) => r.referenceType === 'opening_balance');
    assert.equal(opening.quantity, 6, 'opening absorbs stock minus history');
    const sum = rows.reduce((s, r) => s + r.quantity, 0);
    assert.equal(sum, 10);
  });

  it('(c) drops the opening row entirely when history already explains stock', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Salt', unit: 'kg', currentStock: 5,
    });
    await LegacyStockLog.create([
      { restaurantId: RID, ingredientId: legacy._id, type: 'purchase', quantity: 5 },
    ]);
    await mig.migrateIngredients(RID);
    await mig.migrateLedger(RID);

    const v2 = await IngredientV2.findOne({ legacyId: legacy._id }).lean();
    const rows = await StockLogV2.find({ ingredientId: v2._id }).lean();
    assert.equal(rows.filter((r) => r.referenceType === 'opening_balance').length, 0);
    assert.equal(rows.reduce((s, r) => s + r.quantity, 0), 5);
  });

  it('(d) is idempotent', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Tea', unit: 'kg', currentStock: 3,
    });
    await LegacyStockLog.create([
      { restaurantId: RID, ingredientId: legacy._id, type: 'purchase', quantity: 3 },
    ]);
    await mig.migrateIngredients(RID);
    await mig.migrateLedger(RID);
    const second = await mig.migrateLedger(RID);
    assert.equal(second.copied, 0);
    const inv = await svc.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/migrate-inventory-v2.test.js`
Expected: FAIL — `mig.migrateLedger is not a function`.

- [ ] **Step 3: Add the function**

Add the import at the top of `server/src/scripts/migrate-inventory-v2.js`:

```js
import LegacyStockLog from '../models/StockLog.js';
import StockLogV2 from '../models/v2/StockLog.js';
```

Append:

```js
/**
 * Copy legacy stock history into stocklogs_v2, then rewrite each ingredient's
 * opening_balance row so that history + opening still equals live stock.
 *
 * The legacy ledger does NOT sum to currentStock — ingredients were created
 * with a stock figure and no row. The opening row absorbs exactly that
 * difference, which is what makes the invariant true for migrated outlets.
 *
 * Idempotent: rows already carrying `legacyId` are not copied twice.
 *
 * @param {string|ObjectId} restaurantId
 * @returns {Promise<{ copied: number, reconciled: number }>}
 */
export async function migrateLedger(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const idMap = await buildIdMap(rid);

  const alreadyCopied = await StockLogV2.find({ restaurantId: rid, referenceType: 'migration' })
    .select('legacyId')
    .lean();
  const done = new Set(alreadyCopied.map((r) => String(r.legacyId)));

  const legacyRows = await LegacyStockLog.find({ restaurantId: rid }).lean();
  const toInsert = [];
  for (const row of legacyRows) {
    if (done.has(String(row._id))) continue;
    const newIngId = idMap.get(String(row.ingredientId));
    if (!newIngId) continue;
    toInsert.push({
      restaurantId: rid,
      ingredientId: newIngId,
      type: row.type,
      quantity: Number(row.quantity) || 0,
      unit: row.unit,
      referenceType: 'migration',
      note: row.note,
      performedBy: row.performedBy,
      createdAt: row.createdAt,
      legacyId: row._id,
    });
  }
  if (toInsert.length) await StockLogV2.insertMany(toInsert, { ordered: false });

  // Reconcile: opening = stock - (everything except the opening row)
  let reconciled = 0;
  const ingredients = await IngredientV2.find({ restaurantId: rid }).select('_id stock').lean();
  for (const ing of ingredients) {
    const rows = await StockLogV2.find({ ingredientId: ing._id }).select('quantity referenceType').lean();
    const history = rows
      .filter((r) => r.referenceType !== 'opening_balance')
      .reduce((s, r) => s + (Number(r.quantity) || 0), 0);
    const needed = Math.round(((Number(ing.stock) || 0) - history) * 1000) / 1000;

    await StockLogV2.deleteMany({ ingredientId: ing._id, referenceType: 'opening_balance' });
    if (needed !== 0) {
      await StockLogV2.create({
        restaurantId: rid,
        ingredientId: ing._id,
        type: 'purchase',
        quantity: needed,
        referenceType: 'opening_balance',
        note: 'Opening balance (reconciled at migration)',
      });
    }
    reconciled++;
  }

  return { copied: toInsert.length, reconciled };
}
```

Also add `legacyId` to the StockLog v2 schema in `server/src/models/v2/StockLog.js`, just above the closing brace of the field block:

```js
    /** _id of the legacy stocklogs row this was copied from. Migration idempotency. */
    // No `default: null` — an explicit BSON null counts as present, which would
    // neutralise the sparse index below. Unset must mean genuinely absent.
    legacyId: { type: Schema.Types.ObjectId },
```

and add the index below the existing ones:

```js
StockLogSchema.index({ restaurantId: 1, legacyId: 1 }, { sparse: true });
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/migrate-inventory-v2.test.js src/models/v2/StockLog.test.js`
Expected: PASS — `# fail 0` across both files.

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/migrate-inventory-v2.js server/src/scripts/migrate-inventory-v2.test.js server/src/models/v2/StockLog.js
git commit -m "feat(inventory-v2): migrate ledger history with a reconciling opening row

The legacy ledger does not sum to currentStock because ingredients were
created without a row. Opening absorbs exactly that difference."
```

---

### Task 11: Verification gate, rollback and CLI

**Files:**
- Modify: `server/src/scripts/migrate-inventory-v2.js`
- Modify: `server/src/scripts/migrate-inventory-v2.test.js`
- Modify: `server/package.json` (add the npm script)

**Interfaces:**
- Consumes: `migrateIngredients`, `migrateRecipes`, `migrateLedger`, `verifyLedgerInvariant`
- Produces:
  - `verifyMigration(restaurantId, recipesResult) → Promise<{ ok: boolean, checks: { ledger: object, ruleCount: { ok: boolean, expected: number, actual: number, flagged: number, dropped: number } } }>` — `recipesResult` is the return value of `migrateRecipes` (Task 9)
  - `rollback(restaurantId) → Promise<{ removed: { ingredients: number, recipes: number, ledger: number } }>`
  - `runMigration(restaurantId) → Promise<{ ok: boolean, ingredients, recipes, ledger, verification, rolledBack: boolean }>`

- [ ] **Step 1: Write the failing test**

Append to `server/src/scripts/migrate-inventory-v2.test.js`:

```js
describe('runMigration', () => {
  let LegacyStockLog, RecipeV2, MenuItem, LegacyRecipe;

  before(async () => {
    LegacyStockLog = (await import('../models/StockLog.js')).default;
    RecipeV2 = (await import('../models/v2/Recipe.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    LegacyRecipe = (await import('../models/Recipe.js')).default;
  });

  beforeEach(async () => {
    await Promise.all([
      LegacyStockLog.deleteMany({}), RecipeV2.deleteMany({}),
      MenuItem.deleteMany({}), LegacyRecipe.deleteMany({}),
    ]);
  });

  it('(a) a clean outlet migrates and verifies', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Batter', unit: 'kg', currentStock: 20,
    });
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Dosa', price: 80 });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [{ ingredientId: legacy._id, quantity: 100, unit: 'g' }],
    });

    const res = await mig.runMigration(RID);
    assert.equal(res.ok, true, JSON.stringify(res.verification));
    assert.equal(res.rolledBack, false);
    assert.equal(res.verification.checks.ledger.ok, true);
    assert.equal(res.verification.checks.ruleCount.ok, true);
    assert.equal(res.verification.checks.ruleCount.expected, 1);
    assert.equal(res.verification.checks.ruleCount.converted, 1);
  });

  it('(a2) a dangling ingredient reference does not abort the outlet', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Batter', unit: 'kg', currentStock: 20,
    });
    const mi = await MenuItem.create({ restaurantId: RID, name: 'Ghost dosa', price: 80 });
    await LegacyRecipe.create({
      restaurantId: RID, menuItemId: mi._id,
      ingredients: [{ ingredientId: new mongoose.Types.ObjectId(), quantity: 100, unit: 'g' }],
    });

    const res = await mig.runMigration(RID);
    assert.equal(res.ok, true, 'one dropped link must not abort the migration');
    assert.equal(res.verification.checks.ruleCount.dropped, 1);
    assert.equal(res.verification.checks.ruleCount.converted, 0);
    assert.equal(res.verification.checks.ruleCount.expected, 1);
  });

  it('(b) a broken invariant aborts and rolls everything back', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Ghee', unit: 'kg', currentStock: 5,
    });
    await mig.runMigration(RID);
    // Corrupt v2 stock behind the ledger, then re-run to force a failed verify.
    await IngredientV2.updateOne({ legacyId: legacy._id }, { $set: { stock: 999 } });

    const res = await mig.runMigration(RID);
    assert.equal(res.ok, false);
    assert.equal(res.rolledBack, true);
    assert.equal(await IngredientV2.countDocuments({ restaurantId: RID }), 0);
    assert.equal(await StockLogV2.countDocuments({ restaurantId: RID }), 0);
  });

  it('(c) rollback removes only this restaurant\'s v2 rows', async () => {
    const otherRid = new mongoose.Types.ObjectId();
    await LegacyIngredient.create({ restaurantId: RID, name: 'A', unit: 'kg', currentStock: 1 });
    await LegacyIngredient.create({ restaurantId: otherRid, name: 'B', unit: 'kg', currentStock: 1 });
    await mig.runMigration(RID);
    await mig.runMigration(otherRid);

    await mig.rollback(RID);
    assert.equal(await IngredientV2.countDocuments({ restaurantId: RID }), 0);
    assert.equal(await IngredientV2.countDocuments({ restaurantId: otherRid }), 1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/migrate-inventory-v2.test.js`
Expected: FAIL — `mig.runMigration is not a function`.

- [ ] **Step 3: Add the functions and CLI**

Add the import at the top of `server/src/scripts/migrate-inventory-v2.js`:

```js
import { createIngredient, verifyLedgerInvariant } from '../services/v2/stockLedger.service.js';
```
(replacing the existing `createIngredient`-only import)

Append:

```js
/** Count the legacy link rows that SHOULD have produced a recipes_v2 document. */
async function countLegacyLinks(rid) {
  const [recipes, menuItems, packaging, made, mixes] = await Promise.all([
    LegacyRecipe.find({ restaurantId: rid }).select('ingredients').lean(),
    MenuItem.find({ restaurantId: rid }).select('stockLink modifierGroups').lean(),
    PackagingRule.countDocuments({ restaurantId: rid, active: true }),
    LegacyIngredient.countDocuments({
      restaurantId: rid, 'productionRecipe.components.0': { $exists: true },
    }),
    // Preparations with a BOM each become one production-scope rule.
    LegacyPreparation.countDocuments({
      restaurantId: rid, 'ingredients.0': { $exists: true },
    }),
  ]);

  // Count every CANDIDATE link, including ones that will be flagged or
  // dropped. The verify equation below accounts for those explicitly, so the
  // check stays meaningful without a single dangling reference aborting an
  // outlet that is otherwise fine.
  const recipeCount = recipes.filter((r) => (r.ingredients || []).length > 0).length;

  // Legacy skips a stockLink whenever the item's recipe has ingredient lines
  // (inventory.service.js:84), so such a link is never executed and is not a
  // conversion. migrateRecipes skips it for the same reason; both sides must
  // agree or the gate aborts a healthy outlet.
  const itemsWithDeductingRecipe = new Set(
    recipes.filter((r) => (r.ingredients || []).length > 0).map((r) => String(r.menuItemId)),
  );

  let stockLinks = 0;
  const optionLabels = new Set();
  for (const mi of menuItems) {
    if (mi.stockLink?.ingredientId && !itemsWithDeductingRecipe.has(String(mi._id))) stockLinks++;
    for (const g of mi.modifierGroups || []) {
      for (const o of g.options || []) {
        // An option converts if it carries EITHER a preparation or an ingredient
        // link — the legacy engine fires both, and they merge into one rule.
        if (o.label && (o.ingredientLink?.ingredientId || o.preparationId)) optionLabels.add(o.label);
      }
    }
  }
  return recipeCount + stockLinks + optionLabels.size + packaging + made + mixes;
}

/**
 * The abort gate. Migration is only allowed to stand if BOTH hold:
 *   1. stock === sum(ledger) for every ingredient
 *   2. every legacy link is accounted for — converted, flagged for a human,
 *      or dropped because its ingredient is gone. Nothing vanishes silently.
 *
 * @param {string|ObjectId} restaurantId
 * @param {{ flagged: Array, dropped: Array }} recipesResult - from migrateRecipes
 */
export async function verifyMigration(restaurantId, recipesResult = { flagged: [], dropped: [] }) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const ledger = await verifyLedgerInvariant(rid);

  // Reconcile CONVERSIONS, not documents. Several legacy links can merge into
  // one rule — a dish carrying both a recipe and a packaging rule is ordinary —
  // so comparing document counts would abort a healthy outlet.
  const expected = await countLegacyLinks(rid);
  const converted = recipesResult.converted || 0;
  const flagged = recipesResult.flagged?.length || 0;
  const dropped = recipesResult.dropped?.length || 0;
  const ruleCount = {
    ok: converted + flagged + dropped === expected,
    expected, converted, flagged, dropped,
    // `partial` is deliberately excluded — those rules DID convert; the field
    // records that one of their lines pointed at a missing ingredient.
    partial: recipesResult.partial?.length || 0,
  };

  return { ok: ledger.ok && ruleCount.ok, checks: { ledger, ruleCount } };
}

/**
 * Remove every v2 document for one restaurant. Legacy collections are never
 * touched, so a rolled-back outlet is exactly where it started.
 *
 * @param {string|ObjectId} restaurantId
 */
export async function rollback(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const [ledger, recipes, ingredients] = await Promise.all([
    StockLogV2.deleteMany({ restaurantId: rid }),
    RecipeV2.deleteMany({ restaurantId: rid }),
    IngredientV2.deleteMany({ restaurantId: rid }),
  ]);
  return {
    removed: {
      ingredients: ingredients.deletedCount || 0,
      recipes: recipes.deletedCount || 0,
      ledger: ledger.deletedCount || 0,
    },
  };
}

/**
 * Full per-outlet migration. Runs the three copy phases, verifies, and rolls
 * back entirely on failure. Does NOT flip flags.inventoryV2 — that is a
 * deliberate manual step after a human reads the report.
 *
 * @param {string|ObjectId} restaurantId
 */
export async function runMigration(restaurantId) {
  const ingredients = await migrateIngredients(restaurantId);
  const recipes = await migrateRecipes(restaurantId);
  const ledger = await migrateLedger(restaurantId);
  const verification = await verifyMigration(restaurantId, recipes);

  if (!verification.ok) {
    await rollback(restaurantId);
    return { ok: false, ingredients, recipes, ledger, verification, rolledBack: true };
  }
  return { ok: true, ingredients, recipes, ledger, verification, rolledBack: false };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  const restaurantId = process.argv[2];
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  if (!restaurantId) { console.error('Usage: node src/scripts/migrate-inventory-v2.js <restaurantId>'); process.exit(1); }

  await mongoose.connect(uri);
  const result = await runMigration(restaurantId);
  console.log(JSON.stringify(result, null, 2));
  if (result.recipes.flagged.length) {
    console.log(`\n${result.recipes.flagged.length} link(s) need a human before they can migrate:`);
    for (const f of result.recipes.flagged) console.log(`  - [${f.reason}] ${f.detail}`);
  }
  if (result.recipes.dropped.length) {
    console.log(`\n${result.recipes.dropped.length} link(s) dropped — their ingredient no longer exists:`);
    for (const d of result.recipes.dropped) console.log(`  - ${d.detail}`);
  }
  if (result.recipes.partial?.length) {
    console.log(`\n${result.recipes.partial.length} rule(s) converted with a missing line:`);
    for (const p of result.recipes.partial) console.log(`  - ${p.detail}`);
  }
  console.log(result.ok
    ? '\nMigration verified. Flip flags.inventoryV2 manually when ready.'
    : '\nMigration FAILED verification and was rolled back. Nothing changed.');
  await mongoose.disconnect();
  process.exit(result.ok ? 0 : 1);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && MONGOMS_ARCH=arm64 node --test src/scripts/migrate-inventory-v2.test.js`
Expected: PASS — `# pass 28`, `# fail 0` (8 + 12 + 4 + 4 across the four describes).

- [ ] **Step 5: Add the npm script**

In `server/package.json`, add below `"seed:expense-categories"`:

```json
    "migrate:inventory-v2": "node src/scripts/migrate-inventory-v2.js",
```

- [ ] **Step 6: Run the whole v2 suite plus the legacy inventory suite**

Run:
```bash
cd server && MONGOMS_ARCH=arm64 node --test \
  src/models/v2/Ingredient.test.js \
  src/models/v2/Recipe.test.js \
  src/models/v2/StockLog.test.js \
  src/services/v2/stockLedger.service.test.js \
  src/scripts/migrate-inventory-v2.test.js \
  src/services/stockMutator.service.test.js \
  src/services/recipeDeduction.test.js
```
Expected: `# fail 0`. The legacy suites must still pass — this slice changes no legacy code.

- [ ] **Step 7: Commit**

```bash
git add server/src/scripts/migrate-inventory-v2.js server/src/scripts/migrate-inventory-v2.test.js server/package.json
git commit -m "feat(inventory-v2): migration verification gate, rollback and CLI

Migration stands only if the ledger invariant holds AND recipes_v2 count
matches the legacy link count; otherwise everything is rolled back.
Flipping flags.inventoryV2 stays a manual step after a human reads the
flagged stock links."
```

---

## Done when

- `npm test` runs both suites and the v2 files are green.
- `npm run migrate:inventory-v2 <restaurantId>` migrates an outlet, prints a report, and exits non-zero having rolled back if either check fails.
- No legacy file has been modified except `server/package.json`.
- `flags.inventoryV2` is not read by any code yet — that arrives in Slice 2.

## Not in this slice

Deduction correctness (aggregator orders, rounds, reconcile, failure alerts, retiring `stockRemaining`) is **Slice 2**. Screens are Slices 3–6. Deleting legacy collections and dropping the `_v2` suffix is Slice 7.
