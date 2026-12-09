import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import { getGroupGst } from '../groupFinance.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
function mkRes() { return { code: 200, body: null, status(c){this.code=c;return this;}, json(b){this.body=b;return this;} }; }

test('group GST consolidates per-branch by GSTIN + combined total', async () => {
  const now = new Date();
  const rA = await Restaurant.create({
    name: 'A',
    owner: { name: 'o', email: `a${Date.now()}${Math.random()}@x.com`, phone: '1', passwordHash: 'h' },
    settings: { timezone: 'Asia/Kolkata' },
    gstin: '27ABCDE1234F1Z5',
  });
  await Order.create({ restaurantId: rA._id, status: 'served', total: 1000, orderType: 'counter', tableType: 'counter', createdAt: now, items: [{ name: 'x', quantity: 1, price: 1000 }] });
  const g = await RestaurantGroup.create({ name: 'C', owner: { name: 'G', email: `g${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'h' }, branches: [{ restaurantId: rA._id, access: 'full' }] });
  const ymd = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const res = mkRes();
  await getGroupGst({ user: { role: 'group_owner', groupId: String(g._id) }, query: { from: ymd, to: ymd } }, res, (e) => { throw e; });

  assert.ok('taxable' in res.body.combined);
  assert.ok('totalTax' in res.body.combined);
  assert.equal(res.body.branches.length, 1);
  assert.equal(res.body.branches[0].gstin, '27ABCDE1234F1Z5');
});
