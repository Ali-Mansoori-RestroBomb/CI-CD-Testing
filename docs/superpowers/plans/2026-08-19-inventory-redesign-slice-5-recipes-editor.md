# Inventory v2 — Slice 5: Recipes & mixes editor

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One editor for everything a dish consumes — ingredients, what it is served
with, and what it is packed in — so the per-variant and per-channel rules Slice 4.5
already deducts on can finally be set by an owner instead of only by migration.

**Architecture:** `recipes_v2` has had no CRUD surface at all: Slice 3 built stock,
Slice 4 the register, and 4.5 the `when` model + engine, but nothing writes a rule
except `migrate-inventory-v2.js`. This slice adds the recipe controller and routes
under the existing `/inventory/v2` router (inheriting `requireInventoryV2` and the
password-unlock gate), then one client editor that replaces three legacy screens.
The landing view leads with **coverage** — which dishes consume nothing — because
that is the spec's highest-value item and it costs one aggregation.

**Tech Stack:** Node 20+ ESM, Express, Mongoose 8, `node:test` + `mongodb-memory-server`;
React 18, Vite, Tailwind, vitest + `@testing-library/react`.

**Spec:** `docs/superpowers/specs/2026-08-11-rule-conditions-and-purchasing-design.md`
(Part A, §2 and §3) and `docs/superpowers/specs/2026-08-06-inventory-redesign-design.md` §8 slice 5.

## Global Constraints

- **Flag-gated.** Every route mounts inside `server/src/routes/v2/stock.routes.js`, which is
  already mounted inside `inventory.routes.js` behind `requireInventoryV2`. Never add a
  second mount point — the password-unlock gate lives on the parent router.
- **The unique index is load-bearing.** `recipes_v2` carries
  `{ restaurantId, scope, match }` unique. It is what makes the legacy
  recipe-vs-stockLink precedence problem unrepresentable. Never work around it with
  a second document; update the existing one.
- **`when` validation lives in the schema.** `RecipeSchema.pre('validate')` rejects
  `when.variantKey` on `bill`/`order_type`, `when.orderType` on `order_type`, and any
  `when` on `production`. Controllers must use `.save()` or `create()` so the hook runs —
  **`updateOne`/`findOneAndUpdate` do NOT fire it** (this is why
  `migrate-inventory-v2.js` carries its own duplicate guards).
- **`.lean()` does not populate schema defaults.** A pre-4.5 line reads back with
  `when === undefined`, not `{ orderType: null, variantKey: null }`. Every reader must
  tolerate an absent `when`. A fixture built with `create()` will NOT reproduce that
  shape — only `collection.insertOne` does.
- **Guard placement:** flag/plan checks go *after* `assertRestaurantMatch`, before any
  I/O. A guard before authz lets an unauthorized caller probe another outlet's flags.
- **No emoji.** Icons are inline `<svg>`; the client has no icon library.
- **Copy:** sentence case, active voice, an action keeps its name through the flow.
- **Units:** only `kg`, `litre`, `piece` convert (`familyOf` matches base names only).
  A recipe line in a non-converting unit must match the ingredient's unit exactly.

---

## File Structure

**Server (new)**
- `server/src/controllers/v2/recipe.controller.js` — list, coverage, read one, upsert, delete
- `server/src/controllers/v2/recipe.controller.test.js`
- `server/src/services/v2/recipeCoverage.js` — the "what consumes nothing" aggregation
- `server/src/services/v2/recipeCoverage.test.js`

**Server (modified)**
- `server/src/routes/v2/stock.routes.js` — mount the recipe routes

**Client (new)**
- `client/src/api/recipesV2.js`
- `client/src/pages/owner/inventory/v2/RecipesV2.jsx` — landing: coverage + search
- `client/src/pages/owner/inventory/v2/RecipeEditorSheet.jsx` — the three-tab editor
- `client/src/pages/owner/inventory/v2/RecipeLineRow.jsx` — one line, with its optional
  variant column and condition row
- `client/src/pages/owner/inventory/v2/__tests__/recipesV2.test.jsx`
- `client/src/pages/owner/inventory/v2/__tests__/recipeEditorSheet.test.jsx`
- `client/src/pages/owner/inventory/v2/__tests__/recipeLineRow.test.jsx`

**Client (modified)**
- `client/src/App.jsx` — point `inventory/recipes` and `inventory/packaging` at the v2 editor
  when flagged; **`inventory/stock-links` is retired** (see Task 9)

---

## Task 1: Recipe coverage — the aggregation behind "what consumes nothing"

**Files:**
- Create: `server/src/services/v2/recipeCoverage.js`
- Test: `server/src/services/v2/recipeCoverage.test.js`

**Interfaces:**
- Consumes: `MenuItem` (`server/src/models/MenuItem.js`), `RecipeV2` (`server/src/models/v2/Recipe.js`)
- Produces: `coverageFor(restaurantId) -> Promise<{ covered: number, uncovered: Array<{ menuItemId, name, category }> }>`

A dish is **covered** when any of these matches it: an `item` rule on its id, or a
`category` rule on its category NAME. `MenuItem.category` is a required plain `String` —
this codebase has no `categoryId` and no category model, and `orderScopes.js:102-110`
says so explicitly — so category rules key on that name. Nothing else counts — `option` rules fire on
modifiers, `bill`/`order_type` rules are once-per-order and are not dish consumption.

- [ ] **Step 1: Write the failing test**

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, MenuItem, Recipe, coverage;
const RID = new mongoose.Types.ObjectId();
const CAT = 'Drinks';   // MenuItem.category is a String, not a ref

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'recipeCoverageTest' });
  MenuItem = (await import('../../models/MenuItem.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  coverage = await import('./recipeCoverage.js');
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await MenuItem.deleteMany({}); await Recipe.deleteMany({}); });

const dish = (name, extra = {}) => MenuItem.create({
  restaurantId: RID, name, price: 100, category: CAT, ...extra,
});

