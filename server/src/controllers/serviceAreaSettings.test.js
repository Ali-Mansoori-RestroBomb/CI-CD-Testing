/**
 * Service areas are typed by an owner and then used to address printers, so junk
 * here routes real food nowhere. A blank key would be stored and then matched.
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

const seed = () => Restaurant.create({
  name: 'Kathiyawadi',
  owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '9999999999', passwordHash: 'h' },
});

async function patchAreas(r, serviceAreas) {
  const req = { user: { restaurantId: r._id.toString(), id: r._id.toString() }, body: { settings: { serviceAreas } } };
  const res = { status() { return this; }, json() { return this; } };
  await patchMe(req, res, (e) => { if (e) throw e; });
  const doc = await Restaurant.findById(r._id).lean();
  return doc.settings.serviceAreas;
}

test('stores an area with both printer keys', async () => {
  const r = await seed();
  const [a] = await patchAreas(r, [{ name: 'AC Hall 1', billPrinterKey: 'area-ac-hall-1', kotFallbackKey: 'area-ac-hall-1' }]);
  assert.equal(a.name, 'AC Hall 1');
  assert.equal(a.billPrinterKey, 'area-ac-hall-1');
  assert.equal(a.kotFallbackKey, 'area-ac-hall-1');
});

test('trims names and drops duplicates and blanks', async () => {
  const r = await seed();
  const areas = await patchAreas(r, [
    { name: '  AC Hall 1  ' }, { name: 'AC Hall 1' }, { name: '' }, { name: '   ' }, { name: 42 },
  ]);
  assert.deepEqual(areas.map((a) => a.name), ['AC Hall 1']);
});

test('a blank printer key is dropped, not stored as an empty string', async () => {
  // Stored as '' it would be a truthy-looking routing target that addresses nothing.
  const r = await seed();
  const [a] = await patchAreas(r, [{ name: 'Bar', billPrinterKey: '   ', kotFallbackKey: '' }]);
  assert.equal(a.billPrinterKey, undefined);
  assert.equal(a.kotFallbackKey, undefined);
});

test('printer keys are capped at 40 characters', async () => {
  const r = await seed();
  const [a] = await patchAreas(r, [{ name: 'Bar', billPrinterKey: 'k'.repeat(80) }]);
  assert.equal(a.billPrinterKey.length, 40);
});

test('junk in place of the list is treated as no areas', async () => {
  const r = await seed();
  const req = { user: { restaurantId: r._id.toString(), id: r._id.toString() }, body: { settings: { serviceAreas: 'nope' } } };
  const res = { status() { return this; }, json() { return this; } };
  await patchMe(req, res, (e) => { if (e) throw e; });
  const doc = await Restaurant.findById(r._id).lean();
  assert.equal(doc.settings.serviceAreas?.length ?? 0, 0);
});

test('the routing flag defaults to off', async () => {
  const r = await seed();
  const doc = await Restaurant.findById(r._id).lean();
  assert.notEqual(doc.flags?.areaPrinterRouting, true);
});
