# Inventory v2 — Slice E1: Size-aware deduction, finished — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An owner can say once "every Coffee: Small cup on Small, Large cup on Large" (or the same for an add-on), see exactly what one order would take out of stock, and get told when a sized dish or a renamed size would deduct the wrong thing.

**Architecture:** The engine already supports per-size lines (`RecipeV2.lines[].variants` and `when.variantKey`, evaluated in `services/v2/orderScopes.js`). This slice feeds real sizes to category and add-on rules through one new pure helper (`services/v2/sizeOptions.js`), lets combo components deduct at their own size, extends `recipeCoverage` with two size warnings, adds a read-only preview endpoint that runs `collectOrderDeltas` on a synthetic order, exposes all of it in `RecipesV2` / `RecipeEditorSheet`, and migrates legacy `ModifierOption.variantLinks`. No schema change to `RecipeV2`, `Order` or `MenuItem`.

**Tech Stack:** Node 20 ESM, Express, Mongoose, `node:test` + mongodb-memory-server (server); React 18 + Vite + Tailwind, vitest + Testing Library (client).

**Spec:** `docs/superpowers/specs/2026-09-27-inventory-v2-client-epics-roadmap.md` §1 Epic 1 (gaps G1–G6). Background: `docs/superpowers/specs/2026-08-11-rule-conditions-and-purchasing-design.md` §2.

**Branch / worktree:** new branch `feat/inv-e1-sizes` off `feat/inventory-redesign` @ 01c4bd77, in worktree `~/Desktop/restrobomb.worktrees/inv-e1-sizes` (create via superpowers:using-git-worktrees). Merge back into `feat/inventory-redesign`, never straight to `main`. No push without explicit yes.

## Global Constraints

