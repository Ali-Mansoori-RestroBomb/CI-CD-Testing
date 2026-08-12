# Inventory Redesign — Slice 4.5 (Rule Conditions) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a recipe line say *when* it applies — only on takeaway, or only for one size — so the v2 migration can finally carry the 36 conditioned packaging rules it currently refuses, and Radhe Desserts can be cut over.

**Architecture:** One nullable `when: { orderType, variantKey }` sub-document on `recipes_v2.lines[]`, defaulting to "always". The deduction engine skips a line whose condition does not match the order. The servability reader deliberately does *not* skip the same way — a takeaway-only box must never mark a dish sold out for someone eating in. The migration stops refusing conditioned packaging rules and converts them.

**Tech Stack:** Node ≥20, ES modules, Mongoose 8, `node:test` + `mongodb-memory-server`.

**Spec:** `docs/superpowers/specs/2026-08-11-rule-conditions-and-purchasing-design.md` — Part A, §2 and §7
**Depends on:** Slices 1-3 (on this branch, head `7cda8e33`). Independent of Slice 4 — the two touch no common file.
**Worktree:** `/Users/dashdub/Documents/SaaS/inventory-redesign` · branch `feat/inventory-redesign`

## Global Constraints

- **ES modules** (`"type": "module"`). `import`/`export`, never `require`.
- **This slice has NO user-visible change.** There is no editor for `when` — Slice 5 builds it. Everything here is model, engine, and migration. A screen change in this slice is out of scope.
- **No live outlet may change behaviour.** All of this sits inside `recipes_v2`, read only by the v2 engine, which is gated on `Restaurant.flags.inventoryV2` — false on all 49 outlets. A line with no condition must behave *exactly* as it does today; that is the single most important property to preserve.
- **`applyStockChange` from `server/src/services/v2/stockLedger.service.js` is the ONLY permitted writer of `Ingredient.stock`.** This slice adds no stock writes at all.
- **The invariant:** `Ingredient.stock === Σ(StockLog.quantity)`. Assert it with `verifyLedgerInvariant(rid)` after every stock-mutating operation in every test. Three Slice 3 tasks shipped this missing and had to be fixed in review.
- **The five ledger `type` names are frozen:** `purchase`, `consumption`, `waste`, `adjustment`, `production`.
- **There is no `takeaway` value.** `Order.orderType` is `dine_in | delivery | counter`, and takeaway *is* `counter`. Store `counter`. Slice 5's editor may label it in staff words; the data does not change.
- **A comment must not claim more than the code does.** Three defects in Slice 3 came from exactly this. If you state something about another file, open it, verify it, and cite it.
- **On this Mac:** `node --test <directory>` does NOT recurse (Node v22.12.0) — pass explicit globs. If `mongodb-memory-server` fails with `spawn Unknown system error -88`, prefix with `MONGOMS_ARCH=arm64`. If a suite stalls, re-run that file alone with `--test-concurrency=1`.
- **Add commits, never amend. Never push to `origin/main`.**

---

## Why this slice exists, in one paragraph

Legacy overtook v2 in July. `PackagingRule` gained `variantMatch` and `orderTypeMatch` (commit `a12df3f5`), so packaging can differ by size and by channel — a small bowl for the Small, a carry bag only on takeaway. A `recipes_v2` line has `variants` (a different *quantity* per size) but no condition field, so it cannot express either. The migration is honest about this and refuses, at `server/src/scripts/migrate-inventory-v2.js:371`:

> *"A v2 recipe line has no condition field, so a rule that only applies to one order type or one variant cannot be expressed. Flag rather than migrate it as unconditional, which would over-deduct on every sale."*

Refusing is right — migrating a conditional rule as unconditional would deduct both the small and the medium bowl on every bowl-cake. But it blocks Radhe Desserts, which has 36 such rules. This slice makes the refusal unnecessary.

## The two fields are different questions

They look alike and are not. Getting them confused is the likeliest way to implement this wrong:

| | Question it answers | Example |
|---|---|---|
| `variants[]` (exists) | **How much**, per size | Half = 100 ml, Full = 200 ml |
| `when.variantKey` (new) | **Whether at all**, for one size | the small bowl, only on the Small |

A line may use either, or both. 9 Teas needs the first. Radhe needs the second.

---

## File structure

**Server — modified**

| File | Change |
|---|---|
| `server/src/models/v2/Recipe.js` | `lines[].when` sub-document, plus a validator rejecting inert conditions |
| `server/src/services/v2/orderScopes.js` | Skip a line whose condition does not match the order |
| `server/src/services/v2/servable.js` | Do NOT let a channel-conditioned line darken the menu |
| `server/src/scripts/migrate-inventory-v2.js` | Convert conditioned packaging rules instead of refusing them |

No new files. No client changes.

