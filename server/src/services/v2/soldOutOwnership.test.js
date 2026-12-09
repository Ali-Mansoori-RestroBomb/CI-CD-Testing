import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, MenuItem, Ingredient, Recipe, StockLog, cronSvc, menuCtl, router, mutator;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'soldOutOwnerTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  Ingredient = (await import('../../models/Ingredient.js')).default;
  Recipe = (await import('../../models/Recipe.js')).default;
  StockLog = (await import('../../models/StockLog.js')).default;
  cronSvc = await import('../cron.service.js');
  menuCtl = await import('../../controllers/menu.controller.js');
  router = await import('./stockRouter.js');
  mutator = await import('../stockMutator.service.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    Restaurant.deleteMany({}), MenuItem.deleteMany({}),
    Ingredient.deleteMany({}), Recipe.deleteMany({}), StockLog.deleteMany({}),
  ]);
  router.__clearFlagCache();
});

function ownerFixture() {
  return {
    name: 'Owner',
    email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999',
    passwordHash: 'x',
  };
}

async function outlet(name, flags) {
  return Restaurant.create({ name, owner: ownerFixture(), ...(flags ? { flags } : {}) });
}

/**
 * The shape that is actually on disk for most outlets: a Restaurant document
 * with NO `flags` key, written before flags.inventoryV2 existed.
 *
 * It has to go through the raw driver. `flags.inventoryV2` carries
 * `default: false` (models/Restaurant.js), so anything created through Mongoose
 * — including outlet('Legacy') above — is stored with an explicit
 * `flags: { inventoryV2: false }` and is byte-identical to test (e). Without
 * this fixture the majority prod shape has no coverage at all.
 */
