import { describe, it, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

/**
 * Combos resolve from their components.
 *
 * The pure block exercises `comboServable` directly — it is a pure function, so
 * calling it IS the behavioural test. Everything after it drives the real
 * `applyStockChange` against real documents in an in-memory Mongo and reads the
 * menu back. Nothing here asserts on source text.
 *
 * The bar is deliberately ABOVE legacy. `stockMutator.service.js` re-reads
 * component `isAvailable` from the database before its own bulkWrite, so it sees
 * pre-flip values: it does not darken a combo when a component flips, and does
 * not revive one when the component returns. Cases (e) and (f) are exactly those
 * two, and they are the point of this task.
 *
 * Run:
 *   cd server && MONGOMS_ARCH=arm64 node --test --test-concurrency=1 \
 *     --test-timeout=180000 src/services/v2/comboServable.test.js
 */

let mongod;
let Restaurant, MenuItem, IngredientV2, RecipeV2, StockLogV2;
let ledger, availability, flag, io, servableMod;

const emitted = [];
const fakeIo = {
  to: (room) => ({
    emit: (event, payload) => { emitted.push({ room, event, payload }); },
  }),
  of: (namespace) => ({
    to: (room) => ({
      emit: (event, payload) => { emitted.push({ namespace, room, event, payload }); },
    }),
  }),
};

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'comboServableTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
  StockLogV2 = (await import('../../models/v2/StockLog.js')).default;
  ledger = await import('./stockLedger.service.js');
  availability = await import('./recomputeAvailability.js');
  servableMod = await import('./servable.js');
  flag = await import('./inventoryFlag.js');
  io = await import('../../sockets/io.js');
  io.setIO(fakeIo);
});

after(async () => {
  io.setIO(null);
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  mock.restoreAll();
  emitted.length = 0;
  flag.__clearFlagCache();
  await Promise.all([
    Restaurant.deleteMany({}),
    MenuItem.deleteMany({}),
    IngredientV2.deleteMany({}),
    RecipeV2.deleteMany({}),
    StockLogV2.deleteMany({}),
  ]);
});

function ownerFixture() {
  return {
    name: 'Owner',
    email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999',
    passwordHash: 'x',
  };
}

/** A cut-over outlet whose owner has opted into auto-disable. */
async function cutOverOutlet({ autoDisable = true } = {}) {
  return Restaurant.create({
    name: 'Sip & Kush',
    owner: ownerFixture(),
    flags: { inventoryV2: true },
    settings: { inventory: { autoDisableOnZeroStock: autoDisable } },
  });
}

function dish(restaurantId, name, overrides = {}) {
  return MenuItem.create({
    restaurantId, name, price: 120, category: 'Coffee', isAvailable: true, ...overrides,
  });
}

function comboOf(restaurantId, name, parts, overrides = {}) {
  return MenuItem.create({
    restaurantId,
    name,
    price: 250,
    category: 'Combos',
    isAvailable: true,
    isCombo: true,
    comboItems: parts.map((p) => (p._id ? { menuItemId: p._id, quantity: 1 } : p)),
    ...overrides,
  });
}

function beans(restaurantId, stock) {
  return ledger.createIngredient(restaurantId, { name: 'Coffee beans', unit: 'kg', stock });
}

function itemRule(restaurantId, menuItemId, lines) {
  return RecipeV2.create({
    restaurantId, scope: 'item', match: String(menuItemId), lines,
  });
}

/** The emit is debounced by 500ms inside emitAvailabilityChange; let it flush. */
const flushEmits = () => new Promise((r) => setTimeout(r, 700));

const reload = (id) => MenuItem.findById(id).lean();

const availabilityEvents = (restaurantId) => emitted.filter(
  (e) => e.event === 'menu:availability_changed'
    && e.payload?.restaurantId === String(restaurantId),
);

function move(restaurantId, ingredientId, delta, type = 'consumption') {
  return ledger.applyStockChange(
    restaurantId, [{ ingredientId, delta }], { type, referenceType: 'order' },
  );
}

/** Several ingredients in ONE movement, so they all land in the same recompute. */
function moveMany(restaurantId, lines, type = 'consumption') {
  return ledger.applyStockChange(restaurantId, lines, { type, referenceType: 'order' });
}

