import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { getGroupSummary } from '../group.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c){ this.code=c; return this; }, json(b){ this.body=b; return this; } }; }

test('getGroupSummary sums two branches', async () => {
  const now = new Date();
  const rA = await Restaurant.create({ name: 'A', city: 'Mumbai', owner: { name:'o', email:`a${Date.now()}@x.com`, phone:'1', passwordHash:'h' }, settings: { timezone: 'Asia/Kolkata' } });
  const rB = await Restaurant.create({ name: 'B', city: 'Pune', owner: { name:'o', email:`b${Date.now()}@x.com`, phone:'2', passwordHash:'h' }, settings: { timezone: 'Asia/Kolkata' } });
  await Order.create([
    { restaurantId: rA._id, status: 'served', total: 300, paymentMethod: 'cash', orderType: 'dine_in', createdAt: now, items: [{ name: 'X', quantity: 1, price: 300 }] },
    { restaurantId: rB._id, status: 'served', total: 200, paymentMethod: 'upi', orderType: 'dine_in', createdAt: now, items: [{ name: 'X', quantity: 1, price: 200 }] },
  ]);
  const g = await RestaurantGroup.create({ name:'C', owner:{ name:'G', email:`g${Date.now()}@x.com`, phone:'9', passwordHash:'h' }, branches: [{ restaurantId: rA._id, access:'full' }, { restaurantId: rB._id, access:'view' }] });
  const req = { user: { role: 'group_owner', groupId: String(g._id) }, query: {} };
  const res = mkRes();
  await getGroupSummary(req, res, (e) => { throw e; });
  assert.equal(res.body.totals.branchCount, 2);
  assert.equal(res.body.totals.sales, 500);
  assert.equal(res.body.totals.orders, 2);
  const names = res.body.branches.map(b => b.name).sort();
  assert.deepEqual(names, ['A', 'B']);
  assert.equal(res.body.topItems[0].name, 'X');
  assert.equal(res.body.topItems[0].qty, 2);
});
