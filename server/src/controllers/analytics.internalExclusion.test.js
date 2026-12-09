import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, getOverview, getRevenue, getDishes;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  await import('../models/MenuItem.js');
  await import('../models/Customer.js');
  await import('../models/UpsellEvent.js');
  await import('../models/Recipe.js');
  await import('../models/Ingredient.js');
  await import('../models/PurchaseOrder.js');
  ({ getOverview, getRevenue, getDishes } = await import('./analytics.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

async function seedOrders(rid) {
  // same menuItemId on both orders — buildDishMapFromOrders groups by menuItemId,
  // so this is required for the test to actually exercise cross-order aggregation
  const paneerId = new mongoose.Types.ObjectId();
  const now = new Date();
  // real served + SETTLED order — should count
  await Order.create({
    restaurantId: rid,
    orderType: 'counter',
    total: 500,
    status: 'served',
    payment: { status: 'paid', paidAt: now },
    items: [{ menuItemId: paneerId, name: 'Paneer Tikka', quantity: 2, price: 250 }],
  });
  // bogus internal punch — same real items/prices, total forced to 0 — must be excluded
  await Order.create({
    restaurantId: rid,
    orderType: 'counter',
    total: 0,
    status: 'served',
    payment: { status: 'paid', paidAt: now },
    internal: { isInternal: true, reason: 'staff_meal' },
    items: [{ menuItemId: paneerId, name: 'Paneer Tikka', quantity: 2, price: 250 }],
  });
}

describe('analytics.controller internal-punch exclusion (design spec §4)', () => {
  it('getOverview excludes internal punches from revenue and order count', async () => {
    const rid = new mongoose.Types.ObjectId(); const ridStr = String(rid);
    await seedOrders(rid);
    const req = { params: { restaurantId: ridStr }, user: { role: 'owner', restaurantId: ridStr }, query: {} };
    const res = mockRes();
    await getOverview(req, res, (e) => { if (e) throw e; });
    assert.equal(res.body.totalRevenue, 500, 'internal ₹0 punch must not dilute/inflate revenue');
    assert.equal(res.body.orderCount, 1, 'internal punch must not be counted as an order');
  });

  it('getRevenue excludes internal punches', async () => {
    const rid = new mongoose.Types.ObjectId(); const ridStr = String(rid);
    await seedOrders(rid);
    const req = { params: { restaurantId: ridStr }, user: { role: 'owner', restaurantId: ridStr }, query: {} };
    const res = mockRes();
    await getRevenue(req, res, (e) => { if (e) throw e; });
    assert.equal(res.body.totalRevenue, 500);
    assert.equal(res.body.orderCount, 1);
  });

  it('getDishes excludes internal-punch line items from dish revenue', async () => {
    const rid = new mongoose.Types.ObjectId(); const ridStr = String(rid);
    await seedOrders(rid);
    const req = { params: { restaurantId: ridStr }, user: { role: 'owner', restaurantId: ridStr }, query: {} };
    const res = mockRes();
    await getDishes(req, res, (e) => { if (e) throw e; });
    const paneer = res.body.dishes.find((d) => d.name === 'Paneer Tikka');
    // only the real order's items should be counted: qty 2, revenue 500 — not doubled by the internal punch
    assert.equal(paneer.quantity, 2, 'internal punch quantity must not inflate dish quantity');
    assert.equal(paneer.revenue, 500, 'internal punch (real prices, ₹0 total) must not inflate dish revenue');
  });

  it('BUG-004: getDishes excludes a voided line from dish revenue, even though the order itself still counts', async () => {
    // voidOrderItem excludes a cancelled line from order.total, but
    // buildDishMapFromOrders summed every item with no voided check — so a
    // dish cancelled post-settlement kept inflating its own performance
    // numbers here after the order it belonged to had already shrunk.
    const rid = new mongoose.Types.ObjectId(); const ridStr = String(rid);
    const now = new Date();
    const dosaId = new mongoose.Types.ObjectId();
    await Order.create({
      restaurantId: rid,
      orderType: 'counter',
      total: 100, // as voidOrderItem would have recomputed it — live item only
      status: 'served',
      payment: { status: 'paid', paidAt: now },
      items: [
        { menuItemId: dosaId, name: 'Dosa', quantity: 2, price: 50 },
        {
          menuItemId: new mongoose.Types.ObjectId(), name: 'Voided Item', quantity: 3, price: 40,
          billAdjustment: { voided: true, reason: 'cancelled', originalQty: 3, originalPrice: 40, adjustedAt: now },
        },
      ],
    });
    const req = { params: { restaurantId: ridStr }, user: { role: 'owner', restaurantId: ridStr }, query: {} };
    const res = mockRes();
    await getDishes(req, res, (e) => { if (e) throw e; });
    const voided = res.body.dishes.find((d) => d.name === 'Voided Item');
    assert.equal(voided, undefined, 'a voided line must not appear in dish revenue at all: ' + JSON.stringify(res.body.dishes));
    const dosa = res.body.dishes.find((d) => d.name === 'Dosa');
    assert.equal(dosa.quantity, 2);
    assert.equal(dosa.revenue, 100);
  });
});
