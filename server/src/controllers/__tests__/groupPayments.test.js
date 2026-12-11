import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { getGroupPaymentsReport } from '../group.controller.js';

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

function mkRes() {
  return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
}

test('group payments report combines byMethod/bySource/aggregatorSharePct across branches', async () => {
  const now = new Date();
  const rA = await Restaurant.create({
    name: 'A',
    owner: { name: 'o', email: `a${Date.now()}${Math.random()}@x.com`, phone: '1', passwordHash: 'h' },
    settings: { timezone: 'Asia/Kolkata' },
  });
  const rB = await Restaurant.create({
    name: 'B',
    owner: { name: 'o', email: `b${Date.now()}${Math.random()}@x.com`, phone: '2', passwordHash: 'h' },
    settings: { timezone: 'Asia/Kolkata' },
  });

  await Order.create({
    restaurantId: rA._id, status: 'served', total: 300, paymentMethod: 'cash', source: 'direct',
    orderType: 'counter', tableType: 'counter', createdAt: now,
    items: [{ name: 'x', quantity: 1, price: 300 }],
  });
  await Order.create({
    restaurantId: rB._id, status: 'served', total: 200, paymentMethod: 'upi', source: 'swiggy',
    orderType: 'counter', tableType: 'counter', createdAt: now,
    items: [{ name: 'y', quantity: 1, price: 200 }],
  });

  const g = await RestaurantGroup.create({
    name: 'C',
    owner: { name: 'G', email: `g${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'h' },
    branches: [{ restaurantId: rA._id, access: 'full' }, { restaurantId: rB._id, access: 'view' }],
  });

  const ymd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const req = { user: { role: 'group_owner', groupId: String(g._id) }, query: { from: ymd, to: ymd } };
  const res = mkRes();
  await getGroupPaymentsReport(req, res, (e) => { throw e; });

  assert.equal(res.body.combined.byMethod.cash.revenue, 300);
  assert.equal(res.body.combined.bySource.swiggy, 200);
  assert.equal(res.body.combined.aggregatorSharePct, 40);
  assert.equal(res.body.combined.total, 500);
  assert.equal(res.body.branches.length, 2);
  assert.equal(res.body.branches[0].live, true);
  assert.equal(res.body.branches[1].live, true);
});