describe('comboServable', () => {
  const A = String(new mongoose.Types.ObjectId());
  const B = String(new mongoose.Types.ObjectId());

  it('(a) is the minimum across components', () => {
    const map = new Map([[A, 7], [B, 3]]);
    assert.equal(
      servableMod.comboServable([{ menuItemId: A }, { menuItemId: B }], map), 3,
    );
  });

  it('(b) a component nobody has given a rule is not a constraint', () => {
    // Infinity-means-ungated, the same convention servable() already uses for an
    // item with no rule. A combo must not go dark because one of its parts is
    // simply untracked.
    const map = new Map([[A, 4]]);
    assert.equal(servableMod.comboServable([{ menuItemId: A }, { menuItemId: B }], map), 4);
    assert.equal(servableMod.comboServable([{ menuItemId: B }], map), Infinity);
  });

  it('(c) a blocked component blocks the combo', () => {
    const map = new Map([[A, 9], [B, 0]]);
    assert.equal(servableMod.comboServable([{ menuItemId: A }, { menuItemId: B }], map), 0);
  });

  it('(d) a component taken twice per combo halves the count', () => {
    const map = new Map([[A, 5]]);
    assert.equal(servableMod.comboServable([{ menuItemId: A, quantity: 2 }], map), 2);
    assert.equal(servableMod.comboServable([{ menuItemId: A, quantity: 1 }], map), 5);
  });

  it('(e) a combo with no components at all is unconstrained', () => {
    // Misconfiguration, not a sold-out signal: min over an empty set is Infinity,
    // and darkening a combo nobody has filled in would be a lost sale.
    assert.equal(servableMod.comboServable([], new Map()), Infinity);
    assert.equal(servableMod.comboServable(undefined, new Map()), Infinity);
  });
});

