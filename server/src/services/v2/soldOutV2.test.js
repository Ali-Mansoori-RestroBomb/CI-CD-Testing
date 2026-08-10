import { describe, it, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod;
let Restaurant, MenuItem, IngredientV2, RecipeV2, StockLogV2;
let ledger, availability, router, io;

/**
 * Everything here is BEHAVIOURAL: real documents, the real applyStockChange
 * entry point, real sockets captured through the real getIO() seam, and the
 * documents read back afterwards. Nothing asserts on file contents — three
 * source-text suites in this slice have already let real mutations through.
 */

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
  await mongoose.connect(mongod.getUri(), { dbName: 'soldOutV2Test' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
  StockLogV2 = (await import('../../models/v2/StockLog.js')).default;
  ledger = await import('./stockLedger.service.js');
  availability = await import('./recomputeAvailability.js');
  router = await import('./stockRouter.js');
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
  router.__clearFlagCache();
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

/**
 * A cut-over outlet whose owner has opted into auto-disable — the only shape in
 * which either engine is permitted to persist an availability flip (spec §6,
 * "Availability, stated once"). The shadow case gets its own test.
 */
async function cutOverOutlet({ autoDisable = true } = {}) {
  return Restaurant.create({
    name: 'Sip & Kush',
    owner: ownerFixture(),
    flags: { inventoryV2: true },
    settings: { inventory: { autoDisableOnZeroStock: autoDisable } },
  });
}

async function legacyOutlet() {
  return Restaurant.create({
    name: 'Still on legacy',
    owner: ownerFixture(),
    settings: { inventory: { autoDisableOnZeroStock: true } },
  });
}

function dish(restaurantId, name, overrides = {}) {
  return MenuItem.create({
    restaurantId, name, price: 120, category: 'Coffee', isAvailable: true, ...overrides,
  });
}

/**
 * kg-stocked ingredient consumed by a gram-denominated rule line — the 1000x case.
 *
 * Through createIngredient, not IngredientV2.create, so the opening balance gets
 * its ledger row and `stock === sum(StockLog.quantity)` holds from the first
 * second. Seeding stock directly is the very defect that helper exists to stop.
 */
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

/**
 * Availability emits for ONE outlet. Scoped by restaurant on purpose: the emitter
 * debounces by 500ms into a module-level buffer, so a flush belonging to an
 * earlier test can land mid-test. Filtering by outlet is also the assertion we
 * actually mean — an emit is addressed to a restaurant.
 */
const availabilityEvents = (restaurantId) => emitted.filter(
  (e) => e.event === 'menu:availability_changed'
    && e.payload?.restaurantId === String(restaurantId),
);

/** Move stock through the one permitted writer, exactly as production does. */
function move(restaurantId, ingredientId, delta, type = 'consumption') {
  return ledger.applyStockChange(
    restaurantId, [{ ingredientId, delta }], { type, referenceType: 'order' },
  );
}

describe('the v2 engine publishes sold-out', () => {
  it('(a) a deduction below one portion darkens the dish and fires the event', async () => {
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const ing = await beans(r._id, 0.018); // exactly one 18 g shot
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    const after = await reload(espresso._id);
    assert.equal(after.isAvailable, false, 'a dish that cannot be made must read sold out');
    assert.equal(after.unavailableReason, 'sold_out');

    const events = availabilityEvents(r._id);
    assert.ok(events.length >= 2, 'staff room and customer namespace must both be told');
    const staff = events.find((e) => e.room === `restaurant:${r._id}` && !e.namespace);
    const customer = events.find((e) => e.namespace === '/customer' && e.room === `menu:${r._id}`);
    assert.ok(staff, 'no emit to the staff room');
    assert.ok(customer, 'no emit to the customer menu room');
    assert.equal(staff.payload.restaurantId, String(r._id));
    assert.equal(typeof staff.payload.ts, 'number');
    assert.deepEqual(staff.payload.changes, [
      { menuItemId: String(espresso._id), reason: 'stock' },
    ]);
  });

  it('(b) a restore brings the dish back and fires the event again', async () => {
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso', { isAvailable: false, unavailableReason: 'sold_out' });
    const ing = await beans(r._id, 0);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, 0.5, 'purchase');
    await flushEmits();

    const after = await reload(espresso._id);
    assert.equal(after.isAvailable, true, 'stock came back, so the dish must too');
    assert.equal(after.unavailableReason ?? null, null);
    assert.deepEqual(availabilityEvents(r._id)[0].payload.changes, [
      { menuItemId: String(espresso._id), reason: 'stock' },
    ]);
  });

  it('(c) a manual dish is untouched when stock runs out', async () => {
    const r = await cutOverOutlet();
    const auto = await dish(r._id, 'Espresso');
    const manual = await dish(r._id, 'Espresso (chef keeps this on)', {
      availabilityMode: 'manual',
      manualUnavailableUntil: null,
    });
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, auto._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
    await itemRule(r._id, manual._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal((await reload(auto._id)).isAvailable, false, 'the auto dish still goes dark');
    const held = await reload(manual._id);
    assert.equal(held.isAvailable, true, 'a manual hold is the owner\'s decision, not the counter\'s');
    assert.equal(held.unavailableReason ?? null, null);
    assert.deepEqual(
      availabilityEvents(r._id)[0].payload.changes,
      [{ menuItemId: String(auto._id), reason: 'stock' }],
      'the manual dish must not even be announced as changed',
    );
  });

  it('(d) a manual dish is untouched when stock comes back', async () => {
    // The other direction, and the one that actually overrides a human: an owner
    // who turned a dish off by hand must not have it turned back on by a delivery.
    const r = await cutOverOutlet();
    const manual = await dish(r._id, 'Off the menu today', {
      isAvailable: false,
      unavailableReason: 'manual',
      availabilityMode: 'manual',
      manualUnavailableUntil: null,
    });
    const ing = await beans(r._id, 0);
    await itemRule(r._id, manual._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, 0.5, 'purchase');
    await flushEmits();

    const after = await reload(manual._id);
    assert.equal(after.isAvailable, false, 'a restock must not overrule the owner');
    assert.equal(after.unavailableReason, 'manual');
    assert.equal(availabilityEvents(r._id).length, 0);
  });

  it('(e) a manual hold that has expired is governed by stock again', async () => {
    const r = await cutOverOutlet();
    const expired = await dish(r._id, 'Back on the menu', {
      isAvailable: false,
      unavailableReason: 'manual',
      availabilityMode: 'manual',
      manualUnavailableUntil: new Date(Date.now() - 60_000),
    });
    const ing = await beans(r._id, 0);
    await itemRule(r._id, expired._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, 0.5, 'purchase');
    await flushEmits();

    const after = await reload(expired._id);
    assert.equal(after.isAvailable, true, 'an expired hold no longer speaks for the owner');
    assert.equal(after.unavailableReason ?? null, null);
  });

  it('(f) an item with no rule never reads sold out', async () => {
    // servable() returns Infinity for a ruleless item on purpose: nobody gave it a
    // recipe, so nothing gates it. Swept through a full-menu recompute it must
    // still come out untouched.
    const r = await cutOverOutlet();
    const ruled = await dish(r._id, 'Espresso');
    const ruleless = await dish(r._id, 'Bottled water');
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, ruled._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    const every = await IngredientV2.find({ restaurantId: r._id }).select('_id').lean();
    const res = await availability.recomputeAvailabilityV2(r._id, every.map((i) => String(i._id)));

    assert.equal((await reload(ruleless._id)).isAvailable, true, 'no rule means not gated by stock');
    assert.ok(
      !res.changes.some((c) => c.menuItemId === String(ruleless._id)),
      'a ruleless item must not appear in the change list either',
    );
  });

  it('(g) a dish already in the right state is neither rewritten nor announced', async () => {
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const ing = await beans(r._id, 1);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, true);
    assert.equal(availabilityEvents(r._id).length, 0, 'no flip, no event');
  });

  it('(h) an outlet that has NOT cut over keeps its menu untouched', async () => {
    // migrate-inventory-v2.js drives applyStockChange (opening balances) against
    // outlets whose flag is still off — by design, since the migration refuses to
    // run once it is on. If the recompute were unconditional, migrating a trading
    // outlet would rewrite its live menu.
    const r = await legacyOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, true, 'legacy still owns this menu');
    assert.equal(availabilityEvents(r._id).length, 0);
  });

  it('(i) with auto-disable off the flip is computed but not persisted', async () => {
    // Spec §6: availability "stays behind the per-outlet auto-disable setting,
    // defaulting off on migration so no outlet's menu changes the day it cuts
    // over". Same gate legacy recomputeAvailability applies.
    const r = await cutOverOutlet({ autoDisable: false });
    const espresso = await dish(r._id, 'Espresso');
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, true, 'the owner never opted in');
    assert.equal(availabilityEvents(r._id).length, 0);
  });

  it('(j) flags.unifiedInventory also enables persistence, as it does on legacy', async () => {
    const r = await Restaurant.create({
      name: 'Unified', owner: ownerFixture(),
      flags: { inventoryV2: true, unifiedInventory: true },
    });
    const espresso = await dish(r._id, 'Espresso');
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal((await reload(espresso._id)).isAvailable, false);
  });

  it('(k) an availability failure does not fail the stock write', async () => {
    // The ledger is the source of truth; the flag is derived and recomputable.
    // A menu write that blows up must not roll a punch's deduction back.
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    mock.method(MenuItem, 'bulkWrite', async () => { throw new Error('menu write exploded'); });

    const res = await move(r._id, ing._id, -0.018);
    mock.restoreAll();

    assert.equal(res.applied, 1, 'the deduction itself must still have happened');
    const fresh = await IngredientV2.findById(ing._id).lean();
    assert.equal(fresh.stock, 0);
    const invariant = await ledger.verifyLedgerInvariant(r._id);
    assert.equal(invariant.ok, true, JSON.stringify(invariant.mismatches));
  });

  it('(l) the whole menu is resolved without one query per dish', async () => {
    // "Do not issue one servable() call per affected dish." Twelve dishes on one
    // ingredient must cost the same number of round-trips as one dish does.
    const r = await cutOverOutlet();
    const ing = await beans(r._id, 0); // every dish below is about to go dark at once
    const dishes = [];
    for (let i = 0; i < 12; i += 1) {
      const d = await dish(r._id, `Espresso ${i}`);
      await itemRule(r._id, d._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
      dishes.push(d);
    }

    const ruleFinds = mock.method(RecipeV2, 'find');
    const ingFinds = mock.method(IngredientV2, 'find');
    const menuFinds = mock.method(MenuItem, 'find');

    await availability.recomputeAvailabilityV2(r._id, [String(ing._id)]);

    assert.equal(ruleFinds.mock.callCount(), 1, 'rules must be fetched in one query');
    assert.equal(ingFinds.mock.callCount(), 1, 'ingredients must be fetched in one query');
    // Two menu reads, and never more: the dishes (plus any combo components) in
    // one, the combos in one more. That second read is Task 12's whole budget for
    // combo resolution — see comboServable.test.js (q), which holds the same
    // ceiling with six combos on the page. Twelve dishes cost what one dish costs.
    assert.equal(menuFinds.mock.callCount(), 2, 'menu items must be fetched in two queries');
    mock.restoreAll();

    for (const d of dishes) {
      assert.equal((await reload(d._id)).isAvailable, false);
    }
  });

  it('(n) a dish is judged on every line of its rule, not just the line that moved', async () => {
    // A latte is beans AND milk. Pulling a shot moves the beans; the milk did not
    // change but still decides whether the dish can be made. Judging the rule on
    // the changed ingredient alone reads every other line as missing — and a
    // missing ingredient is sold out — so the whole menu would go dark on the
    // first deduction.
    const r = await cutOverOutlet();
    const latte = await dish(r._id, 'Latte');
    const ing = await beans(r._id, 1);
    const milk = await ledger.createIngredient(r._id, { name: 'Milk', unit: 'litre', stock: 5 });
    await itemRule(r._id, latte._id, [
      { ingredientId: ing._id, qty: 18, unit: 'g' },
      { ingredientId: milk._id, qty: 150, unit: 'ml' },
    ]);

    await move(r._id, ing._id, -0.018);
    await flushEmits();

    assert.equal(
      (await reload(latte._id)).isAvailable, true,
      'plenty of both left — nothing should have gone dark',
    );
    assert.equal(availabilityEvents(r._id).length, 0);

    // And it does go dark when the line that did NOT move is the scarce one.
    await move(r._id, milk._id, -5);
    await flushEmits();
    assert.equal((await reload(latte._id)).isAvailable, false);
  });

  /**
   * Variant-quantity dishes, which are ordinary here: legacy `Recipe` lines carry
   * `variantQuantities` (Half/Full, AC/non-AC) and migrate-inventory-v2.js maps
   * every one of them across to `lines[].variants`. Legacy folds "available if ANY
   * variant is servable"; judging the rule on the base `qty` alone takes a Half the
   * kitchen can still cook off the menu — and the deduction side would then deduct
   * 60 g for a Half it had just darkened (orderScopes.js resolves the variant).
   *
   * Each case is built so that hard-coding one variant descriptor gets it wrong:
   * (o) is only makeable as the smaller size, (p) only as the smallest of three,
   * and (q) is not makeable at all.
   */
  async function rice(restaurantId, kg) {
    return ledger.createIngredient(restaurantId, { name: 'Basmati', unit: 'kg', stock: kg });
  }

  it('(o) a dish stays on the menu while its SMALLER variant is still makeable', async () => {
    const r = await cutOverOutlet();
    const biryani = await dish(r._id, 'Biryani');
    const ing = await rice(r._id, 1);
    await itemRule(r._id, biryani._id, [{
      ingredientId: ing._id, qty: 100, unit: 'g',
      variants: [{ key: 'half', label: 'Half', qty: 60 }, { key: 'full', label: 'Full', qty: 100 }],
    }]);

    await move(r._id, ing._id, -0.92); // 80 g left: no Full, but a Half yes
    await flushEmits();

    assert.equal(
      (await reload(biryani._id)).isAvailable, true,
      'a Half is still cookable — reading the base 100 g here is a lost sale',
    );
    assert.equal(availabilityEvents(r._id).length, 0, 'nothing changed, so nothing to announce');
  });

  it('(p) the fold considers EVERY variant, not one', async () => {
    // Quarter/Half/Full. 40 g left makes only the Quarter — so a fold that stopped
    // at the base qty, at the Full, or at the Half would all darken a dish the
    // kitchen can still serve.
    const r = await cutOverOutlet();
    const biryani = await dish(r._id, 'Biryani');
    const ing = await rice(r._id, 1);
    await itemRule(r._id, biryani._id, [{
      ingredientId: ing._id, qty: 100, unit: 'g',
      variants: [
        { key: 'quarter', label: 'Quarter', qty: 30 },
        { key: 'half', label: 'Half', qty: 60 },
        { key: 'full', label: 'Full', qty: 100 },
      ],
    }]);

    await move(r._id, ing._id, -0.96); // 40 g
    await flushEmits();

    assert.equal((await reload(biryani._id)).isAvailable, true, 'the Quarter is makeable');
  });

  it('(q) a variant dish still goes dark when NO size is makeable', async () => {
    const r = await cutOverOutlet();
    const biryani = await dish(r._id, 'Biryani');
    const ing = await rice(r._id, 1);
    await itemRule(r._id, biryani._id, [{
      ingredientId: ing._id, qty: 100, unit: 'g',
      variants: [{ key: 'half', label: 'Half', qty: 60 }, { key: 'full', label: 'Full', qty: 100 }],
    }]);

    await move(r._id, ing._id, -0.975); // 25 g: not even a Half
    await flushEmits();

    const after = await reload(biryani._id);
    assert.equal(after.isAvailable, false, 'the ANY fold must not become "always available"');
    assert.equal(after.unavailableReason, 'sold_out');
  });

  it('(r) a label-only variant row resolves too', async () => {
    // Legacy variantQuantities routinely carry a label and no key, and the
    // migration copies both fields through verbatim. Matching on key alone reads
    // the base qty and darkens the dish — the same defect, one field over.
    const r = await cutOverOutlet();
    const biryani = await dish(r._id, 'Biryani');
    const ing = await rice(r._id, 1);
    await itemRule(r._id, biryani._id, [{
      ingredientId: ing._id, qty: 100, unit: 'g',
      variants: [{ label: 'Half', qty: 60 }],
    }]);

    await move(r._id, ing._id, -0.92); // 80 g
    await flushEmits();

    assert.equal((await reload(biryani._id)).isAvailable, true);
  });

  it('(s) a multi-line variant dish is judged on the whole rule per variant', async () => {
    // Biryani Half is 60 g rice AND 40 g chicken; the Full is 100 g of each. With
    // plenty of rice but 50 g of chicken only the Half survives — and it survives
    // only if both lines are resolved to the SAME variant. Resolving line-by-line
    // and taking the best of each would report a dish nobody can cook.
    const r = await cutOverOutlet();
    const biryani = await dish(r._id, 'Biryani');
    const ing = await rice(r._id, 1);
    const chicken = await ledger.createIngredient(r._id, { name: 'Chicken', unit: 'kg', stock: 0.05 });
    await itemRule(r._id, biryani._id, [
      {
        ingredientId: ing._id, qty: 100, unit: 'g',
        variants: [{ key: 'half', label: 'Half', qty: 60 }, { key: 'full', label: 'Full', qty: 100 }],
      },
      {
        ingredientId: chicken._id, qty: 100, unit: 'g',
        variants: [{ key: 'half', label: 'Half', qty: 40 }, { key: 'full', label: 'Full', qty: 100 }],
      },
    ]);

    await move(r._id, ing._id, -0.9); // 100 g rice, 50 g chicken
    await flushEmits();
    assert.equal((await reload(biryani._id)).isAvailable, true, 'the Half needs 60 g + 40 g');

    // Take the chicken below the Half and neither size is cookable any more.
    await move(r._id, chicken._id, -0.02); // 30 g chicken
    await flushEmits();
    assert.equal((await reload(biryani._id)).isAvailable, false);
  });

  it('(t) an owner\'s own unavailable-reason text is never overwritten', async () => {
    // MenuItemDrawer.jsx exposes unavailableReason as free text and does NOT set
    // availabilityMode, so a dish can sit in `auto` mode carrying a sentence a
    // human wrote. The engine owns exactly one value of that field, 'sold_out'.
    const r = await cutOverOutlet();
    const darkening = await dish(r._id, 'Espresso', { unavailableReason: 'Back on Monday' });
    const reviving = await dish(r._id, 'Latte', {
      isAvailable: false, unavailableReason: 'Machine being serviced',
    });
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, darkening._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
    await itemRule(r._id, reviving._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    await move(r._id, ing._id, -0.018); // both dishes now unmakeable
    await flushEmits();
    const dark = await reload(darkening._id);
    assert.equal(dark.isAvailable, false, 'availability itself is still the engine\'s');
    assert.equal(dark.unavailableReason, 'Back on Monday', 'the owner\'s words survive');

    await move(r._id, ing._id, 0.5, 'purchase'); // both makeable again
    await flushEmits();
    const back = await reload(reviving._id);
    assert.equal(back.isAvailable, true);
    assert.equal(back.unavailableReason, 'Machine being serviced', 'a restock must not erase it');
  });

  it('(u) the empty result is a fresh object each call, not a shared one', async () => {
    // Six paths return "nothing happened". A single shared literal would make
    // `a === b` across unrelated calls and let one caller's push() leak into every
    // later return — a public API handing out the same mutable object.
    const r = await cutOverOutlet();
    const a = await availability.recomputeAvailabilityV2(r._id, []);
    const b = await availability.recomputeAvailabilityV2(r._id, []);
    assert.notEqual(a, b);
    a.changes.push({ menuItemId: 'poison' });
    assert.deepEqual(b.changes, [], 'one caller must not be able to corrupt another\'s result');
  });

  it('(m) an orphaned rule pointing at a deleted dish is skipped, not fatal', async () => {
    const r = await cutOverOutlet();
    const espresso = await dish(r._id, 'Espresso');
    const ing = await beans(r._id, 0.018);
    await itemRule(r._id, espresso._id, [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);
    await itemRule(r._id, new mongoose.Types.ObjectId(), [{ ingredientId: ing._id, qty: 18, unit: 'g' }]);

    const res = await move(r._id, ing._id, -0.018);

    assert.equal(res.applied, 1);
    assert.equal((await reload(espresso._id)).isAvailable, false);
  });
});
