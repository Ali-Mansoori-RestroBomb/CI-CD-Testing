import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import RestaurantGroup from '../models/RestaurantGroup.js';
import MenuItem from '../models/MenuItem.js';
import Offer from '../models/Offer.js';
import { createGroupOffers } from './group.controller.js';

let mongod;
let groupId;
const RID_A = new mongoose.Types.ObjectId();
const RID_B = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

beforeEach(async () => {
  await RestaurantGroup.deleteMany({});
  await MenuItem.deleteMany({});
  await Offer.deleteMany({});
  const g = await RestaurantGroup.create({
    name: 'Nine Teas',
    owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9000000000', passwordHash: 'x' },
    branches: [{ restaurantId: RID_A, access: 'full' }, { restaurantId: RID_B, access: 'full' }],
  });
  groupId = g._id;
  await MenuItem.create([
    { restaurantId: RID_A, name: 'Masala Chai', price: 40, category: 'B' },
    { restaurantId: RID_A, name: 'Veg Puff', price: 30, category: 'S' },
    { restaurantId: RID_B, name: 'Masala Chai', price: 40, category: 'B' },
  ]);
});

const BOTH = () => [String(RID_A), String(RID_B)];
const req = (body) => ({ user: { groupId: String(groupId), id: String(groupId) }, body, headers: {} });
function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const boom = (e) => { throw e; };
const BASE = { label: 'X', startAt: '2026-08-12', endAt: '2026-08-19' };

test('an item-scoped offer lands on each branch own item id', async () => {
  const res = mockRes();
  await createGroupOffers(req({ ...BASE, type: 'percentage', value: 10, itemNames: ['Masala Chai'], restaurantIds: BOTH() }), res, boom);
  assert.equal(res.body.created.length, 2);
  const a = await Offer.findOne({ restaurantId: RID_A });
  const b = await Offer.findOne({ restaurantId: RID_B });
  const chaiA = await MenuItem.findOne({ restaurantId: RID_A, name: 'Masala Chai' });
  const chaiB = await MenuItem.findOne({ restaurantId: RID_B, name: 'Masala Chai' });
  assert.equal(String(a.itemIds[0]), String(chaiA._id));
  assert.equal(String(b.itemIds[0]), String(chaiB._id));
  assert.notEqual(String(a.itemIds[0]), String(b.itemIds[0]));
});

test('a combo skips the branch that cannot make it, and publishes to the one that can', async () => {
  const res = mockRes();
  await createGroupOffers(req({
    ...BASE, type: 'combo', comboPrice: 60,
    comboItems: [{ name: 'Masala Chai', qty: 1 }, { name: 'Veg Puff', qty: 1 }],
    restaurantIds: BOTH(),
  }), res, boom);
  assert.deepEqual(res.body.created.map((c) => c.restaurantId), [String(RID_A)]);
  const skip = res.body.skipped.find((s) => s.restaurantId === String(RID_B));
  assert.equal(skip.reason, 'combo-incomplete');
  assert.deepEqual(skip.missing, ['Veg Puff']);
  assert.equal(await Offer.countDocuments({ restaurantId: RID_B }), 0);
});

test('an item-scoped offer matching nothing is skipped, never published chain-wide', async () => {
  const res = mockRes();
  await createGroupOffers(req({ ...BASE, type: 'percentage', value: 10, itemNames: ['Samosa'], restaurantIds: BOTH() }), res, boom);
  assert.equal(res.body.created.length, 0);
  assert.equal(res.body.skipped.length, 2);
  assert.equal(res.body.skipped[0].reason, 'no-items-matched');
  assert.equal(await Offer.countDocuments({}), 0);
});

test('ids in the request body are ignored — only names decide the dish', async () => {
  const foreign = new mongoose.Types.ObjectId();
  const res = mockRes();
  await createGroupOffers(req({
    ...BASE, type: 'percentage', value: 10,
    itemNames: ['Masala Chai'], itemIds: [String(foreign)],
    restaurantIds: [String(RID_A)],
  }), res, boom);
  const a = await Offer.findOne({ restaurantId: RID_A });
  assert.equal(a.itemIds.length, 1);
  assert.notEqual(String(a.itemIds[0]), String(foreign));
});

test('a partial item-scoped match publishes and reports the shortfall', async () => {
  const res = mockRes();
  await createGroupOffers(req({
    ...BASE, type: 'percentage', value: 10,
    itemNames: ['Masala Chai', 'Samosa'], restaurantIds: [String(RID_A)],
  }), res, boom);
  assert.equal(res.body.created.length, 1);
  assert.deepEqual(res.body.created[0].missing, ['Samosa']);
  assert.equal(res.body.created[0].matched, 1);
});

test('a combo priced above a branch own sum lands in failed, not created', async () => {
  // createOfferForRestaurant requires comboPrice < that branch's price sum.
  // Chai 40 + Puff 30 = 70 in branch A, so 100 must be refused.
  const res = mockRes();
  await createGroupOffers(req({
    ...BASE, type: 'combo', comboPrice: 100,
    comboItems: [{ name: 'Masala Chai', qty: 1 }, { name: 'Veg Puff', qty: 1 }],
    restaurantIds: [String(RID_A)],
  }), res, boom);
  assert.equal(res.body.created.length, 0);
  assert.equal(res.body.failed.length, 1);
  assert.match(res.body.failed[0].error, /less than sum/i);
});

test('a plain chain-wide percentage offer still works exactly as before', async () => {
  const res = mockRes();
  await createGroupOffers(req({ ...BASE, type: 'percentage', value: 10, restaurantIds: BOTH() }), res, boom);
  assert.equal(res.body.created.length, 2);
  const a = await Offer.findOne({ restaurantId: RID_A });
  assert.equal(a.itemIds, undefined);
  assert.equal(a.value, 10);
});
