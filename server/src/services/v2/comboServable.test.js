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

  it('(m) a combo inside a combo terminates instead of recursing', async () => {
    // One level deep, as legacy. The inner combo resolves from its own component;
    // the outer one is NOT expanded through it — it would need a cycle guard and a
    // resolution order, and neither engine has ever had them.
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
      (await reload(outer._id)).isAvailable, true,
      'the second level is out of scope and must be left alone, not recursed into',
    );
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
    // orderScopes resolves a combo line into the combo's own item scope PLUS each
    // selected component's, so both are consumed on a punch and both must gate it.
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
    // combo pass gets exactly one more — never one per combo or per component.
    const r = await cutOverOutlet();
    const ing = await beans(r._id, 0);
    const components = [];
    for (let i = 0; i < 6; i += 1) {
      const d = await dish(r._id, `Espresso ${i}`);
      await itemRule(r._id, d._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
      components.push(d);
    }
    for (let i = 0; i < 6; i += 1) {
      await comboOf(r._id, `Box ${i}`, [components[i], components[(i + 1) % 6]]);
    }

    const ruleFinds = mock.method(RecipeV2, 'find');
    const ingFinds = mock.method(IngredientV2, 'find');
    const menuFinds = mock.method(MenuItem, 'find');

    const res = await availability.recomputeAvailabilityV2(r._id, [String(ing._id)]);

    assert.equal(ruleFinds.mock.callCount(), 1, 'rules in one query');
    assert.equal(ingFinds.mock.callCount(), 1, 'ingredients in one query');
    assert.equal(menuFinds.mock.callCount(), 2, 'dishes in one query, combos in one more');
    mock.restoreAll();

    assert.equal(res.changes.length, 12, 'six dishes and six combos all went dark');
  });
});
