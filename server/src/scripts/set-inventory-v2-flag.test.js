import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, MenuItem, IngredientV2, RecipeV2, StockLogV2, mod, ledger, flag, io;
let Ingredient, Recipe;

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
  await mongoose.connect(mongod.getUri(), { dbName: 'setFlagTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  MenuItem = (await import('../models/MenuItem.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../models/v2/Recipe.js')).default;
  StockLogV2 = (await import('../models/v2/StockLog.js')).default;
  Ingredient = (await import('../models/Ingredient.js')).default;
  Recipe = (await import('../models/Recipe.js')).default;
  ledger = await import('../services/v2/stockLedger.service.js');
  flag = await import('../services/v2/inventoryFlag.js');
  mod = await import('./set-inventory-v2-flag.js');
  io = await import('../sockets/io.js');
  io.setIO(fakeIo);
});

after(async () => {
  io.setIO(null);
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  emitted.length = 0;
  flag.__clearFlagCache();
  await Promise.all([
    Restaurant.deleteMany({}), MenuItem.deleteMany({}),
    IngredientV2.deleteMany({}), RecipeV2.deleteMany({}), StockLogV2.deleteMany({}),
    Ingredient.deleteMany({}), Recipe.deleteMany({}),
  ]);
});

/** The emit is debounced 500ms inside emitAvailabilityChange; let it flush. */
const flushEmits = () => new Promise((r) => setTimeout(r, 700));

function ownerFixture() {
  return {
    name: 'Owner', email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999', passwordHash: 'x',
  };
}

describe('setInventoryV2Flag', () => {
  it('(a) turns the flag on and reports the previous value', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture() });
    const res = await mod.setInventoryV2Flag(r._id, true);
    assert.equal(res.enabled, true);
    assert.equal(res.previous, false);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.flags.inventoryV2, true);
  });

  it('(a2) lists migrated recipe lines whose unit would be miscounted', async () => {
    const r = await Restaurant.create({ name: 'Luscious', owner: ownerFixture() });
    const bun = await IngredientV2.create({ restaurantId: r._id, name: 'Bun', unit: 'piece', stock: 0 });
    const milk = await IngredientV2.create({ restaurantId: r._id, name: 'Milk', unit: 'litre', stock: 0 });
    // Written straight to the collection, as the migration does — saveRecipe would refuse it.
    await RecipeV2.collection.insertOne({ restaurantId: r._id, scope: 'item', match: 'dish1', lines: [
      { ingredientId: bun._id, qty: 500, unit: 'g' },
      { ingredientId: milk._id, qty: 200, unit: 'ml' },
    ] });
    const res = await mod.setInventoryV2Flag(r._id, true);
    assert.equal(res.enabled, true);
    assert.deepEqual(res.unitMismatches, [{ scope: 'item', match: 'dish1', ingredient: 'Bun', lineUnit: 'g', stockUnit: 'piece' }]);
    const clean = await mod.setInventoryV2Flag(r._id, false);
    assert.deepEqual(clean.unitMismatches, []);
  });

  it('(b) turns it off again', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture(), flags: { inventoryV2: true } });
    const res = await mod.setInventoryV2Flag(r._id, false);
    assert.equal(res.enabled, false);
    assert.equal(res.previous, true);
    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.flags.inventoryV2, false);
  });

  it('(c) throws on an unknown restaurant rather than silently doing nothing', async () => {
    await assert.rejects(
      mod.setInventoryV2Flag(new mongoose.Types.ObjectId(), true),
      /not found/i,
    );
  });
});

/**
 * Cutover precondition 2. An outlet carrying a dish left dark by its last legacy
 * service keeps it dark forever once the flag is on: the midnight cron that used
 * to revive it now skips v2 outlets, and the v2 engine only re-evaluates a dish
 * when one of its ingredients moves — which, for a dish nobody can order, never
 * happens. Clearing has to be part of the same operation that sets the flag.
 */