- All stock writes go through `applyStockChange` (`services/v2/stockLedger.service.js:41`). This slice adds **no** stock writes; the preview endpoint must never write.
- `conditionHolds` / `lineQuantity` semantics in `orderScopes.js` must not change for existing rules: an unconditioned line fires on every order; a size-conditioned line never fires on an unsized order line.
- Size keys are matched verbatim (`when.variantKey === order line variantKey`). Sizes offered to the editor must be the real `MenuItem.priceVariants[].key` values, never slugs.
- Keys that are not sizes and must be ignored by size logic: `NOT_SIZE_KEYS = ['dinein', 'takeaway', 'ac', 'non_ac', 'default']` (channel keys from `client/src/utils/channelPrice.js:13`, zone keys from `order.controller.js:423-428`, and the drawer's placeholder `default`).
- Every v2 endpoint stays behind `...guards` in `routes/v2/stock.routes.js` (inventory plan feature + `requireInventoryV2`) and calls `assertRestaurantMatch(req)` first.
- Server tests: `node:test` + `node:assert/strict`, one `MongoMemoryServer` per file, `binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined }`. Run one file: `cd server && node --test src/path/file.test.js`.
- Client tests: vitest; run one file: `cd client && npx vitest run src/path/file.test.jsx`. Do NOT run the full client suite in one go (`ConnectFirstPulsePage.test.jsx` hangs, pre-existing).
- UI copy is plain shop language ("size", "add-on", "cup"), not "variant", "scope", "rule".

## Review Focus

1. **Category with mixed sizes** — Coffees sold as Small/Large and one as Regular only: the category editor must list Small, Large and Regular with a dish count each, and a Large-only cup line must not fire on the Regular-only dish. (Task 1 test "unions sizes across the category, counting dishes".)
2. **Renamed size key** — owner renames "Large" (key `large`) to "Big" (key `big`) in the menu; old `when.variantKey: 'large'` lines stop firing silently. Coverage must list it. (Task 3 test "flags a size the menu no longer sells".)
3. **Channel/zone keys mistaken for sizes** — a dish priced `dinein`/`takeaway` or `ac`/`non_ac` is not "sized"; no size-blind warning, not offered as sizes. (Task 1 + Task 3 tests on NOT_SIZE_KEYS.)
4. **Combo whose component was punched with no size** — must behave exactly as today (parent line variant), not deduct nothing. (Task 2 test "(c) no component size → parent size, as before".)
5. **Preview with an add-on label containing a slash / an order type with bill rules** — preview must include bill + order_type lines and must not write a StockLog row. (Task 4 tests "includes once-per-order packaging" and "writes nothing".)

---

## File map

| File | Change | Responsibility |
|---|---|---|
| `server/src/services/v2/sizeOptions.js` | **create** | Pure: which sizes a rule can see (item / category / option), `NOT_SIZE_KEYS`; async loader; category + add-on target lists |
| `server/src/services/v2/sizeOptions.test.js` | create | |
| `server/src/controllers/v2/recipe.controller.js` | modify `getRecipe` (L82-124), `listRecipes` (L51-80); add `previewDeduction` | |
| `server/src/controllers/v2/recipe.controller.test.js` | extend | |
| `server/src/services/v2/orderScopes.js` | modify step 2 (L100-109) + step 6 combo loop (L167-172) | combo component size |
| `server/src/services/v2/orderScopes.test.js` | extend | |
| `server/src/services/v2/recipeCoverage.js` | extend return shape | `sizeBlind`, `staleSizeKeys` |
| `server/src/services/v2/recipeCoverage.test.js` | extend | |
| `server/src/routes/v2/stock.routes.js` | add 1 route | |
| `server/src/scripts/migrate-inventory-v2.js` | modify option loop (L327-363) | variantLinks |
| `server/src/scripts/migrate-inventory-v2.test.js` | extend `migrateRecipes` | |
| `client/src/api/recipesV2.js` | add `previewDeduction` | |
| `client/src/pages/owner/inventory/v2/RecipesV2.jsx` | add "Whole category" / "Add-on" pickers, size warnings | |
| `client/src/pages/owner/inventory/v2/DeductionPreview.jsx` | **create** | "Try an order" panel |
| `client/src/pages/owner/inventory/v2/RecipeEditorSheet.jsx` | mount `DeductionPreview` for dish scope | |
| `client/src/pages/owner/inventory/v2/__tests__/recipesV2.test.jsx`, `deductionPreview.test.jsx` | extend / create | |

---

### Task 1: Sizes for category and add-on rules (server)

Fixes G1 and the server half of G2.

**Files:**
- Create: `server/src/services/v2/sizeOptions.js`, `server/src/services/v2/sizeOptions.test.js`
- Modify: `server/src/controllers/v2/recipe.controller.js` (`getRecipe` L95-106, `listRecipes` L51-80)
- Test: `server/src/controllers/v2/recipe.controller.test.js`

**Interfaces:**
- Produces:
  - `NOT_SIZE_KEYS: string[]`
  - `sizesFromDishes(dishes, scope, match) → Array<{ key: string, label: string, dishCount: number }>` — pure; `dishes` are lean MenuItems with `_id, category, priceVariants, modifierGroups`.
  - `sizesForScope(restaurantId, scope, match) → Promise<same>`
  - `ruleTargets(restaurantId) → Promise<{ categories: Array<{ name, dishCount }>, options: Array<{ label, dishCount }> }>`
  - `GET /recipes/:scope/:match` → `variantOptions` now `[{ key, label, dishCount }]` for `item`, `category`, `option`; `[]` otherwise.
  - `GET /recipes` → adds `targets: { categories, options }`.

- [ ] **Step 1: Write the failing pure tests**

`server/src/services/v2/sizeOptions.test.js`:

```js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sizesFromDishes, NOT_SIZE_KEYS } from './sizeOptions.js';

const dish = (id, category, keys, options = []) => ({
  _id: id, category,
  priceVariants: keys.map((k) => ({ key: k, label: k[0].toUpperCase() + k.slice(1) })),
  modifierGroups: options.length ? [{ id: 'g', name: 'Add-ons', options }] : [],
});

describe('sizesFromDishes', () => {
  it('item: the dish\'s own sizes, in menu order', () => {
    const d = dish('d1', 'Coffee', ['small', 'large']);
    assert.deepEqual(sizesFromDishes([d], 'item', 'd1'), [
      { key: 'small', label: 'Small', dishCount: 1 },
      { key: 'large', label: 'Large', dishCount: 1 },
    ]);
  });

  it('category: unions sizes across the category, counting dishes', () => {
    const out = sizesFromDishes([
      dish('a', 'Coffee', ['small', 'large']),
      dish('b', 'Coffee', ['small', 'large']),
      dish('c', 'Coffee', ['regular']),
      dish('d', 'Tea', ['large']),
    ], 'category', 'Coffee');
    assert.deepEqual(out, [
      { key: 'small', label: 'Small', dishCount: 2 },
      { key: 'large', label: 'Large', dishCount: 2 },
      { key: 'regular', label: 'Regular', dishCount: 1 },
    ]);
  });

  it('option: sizes of every dish carrying that add-on label, narrowed by the option\'s variantKeys', () => {
    const out = sizesFromDishes([
      dish('a', 'Shakes', ['small', 'large'], [{ id: 'o', label: 'Extra scoop', variantKeys: ['large'] }]),
      dish('b', 'Shakes', ['small', 'medium'], [{ id: 'o', label: 'Extra scoop' }]),
      dish('c', 'Shakes', ['jumbo'], [{ id: 'o', label: 'Whipped cream' }]),
    ], 'option', 'Extra scoop');
    assert.deepEqual(out.map((s) => [s.key, s.dishCount]), [['large', 1], ['small', 1], ['medium', 1]]);
  });

  it('never offers channel, zone or placeholder keys as sizes', () => {
    const out = sizesFromDishes([dish('a', 'Mains', ['dinein', 'takeaway', 'ac', 'non_ac', 'default', 'half'])], 'category', 'Mains');
    assert.deepEqual(out.map((s) => s.key), ['half']);
    assert.ok(NOT_SIZE_KEYS.includes('non_ac'));
  });

  it('bill / order_type / unknown scope: no sizes', () => {
    const d = dish('d1', 'Coffee', ['small']);
    assert.deepEqual(sizesFromDishes([d], 'bill', ''), []);
    assert.deepEqual(sizesFromDishes([d], 'order_type', 'delivery'), []);
  });
});
```

- [ ] **Step 2: Run, verify it fails**

Run: `cd server && node --test src/services/v2/sizeOptions.test.js`
Expected: FAIL — `Cannot find module './sizeOptions.js'`.

- [ ] **Step 3: Implement `sizeOptions.js`**

```js
import mongoose from 'mongoose';
import MenuItem from '../../models/MenuItem.js';

/**
 * Which sizes a recipe rule can condition on.
 *
 * `when.variantKey` is compared verbatim against the order line's variantKey
 * (orderScopes.js `conditionHolds`), so the editor must offer exactly the keys
 * the menu sells — never slugs. Channel prices (dinein/takeaway), AC zones
 * (ac/non_ac) and the drawer's `default` placeholder ride in priceVariants too
 * but are not sizes: a cup does not change with the table's aircon.
 */
export const NOT_SIZE_KEYS = ['dinein', 'takeaway', 'ac', 'non_ac', 'default'];

const sizesOf = (dish) => (dish?.priceVariants || [])
  .filter((v) => v?.key && !NOT_SIZE_KEYS.includes(v.key))
  .map((v) => ({ key: v.key, label: v.label || v.key }));

function optionOn(dish, label) {
  for (const g of dish?.modifierGroups || []) {
    for (const o of g.options || []) if (o?.label === label) return o;
  }
  return null;
}

/** Pure. `dishes` = lean MenuItems (_id, category, priceVariants, modifierGroups). */
export function sizesFromDishes(dishes, scope, match) {
  let pool;
  if (scope === 'item') {
    pool = dishes.filter((d) => String(d._id) === String(match)).map((d) => sizesOf(d));
  } else if (scope === 'category') {
    pool = dishes.filter((d) => d.category === match).map((d) => sizesOf(d));
  } else if (scope === 'option') {
    pool = [];
    for (const d of dishes) {
      const opt = optionOn(d, match);
      if (!opt) continue;
      const only = Array.isArray(opt.variantKeys) && opt.variantKeys.length ? new Set(opt.variantKeys) : null;
      pool.push(sizesOf(d).filter((s) => !only || only.has(s.key)));
    }
  } else {
    return [];
  }

  const out = new Map();
  for (const sizes of pool) {
    for (const s of sizes) {
      const hit = out.get(s.key);
      if (hit) hit.dishCount += 1;
      else out.set(s.key, { key: s.key, label: s.label, dishCount: 1 });
    }
  }
  return [...out.values()];
}

const DISH_FIELDS = '_id category priceVariants modifierGroups';

export async function sizesForScope(restaurantId, scope, match) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  let filter;
  if (scope === 'item') {
    if (!mongoose.isValidObjectId(match)) return [];
    filter = { restaurantId: rid, _id: match };
  } else if (scope === 'category') {
    filter = { restaurantId: rid, category: match };
  } else if (scope === 'option') {
    filter = { restaurantId: rid, 'modifierGroups.options.label': match };
  } else {
    return [];
  }
  const dishes = await MenuItem.find(filter).select(DISH_FIELDS).lean();
  return sizesFromDishes(dishes, scope, match);
}

/** What the owner can create a whole-category or add-on rule for. */
export async function ruleTargets(restaurantId) {
  const rid = new mongoose.Types.ObjectId(String(restaurantId));
  const dishes = await MenuItem.find({ restaurantId: rid }).select('category modifierGroups').lean();
  const cats = new Map();
  const opts = new Map();
  for (const d of dishes) {
    if (d.category) cats.set(d.category, (cats.get(d.category) || 0) + 1);
    const seen = new Set();
    for (const g of d.modifierGroups || []) {
      for (const o of g.options || []) {
        if (!o?.label || seen.has(o.label)) continue;
        seen.add(o.label);
        opts.set(o.label, (opts.get(o.label) || 0) + 1);
      }
    }
  }
  const byName = (a, b) => a[0].localeCompare(b[0]);
  return {
    categories: [...cats].sort(byName).map(([name, dishCount]) => ({ name, dishCount })),
    options: [...opts].sort(byName).map(([label, dishCount]) => ({ label, dishCount })),
  };
}
```

- [ ] **Step 4: Run pure tests, verify pass**

Run: `cd server && node --test src/services/v2/sizeOptions.test.js` → PASS (5).

- [ ] **Step 5: Failing controller tests** — append to `recipe.controller.test.js` inside `describe('getRecipe')`:

```js
  it('category rule: offers every size sold in that category, with dish counts', async () => {
    await MenuItem.create({ restaurantId: RID, category: 'Coffee', name: 'Latte', price: 120,
      priceVariants: [{ key: 'small', label: 'Small', price: 120 }, { key: 'large', label: 'Large', price: 160 }] });
    await MenuItem.create({ restaurantId: RID, category: 'Coffee', name: 'Mocha', price: 140,
      priceVariants: [{ key: 'large', label: 'Large', price: 180 }] });
    await MenuItem.create({ restaurantId: new mongoose.Types.ObjectId(), category: 'Coffee', name: 'Other outlet', price: 1,
      priceVariants: [{ key: 'jumbo', label: 'Jumbo', price: 1 }] });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'category', match: 'Coffee' }), r, (e) => { throw e; });
    assert.deepEqual(r.body.variantOptions, [
      { key: 'small', label: 'Small', dishCount: 1 },
      { key: 'large', label: 'Large', dishCount: 2 },
    ]);
  });

  it('add-on rule: offers the sizes of the dishes that carry that add-on', async () => {
    await MenuItem.create({ restaurantId: RID, category: 'Shakes', name: 'Mango shake', price: 90,
      priceVariants: [{ key: 'small', label: 'Small', price: 90 }, { key: 'large', label: 'Large', price: 120 }],
      modifierGroups: [{ id: 'g', name: 'Add-ons', options: [{ id: 'o', label: 'Extra scoop', price: 30 }] }] });
    const r = res();
    await ctrl.getRecipe(req({ scope: 'option', match: 'Extra scoop' }), r, (e) => { throw e; });
    assert.deepEqual(r.body.variantOptions.map((v) => v.key), ['small', 'large']);
  });
```

And inside `describe('listRecipes')`:

```js
  it('lists categories and add-ons an owner can write a rule for', async () => {
    await MenuItem.create({ restaurantId: RID, category: 'Coffee', name: 'Latte', price: 120,
      modifierGroups: [{ id: 'g', name: 'Add-ons', options: [{ id: 'o', label: 'Oat milk', price: 40 }] }] });
    await MenuItem.create({ restaurantId: RID, category: 'Coffee', name: 'Mocha', price: 140 });
    const r = res();
    await ctrl.listRecipes(req(), r, (e) => { throw e; });
    assert.deepEqual(r.body.targets.categories, [{ name: 'Coffee', dishCount: 2 }]);
    assert.deepEqual(r.body.targets.options, [{ label: 'Oat milk', dishCount: 1 }]);
  });
```

Also update the existing test `'offers the dish\'s real sizes, keyed the way the engine matches them'` (L126) to expect the new `dishCount: 1` field on each entry.

- [ ] **Step 6: Run, verify failure**

Run: `cd server && node --test src/controllers/v2/recipe.controller.test.js`
Expected: the 3 new tests FAIL (`variantOptions` is `[]`, `targets` undefined); updated L126 test FAILS on `dishCount`.

- [ ] **Step 7: Wire the controller**

In `recipe.controller.js` add `import { sizesForScope, ruleTargets } from '../../services/v2/sizeOptions.js';`. In `getRecipe` replace the block at L95-106 with:

```js
    // The sizes this rule can condition on. `when.variantKey` is compared
    // verbatim at deduction time (orderScopes.js `conditionHolds`), so offer
    // exactly the keys the menu sells — see services/v2/sizeOptions.js.
    const variantOptions = await sizesForScope(restaurantId, scope, match === '-' ? '' : match);
```

Remove the now-unused `MenuItem` / `mongoose` imports only if nothing else in the file uses them (grep first). In `listRecipes` add `ruleTargets(restaurantId)` as a third member of the `Promise.all` and return `targets` in the JSON.

- [ ] **Step 8: Run, verify pass**

Run: `cd server && node --test src/controllers/v2/recipe.controller.test.js src/services/v2/sizeOptions.test.js` → all PASS.

- [ ] **Step 9: Commit**

```bash
git add server/src/services/v2/sizeOptions.js server/src/services/v2/sizeOptions.test.js server/src/controllers/v2/recipe.controller.js server/src/controllers/v2/recipe.controller.test.js
git commit -m "feat(inventory-v2): category and add-on rules can finally see the sizes they apply to"
```

---

### Task 2: Combo components deduct at their own size (server)

Fixes G3.

**Files:**
- Modify: `server/src/services/v2/orderScopes.js` (step 2 query L100-109, step 6 combo loop L167-172)
- Test: `server/src/services/v2/orderScopes.test.js`

**Interfaces:**
- Consumes: `Order.items[].comboSelections[].variantId` (string, free), `MenuItem.comboItems[].variantId`, `MenuItem.priceVariants[]`.
- Produces: no signature change to `collectOrderDeltas`.

Resolution order for a component's size: (1) `sel.variantId`; (2) the parent dish's `comboItems[]` entry for that component's `variantId`; (3) the parent line's variant (today's behaviour). A `variantId` is translated to the component's `priceVariants[].key` by matching `key` first, then `String(_id)`; if neither matches, use it verbatim as the key.

- [ ] **Step 1: Failing tests** — append a new `describe` to `orderScopes.test.js`:

```js
describe('combo components', () => {
  async function setup() {
    const small = await ing('Small cup', 'piece');
    const large = await ing('Large cup', 'piece');
    const coffee = await MenuItem.create({
      restaurantId: RID, name: 'Latte', price: 120, category: 'Coffee',
      priceVariants: [{ key: 'small', label: 'Small', price: 120 }, { key: 'large', label: 'Large', price: 160 }],
    });
    await RecipeV2.create({
      restaurantId: RID, scope: 'item', match: String(coffee._id),
      lines: [
        { ingredientId: small._id, qty: 1, unit: 'piece', when: { variantKey: 'small' } },
        { ingredientId: large._id, qty: 1, unit: 'piece', when: { variantKey: 'large' } },
      ],
    });
    return { small, large, coffee };
  }

  it('(a) a component punched with its own size deducts that size', async () => {
    const { small, large, coffee } = await setup();
    const combo = await MenuItem.create({ restaurantId: RID, name: 'Breakfast combo', price: 200, category: 'Combos', isCombo: true });
    const { deltas } = await mod.collectOrderDeltas({
      orderType: 'dine_in',
      items: [{ menuItemId: combo._id, quantity: 2, comboSelections: [{ menuItemId: coffee._id, variantId: 'large' }] }],
    }, RID);
    assert.equal(deltas.get(String(large._id)), 2);
    assert.equal(deltas.has(String(small._id)), false);
  });

  it('(b) with no size on the selection, the combo definition\'s size is used', async () => {
    const { small, coffee } = await setup();
    const combo = await MenuItem.create({
      restaurantId: RID, name: 'Breakfast combo', price: 200, category: 'Combos', isCombo: true,
      comboItems: [{ menuItemId: coffee._id, variantId: 'small', quantity: 1 }],
    });
    const { deltas } = await mod.collectOrderDeltas({
      orderType: 'dine_in',
      items: [{ menuItemId: combo._id, quantity: 1, comboSelections: [{ menuItemId: coffee._id }] }],
    }, RID);
    assert.equal(deltas.get(String(small._id)), 1);
  });

  it('(c) no component size anywhere → the parent line\'s size, exactly as before', async () => {
    const { large, coffee } = await setup();
    const combo = await MenuItem.create({ restaurantId: RID, name: 'Breakfast combo', price: 200, category: 'Combos', isCombo: true });
    const { deltas } = await mod.collectOrderDeltas({
      orderType: 'dine_in',
      items: [{ menuItemId: combo._id, quantity: 1, variantKey: 'large', comboSelections: [{ menuItemId: coffee._id }] }],
    }, RID);
    assert.equal(deltas.get(String(large._id)), 1);
  });
});
```

- [ ] **Step 2: Run, verify (a) and (b) fail, (c) passes**

Run: `cd server && node --test src/services/v2/orderScopes.test.js`
Expected: `(a)` FAIL (small/large both absent — parent has no size), `(b)` FAIL, `(c)` PASS.

- [ ] **Step 3: Implement**

In step 2 change the MenuItem select to `'_id category priceVariants comboItems'` and build two more maps next to `categoryByItem`:

```js
  const sizesByItem = new Map(menuItems.map((m) => [String(m._id), m.priceVariants || []]));
  const comboDefByItem = new Map(menuItems.map((m) => [String(m._id), m.comboItems || []]));

  // A combo component's size: the selection's own, else the combo definition's,
  // else the parent line's (the behaviour before this existed). variantId is free
  // text on both schemas — translate it to the component's real priceVariants key
  // so `when.variantKey` (compared verbatim) can match.
  const componentVariant = (parentLine, sel, parentVariant) => {
    const def = (comboDefByItem.get(String(parentLine.menuItemId)) || [])
      .find((c) => String(c.menuItemId) === String(sel.menuItemId));
    const raw = sel.variantId || def?.variantId;
    if (!raw) return parentVariant;
    const sizes = sizesByItem.get(String(sel.menuItemId)) || [];
    const hit = sizes.find((v) => v.key === String(raw)) || sizes.find((v) => String(v._id) === String(raw));
    return hit ? { variantKey: hit.key, variantLabel: hit.label } : { variantKey: String(raw), variantLabel: undefined };
  };
```

In step 6 replace `add(ruleFor('item', String(sel.menuItemId)), qty, variant);` and the category `add(...)` inside the combo loop with the same calls passing `componentVariant(line, sel, variant)` (compute once into `const cv`).

- [ ] **Step 4: Run, verify pass (whole file — the line-conditions block must stay green)**

Run: `cd server && node --test src/services/v2/orderScopes.test.js src/services/v2/orderStock.service.test.js src/services/v2/comboServable.test.js` → PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/orderScopes.js server/src/services/v2/orderScopes.test.js
git commit -m "fix(inventory-v2): a combo's coffee takes its own cup, not the combo's size"
```

---

### Task 3: Size warnings in recipe coverage (server)

Fixes G4.

**Files:**
- Modify: `server/src/services/v2/recipeCoverage.js`
- Test: `server/src/services/v2/recipeCoverage.test.js`

**Interfaces:**
- Consumes: `sizesFromDishes`, `NOT_SIZE_KEYS` (Task 1).
- Produces: `coverageFor(restaurantId)` → `{ covered, uncovered, sizeBlind: Array<{ menuItemId, name, sizes: string[] }>, staleSizeKeys: Array<{ scope, match, key }> }`. `GET /recipes` returns it unchanged under `coverage`.

Definitions:
- **sizeBlind**: a dish selling ≥2 real sizes, covered by an item or category rule, where *no* line in those rules has `variants[]` or `when.variantKey`. Every size deducts the same — often right for food, usually wrong for cups. Informational.
- **staleSizeKeys**: for each `item` / `category` / `option` rule, any key in `lines[].when.variantKey` or `lines[].variants[].key` that `sizesFromDishes(dishes, scope, match)` does not return. That line can never fire (or falls back to base qty). Deduped per `(scope, match, key)`.

- [ ] **Step 1: Failing tests** (append; follow the file's existing setup — MenuItem + Recipe models, `RID`):

```js
describe('size warnings', () => {
  const sized = (name, category, keys) => MenuItem.create({
    restaurantId: RID, name, category, price: 100,
    priceVariants: keys.map((k) => ({ key: k, label: k, price: 100 })),
  });
  const line = (extra = {}) => ({ ingredientId: new mongoose.Types.ObjectId(), qty: 1, unit: 'piece', ...extra });

  it('flags a sized dish whose rules ignore size', async () => {
    const d = await sized('Latte', 'Coffee', ['small', 'large']);
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [line()] });
    const out = await coverageFor(RID);
    assert.deepEqual(out.sizeBlind.map((x) => [x.name, x.sizes]), [['Latte', ['small', 'large']]]);
  });

  it('does not flag it once any rule line varies by size — item or category', async () => {
    const d = await sized('Latte', 'Coffee', ['small', 'large']);
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [line()] });
    await Recipe.create({ restaurantId: RID, scope: 'category', match: 'Coffee', lines: [line({ when: { variantKey: 'large' } })] });
    const out = await coverageFor(RID);
    assert.deepEqual(out.sizeBlind, []);
  });

  it('channel and AC price keys are not sizes', async () => {
    const d = await sized('Thali', 'Mains', ['dinein', 'takeaway', 'ac', 'non_ac']);
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [line()] });
    assert.deepEqual((await coverageFor(RID)).sizeBlind, []);
  });

  it('flags a size the menu no longer sells', async () => {
    const d = await sized('Latte', 'Coffee', ['small', 'big']);
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(d._id), lines: [
      line({ when: { variantKey: 'large' } }),
      line({ variants: [{ key: 'small', label: 'Small', qty: 1 }, { key: 'large', label: 'Large', qty: 2 }] }),
    ] });
    const out = await coverageFor(RID);
    assert.deepEqual(out.staleSizeKeys, [{ scope: 'item', match: String(d._id), key: 'large' }]);
  });
});
```

The file imports the module as `coverage` (L17), so every `coverageFor(RID)` above is written `coverage.coverageFor(RID)`; `mongoose`, `MenuItem`, `Recipe`, `RID` are already in scope.

- [ ] **Step 2: Run, verify failure**

Run: `cd server && node --test src/services/v2/recipeCoverage.test.js`
Expected: FAIL — `out.sizeBlind` undefined.

- [ ] **Step 3: Implement** — in `coverageFor`:
  - Change the MenuItem select to `'_id name category priceVariants modifierGroups'`.
  - Load rules with `scope: { $in: ['item', 'category', 'option'] }` and select `'scope match lines'`; keep `byItem` / `byCategory` built only from item + category rules (option rules must still not count as coverage — see the existing comment).
  - After the existing loop, add:

```js
  const variesBySize = (rule) => (rule?.lines || []).some((l) => l.when?.variantKey || (l.variants || []).length);
  const itemRule = new Map(rules.filter((r) => r.scope === 'item').map((r) => [String(r.match), r]));
  const catRule = new Map(rules.filter((r) => r.scope === 'category').map((r) => [String(r.match), r]));

  const sizeBlind = [];
  for (const it of items) {
    const sizes = sizesFromDishes([it], 'item', it._id).map((s) => s.key);
    if (sizes.length < 2) continue;
    const ir = itemRule.get(String(it._id));
    const cr = it.category ? catRule.get(it.category) : null;
    if (!ir && !cr) continue; // already in `uncovered`
    if (variesBySize(ir) || variesBySize(cr)) continue;
    sizeBlind.push({ menuItemId: it._id, name: it.name, sizes });
  }

  const staleSizeKeys = [];
  for (const r of rules) {
    const sold = new Set(sizesFromDishes(items, r.scope, r.match).map((s) => s.key));
    const seen = new Set();
    for (const l of r.lines || []) {
      const keys = [l.when?.variantKey, ...(l.variants || []).map((v) => v.key)].filter(Boolean);
      for (const key of keys) {
        if (sold.has(key) || seen.has(key)) continue;
        seen.add(key);
        staleSizeKeys.push({ scope: r.scope, match: String(r.match), key });
      }
    }
  }
  return { covered, uncovered, sizeBlind, staleSizeKeys };