describe('coverageFor', () => {
  it('reports a dish with no rule at all as uncovered', async () => {
    const d = await dish('Water Bottle');
    const res = await coverage.coverageFor(RID);
    assert.equal(res.covered, 0);
    assert.deepEqual(res.uncovered.map((u) => String(u.menuItemId)), [String(d._id)]);
    assert.equal(res.uncovered[0].name, 'Water Bottle');
    assert.equal(res.uncovered[0].category, 'Drinks');
  });

  it('counts an item rule as coverage', async () => {
    const d = await dish('Latte');
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [] });
    const res = await coverage.coverageFor(RID);
    assert.equal(res.covered, 1);
    assert.deepEqual(res.uncovered, []);
  });

  it('counts a CATEGORY rule as coverage for every dish in it', async () => {
    await dish('Espresso');
    await dish('Cortado');
    await Recipe.create({ restaurantId: RID, scope: 'category', match: CAT, lines: [] });
    const res = await coverage.coverageFor(RID);
    assert.equal(res.covered, 2);
    assert.deepEqual(res.uncovered, []);
  });

  it('does NOT count option, bill or order_type rules as dish coverage', async () => {
    // These fire on modifiers and once per order. A dish whose only "rule" is a
    // carry bag still consumes nothing when it sells, which is the whole point
    // of this screen.
    const d = await dish('Sandwich');
    await Recipe.create({ restaurantId: RID, scope: 'option', match: 'Extra cheese', lines: [] });
    await Recipe.create({ restaurantId: RID, scope: 'bill', match: '', lines: [] });
    await Recipe.create({ restaurantId: RID, scope: 'order_type', match: 'delivery', lines: [] });
    const res = await coverage.coverageFor(RID);
    assert.equal(res.covered, 0);
    assert.deepEqual(res.uncovered.map((u) => u.name), ['Sandwich']);
  });

  it('ignores another outlet entirely', async () => {
    const OTHER = new mongoose.Types.ObjectId();
    await MenuItem.create({ restaurantId: OTHER, name: 'Not ours', price: 10, category: CAT });
    await dish('Ours');
    const res = await coverage.coverageFor(RID);
    assert.deepEqual(res.uncovered.map((u) => u.name), ['Ours']);
  });

  it('skips inactive dishes — an unlisted dish cannot sell, so it cannot leak', async () => {
    await dish('Retired special', { isActive: false });
    const res = await coverage.coverageFor(RID);
    assert.deepEqual(res.uncovered, []);
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/services/v2/recipeCoverage.test.js`
Expected: FAIL — `Cannot find module './recipeCoverage.js'`

- [ ] **Step 3: Implement**

```js
import MenuItem from '../../models/MenuItem.js';
import Recipe from '../../models/v2/Recipe.js';

/**
 * Which dishes consume nothing when they sell.
 *
 * Spec §3's third commitment: "say what is not covered". A dish with no `item`
 * rule and no `category` rule deducts nothing on every sale, and the only way to
 * discover that today is to notice the stock never moves. This is the recipe-side
 * twin of AggregatorAlert(type: 'unmapped_item').
 *
 * `option`, `bill` and `order_type` scopes deliberately do NOT count. Options fire
 * on modifiers, and bill/order_type are collected once per ORDER with no dish in
 * context (see the "Once per ORDER" block in services/v2/orderScopes.js) — a dish
 * whose only associated rule is a carry bag still consumes nothing of itself.
 */
export async function coverageFor(restaurantId) {
  const [items, rules] = await Promise.all([
    MenuItem.find({ restaurantId, isActive: { $ne: false } })
      .select('_id name category')
      .lean(),
    Recipe.find({ restaurantId, scope: { $in: ['item', 'category'] } })
      .select('scope match')
      .lean(),
  ]);

  const byItem = new Set(rules.filter((r) => r.scope === 'item').map((r) => String(r.match)));
  const byCategory = new Set(rules.filter((r) => r.scope === 'category').map((r) => String(r.match)));

  const uncovered = [];
  let covered = 0;
  for (const it of items) {
    // `category` is a plain String on MenuItem — no ref, no populate. The engine
    // keys category rules on exactly this value (orderScopes.js:102-110), so
    // coverage must compare the same way or it will disagree with deduction.
    const isCovered = byItem.has(String(it._id)) || (it.category && byCategory.has(it.category));
    if (isCovered) { covered += 1; continue; }
    uncovered.push({ menuItemId: it._id, name: it.name, category: it.category || null });
  }
  return { covered, uncovered };
}
```

- [ ] **Step 4: Run it and watch it pass**

Run: `cd server && node --test src/services/v2/recipeCoverage.test.js`
Expected: PASS, 6/6

- [ ] **Step 5: Discrimination check**

Temporarily add `'option'` to the `$in` array and re-run. The "does NOT count option"
test MUST fail. Revert. A coverage test that passes either way is worthless.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/v2/recipeCoverage.js server/src/services/v2/recipeCoverage.test.js
git commit -m "feat(inventory-v2): recipe coverage — which dishes consume nothing"
```

---

## Task 2: Recipe read endpoints — list, coverage, one

**Files:**
- Create: `server/src/controllers/v2/recipe.controller.js`
- Create: `server/src/controllers/v2/recipe.controller.test.js`
- Modify: `server/src/routes/v2/stock.routes.js`

**Interfaces:**
- Consumes: `coverageFor` (Task 1); `assertRestaurantMatch` — copy the version in
  `server/src/controllers/v2/stock.controller.js`, do not import a new one
- Produces:
  - `listRecipes(req, res, next)` → `GET /recipes` → `{ coverage: { covered, uncovered }, rules: [{ _id, scope, match, matchName, lineCount, yield }] }`
  - `getRecipe(req, res, next)` → `GET /recipes/:scope/:match` → one rule with lines resolved
  - route mounts

`matchName` resolves the opaque `match` string to something a person recognises — a
dish name for `item`, a category name for `category`, the label itself for `option`,
"Every bill" for `bill`, the order type for `order_type`.

- [ ] **Step 1: Write the failing test**

```js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, MenuItem, Ingredient, Recipe, ctrl;
const RID = new mongoose.Types.ObjectId();

const res = () => {
  const r = { code: 200, body: null };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
};
const req = (params = {}, body = {}) => ({
  params: { restaurantId: String(RID), ...params },
  user: { restaurantId: String(RID), id: String(new mongoose.Types.ObjectId()) },
  body,
});

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'recipeControllerTest' });
  MenuItem = (await import('../../models/MenuItem.js')).default;
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  ctrl = await import('./recipe.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await MenuItem.deleteMany({}); await Ingredient.deleteMany({}); await Recipe.deleteMany({});
});

describe('listRecipes', () => {
  it('refuses another outlet before touching the database', async () => {
    const r = res();
    const bad = req();
    bad.user.restaurantId = String(new mongoose.Types.ObjectId());
    await assert.rejects(() => ctrl.listRecipes(bad, r, (e) => { throw e; }));
  });

  it('returns coverage alongside the rules, with a readable match name', async () => {
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(dish._id),
      lines: [{ ingredientId: new mongoose.Types.ObjectId(), qty: 0.2, unit: 'litre' }],
    });
    const r = res();
    await ctrl.listRecipes(req(), r, (e) => { throw e; });
    assert.equal(r.body.coverage.covered, 1);
    assert.deepEqual(r.body.coverage.uncovered, []);
    assert.equal(r.body.rules.length, 1);
    assert.equal(r.body.rules[0].matchName, 'Latte');
    assert.equal(r.body.rules[0].lineCount, 1);
  });

  it('names the once-per-order scopes in words, not ids', async () => {
    await Recipe.create({ restaurantId: RID, scope: 'bill', match: '', lines: [] });
    await Recipe.create({ restaurantId: RID, scope: 'order_type', match: 'delivery', lines: [] });
    const r = res();
    await ctrl.listRecipes(req(), r, (e) => { throw e; });
    const names = Object.fromEntries(r.body.rules.map((x) => [x.scope, x.matchName]));
    assert.equal(names.bill, 'Every bill');
    assert.equal(names.order_type, 'Delivery');
  });
});

describe('getRecipe', () => {
  it('resolves each line to its ingredient name and unit', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(dish._id),
      lines: [{ ingredientId: ing._id, qty: 0.2, unit: 'litre' }],
    });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
    assert.equal(r.body.lines[0].name, 'Milk');
    assert.equal(r.body.lines[0].unit, 'litre');
    assert.equal(r.body.lines[0].qty, 0.2);
  });

  it('returns an empty shell for a dish that has no rule yet', async () => {
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'New', price: 10 });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
    // Not a 404: the editor opens on a dish, and "no rule yet" is a normal state
    // it must be able to render and then save into.
    assert.equal(r.code, 200);
    assert.deepEqual(r.body.lines, []);
    assert.equal(r.body.exists, false);
  });

  it('tolerates a line saved before 4.5, whose `when` is absent rather than null', async () => {
    // .lean() does not populate schema defaults, and only insertOne reproduces
    // the pre-4.5 shape — create() would fill `when` in.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Tea', unit: 'kg', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Chai', price: 30 });
    await mongoose.connection.collection('recipes_v2').insertOne({
      restaurantId: RID, scope: 'item', match: String(dish._id),
      lines: [{ ingredientId: ing._id, qty: 0.01, unit: 'kg' }],
      yield: 1, createdAt: new Date(), updatedAt: new Date(),
    });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
    assert.deepEqual(r.body.lines[0].when, { orderType: null, variantKey: null });
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd server && node --test src/controllers/v2/recipe.controller.test.js`
Expected: FAIL — module not found

- [ ] **Step 3: Implement the controller**

```js
import mongoose from 'mongoose';
import MenuItem from '../../models/MenuItem.js';
import IngredientV2 from '../../models/v2/Ingredient.js';
import Recipe from '../../models/v2/Recipe.js';
import { coverageFor } from '../../services/v2/recipeCoverage.js';

/**
 * Same shape as stock.controller.js's. Deliberately duplicated rather than
 * shared: it throws a 403 for THIS router's tenancy rule, and a shared helper
 * is how one router's rule silently becomes another's.
 */
function assertRestaurantMatch(req) {
  const restaurantId = req.params.restaurantId;
  if (!restaurantId || req.user.restaurantId?.toString() !== restaurantId) {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return restaurantId;
}

const ORDER_TYPE_LABEL = { dine_in: 'Dine-in', delivery: 'Delivery', counter: 'Takeaway' };

/** `when` is absent on any line written before Slice 4.5 — .lean() skips defaults. */
const normaliseWhen = (when) => ({
  orderType: when?.orderType ?? null,
  variantKey: when?.variantKey ?? null,
});

async function matchNames(restaurantId, rules) {
  // Only `item` needs a lookup. A category rule's `match` IS the category name —
  // MenuItem.category is a plain String and there is no category model in this
  // codebase (see orderScopes.js:102-110). An option rule's match is its label.
  const itemIds = rules
    .filter((r) => r.scope === 'item' && mongoose.isValidObjectId(r.match))
    .map((r) => new mongoose.Types.ObjectId(r.match));

  const items = itemIds.length
    ? await MenuItem.find({ restaurantId, _id: { $in: itemIds } }).select('name').lean()
    : [];
  const itemById = new Map(items.map((i) => [String(i._id), i.name]));

  return (rule) => {
    if (rule.scope === 'item') return itemById.get(String(rule.match)) || 'Deleted dish';
    if (rule.scope === 'bill') return 'Every bill';
    if (rule.scope === 'order_type') return ORDER_TYPE_LABEL[rule.match] || rule.match;
    return rule.match; // category name, or option label
  };
}

export async function listRecipes(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const [coverage, rules] = await Promise.all([
      coverageFor(restaurantId),
      Recipe.find({ restaurantId }).select('scope match lines yield').lean(),
    ]);
    const nameOf = await matchNames(restaurantId, rules);
    res.json({
      coverage,
      rules: rules.map((r) => ({
        _id: String(r._id),
        scope: r.scope,
        match: r.match,
        matchName: nameOf(r),
        lineCount: (r.lines || []).length,
        yield: r.yield ?? 1,
      })),
    });
  } catch (err) { next(err); }
}

export async function getRecipe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { scope, match } = req.params;
    const rule = await Recipe.findOne({ restaurantId, scope, match: match === '-' ? '' : match }).lean();

    const lines = rule?.lines || [];
    const ids = lines.map((l) => l.ingredientId).filter(Boolean);
    const ings = ids.length
      ? await IngredientV2.find({ restaurantId, _id: { $in: ids } }).select('name unit').lean()
      : [];
    const ingById = new Map(ings.map((i) => [String(i._id), i]));

    res.json({
      exists: !!rule,
      scope,
      match: match === '-' ? '' : match,
      yield: rule?.yield ?? 1,
      lines: lines.map((l) => ({
        ingredientId: String(l.ingredientId),
        name: ingById.get(String(l.ingredientId))?.name || 'Deleted ingredient',
        qty: l.qty,
        unit: l.unit || ingById.get(String(l.ingredientId))?.unit || '',
        variants: l.variants || null,
        when: normaliseWhen(l.when),
      })),
    });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Mount the routes**

In `server/src/routes/v2/stock.routes.js`, next to the ingredient routes, using the
same `...guards` spread the file already uses:

```js
router.get('/recipes', ...guards, recipes.listRecipes);
router.get('/recipes/:scope/:match', ...guards, recipes.getRecipe);
```

with `import * as recipes from '../../controllers/v2/recipe.controller.js';` at the top.

- [ ] **Step 5: Run and watch it pass**

Run: `cd server && node --test src/controllers/v2/recipe.controller.test.js`
Expected: PASS, 6/6

- [ ] **Step 6: Confirm coverage and deduction agree on category rules**

Run: `grep -n "categoryByItem\|scope: 'category'" server/src/services/v2/orderScopes.js | head`
The engine keys category rules on `MenuItem.category`, the plain string. Task 1's
`coverageFor` must compare the same value. If these two ever disagree, the screen will
report a dish as covered while the engine deducts nothing for it — the exact lie this
slice exists to remove.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/v2/recipe.controller.js server/src/controllers/v2/recipe.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): recipe read endpoints with coverage"
```

---

## Task 3: Upsert a rule — the write path, through the schema hook

**Files:**
- Modify: `server/src/controllers/v2/recipe.controller.js`
- Modify: `server/src/controllers/v2/recipe.controller.test.js`
- Modify: `server/src/routes/v2/stock.routes.js`

**Interfaces:**
- Produces: `saveRecipe(req, res, next)` → `PUT /recipes/:scope/:match`, body
  `{ lines: [{ ingredientId, qty, unit, variants?, when? }], yield? }` → the same shape `getRecipe` returns
- Produces: `deleteRecipe(req, res, next)` → `DELETE /recipes/:scope/:match`

**This task's single most important property:** the write MUST go through
`.save()` on a Mongoose document, never `updateOne`/`findOneAndUpdate`. The
`pre('validate')` hook that rejects impossible conditions does not fire on update
operations, and a rule that silently never fires is worse than a rejected one.

- [ ] **Step 1: Write the failing test**

```js
describe('saveRecipe', () => {
  it('creates a rule, and reads back what it wrote', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    const r = res();
    await ctrl.saveRecipe(
      req({ scope: 'item', match: String(dish._id) },
          { lines: [{ ingredientId: String(ing._id), qty: 0.2, unit: 'litre' }] }),
      r, (e) => { throw e; });
    assert.equal(r.code, 200);
    assert.equal(r.body.lines.length, 1);
    assert.equal(r.body.lines[0].name, 'Milk');
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 1);
  });

  it('UPDATES the existing rule rather than inserting a second one', async () => {
    // The unique (restaurantId, scope, match) index is what makes the legacy
    // recipe-vs-stockLink precedence problem unrepresentable. A second document
    // for the same match must be impossible, not merely discouraged.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    const body = (qty) => ({ lines: [{ ingredientId: String(ing._id), qty, unit: 'litre' }] });
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, body(0.2)), res(), (e) => { throw e; });
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, body(0.3)), res(), (e) => { throw e; });
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 1);
    const saved = await Recipe.findOne({ restaurantId: RID }).lean();
    assert.equal(saved.lines[0].qty, 0.3);
  });

  it('saves a per-variant line', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, {
      lines: [{
        ingredientId: String(ing._id), qty: 0.2, unit: 'litre',
        variants: [{ key: 'small', label: 'Small', qty: 0.15 },
                   { key: 'large', label: 'Large', qty: 0.3 }],
      }],
    }), r, (e) => { throw e; });
    assert.equal(r.body.lines[0].variants.length, 2);
    assert.equal(r.body.lines[0].variants[1].qty, 0.3);
  });

  it('saves an order-type condition on an item rule', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Box', unit: 'piece', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Burger', price: 200 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, {
      lines: [{ ingredientId: String(ing._id), qty: 1, unit: 'piece',
                when: { orderType: 'delivery', variantKey: null } }],
    }), r, (e) => { throw e; });
    assert.equal(r.body.lines[0].when.orderType, 'delivery');
  });

  it('REFUSES a variant condition on a bill rule — the schema hook must run', async () => {
    // pre('validate') does not fire on updateOne/findOneAndUpdate. If this test
    // passes with a 200, the write path is bypassing the hook and the editor can
    // save rules that silently never fire.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Bag', unit: 'piece', stock: 0 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'bill', match: '-' }, {
      lines: [{ ingredientId: String(ing._id), qty: 1, unit: 'piece',
                when: { orderType: null, variantKey: 'large' } }],
    }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
    assert.match(r.body.error, /never fire/i);
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
  });

  it('refuses a line whose ingredient belongs to another outlet', async () => {
    const OTHER = new mongoose.Types.ObjectId();
    const theirs = await Ingredient.create({ restaurantId: OTHER, name: 'Theirs', unit: 'kg', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Ours', price: 10 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, {
      lines: [{ ingredientId: String(theirs._id), qty: 1, unit: 'kg' }],
    }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
  });

  it('refuses a non-positive quantity', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, {
      lines: [{ ingredientId: String(ing._id), qty: 0, unit: 'litre' }],
    }), r, (e) => { throw e; });
    assert.equal(r.code, 400);
  });

  it('an empty line list DELETES the rule rather than storing an empty one', async () => {
    // A rule with no lines is indistinguishable from no rule at deduction time,
    // but it counts as coverage — so leaving it behind would report a dish as
    // covered while it consumes nothing. That is the exact lie this slice exists
    // to remove.
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, {
      lines: [{ ingredientId: String(ing._id), qty: 0.2, unit: 'litre' }],
    }), res(), (e) => { throw e; });
    const r = res();
    await ctrl.saveRecipe(req({ scope: 'item', match: String(dish._id) }, { lines: [] }), r, (e) => { throw e; });
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
    assert.equal(r.body.exists, false);
  });
});

describe('deleteRecipe', () => {
  it('removes the rule and reports the dish as uncovered again', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 0 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120 });
    await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(dish._id),
      lines: [{ ingredientId: ing._id, qty: 0.2, unit: 'litre' }],
    });
    const r = res();
    await ctrl.deleteRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
    assert.equal(await Recipe.countDocuments({ restaurantId: RID }), 0);
    const list = res();
    await ctrl.listRecipes(req(), list, (e) => { throw e; });
    assert.equal(list.body.coverage.uncovered.length, 1);
  });
});
```

- [ ] **Step 2: Run and watch it fail**

Run: `cd server && node --test src/controllers/v2/recipe.controller.test.js`
Expected: FAIL — `ctrl.saveRecipe is not a function`

- [ ] **Step 3: Implement**

Append to `recipe.controller.js`:

```js
const bad = (res, error) => res.status(400).json({ error });

/**
 * The write path for every scope.
 *
 * `.save()` on a real document, never updateOne/findOneAndUpdate: the
 * pre('validate') hook in models/v2/Recipe.js is what refuses a condition that
 * could never fire (a variantKey on a bill rule) or one that would be ignored
 * rather than honoured (any `when` on production). Update operators skip that
 * hook entirely — which is why migrate-inventory-v2.js has to carry duplicate
 * guards — and a rule the owner believes is active but which silently does
 * nothing is the worst outcome this editor can produce.
 */
export async function saveRecipe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const scope = req.params.scope;
    const match = req.params.match === '-' ? '' : req.params.match;

    const incoming = Array.isArray(req.body?.lines) ? req.body.lines : null;
    if (!incoming) return bad(res, 'lines must be an array');

    // An empty rule counts as coverage while consuming nothing — the precise lie
    // this screen exists to remove. Saving nothing means deleting.
    if (incoming.length === 0) {
      await Recipe.deleteOne({ restaurantId, scope, match });
      return res.json({ exists: false, scope, match, yield: 1, lines: [] });
    }

    for (const l of incoming) {
      if (!mongoose.isValidObjectId(l?.ingredientId)) return bad(res, 'Each line needs an ingredient');
      const qty = Number(l.qty);
      if (!Number.isFinite(qty) || qty <= 0) return bad(res, 'Each line needs a quantity above zero');
    }

    const ids = incoming.map((l) => l.ingredientId);
    const owned = await IngredientV2.find({ restaurantId, _id: { $in: ids } }).select('_id unit').lean();
    if (owned.length !== new Set(ids.map(String)).size) {
      return bad(res, 'One of those ingredients does not belong to this outlet');
    }
    const unitById = new Map(owned.map((i) => [String(i._id), i.unit]));

    const lines = incoming.map((l) => ({
      ingredientId: new mongoose.Types.ObjectId(l.ingredientId),
      qty: Number(l.qty),
      unit: l.unit || unitById.get(String(l.ingredientId)),
      ...(Array.isArray(l.variants) && l.variants.length
        ? { variants: l.variants.map((v) => ({ key: v.key, label: v.label, qty: Number(v.qty) })) }
        : {}),
      when: {
        orderType: l.when?.orderType || null,
        variantKey: l.when?.variantKey || null,
      },
    }));

    let doc = await Recipe.findOne({ restaurantId, scope, match });
    if (!doc) doc = new Recipe({ restaurantId, scope, match });
    doc.lines = lines;
    if (req.body.yield !== undefined) doc.yield = Number(req.body.yield) || 1;

    try {
      await doc.save();
    } catch (err) {
      // ValidationError here is the schema hook doing its job — surface its
      // sentence, which already explains WHY the condition can never fire.
      if (err?.name === 'ValidationError' || err?.errors) {
        const first = Object.values(err.errors || {})[0];
        return bad(res, first?.message || err.message);
      }
      if (err?.message && /never fire|redundant|silently ignored/i.test(err.message)) {
        return bad(res, err.message);
      }
      throw err;
    }

    // Re-read through getRecipe so the response shape is identical to a plain
    // load — one shape for the editor to render, whether it just saved or just opened.
    return getRecipe(req, res, next);
  } catch (err) { next(err); }
}

export async function deleteRecipe(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const scope = req.params.scope;
    const match = req.params.match === '-' ? '' : req.params.match;
    await Recipe.deleteOne({ restaurantId, scope, match });
    res.json({ ok: true });
  } catch (err) { next(err); }
}
```

- [ ] **Step 4: Mount the write routes**

```js
router.put('/recipes/:scope/:match', ...guards, recipes.saveRecipe);
router.delete('/recipes/:scope/:match', ...guards, recipes.deleteRecipe);
```

- [ ] **Step 5: Run and watch it pass**

Run: `cd server && node --test src/controllers/v2/recipe.controller.test.js`
Expected: PASS, all of Task 2 + Task 3

- [ ] **Step 6: Discrimination check on the hook**

Temporarily replace the `doc.save()` block with
`await Recipe.updateOne({ restaurantId, scope, match }, { $set: { lines } }, { upsert: true });`
and re-run. The "REFUSES a variant condition on a bill rule" test MUST fail (it will
return 200 and store the impossible rule). Revert. This is the one property of this
task that a passing suite could otherwise hide.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/v2/recipe.controller.js server/src/controllers/v2/recipe.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): recipe write path, through the validation hook"
```

---

## Task 4: The API client module

**Files:**
- Create: `client/src/api/recipesV2.js`

**Interfaces:**
- Produces: `listRecipes(rid)`, `getRecipe(rid, scope, match)`, `saveRecipe(rid, scope, match, body)`, `deleteRecipe(rid, scope, match)`

- [ ] **Step 1: Write the module**

```js
import axios from './axiosInstance.js';

/**
 * Recipe rules for inventory v2. Mirrors stockV2.js — the `/v2` segment keeps
 * these calls from ever reaching the legacy recipe endpoints, which a flag-off
 * outlet still serves.
 *
 * `match` is empty for a `bill` rule, which cannot ride in a path segment, so
 * the server reads `-` as "empty". Encode everything else: an option label is
 * free text and will contain spaces and slashes.
 */
const base = (rid) => `/restaurants/${rid}/inventory/v2`;
const seg = (match) => (match === '' || match == null ? '-' : encodeURIComponent(match));

export const listRecipes = (rid) => axios.get(`${base(rid)}/recipes`);
export const getRecipe = (rid, scope, match) => axios.get(`${base(rid)}/recipes/${scope}/${seg(match)}`);
export const saveRecipe = (rid, scope, match, body) => axios.put(`${base(rid)}/recipes/${scope}/${seg(match)}`, body);
export const deleteRecipe = (rid, scope, match) => axios.delete(`${base(rid)}/recipes/${scope}/${seg(match)}`);
```

- [ ] **Step 2: Verify the server survives an encoded match**

Add to `server/src/controllers/v2/recipe.controller.test.js`:

```js
it('round-trips an option label containing a space and a slash', async () => {
  // Express decodes req.params, so "Extra%20cheese%2Flarge" arrives decoded —
  // but only if the client encoded it. This asserts the server side of that pair.
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Cheese', unit: 'kg', stock: 0 });
  const r = res();
  await ctrl.saveRecipe(req({ scope: 'option', match: 'Extra cheese/large' }, {
    lines: [{ ingredientId: String(ing._id), qty: 0.02, unit: 'kg' }],
  }), r, (e) => { throw e; });
  assert.equal(r.code, 200);
  const saved = await Recipe.findOne({ restaurantId: RID, scope: 'option' }).lean();
  assert.equal(saved.match, 'Extra cheese/large');
});
```

Run: `cd server && node --test src/controllers/v2/recipe.controller.test.js`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add client/src/api/recipesV2.js server/src/controllers/v2/recipe.controller.test.js
git commit -m "feat(inventory-v2): recipe API client"
```

---

## Task 5: One recipe line — quantity, and the two things it hides by default

**Files:**
- Create: `client/src/pages/owner/inventory/v2/RecipeLineRow.jsx`
- Create: `client/src/pages/owner/inventory/v2/__tests__/recipeLineRow.test.jsx`

**Interfaces:**
- Consumes: `UnitPicker` from `./UnitPicker.jsx` (props: `id`, `value`, `onChange`)
- Produces: default export `RecipeLineRow({ line, ingredients, variantOptions, onChange, onRemove, allowVariants, allowConditions })`
  - `line`: `{ ingredientId, name, qty, unit, variants, when }`
  - `variantOptions`: `[{ key, label }]` — sizes this dish actually sells; empty disables the variant control
  - `onChange(nextLine)`, `onRemove()`

This is spec §3's first two commitments made concrete: **ask for nothing by default**
(a line is an ingredient and a quantity) and **never show a matrix** (variants and
conditions are opt-in, per line).

- [ ] **Step 1: Write the failing test**

```jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RecipeLineRow from '../RecipeLineRow.jsx';

const line = { ingredientId: 'i1', name: 'Milk', qty: 0.2, unit: 'litre', variants: null, when: { orderType: null, variantKey: null } };
const setup = (over = {}) => {
  const onChange = vi.fn();
  render(<RecipeLineRow
    line={{ ...line, ...(over.line || {}) }}
    ingredients={[{ _id: 'i1', name: 'Milk', unit: 'litre' }, { _id: 'i2', name: 'Box', unit: 'piece' }]}
    variantOptions={over.variantOptions ?? [{ key: 'small', label: 'Small' }, { key: 'large', label: 'Large' }]}
    onChange={onChange}
    onRemove={over.onRemove || vi.fn()}
    allowVariants
    allowConditions
  />);
  return { onChange };
};

describe('RecipeLineRow', () => {
  it('asks for nothing but an ingredient and a quantity', () => {
    setup();
    expect(screen.getByDisplayValue('0.2')).toBeInTheDocument();
    // Neither the variant column nor the condition row is present until asked for.
    expect(screen.queryByTestId('variant-qty-small')).not.toBeInTheDocument();
    expect(screen.queryByTestId('condition-order-type')).not.toBeInTheDocument();
  });

  it('adds the variant column only when asked, seeded from the base quantity', async () => {
    const { onChange } = setup();
    await userEvent.click(screen.getByRole('button', { name: /differs by size/i }));
    expect(onChange).toHaveBeenCalled();
    const next = onChange.mock.calls.at(-1)[0];
    expect(next.variants.map((v) => v.key)).toEqual(['small', 'large']);
    // Seeded from the quantity already typed, so opening the control never
    // silently changes what the dish consumes.
    expect(next.variants.every((v) => v.qty === 0.2)).toBe(true);
  });

  it('adds the condition row only when asked', async () => {
    const { onChange } = setup();
    await userEvent.click(screen.getByRole('button', { name: /only sometimes/i }));
    const next = onChange.mock.calls.at(-1)[0];
    expect(next.when).toEqual({ orderType: null, variantKey: null, _open: true });
  });

  it('renders an existing per-variant line already open', () => {
    setup({ line: { variants: [{ key: 'small', label: 'Small', qty: 0.15 }, { key: 'large', label: 'Large', qty: 0.3 }] } });
    expect(screen.getByTestId('variant-qty-small')).toHaveValue(0.15);
    expect(screen.getByTestId('variant-qty-large')).toHaveValue(0.3);
  });

  it('renders an existing condition already open', () => {
    setup({ line: { when: { orderType: 'delivery', variantKey: null } } });
    expect(screen.getByTestId('condition-order-type')).toHaveValue('delivery');
  });

  it('offers no size control at all for a dish that sells no sizes', () => {
    setup({ variantOptions: [] });
    expect(screen.queryByRole('button', { name: /differs by size/i })).not.toBeInTheDocument();
  });

  it('removes itself', async () => {
    const onRemove = vi.fn();
    setup({ onRemove });
    await userEvent.click(screen.getByRole('button', { name: /remove milk/i }));
    expect(onRemove).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run and watch it fail**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/recipeLineRow.test.jsx`
Expected: FAIL — cannot resolve `../RecipeLineRow.jsx`

- [ ] **Step 3: Implement**

```jsx
import UnitPicker from './UnitPicker.jsx';

/**
 * One line of a rule: this dish consumes this much of this ingredient.
 *
 * Spec §3, first two commitments. A line asks for an ingredient and a quantity
 * and nothing else. "Differs by size" adds the variant column; "Only sometimes"
 * adds the condition row. An owner who needs neither never sees either, and
 * size × channel is never rendered as a grid — the matrix is what turns a recipe
 * screen into a spreadsheet, and a spreadsheet is how inventory becomes a problem.
 *
 * `when._open` is view state, not data: it keeps the condition row on screen
 * after it is added but before either field is chosen. The editor strips it
 * before saving (see RecipeEditorSheet's toPayload).
 */
export default function RecipeLineRow({
  line, ingredients, variantOptions = [], onChange, onRemove,
  allowVariants = true, allowConditions = true,
}) {
  const hasVariants = Array.isArray(line.variants) && line.variants.length > 0;
  const hasCondition = !!(line.when?.orderType || line.when?.variantKey || line.when?._open);
  const set = (patch) => onChange({ ...line, ...patch });

  return (
    <li className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-[9rem] flex-1">
          <label className="block text-xs font-medium text-slate-600" htmlFor={`ing-${line.ingredientId}`}>
            Ingredient
          </label>
          <select
            id={`ing-${line.ingredientId}`}
            value={line.ingredientId}
            onChange={(e) => {
              const next = ingredients.find((i) => i._id === e.target.value);
              set({ ingredientId: e.target.value, name: next?.name, unit: next?.unit || line.unit });
            }}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm"
          >
            {ingredients.map((i) => <option key={i._id} value={i._id}>{i.name}</option>)}
          </select>
        </div>

        {!hasVariants && (
          <div className="w-24">
            <label className="block text-xs font-medium text-slate-600" htmlFor={`qty-${line.ingredientId}`}>
              Quantity
            </label>
            <input
              id={`qty-${line.ingredientId}`}
              type="number" inputMode="decimal" step="any" min="0"
              value={line.qty ?? ''}
              onChange={(e) => set({ qty: e.target.value === '' ? '' : Number(e.target.value) })}
              className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-base tabular-nums"
            />
          </div>
        )}

        <div className="w-32">
          <label className="block text-xs font-medium text-slate-600" htmlFor={`unit-${line.ingredientId}`}>Unit</label>
          <UnitPicker id={`unit-${line.ingredientId}`} value={line.unit} onChange={(unit) => set({ unit })} />
        </div>

        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${line.name || 'line'}`}
          className="min-h-[44px] rounded-lg border border-slate-200 px-3 text-sm text-slate-600"
        >
          Remove
        </button>
      </div>

      {hasVariants && (
        <div className="mt-3">
          <p className="text-xs font-medium text-slate-600">Quantity by size</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {line.variants.map((v, idx) => (
              <label key={v.key} className="text-xs text-slate-600">
                {v.label}
                <input
                  data-testid={`variant-qty-${v.key}`}
                  type="number" inputMode="decimal" step="any" min="0"
                  value={v.qty ?? ''}
                  onChange={(e) => {
                    const variants = line.variants.map((x, i) => (
                      i === idx ? { ...x, qty: e.target.value === '' ? '' : Number(e.target.value) } : x));
                    set({ variants });
                  }}
                  className="mt-1 block min-h-[44px] w-24 rounded-lg border border-slate-200 px-2 text-base tabular-nums"
                />
              </label>
            ))}
            <button
              type="button"
              onClick={() => set({ variants: null })}
              className="self-end text-xs text-slate-500 underline"
            >
              Same for every size
            </button>
          </div>
        </div>
      )}

      {hasCondition && (
        <div className="mt-3 flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-2">
          <div>
            <label className="block text-xs font-medium text-slate-600" htmlFor={`ot-${line.ingredientId}`}>
              Only on
            </label>
            <select
              id={`ot-${line.ingredientId}`}
              data-testid="condition-order-type"
              value={line.when?.orderType || ''}
              onChange={(e) => set({ when: { ...line.when, orderType: e.target.value || null } })}
              className="mt-1 min-h-[44px] rounded-lg border border-slate-200 px-2 text-sm"
            >
              <option value="">Any order</option>
              <option value="dine_in">Dine-in</option>
              <option value="delivery">Delivery</option>
              <option value="counter">Takeaway</option>
            </select>
          </div>

          {variantOptions.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-600" htmlFor={`vk-${line.ingredientId}`}>
                Only for size
              </label>
              <select
                id={`vk-${line.ingredientId}`}
                data-testid="condition-variant"
                value={line.when?.variantKey || ''}
                onChange={(e) => set({ when: { ...line.when, variantKey: e.target.value || null } })}
                className="mt-1 min-h-[44px] rounded-lg border border-slate-200 px-2 text-sm"
              >
                <option value="">Any size</option>
                {variantOptions.map((v) => <option key={v.key} value={v.key}>{v.label}</option>)}
              </select>
            </div>
          )}

          <button
            type="button"
            onClick={() => set({ when: { orderType: null, variantKey: null } })}
            className="self-end text-xs text-slate-500 underline"
          >
            Always
          </button>
        </div>
      )}

      <div className="mt-2 flex gap-3">
        {allowVariants && !hasVariants && variantOptions.length > 0 && (
          <button
            type="button"
            onClick={() => set({
              variants: variantOptions.map((v) => ({ key: v.key, label: v.label, qty: line.qty })),
            })}
            className="text-xs font-medium text-slate-600 underline"
          >
            Differs by size
          </button>
        )}
        {allowConditions && !hasCondition && (
          <button
            type="button"
            onClick={() => set({ when: { orderType: null, variantKey: null, _open: true } })}
            className="text-xs font-medium text-slate-600 underline"
          >
            Only sometimes
          </button>
        )}
      </div>
    </li>
  );
}
```

- [ ] **Step 4: Run and watch it pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/recipeLineRow.test.jsx`
Expected: PASS, 7/7