describe('the v2 engine resolves combos from their components', () => {
  it('(f) a combo darkens when ONE component becomes unmakeable', async () => {
    // Legacy does not do this: it re-reads the component's isAvailable from the
    // database before its own bulkWrite, so it sees the pre-flip value.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const cookie = await dish(r._id, 'Cookie');
    const box = await comboOf(r._id, 'Coffee & Cookie', [espresso, cookie]);
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, false, 'the component itself');
    assert.equal(
      (await reload(box._id)).isAvailable, false,
      'a combo whose component cannot be made cannot be made',
    );
  });

  it('(g) the combo revives when the component comes back', async () => {
    // The other direction, which legacy also misses.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso', {
      isAvailable: false, unavailableReason: 'sold_out',
    });
    const cookie = await dish(r._id, 'Cookie');
    const box = await comboOf(r._id, 'Coffee & Cookie', [espresso, cookie], {
      isAvailable: false, unavailableReason: 'sold_out',
    });
    const ing = await beans(r._id, 0);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, 0.5, 'purchase');
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, true);
    const back = await reload(box._id);
    assert.equal(back.isAvailable, true, 'every part is makeable again, so the combo is too');
    assert.equal(back.unavailableReason ?? null, null);
  });

  it('(h) a sibling that is still dark keeps the combo dark', async () => {
    // The one case legacy gets right, because a sibling that did not move reads
    // correctly from the database. Do not regress it while fixing the others.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso', { isAvailable: false });
    const sandwich = await dish(r._id, 'Sandwich', { isAvailable: false });
    const box = await comboOf(r._id, 'Lunch', [espresso, sandwich], { isAvailable: false });
    const ing = await beans(r._id, 0);
    const bread = await ledger.createIngredient(r._id, { name: 'Bread', unit: 'kg', stock: 0 });
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
    await itemRule(r._id, sandwich._id, [{ ingredientId: bread._id, qty: 80, unit: 'g' }]);

    await move(r._id, ing._id, 0.5, 'purchase'); // coffee only
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, true);
    assert.equal((await reload(sandwich._id)).isAvailable, false, 'no bread');
    assert.equal(
      (await reload(box._id)).isAvailable, false,
      'one part back is not the whole combo back',
    );

    // …and once the bread lands, it does come back.
    await move(r._id, bread._id, 1, 'purchase');
    await flushEmits();
    assert.equal((await reload(box._id)).isAvailable, true);
  });

  it('(i) a manual combo is untouched when a component goes dark', async () => {
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const held = await comboOf(r._id, 'Chef keeps this on', [espresso], {
      availabilityMode: 'manual', manualUnavailableUntil: null,
    });
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, false);
    const combo = await reload(held._id);
    assert.equal(combo.isAvailable, true, 'a manual hold is the owner\'s decision');
    assert.equal(combo.unavailableReason ?? null, null);
  });

  it('(j) a manual combo is untouched when the component comes back', async () => {
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso', { isAvailable: false });
    const held = await comboOf(r._id, 'Off the menu today', [espresso], {
      isAvailable: false,
      unavailableReason: 'manual',
      availabilityMode: 'manual',
      manualUnavailableUntil: null,
    });
    const ing = await beans(r._id, 0);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, 0.5, 'purchase');
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, true);
    const combo = await reload(held._id);
    assert.equal(combo.isAvailable, false, 'a restock must not overrule the owner');
    assert.equal(combo.unavailableReason, 'manual');
  });

  it('(k) a component with no rule of its own never darkens the combo', async () => {
    // Nobody gave the cookie a recipe, so stock does not gate it — the combo must
    // resolve on the parts that ARE tracked. The combo starts stale-dark, so this
    // also pins that the combo pass runs even when no leaf flipped.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const cookie = await dish(r._id, 'Cookie'); // no rule at all
    const box = await comboOf(r._id, 'Coffee & Cookie', [espresso, cookie], {
      isAvailable: false, unavailableReason: 'sold_out',
    });
    const ing = await beans(r._id, 1);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018); // plenty left: the espresso does not flip
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, true, 'nothing flipped at the leaf');
    assert.equal(
      (await reload(box._id)).isAvailable, true,
      'an untracked component is not a constraint',
    );
  });

  it('(l) a component the owner switched off by hand still blocks the combo', async () => {
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const cookie = await dish(r._id, 'Cookie', {
      isAvailable: false, availabilityMode: 'manual', manualUnavailableUntil: null,
    });
    const box = await comboOf(r._id, 'Coffee & Cookie', [espresso, cookie], {
      isAvailable: true,
    });
    const ing = await beans(r._id, 1);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal(
      (await reload(box._id)).isAvailable, false,
      'the cookie is off the menu, so the combo cannot be assembled',
    );
  });

  it('(m) a combo holding a combo is re-judged, and terminates instead of recursing', async () => {
    // REWRITTEN. This used to assert the outer combo was left ON. That was the
    // documented "one level deep" limit — but only half of the engine observed it.
    // The two-round feedback below exists precisely for combo-in-combo, and the
    // candidate query reached only one step from the leaf, so the outer combo was
    // never a candidate: the leaf sold out, the leaf and the inner combo darkened,
    // and the outer stayed on sale with its only component dark. Orderable, and
    // nothing would have healed it. The candidate query now reaches one level up,
    // which is the same one level the judgement propagates — see (m2) for where the
    // limit now actually is.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const inner = await comboOf(r._id, 'Inner', [espresso]);
    const outer = await comboOf(r._id, 'Outer', [inner]);
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    const res = await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal(res.applied, 1, 'the stock write completed — no hang, no throw');
    assert.equal((await reload(inner._id)).isAvailable, false, 'one level deep resolves');
    assert.equal(
      (await reload(outer._id)).isAvailable, false,
      'and so does the combo holding it — selling it would sell a dish that is gone',
    );
  });

  it('(m2) three levels of combo stop at two, without recursing', async () => {
    // Where the limit actually is now, pinned so it cannot drift silently. The
    // candidate query reaches one level up from the combos it found, and the
    // judgement propagates one level; a combo holding a combo holding a combo is
    // outside both. Left alone is the honest outcome — the alternative is a
    // recursion that needs a cycle guard and a resolution order this engine has
    // never had.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const inner = await comboOf(r._id, 'Inner', [espresso]);
    const middle = await comboOf(r._id, 'Middle', [inner]);
    const outermost = await comboOf(r._id, 'Outermost', [middle]);
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    const res = await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal(res.applied, 1, 'the stock write completed — no hang, no throw');
    assert.equal((await reload(inner._id)).isAvailable, false);
    assert.equal((await reload(middle._id)).isAvailable, false, 'two levels resolve');
    assert.equal(
      (await reload(outermost._id)).isAvailable, true,
      'the third is out of scope in both halves, and stays that way',
    );
  });

  it('(m3) a self-referential combo terminates', async () => {
    // The reason the depth is two fixed rounds rather than a recursion. A combo
    // that lists itself, and an A-holds-B-holds-A pair, are both reachable through
    // the widened candidate query; neither may spin.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const a = await comboOf(r._id, 'A', [espresso]);
    const b = await comboOf(r._id, 'B', [a]);
    await MenuItem.updateOne({ _id: a._id }, {
      $set: { comboItems: [{ menuItemId: espresso._id, quantity: 1 }, { menuItemId: b._id, quantity: 1 }] },
    });
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    const res = await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal(res.applied, 1, 'the cycle terminated — no hang, no stack overflow');
    assert.equal((await reload(a._id)).isAvailable, false, 'the espresso is gone, so A is');
    assert.equal((await reload(b._id)).isAvailable, false, 'and B holds A');
  });

  it('(n) a combo flip is announced with reason "combo"', async () => {
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const box = await comboOf(r._id, 'Coffee & Cookie', [espresso]);
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    const events = availabilityEvents(r._id);
    assert.ok(events.length >= 1, 'the menu changed, so it must be announced');
    const changes = events[0].payload.changes;
    assert.deepEqual(
      [...changes].sort((a, b) => a.menuItemId.localeCompare(b.menuItemId)),
      [
        { menuItemId: String(espresso._id), reason: 'stock' },
        { menuItemId: String(box._id), reason: 'combo' },
      ].sort((a, b) => a.menuItemId.localeCompare(b.menuItemId)),
    );
  });

  it('(o) with auto-disable off the combo flip is computed but not persisted', async () => {
    const r = await cutOverOutlet({ autoDisable: false });
    const espresso = await dish(r._id, 'Espresso');
    const box = await comboOf(r._id, 'Coffee & Cookie', [espresso]);
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal((await reload(box._id)).isAvailable, true, 'the owner never opted in');
    assert.equal(availabilityEvents(r._id).length, 0);
  });

  it('(p) a combo that carries its OWN rule is judged on the rule AND the components', async () => {
    // Spec §236 says a combo resolves from its components; it also has a rule of its
    // own here, and the conservative reading is the minimum of the two. NOT because
    // a punch deducts both — it does not: orderScopes only reaches component item
    // scopes through `comboSelections`, which is the build-your-combo path and
    // carries no menuItemId of its own (order.controller.js rejects a line with
    // both). Selling a combo whose parts are gone is the failure to avoid.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const box = await comboOf(r._id, 'Coffee & Cake', [espresso]);
    const ing = await beans(r._id, 0.018);
    const cake = await ledger.createIngredient(r._id, { name: 'Cake', unit: 'kg', stock: 5 });
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
    await itemRule(r._id, box._id, [{ ingredientId: cake._id, qty: 100, unit: 'g' }]);

    // Plenty of cake, but the espresso runs out.
    await move(r._id, ing._id, -0.018);
    await flushEmits();
    assert.equal(
      (await reload(box._id)).isAvailable, false,
      'its own rule is satisfied, but a component is not',
    );

    // Espresso back, cake gone: the combo's own rule now blocks it.
    await move(r._id, ing._id, 0.5, 'purchase');
    await move(r._id, cake._id, -5);
    await flushEmits();
    assert.equal((await reload(box._id)).isAvailable, false, 'its own rule blocks it');

    // Both fine: back on the menu.
    await move(r._id, cake._id, 5, 'purchase');
    await flushEmits();
    assert.equal((await reload(box._id)).isAvailable, true);
  });

  it('(q) resolving many combos costs a constant number of queries', async () => {
    // Task 11 pinned the recompute at four queries whatever the blast radius. The
    // combo pass adds three, and only three: one MenuItem.find for the combos, one
    // more for the combos holding THOSE (see (m)/(m2) — without it the outer combo
    // is never a candidate and stays on sale over a dark component), and one
    // RecipeV2.find for their own item-scope rules. The last has to be a real
    // read — a combo with no rule and a combo whose rule nobody re-evaluated are
    // different answers, and only the database tells them apart (see (r)).
    //
    // The number is the cheap half of the property. The half that matters is that
    // neither grows, so the fixture doubles and it is measured again.
    const r = await cutOverOutlet();
    const ing = await beans(r._id, 0);
    const components = [];

    const grow = async (from, to) => {
      for (let i = from; i < to; i += 1) {
        const d = await dish(r._id, `Espresso ${i}`);
        await itemRule(r._id, d._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
        components.push(d);
      }
      for (let i = from; i < to; i += 1) {
        await comboOf(r._id, `Box ${i}`, [components[i], components[(i + 1) % to]]);
      }
    };

    const measure = async () => {
      const ruleFinds = mock.method(RecipeV2, 'find');
      const ingFinds = mock.method(IngredientV2, 'find');
      const menuFinds = mock.method(MenuItem, 'find');
      const res = await availability.recomputeAvailabilityV2(r._id, [String(ing._id)]);
      const queries = {
        rules: ruleFinds.mock.callCount(),
        ingredients: ingFinds.mock.callCount(),
        menu: menuFinds.mock.callCount(),
      };
      mock.restoreAll();
      return { queries, res };
    };

    await grow(0, 6);
    const six = await measure();
    assert.deepEqual(six.queries, { rules: 2, ingredients: 1, menu: 3 });
    assert.equal(six.res.changes.length, 12, 'six dishes and six combos all went dark');

    await grow(6, 12);
    const twelve = await measure();
    assert.deepEqual(
      twelve.queries, six.queries, 'twice the menu costs exactly the same queries',
    );
    assert.equal(
      twelve.res.changes.length, 12,
      'the six new dishes and six new combos — the first twelve are already dark',
    );
  });

  it('(r) a combo whose OWN rule is unmakeable is not revived by a component restock', async () => {
    // The combo has 0 g of cake. Restocking the espresso's beans says nothing about
    // that, and reading "the leaf pass has no answer for this combo" as "it has no
    // rule" put a combo with no cake in it back on the menu — orderable, and
    // self-healing only after a sale it should never have taken.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso', {
      isAvailable: false, unavailableReason: 'sold_out',
    });
    const box = await comboOf(r._id, 'Coffee & Cake', [espresso], {
      isAvailable: false, unavailableReason: 'sold_out',
    });
    const ing = await beans(r._id, 0);
    const cake = await ledger.createIngredient(r._id, { name: 'Cake', unit: 'kg', stock: 0 });
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
    await itemRule(r._id, box._id, [{ ingredientId: cake._id, qty: 100, unit: 'g' }]);

    await move(r._id, ing._id, 0.5, 'purchase'); // beans only; the cake tin is empty
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, true, 'the component is back');
    const still = await reload(box._id);
    assert.equal(still.isAvailable, false, 'zero cake is zero combos');
    assert.equal(still.unavailableReason, 'sold_out');
  });

  it('(s) a combo whose own rule moved is still gated by a component that is dark', async () => {
    // The mirror of (r), and the one the combos query used to miss entirely: keyed
    // only on `comboItems.menuItemId`, a combo whose OWN rule moved was not in the
    // result set at all, so the combo pass never ran for it and the leaf pass
    // published it on its own rule alone.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso', {
      isAvailable: false, unavailableReason: 'sold_out',
    });
    const box = await comboOf(r._id, 'Coffee & Cake', [espresso], {
      isAvailable: false, unavailableReason: 'sold_out',
    });
    const ing = await beans(r._id, 0);          // no beans, so the espresso stays dark
    const cake = await ledger.createIngredient(r._id, { name: 'Cake', unit: 'kg', stock: 0 });
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
    await itemRule(r._id, box._id, [{ ingredientId: cake._id, qty: 100, unit: 'g' }]);

    await move(r._id, cake._id, 5, 'purchase'); // only the combo's OWN ingredient moves
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, false, 'still no beans');
    assert.equal(
      (await reload(box._id)).isAvailable, false,
      'a combo is never its own rule alone',
    );

    // …and it does come back once the component does.
    await move(r._id, ing._id, 0.5, 'purchase');
    await flushEmits();
    assert.equal((await reload(box._id)).isAvailable, true);
  });

  it('(t) an outer combo sees the inner combo THIS pass darkened, not its old flag', async () => {
    // The unjudged-component fallback reads a published flag on the argument that
    // nothing in this pass changed it. True of a leaf; false of a component the
    // combo pass itself is about to flip. Without the feedback round the outer
    // combo is written back ON in the same bulkWrite that darkens the inner one.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const cookie = await dish(r._id, 'Cookie');
    const inner = await comboOf(r._id, 'Inner', [espresso]);
    // Stale-dark, so a wrong answer here is a visible write rather than a no-op.
    const outer = await comboOf(r._id, 'Outer', [inner, cookie], { isAvailable: false });
    const ing = await beans(r._id, 0.018);
    const sugar = await ledger.createIngredient(r._id, { name: 'Sugar', unit: 'kg', stock: 5 });
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
    await itemRule(r._id, cookie._id, [{ ingredientId: sugar._id, qty: 5, unit: 'g' }]);

    // Both ingredients in one movement, so the cookie's rule puts `outer` in range.
    await moveMany(r._id, [
      { ingredientId: ing._id, delta: -0.018 },
      { ingredientId: sugar._id, delta: -0.005 },
    ]);
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, false, 'the beans ran out');
    assert.equal((await reload(cookie._id)).isAvailable, true, 'plenty of sugar');
    assert.equal((await reload(inner._id)).isAvailable, false, 'so the inner combo is gone');
    assert.equal(
      (await reload(outer._id)).isAvailable, false,
      'and the combo holding it must not be switched on over its head',
    );
  });

  it('(u) a combo goes dark on its OWN rule alone, every component makeable', async () => {
    // One ingredient feeds both rules, so the leaf pass and the combo pass reach
    // opposite verdicts from the same movement: 25 g is an espresso and is not the
    // 500 g the combo's own rule wants. Only the `own` half of the fold can say no.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const box = await comboOf(r._id, 'Bottomless jug', [espresso]);
    const ing = await beans(r._id, 0.03);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
    await itemRule(r._id, box._id, [{ ingredientId: ing._id, qty: 500, unit: 'g' }]);

    await move(r._id, ing._id, -0.005); // 25 g left
    await flushEmits();

    assert.equal(
      (await reload(espresso._id)).isAvailable, true, 'still one espresso in the hopper',
    );
    assert.equal(
      (await reload(box._id)).isAvailable, false, 'but nowhere near a jug of it',
    );
  });

  it('(v) a combo carrying its own rule is decided once, not twice', async () => {
    // The leaf pass defers a combo to the combo pass. Deciding it in both puts the
    // same dish into `changes` and `affectedMenuItemIds` twice, and both go straight
    // out to the PWA, the dashboard and the KDS through the debounced emitter.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const box = await comboOf(r._id, 'Coffee & Cake', [espresso]);
    const ing = await beans(r._id, 1);
    const cake = await ledger.createIngredient(r._id, { name: 'Cake', unit: 'kg', stock: 0.05 });
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
    await itemRule(r._id, box._id, [{ ingredientId: cake._id, qty: 100, unit: 'g' }]);

    // 50 g of cake against a 100 g rule: the combo's own rule blocks it.
    const res = await availability.recomputeAvailabilityV2(r._id, [String(cake._id)]);

    const forBox = res.changes.filter((c) => c.menuItemId === String(box._id));
    assert.equal(forBox.length, 1, 'one dish, one decision');
    assert.equal(forBox[0].isAvailable, false);
    assert.equal(forBox[0].reason, 'combo', 'a combo did not run out of stock — its rule did');
    assert.equal(
      res.affectedMenuItemIds.length, new Set(res.affectedMenuItemIds).size,
      'no menu item announced twice',
    );
    assert.equal((await reload(box._id)).isAvailable, false);
  });
});
