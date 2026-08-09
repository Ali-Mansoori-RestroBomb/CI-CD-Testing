/**
 * roundReconcileContext — a round-add and a reconcile edit keep the whole line.
 *
 * Both services used to hand the deduction engine `{ menuItemId, quantity }`,
 * which threw away the variant, the selected modifiers and the order type. A
 * round-added Half Dosa therefore consumed a Full Dosa's batter and its add-on
 * consumed nothing at all.
 *
 * Case (a) pins the ENGINE and passes before and after the rewiring — it proves
 * the engine was never the broken part. Cases (b)–(e) drive the REAL
 * `addRoundToOrder` and `reconcileOrder`, so they are the ones that fail when
 * the wiring is wrong or absent.
 *
 * Cases (f)–(g) are the legacy-parity guard: `flags.inventoryV2` is off at every
 * live outlet, so routing these call sites must not hand a legacy outlet any new
 * side effect. Both assert on stock numbers, never on source text.
 *
 * Run:
 *   cd server && MONGOMS_ARCH=arm64 node --test --test-timeout=180000 \
 *     src/services/v2/roundReconcileContext.test.js
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, IngredientV2, RecipeV2, MenuItem, ledger, router;
let Order, Ingredient, Recipe, PackagingRule;
let addRoundToOrder, reconcileOrder;

before(async () => {
  process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
  mongod = await MongoMemoryServer.create({
    instance: { launchTimeout: 120000 },
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'roundContextTest' });
  Restaurant = (await import('../../models/Restaurant.js')).default;
  IngredientV2 = (await import('../../models/v2/Ingredient.js')).default;
  RecipeV2 = (await import('../../models/v2/Recipe.js')).default;
  MenuItem = (await import('../../models/MenuItem.js')).default;
  Order = (await import('../../models/Order.js')).default;
  Ingredient = (await import('../../models/Ingredient.js')).default;
  Recipe = (await import('../../models/Recipe.js')).default;
  PackagingRule = (await import('../../models/PackagingRule.js')).default;
  ledger = await import('./stockLedger.service.js');
  router = await import('./stockRouter.js');
  ({ addRoundToOrder } = await import('../orderRound.service.js'));
  ({ reconcileOrder } = await import('../orderReconcile.service.js'));
  await Order.init();
  await MenuItem.init();
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    Restaurant.deleteMany({}), IngredientV2.deleteMany({}),
    RecipeV2.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({}),
    Ingredient.deleteMany({}), Recipe.deleteMany({}), PackagingRule.deleteMany({}),
  ]);
  router.__clearFlagCache();
});

// ── fixtures ───────────────────────────────────────────────────────────────

let seq = 0;

/**
 * One outlet wired for BOTH engines so a test can prove which one moved, with a
 * Half variant, an add-on and an order-type rule on each side:
 *
 *   v2      Batter v2 10 kg  — item rule 100 g, Half 60 g
 *           Cheese v2 10 kg  — option rule "Extra cheese" 30 g
 *           Bag v2   100 pc  — order_type rule "counter" 1 pc
 *   legacy  Batter    10 kg  — Recipe 100 g, variantQuantities Half 60 g
 *           Box       10 pcs — bill-scope PackagingRule, 1 per bill
 */
async function seedOutlet({ v2 }) {
  const n = ++seq;
  const rest = await Restaurant.create({
    name: `Outlet ${n}`,
    slug: `outlet-${Date.now()}-${n}`,
    owner: { name: 'Owner', email: `owner-${Date.now()}-${n}@test.com`, phone: '9999999999', passwordHash: 'h' },
    plan: { tier: 'growth', isActive: true },
    segment: 'cafe',
    settings: { printerType: 'none', gstRatePercent: 0, timezone: 'Asia/Kolkata' },
    flags: { inventoryV2: v2 },
  });

  const dosa = await MenuItem.create({
    restaurantId: rest._id, name: 'Dosa', price: 90, category: 'Mains', isAvailable: true,
    priceVariants: [
      { key: 'half', label: 'Half', price: 50 },
      { key: 'full', label: 'Full', price: 90 },
    ],
    modifierGroups: [{
      id: 'g1', name: 'Add', max: 2,
      options: [{ id: 'o1', label: 'Extra cheese', priceAdjust: 20 }],
    }],
  });

  const batterV2 = await ledger.createIngredient(rest._id, { name: 'Batter v2', unit: 'kg', stock: 10 });
  const cheeseV2 = await ledger.createIngredient(rest._id, { name: 'Cheese v2', unit: 'kg', stock: 10 });
  const bagV2 = await ledger.createIngredient(rest._id, { name: 'Bag v2', unit: 'piece', stock: 100 });
  await RecipeV2.create({
    restaurantId: rest._id, scope: 'item', match: String(dosa._id),
    lines: [{
      ingredientId: batterV2._id, qty: 100, unit: 'g',
      variants: [{ key: 'half', label: 'Half', qty: 60 }],
    }],
  });
  await RecipeV2.create({
    restaurantId: rest._id, scope: 'option', match: 'Extra cheese',
    lines: [{ ingredientId: cheeseV2._id, qty: 30, unit: 'g' }],
  });
  await RecipeV2.create({
    restaurantId: rest._id, scope: 'order_type', match: 'counter',
    lines: [{ ingredientId: bagV2._id, qty: 1, unit: 'piece' }],
  });

  const batter = await Ingredient.create({ restaurantId: rest._id, name: 'Batter', unit: 'kg', currentStock: 10 });
  await Recipe.create({
    restaurantId: rest._id, menuItemId: dosa._id,
    ingredients: [{
      ingredientId: batter._id, quantity: 100, unit: 'g',
      variantQuantities: [{ variantKey: 'half', variantLabel: 'Half', quantity: 60 }],
    }],
  });
  const box = await Ingredient.create({
    restaurantId: rest._id, name: 'Box', unit: 'pcs', currentStock: 10, isPackaging: true,
  });
  await PackagingRule.create({
    restaurantId: rest._id, name: 'One box per bill', scope: 'bill', match: null,
    items: [{ ingredientId: box._id, quantity: 1 }],
  });

  return { rest, lean: rest.toObject(), dosa, batterV2, cheeseV2, bagV2, batter, box };
}