- [ ] **Step 5: Discrimination check**

Change the seed in "Differs by size" from `qty: line.qty` to `qty: 0` and re-run. The
seeded-from-base-quantity assertion MUST fail. Revert.

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/owner/inventory/v2/RecipeLineRow.jsx client/src/pages/owner/inventory/v2/__tests__/recipeLineRow.test.jsx
git commit -m "feat(inventory-v2): recipe line row, with variants and conditions by exception"
```

---

## Task 6: The editor sheet — three tabs over one rule set

**Files:**
- Create: `client/src/pages/owner/inventory/v2/RecipeEditorSheet.jsx`
- Create: `client/src/pages/owner/inventory/v2/__tests__/recipeEditorSheet.test.jsx`

**Interfaces:**
- Consumes: `SheetShell` from `./SheetShell.jsx` (props `title`, `onClose`, children);
  `RecipeLineRow` (Task 5); `getRecipe`/`saveRecipe` from `../../../../api/recipesV2.js`
- Produces: default export `RecipeEditorSheet({ target, restaurantId, ingredients, onClose, onSaved })`
  - `target`: `{ kind: 'dish' | 'category' | 'option' | 'bill' | 'order_type', id, name, variantOptions }`

**Tabs and the scopes behind them:**

| Tab | Scope written |
|---|---|
| Ingredients | `item` (a dish) or `category` |
| Served with | `option` |
| Packaging | `item` lines carrying `when`, plus `bill` / `order_type` |

The tab is a view over scopes, not a separate document — one dish's packaging line
and its milk line live in the same `item` rule, because the unique index says a dish
has exactly one.

- [ ] **Step 1: Write the failing test**

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGet = vi.fn();
const mockSave = vi.fn();
vi.mock('../../../../../api/recipesV2.js', () => ({
  getRecipe: (...a) => mockGet(...a),
  saveRecipe: (...a) => mockSave(...a),
  deleteRecipe: vi.fn(),
  listRecipes: vi.fn(),
}));

import RecipeEditorSheet from '../RecipeEditorSheet.jsx';

const INGREDIENTS = [
  { _id: 'i1', name: 'Milk', unit: 'litre' },
  { _id: 'i2', name: 'Delivery box', unit: 'piece' },
];
const TARGET = {
  kind: 'dish', id: 'd1', name: 'Latte',
  variantOptions: [{ key: 'small', label: 'Small' }, { key: 'large', label: 'Large' }],
};

const payload = (lines = []) => ({ data: { exists: lines.length > 0, scope: 'item', match: 'd1', yield: 1, lines } });

beforeEach(() => {
  vi.clearAllMocks();
  mockGet.mockResolvedValue(payload([
    { ingredientId: 'i1', name: 'Milk', qty: 0.2, unit: 'litre', variants: null, when: { orderType: null, variantKey: null } },
  ]));
  mockSave.mockResolvedValue(payload([]));
});

const open = () => render(
  <RecipeEditorSheet target={TARGET} restaurantId="r1" ingredients={INGREDIENTS} onClose={vi.fn()} onSaved={vi.fn()} />,
);

describe('RecipeEditorSheet', () => {
  it('loads the dish rule and shows its lines under Ingredients', async () => {
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    expect(mockGet).toHaveBeenCalledWith('r1', 'item', 'd1');
  });

  it('sends only the unconditioned lines back under Ingredients, and keeps packaging lines intact', async () => {
    // The tabs are a VIEW over one rule. Saving from the Ingredients tab must not
    // drop the packaging line that lives in the same `item` document — that would
    // silently delete the delivery box every time someone edited the milk.
    mockGet.mockResolvedValue(payload([
      { ingredientId: 'i1', name: 'Milk', qty: 0.2, unit: 'litre', variants: null, when: { orderType: null, variantKey: null } },
      { ingredientId: 'i2', name: 'Delivery box', qty: 1, unit: 'piece', variants: null, when: { orderType: 'delivery', variantKey: null } },
    ]));
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    const body = mockSave.mock.calls.at(-1)[3];
    expect(body.lines).toHaveLength(2);
    expect(body.lines.find((l) => l.ingredientId === 'i2').when.orderType).toBe('delivery');
  });

  it('strips the _open view flag before saving', async () => {
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getAllByRole('button', { name: /only sometimes/i })[0]);
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(mockSave).toHaveBeenCalled());
    const body = mockSave.mock.calls.at(-1)[3];
    expect(body.lines[0].when).not.toHaveProperty('_open');
  });

  it('the Packaging tab shows the conditioned lines', async () => {
    mockGet.mockResolvedValue(payload([
      { ingredientId: 'i1', name: 'Milk', qty: 0.2, unit: 'litre', variants: null, when: { orderType: null, variantKey: null } },
      { ingredientId: 'i2', name: 'Delivery box', qty: 1, unit: 'piece', variants: null, when: { orderType: 'delivery', variantKey: null } },
    ]));
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('tab', { name: /packaging/i }));
    expect(screen.getByTestId('condition-order-type')).toHaveValue('delivery');
  });

  it('surfaces a server refusal instead of pretending the save worked', async () => {
    mockSave.mockRejectedValueOnce({
      response: { data: { error: 'A variant condition cannot be used on a bill rule — it is collected once per order.' } },
    });
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/collected once per order/i));
  });

  it('adds a line', async () => {
    open();
    await waitFor(() => expect(screen.getByDisplayValue('0.2')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /add ingredient/i }));
    expect(screen.getAllByLabelText(/^ingredient$/i).length).toBe(2);
  });
});
```