```

  - Update the JSDoc: two new outputs, both informational, neither changes `covered`.

- [ ] **Step 4: Run, verify pass (plus the controller file that embeds coverage)**

Run: `cd server && node --test src/services/v2/recipeCoverage.test.js src/controllers/v2/recipe.controller.test.js` → PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/v2/recipeCoverage.js server/src/services/v2/recipeCoverage.test.js
git commit -m "feat(inventory-v2): say when every size takes the same cup, or a rule names a size the menu dropped"
```

---

### Task 4: "Try an order" preview endpoint (server)

Fixes G5 (server half).

**Files:**
- Modify: `server/src/controllers/v2/recipe.controller.js` (add `previewDeduction`), `server/src/routes/v2/stock.routes.js` (after L57)
- Test: `server/src/controllers/v2/recipe.controller.test.js`

**Interfaces:**
- Consumes: `collectOrderDeltas(order, restaurantId, { includeOrderScopes })` from `services/v2/orderScopes.js`.
- Produces: `POST /restaurants/:restaurantId/inventory/v2/recipes-preview`
  body `{ menuItemId: string, variantKey?: string|null, orderType: 'dine_in'|'delivery'|'counter', addOns?: string[], quantity?: number (default 1, 1–50) }`
  → `200 { lines: [{ ingredientId, name, unit, qty }], unresolved: [...] }`, sorted by name; `qty` in the ingredient's stock unit, rounded to 6 dp.
  → `400 { error }` on bad `orderType`, non-ObjectId `menuItemId`, quantity outside 1–50, or a menuItem of another outlet (`404` for the last).