async function preFlagOutlet(name) {
  const _id = new mongoose.Types.ObjectId();
  await mongoose.connection.collection('restaurants').insertOne({
    _id,
    name,
    owner: ownerFixture(),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return { _id };
}

/** Drive resetAllStock directly — it is a controller, not a service. */
async function callResetAllStock(restaurantId) {
  const id = String(restaurantId);
  const captured = {};
  const res = {
    json(body) {
      captured.body = body;
      return res;
    },
  };
  await menuCtl.resetAllStock(
    { params: { restaurantId: id }, user: { restaurantId: id } },
    res,
    (err) => {
      throw err;
    }
  );
  return captured.body;
}

/** A stock-tracked dish that sold out during yesterday's service. */
async function soldOutDish(restaurantId, name, overrides = {}) {
  return MenuItem.create({
    restaurantId,
    name,
    price: 100,
    category: 'Mains',
    stockTrackingEnabled: true,
    dailyStock: 10,
    stockRemaining: 0,
    isAvailable: false,
    unavailableReason: 'sold_out',
    ...overrides,
  });
}

const reload = (id) => MenuItem.findById(id).lean();

/**
 * An outlet with the auto-disable switch ON — the shape the cutover CLI recommends
 * (Precondition 3), and the only shape in which the legacy availability writer
 * actually persists anything. With it off, legacy runs in shadow and the second-writer
 * bug is invisible; with it on, both writers are live on one field.
 */
async function autoDisableOutlet(name, flags) {
  return Restaurant.create({
    name,
    owner: ownerFixture(),
    ...(flags ? { flags } : {}),
    settings: { inventory: { autoDisableOnZeroStock: true } },
  });
}

/**
 * A dish the LEGACY engine can still make — a legacy Recipe over a legacy Ingredient.
 * A migrated outlet keeps both: migrate-inventory-v2.js copies into recipes_v2 and
 * ingredients_v2 and deletes nothing, so every legacy inbound write path still finds
 * a full legacy picture to recompute from.
 */
async function legacyRecipeDish(restaurantId, { stock, isAvailable, unavailableReason = null }) {
  const ing = await Ingredient.create({
    restaurantId, name: 'Batter', unit: 'kg', currentStock: stock, isActive: true,
  });
  const dish = await MenuItem.create({
    restaurantId,
    name: 'Dosa',
    price: 60,
    category: 'Mains',
    isAvailable,
    unavailableReason,
    availabilityMode: 'auto',
  });
  await Recipe.create({
    restaurantId,
    menuItemId: dish._id,
    ingredients: [{ ingredientId: ing._id, quantity: 0.1, unit: 'kg' }],
  });
  return { ing, dish };
}

// These are BEHAVIOURAL: they seed real documents, run the real reset body and
// read the documents back. Nothing here asserts on file contents — a source
// assertion survives a guard-polarity flip, and this task exists precisely
// because of a polarity problem (no restaurant filter at all).
//
// The plan's (a) and (b) — asserting isInventoryV2 answers the flag — are
// dropped: stockRouter.test.js (a)/(b)/(e) already pin that seam by routing
// real deductions through it, so repeating the flag read here adds nothing.
describe('sold-out has exactly one owner per outlet', () => {
  it('(c) the midnight reset leaves a v2 outlet alone', async () => {
    // The real two-owners bug, and Task 6's guard does NOT cover it: that guard
    // is on the punch path, this is a cron. The migration never clears
    // stockTrackingEnabled and the menu editor still sets it, so a cut-over
    // outlet can carry tracked dishes indefinitely.
    const legacy = await outlet('Legacy');
    const v2 = await outlet('Cut over', { inventoryV2: true });
    await soldOutDish(legacy._id, 'Legacy Dosa');
    const v2Dish = await soldOutDish(v2._id, 'V2 Dosa');

    await cronSvc.resetDailyStock();

    const after = await reload(v2Dish._id);
    assert.equal(
      after.isAvailable,
      false,
      'v2 outlet: isAvailable is not the cron\'s to decide. What this test asserts is only that the cron stands down — the rule engine now owns the field (services/v2/recomputeAvailability.js) and re-derives it on every ledger movement, but it fires on stock movements, not on a clock, so nothing should have moved this dish here.'
    );
    assert.equal(after.unavailableReason, 'sold_out');
    assert.equal(after.stockRemaining, 0, 'v2 outlet: the legacy counter is not the cron\'s to refill');
  });

  it('(d) the midnight reset still revives a legacy outlet, or dishes strand sold out forever', async () => {
    // The other half. Whatever excludes v2 outlets must not exclude legacy ones,
    // and it must still restore BOTH halves — the counter and the flag.
    const legacy = await outlet('Legacy');
    const v2 = await outlet('Cut over', { inventoryV2: true });
    const legacyDish = await soldOutDish(legacy._id, 'Legacy Dosa');
    await soldOutDish(v2._id, 'V2 Dosa');

    await cronSvc.resetDailyStock();

    const after = await reload(legacyDish._id);
    assert.equal(after.isAvailable, true, 'legacy outlet: without this the dish never comes back');
    assert.equal(after.stockRemaining, 10, 'legacy outlet: the counter must refill from dailyStock');
    assert.equal(after.unavailableReason ?? null, null);
  });

  it('(e) an outlet that set the flag explicitly false is still legacy', async () => {
    const off = await outlet('Flag off', { inventoryV2: false });
    const dish = await soldOutDish(off._id, 'Dosa');

    await cronSvc.resetDailyStock();

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, true);
    assert.equal(after.stockRemaining, 10);
  });

  it('(f) the reset still ignores dishes with no daily stock set', async () => {
    // Pre-existing behaviour of the query being rewritten: a tracked dish with
    // dailyStock 0 is not on the counter, so the cron must not force it back
    // available over an owner's manual decision.
    const legacy = await outlet('Legacy');
    const dish = await soldOutDish(legacy._id, 'Off-menu today', {
      dailyStock: 0,
      unavailableReason: 'manual',
    });

    await cronSvc.resetDailyStock();

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, false);
    assert.equal(after.unavailableReason, 'manual');
  });

  it('(g) the reset works when no outlet has cut over yet', async () => {
    // The exclusion list is empty on every outlet today; an empty list must not
    // turn into a filter that matches nothing.
    const legacy = await outlet('Legacy');
    const dish = await soldOutDish(legacy._id, 'Dosa');

    await cronSvc.resetDailyStock();

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, true);
    assert.equal(after.stockRemaining, 10);
  });

  it('(h) an outlet whose document predates the flag is still legacy', async () => {
    // The prod shape, and the one that matters most: a Restaurant with no
    // `flags` key at all. Test (e) cannot stand in for it — the schema default
    // makes an explicitly-false outlet and a Mongoose-created one identical on
    // disk. The probe must ask for `true`, not "not false": read the missing
    // field as v2 and every outlet that has never had the flag written — which
    // is all of them — is excluded from the reset, stranding its sold-out
    // dishes dark forever. That is the exact failure this exclusion exists to
    // prevent, inflicted on the outlets it was supposed to leave alone.
    const old = await preFlagOutlet('Pre-flag legacy');
    const dish = await soldOutDish(old._id, 'Dosa');

    await cronSvc.resetDailyStock();

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, true, 'a document with no flags key is legacy, not v2');
    assert.equal(after.stockRemaining, 10);
  });

  it('(i) the reset ignores a dish that is not stock-tracked', async () => {
    // stockTrackingEnabled, dailyStock and stockRemaining are three independent
    // entries in updateItem's allow-list (menu.controller.js), so turning
    // tracking off leaves a non-zero dailyStock behind and this combination is
    // reachable. Such a dish is not on the counter at all — nothing decrements
    // it, so nothing should revive it — and force-setting it available would
    // overwrite an owner's manual decision every midnight.
    const legacy = await outlet('Legacy');
    const dish = await soldOutDish(legacy._id, 'Tracking off', {
      stockTrackingEnabled: false,
      stockRemaining: 3,
      unavailableReason: 'manual',
    });

    await cronSvc.resetDailyStock();

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, false, 'an untracked dish is not the cron\'s to revive');
    assert.equal(after.stockRemaining, 3);
    assert.equal(after.unavailableReason, 'manual');
  });

  it('(j) the manual "reset all stock" endpoint is a no-op on a v2 outlet', async () => {
    // Same $set as the cron, so the same exclusion, and per outlet it reaches
    // further: no dailyStock filter. It has no caller in the monorepo today,
    // which is the only thing keeping it off a cut-over outlet — and Slice 5
    // reworks the menu screens and could give it a button.
    const v2 = await outlet('Cut over', { inventoryV2: true });
    const dish = await soldOutDish(v2._id, 'V2 Dosa');

    const body = await callResetAllStock(v2._id);

    assert.equal(body.modifiedCount, 0);
    assert.equal(body.skipped, true, 'the caller must be able to see it did nothing');
    const after = await reload(dish._id);
    assert.equal(after.isAvailable, false);
    assert.equal(after.unavailableReason, 'sold_out');
    assert.equal(after.stockRemaining, 0);
  });

  it('(k) the manual "reset all stock" endpoint still resets a legacy outlet', async () => {
    // The other half again: the guard must not disarm the endpoint for the
    // outlets it is actually for.
    const legacy = await outlet('Legacy');
    const dish = await soldOutDish(legacy._id, 'Dosa');

    const body = await callResetAllStock(legacy._id);

    assert.equal(body.modifiedCount, 1);
    assert.equal(body.skipped, undefined);
    const after = await reload(dish._id);
    assert.equal(after.isAvailable, true);
    assert.equal(after.stockRemaining, 10);
    assert.equal(after.unavailableReason ?? null, null);
  });

  // ── The third writer: legacy recomputeAvailability ────────────────────────
  //
  // The cron and the manual reset were only two of legacy's routes to this field.
  // `recomputeAvailability` in stockMutator.service.js is the third, and every legacy
  // inbound write path still reaches it: PO receive, quick purchase, the daily
  // register, a stock take, a waste entry, an expense with stock lines, and the
  // brain's internal write-back all call `updateIngredientStock`, which calls it
  // unconditionally. It sits behind the SAME two auto-disable switches as the v2
  // writer, so on an outlet configured the way the cutover CLI recommends both were
  // live on one field. These drive the real mutator against real documents.

  it('(l) a legacy waste entry does not put a v2 dish back on the menu', async () => {
    // The direction that sells food the kitchen cannot make. v2 has darkened the
    // dish; legacy still sees 5 kg of batter, because the migration copied rather
    // than moved. One gram of waste is enough to make legacy recompute — and its
    // answer, 49 portions, disagrees with the engine that owns the flag.
    const v2 = await autoDisableOutlet('Cut over', { inventoryV2: true });
    const { ing, dish } = await legacyRecipeDish(v2._id, {
      stock: 5, isAvailable: false, unavailableReason: 'sold_out',
    });

    const result = await mutator.updateIngredientStock(
      v2._id, [{ ingredientId: ing._id, delta: -0.001 }], { source: 'waste_log' },
    );

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, false, 'legacy must not revive a dish the rule engine sold out');
    assert.equal(after.unavailableReason, 'sold_out');
    assert.deepEqual(result.affectedMenuItemIds, [], 'and must announce nothing, or the PWA renders legacy\'s answer');
  });

  it('(m) a legacy stock take does not darken a dish the v2 engine can still make', async () => {
    // The other direction: a lost sale rather than an oversell, and just as much a
    // second owner. Counting the legacy ingredient down to zero says nothing about
    // what ingredients_v2 holds.
    const v2 = await autoDisableOutlet('Cut over', { inventoryV2: true });
    const { ing, dish } = await legacyRecipeDish(v2._id, { stock: 5, isAvailable: true });

    const result = await mutator.updateIngredientStock(
      v2._id, [{ ingredientId: ing._id, set: 0 }], { source: 'stock_take' },
    );

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, true, 'legacy must not sell out a dish the rule engine says is makeable');
    assert.deepEqual(result.affectedMenuItemIds, []);
  });

  it('(n) the legacy stock write itself still happens on a v2 outlet', async () => {
    // Only availability is withheld. Legacy Ingredient.currentStock and its StockLog
    // are still what the legacy inventory screens read and write, and those screens
    // are Slice 3/4 — breaking them here would break the outlet, not protect it.
    const v2 = await autoDisableOutlet('Cut over', { inventoryV2: true });
    const { ing } = await legacyRecipeDish(v2._id, { stock: 5, isAvailable: true });

    await mutator.updateIngredientStock(
      v2._id, [{ ingredientId: ing._id, delta: -0.001 }], { source: 'waste_log' },
    );

    const fresh = await Ingredient.findById(ing._id).lean();
    assert.equal(fresh.currentStock, 4.999, 'the legacy stock number still moves');
    const logs = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(logs.length, 1, 'and the legacy ledger row is still written');
    assert.equal(logs[0].type, 'waste');
  });

  it('(o) the same waste entry still revives the dish on a legacy outlet', async () => {
    // The other half, and the polarity check the guard needs: a legacy outlet's
    // availability is still legacy's to decide, and the return contract callers key
    // off — { affectedMenuItemIds, changes } — must still be populated for it.
    const legacy = await autoDisableOutlet('Legacy');
    const { ing, dish } = await legacyRecipeDish(legacy._id, {
      stock: 5, isAvailable: false, unavailableReason: 'sold_out',
    });

    const result = await mutator.updateIngredientStock(
      legacy._id, [{ ingredientId: ing._id, delta: -0.001 }], { source: 'waste_log' },
    );

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, true, 'legacy outlet: this is still how a restocked dish comes back');
    assert.deepEqual(result.affectedMenuItemIds, [String(dish._id)]);
    assert.deepEqual(result.changes, [
      { menuItemId: String(dish._id), isAvailable: true, reason: 'stock' },
    ]);
  });

  it('(p) the same stock take still darkens the dish on a legacy outlet', async () => {
    const legacy = await autoDisableOutlet('Legacy');
    const { ing, dish } = await legacyRecipeDish(legacy._id, { stock: 5, isAvailable: true });

    const result = await mutator.updateIngredientStock(
      legacy._id, [{ ingredientId: ing._id, set: 0 }], { source: 'stock_take' },
    );

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, false, 'legacy outlet: emptying the store still sells the dish out');
    assert.deepEqual(result.affectedMenuItemIds, [String(dish._id)]);
  });

  it('(q) turning auto-disable on sweeps the v2 rules, not the legacy ones', async () => {
    // The transition the guard would otherwise silently break. applyAutoAvailability is
    // the turn-ON twin of the switch the v2 writer gates its writes behind, so on a
    // cut-over outlet it has to ask the v2 rules. Legacy holds 5 kg of batter and would
    // put this dish on sale; ingredients_v2 holds none, and that is the answer that
    // counts.
    const v2 = await autoDisableOutlet('Cut over', { inventoryV2: true });
    const { dish } = await legacyRecipeDish(v2._id, {
      stock: 5, isAvailable: true, unavailableReason: null,
    });
    const IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
    const RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
    const v2Ing = await IngredientV2.create({
      restaurantId: v2._id, name: 'Batter', unit: 'kg', stock: 0,
    });
    await RecipeV2.create({
      restaurantId: v2._id,
      scope: 'item',
      match: String(dish._id),
      lines: [{ ingredientId: v2Ing._id, qty: 0.1, unit: 'kg' }],
    });

    await mutator.applyAutoAvailability(v2._id);

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, false, 'the v2 rules say there is no batter, and they own the flag');
    assert.equal(after.unavailableReason, 'sold_out');
  });
});