describe('cutover clears stale sold-out marks', () => {
  const dish = (restaurantId, name, extra) => MenuItem.create({
    restaurantId, name, price: 100, category: 'Mains', ...extra,
  });
  const reload = (id) => MenuItem.findById(id).lean();

  it('(d) turning the flag on revives a dish stranded by the legacy counter', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture() });
    const stranded = await dish(r._id, 'Yesterday\'s Dosa', {
      isAvailable: false, unavailableReason: 'sold_out',
    });

    const res = await mod.setInventoryV2Flag(r._id, true);

    const after = await reload(stranded._id);
    assert.equal(after.isAvailable, true, 'without this the dish never comes back');
    assert.equal(after.unavailableReason ?? null, null);
    assert.equal(res.clearedSoldOut, 1, 'the operator must be able to see what it touched');
  });

  it('(e) it leaves an owner\'s manual unavailability alone', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture() });
    const byReason = await dish(r._id, 'Off today', {
      isAvailable: false, unavailableReason: 'manual',
    });
    const byMode = await dish(r._id, 'Held by the chef', {
      isAvailable: false, unavailableReason: 'sold_out', availabilityMode: 'manual',
    });

    const res = await mod.setInventoryV2Flag(r._id, true);

    const a = await reload(byReason._id);
    assert.equal(a.isAvailable, false, 'a manual reason is the owner\'s, not the counter\'s');
    assert.equal(a.unavailableReason, 'manual');
    const b = await reload(byMode._id);
    assert.equal(b.isAvailable, false, 'availabilityMode manual is an owner decision too');
    assert.equal(res.clearedSoldOut, 0);
  });

  it('(f) it does not reach into another outlet\'s menu', async () => {
    const mine = await Restaurant.create({ name: 'Mine', owner: ownerFixture() });
    const theirs = await Restaurant.create({ name: 'Theirs', owner: ownerFixture() });
    const other = await dish(theirs._id, 'Their Dosa', {
      isAvailable: false, unavailableReason: 'sold_out',
    });

    await mod.setInventoryV2Flag(mine._id, true);

    assert.equal((await reload(other._id)).isAvailable, false);
  });

  it('(g) turning the flag OFF clears the marks the engine it is leaving made', async () => {
    // REWRITTEN. This test used to assert the opposite — "turning the flag OFF
    // clears nothing" — on the reasoning that legacy's midnight cron takes the
    // field back and reviving anything on the way out would be an unasked-for menu
    // change. The premise is false for the outlet shape that matters: the cron only
    // refills dishes carrying `stockTrackingEnabled` and a `dailyStock`, and a
    // recipe-driven outlet has neither, so this dish had no owner at all after a
    // rollback and stayed dark forever. Spec §10 offers "reversible by flag" as the
    // mitigation for a bad migration, which made the old assertion a defect written
    // down as a guarantee. The symmetric behaviour is pinned in full by the
    // "rolling the flag back is a rollback" suite below; this keeps the case at the
    // point where the two directions are compared.
    const r = await Restaurant.create({
      name: 'Rollback', owner: ownerFixture(), flags: { inventoryV2: true },
    });
    const stranded = await dish(r._id, 'Dosa', {
      isAvailable: false, unavailableReason: 'sold_out',
    });

    const res = await mod.setInventoryV2Flag(r._id, false);

    assert.equal((await reload(stranded._id)).isAvailable, true, 'nothing else would ever revive it');
    assert.equal(res.clearedSoldOut, 1);
  });

  it('(h) the sweep announces itself, or every open screen keeps the old menu', async () => {
    // A PWA, KDS or dashboard that is already open renders pre-cutover
    // availability until something tells it otherwise, and after cutover nothing
    // else will: the incremental recompute only fires when an ingredient moves.
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture() });
    const stranded = await dish(r._id, 'Dosa', {
      isAvailable: false, unavailableReason: 'sold_out',
    });

    await mod.setInventoryV2Flag(r._id, true);
    await flushEmits();

    const events = emitted.filter(
      (e) => e.event === 'menu:availability_changed' && e.payload?.restaurantId === String(r._id),
    );
    assert.ok(events.some((e) => e.room === `restaurant:${r._id}` && !e.namespace), 'staff room');
    assert.ok(
      events.some((e) => e.namespace === '/customer' && e.room === `menu:${r._id}`),
      'customer menu room',
    );
    assert.deepEqual(
      events[0].payload.changes.map((c) => c.menuItemId),
      [String(stranded._id)],
    );
  });
});

/**
 * Cutover precondition 3: sold-out must still have a mechanism afterwards.
 *
 * Legacy runs two, and only one of them was ever behind autoDisableOnZeroStock.
 * Tasks 6 and 9 stand the ungated one (the per-dish stockTrackingEnabled counter)
 * down for v2 outlets, so on the DEFAULT outlet shape — no settings.inventory, no
 * flags.unifiedInventory — cutover removes sold-out rather than re-homing it.
 */