- [ ] **Step 1: Failing tests** — new `describe('previewDeduction')`:

```js
describe('previewDeduction', () => {
  async function latte() {
    const milk = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock: 10 });
    const lcup = await Ingredient.create({ restaurantId: RID, name: 'Large cup', unit: 'piece', stock: 100 });
    const bag = await Ingredient.create({ restaurantId: RID, name: 'Carry bag', unit: 'piece', stock: 100 });
    const dish = await MenuItem.create({ restaurantId: RID, category: 'Coffee', name: 'Latte', price: 120,
      priceVariants: [{ key: 'small', label: 'Small', price: 120 }, { key: 'large', label: 'Large', price: 160 }] });
    await Recipe.create({ restaurantId: RID, scope: 'item', match: String(dish._id), lines: [
      { ingredientId: milk._id, qty: 200, unit: 'ml', variants: [{ key: 'large', label: 'Large', qty: 300 }] },
    ] });
    await Recipe.create({ restaurantId: RID, scope: 'category', match: 'Coffee', lines: [
      { ingredientId: lcup._id, qty: 1, unit: 'piece', when: { variantKey: 'large' } },
    ] });
    await Recipe.create({ restaurantId: RID, scope: 'order_type', match: 'delivery', lines: [
      { ingredientId: bag._id, qty: 1, unit: 'piece' },
    ] });
    return { dish, milk, lcup, bag };
  }

  it('shows what a Large on delivery takes, including once-per-order packaging', async () => {
    const { dish } = await latte();
    const r = res();
    await ctrl.previewDeduction(req({}, { menuItemId: String(dish._id), variantKey: 'large', orderType: 'delivery' }), r, (e) => { throw e; });
    assert.deepEqual(r.body.lines.map((l) => [l.name, l.qty, l.unit]), [
      ['Carry bag', 1, 'piece'], ['Large cup', 1, 'piece'], ['Milk', 0.3, 'litre'],
    ]);
  });

  it('a Small dine-in takes no large cup and no bag', async () => {
    const { dish } = await latte();
    const r = res();
    await ctrl.previewDeduction(req({}, { menuItemId: String(dish._id), variantKey: 'small', orderType: 'dine_in' }), r, (e) => { throw e; });
    assert.deepEqual(r.body.lines.map((l) => l.name), ['Milk']);
  });

  it('writes nothing', async () => {
    const { dish } = await latte();
    const StockLogV2 = (await import('../../models/v2/StockLog.js')).default;
    const before = await StockLogV2.countDocuments({});
    await ctrl.previewDeduction(req({}, { menuItemId: String(dish._id), variantKey: 'large', orderType: 'delivery' }), res(), (e) => { throw e; });
    assert.equal(await StockLogV2.countDocuments({}), before);
    assert.equal((await Ingredient.findOne({ name: 'Milk' }).lean()).stock, 10);
  });

  it('refuses a bad order type and another outlet\'s dish', async () => {
    const { dish } = await latte();
    const r1 = res();
    await ctrl.previewDeduction(req({}, { menuItemId: String(dish._id), orderType: 'takeaway' }), r1, (e) => { throw e; });
    assert.equal(r1.code, 400);
    const other = await MenuItem.create({ restaurantId: new mongoose.Types.ObjectId(), category: 'X', name: 'Y', price: 1 });
    const r2 = res();
    await ctrl.previewDeduction(req({}, { menuItemId: String(other._id), orderType: 'dine_in' }), r2, (e) => { throw e; });
    assert.equal(r2.code, 404);
  });
});
```