- [ ] **Step 2: Run and watch it fail**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/recipeEditorSheet.test.jsx`
Expected: FAIL — cannot resolve `../RecipeEditorSheet.jsx`

- [ ] **Step 3: Implement**

```jsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import SheetShell from './SheetShell.jsx';
import RecipeLineRow from './RecipeLineRow.jsx';
import { getRecipe, saveRecipe } from '../../../../api/recipesV2.js';

const SCOPE_FOR = { dish: 'item', category: 'category', option: 'option', bill: 'bill', order_type: 'order_type' };

const TABS = [
  ['ingredients', 'Ingredients'],
  ['served', 'Served with'],
  ['packaging', 'Packaging'],
];

const isConditioned = (l) => !!(l.when?.orderType || l.when?.variantKey);

/**
 * One editor for everything a dish consumes.
 *
 * The three tabs are a VIEW over a single rule document, not three documents.
 * `recipes_v2` carries a unique (restaurantId, scope, match) index — a dish has
 * exactly one `item` rule — so the Ingredients tab and the Packaging tab are two
 * lenses on the same `lines` array, filtered by whether a line carries a
 * condition. That is why `save` always sends the WHOLE array: sending only the
 * visible tab's lines would delete the other tab's work on every save.
 */
export default function RecipeEditorSheet({ target, restaurantId, ingredients, onClose, onSaved }) {
  const scope = SCOPE_FOR[target.kind];
  const [tab, setTab] = useState('ingredients');
  const [lines, setLines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getRecipe(restaurantId, scope, target.id)
      .then((r) => { if (alive) { setLines(r.data.lines || []); setError(''); } })
      .catch((e) => { if (alive) setError(e?.response?.data?.error || 'Could not open this recipe'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [restaurantId, scope, target.id]);

  const shown = useMemo(() => (
    tab === 'packaging' ? lines.filter(isConditioned) : lines.filter((l) => !isConditioned(l))
  ), [lines, tab]);

  const replace = useCallback((line, next) => {
    setLines((all) => all.map((l) => (l === line ? next : l)));
  }, []);

  const toPayload = (all) => all
    .filter((l) => l.ingredientId && l.qty !== '' && l.qty != null)
    .map((l) => ({
      ingredientId: l.ingredientId,
      qty: Number(l.qty),
      unit: l.unit,
      ...(Array.isArray(l.variants) && l.variants.length ? { variants: l.variants } : {}),
      // `_open` is view state — it keeps a freshly-added condition row on screen
      // and must never reach the server.
      when: { orderType: l.when?.orderType || null, variantKey: l.when?.variantKey || null },
    }));

  async function save() {
    setBusy(true);
    setError('');
    try {
      await saveRecipe(restaurantId, scope, target.id, { lines: toPayload(lines) });
      onSaved?.();
      onClose?.();
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not save this recipe');
    } finally {
      setBusy(false);
    }
  }

  const addLine = () => setLines((all) => [...all, {
    ingredientId: ingredients[0]?._id,
    name: ingredients[0]?.name,
    qty: '',
    unit: ingredients[0]?.unit || 'kg',
    variants: null,
    when: tab === 'packaging'
      ? { orderType: 'delivery', variantKey: null }
      : { orderType: null, variantKey: null },
  }]);

  return (
    <SheetShell title={target.name} onClose={onClose}>
      <div role="tablist" className="flex gap-1 border-b border-slate-200">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`min-h-[44px] px-3 text-sm font-medium ${
              tab === key ? 'border-b-2 border-slate-900 text-slate-900' : 'text-slate-500'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading && <p className="mt-4 text-sm text-slate-500">Opening…</p>}
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {!loading && (
        <>
          {shown.length === 0 && (
            <p className="mt-4 text-sm text-slate-500">
              {tab === 'packaging'
                ? 'Nothing is packed with this yet.'
                : 'This consumes nothing yet — add what it uses.'}
            </p>
          )}

          <ul className="mt-3 space-y-2">
            {shown.map((line, i) => (
              <RecipeLineRow
                key={`${line.ingredientId}-${i}`}
                line={line}
                ingredients={ingredients}
                variantOptions={target.variantOptions || []}
                onChange={(next) => replace(line, next)}
                onRemove={() => setLines((all) => all.filter((l) => l !== line))}
                allowVariants={tab !== 'packaging'}
                allowConditions
              />
            ))}
          </ul>

          <button
            type="button"
            onClick={addLine}
            className="mt-3 min-h-[44px] rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700"
          >
            Add ingredient
          </button>

          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={onClose}
                    className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-sm text-slate-700">
              Cancel
            </button>
            <button type="button" onClick={save} disabled={busy}
                    className="min-h-[44px] rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white disabled:opacity-40">
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </>
      )}
    </SheetShell>
  );
}
```

- [ ] **Step 4: Run and watch it pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/recipeEditorSheet.test.jsx`
Expected: PASS, 6/6

- [ ] **Step 5: Discrimination check on the whole-array save**

Temporarily change `toPayload(lines)` to `toPayload(shown)` and re-run. The "keeps
packaging lines intact" test MUST fail. Revert. This is the bug that would silently
delete a dish's delivery box every time someone edited its milk.

- [ ] **Step 6: Verify SheetShell's real props**

Run: `grep -n "export default function SheetShell" -A 6 client/src/pages/owner/inventory/v2/SheetShell.jsx`
If it does not accept `title`, adapt this component to the real signature rather than
changing SheetShell — five other sheets depend on it.

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/owner/inventory/v2/RecipeEditorSheet.jsx client/src/pages/owner/inventory/v2/__tests__/recipeEditorSheet.test.jsx
git commit -m "feat(inventory-v2): the three-tab recipe editor"
```

---

## Task 7: The landing screen — coverage first

**Files:**
- Create: `client/src/pages/owner/inventory/v2/RecipesV2.jsx`
- Create: `client/src/pages/owner/inventory/v2/__tests__/recipesV2.test.jsx`

**Interfaces:**
- Consumes: `listRecipes` (Task 4), `listStock` from `../../../../api/stockV2.js`,
  `RecipeEditorSheet` (Task 6), `useRestaurant` from `../../../../context/RestaurantContext.jsx`
- Produces: default export `RecipesV2()`

Spec §3's third commitment and the slice's highest-value item: the landing view answers
*which dishes consume nothing?* before it is asked.

- [ ] **Step 1: Write the failing test**

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockList = vi.fn();
const mockStock = vi.fn();
vi.mock('../../../../../api/recipesV2.js', () => ({
  listRecipes: (...a) => mockList(...a),
  getRecipe: vi.fn().mockResolvedValue({ data: { exists: false, lines: [] } }),
  saveRecipe: vi.fn(),
  deleteRecipe: vi.fn(),
}));
vi.mock('../../../../../api/stockV2.js', () => ({ listStock: (...a) => mockStock(...a) }));
vi.mock('../../../../../context/RestaurantContext.jsx', () => ({
  useRestaurant: () => ({ _id: 'r1', name: 'Test' }),
}));

import RecipesV2 from '../RecipesV2.jsx';

beforeEach(() => {
  vi.clearAllMocks();
  mockStock.mockResolvedValue({ data: [{ _id: 'i1', name: 'Milk', unit: 'litre' }] });
  mockList.mockResolvedValue({ data: {
    coverage: { covered: 12, uncovered: [
      { menuItemId: 'd9', name: 'Water Bottle', categoryName: 'Drinks' },
      { menuItemId: 'd8', name: 'Chips', categoryName: 'Sides' },
    ] },
    rules: [{ _id: 'x1', scope: 'item', match: 'd1', matchName: 'Latte', lineCount: 2, yield: 1 }],
  } });
});

describe('RecipesV2', () => {
  it('leads with what consumes nothing', async () => {
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByTestId('uncovered-count')).toHaveTextContent('2'));
    expect(screen.getByText('Water Bottle')).toBeInTheDocument();
    expect(screen.getByText('Chips')).toBeInTheDocument();
  });

  it('says so plainly when everything is covered', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 14, uncovered: [] },
      rules: [{ _id: 'x1', scope: 'item', match: 'd1', matchName: 'Latte', lineCount: 2, yield: 1 }],
    } });
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByText(/every dish on sale consumes something/i)).toBeInTheDocument());
    expect(screen.queryByTestId('uncovered-count')).not.toBeInTheDocument();
  });

  it('opens the editor on an uncovered dish', async () => {
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByText('Water Bottle')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: /water bottle/i }));
    await waitFor(() => expect(screen.getByRole('tab', { name: /ingredients/i })).toBeInTheDocument());
  });

  it('lists the rules that do exist, with how many lines each carries', async () => {
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByText('Latte')).toBeInTheDocument());
    expect(screen.getByTestId('rule-lines-x1')).toHaveTextContent('2');
  });

  it('surfaces a load failure rather than rendering an empty screen', async () => {
    mockList.mockRejectedValue({ response: { data: { error: 'Inventory v2 is off for this outlet' } } });
    render(<RecipesV2 />);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/inventory v2 is off/i));
  });
});
```

- [ ] **Step 2: Run and watch it fail**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/recipesV2.test.jsx`
Expected: FAIL — cannot resolve `../RecipesV2.jsx`

