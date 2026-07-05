import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('offline leases', () => {
  let mongod, Restaurant, Order, NumberLease, DailyCounter, ctrl;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    NumberLease = (await import('../models/NumberLease.js')).default;
    DailyCounter = (await import('../models/DailyCounter.js')).default;
    ctrl = await import('./offline.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({}), NumberLease.deleteMany({}), DailyCounter.deleteMany({})]);
  });

  function res() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
  const mkR = () => Restaurant.create({ name: 'R', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe', lastInvoiceNumber: 40 });
  const req = (rid, body = {}) => ({ user: { restaurantId: rid.toString() }, body });
  const mkOrder = (rid, over = {}) => Order.create({ restaurantId: rid, orderType: 'counter', items: [{ name: 'x', quantity: 1, price: 10 }], total: 10, ...over });

  test('dispenses disjoint ranges; order numbers start after existing max', async () => {
    const r = await mkR();
    await mkOrder(r._id, { orderNumber: 'ORD-0007' });
    const rs = res();
    await ctrl.dispenseLeases(req(r._id, { deviceId: 'dev1', size: 50 }), rs, (e) => { if (e) throw e; });
    assert.equal(rs.code, 201);
    assert.equal(rs.body.orderNumberRange.start, 8);
    assert.equal(rs.body.orderNumberRange.end, 57);
    assert.equal(rs.body.invoiceNumberRange.start, 41);
    assert.equal(rs.body.invoiceNumberRange.end, 90);
    assert.equal(rs.body.tokenNumberRange.end - rs.body.tokenNumberRange.start, 49);
    assert.equal(await NumberLease.countDocuments({ restaurantId: r._id, status: 'active' }), 1);
  });

  test('a second lease is disjoint from the first', async () => {
    const r = await mkR();
    const a = res(); await ctrl.dispenseLeases(req(r._id, { size: 100 }), a, (e) => { if (e) throw e; });
    const b = res(); await ctrl.dispenseLeases(req(r._id, { size: 100 }), b, (e) => { if (e) throw e; });
    assert.equal(a.body.orderNumberRange.end + 1, b.body.orderNumberRange.start);
    assert.ok(b.body.invoiceNumberRange.start > a.body.invoiceNumberRange.end);
  });

  test('an online order after a lease skips past the reserved range', async () => {
    const r = await mkR();
    await ctrl.dispenseLeases(req(r._id, { size: 100 }), res(), (e) => { if (e) throw e; }); // reserves ORD-0001..0100
    const o = await mkOrder(r._id);
    assert.equal(o.orderNumber, 'ORD-0101');
  });
});
