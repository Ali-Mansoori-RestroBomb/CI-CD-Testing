import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, ctrl, stock;
before(async () => {
  process.env.HSN_DEFAULTS_ENABLED = 'true';
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri());
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  ctrl = await import('./ingredient.controller.js');
  stock = await import('./stock.controller.js');
});
after(async () => { delete process.env.HSN_DEFAULTS_ENABLED; await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Ingredient.deleteMany({}); });

const RID = new mongoose.Types.ObjectId();
function mockRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
const run = async (h, { params = {}, body = {}, query = {} } = {}) => {
  const res = mockRes();
  await h({ params: { restaurantId: String(RID), ...params }, body, query, user: { restaurantId: String(RID), id: String(new mongoose.Types.ObjectId()) } }, res, (e) => { throw e; });
  return res;
};

test('create suggests HSN + GST from the name (source hsn_default)', async () => {
  const r = await run(ctrl.createIngredientHandler, { body: { name: 'Tomato', unit: 'kg' } });
  assert.equal(r.code, 201);
  const doc = await Ingredient.findById(r.body._id).lean();
  assert.deepEqual([doc.hsnCode, doc.gstRatePercent, doc.gstRateSource], ['0702', 0, 'hsn_default']);
});

test('create with an explicit rate stores it as the owner\'s', async () => {
  const r = await run(ctrl.createIngredientHandler, { body: { name: 'Tomato', unit: 'kg', gstRatePercent: 5, hsnCode: '0702' } });
  const doc = await Ingredient.findById(r.body._id).lean();
  assert.deepEqual([doc.gstRatePercent, doc.gstRateSource], [5, 'owner']);
});

test('create/update refuse a bad rate or HSN with the exact copy', async () => {
  const a = await run(ctrl.createIngredientHandler, { body: { name: 'X', unit: 'kg', gstRatePercent: 7 } });
  assert.deepEqual([a.code, a.body.error], [400, 'GST rate must be one of 0, 0.25, 3, 5, 12, 18, 28 or 40']);
  const b = await run(ctrl.createIngredientHandler, { body: { name: 'X', unit: 'kg', hsnCode: '12' } });
  assert.deepEqual([b.code, b.body.error], [400, 'HSN code must be 4 to 8 digits']);
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Y', unit: 'kg' });
  const c = await run(ctrl.updateIngredient, { params: { ingredientId: String(ing._id) }, body: { gstRatePercent: 'abc' } });
  assert.equal(c.code, 400);
});

test('update sets owner source; null clears the rate and the source', async () => {
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', gstRatePercent: 0, gstRateSource: 'hsn_default' });
  await run(ctrl.updateIngredient, { params: { ingredientId: String(ing._id) }, body: { gstRatePercent: 5 } });
  let doc = await Ingredient.findById(ing._id).lean();
  assert.deepEqual([doc.gstRatePercent, doc.gstRateSource], [5, 'owner']);
  await run(ctrl.updateIngredient, { params: { ingredientId: String(ing._id) }, body: { gstRatePercent: null } });
  doc = await Ingredient.findById(ing._id).lean();
  assert.deepEqual([doc.gstRatePercent, doc.gstRateSource], [null, null]);
});

test('an unrelated edit does not touch GST', async () => {
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', gstRatePercent: 5, gstRateSource: 'owner' });
  await run(ctrl.updateIngredient, { params: { ingredientId: String(ing._id) }, body: { par: 4 } });
  const doc = await Ingredient.findById(ing._id).lean();
  assert.deepEqual([doc.gstRatePercent, doc.gstRateSource], [5, 'owner']);
});

test('listStock rows carry the GST fields', async () => {
  await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', hsnCode: '0703', gstRatePercent: 0, gstRateSource: 'hsn_default' });
  const r = await run(stock.listStock);
  const row = r.body.rows.find((x) => x.name === 'Onion');
  assert.deepEqual([row.hsnCode, row.gstRatePercent, row.gstRateSource], ['0703', 0, 'hsn_default']);
});

// Defaults stay off until the HSN table is owner-reviewed (HSN_TABLE_META.ownerReviewed).
async function withDefaultsOff(fn) {
  delete process.env.HSN_DEFAULTS_ENABLED;
  try { return await fn(); } finally { process.env.HSN_DEFAULTS_ENABLED = 'true'; }
}

test('defaults disabled: create writes no default (no rate, no source, no HSN)', async () => {
  await withDefaultsOff(async () => {
    const r = await run(ctrl.createIngredientHandler, { body: { name: 'Tomato', unit: 'kg' } });
    assert.equal(r.code, 201);
    const doc = await Ingredient.findById(r.body._id).lean();
    assert.deepEqual([doc.hsnCode ?? null, doc.gstRatePercent, doc.gstRateSource], [null, null, null]);
  });
});