- [ ] **Step 3: Implement**

```jsx
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRestaurant } from '../../../../context/RestaurantContext.jsx';
import { listRecipes } from '../../../../api/recipesV2.js';
import { listStock } from '../../../../api/stockV2.js';
import RecipeEditorSheet from './RecipeEditorSheet.jsx';

/**
 * Recipes & mixes — the landing view.
 *
 * It opens on coverage, not on a rule list, because spec §3 names that the single
 * highest-value thing here: a dish with no `item` rule and no `category` rule
 * deducts nothing every time it sells, and the only way to find that today is to
 * notice the stock never moved. A rule list answers "what have I written"; this
 * answers "what have I missed", which is the question that costs money.
 */
export default function RecipesV2() {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;

  const [data, setData] = useState(null);
  const [ingredients, setIngredients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    if (!rid) return;
    setLoading(true);
    setError('');
    try {
      const [rules, stock] = await Promise.all([listRecipes(rid), listStock(rid)]);
      setData(rules.data);
      setIngredients(stock.data || []);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not load recipes');
    } finally {
      setLoading(false);
    }
  }, [rid]);

  useEffect(() => { load(); }, [load]);

  const rules = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = data?.rules || [];
    return q ? all.filter((r) => r.matchName.toLowerCase().includes(q)) : all;
  }, [data, query]);

  const uncovered = data?.coverage?.uncovered || [];

  return (
    <div className="mx-auto w-full max-w-2xl px-3 pb-24 pt-4 lg:max-w-5xl lg:px-6">
      <h1 className="text-xl font-semibold tracking-tight text-slate-900">Recipes &amp; mixes</h1>

      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && <p className="mt-4 text-sm text-slate-500">Loading…</p>}

      {data && !loading && (
        <>
          {uncovered.length > 0 ? (
            <section className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
              <p className="text-sm font-semibold text-amber-900">
                <span data-testid="uncovered-count">{uncovered.length}</span>
                {uncovered.length === 1 ? ' dish consumes nothing' : ' dishes consume nothing'}
              </p>
              <p className="mt-1 text-xs text-amber-800">
                These sell without moving any stock. Give each one a recipe, or put its whole
                category on one.
              </p>
              <ul className="mt-3 flex flex-wrap gap-2">
                {uncovered.map((u) => (
                  <li key={String(u.menuItemId)}>
                    <button
                      type="button"
                      onClick={() => setEditing({ kind: 'dish', id: String(u.menuItemId), name: u.name, variantOptions: [] })}
                      className="min-h-[44px] rounded-lg border border-amber-300 bg-white px-3 text-sm font-medium text-amber-900"
                    >
                      {u.name}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              Every dish on sale consumes something.
            </p>
          )}

          <label className="mt-4 flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search recipes"
              className="w-full bg-transparent text-sm outline-none"
            />
          </label>

          <ul className="mt-3 space-y-2">
            {rules.map((r) => (
              <li key={r._id}>
                <button
                  type="button"
                  onClick={() => setEditing({
                    kind: r.scope === 'item' ? 'dish' : r.scope,
                    id: r.match || '-', name: r.matchName, variantOptions: [],
                  })}
                  className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2 text-left"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-slate-900">{r.matchName}</span>
                    <span className="text-xs capitalize text-slate-500">{r.scope.replace('_', ' ')}</span>
                  </span>
                  <span data-testid={`rule-lines-${r._id}`} className="shrink-0 text-xs tabular-nums text-slate-500">
                    {r.lineCount} {r.lineCount === 1 ? 'line' : 'lines'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {editing && (
        <RecipeEditorSheet
          target={editing}
          restaurantId={rid}
          ingredients={ingredients}
          onClose={() => setEditing(null)}
          onSaved={load}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 4: Run and watch it pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/recipesV2.test.jsx`