Note: `Ingredient.create` with `stock` is how other tests in this file seed; if the model requires `createIngredient` for the opening balance, use `ledger.createIngredient` as in `orderStock.service.test.js:34`.

- [ ] **Step 2: Run, verify failure** — `ctrl.previewDeduction is not a function`.

- [ ] **Step 3: Implement** in `recipe.controller.js`:

```js
import { collectOrderDeltas } from '../../services/v2/orderScopes.js';

const PREVIEW_ORDER_TYPES = ['dine_in', 'delivery', 'counter'];

/**
 * "What would this order take out of stock?" — runs the real deduction engine
 * on a made-up order and returns the result. Read-only by construction:
 * collectOrderDeltas only reads; nothing here calls applyStockChange.
 */
export async function previewDeduction(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { menuItemId, variantKey = null, orderType, addOns = [], quantity = 1 } = req.body || {};
    if (!PREVIEW_ORDER_TYPES.includes(orderType)) return res.status(400).json({ error: 'Pick dine-in, delivery or counter' });
    if (!mongoose.isValidObjectId(menuItemId)) return res.status(400).json({ error: 'Pick a dish' });
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 50) return res.status(400).json({ error: 'Quantity must be 1–50' });
    if (!Array.isArray(addOns) || addOns.some((a) => typeof a !== 'string')) return res.status(400).json({ error: 'Add-ons must be names' });

    const dish = await MenuItem.findOne({ restaurantId, _id: menuItemId }).select('name priceVariants').lean();
    if (!dish) return res.status(404).json({ error: 'Dish not found' });
    const size = (dish.priceVariants || []).find((v) => v.key === variantKey);

    const { deltas, unresolved } = await collectOrderDeltas({
      orderType,
      items: [{
        menuItemId: dish._id, name: dish.name, quantity: qty,
        variantKey: size?.key, variantLabel: size?.label,
        selectedModifiers: addOns.map((label) => ({ label })),
      }],
    }, restaurantId);

    const ids = [...deltas.keys()];
    const ings = ids.length
      ? await IngredientV2.find({ restaurantId, _id: { $in: ids } }).select('name unit').lean()
      : [];
    const byId = new Map(ings.map((i) => [String(i._id), i]));
    const lines = ids
      .map((id) => ({ ingredientId: id, name: byId.get(id)?.name || 'Deleted ingredient', unit: byId.get(id)?.unit || '', qty: deltas.get(id) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    res.json({ lines, unresolved });
  } catch (err) { next(err); }
}
```

(Keep/restore the `mongoose` and `MenuItem` imports Task 1 may have removed.) In `stock.routes.js` after L57:

```js
router.post('/recipes-preview', ...guards, recipes.previewDeduction);
```