describe('cutover refuses to remove sold-out by accident', () => {
  const dish = (restaurantId, name, extra) => MenuItem.create({
    restaurantId, name, price: 100, category: 'Mains', ...extra,
  });
  const reload = (id) => MenuItem.findById(id).lean();

  /** The shape most outlets are in: no inventory settings at all. */
  const defaultOutlet = () => Restaurant.create({ name: 'Default', owner: ownerFixture() });

  it('(i) it refuses when the per-dish counter is the outlet\'s only sold-out mechanism', async () => {
    const r = await defaultOutlet();
    const tracked = await dish(r._id, 'Dosa', {
      stockTrackingEnabled: true, dailyStock: 10, stockRemaining: 0,
      isAvailable: false, unavailableReason: 'sold_out',
    });

    const res = await mod.setInventoryV2Flag(r._id, true);

    assert.equal(res.refused, true);
    assert.equal(res.enabled, false);
    assert.match(res.reason, /auto-disable/i, 'the message must name the choice');
    assert.match(res.reason, /--accept-no-sold-out/);

    const fresh = await Restaurant.findById(r._id).lean();
    assert.equal(fresh.flags?.inventoryV2 ?? false, false, 'a refusal must not half-cut-over');
    assert.equal(
      (await reload(tracked._id)).isAvailable, false,
      'and must not have swept the menu on the way to refusing',
    );
  });

  it('(j) --accept-no-sold-out lets the operator choose it on purpose', async () => {
    const r = await defaultOutlet();
    await dish(r._id, 'Dosa', { stockTrackingEnabled: true, dailyStock: 10 });

    const res = await mod.setInventoryV2Flag(r._id, true, { acceptNoSoldOut: true });

    assert.equal(res.refused, undefined);
    assert.equal(res.enabled, true);
    assert.equal((await Restaurant.findById(r._id).lean()).flags.inventoryV2, true);
  });

  it('(k) an outlet with auto-disable on cuts over without being asked', async () => {
    // The rule engine replaces the counter here, so nothing is lost.
    const r = await Restaurant.create({
      name: 'Opted in', owner: ownerFixture(),
      settings: { inventory: { autoDisableOnZeroStock: true } },
    });
    await dish(r._id, 'Dosa', { stockTrackingEnabled: true, dailyStock: 10 });

    const res = await mod.setInventoryV2Flag(r._id, true);

    assert.equal(res.refused, undefined);
    assert.equal(res.enabled, true);
  });

  it('(l) flags.unifiedInventory counts as auto-disable, as it does everywhere else', async () => {
    const r = await Restaurant.create({
      name: 'Unified', owner: ownerFixture(), flags: { unifiedInventory: true },
    });
    await dish(r._id, 'Dosa', { stockTrackingEnabled: true, dailyStock: 10 });

    assert.equal((await mod.setInventoryV2Flag(r._id, true)).enabled, true);
  });

  it('(m) an outlet with no tracked dishes has nothing to lose and is not blocked', async () => {
    // Most outlets never turned the per-dish counter on. Refusing them would be a
    // gate on a mechanism they do not have.
    const r = await defaultOutlet();
    await dish(r._id, 'Dosa');

    const res = await mod.setInventoryV2Flag(r._id, true);

    assert.equal(res.refused, undefined);
    assert.equal(res.enabled, true);
  });

  it('(n) turning the flag OFF is never blocked', async () => {
    const r = await Restaurant.create({
      name: 'Rollback', owner: ownerFixture(), flags: { inventoryV2: true },
    });
    await dish(r._id, 'Dosa', { stockTrackingEnabled: true, dailyStock: 10 });

    const res = await mod.setInventoryV2Flag(r._id, false);

    assert.equal(res.refused, undefined);
    assert.equal(res.enabled, false);
  });
});

/**
 * Cutover must clear stale marks AND re-derive them. Clearing alone puts a dish
 * whose ingredients are genuinely at zero back on sale and leaves it there: the
 * incremental recompute only fires when an ingredient moves, and nothing moves
 * for a dish nobody can order. Legacy pairs its turn-on with the same full sweep
 * (applyAutoAvailability).
 */
