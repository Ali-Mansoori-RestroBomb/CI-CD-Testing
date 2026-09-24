/**
 * A station claims courses, whole categories, and individual dishes — all three,
 * additively. This pins how the settings PATCH stores the two new lists.
 *
 * Junk here is not cosmetic: an unparseable ObjectId in menuItemIds would throw
 * on save and lose the owner's whole station edit, and a stray blank category
 * would claim every line whose category is missing.
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import { patchMe } from './restaurant.controller.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Restaurant.deleteMany({}); });

function mockReqRes(restaurantId, body) {
  const req = { user: { restaurantId, id: restaurantId }, body };
  const res = { status(){ return this; }, json(){ return this; } };
  return { req, res };
}

const seed = () => Restaurant.create({
  name: 'Cafe',
  segment: 'cafe',
  owner: { name: 'Owner', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '9999999999', passwordHash: 'hash' },
});

const patchStations = async (r, stations) => {
  const { req, res } = mockReqRes(r._id.toString(), { settings: { kitchen: { stations } } });
  await patchMe(req, res, (e) => { if (e) throw e; });
  const doc = await Restaurant.findById(r._id).lean();
  return doc.settings.kitchen.stations;
};

test('a station stores the categories and dishes it claims', async () => {
  const r = await seed();
  const dish = new mongoose.Types.ObjectId();
  const [s] = await patchStations(r, [{
    name: 'Coffee', chefCount: 2, courseOrders: [5],
    categories: ['Hot Coffee', 'Cold Coffee'],
    menuItemIds: [dish.toString()],
  }]);
  assert.deepEqual(s.categories, ['Hot Coffee', 'Cold Coffee']);
  assert.deepEqual(s.menuItemIds.map(String), [dish.toString()]);
  assert.deepEqual(s.courseOrders, [5], 'courses are unaffected — the three are additive');
});

test('category names are trimmed and deduped, blanks dropped', async () => {
  const r = await seed();
  const [s] = await patchStations(r, [{
    name: 'Coffee', categories: ['  Hot Coffee  ', 'Hot Coffee', '', '   ', 42, null],
  }]);
  assert.deepEqual(s.categories, ['Hot Coffee']);
});

test('an unparseable dish id is dropped instead of throwing away the whole edit', async () => {
  const r = await seed();
  const good = new mongoose.Types.ObjectId();
  const [s] = await patchStations(r, [{
    name: 'Coffee', menuItemIds: ['not-an-id', good.toString(), good.toString(), null],
  }]);
  assert.deepEqual(s.menuItemIds.map(String), [good.toString()], 'valid id kept once, junk gone');
});

test('a station that claims neither is stored exactly as it always was', async () => {
  const r = await seed();
  const [s] = await patchStations(r, [{ name: 'Tandoor', courseOrders: [1], chefCount: 3 }]);
  assert.deepEqual(s.courseOrders, [1]);
  assert.equal(s.chefCount, 3);
  assert.equal(s.categories?.length ?? 0, 0);
  assert.equal(s.menuItemIds?.length ?? 0, 0);
});

test('junk in place of a list is treated as an empty list, not a crash', async () => {
  const r = await seed();
  const [s] = await patchStations(r, [{ name: 'Coffee', categories: 'Hot Coffee', menuItemIds: 'abc' }]);
  assert.equal(s.categories?.length ?? 0, 0);
  assert.equal(s.menuItemIds?.length ?? 0, 0);
});
