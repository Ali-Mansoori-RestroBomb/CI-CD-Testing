import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, MenuItem, Recipe, createManualOrder;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: MenuItem } = await import('../models/MenuItem.js'));
  ({ default: Recipe } = await import('../models/Recipe.js'));
  await import('../models/Ingredient.js'); await import('../models/Restaurant.js');
  await import('../models/Table.js'); await import('../models/TableSession.js'); await import('../models/StockLog.js');
  ({ createManualOrder } = await import('./order.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('createManualOrder internal punch', () => {
  it('creates a ₹0 internal order with reason/staff/values, excluded from sale', async () => {
    const rid = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'X', settings: {} });
    const mi = await MenuItem.create({ restaurantId: rid, name: 'Tea', price: 90, category: 'Bev', isAvailable: true });
    await Recipe.create({ restaurantId: rid, menuItemId: mi._id, calculatedCost: 40, ingredients: [] });
    const staffId = new mongoose.Types.ObjectId();
    const req = {
      params: { restaurantId: String(rid) },
      user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'manager', name: 'Mgr' },
      app: { get: () => null },
      body: {
        orderType: 'counter',
        items: [{ menuItemId: String(mi._id), name: 'Tea', price: 90, quantity: 2 }],
        internal: { isInternal: true, reason: 'staff_meal', staffId: String(staffId), staffName: 'Ramesh' },
      },
    };
    const res = mockRes();
    await createManualOrder(req, res, (e) => { if (e) throw e; });
    assert.ok(res.statusCode < 400, JSON.stringify(res.body));
    const o = await Order.findOne({ restaurantId: rid }).lean();
    assert.equal(o.total, 0);
    assert.equal(o.internal.isInternal, true);
    assert.equal(o.internal.reason, 'staff_meal');
    assert.equal(o.internal.staffName, 'Ramesh');
    assert.equal(o.internal.menuValue, 180);   // 90*2
    assert.equal(o.internal.costValue, 80);     // 40*2
    assert.equal(o.payment.status, 'paid');
  });

  it('ignores paymentMethod sent alongside an internal punch — stays free', async () => {
    const rid = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'X', settings: {} });
    const mi = await MenuItem.create({ restaurantId: rid, name: 'Tea', price: 90, category: 'Bev', isAvailable: true });
    await Recipe.create({ restaurantId: rid, menuItemId: mi._id, calculatedCost: 40, ingredients: [] });
    const staffId = new mongoose.Types.ObjectId();
    const req = {
      params: { restaurantId: String(rid) },
      user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'manager', name: 'Mgr' },
      app: { get: () => null },
      body: {
        orderType: 'counter',
        items: [{ menuItemId: String(mi._id), name: 'Tea', price: 90, quantity: 2 }],
        internal: { isInternal: true, reason: 'staff_meal', staffId: String(staffId), staffName: 'Ramesh' },
        paymentMethod: 'cash',
      },
    };
    const res = mockRes();
    await createManualOrder(req, res, (e) => { if (e) throw e; });
    assert.ok(res.statusCode < 400, JSON.stringify(res.body));
    const o = await Order.findOne({ restaurantId: rid }).lean();
    assert.equal(o.total, 0);
    assert.equal(o.paymentMethod, null);
    assert.equal(o.payment.status, 'paid');
    assert.ok(!o.payment.amount);
  });

  it('stays standalone — an internal punch from a dine-in table never occupies it', async () => {
    const rid = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'X', settings: {} });
    const Table = mongoose.model('Table');
    const TableSession = mongoose.model('TableSession');
    const table = await Table.create({ restaurantId: rid, tableNumber: 2, tableType: 'dine_in', isActive: true, qrToken: `t_${rid}_2` });
    const mi = await MenuItem.create({ restaurantId: rid, name: 'Tea', price: 90, category: 'Bev', isAvailable: true });
    const req = {
      params: { restaurantId: String(rid) },
      user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'manager', name: 'Mgr' },
      app: { get: () => null },
      body: {
        orderType: 'dine_in', tableId: String(table._id),
        items: [{ menuItemId: String(mi._id), name: 'Tea', price: 90, quantity: 1 }],
        internal: { isInternal: true, reason: 'complimentary', staffId: String(new mongoose.Types.ObjectId()), staffName: 'Sita' },
      },
    };
    const res = mockRes();
    await createManualOrder(req, res, (e) => { if (e) throw e; });
    assert.ok(res.statusCode < 400, JSON.stringify(res.body));
    const o = await Order.findOne({ restaurantId: rid, 'internal.isInternal': true }).lean();
    assert.equal(o.orderType, 'counter');   // routed standalone, not dine_in
    assert.ok(!o.sessionId, 'internal punch must not create/join a table session');
    const sess = await TableSession.findOne({ restaurantId: rid, tableId: table._id });
    assert.equal(sess, null, 'the dine-in table must stay free (no session)');
  });

  it('allows an UNAVAILABLE item on a bogus punch (comp/staff meal of an out-of-stock item)', async () => {
    const rid = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'X', settings: {} });
    const mi = await MenuItem.create({ restaurantId: rid, name: 'Cappuccino', price: 180, category: 'Bev', isAvailable: false });
    const req = {
      params: { restaurantId: String(rid) },
      user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'manager', name: 'Mgr' },
      app: { get: () => null },
      body: {
        orderType: 'counter',
        items: [{ menuItemId: String(mi._id), name: 'Cappuccino', price: 180, quantity: 1 }],
        internal: { isInternal: true, reason: 'complimentary', staffId: String(new mongoose.Types.ObjectId()), staffName: 'Sita' },
      },
    };
    const res = mockRes();
    await createManualOrder(req, res, (e) => { if (e) throw e; });
    assert.ok(res.statusCode < 400, `should punch an unavailable item, got: ${JSON.stringify(res.body)}`);
    const o = await Order.findOne({ restaurantId: rid, 'internal.isInternal': true }).lean();
    assert.ok(o, 'internal order should be created even though the item is unavailable');
    assert.equal(o.total, 0);
  });

  it('rejects an internal punch with no reason', async () => {
    const rid = new mongoose.Types.ObjectId();
    await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'X', settings: {} });
    const mi = await MenuItem.create({ restaurantId: rid, name: 'Tea', price: 90, category: 'Bev', isAvailable: true });
    const req = {
      params: { restaurantId: String(rid) },
      user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'manager', name: 'M' },
      app: { get: () => null },
      body: { orderType: 'counter', items: [{ menuItemId: String(mi._id), name: 'Tea', price: 90, quantity: 1 }],
        internal: { isInternal: true, staffId: String(new mongoose.Types.ObjectId()) } },
    };
    const res = mockRes();
    await createManualOrder(req, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 400);
  });
});