**Why validation lives in the schema, not a controller.** There is no v2 recipe write API yet — `server/src/routes/v2/stock.routes.js` has no `/recipes` route; Slice 5 builds it. A schema-level validator covers every writer that exists now (the migration) and every one that comes later (Slice 5's editor, any script), which is where this rule belongs anyway.

---

### Task 1: The `when` field, and refusing inert conditions

**Files:**
- Modify: `server/src/models/v2/Recipe.js`
- Test: `server/src/models/v2/Recipe.test.js` (append)

**Interfaces:**
- Produces: `RecipeV2.lines[].when` = `{ orderType: 'dine_in'|'delivery'|'counter'|null, variantKey: String|null }`, both defaulting to `null`.

**Both fields default to `null`, meaning "always".** Every existing line and every existing document is unaffected — no backfill, no migration of existing rows.

**The validator closes a trap.** `bill` and `order_type` scoped rules fire once per order with no variant in context (see `orderScopes.js`, the "Once per ORDER" block). A line inside one of them carrying `when.variantKey` can therefore *never* match — it is a rule the owner wrote that will silently never fire, which is worse than an error. The schema rejects it. `when.orderType` on an `order_type`-scoped rule is likewise redundant-or-contradictory and is rejected for the same reason: the rule's own `match` already carries the order type.

- [ ] **Step 1: Write the failing test**

Append to `server/src/models/v2/Recipe.test.js`:

```js
describe('line conditions', () => {
  const RID = new mongoose.Types.ObjectId();
  const line = (over = {}) => ({
    ingredientId: new mongoose.Types.ObjectId(), qty: 1, unit: 'piece', ...over,
  });

  it('(cond-a) a line defaults to no condition, meaning always', async () => {
    const doc = await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(new mongoose.Types.ObjectId()),
      lines: [line()],
    });
    assert.equal(doc.lines[0].when.orderType, null);
    assert.equal(doc.lines[0].when.variantKey, null);
  });

  it('(cond-b) an order-type condition is stored', async () => {
    const doc = await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(new mongoose.Types.ObjectId()),
      lines: [line({ when: { orderType: 'counter' } })],
    });
    assert.equal(doc.lines[0].when.orderType, 'counter');
  });

  it('(cond-c) a variant condition is stored', async () => {
    const doc = await Recipe.create({
      restaurantId: RID, scope: 'item', match: String(new mongoose.Types.ObjectId()),
      lines: [line({ when: { variantKey: 'small' } })],
    });
    assert.equal(doc.lines[0].when.variantKey, 'small');
  });

  it('(cond-d) there is no `takeaway` order type — takeaway is `counter`', async () => {
    await assert.rejects(() => Recipe.create({
      restaurantId: RID, scope: 'item', match: String(new mongoose.Types.ObjectId()),
      lines: [line({ when: { orderType: 'takeaway' } })],
    }));
  });

  it('(cond-e) a variant condition on a BILL-scoped line is refused — it could never fire', async () => {
    await assert.rejects(
      () => Recipe.create({
        restaurantId: RID, scope: 'bill', match: '',
        lines: [line({ when: { variantKey: 'small' } })],
      }),
      (err) => /variant/i.test(err.message),
    );
  });

  it('(cond-f) a variant condition on an ORDER_TYPE-scoped line is refused for the same reason', async () => {
    await assert.rejects(() => Recipe.create({
      restaurantId: RID, scope: 'order_type', match: 'delivery',
      lines: [line({ when: { variantKey: 'small' } })],
    }));
  });

  it('(cond-g) an order-type condition on an ORDER_TYPE-scoped line is refused — the rule already says it', async () => {
    await assert.rejects(() => Recipe.create({
      restaurantId: RID, scope: 'order_type', match: 'delivery',
      lines: [line({ when: { orderType: 'delivery' } })],
    }));
  });

  it('(cond-h) an order-type condition on a BILL-scoped line IS allowed — one bag, delivery only', async () => {
    const doc = await Recipe.create({
      restaurantId: RID, scope: 'bill', match: '',
      lines: [line({ when: { orderType: 'delivery' } })],
    });
    assert.equal(doc.lines[0].when.orderType, 'delivery');
  });

  it('(cond-i) an unconditioned line on any scope is always fine', async () => {
    for (const [scope, match] of [['bill', ''], ['order_type', 'delivery'], ['item', String(new mongoose.Types.ObjectId())]]) {
      const doc = await Recipe.create({ restaurantId: RID, scope, match, lines: [line()] });
      assert.equal(doc.lines[0].when.orderType, null);
      await Recipe.deleteOne({ _id: doc._id });
    }
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/models/v2/Recipe.test.js
```

Expected: FAIL — `when` is not in the schema, so it is stripped and `doc.lines[0].when` is undefined.

- [ ] **Step 3: Add the field and the validator**

In `server/src/models/v2/Recipe.js`, add the sub-schema above `LineSchema`:

```js
/**
 * Whether a line applies at all — spec §2 of the rule-conditions design.
 *
 * Distinct from `variants`, which says how MUCH per size. This says WHETHER,
 * for one order type or one size. Both null means always, which is what every
 * line written before this field existed means, so nothing needs backfilling.
 *
 * There is no `takeaway`: Order.orderType is dine_in | delivery | counter, and
 * takeaway is counter. Verified against server/src/models/Order.js:99.
 */
const WhenSchema = new Schema(
  {
    orderType: { type: String, enum: ['dine_in', 'delivery', 'counter', null], default: null },
    variantKey: { type: String, default: null },
  },
  { _id: false },
);
```

Add it to `LineSchema`:

```js
    variants: { type: [VariantQtySchema], default: undefined },
    when: { type: WhenSchema, default: () => ({}) },
```

And add the validator after the schema definition, before the indexes:

```js
/**
 * Refuse a condition that could never fire.
 *
 * `bill` and `order_type` rules are collected once per ORDER with no variant in
 * context — see the "Once per ORDER" block in services/v2/orderScopes.js — so a
 * line inside one of them carrying `when.variantKey` can never match. Saving it
 * would leave the owner with a rule they believe is active and which silently
 * does nothing, which is worse than a rejection.
 *
 * `when.orderType` on an `order_type` rule is refused too: the rule's own
 * `match` already names the order type, so the field is either redundant or a
 * contradiction, and neither is worth storing.
 */
RecipeSchema.pre('validate', function validateLineConditions(next) {
  const scope = this.scope;
  for (const line of this.lines || []) {
    const when = line.when || {};
    if (when.variantKey && (scope === 'bill' || scope === 'order_type')) {
      return next(new Error(
        `A variant condition cannot be used on a ${scope} rule — it is collected once per order, with no variant in context, so the line would never fire.`,
      ));
    }
    if (when.orderType && scope === 'order_type') {
      return next(new Error(
        'An order-type condition is redundant on an order_type rule — the rule already matches one order type.',
      ));
    }
  }
  return next();
});
```

- [ ] **Step 4: Run the tests to verify they pass**

```bash
cd server && node --test src/models/v2/Recipe.test.js
```

Expected: PASS — the existing Recipe suite plus 9 new cases.

- [ ] **Step 5: Confirm no existing v2 suite regressed**

Adding a defaulted sub-document changes every recipe document's shape. Prove nothing that reads recipes cares:

```bash
cd server && node --test --test-concurrency=1 src/services/v2/*.test.js src/controllers/v2/*.test.js
```

Expected: no new failures against the pre-task run.

- [ ] **Step 6: Commit**

```bash
git add server/src/models/v2/Recipe.js server/src/models/v2/Recipe.test.js
git commit -m "feat(inventory-v2): a recipe line can say when it applies"
```

---

### Task 2: The engine honours the condition

**Files:**
- Modify: `server/src/services/v2/orderScopes.js`
- Test: `server/src/services/v2/orderScopes.test.js` (append)

**Interfaces:**
- Consumes: `RecipeV2.lines[].when` (Task 1).
- Produces: no new export — `collectOrderDeltas(order, restaurantId, opts)` gains condition filtering.

**Where the guard goes.** `orderScopes.js` has an `add(rule, multiplier, variant)` helper that walks a rule's lines and accumulates `lineQuantity(line, unit, variant)` for each. The condition check belongs at the top of that per-line loop: a line whose condition does not match contributes nothing and is skipped before its quantity is resolved.

**The variant to compare against.** `add` already receives the ordered line's `variant` as `{ variantKey, variantLabel }`. Compare `when.variantKey` against `variant.variantKey`. Where the ordered line has no variant at all, a `when.variantKey` line does not fire — an unsized order cannot match a size-specific rule.

**The order type to compare against** is `order.orderType`, which `collectOrderDeltas` already reads for the `order_type` scope match.

- [ ] **Step 1: Write the failing test**

Append to `server/src/services/v2/orderScopes.test.js`. Follow the file's existing fixture helpers rather than inventing new ones — read the top of the file first and reuse whatever it already uses to build a recipe and an order.

```js
describe('line conditions', () => {
  it('(a) a counter-only line fires on a counter order', async () => {
    const { ing, menuItemId } = await seedItemRule([
      { qty: 1, unit: 'piece', when: { orderType: 'counter' } },
    ]);
    const deltas = await collectOrderDeltas(
      { orderType: 'counter', items: [{ menuItemId, quantity: 1 }] }, RID,
    );
    assert.equal(deltaFor(deltas, ing._id), -1);
  });

  it('(b) the same line does NOT fire on a dine-in order', async () => {
    const { ing, menuItemId } = await seedItemRule([
      { qty: 1, unit: 'piece', when: { orderType: 'counter' } },
    ]);
    const deltas = await collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId, quantity: 1 }] }, RID,
    );
    assert.equal(deltaFor(deltas, ing._id), 0);
  });

  it('(c) an unconditioned line fires on both — the property that must not regress', async () => {
    const { ing, menuItemId } = await seedItemRule([{ qty: 1, unit: 'piece' }]);
    for (const orderType of ['counter', 'dine_in', 'delivery']) {
      const deltas = await collectOrderDeltas({ orderType, items: [{ menuItemId, quantity: 1 }] }, RID);
      assert.equal(deltaFor(deltas, ing._id), -1, `should fire on ${orderType}`);
    }
  });

  it('(d) a size-conditioned line fires only for that size', async () => {
    const { ing, menuItemId } = await seedItemRule([
      { qty: 1, unit: 'piece', when: { variantKey: 'small' } },
    ]);
    const small = await collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId, quantity: 1, variantKey: 'small' }] }, RID,
    );
    const large = await collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId, quantity: 1, variantKey: 'large' }] }, RID,
    );
    assert.equal(deltaFor(small, ing._id), -1);
    assert.equal(deltaFor(large, ing._id), 0);
  });

  it('(e) a size-conditioned line does not fire on an order line with no size', async () => {
    const { ing, menuItemId } = await seedItemRule([
      { qty: 1, unit: 'piece', when: { variantKey: 'small' } },
    ]);
    const deltas = await collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId, quantity: 1 }] }, RID,
    );
    assert.equal(deltaFor(deltas, ing._id), 0);
  });

  it('(f) both conditions must hold together', async () => {
    const { ing, menuItemId } = await seedItemRule([
      { qty: 1, unit: 'piece', when: { orderType: 'counter', variantKey: 'small' } },
    ]);
    const both = await collectOrderDeltas(
      { orderType: 'counter', items: [{ menuItemId, quantity: 1, variantKey: 'small' }] }, RID,
    );
    const wrongType = await collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId, quantity: 1, variantKey: 'small' }] }, RID,
    );
    const wrongSize = await collectOrderDeltas(
      { orderType: 'counter', items: [{ menuItemId, quantity: 1, variantKey: 'large' }] }, RID,
    );
    assert.equal(deltaFor(both, ing._id), -1);
    assert.equal(deltaFor(wrongType, ing._id), 0);
    assert.equal(deltaFor(wrongSize, ing._id), 0);
  });

  it('(g) conditioned and unconditioned lines coexist in one rule — the Radhe shape', async () => {
    // A bowl-cake: the cake itself always, the small bowl only on the Small.
    const { ingredients, menuItemId } = await seedItemRuleMulti([
      { qty: 0.2, unit: 'kg' },
      { qty: 1, unit: 'piece', when: { variantKey: 'small' } },
      { qty: 1, unit: 'piece', when: { variantKey: 'medium' } },
    ]);
    const deltas = await collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId, quantity: 1, variantKey: 'small' }] }, RID,
    );
    assert.equal(deltaFor(deltas, ingredients[0]._id), -0.2, 'the cake always');
    assert.equal(deltaFor(deltas, ingredients[1]._id), -1, 'the small bowl');
    assert.equal(deltaFor(deltas, ingredients[2]._id), 0, 'NOT the medium bowl');
  });

  it('(h) a bill-scoped line conditioned on delivery fires once, on delivery only', async () => {
    const { ing } = await seedBillRule([{ qty: 1, unit: 'piece', when: { orderType: 'delivery' } }]);
    const delivery = await collectOrderDeltas(
      { orderType: 'delivery', items: [{ menuItemId: new mongoose.Types.ObjectId(), quantity: 3 }] }, RID,
    );
    const dinein = await collectOrderDeltas(
      { orderType: 'dine_in', items: [{ menuItemId: new mongoose.Types.ObjectId(), quantity: 3 }] }, RID,
    );
    assert.equal(deltaFor(delivery, ing._id), -1, 'once per bill, not once per item');
    assert.equal(deltaFor(dinein, ing._id), 0);
  });
});
```

**Before writing these, read `orderScopes.test.js` and use its real helpers.** The names `seedItemRule`, `seedItemRuleMulti`, `seedBillRule` and `deltaFor` above are illustrative. If the file builds fixtures differently, follow it — do not add a parallel set of helpers.

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/services/v2/orderScopes.test.js
```

Expected: FAIL — conditioned lines currently fire unconditionally, so (b), (d), (e), (f), (g) and (h) fail.

- [ ] **Step 3: Add the guard**

In `server/src/services/v2/orderScopes.js`, add the predicate above `add`:

```js
/**
 * Does this line's condition hold for the order and the ordered line?
 *
 * A null condition means always, which is what every line written before the
 * field existed means — so an unconditioned line must behave exactly as it did
 * before this function existed. That property is the one to protect.
 *
 * A size-conditioned line does not fire on an order line with no size: an
 * unsized order cannot satisfy a size-specific rule.
 */
function conditionHolds(line, orderType, variant) {
  const when = line?.when;
  if (!when) return true;
  if (when.orderType && when.orderType !== orderType) return false;
  if (when.variantKey && when.variantKey !== variant?.variantKey) return false;
  return true;
}
```

Then in `add`, skip before resolving the quantity:

```js
  const add = (rule, multiplier, variant) => {
    if (!rule) return;
    for (const line of rule.lines || []) {
      if (!conditionHolds(line, order?.orderType, variant)) continue;
      const id = String(line.ingredientId);
      const per = lineQuantity(line, unitById.get(id), variant);
      ...
```

Read the real body of `add` before editing and preserve everything else in it verbatim — this is a one-line insertion, not a rewrite.

- [ ] **Step 4: Run the tests to verify they pass**

```bash
cd server && node --test src/services/v2/orderScopes.test.js
```

Expected: PASS, including every pre-existing case.

- [ ] **Step 5: Run the whole v2 engine surface**

The deduction engine is the highest-consequence code in this project. Run everything that touches it:

```bash
cd server && node --test --test-concurrency=1 src/services/v2/*.test.js src/controllers/v2/*.test.js
```

Expected: no new failures.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/v2/orderScopes.js server/src/services/v2/orderScopes.test.js
git commit -m "feat(inventory-v2): the engine skips a line whose condition does not hold"
```

---

### Task 3: A takeaway box must not darken a dine-in menu

**Files:**
- Modify: `server/src/services/v2/servable.js`
- Test: `server/src/services/v2/servable.test.js` (append)

**Interfaces:**
- Consumes: `RecipeV2.lines[].when` (Task 1).
- Produces: no new export — `servableFromLines(lines, ingredientById, variant)` gains condition awareness.

**This is the subtle one, and it is not symmetric with Task 2.**

`servableFromLines` takes the **minimum** across every line — how many portions the scarcest ingredient allows. It answers *"can this dish be sold at all?"*, and its answer drives `MenuItem.isAvailable`, which is what customers see.

If it treated conditions the way the deduction engine does, running out of takeaway boxes would mark the dish sold out **for someone sitting at a table**. That is a visible, revenue-losing bug, and it is exactly the kind of thing that would be blamed on "the new inventory system".

The rules:

| Line | Effect on servability |
|---|---|
| no condition | constrains, as today |
| `when.orderType` set | **never constrains** — the dish is still sellable in at least one channel |
| `when.variantKey` set | constrains **only** when asking about that variant |

`servable()` has no order-type argument and should not gain one: sold-out is a property of the dish on the menu, not of a channel. Ignoring `when.orderType` entirely is the correct reading, not a shortcut.

`servableAnyVariant` and `servableAnyVariantDetail` fold over every variant descriptor once `servableFromLines` respects the variant it was passed. That fold is not automatic: `variantDescriptors` has to be told about every size a line's `when.variantKey` names, not only the ones some other line's `variants[]` happens to declare, or a variant-conditioned line constrains only the descriptors it can see — which, for a rule with no `variants[]` at all, is none, and the line silently never constrains anything.

- [ ] **Step 1: Write the failing test**

Append to `server/src/services/v2/servable.test.js`:

```js
describe('servableFromLines with conditions', () => {
  const ing = (id, stock, unit = 'piece') => [String(id), { stock, unit, isActive: true }];

  it('(a) a channel-conditioned line NEVER constrains — a takeaway box must not darken a dine-in menu', () => {
    const cake = new mongoose.Types.ObjectId();
    const box = new mongoose.Types.ObjectId();
    const map = new Map([ing(cake, 10, 'kg'), ing(box, 0)]);   // boxes are OUT

    const n = servableFromLines([
      { ingredientId: cake, qty: 1, unit: 'kg' },
      { ingredientId: box, qty: 1, unit: 'piece', when: { orderType: 'counter' } },
    ], map);

    assert.equal(n, 10, 'the dish is still sellable to someone eating in');
  });

  it('(b) an unconditioned line still constrains — the property that must not regress', () => {
    const cake = new mongoose.Types.ObjectId();
    const box = new mongoose.Types.ObjectId();
    const map = new Map([ing(cake, 10, 'kg'), ing(box, 0)]);

    const n = servableFromLines([
      { ingredientId: cake, qty: 1, unit: 'kg' },
      { ingredientId: box, qty: 1, unit: 'piece' },
    ], map);

    assert.equal(n, 0, 'no condition means it always applies, so out of boxes means sold out');
  });

  it('(c) a size-conditioned line constrains only that size', () => {
    const cake = new mongoose.Types.ObjectId();
    const smallBowl = new mongoose.Types.ObjectId();
    const map = new Map([ing(cake, 10, 'kg'), ing(smallBowl, 0)]);
    const lines = [
      { ingredientId: cake, qty: 1, unit: 'kg' },
      { ingredientId: smallBowl, qty: 1, unit: 'piece', when: { variantKey: 'small' } },
    ];

    assert.equal(servableFromLines(lines, map, { variantKey: 'small' }), 0, 'no small bowls, no Smalls');
    assert.equal(servableFromLines(lines, map, { variantKey: 'large' }), 10, 'Larges are unaffected');
  });

  it('(d) a size-conditioned line does not constrain an unsized ask', () => {
    const cake = new mongoose.Types.ObjectId();
    const smallBowl = new mongoose.Types.ObjectId();
    const map = new Map([ing(cake, 10, 'kg'), ing(smallBowl, 0)]);

    const n = servableFromLines([
      { ingredientId: cake, qty: 1, unit: 'kg' },
      { ingredientId: smallBowl, qty: 1, unit: 'piece', when: { variantKey: 'small' } },
    ], map, {});

    assert.equal(n, 10);
  });

  it('(e) a missing ingredient on a NON-applying line does not force zero', () => {
    // The early `return 0` for a missing ingredient must come after the
    // condition check, or a deleted takeaway box would darken every channel.
    const cake = new mongoose.Types.ObjectId();
    const map = new Map([ing(cake, 10, 'kg')]);   // the box is not in the map at all

    const n = servableFromLines([
      { ingredientId: cake, qty: 1, unit: 'kg' },
      { ingredientId: new mongoose.Types.ObjectId(), qty: 1, unit: 'piece', when: { orderType: 'counter' } },
    ], map);

    assert.equal(n, 10);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/services/v2/servable.test.js
```

Expected: FAIL — (a), (c), (d) and (e) fail, because every line currently constrains.

- [ ] **Step 3: Add the skip, in the right place**

In `server/src/services/v2/servable.js`, inside `servableFromLines`'s loop, add the skip as the **first** statement of the loop body — before the `ingredientById` lookup and its `return 0`:

```js
  for (const line of lines) {
    // Sold-out is a property of the dish on the menu, not of one channel. A
    // line that only applies to one order type must NEVER constrain
    // availability: running out of takeaway boxes would otherwise mark the
    // dish sold out for someone sitting at a table. A size-conditioned line
    // constrains only the size being asked about.
    //
    // This is deliberately NOT symmetric with the deduction engine, which does
    // honour orderType — see conditionHolds in services/v2/orderScopes.js.
    // Deduction asks "what did this order consume"; this asks "can the dish be
    // sold at all", and those have different answers.
    const when = line.when;
    if (when?.orderType) continue;
    if (when?.variantKey && when.variantKey !== variant?.variantKey) continue;

    const ing = ingredientById.get(String(line.ingredientId));
    if (!ing || ing.isActive === false) return 0;
    ...
```

**The position matters and test (e) pins it.** The existing `if (!ing) return 0` fires when an ingredient is missing from the map. If the condition check came after it, a deleted or unmapped takeaway box would force the whole dish to zero in every channel.

- [ ] **Step 4: Run the tests to verify they pass**

```bash
cd server && node --test src/services/v2/servable.test.js
```

Expected: PASS, including every pre-existing case.

- [ ] **Step 5: Run everything that computes sold-out**

```bash
cd server && node --test --test-concurrency=1 \
  src/services/v2/servable.test.js src/services/v2/comboServable.test.js \
  src/services/v2/soldOutV2.test.js src/services/v2/soldOutOwnership.test.js \
  src/services/v2/recomputeAvailability*.test.js 2>/dev/null || \
  node --test --test-concurrency=1 src/services/v2/*.test.js
```

Expected: no new failures. Sold-out has two owners historically and this is the code that arbitrates; a regression here darkens live menus once an outlet is cut over.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/v2/servable.js server/src/services/v2/servable.test.js
git commit -m "fix(inventory-v2): a channel-conditioned line must not darken the whole menu"
```

---

### Task 4: The migration stops refusing

**Files:**
- Modify: `server/src/scripts/migrate-inventory-v2.js`
- Test: `server/src/scripts/migrate-inventory-v2.test.js` (append; if the suite lives elsewhere, find it with `grep -rl "packaging_rule_conditional" server/src`)

**Interfaces:**
- Consumes: `RecipeV2.lines[].when` (Task 1).
- Produces: no new export — the `packaging_rule_conditional` refusal is replaced by a conversion.

**The mapping:**

| Legacy `PackagingRule` | v2 `recipes_v2.lines[].when` |
|---|---|
| `variantMatch: 'small'` | `when.variantKey = 'small'` |
| `orderTypeMatch: 'delivery'` | `when.orderType = 'delivery'` |
| both null | `when` stays `{}` — always |

**The condition sits on the line, and the legacy condition sits on the rule.** A `PackagingRule` carries one `variantMatch`/`orderTypeMatch` for the whole rule, so the condition is copied onto **every** line the rule converts into.

**One case still refuses, and must.** A rule whose `variantMatch` is set but whose scope maps to `bill` or `order_type` cannot be expressed — Task 1's validator rejects it. Keep a flag for that narrow case rather than dropping the condition, and give it its own reason so it is distinguishable from the old blanket refusal. Legacy `PackagingRule.scope` values map: dish → `item`, bill → `bill`, order_type → `order_type`; read the file to confirm the exact enum before relying on this.

- [ ] **Step 1: Write the failing test**

Append to the migration suite:

```js
describe('conditioned packaging rules', () => {
  it('(a) a variant-conditioned dish rule migrates onto the line', async () => {
    const ing = await makeLegacyIngredient('Small bowl', 'piece');
    const mi = await makeLegacyMenuItem('Bowl cake');
    await PackagingRule.create({
      restaurantId: RID, active: true, scope: 'dish', match: String(mi._id),
      variantMatch: 'small',
      items: [{ ingredientId: ing._id, quantity: 1, unit: 'piece' }],
    });

    await runMigration(RID);

    const rule = await RecipeV2.findOne({ restaurantId: RID, scope: 'item', match: String(mi._id) }).lean();
    assert.ok(rule, 'the rule migrated instead of being refused');
    assert.equal(rule.lines[0].when.variantKey, 'small');
    assert.equal(rule.lines[0].when.orderType, null);
  });

  it('(b) an order-type-conditioned dish rule migrates onto the line', async () => {
    const ing = await makeLegacyIngredient('Carry bag', 'piece');
    const mi = await makeLegacyMenuItem('Waffle');
    await PackagingRule.create({
      restaurantId: RID, active: true, scope: 'dish', match: String(mi._id),
      orderTypeMatch: 'delivery',
      items: [{ ingredientId: ing._id, quantity: 1, unit: 'piece' }],
    });

    await runMigration(RID);

    const rule = await RecipeV2.findOne({ restaurantId: RID, scope: 'item', match: String(mi._id) }).lean();
    assert.equal(rule.lines[0].when.orderType, 'delivery');
  });

  it('(c) the condition is copied onto EVERY line the rule converts into', async () => {
    const bowl = await makeLegacyIngredient('Small bowl', 'piece');
    const lid = await makeLegacyIngredient('Small lid', 'piece');
    const mi = await makeLegacyMenuItem('Bowl cake');
    await PackagingRule.create({
      restaurantId: RID, active: true, scope: 'dish', match: String(mi._id),
      variantMatch: 'small',
      items: [
        { ingredientId: bowl._id, quantity: 1, unit: 'piece' },
        { ingredientId: lid._id, quantity: 1, unit: 'piece' },
      ],
    });

    await runMigration(RID);

    const rule = await RecipeV2.findOne({ restaurantId: RID, scope: 'item', match: String(mi._id) }).lean();
    assert.equal(rule.lines.length, 2);
    assert.ok(rule.lines.every((l) => l.when.variantKey === 'small'));
  });

  it('(d) an unconditioned rule still migrates with no condition', async () => {
    const ing = await makeLegacyIngredient('Napkin', 'piece');
    const mi = await makeLegacyMenuItem('Anything');
    await PackagingRule.create({
      restaurantId: RID, active: true, scope: 'dish', match: String(mi._id),
      items: [{ ingredientId: ing._id, quantity: 1, unit: 'piece' }],
    });

    await runMigration(RID);

    const rule = await RecipeV2.findOne({ restaurantId: RID, scope: 'item', match: String(mi._id) }).lean();
    assert.equal(rule.lines[0].when.orderType, null);
    assert.equal(rule.lines[0].when.variantKey, null);
  });

  it('(e) NOTHING is flagged packaging_rule_conditional any more', async () => {
    const ing = await makeLegacyIngredient('Small bowl', 'piece');
    const mi = await makeLegacyMenuItem('Bowl cake');
    await PackagingRule.create({
      restaurantId: RID, active: true, scope: 'dish', match: String(mi._id),
      variantMatch: 'small', orderTypeMatch: 'counter',
      items: [{ ingredientId: ing._id, quantity: 1, unit: 'piece' }],
    });

    const report = await runMigration(RID);
    assert.equal(
      (report.flagged || []).some((f) => f.reason === 'packaging_rule_conditional'), false,
    );
  });

  it('(f) a variant condition on a BILL rule still refuses — the model cannot hold it', async () => {
    const ing = await makeLegacyIngredient('Small bag', 'piece');
    await PackagingRule.create({
      restaurantId: RID, active: true, scope: 'bill', match: '',
      variantMatch: 'small',
      items: [{ ingredientId: ing._id, quantity: 1, unit: 'piece' }],
    });

    const report = await runMigration(RID);
    assert.ok(
      (report.flagged || []).some((f) => f.reason === 'packaging_rule_variant_on_order_scope'),
      'refused with its own reason, not silently dropped and not migrated unconditionally',
    );
  });

  it('(g) the Radhe shape migrates whole: 36 conditioned dish rules', async () => {
    const mi = await makeLegacyMenuItem('Bowl cake');
    for (let i = 0; i < 36; i += 1) {
      const ing = await makeLegacyIngredient(`Container ${i}`, 'piece');
      await PackagingRule.create({
        restaurantId: RID, active: true, scope: 'dish', match: String(mi._id),
        variantMatch: i % 2 === 0 ? 'small' : 'medium',
        items: [{ ingredientId: ing._id, quantity: 1, unit: 'piece' }],
      });
    }

    const report = await runMigration(RID);
    assert.equal((report.flagged || []).filter((f) => /packaging/.test(f.reason)).length, 0);
  });
});
```

**Read the migration suite's real fixture helpers first** — `makeLegacyIngredient`, `makeLegacyMenuItem` and `runMigration` above are illustrative. Reuse whatever the file already has.

**Note on test (g):** 36 rules for one dish all convert into the *same* `item` rule, because `recipes_v2` allows only one rule per `(scope, match)`. Confirm how `upsert('item', …)` in the migration merges repeated calls for the same match — if it replaces rather than appends, this test will expose it, and merging is the correct behaviour. Fix the merge if it is wrong; do not weaken the test.

- [ ] **Step 2: Run the test to verify it fails**

```bash
cd server && node --test src/scripts/migrate-inventory-v2.test.js
```

Expected: FAIL — conditioned rules are still flagged and never migrated.

- [ ] **Step 3: Replace the refusal with a conversion**

In `server/src/scripts/migrate-inventory-v2.js`, replace the block at ~`:370`:

```js
    if (pr.orderTypeMatch || pr.variantMatch) {
      flagged.push({ reason: 'packaging_rule_conditional', ... });
      continue;
    }
```

with:

```js
    // A v2 recipe line now carries its own condition, so a rule that applies to
    // one order type or one size converts rather than being refused. The legacy
    // condition sits on the RULE and the v2 condition sits on the LINE, so it is
    // copied onto every line this rule becomes.
    //
    // One case still cannot be held: a variant condition on a bill or order_type
    // rule, which the RecipeV2 validator rejects because such a rule is collected
    // once per order with no variant in context. Refuse that narrow case rather
    // than dropping the condition and over-deducting.
    const when = {
      orderType: pr.orderTypeMatch || null,
      variantKey: pr.variantMatch || null,
    };
    const v2Scope = scopeForPackagingRule(pr);   // dish → item, bill → bill, order_type → order_type
    if (when.variantKey && (v2Scope === 'bill' || v2Scope === 'order_type')) {
      flagged.push({
        reason: 'packaging_rule_variant_on_order_scope',
        ref: String(pr.match || ''),
        detail: `Packaging rule applies to one size but is scoped per ${v2Scope}, which is collected once per order with no size in context. Re-create it as a dish rule after cutover.`,
      });
      continue;
    }
```

and apply `when` to the converted lines, wherever `mapLines(pr.items || [], idMap)` is used for this rule:

```js
    const lines = mapLines(pr.items || [], idMap).map((l) => ({ ...l, when }));
```

**Read the surrounding code before editing.** The existing block already computes a scope for the rule; use whatever that is rather than adding `scopeForPackagingRule` if an equivalent already exists. Confirm the legacy `PackagingRule.scope` enum values in `server/src/models/PackagingRule.js` before mapping them.

- [ ] **Step 4: Run the tests to verify they pass**

```bash
cd server && node --test src/scripts/migrate-inventory-v2.test.js
```

Expected: PASS, including every pre-existing migration case.

- [ ] **Step 5: Confirm the abort gates still hold**

The migration has two abort conditions — `Σ ledger === stock` for every ingredient, and recipe count equal to the sum of the five old link types. Converting rules that were previously skipped changes the second count. Check the count reconciliation still passes and, if it counted refused rules as "not expected", update it to expect them:

```bash
cd server && node --test --test-concurrency=1 src/scripts/*.test.js
```

Expected: no new failures. If the count gate now fails, that is a real finding — the gate was counting the refusal, and it must be corrected to count the conversion rather than relaxed.

- [ ] **Step 6: Commit**

```bash
git add server/src/scripts/migrate-inventory-v2.js server/src/scripts/migrate-inventory-v2.test.js
git commit -m "feat(inventory-v2): migrate conditioned packaging rules instead of refusing them"
```

---

## What this unblocks

**Radhe Desserts can be cut over.** Its 36 conditioned packaging rules migrate rather than being flagged. Those rules are still `active: false` pending the deploy of `a12df3f5` — confirm their state before migrating, because an inactive rule is skipped by `PackagingRule.find({ active: true })` and would migrate as nothing at all.

Still open after this slice, and still blocking a v2 cutover for a purchasing outlet:

- Purchase-order receive and expense-linked quick purchase remain legacy-only and refuse on a v2 outlet. **Slice 7.**
- So **9 Teas and K-Town still must not be cut over before Slice 7.**
- There is still no editor for `when` — **Slice 5.** Until then a condition can only arrive via the migration, which is exactly what Radhe needs and nothing more.

## Manual verification, on Sip & Kush and `restrobomb_test` only

Testing goes nowhere near another store, including a test-DB clone of one.

1. On the test DB, create a dish rule with a `variantMatch`, migrate, and confirm the v2 rule's line carries `when.variantKey`.
2. Punch a Small on a v2 outlet — the conditioned line deducts. Punch a Large — it does not.
3. Set the conditioned ingredient's stock to zero and confirm the dish is **still available** for the size that does not use it, and for dine-in when the condition is an order type.
4. Confirm an unconditioned rule deducts and constrains exactly as it did before this slice — that is the property that must not regress.