Expected: PASS, 5/5

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/inventory/v2/RecipesV2.jsx client/src/pages/owner/inventory/v2/__tests__/recipesV2.test.jsx
git commit -m "feat(inventory-v2): recipes landing, coverage first"
```

---

## Task 8: Variant options — so "differs by size" offers the real sizes

**Files:**
- Modify: `server/src/controllers/v2/recipe.controller.js`
- Modify: `server/src/controllers/v2/recipe.controller.test.js`
- Modify: `client/src/pages/owner/inventory/v2/RecipesV2.jsx`

**Interfaces:**
- `getRecipe`'s response gains `variantOptions: [{ key, label }]` for `scope: 'item'`

Task 5 takes `variantOptions` as a prop and Task 7 passes `[]`, so the size control
never appears. This task supplies the real list from `MenuItem.priceVariants`.

- [ ] **Step 1: Re-confirm the shape (already verified while writing this plan)**

`PriceVariantSchema` in `server/src/models/MenuItem.js` is
`{ key, label, price, aggregatorPrice?, zonePrices? }` — it carries an explicit `key`.
**Use `v.key`. Never slug the label.** `orderScopes.js:16` builds the order-side
descriptor as `variantKey: v.key`, and `:53` compares
`when.variantKey !== variant?.variantKey`, so a key derived any other way produces a
rule that silently never fires.

Run both to confirm nothing has moved:
`grep -n "key:" -A 1 server/src/models/MenuItem.js | grep -A 1 PriceVariant`
`grep -n "variantKey" server/src/services/v2/orderScopes.js | head`

- [ ] **Step 2: Write the failing test**

```js
it('offers the dish\'s real sizes, keyed the way the engine matches them', async () => {
  const dish = await MenuItem.create({
    restaurantId: RID, category: 'Beverages', name: 'Latte', price: 120,
    priceVariants: [
      { key: 'sm', label: 'Small', price: 100 },
      { key: 'lg', label: 'Large', price: 150 },
    ],
  });
  const r = res();
  await ctrl.getRecipe(req({ scope: 'item', match: String(dish._id) }), r, (e) => { throw e; });
  assert.deepEqual(r.body.variantOptions, [
    { key: 'sm', label: 'Small' },
    { key: 'lg', label: 'Large' },
  ]);
  // The key must be priceVariants[].key verbatim — orderScopes.js compares
  // when.variantKey against exactly this, so a slugged label never fires.
  assert.notEqual(r.body.variantOptions[0].key, 'Small');
});