describe('cutover re-derives the menu it just cleared', () => {
  const reload = (id) => MenuItem.findById(id).lean();

  async function outletWithRules() {
    const r = await Restaurant.create({
      name: 'Sip & Kush', owner: ownerFixture(),
      settings: { inventory: { autoDisableOnZeroStock: true } },
    });
    // Through the ledger, so `stock === Σ(StockLog.quantity)` holds from the first
    // second — seeding stock directly is the defect createIngredient exists to stop.
    const empty = await ledger.createIngredient(r._id, { name: 'Beans', unit: 'kg', stock: 0 });
    const stocked = await ledger.createIngredient(r._id, { name: 'Milk', unit: 'litre', stock: 5 });
    return { r, empty, stocked };
  }

  const rule = (restaurantId, menuItemId, lines) => RecipeV2.create({
    restaurantId, scope: 'item', match: String(menuItemId), lines,
  });

  it('(o) a dish that really is out goes straight back dark', async () => {
    const { r, empty } = await outletWithRules();
    const out = await MenuItem.create({
      restaurantId: r._id, name: 'Espresso', price: 100, category: 'Coffee',
      isAvailable: false, unavailableReason: 'sold_out',
    });
    await rule(r._id, out._id, [{ ingredientId: empty._id, qty: 18, unit: 'g' }]);

    const res = await mod.setInventoryV2Flag(r._id, true);

    assert.equal(res.clearedSoldOut, 1, 'the sweep still runs');
    const after = await reload(out._id);
    assert.equal(after.isAvailable, false, 'there are no beans — it must not stay on sale');
    assert.equal(after.unavailableReason, 'sold_out');
    assert.equal(res.recomputed, 1, 'the operator must be able to see the re-derivation ran');
  });

  it('(p) a dish that was stale stays revived', async () => {
    const { r, stocked } = await outletWithRules();
    const stale = await MenuItem.create({
      restaurantId: r._id, name: 'Latte', price: 100, category: 'Coffee',
      isAvailable: false, unavailableReason: 'sold_out',
    });
    await rule(r._id, stale._id, [{ ingredientId: stocked._id, qty: 150, unit: 'ml' }]);

    const res = await mod.setInventoryV2Flag(r._id, true);

    const after = await reload(stale._id);
    assert.equal(after.isAvailable, true, 'there is milk — yesterday\'s mark was stale');
    assert.equal(after.unavailableReason ?? null, null);
    assert.equal(res.recomputed, 0, 'nothing flipped back, so nothing to report');
  });

  it('(q) the re-derivation runs even though the flag was false moments earlier', async () => {
    // recomputeAvailabilityV2 refuses to touch a menu it believes legacy owns, and
    // that answer is memoised for 30s. Reading the flag before setting it — as any
    // caller in the same process just did — poisons the cache, and clearing it
    // after the sweep instead of before would make this whole step a silent no-op.
    const { r, empty } = await outletWithRules();
    const out = await MenuItem.create({
      restaurantId: r._id, name: 'Espresso', price: 100, category: 'Coffee',
      isAvailable: false, unavailableReason: 'sold_out',
    });
    await rule(r._id, out._id, [{ ingredientId: empty._id, qty: 18, unit: 'g' }]);

    assert.equal(await flag.isInventoryV2(r._id), false, 'warm the cache with the pre-cutover answer');

    await mod.setInventoryV2Flag(r._id, true);

    assert.equal((await reload(out._id)).isAvailable, false);
  });

  it('(r) a manual hold survives the whole cutover', async () => {
    const { r, empty } = await outletWithRules();
    const held = await MenuItem.create({
      restaurantId: r._id, name: 'Off today', price: 100, category: 'Coffee',
      isAvailable: false, unavailableReason: 'sold_out',
      availabilityMode: 'manual', manualUnavailableUntil: null,
    });
    await rule(r._id, held._id, [{ ingredientId: empty._id, qty: 18, unit: 'g' }]);

    const res = await mod.setInventoryV2Flag(r._id, true);

    assert.equal(res.clearedSoldOut, 0);
    assert.equal((await reload(held._id)).isAvailable, false);
  });
});

/**
 * Spec §10 offers "reversible by flag" as the mitigation for a bad migration. It
 * has to actually be reversible. Turning the flag off used to do nothing but
 * write the flag, so a dish the rule engine had darkened stayed dark with nobody
 * left to revive it: the midnight cron only refills dishes carrying
 * `stockTrackingEnabled` and a `dailyStock` — which a recipe-driven outlet does
 * not have — and the legacy incremental recompute only fires when an ingredient
 * moves, which never happens for a dish nobody can order.
 */