- [ ] **Step 4: Run, verify pass** — `cd server && node --test src/controllers/v2/recipe.controller.test.js` → PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/controllers/v2/recipe.controller.js server/src/controllers/v2/recipe.controller.test.js server/src/routes/v2/stock.routes.js
git commit -m "feat(inventory-v2): try an order and see what it takes out of stock, without taking it"
```

---

### Task 5: Whole-category and add-on rules + size warnings in the UI (client)

Fixes G2 (client) and surfaces G4.

**Files:**
- Modify: `client/src/pages/owner/inventory/v2/RecipesV2.jsx`
- Test: `client/src/pages/owner/inventory/v2/__tests__/recipesV2.test.jsx`

**Interfaces:**
- Consumes: `GET /recipes` → `{ coverage: { covered, uncovered, sizeBlind, staleSizeKeys }, rules, targets: { categories, options } }` (Tasks 1, 3). Editor target shape `{ kind: 'category'|'option', id: <name|label>, name, variantOptions: [] }` — `RecipeEditorSheet` already maps `kind` via `SCOPE_FOR` and fetches real sizes.

UI (below the existing coverage card, above "Packaging"):

- Section **"Rules for many dishes at once"** with two buttons: **"A whole category…"** and **"An add-on…"**. Each opens a simple list (existing `SheetShell`) of `targets.categories` (`"Coffee · 6 dishes"`) or `targets.options` (`"Oat milk · on 4 dishes"`); rows that already have a rule show "Edit", others "Set up". Tapping opens `RecipeEditorSheet` with `{ kind, id: name|label, name, variantOptions: [] }`.
- **Size warnings card** (only when either list is non-empty), amber, collapsed by default:
  - `sizeBlind`: "**Latte** — Small and Large take the same stock. Fine for food; for cups, set sizes." → button opens that dish's editor.
  - `staleSizeKeys`: "A rule for **Coffee** still mentions size **large**, which nothing on the menu sells now. It never fires." → button opens that rule's editor (`kind` from scope: item→dish, category→category, option→option; `name` from the matching `rules[].matchName`, else `match`).

- [ ] **Step 1: Failing tests** — extend `recipesV2.test.jsx` (reuse its existing `listRecipes` mock; add `targets` and the two coverage arrays to its fixture):

```jsx
  it('opens a whole-category rule from the category list', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 1, uncovered: [], sizeBlind: [], staleSizeKeys: [] },
      rules: [],
      targets: { categories: [{ name: 'Coffee', dishCount: 6 }], options: [] },
    } });
    render(<Wrapped />);
    await userEvent.click(await screen.findByRole('button', { name: /a whole category/i }));
    await userEvent.click(await screen.findByRole('button', { name: /coffee · 6 dishes/i }));
    expect(await screen.findByTestId('recipe-editor')).toHaveAttribute('data-scope', 'category');
  });

  it('warns about a sized dish whose sizes all take the same stock', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 1, uncovered: [], staleSizeKeys: [],
        sizeBlind: [{ menuItemId: 'd1', name: 'Latte', sizes: ['small', 'large'] }] },
      rules: [], targets: { categories: [], options: [] },
    } });
    render(<Wrapped />);
    await userEvent.click(await screen.findByRole('button', { name: /size checks/i }));
    expect(screen.getByText(/latte/i)).toBeInTheDocument();
    expect(screen.getByText(/take the same stock/i)).toBeInTheDocument();
  });

  it('warns about a rule that names a size nothing sells', async () => {
    mockList.mockResolvedValue({ data: {
      coverage: { covered: 1, uncovered: [], sizeBlind: [],
        staleSizeKeys: [{ scope: 'category', match: 'Coffee', key: 'large' }] },
      rules: [{ _id: 'r1', scope: 'category', match: 'Coffee', matchName: 'Coffee', lineCount: 1 }],
      targets: { categories: [], options: [] },
    } });
    render(<Wrapped />);
    await userEvent.click(await screen.findByRole('button', { name: /size checks/i }));
    expect(screen.getByText(/never fires/i)).toBeInTheDocument();
  });
```

Mock names (`mockList`, `Wrapped`) must match what `recipesV2.test.jsx` already defines — read its top 40 lines first and rename to fit. If `RecipeEditorSheet` is mocked in that file, have the mock render `<div data-testid="recipe-editor" data-scope={SCOPE_FOR[target.kind]} />`; if not, add that mock.

- [ ] **Step 2: Run, verify failure** — `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/recipesV2.test.jsx` → 3 FAIL (buttons absent).

- [ ] **Step 3: Implement** in `RecipesV2.jsx` — `const targets = data?.targets || { categories: [], options: [] }`, `const sizeBlind = data?.coverage?.sizeBlind || []`, `const stale = data?.coverage?.staleSizeKeys || []`; a `picker` state (`null | 'category' | 'option'`) rendering a `SheetShell` list; a collapsible `size checks` card with `aria-expanded`. Match existing class idioms in the file (44 px min touch height, `rounded-lg border border-slate-200`, amber for warnings). Existing-rule detection: `rules.some((r) => r.scope === scope && r.match === id)`.

- [ ] **Step 4: Run, verify pass** — same command → PASS; also run `recipeEditorSheet.test.jsx` → PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/owner/inventory/v2/RecipesV2.jsx client/src/pages/owner/inventory/v2/__tests__/recipesV2.test.jsx
git commit -m "feat(inventory-v2): set cups once for a whole category or add-on, and see which sizes need attention"
```

---

### Task 6: "Try an order" panel in the dish editor (client)

Fixes G5 (client half).

**Files:**
- Modify: `client/src/api/recipesV2.js`, `client/src/pages/owner/inventory/v2/RecipeEditorSheet.jsx`
- Create: `client/src/pages/owner/inventory/v2/DeductionPreview.jsx`, `client/src/pages/owner/inventory/v2/__tests__/deductionPreview.test.jsx`

**Interfaces:**
- Consumes: `POST /recipes-preview` (Task 4).
- Produces: `previewDeduction(rid, body)` in `api/recipesV2.js`; `<DeductionPreview restaurantId menuItemId sizes={[{key,label}]} dirty={boolean} />`.

Behaviour: collapsed row "Try an order ▸". Expanded: size chips (only if `sizes.length`), order-type chips (Dine-in / Delivery / Counter, default Dine-in), a "Show" button → list `"1 Large cup"`, `"0.3 litre Milk"`. If `dirty` (unsaved edits), show "Save first — this shows what is saved." above the result. Empty result → "This order takes nothing from stock." Error → the server's `error` text. Mounted in `RecipeEditorSheet` only when `scope === 'item'`, under the line list, with `sizes={variantOptions}` and `dirty` = lines differ from last loaded/saved (track a `savedLinesJson` ref updated on load and save).

- [ ] **Step 1: API helper**

```js
export const previewDeduction = (rid, body) => axios.post(`${base(rid)}/recipes-preview`, body);
```

- [ ] **Step 2: Failing tests** — `deductionPreview.test.jsx`:

```jsx
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockPreview = vi.fn();
vi.mock('../../../../../api/recipesV2.js', () => ({ previewDeduction: (...a) => mockPreview(...a) }));

import DeductionPreview from '../DeductionPreview.jsx';

const SIZES = [{ key: 'small', label: 'Small' }, { key: 'large', label: 'Large' }];

beforeEach(() => {
  vi.clearAllMocks();
  mockPreview.mockResolvedValue({ data: { lines: [
    { ingredientId: 'a', name: 'Large cup', unit: 'piece', qty: 1 },
    { ingredientId: 'b', name: 'Milk', unit: 'litre', qty: 0.3 },
  ], unresolved: [] } });
});

describe('DeductionPreview', () => {
  it('sends the chosen size and order type, and lists what comes out', async () => {
    render(<DeductionPreview restaurantId="r1" menuItemId="d1" sizes={SIZES} dirty={false} />);
    await userEvent.click(screen.getByRole('button', { name: /try an order/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Large' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delivery' }));
    await userEvent.click(screen.getByRole('button', { name: /show/i }));
    expect(mockPreview).toHaveBeenCalledWith('r1', { menuItemId: 'd1', variantKey: 'large', orderType: 'delivery', quantity: 1 });
    expect(await screen.findByText(/1 piece Large cup/i)).toBeInTheDocument();
    expect(screen.getByText(/0.3 litre Milk/i)).toBeInTheDocument();
  });

  it('says so when the order takes nothing', async () => {
    mockPreview.mockResolvedValue({ data: { lines: [], unresolved: [] } });
    render(<DeductionPreview restaurantId="r1" menuItemId="d1" sizes={[]} dirty={false} />);
    await userEvent.click(screen.getByRole('button', { name: /try an order/i }));
    await userEvent.click(screen.getByRole('button', { name: /show/i }));
    expect(await screen.findByText(/takes nothing from stock/i)).toBeInTheDocument();
  });

  it('warns that unsaved edits are not in the preview', async () => {
    render(<DeductionPreview restaurantId="r1" menuItemId="d1" sizes={SIZES} dirty />);
    await userEvent.click(screen.getByRole('button', { name: /try an order/i }));
    expect(screen.getByText(/save first/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run, verify failure** — `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/deductionPreview.test.jsx` → FAIL (module missing).

- [ ] **Step 4: Implement `DeductionPreview.jsx`**

```jsx
import { useState } from 'react';
import { previewDeduction } from '../../../../api/recipesV2.js';

const ORDER_TYPES = [['dine_in', 'Dine-in'], ['delivery', 'Delivery'], ['counter', 'Counter']];
const chip = (on) => `min-h-[44px] rounded-full border px-3 text-sm ${on ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 text-slate-700'}`;