/** An open counter token carrying one already-punched Half Dosa. */
const openToken = (o, over = {}) => Order.create({
  restaurantId: o.rest._id,
  orderType: 'counter',
  tableType: 'counter',
  isTakeaway: true,
  items: [{ menuItemId: o.dosa._id, name: 'Dosa', price: 50, quantity: 1, variantKey: 'half' }],
  subtotal: 50,
  total: 50,
  status: 'received',
  ...over,
});

const v2Stock = async (id) => (await IngredientV2.findById(id).lean()).stock;
/**
 * Legacy `currentStock` is a raw float accumulator — two successive $inc of
 * 0.06 land on 9.879999999999999. The v2 ledger rounds to 3dp at the write, the
 * legacy mutator does not, so legacy readings are rounded here rather than
 * asserted with a tolerance that would also hide a real 0.001 drift.
 */
const legacyStock = async (id) => {
  const raw = (await Ingredient.findById(id).lean()).currentStock;
  return Math.round(raw * 1000) / 1000;
};

// ── (a) the engine itself, which was never the broken part ─────────────────

describe('a round-added line keeps its full context', () => {
  it('(a) variant, modifier and order-type scopes all fire on a round add', async () => {
    const r = await Restaurant.create({
      name: 'Outlet A',
      slug: `outlet-a-${Date.now()}`,
      owner: { name: 'Owner', email: `owner-a-${Date.now()}@test.com`, phone: '9999999999', passwordHash: 'h' },
      flags: { inventoryV2: true },
    });
    const batter = await ledger.createIngredient(r._id, { name: 'Batter', unit: 'kg', stock: 10 });
    const cheese = await ledger.createIngredient(r._id, { name: 'Cheese', unit: 'kg', stock: 10 });
    const bag = await ledger.createIngredient(r._id, { name: 'Carry bag', unit: 'piece', stock: 100 });

    const mi = await MenuItem.create({
      restaurantId: r._id, name: 'Dosa', price: 90, category: 'Mains',
      modifierGroups: [{ id: 'g1', name: 'Add', options: [{ id: 'o1', label: 'Extra cheese', priceAdjust: 20 }] }],
    });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'item', match: String(mi._id),
      lines: [{
        ingredientId: batter._id, qty: 100, unit: 'g',
        variants: [{ key: 'half', label: 'Half', qty: 60 }],
      }],
    });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'option', match: 'Extra cheese',
      lines: [{ ingredientId: cheese._id, qty: 30, unit: 'g' }],
    });
    await RecipeV2.create({
      restaurantId: r._id, scope: 'order_type', match: 'delivery',
      lines: [{ ingredientId: bag._id, qty: 1, unit: 'piece' }],
    });

    // The shape a round-add must pass: a whole order, not {menuItemId, quantity}.
    await router.routeOrderDeduction(
      {
        _id: new mongoose.Types.ObjectId(),
        orderType: 'delivery',
        items: [{
          menuItemId: mi._id, quantity: 1, variantKey: 'half',
          selectedModifiers: [{ modifierGroupId: 'g1', optionId: 'o1', label: 'Extra cheese' }],
        }],
      },
      r._id, {},
    );

    const [b, c, g] = await Promise.all([
      IngredientV2.findById(batter._id).lean(),
      IngredientV2.findById(cheese._id).lean(),
      IngredientV2.findById(bag._id).lean(),
    ]);
    assert.equal(b.stock, 9.94, 'the HALF quantity, not the full one');
    assert.equal(c.stock, 9.97, 'the add-on deducted at all');
    assert.equal(g.stock, 99, 'the delivery bag counted');

    const inv = await ledger.verifyLedgerInvariant(r._id);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
  });
});

// ── (b) the real round-add service ─────────────────────────────────────────

