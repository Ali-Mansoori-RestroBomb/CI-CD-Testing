/**
 * categoryIcons.test.js — owner-chosen icons for the customer app's category row.
 *
 * Behind Restaurant.flags.categoryIcons (default off): with it off the endpoint
 * is a 404 and the public menu carries no icons, so the app keeps today's row.
 *
 * Run:
 *   cd server && node --test src/controllers/categoryIcons.test.js
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import { setCategoryIcon } from './menu.controller.js';
import { getPublicMenu } from './public.controller.js';
import { CATEGORY_ICON_KEYS } from '../utils/categoryIcons.js';

function mockRes() {
  const r = { _status: 200, _json: undefined,
    status(c) { r._status = c; return r; }, json(d) { r._json = d; return r; },
    set() { return r; }, setHeader() { return r; } };
  return r;
}
async function call(fn, req) {
  const res = mockRes(); let err;
  await fn(req, res, (e) => { err = e; });
  if (err) { res._status = err.status || 500; res._json = { error: err.message }; }
  return res;
}

let mongod; let rid;
const req = (body, asRid = rid) => ({ params: { restaurantId: String(rid) }, user: { restaurantId: asRid, role: 'owner' }, body });

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { dbName: 'test_categoryicons' });
  const r = await Restaurant.create({ name: 'Icon Cafe', segment: 'cafe', plan: { tier: 'growth', isActive: true },
    owner: { name: 'O', email: `o_${Date.now()}@x.com`, phone: '9999999990', passwordHash: 'x' } });
  rid = r._id;
  await MenuItem.create({ restaurantId: rid, name: 'Latte', category: 'Coffee', price: 150 });
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.categoryIcons': true }, $unset: { 'settings.categoryIcons': 1 } });
});

describe('PUT /menu/category-icon', () => {
  it('is a 404 while the flag is off, and writes nothing', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.categoryIcons': false } });
    const res = await call(setCategoryIcon, req({ category: 'Coffee', icon: 'coffee' }));
    assert.equal(res._status, 404);
    const r = await Restaurant.findById(rid).lean();
    assert.equal(r.settings?.categoryIcons?.length ?? 0, 0);
  });

  it('sets, replaces and clears one category without touching the others', async () => {
    await call(setCategoryIcon, req({ category: 'Coffee', icon: 'coffee' }));
    await call(setCategoryIcon, req({ category: 'Pastries', icon: 'pastry' }));
    let res = await call(setCategoryIcon, req({ category: 'Coffee', icon: 'tea' }));
    assert.equal(res._status, 200);
    assert.deepEqual(res._json.categoryIcons, { Pastries: 'pastry', Coffee: 'tea' });
    res = await call(setCategoryIcon, req({ category: 'Coffee', icon: null }));
    assert.deepEqual(res._json.categoryIcons, { Pastries: 'pastry' });
  });

  it('refuses an icon that is not in the set', async () => {
    const res = await call(setCategoryIcon, req({ category: 'Coffee', icon: '<svg onload=x>' }));
    assert.equal(res._status, 400);
  });

  it('refuses a missing or over-long category name', async () => {
    assert.equal((await call(setCategoryIcon, req({ category: '  ', icon: 'coffee' })))._status, 400);
    assert.equal((await call(setCategoryIcon, req({ category: 'x'.repeat(81), icon: 'coffee' })))._status, 400);
  });

  it('stores names a Mongo map could not hold, and never reads them as field paths', async () => {
    await call(setCategoryIcon, req({ category: 'St. Patrick', icon: 'mocktail' }));
    const res = await call(setCategoryIcon, req({ category: '$settings', icon: 'plate' }));
    assert.equal(res._status, 200);
    assert.deepEqual(res._json.categoryIcons, { 'St. Patrick': 'mocktail', $settings: 'plate' });
  });

  it("refuses another store's restaurant id", async () => {
    const res = await call(setCategoryIcon, req({ category: 'Coffee', icon: 'coffee' }, new mongoose.Types.ObjectId()));
    assert.equal(res._status, 403);
  });

  it('every key in the set is a plain lower-case word', () => {
    assert.ok(CATEGORY_ICON_KEYS.length >= 20);
    for (const k of CATEGORY_ICON_KEYS) assert.match(k, /^[a-z]+$/);
  });
});

describe('public menu', () => {
  it('carries no icons while the flag is off', async () => {
    await call(setCategoryIcon, req({ category: 'Coffee', icon: 'coffee' }));
    await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.categoryIcons': false } });
    const res = await call(getPublicMenu, { params: { restaurantId: String(rid) }, query: {}, headers: {} });
    assert.equal(res._status, 200);
    assert.equal(res._json.settings.categoryIcons, undefined);
  });

  it('sends the chosen icons as a name → icon map with the flag on', async () => {
    await call(setCategoryIcon, req({ category: 'Coffee', icon: 'coffee' }));
    const res = await call(getPublicMenu, { params: { restaurantId: String(rid) }, query: {}, headers: {} });
    assert.deepEqual(res._json.settings.categoryIcons, { Coffee: 'coffee' });
  });

  it('sends an empty map (not undefined) with the flag on and nothing chosen, so the app still draws the new row', async () => {
    const res = await call(getPublicMenu, { params: { restaurantId: String(rid) }, query: {}, headers: {} });
    assert.deepEqual(res._json.settings.categoryIcons, {});
  });
});
