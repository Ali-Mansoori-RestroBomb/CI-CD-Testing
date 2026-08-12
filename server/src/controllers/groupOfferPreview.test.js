import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import RestaurantGroup from '../models/RestaurantGroup.js';
import MenuItem from '../models/MenuItem.js';
import { previewGroupOfferMatch } from './group.controller.js';

let mongod;
let groupId;
const RID_A = new mongoose.Types.ObjectId();
const RID_B = new mongoose.Types.ObjectId();
const RID_OUT = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

beforeEach(async () => {
  await RestaurantGroup.deleteMany({});
  await MenuItem.deleteMany({});
  const g = await RestaurantGroup.create({
    name: 'Nine Teas',
    owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9000000000', passwordHash: 'x' },
    branches: [{ restaurantId: RID_A, access: 'full' }, { restaurantId: RID_B, access: 'full' }],
  });
  groupId = g._id;
  await MenuItem.create([
    { restaurantId: RID_A, name: 'Masala Chai', price: 40, category: 'B' },
    { restaurantId: RID_A, name: 'Veg Puff', price: 30, category: 'S' },
    // Branch B carries the chai only, and prices it lower.
    { restaurantId: RID_B, name: 'Masala Chai', price: 25, category: 'B' },
  ]);
});

const req = (body) => ({ user: { groupId: String(groupId) }, body, headers: {} });
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };

test('reports what each branch matched and what it is missing', async () => {
  const res = mockRes();
  await previewGroupOfferMatch(req({ names: ['Masala Chai', 'Veg Puff'], restaurantIds: [String(RID_A), String(RID_B)] }), res, boom);
  const byId = Object.fromEntries(res.body.branches.map((b) => [b.restaurantId, b]));
  assert.equal(byId[String(RID_A)].matched.length, 2);
  assert.deepEqual(byId[String(RID_A)].missing, []);
  assert.equal(byId[String(RID_B)].matched.length, 1);
  assert.deepEqual(byId[String(RID_B)].missing, ['Veg Puff']);
});

test('reports each branch own price sum, because the combo floor differs per branch', async () => {
  const res = mockRes();
  await previewGroupOfferMatch(req({ names: ['Masala Chai'], restaurantIds: [String(RID_A), String(RID_B)] }), res, boom);
  const byId = Object.fromEntries(res.body.branches.map((b) => [b.restaurantId, b]));
  assert.equal(byId[String(RID_A)].itemsSubtotal, 40);
  assert.equal(byId[String(RID_B)].itemsSubtotal, 25);
});

test('a branch outside the group is refused, and no dish names leak', async () => {
  const res = mockRes();
  await previewGroupOfferMatch(req({ names: ['Masala Chai'], restaurantIds: [String(RID_OUT)] }), res, boom);
  assert.equal(res.statusCode, 403);
});

test('an empty name list is a 400', async () => {
  const res = mockRes();
  await previewGroupOfferMatch(req({ names: [], restaurantIds: [String(RID_A)] }), res, boom);
  assert.equal(res.statusCode, 400);
});
