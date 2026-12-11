import test, { before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import RestaurantGroup from '../models/RestaurantGroup.js';
import Offer from '../models/Offer.js';
import { createGroupOffers } from './group.controller.js';

// The chain controller spreads the request body into createOfferForRestaurant.
// This proves the four scalar fields survive that spread and reach the stored
// document — if someone later replaces the spread with an explicit field list,
// this goes red instead of the fields silently vanishing on the way down.

let mongod;
let groupId;
const RID = new mongoose.Types.ObjectId();

before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

beforeEach(async () => {
  await RestaurantGroup.deleteMany({});
  await Offer.deleteMany({});
  const g = await RestaurantGroup.create({
    name: 'Nine Teas',
    owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9000000000', passwordHash: 'x' },
    branches: [{ restaurantId: RID, access: 'full' }],
  });
  groupId = g._id;
});

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}

test('the chain fan-out forwards minOrderAmount, maxUses, dailyWindow and days', async () => {
  const req = {
    user: { groupId: String(groupId), id: String(groupId) },
    body: {
      restaurantIds: [String(RID)],
      label: 'Happy hour', type: 'percentage', value: 10,
      startAt: '2026-08-12', endAt: '2026-08-19',
      minOrderAmount: 500, maxUses: 100,
      dailyWindow: { start: 960, end: 1080 },
      days: [1, 2, 3, 4, 5],
    },
    headers: {},
  };
  const res = mockRes();
  await createGroupOffers(req, res, (e) => { throw e; });

  assert.equal(res.body.created.length, 1);
  const offer = await Offer.findOne({ restaurantId: RID });
  assert.equal(offer.minOrderAmount, 500);
  assert.equal(offer.maxUses, 100);
  assert.equal(offer.dailyWindow.start, 960);
  assert.equal(offer.dailyWindow.end, 1080);
  assert.deepEqual([...offer.days], [1, 2, 3, 4, 5]);
});

test('an offer with none of them stores none of them', async () => {
  const req = {
    user: { groupId: String(groupId), id: String(groupId) },
    body: {
      restaurantIds: [String(RID)],
      label: 'Plain', type: 'percentage', value: 10,
      startAt: '2026-08-12', endAt: '2026-08-19',
    },
    headers: {},
  };
  await createGroupOffers(req, mockRes(), (e) => { throw e; });
  const offer = await Offer.findOne({ restaurantId: RID });
  assert.equal(offer.minOrderAmount, undefined);
  assert.equal(offer.maxUses, undefined);
  assert.equal(offer.dailyWindow?.start, undefined);
  assert.equal(offer.days, undefined);
});
