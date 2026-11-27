/**
 * dishInfo.test.js — allergens, a "may contain" note and nutrition on a dish,
 * shown in the customer app behind Restaurant.flags.allergensNutrition.
 *
 * Run: cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/dishInfo.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import { createItem, updateItem } from './menu.controller.js';
import { getPublicMenu } from './public.controller.js';
import { ALLERGEN_KEYS, normalizeAllergens, normalizeNutrition } from '../utils/dishInfo.js';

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

describe('normalizeAllergens', () => {
  it('maps the usual words onto the 14 standard allergens, once each', () => {
    assert.deepEqual(normalizeAllergens(['Dairy', 'milk', 'Nuts', 'Wheat', 'prawns', 'Soya', 'eggs']),
      ['milk', 'treenut', 'gluten', 'crustacean', 'soy', 'egg']);
  });
  it('keeps something outside the list as written, trimmed, instead of dropping it', () => {
    assert.deepEqual(normalizeAllergens([' Kiwi ', 'peanut']), ['Kiwi', 'peanut']);
  });
  it('drops blanks and caps length and count', () => {
    const out = normalizeAllergens(['', '   ', 'x'.repeat(80), ...Array.from({ length: 40 }, (_, i) => `thing${i}`)]);
    assert.ok(out.length <= 20);
    assert.ok(out.every((a) => a.length <= 40));
  });
  it('the standard list has 14 allergens', () => assert.equal(ALLERGEN_KEYS.length, 14));
});

describe('normalizeNutrition', () => {
  it('keeps numbers, rounds to one decimal, and drops empty fields', () => {
    const r = normalizeNutrition({ servingSize: ' 250 g ', calories: '320', protein: 12.345, carbs: '', fat: null });
    assert.deepEqual(r, { ok: true, value: { servingSize: '250 g', calories: 320, protein: 12.3 } });
  });
  it('nothing filled in means no nutrition at all', () => {
    assert.deepEqual(normalizeNutrition({ calories: '', servingSize: '  ' }), { ok: true, value: null });
  });
  it('refuses a negative or non-number value, naming the field', () => {
    const r = normalizeNutrition({ calories: -5 });
    assert.equal(r.ok, false); assert.match(r.error, /calories/i);
    assert.equal(normalizeNutrition({ protein: 'lots' }).ok, false);
  });
  it('refuses absurd values', () => {
    assert.equal(normalizeNutrition({ calories: 50000 }).ok, false);
  });
});

let mongod; let rid;
const asOwner = (body, params = {}) => ({ params: { restaurantId: String(rid), ...params }, user: { restaurantId: rid, role: 'owner' }, body });

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { dbName: 'test_dishinfo' });
  const r = await Restaurant.create({ name: 'Info Cafe', segment: 'cafe', plan: { tier: 'growth', isActive: true },
    owner: { name: 'O', email: `o_${Date.now()}@x.com`, phone: '9999999991', passwordHash: 'x' } });
  rid = r._id;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

describe('saving a dish', () => {
  let itemId;
  it('create stores allergens as standard keys, the note and the nutrition', async () => {
    const res = await call(createItem, asOwner({ name: 'Brownie', category: 'Desserts', price: 200,
      allergens: ['Dairy', 'egg', 'Wheat'], allergenNote: '  May contain traces of nuts ',
      nutrition: { servingSize: '1 piece', calories: 410, sugar: 32 } }));
    assert.equal(res._status, 201, JSON.stringify(res._json));
    itemId = res._json._id;
    const it = await MenuItem.findById(itemId).lean();
    assert.deepEqual(it.allergens, ['milk', 'egg', 'gluten']);
    assert.equal(it.allergenNote, 'May contain traces of nuts');
    assert.deepEqual(it.nutrition, { servingSize: '1 piece', calories: 410, sugar: 32 });
  });

  it('update replaces them, and empty nutrition removes it', async () => {
    const res = await call(updateItem, asOwner({ allergens: ['peanut'], nutrition: { calories: '' }, allergenNote: '' }, { itemId: String(itemId) }));
    assert.equal(res._status, 200, JSON.stringify(res._json));
    const it = await MenuItem.findById(itemId).lean();
    assert.deepEqual(it.allergens, ['peanut']);
    assert.equal(it.nutrition, undefined);
    assert.equal(it.allergenNote, undefined);
  });

  it('a bad nutrition value is a 400 and saves nothing', async () => {
    const res = await call(updateItem, asOwner({ nutrition: { calories: -1 }, name: 'Changed' }, { itemId: String(itemId) }));
    assert.equal(res._status, 400);
    assert.equal((await MenuItem.findById(itemId).lean()).name, 'Brownie');
  });

  it('an update that does not mention them leaves them alone', async () => {
    await call(updateItem, asOwner({ nutrition: { calories: 400 } }, { itemId: String(itemId) }));
    await call(updateItem, asOwner({ price: 220 }, { itemId: String(itemId) }));
    const it = await MenuItem.findById(itemId).lean();
    assert.deepEqual(it.allergens, ['peanut']);
    assert.equal(it.nutrition.calories, 400);
  });
});

describe('customer menu', () => {
  const menu = () => call(getPublicMenu, { params: { restaurantId: String(rid) }, query: {}, headers: {} });

  it('carries no allergens, note or nutrition while the flag is off', async () => {
    const res = await menu();
    assert.equal(res._status, 200);
    const b = res._json.items.find((i) => i.name === 'Brownie');
    assert.equal(b.allergens, undefined);
    assert.equal(b.nutrition, undefined);
    assert.equal(b.allergenNote, undefined);
  });

  it('carries them with the flag on', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.allergensNutrition': true } });
    await MenuItem.updateOne({ restaurantId: rid, name: 'Brownie' }, { $set: { allergenNote: 'May contain nuts' } });
    const b = (await menu())._json.items.find((i) => i.name === 'Brownie');
    assert.deepEqual(b.allergens, ['peanut']);
    assert.equal(b.allergenNote, 'May contain nuts');
    assert.equal(b.nutrition.calories, 400);
  });
});
