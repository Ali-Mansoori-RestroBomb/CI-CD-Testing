import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import RestaurantGroup from '../models/RestaurantGroup.js';
import MenuItem from '../models/MenuItem.js';
import { getGroupOfferItems } from './group.controller.js';

let mongod;
let groupId;
const RID_IN = new mongoose.Types.ObjectId();
const RID_OUT = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

beforeEach(async () => {
  await RestaurantGroup.deleteMany({});
  await MenuItem.deleteMany({});
  const g = await RestaurantGroup.create({
    name: 'Nine Teas',
    owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9000000000', passwordHash: 'x' },
    branches: [{ restaurantId: RID_IN, access: 'full' }],
  });
  groupId = g._id;
  await MenuItem.create([
    { restaurantId: RID_IN, name: 'Veg Puff', price: 30, category: 'Snacks' },
    { restaurantId: RID_IN, name: 'Masala Chai', price: 40, category: 'Beverages' },
    { restaurantId: RID_OUT, name: 'Secret Dish', price: 99, category: 'Other' },
  ]);
});

const req = (rid) => ({ user: { groupId: String(groupId) }, query: { rid: String(rid) }, headers: {} });
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

test('returns that branch menu, sorted by name', async () => {
  const res = mockRes();
  await getGroupOfferItems(req(RID_IN), res, boom);
  assert.deepEqual(res.body.items.map((i) => i.name), ['Masala Chai', 'Veg Puff']);
  assert.equal(res.body.items[0].price, 40);
});

test('a branch outside the group is refused, and leaks no dish names', async () => {
  const res = mockRes();
  await getGroupOfferItems(req(RID_OUT), res, boom);
  assert.equal(res.statusCode, 403);
  assert.equal(JSON.stringify(res.body).includes('Secret Dish'), false);
});

test('a missing rid is a 400, not a crash', async () => {
  const res = mockRes();
  await getGroupOfferItems({ user: { groupId: String(groupId) }, query: {}, headers: {} }, res, boom);
  assert.equal(res.statusCode, 400);
});