describe('rolling the flag back is a rollback', () => {
  const reload = (id) => MenuItem.findById(id).lean();

  /** A cut-over outlet whose legacy recipes are still on disk — the migration copies. */
  async function rolledBackOutlet({ legacyStock }) {
    const r = await Restaurant.create({
      name: 'Sip & Kush', owner: ownerFixture(),
      flags: { inventoryV2: true },
      settings: { inventory: { autoDisableOnZeroStock: true } },
    });
    const ing = await Ingredient.create({
      restaurantId: r._id, name: 'Beans', unit: 'kg', currentStock: legacyStock, isActive: true,
    });
    // No stockTrackingEnabled and no dailyStock: the ordinary recipe-driven shape,
    // and the exact shape the midnight cron's query does not match.
    const dish = await MenuItem.create({
      restaurantId: r._id, name: 'Espresso', price: 100, category: 'Coffee',
      isAvailable: false, unavailableReason: 'sold_out',
    });
    await Recipe.create({
      restaurantId: r._id, menuItemId: dish._id,
      ingredients: [{ ingredientId: ing._id, quantity: 0.018, unit: 'kg' }],
    });
    return { r, ing, dish };
  }

  it('(s) a dish the rule engine darkened comes back when the flag goes off', async () => {
    const { r, dish } = await rolledBackOutlet({ legacyStock: 5 });

    const res = await mod.setInventoryV2Flag(r._id, false);

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, true, 'nobody else owns this dish once the flag is off');
    assert.equal(after.unavailableReason ?? null, null);
    assert.equal(res.clearedSoldOut, 1, 'and the operator can see it happened');
  });

  it('(t) the rollback re-derives, so a dish that really is out stays dark', async () => {
    // The mirror of (o). Clearing on its own cannot tell a stale mark from an empty
    // store, so the rollback follows it with legacy\'s own full sweep — against
    // legacy stock this time, because legacy owns the field again.
    const { r, dish } = await rolledBackOutlet({ legacyStock: 0 });

    const res = await mod.setInventoryV2Flag(r._id, false);

    const after = await reload(dish._id);
    assert.equal(after.isAvailable, false, 'there are no beans in the legacy store either');
    assert.equal(res.recomputed, 1, 'the re-derivation ran and reported what it changed');
  });

  it('(u) a manual hold survives the rollback too', async () => {
    const { r, dish } = await rolledBackOutlet({ legacyStock: 5 });
    await MenuItem.updateOne({ _id: dish._id }, {
      $set: { availabilityMode: 'manual', manualUnavailableUntil: null },
    });

    const res = await mod.setInventoryV2Flag(r._id, false);

    assert.equal(res.clearedSoldOut, 0);
    assert.equal((await reload(dish._id)).isAvailable, false, 'the owner\'s decision is not the rollback\'s');
  });

  it('(v) turning off an outlet that was never on changes nothing', async () => {
    // The sweep is only entitled to v2's marks. Re-running `off` against a legacy
    // outlet must not clear sold-outs the legacy per-dish counter made this service.
    const r = await Restaurant.create({
      name: 'Never cut over', owner: ownerFixture(),
      settings: { inventory: { autoDisableOnZeroStock: true } },
    });
    const dish = await MenuItem.create({
      restaurantId: r._id, name: 'Dosa', price: 100, category: 'Mains',
      stockTrackingEnabled: true, dailyStock: 10, stockRemaining: 0,
      isAvailable: false, unavailableReason: 'sold_out',
    });

    const res = await mod.setInventoryV2Flag(r._id, false);

    assert.equal(res.clearedSoldOut, 0);
    assert.equal(res.recomputed, 0);
    const after = await reload(dish._id);
    assert.equal(after.isAvailable, false, 'the counter sold this out an hour ago; midnight revives it');
    assert.equal(after.unavailableReason, 'sold_out');
  });
});

/**
 * The announcement is the half of a cutover this script cannot deliver, and the
 * plan treated it as load-bearing. `emitAvailabilityChange` resolves the server
 * through `getIO()`, and `setIO` is called from exactly one place — `server.js`.
 * Run the documented way (`npm run inventory-v2:flag`) there is no socket server
 * in the process, so the emit is a no-op every time. The result now says so and
 * the CLI prints the remedy instead of implying it announced.
 */
describe('the cutover says whether it announced', () => {
  it('(w) announced is false when the process has no socket server — the CLI case', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture() });
    await MenuItem.create({
      restaurantId: r._id, name: 'Dosa', price: 100, category: 'Mains',
      isAvailable: false, unavailableReason: 'sold_out',
    });

    io.setIO(null);
    try {
      const res = await mod.setInventoryV2Flag(r._id, true);
      assert.equal(res.clearedSoldOut, 1, 'the menu really did change');
      assert.equal(res.announced, false, 'and nobody was told — the operator has to know that');
    } finally {
      io.setIO(fakeIo);
    }
  });

  it('(x) announced is true inside a server process, where the emit does land', async () => {
    const r = await Restaurant.create({ name: 'Sip & Kush', owner: ownerFixture() });
    await MenuItem.create({
      restaurantId: r._id, name: 'Dosa', price: 100, category: 'Mains',
      isAvailable: false, unavailableReason: 'sold_out',
    });

    const res = await mod.setInventoryV2Flag(r._id, true);

    assert.equal(res.announced, true);
    await flushEmits();
    assert.ok(
      emitted.some((e) => e.event === 'menu:availability_changed'),
      'and `announced: true` has to mean the event actually went out',
    );
  });
});
