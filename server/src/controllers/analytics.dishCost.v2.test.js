import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, MenuItem, Restaurant, LegacyRecipe, IngredientV2, RecipeV2;
let getDishProfitability, getMenuMatrix, __clearFlagCache;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: MenuItem } = await import('../models/MenuItem.js'));
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  ({ default: LegacyRecipe } = await import('../models/Recipe.js'));
  await import('../models/Customer.js');
  await import('../models/UpsellEvent.js');
  await import('../models/Ingredient.js');
  await import('../models/PurchaseOrder.js');
  ({ default: IngredientV2 } = await import('../models/v2/Ingredient.js'));
  ({ default: RecipeV2 } = await import('../models/v2/Recipe.js'));
  ({ getDishProfitability, getMenuMatrix } = await import('./analytics.controller.js'));
  ({ __clearFlagCache } = await import('../services/v2/inventoryFlag.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => {
  for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  __clearFlagCache();
});

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

function ownerFixture() {
  return {
    name: 'Owner', email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999', passwordHash: 'x',
  };
}

async function seedV2Outlet() {
  const restaurant = await Restaurant.create({ name: 'Outlet', owner: ownerFixture(), flags: { inventoryV2: true } });
  const rid = restaurant._id;
  const ridStr = String(rid);

  const menuItem = await MenuItem.create({ restaurantId: rid, name: 'Paneer Tikka', price: 120, category: 'Mains', isAvailable: true });

  // stale legacy recipe — must be ignored on a v2 outlet
  await LegacyRecipe.create({ restaurantId: rid, menuItemId: menuItem._id, calculatedCost: 99, ingredients: [] });

  // v2 item recipe: 200g onion @ cost 34/kg, yieldPercent 85, + 1 bun @ 8 → cost 16
  const onion = await IngredientV2.create({ restaurantId: rid, name: 'Onion', unit: 'kg', cost: 34, yieldPercent: 85 });
  const bun = await IngredientV2.create({ restaurantId: rid, name: 'Bun', unit: 'piece', cost: 8 });
  await RecipeV2.create({
    restaurantId: rid,
    scope: 'item',
    match: String(menuItem._id),
    lines: [
      { ingredientId: onion._id, qty: 200, unit: 'g' },
      { ingredientId: bun._id, qty: 1, unit: 'piece' },
    ],
  });

  // a paid, served order inside getDishProfitability/getMenuMatrix's default (no from/to) window
  await Order.create({
    restaurantId: rid,
    orderType: 'counter',
    total: 360,
    status: 'served',
    payment: { status: 'paid', paidAt: new Date() },
    items: [{ menuItemId: menuItem._id, name: 'Paneer Tikka', quantity: 3, price: 120 }],
  });

  return { rid, ridStr, menuItem };
}

describe('dish-margin readers use dishCostMap (v2)', () => {
  it('getDishProfitability costs the dish at the v2 recipe cost (16/portion), not the stale legacy 99', async () => {
    const { ridStr } = await seedV2Outlet();
    const req = { params: { restaurantId: ridStr }, user: { role: 'owner', restaurantId: ridStr }, query: {} };
    const res = mockRes();
    await getDishProfitability(req, res, (e) => { if (e) throw e; });

    const dish = res.body.find((d) => d.name === 'Paneer Tikka');
    assert.ok(dish, `expected a Paneer Tikka row: ${JSON.stringify(res.body)}`);
    assert.equal(dish.costPerUnit, 16);
    assert.equal(dish.totalCost, 48); // 16 × 3
    assert.equal(dish.totalRevenue, 360); // 120 × 3
    assert.equal(dish.profit, 312); // 360 - 48
  });

  it('getMenuMatrix contributes at the v2 recipe cost (16/portion), not the stale legacy 99', async () => {
    const { ridStr } = await seedV2Outlet();
    const req = { params: { restaurantId: ridStr }, user: { role: 'owner', restaurantId: ridStr }, query: {} };
    const res = mockRes();
    await getMenuMatrix(req, res, (e) => { if (e) throw e; });

    const dish = res.body.matrix.find((d) => d.name === 'Paneer Tikka');
    assert.ok(dish, `expected a Paneer Tikka row: ${JSON.stringify(res.body)}`);
    // contribution = (price - cost) × qty = (120 - 16) × 3 = 312; legacy cost 99 would give 63.
    assert.equal(dish.contribution, 312);
  });
});