describe('addRoundToOrder — the round carries its whole line', () => {
  it('(b) a round-added Half Dosa with an add-on deducts the half quantity, the add-on and the order-type rule', async () => {
    const o = await seedOutlet({ v2: true });
    const order = await openToken(o);

    await addRoundToOrder(order, o.lean, {
      items: [{
        menuItemId: String(o.dosa._id), quantity: 1, variantKey: 'half',
        selectedModifiers: [{ modifierGroupId: 'g1', optionId: 'o1' }],
      }],
    });

    assert.equal(await v2Stock(o.batterV2._id), 9.94, 'the HALF quantity (60 g), not the full one (100 g)');
    assert.equal(await v2Stock(o.cheeseV2._id), 9.97, 'the add-on deducted at all');
    assert.equal(await v2Stock(o.bagV2._id), 99, 'the order-type rule counted');
    assert.equal(await legacyStock(o.batter._id), 10, 'the legacy engine must not run for a v2 outlet');

    const inv = await ledger.verifyLedgerInvariant(o.rest._id);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
  });

  it('(c) a stock failure aborts the round before the items reach the bill', async () => {
    const o = await seedOutlet({ v2: true });
    const order = await openToken(o);
    const StockLogV2 = (await import('../../models/v2/StockLog.js')).default;

    const real = StockLogV2.insertMany;
    StockLogV2.insertMany = async () => { throw new Error('ledger write failed'); };
    let threw = null;
    try {
      await addRoundToOrder(order, o.lean, { items: [{ menuItemId: String(o.dosa._id), quantity: 1 }] });
    } catch (e) {
      threw = e;
    } finally {
      StockLogV2.insertMany = real;
    }

    assert.ok(threw, 'the round must abort, not swallow the failure');
    const fresh = await Order.findById(order._id).lean();
    assert.equal(fresh.items.length, 1, 'the un-deducted round must never have reached the bill');
    assert.equal(fresh.total, 50, 'and the bill total must be untouched');
  });
});

// ── (d)(e) the real reconcile service ──────────────────────────────────────

describe('reconcileOrder — an edited line keeps its variant', () => {
  it('(d) a qty increase deducts the delta at the line\'s own variant', async () => {
    const o = await seedOutlet({ v2: true });
    const order = await openToken(o);

    await reconcileOrder(order, o.lean, {
      items: [{ _id: String(order.items[0]._id), quantity: 2 }],
    });

    assert.equal(
      await v2Stock(o.batterV2._id), 9.94,
      'one extra HALF Dosa is 60 g, not the full 100 g',
    );
    assert.equal(await legacyStock(o.batter._id), 10, 'the legacy engine must not run for a v2 outlet');
  });

  it('(e) a removal restores what that variant actually consumed', async () => {
    const o = await seedOutlet({ v2: true });
    const order = await openToken(o, {
      items: [{ menuItemId: o.dosa._id, name: 'Dosa', price: 50, quantity: 2, variantKey: 'half' }],
      subtotal: 100, total: 100,
    });

    // Punch it through the engine first, so the removal is a true round trip.
    await router.routeOrderDeduction(
      { _id: order._id, orderType: order.orderType, items: order.items },
      o.rest._id, {},
    );
    assert.equal(await v2Stock(o.batterV2._id), 9.88, 'two Half Dosas consume 120 g');

    await reconcileOrder(order, o.lean, { items: [] });

    assert.equal(
      await v2Stock(o.batterV2._id), 10,
      'the removal gives back the 120 g it took, not the 200 g two Full Dosas would have',
    );
    const inv = await ledger.verifyLedgerInvariant(o.rest._id);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
  });
});

// ── (f)(g) legacy parity — the flag is off at every live outlet ────────────

describe('a legacy outlet gains no new side effect', () => {
  it('(f) a round-add moves legacy recipe stock and leaves the bill packaging alone', async () => {
    const o = await seedOutlet({ v2: false });
    const order = await openToken(o);

    await addRoundToOrder(order, o.lean, {
      items: [{ menuItemId: String(o.dosa._id), quantity: 1, variantKey: 'half' }],
    });

    assert.equal(await legacyStock(o.batter._id), 9.94, 'the legacy engine still runs, now at the HALF quantity');
    assert.equal(
      await legacyStock(o.box._id), 10,
      'one box per BILL — a round joins the bill it is already on, so no second box',
    );
    assert.equal(await v2Stock(o.batterV2._id), 10, 'v2 must not move for a legacy outlet');
  });

  it('(g) a reconcile edit moves legacy recipe stock and leaves the bill packaging alone', async () => {
    const o = await seedOutlet({ v2: false });
    const order = await openToken(o);

    await reconcileOrder(order, o.lean, {
      items: [
        { _id: String(order.items[0]._id), quantity: 2 },
        { menuItemId: String(o.dosa._id), quantity: 1, variantKey: 'half' },
      ],
    });

    // qty 1→2 on a Half line (60 g) plus one added Half line (60 g) = 120 g.
    assert.equal(await legacyStock(o.batter._id), 9.88, 'the legacy engine still runs, at the HALF quantity');
    assert.equal(
      await legacyStock(o.box._id), 10,
      'editing a bill does not hand out extra boxes',
    );
    assert.equal(await v2Stock(o.batterV2._id), 10, 'v2 must not move for a legacy outlet');
  });
});