it('offers no sizes for a scope that has none', async () => {
  const r = res();
  await ctrl.getRecipe(req({ scope: 'bill', match: '-' }), r, (e) => { throw e; });
  assert.deepEqual(r.body.variantOptions, []);
});
```

- [ ] **Step 3: Run and watch it fail**

Run: `cd server && node --test src/controllers/v2/recipe.controller.test.js`
Expected: FAIL — `variantOptions` undefined

- [ ] **Step 4: Implement**

In `getRecipe`, before `res.json`:

```js
    // The sizes this dish actually sells. `when.variantKey` is compared against
    // these at deduction time (services/v2/orderScopes.js), so the editor must
    // offer exactly what the engine will match — a hand-typed key is a rule that
    // never fires.
    let variantOptions = [];
    if (scope === 'item' && mongoose.isValidObjectId(match)) {
      const dish = await MenuItem.findOne({ restaurantId, _id: match }).select('priceVariants').lean();
      variantOptions = (dish?.priceVariants || [])
        .filter((v) => v?.key)
        .map((v) => ({ key: v.key, label: v.label || v.key }));
    }
```

and add `variantOptions` to the response object.

- [ ] **Step 5: Pass it through the client**

In `RecipeEditorSheet.jsx`, hold the loaded response's `variantOptions` in state and
prefer it over `target.variantOptions`:

```js
  const [variantOptions, setVariantOptions] = useState(target.variantOptions || []);
