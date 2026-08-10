/**
 * The unified inventory page reports the servable count the engine will honour.
 *
 * (a) is a pure check of the shared helper. Everything after it is BEHAVIOURAL:
 * a real outlet is seeded into an in-memory Mongo, the real controller is driven,
 * and the assertion is on the NUMBER the page would render — not on the source
 * text of the controller. A source-text assertion here would pass against a
 * controller that imported servableFromLines and never called it.
 *
 * Run:
 *   cd server && MONGOMS_ARCH=arm64 node --test --test-timeout=180000 \
 *     src/controllers/unifiedInventoryServable.test.js
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import { servableFromLines } from '../services/v2/servable.js';

let mongoServer;
let Restaurant, MenuItem, Ingredient, Recipe, DailyStock;
let getUnifiedInventory;

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
}

function mockReq(restaurantId) {
  const rid = String(restaurantId);
  return { params: { restaurantId: rid }, query: {}, user: { id: 'u1', role: 'owner', restaurantId: rid } };
}

/** Drive the controller and surface anything handed to next() as a throw. */
async function callEndpoint(restaurantId) {
  const res = mockRes();
  let nextErr = null;
  await getUnifiedInventory(mockReq(restaurantId), res, (err) => {
    nextErr = err || new Error('next() with no error');
  });
  if (nextErr) throw nextErr;
  assert.equal(res.statusCode, 200, `endpoint failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

let seq = 0;
/** A starter-tier outlet, so the brain column stays out of this test. */
async function seedOutlet() {
  const n = ++seq;
  return Restaurant.create({
    name: `Outlet ${n}`,
    slug: `unified-servable-${Date.now()}-${n}`,
    owner: { name: 'Owner', email: `owner-${Date.now()}-${n}@test.com`, phone: '9999999999', passwordHash: 'h' },
    plan: { tier: 'starter', isActive: true },
    segment: 'cafe',
  });
}

/** The row the page renders for one ingredient. */
function rowFor(body, ingredientId) {
  const row = body.ingredients.find((x) => x._id === String(ingredientId));
  assert.ok(row, `no ingredient row for ${ingredientId}: ${JSON.stringify(body.ingredients)}`);
  return row;
}

before(async () => {
  mongoServer = await MongoMemoryServer.create({
    instance: { launchTimeout: 120000 },
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongoServer.getUri(), { dbName: 'unifiedInventoryServable' });

  Restaurant = (await import('../models/Restaurant.js')).default;
  MenuItem = (await import('../models/MenuItem.js')).default;
  Ingredient = (await import('../models/Ingredient.js')).default;
  Recipe = (await import('../models/Recipe.js')).default;
  DailyStock = (await import('../models/DailyStock.js')).default;

  ({ getUnifiedInventory } = await import('./unifiedInventory.controller.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([
    Restaurant.deleteMany({}), MenuItem.deleteMany({}),
    Ingredient.deleteMany({}), Recipe.deleteMany({}), DailyStock.deleteMany({}),
  ]);
});

describe('unified inventory maxServable uses the shared calculation', () => {
  it('(a) 200g lines against 2kg of stock yield 10 portions, not 0', () => {
    const id = 'ing-1';
    const map = new Map([[id, { stock: 2, unit: 'kg', isActive: true }]]);
    assert.equal(servableFromLines([{ ingredientId: id, qty: 200, unit: 'g' }], map), 10);
  });

  it('(b) the endpoint reports the same servable count the engine would honour', async () => {
    const rest = await seedOutlet();
    const batter = await Ingredient.create({
      restaurantId: rest._id, name: 'Batter', unit: 'kg', currentStock: 2,
    });
    const dosa = await MenuItem.create({
      restaurantId: rest._id, name: 'Dosa', price: 90, category: 'Mains', isAvailable: true,
    });
    await Recipe.create({
      restaurantId: rest._id, menuItemId: dosa._id,
      ingredients: [{ ingredientId: batter._id, quantity: 200, unit: 'g' }],
    });

    const body = await callEndpoint(rest._id);
    const row = rowFor(body, batter._id);
    assert.equal(row.linkedDishes.length, 1, `expected the dosa to be linked: ${JSON.stringify(row.linkedDishes)}`);
    assert.equal(row.linkedDishes[0].name, 'Dosa');

    // 2 kg of batter at 200 g a dosa is 10 dosas — what the engine will deduct
    // against. The raw-quantity version read floor(2 / 200) = 0.
    assert.equal(row.linkedDishes[0].maxServable, 10);
  });

  it('(c) the count is the whole recipe’s limit, not one line’s ratio', async () => {
    const rest = await seedOutlet();
    const batter = await Ingredient.create({
      restaurantId: rest._id, name: 'Batter', unit: 'kg', currentStock: 2, // 10 dosas' worth
    });
    const box = await Ingredient.create({
      restaurantId: rest._id, name: 'Box', unit: 'pcs', currentStock: 3, isPackaging: true, // only 3
    });
    const dosa = await MenuItem.create({
      restaurantId: rest._id, name: 'Dosa', price: 90, category: 'Mains', isAvailable: true,
    });
    await Recipe.create({
      restaurantId: rest._id, menuItemId: dosa._id,
      ingredients: [
        { ingredientId: batter._id, quantity: 200, unit: 'g' },
        { ingredientId: box._id, quantity: 1, unit: 'piece' },
      ],
    });

    const body = await callEndpoint(rest._id);
    // The boxes run out first, so that is how many dosas the outlet can actually
    // serve — and both rows must say so rather than each quoting its own ratio.
    assert.equal(rowFor(body, batter._id).linkedDishes[0].maxServable, 3);
    assert.equal(rowFor(body, box._id).linkedDishes[0].maxServable, 3);
  });

  it('(d) a line pointing at a deactivated ingredient blocks the dish', async () => {
    const rest = await seedOutlet();
    const batter = await Ingredient.create({
      restaurantId: rest._id, name: 'Batter', unit: 'kg', currentStock: 2,
    });
    const spice = await Ingredient.create({
      restaurantId: rest._id, name: 'Discontinued Spice', unit: 'kg', currentStock: 5, isActive: false,
    });
    const dosa = await MenuItem.create({
      restaurantId: rest._id, name: 'Dosa', price: 90, category: 'Mains', isAvailable: true,
    });
    await Recipe.create({
      restaurantId: rest._id, menuItemId: dosa._id,
      // The batter line is in kg on purpose: on its own it reads 10 either way,
      // so this case can only pass because the dead line blocked the dish.
      ingredients: [
        { ingredientId: batter._id, quantity: 0.2, unit: 'kg' },
        { ingredientId: spice._id, quantity: 5, unit: 'g' },
      ],
    });

    const body = await callEndpoint(rest._id);
    // The deactivated ingredient is not on the page at all, and the engine
    // refuses to serve a dish whose line it cannot resolve — so must the page.
    assert.equal(body.ingredients.length, 1);
    assert.equal(rowFor(body, batter._id).linkedDishes[0].maxServable, 0);
  });

  it('(e) a variant dish is counted on the size the kitchen can still cook', async () => {
    // The page and the engine must not contradict each other. The engine keeps a
    // dish on the menu while ANY of its sizes is makeable (isServableAnyVariant),
    // so a page that quoted the base quantity would print "0 portions" next to a
    // dish the menu still shows as available — and the owner cannot tell which of
    // the two is lying. The page answers "how many can I still serve", so it
    // reports the best size still cookable: the same number that turns the flag on.
    const rest = await seedOutlet();
    const rice = await Ingredient.create({
      restaurantId: rest._id, name: 'Basmati', unit: 'kg', currentStock: 0.08, // 80 g
    });
    const biryani = await MenuItem.create({
      restaurantId: rest._id, name: 'Biryani', price: 240, category: 'Mains', isAvailable: true,
    });
    await Recipe.create({
      restaurantId: rest._id, menuItemId: biryani._id,
      ingredients: [{
        ingredientId: rice._id, quantity: 100, unit: 'g',
        variantQuantities: [
          { variantKey: 'half', variantLabel: 'Half', quantity: 60 },
          { variantKey: 'full', variantLabel: 'Full', quantity: 100 },
        ],
      }],
    });

    const body = await callEndpoint(rest._id);
    // 80 g makes one Half and no Full. The base-quantity reading was 0, which
    // disagreed with the menu flag the engine sets.
    assert.equal(rowFor(body, rice._id).linkedDishes[0].maxServable, 1);
  });

  it('(f) a dish with no variants is unchanged by the variant fold', async () => {
    const rest = await seedOutlet();
    const batter = await Ingredient.create({
      restaurantId: rest._id, name: 'Batter', unit: 'kg', currentStock: 2,
    });
    const dosa = await MenuItem.create({
      restaurantId: rest._id, name: 'Dosa', price: 90, category: 'Mains', isAvailable: true,
    });
    await Recipe.create({
      restaurantId: rest._id, menuItemId: dosa._id,
      ingredients: [{ ingredientId: batter._id, quantity: 200, unit: 'g' }],
    });

    const body = await callEndpoint(rest._id);
    const row = rowFor(body, batter._id).linkedDishes[0];
    assert.equal(row.maxServable, 10);
    assert.equal(row.maxServableVariant, null, 'no sizes, nothing to qualify');
  });

  it('(g) the row says WHICH size the count is in', async () => {
    // The fold changed what the number means. It used to quote the base quantity
    // and so erred low — safe. It now quotes the best size still cookable, so it
    // errs high: an owner whose Biryani sells mostly Full reads "3" and gets two.
    // The size is the missing half of the sentence, and the page has to carry it.
    const rest = await seedOutlet();
    const rice = await Ingredient.create({
      restaurantId: rest._id, name: 'Basmati', unit: 'kg', currentStock: 0.26, // 260 g
    });
    const biryani = await MenuItem.create({
      restaurantId: rest._id, name: 'Biryani', price: 240, category: 'Mains', isAvailable: true,
    });
    await Recipe.create({
      restaurantId: rest._id, menuItemId: biryani._id,
      ingredients: [{
        ingredientId: rice._id, quantity: 100, unit: 'g',
        variantQuantities: [
          { variantKey: 'half', variantLabel: 'Half', quantity: 60 },
          { variantKey: 'full', variantLabel: 'Full', quantity: 100 },
        ],
      }],
    });

    const body = await callEndpoint(rest._id);
    const row = rowFor(body, rice._id).linkedDishes[0];
    // 260 g is four Halves, or two Fulls. "4" alone is a number an operator can act
    // on wrongly; "4 · Half" is not.
    assert.equal(row.maxServable, 4);
    assert.equal(row.maxServableVariant, 'Half');
  });

  it('(h) an over-deducted ingredient reads none, never a negative count', async () => {
    // Stock goes negative when a punch outruns a stock-take. "How many can I still
    // serve" has no answer below none, and the plain path used to print the raw
    // ratio while the sized path clamped — two numbers, one screen.
    const rest = await seedOutlet();
    const batter = await Ingredient.create({
      restaurantId: rest._id, name: 'Batter', unit: 'kg', currentStock: -5,
    });
    const dosa = await MenuItem.create({
      restaurantId: rest._id, name: 'Dosa', price: 90, category: 'Mains', isAvailable: true,
    });
    await Recipe.create({
      restaurantId: rest._id, menuItemId: dosa._id,
      ingredients: [{ ingredientId: batter._id, quantity: 100, unit: 'g' }],
    });

    const body = await callEndpoint(rest._id);
    assert.equal(rowFor(body, batter._id).linkedDishes[0].maxServable, 0);
  });
});