/** Runs the real deduction engine on one made-up order. Read-only. */
export default function DeductionPreview({ restaurantId, menuItemId, sizes = [], dirty }) {
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState(sizes[0]?.key ?? null);
  const [orderType, setOrderType] = useState('dine_in');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function show() {
    setBusy(true); setError('');
    try {
      const r = await previewDeduction(restaurantId, { menuItemId, variantKey: size, orderType, quantity: 1 });
      setResult(r.data.lines || []);
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not work this out');
    } finally { setBusy(false); }
  }

  return (
    <div className="mt-4 rounded-lg border border-slate-200 p-3">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
              className="min-h-[44px] w-full text-left text-sm font-medium text-slate-800">
        Try an order {open ? '▾' : '▸'}
      </button>
      {open && (
        <div className="mt-2 space-y-3">
          {dirty && <p className="text-sm text-amber-700">Save first — this shows what is saved.</p>}
          {sizes.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {sizes.map((s) => (
                <button key={s.key} type="button" className={chip(size === s.key)} onClick={() => setSize(s.key)}>{s.label}</button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {ORDER_TYPES.map(([v, l]) => (
              <button key={v} type="button" className={chip(orderType === v)} onClick={() => setOrderType(v)}>{l}</button>
            ))}
          </div>
          <button type="button" onClick={show} disabled={busy}
                  className="min-h-[44px] rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-40">
            {busy ? 'Working…' : 'Show'}
          </button>
          {error && <p className="text-sm text-red-700">{error}</p>}
          {result && result.length === 0 && <p className="text-sm text-slate-600">This order takes nothing from stock.</p>}
          {result && result.length > 0 && (
            <ul className="space-y-1 text-sm text-slate-800">
              {result.map((l) => <li key={l.ingredientId}>{`${l.qty} ${l.unit} ${l.name}`}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
```

Note the test's `/1 piece Large cup/` matches the `${qty} ${unit} ${name}` format.

- [ ] **Step 5: Mount in `RecipeEditorSheet.jsx`** — import `DeductionPreview`; add `const savedRef = useRef('[]')`, set `savedRef.current = JSON.stringify(toPayload(r.data.lines || []))` on load and `JSON.stringify(toPayload(lines))` after a successful save; `const dirty = JSON.stringify(toPayload(lines)) !== savedRef.current`. Render after the "Add ingredient" button:

```jsx
{scope === 'item' && (
  <DeductionPreview restaurantId={restaurantId} menuItemId={target.id} sizes={variantOptions} dirty={dirty} />
)}
```

Add one test to `recipeEditorSheet.test.jsx`: `'shows Try an order for a dish, not for a bill rule'` — `open()` → `screen.getByRole('button', { name: /try an order/i })` exists; `openAs({ kind: 'bill', id: '-', name: 'Every bill', variantOptions: [] }, [])` → `queryByRole(...)` is null. (Extend that file's `vi.mock` of `recipesV2.js` with `previewDeduction: vi.fn()`.)

- [ ] **Step 6: Run, verify pass**

Run: `cd client && npx vitest run src/pages/owner/inventory/v2/__tests__/deductionPreview.test.jsx src/pages/owner/inventory/v2/__tests__/recipeEditorSheet.test.jsx` → PASS.

- [ ] **Step 7: Commit**

```bash
git add client/src/api/recipesV2.js client/src/pages/owner/inventory/v2/DeductionPreview.jsx client/src/pages/owner/inventory/v2/RecipeEditorSheet.jsx client/src/pages/owner/inventory/v2/__tests__/deductionPreview.test.jsx client/src/pages/owner/inventory/v2/__tests__/recipeEditorSheet.test.jsx
git commit -m "feat(inventory-v2): try a Large on delivery from the recipe sheet and see the cups it takes"
```

---

### Task 7: Migrate legacy size-specific add-on links (server script)

Fixes G6. Must land before any outlet cuts over.

**Files:**
- Modify: `server/src/scripts/migrate-inventory-v2.js` (option loop L327-363)
- Test: `server/src/scripts/migrate-inventory-v2.test.js` (`describe('migrateRecipes')`)

Legacy semantics (`utils/variantModifiers.js:62` `resolveOptionStockLink`): if the option has `variantLinks` and the order line has a size → only the link for that size fires (no match → nothing); if the line has no size → the generic `ingredientLink` fires.

v2 mapping:
- Each `variantLinks[i]` → one line `{ ingredientId: mapped, qty: quantity, unit, when: { variantKey } }`.
- `variantLinks` present AND generic `ingredientLink` present → v2 cannot say "only when unsized". Migrate the size lines, **do not** migrate the generic link, and push to `partial` `{ reason: 'option_generic_link_with_sizes', ref: o.label, detail: 'Add-on "<label>": size-specific stock moved; the no-size fallback was not, because v2 cannot express "only when no size". Check unsized dishes that use this add-on.' }`.
- An option with **only** `variantLinks` (no `ingredientLink`, no `preparationId`) must no longer be skipped.
- `preparationId` handling unchanged.
- First-label-wins (`seenOptionLabels`) unchanged; mark the label seen only when the option contributed something.

- [ ] **Step 1: Failing tests** (follow the block's existing seeding helpers for legacy `Ingredient` + `MenuItem` + `idMap`; the test names are what matter):

Uses the block's own `seedIngredient(name)` helper (returns `{ legacy, v2 }`, L167-173):

```js
  const shake = (option) => MenuItem.create({
    restaurantId: RID, category: 'Shakes', name: 'Mango shake', price: 90,
    priceVariants: [{ key: 'small', label: 'Small', price: 90 }, { key: 'large', label: 'Large', price: 120 }],
    modifierGroups: [{ id: 'g1', name: 'Add-ons', options: [{ id: 'o1', price: 20, ...option }] }],
  });
  const shape = (r) => r.lines.map((l) => [String(l.ingredientId), l.qty, l.when?.variantKey ?? null]);

  it('(o) size-specific add-on links become size-conditioned option lines', async () => {
    const s = await seedIngredient('Small mango packet');
    const l = await seedIngredient('Large mango packet');
    await shake({ label: 'Mango', variantLinks: [
      { variantKey: 'small', ingredientId: s.legacy._id, quantity: 1, unit: 'kg' },
      { variantKey: 'large', ingredientId: l.legacy._id, quantity: 1, unit: 'kg' },
    ] });
    const res = await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ restaurantId: RID, scope: 'option', match: 'Mango' }).lean();
    assert.ok(r, 'an option with only variantLinks must not be skipped');
    assert.deepEqual(shape(r), [[String(s.v2._id), 1, 'small'], [String(l.v2._id), 1, 'large']]);
    assert.equal(res.partial.length, 0);
  });

  it('(p) variantLinks plus a generic link: sizes migrate, the generic link is reported not converted', async () => {
    const s = await seedIngredient('Small mango packet');
    const l = await seedIngredient('Large mango packet');
    const pulp = await seedIngredient('Mango pulp');
    await shake({
      label: 'Mango',
      ingredientLink: { ingredientId: pulp.legacy._id, quantity: 50, unit: 'g' },
      variantLinks: [
        { variantKey: 'small', ingredientId: s.legacy._id, quantity: 1, unit: 'kg' },
        { variantKey: 'large', ingredientId: l.legacy._id, quantity: 1, unit: 'kg' },
      ],
    });
    const res = await mig.migrateRecipes(RID);
    const r = await RecipeV2.findOne({ restaurantId: RID, scope: 'option', match: 'Mango' }).lean();
    assert.deepEqual(shape(r), [[String(s.v2._id), 1, 'small'], [String(l.v2._id), 1, 'large']]);
    assert.equal(res.partial.length, 1);
    assert.equal(res.partial[0].reason, 'option_generic_link_with_sizes');
    assert.equal(res.partial[0].ref, 'Mango');
  });

  it('(q) an option with no links of any kind is still skipped', async () => {
    await shake({ label: 'Less sugar' });
    const res = await mig.migrateRecipes(RID);
    assert.equal(await RecipeV2.countDocuments({ restaurantId: RID, scope: 'option' }), 0);
    assert.equal(res.partial.length, 0);
    assert.equal(res.dropped.length, 0);
  });
```

Before writing (o)/(p), confirm `migrateRecipes` returns `dropped` on its result (grep `return {` near the end of `migrateRecipes`); if it is named differently, use that name.

- [ ] **Step 2: Run, verify failure** — `cd server && node --test src/scripts/migrate-inventory-v2.test.js` → (o) and (p) FAIL (no rule created — option skipped); (q) PASS.

- [ ] **Step 3: Implement** — in the option loop:

```js
        if (!o.label || seenOptionLabels.has(o.label)) continue;
        const link = o.ingredientLink;
        const prepId = o.preparationId;
        const sized = (o.variantLinks || []).filter((v) => v?.variantKey && v?.ingredientId);
        if (!link?.ingredientId && !prepId && !sized.length) continue;
        seenOptionLabels.add(o.label);

        const sourceLines = [];
        if (prepId) sourceLines.push({ ingredientId: prepId, quantity: 1 });
        // Legacy resolveOptionStockLink: a sized line uses ONLY its size's link;
        // the generic link is the no-size fallback. v2 has no "only when unsized"
        // condition, so with sizes present the generic link is reported, not converted.
        if (link?.ingredientId && !sized.length) {
          sourceLines.push({ ingredientId: link.ingredientId, quantity: link.quantity, unit: link.unit });
        }
        const sizedLines = mapLines(
          sized.map((v) => ({ ingredientId: v.ingredientId, quantity: v.quantity, unit: v.unit })), idMap,
        ).map((l, i) => ({ ...l, when: { orderType: null, variantKey: sized[i].variantKey } }));
```

Careful: `mapLines` drops unmapped ingredients, so the index pairing above is wrong if one drops. Instead map one-by-one:

```js
        const sizedLines = [];
        for (const v of sized) {
          const [l] = mapLines([{ ingredientId: v.ingredientId, quantity: v.quantity, unit: v.unit }], idMap);
          if (l) sizedLines.push({ ...l, when: { orderType: null, variantKey: v.variantKey } });
        }
        const lines = [...mapLines(sourceLines, idMap), ...sizedLines];
        const lost = sourceLines.length + sized.length - lines.length;
        if (link?.ingredientId && sized.length) {
          partial.push({
            reason: 'option_generic_link_with_sizes',
            ref: o.label,
            detail: `Add-on "${o.label}": size-specific stock moved; the no-size fallback was not, because v2 cannot express "only when no size". Check unsized dishes that use this add-on.`,
          });
        }
```

Keep the existing `if (lines.length) { upsert(...) ... } else { dropped.push(...) }` block unchanged below it (it already uses `lines` and `lost`). Pass legacySource `'variant_link'` when `sized.length && !prepId`, else the existing value.

- [ ] **Step 4: Run, verify pass** — `cd server && node --test src/scripts/migrate-inventory-v2.test.js` → PASS (all existing letters too).

- [ ] **Step 5: Commit**

```bash
git add server/src/scripts/migrate-inventory-v2.js server/src/scripts/migrate-inventory-v2.test.js
git commit -m "fix(inventory-v2 migration): size-specific add-on stock no longer vanishes at cutover"
```

---

### Task 8 (close-out, no code review gate of its own): full regression + ledger

- [ ] Run: `cd server && npm run test:node` → PASS (report count). Run `npm run test:vitest` → PASS.
- [ ] Run client v2 folder only: `cd client && npx vitest run src/pages/owner/inventory/v2 src/components/inventory` → PASS.
- [ ] Write `docs/superpowers/handoffs/inventory-redesign-ledgers/e1-size-deduction--progress.md` (tasks, commits, rulings, deferred minors, owner walk on Sip & Kush: set Coffee category Small/Large cup, punch a Large delivery latte, check the preview matches the ledger row).
- [ ] Commit the ledger. Do not push; do not merge into `feat/inventory-redesign` without an explicit yes.

---

## Execution (subagent-driven)

| Order | Task | Agent | Model | Can run in parallel with |
|---|---|---|---|---|
| 1 | T1 sizes helper + controller | implementer | sonnet | T2, T7 |
| 2 | T2 combo size | implementer | sonnet | T1, T7 |
| 3 | T7 migration | implementer | sonnet | T1, T2 |
| 4 | T3 coverage | implementer | sonnet | — (needs T1) |
| 5 | T4 preview endpoint | implementer | sonnet | T3 (touches same controller as T1 → after T1) |
| 6 | T5 RecipesV2 UI | implementer | sonnet | T6 (needs T1, T3) |
| 7 | T6 preview panel | implementer | sonnet | T5 (needs T4) |
| 8 | Final whole-branch review | reviewer | opus | — |

Each task: implementer (TDD per steps) → spec-compliance reviewer → code-quality reviewer → fix loop → next. Parallel tasks only where files do not overlap (T1 / T2 / T7 touch disjoint files). Ledger updated after each task.