```
set it in the `getRecipe` `.then` (`setVariantOptions(r.data.variantOptions || [])`),
and pass `variantOptions={variantOptions}` to `RecipeLineRow`.

- [ ] **Step 6: Run both suites**

Run: `cd server && node --test src/controllers/v2/recipe.controller.test.js`
Run: `cd client && npx vitest run src/pages/owner/inventory/v2`
Expected: both PASS

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/v2/recipe.controller.js server/src/controllers/v2/recipe.controller.test.js client/src/pages/owner/inventory/v2/RecipeEditorSheet.jsx
git commit -m "feat(inventory-v2): offer a dish's real sizes in the editor"
```

---

## Task 9: Route the flagged outlet to the new editor, and retire StockLinkPage

**Files:**
- Modify: `client/src/App.jsx`
- Modify: `client/src/components/inventory/__tests__/inventoryV2Gate.test.jsx` (only if it asserts the retired route)
- Delete: `client/src/pages/owner/inventory/StockLinkPage.jsx`

**Interfaces:**
- Consumes: `InventoryV2Gate` (`v2` / `legacy` props)

Spec §3: *"`StockLinkPage.jsx` is retired, not extended. It is the screen whose absence
of variant support caused the gap."*

- [ ] **Step 1: Point the recipe and packaging routes at v2**

In `client/src/App.jsx`, replace these two lines:

```jsx
<Route path="inventory/recipes"    element={<InventoryV2Gate v2={<div className="inv-fade"><RecipesMixes /></div>}  legacy={<div className="inv-fade"><RecipesMixes /></div>} />} />
<Route path="inventory/packaging"  element={<InventoryV2Gate v2={<div className="inv-fade"><PackagingRules /></div>} legacy={<div className="inv-fade"><PackagingRules /></div>} />} />
```

with:

```jsx
<Route path="inventory/recipes"    element={<InventoryV2Gate v2={<div className="inv-fade"><RecipesV2 /></div>}     legacy={<div className="inv-fade"><RecipesMixes /></div>} />} />
{/* Packaging is a TAB of the v2 editor, not its own screen — spec §8 slice 5
    folds three screens into one. A flag-off outlet keeps the legacy page. */}
<Route path="inventory/packaging"  element={<InventoryV2Gate v2={<Navigate to="/owner/inventory/recipes" replace />} legacy={<div className="inv-fade"><PackagingRules /></div>} />} />
```

with `const RecipesV2 = lazy(() => import('./pages/owner/inventory/v2/RecipesV2.jsx'));`
added beside the other v2 lazy imports, and `Navigate` imported from `react-router-dom`
if it is not already.

- [ ] **Step 2: Retire the stock-link route**

Replace:

```jsx
<Route path="inventory/stock-links" element={<InventoryV2Gate v2={<div className="inv-fade"><StockLinkPage /></div>} legacy={<div className="inv-fade"><StockLinkPage /></div>} />} />
```

with:

```jsx
{/* Retired in slice 5. A link item is not a separate concept in v2 — it is an
    `item` rule with one line — so it is edited in the recipe editor like
    everything else. Flag-off outlets keep the legacy screen; a bookmarked URL on
    a v2 outlet lands on the editor rather than 404ing. */}
<Route path="inventory/stock-links" element={<InventoryV2Gate v2={<Navigate to="/owner/inventory/recipes" replace />} legacy={<div className="inv-fade"><StockLinkPage /></div>} />} />
```

- [ ] **Step 3: Check for other references before deleting anything**

Run: `cd client && grep -rn "StockLinkPage\|stock-links" src --include=*.jsx --include=*.js | grep -v node_modules`

Every hit must be either the route above or a legacy-only path. **Do not delete
`StockLinkPage.jsx`** — the legacy branch still renders it for flag-off outlets, which
is all 51 of them. It is retired from the v2 experience, not from the codebase; the file
is deleted in slice 8 with the rest of the legacy generation.

- [ ] **Step 4: Run the affected suites**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2 src/components/inventory`
Expected: PASS. If `inventoryV2Gate.test.jsx` asserted the retired route's v2 branch,
update the assertion to the redirect and say so in the commit message.

- [ ] **Step 5: Commit**

```bash
git add client/src/App.jsx client/src/components/inventory/__tests__/inventoryV2Gate.test.jsx
git commit -m "feat(inventory-v2): route recipes and packaging to the new editor"
```

---

## Task 10: Whole-slice verification

**Files:** none created; this task is the gate.

- [ ] **Step 1: Full server v2 suite**

Run: `cd server && node --test $(grep -rl "from 'node:test'" src/services/v2 src/controllers/v2 src/models/v2 --include='*.test.js' | tr '\n' ' ')`
Expected: 0 failures. Record the count in the ledger.

- [ ] **Step 2: Full client v2 suite**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2 src/components/inventory`
Expected: 0 failures.

- [ ] **Step 3: Confirm no second mount point appeared**

Run: `grep -rn "recipes" server/src/routes/ | grep -v node_modules`
Every v2 recipe route must live in `src/routes/v2/stock.routes.js` and nowhere else.
A route mounted outside it skips `requireInventoryV2` and the password-unlock gate.

- [ ] **Step 4: Confirm the write path still runs the hook**

Run: `grep -n "updateOne\|findOneAndUpdate" server/src/controllers/v2/recipe.controller.js`
Expected: **no matches.** Any hit means a write is bypassing `pre('validate')` and can
store a rule that silently never fires.

- [ ] **Step 5: Manual pass on Sip & Kush (test DB only)**

Dev servers run from the worktree with `nohup … & disown`. With Sip & Kush
(`69a9a9afd8c7faa0e4f76bf3`) on `restrobomb_test`:

1. Open `/owner/inventory/recipes`. The coverage banner names dishes that consume nothing.
2. Open one. Add an ingredient and a quantity. Save. Re-open — the line is there.
3. On a dish with sizes, use **Differs by size**, set different quantities, save, re-open.
4. Use **Only sometimes**, set *Only on → Delivery*, save. Confirm on the Packaging tab.
5. Confirm the coverage count drops by one after the first save.

- [ ] **Step 6: Commit the ledger and push**

```bash
git add .superpowers/sdd
git commit -m "docs: slice 5 execution ledger"
git push origin feat/inventory-redesign
```

---

## Notes for whoever executes this

- **The plan is the likeliest source of defects, not the implementation.** Across slices
  3, 4 and 4.5 nearly every review finding was an error in the brief: invented enum
  values, a response formula stale under concurrency, a guard ordered ahead of authz, a
  test that proved nothing. If a step looks wrong, it probably is — say so rather than
  implementing it faithfully.
- **Run the discrimination checks.** Tasks 1, 3, 5 and 6 each carry one. Three fixtures
  in earlier slices passed whether or not the code was correct. A test you have not seen
  fail is not evidence.
- **Verify claims in comments before writing them.** Three times in earlier slices a
  confident justification did not survive being looked up.
