import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Order, MenuItem, Table, TableSession, createManualOrder, createOrder;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: MenuItem } = await import('../models/MenuItem.js'));
  ({ default: Table } = await import('../models/Table.js'));
  ({ default: TableSession } = await import('../models/TableSession.js'));
  await import('../models/Restaurant.js'); await import('../models/StockLog.js'); await import('../models/Ingredient.js');
  ({ createManualOrder, createOrder } = await import('./order.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

async function seed() {
  const rid = new mongoose.Types.ObjectId();
  await mongoose.connection.collection('restaurants').insertOne({ _id: rid, name: 'X', settings: {} });
  const table = await Table.create({ restaurantId: rid, tableNumber: 5, tableType: 'dine_in', isActive: true, qrToken: `t_${rid}_5` });
  const mi = await MenuItem.create({ restaurantId: rid, name: 'Tea', price: 50, category: 'Bev', isAvailable: true });
  return { rid, table, mi };
}
function req(rid, table, mi) {
  return {
    params: { restaurantId: String(rid) },
    user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'manager', name: 'M' },
    app: { get: () => null },
    body: { orderType: 'dine_in', tableId: String(table._id), items: [{ menuItemId: String(mi._id), name: 'Tea', price: 50, quantity: 1 }] },
  };
}

describe('createManualOrder check numbering', () => {
  it('first round → base number, checkNumber null, session stamped', async () => {
    const { rid, table, mi } = await seed();
    const res = mockRes();
    await createManualOrder(req(rid, table, mi), res, (e) => { if (e) throw e; });
    assert.ok(res.statusCode < 400, JSON.stringify(res.body));
    const o = await Order.findOne({ restaurantId: rid }).lean();
    assert.match(o.orderNumber, /^ORD-\d+$/);
    assert.ok(!o.checkNumber);          // base order → fallback = orderNumber
    assert.equal(o.roundSeq, 1);
    const sess = await TableSession.findOne({ restaurantId: rid, tableId: table._id }).lean();
    assert.equal(sess.checkNumber, o.orderNumber);
    assert.equal(sess.roundCount, 1);
  });

  it('second round on the same table → suffixed number sharing the check, base counter NOT advanced', async () => {
    const { rid, table, mi } = await seed();
    await createManualOrder(req(rid, table, mi), mockRes(), (e) => { if (e) throw e; }); // round 1
    await createManualOrder(req(rid, table, mi), mockRes(), (e) => { if (e) throw e; }); // round 2
    const orders = await Order.find({ restaurantId: rid }).sort({ createdAt: 1 }).lean();
    assert.equal(orders.length, 2);
    const base = orders[0].orderNumber;                 // e.g. ORD-0001
    assert.equal(orders[1].orderNumber, `${base}-2`);   // round 2 suffixed
    assert.equal(orders[1].checkNumber, base);
    assert.equal(orders[1].roundSeq, 2);
  });

  it('a different table gets the very next base number — no skip', async () => {
    const { rid, table, mi } = await seed();
    await createManualOrder(req(rid, table, mi), mockRes(), (e) => { if (e) throw e; }); // table5 round1 = ORD-0001
    await createManualOrder(req(rid, table, mi), mockRes(), (e) => { if (e) throw e; }); // table5 round2 = ORD-0001-2 (no base bump)
    const table2 = await Table.create({ restaurantId: rid, tableNumber: 6, tableType: 'dine_in', isActive: true, qrToken: `t_${rid}_6` });
    await createManualOrder(req(rid, table2, mi), mockRes(), (e) => { if (e) throw e; });
    const t2order = await Order.findOne({ restaurantId: rid, tableNumber: 6 }).lean();
    assert.equal(t2order.orderNumber, 'ORD-0002'); // NOT ORD-0003 — round 2 did not consume a base number
  });

  it('a counter order is standalone — never suffixed, checkNumber null', async () => {
    const { rid, mi } = await seed();
    const r = { params: { restaurantId: String(rid) }, user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'manager', name: 'M' }, app: { get: () => null },
      body: { orderType: 'counter', items: [{ menuItemId: String(mi._id), name: 'Tea', price: 50, quantity: 1 }] } };
    await createManualOrder(r, mockRes(), (e) => { if (e) throw e; });
    const o = await Order.findOne({ restaurantId: rid, orderType: 'counter' }).lean();
    assert.match(o.orderNumber, /^ORD-\d+$/);
    assert.ok(!o.checkNumber);
  });
});

// PWA public-order path (customer-facing, no auth) — shares the same session-based
// check numbering as the Fast POS / manual-order path above.
function pwaReq(rid, table, mi, overrides = {}) {
  return {
    body: {
      restaurantId: String(rid),
      tableToken: table.qrToken,
      orderType: 'dine_in',
      items: [{ menuItemId: String(mi._id), name: 'Tea', price: 50, quantity: 1 }],
      ...overrides,
    },
    app: { get: () => null },
  };
}

describe('createOrder (PWA) check numbering', () => {
  it('second round on the same table via PWA → suffixed number sharing the check', async () => {
    const { rid, table, mi } = await seed();

    const res1 = mockRes();
    await createOrder(pwaReq(rid, table, mi), res1, (e) => { if (e) throw e; });
    assert.ok(res1.statusCode < 400, JSON.stringify(res1.body));

    const res2 = mockRes();
    await createOrder(pwaReq(rid, table, mi), res2, (e) => { if (e) throw e; });
    assert.ok(res2.statusCode < 400, JSON.stringify(res2.body));

    const orders = await Order.find({ restaurantId: rid }).sort({ createdAt: 1 }).lean();
    assert.equal(orders.length, 2);
    const base = orders[0].orderNumber;                 // e.g. ORD-0001
    assert.match(base, /^ORD-\d+$/);
    assert.ok(!orders[0].checkNumber);                  // first round → no checkNumber on the order itself
    assert.equal(orders[1].orderNumber, `${base}-2`);   // round 2 suffixed
    assert.equal(orders[1].checkNumber, base);
    assert.equal(orders[1].roundSeq, 2);

    const sess = await TableSession.findOne({ restaurantId: rid, tableId: table._id }).lean();
    assert.equal(sess.checkNumber, base);
    assert.equal(sess.roundCount, 2);
  });
});
