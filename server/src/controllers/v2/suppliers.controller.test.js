import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Supplier, Ingredient, SupplierItem, ctrl, prefillLine;
before(async () => {
  process.env.HSN_DEFAULTS_ENABLED = 'true';
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri());
  Supplier = (await import('../../models/Supplier.js')).default;
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  SupplierItem = (await import('../../models/v2/SupplierItem.js')).default;
  ctrl = await import('./suppliers.controller.js');
  ({ prefillLine } = await import('../../services/v2/prefill.js'));
  await SupplierItem.init();
});
after(async () => { delete process.env.HSN_DEFAULTS_ENABLED; await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([Supplier, Ingredient, SupplierItem].map((m) => m.deleteMany({}))); });

const RID = new mongoose.Types.ObjectId();
function mockRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
const run = async (h, { params = {}, body = {}, query = {} } = {}) => {
  const res = mockRes();
  await h({ params: { restaurantId: String(RID), ...params }, body, query, user: { restaurantId: String(RID), id: String(new mongoose.Types.ObjectId()) } }, res, (e) => { throw e; });
  return res;
};

test('create: GSTIN normalised, state derived, unknown fields ignored', async () => {
  const r = await run(ctrl.createSupplier, { body: { name: 'Hyperpure', gstin: '27aaacz1234a1z5', openingBalance: 1200, restaurantId: String(new mongoose.Types.ObjectId()) } });
  assert.equal(r.code, 201);
  assert.equal(r.body.gstin, '27AAACZ1234A1Z5');
  assert.equal(r.body.stateCode, '27');
  assert.equal(r.body.openingBalance, 1200);
  assert.equal(String(r.body.restaurantId), String(RID));
});

test('create/update: invalid GSTIN → 400 with the exact copy; name required', async () => {
  const bad = await run(ctrl.createSupplier, { body: { name: 'X', gstin: 'ABC' } });
  assert.equal(bad.code, 400);
  assert.equal(bad.body.error, 'That GSTIN is not valid');
  assert.equal((await run(ctrl.createSupplier, { body: { name: ' ' } })).code, 400);
  const s = await Supplier.create({ restaurantId: RID, name: 'A' });
  const up = await run(ctrl.updateSupplier, { params: { supplierId: String(s._id) }, body: { gstin: 'nope' } });
  assert.equal(up.code, 400);
  assert.equal(up.body.error, 'That GSTIN is not valid');
});

test('list returns only this restaurant\'s active suppliers; delete is soft', async () => {
  const a = await Supplier.create({ restaurantId: RID, name: 'A' });
  await Supplier.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Other tenant' });
  const del = await run(ctrl.deleteSupplier, { params: { supplierId: String(a._id) } });
  assert.equal(del.code, 200);
  assert.equal((await Supplier.findById(a._id).lean()).isActive, false);
  await Supplier.create({ restaurantId: RID, name: 'B' });
  const list = await run(ctrl.listSuppliers);
  assert.deepEqual(list.body.suppliers.map((s) => s.name), ['B']);
});

test('another tenant\'s supplier is 404 on update, delete and items', async () => {
  const other = await Supplier.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs' });
  for (const h of [ctrl.updateSupplier, ctrl.deleteSupplier, ctrl.listSupplierItems]) {
    const r = await run(h, { params: { supplierId: String(other._id) }, body: { name: 'Hijack' } });
    assert.equal(r.code, 404, h.name);
    assert.equal(r.body.error, 'Supplier not found');
  }
});

test('items lists the supplier\'s memory with ingredient name and unit', async () => {
  const s = await Supplier.create({ restaurantId: RID, name: 'A' });
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
  await SupplierItem.create({ restaurantId: RID, supplierId: s._id, ingredientId: ing._id, lastPrice: 300, purchaseUnit: 'bag', packSize: 10 });
  const r = await run(ctrl.listSupplierItems, { params: { supplierId: String(s._id) } });
  assert.equal(r.body.items.length, 1);
  assert.deepEqual([r.body.items[0].ingredientName, r.body.items[0].ingredientUnit, r.body.items[0].lastPrice], ['Onion', 'kg', 300]);
});

test('prefill order: this supplier → any supplier → ingredient → HSN default → none', async () => {
  const s1 = await Supplier.create({ restaurantId: RID, name: 'S1' });
  const s2 = await Supplier.create({ restaurantId: RID, name: 'S2' });
  const butter = await Ingredient.create({ restaurantId: RID, name: 'Amul Butter', unit: 'g' });
  const ctx = { restaurantId: RID, ingredientId: butter._id };

  let p = await prefillLine({ ...ctx, supplierId: s1._id });
  assert.deepEqual([p.source, p.gstRatePercent, p.hsnCode], ['hsn_default', 5, '0405']);

  await Ingredient.updateOne({ _id: butter._id }, { $set: { gstRatePercent: 12, gstRateSource: 'owner' } });
  p = await prefillLine({ ...ctx, supplierId: s1._id });
  assert.deepEqual([p.source, p.gstRatePercent], ['ingredient', 12]);

  await SupplierItem.create({ restaurantId: RID, supplierId: s2._id, ingredientId: butter._id, mrp: 60, gstRatePercent: 5, lastBilledAt: new Date() });
  p = await prefillLine({ ...ctx, supplierId: s1._id });
  assert.deepEqual([p.source, p.mrp], ['any_supplier_item', 60]);

  await SupplierItem.create({ restaurantId: RID, supplierId: s1._id, ingredientId: butter._id, mrp: 58, gstRatePercent: 5, lastPrice: 52 });
  p = await prefillLine({ ...ctx, supplierId: s1._id });
  assert.deepEqual([p.source, p.mrp, p.lastPrice], ['supplier_item', 58, 52]);

  const lauki = await Ingredient.create({ restaurantId: RID, name: 'Lauki', unit: 'kg', category: 'Other' });
  p = await prefillLine({ restaurantId: RID, supplierId: s1._id, ingredientId: lauki._id });
  assert.equal(p.source, 'none');
});

test('prefill and suggest endpoints', async () => {
  const s = await Supplier.create({ restaurantId: RID, name: 'S' });
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Tomato', unit: 'kg' });
  const p = await run(ctrl.getPrefill, { query: { supplierId: String(s._id), ingredientId: String(ing._id) } });
  assert.equal(p.body.gstRatePercent, 0);
  assert.equal((await run(ctrl.getPrefill, { query: { ingredientId: 'bad' } })).code, 400);
  const sug = await run(ctrl.gstSuggest, { query: { name: 'Fresh milk 1L' } });
  assert.equal(sug.body.suggestion.ratePercent, 0);
  assert.equal(sug.body.enabled, true);
  const none = await run(ctrl.gstSuggest, { query: { name: 'xyz' } });
  assert.equal(none.body.suggestion, null);
  const rates = await run(ctrl.gstRates);
  assert.ok(rates.body.rates.includes(18));
  assert.ok(rates.body.rows.length > 10);
  assert.equal(rates.body.meta.ownerReviewed, false);
  assert.equal(rates.body.enabled, true);
});

// Defaults stay off until the HSN table is owner-reviewed (HSN_TABLE_META.ownerReviewed).
async function withDefaultsOff(fn) {
  delete process.env.HSN_DEFAULTS_ENABLED;
  try { return await fn(); } finally { process.env.HSN_DEFAULTS_ENABLED = 'true'; }
}

test('defaults disabled: suggest answers null + enabled:false, rates says enabled:false, prefill skips hsn_default', async () => {
  await withDefaultsOff(async () => {
    const sug = await run(ctrl.gstSuggest, { query: { name: 'Fresh milk 1L' } });
    assert.deepEqual(sug.body, { suggestion: null, enabled: false });
    const rates = await run(ctrl.gstRates);
    assert.equal(rates.body.enabled, false);
    const butter = await Ingredient.create({ restaurantId: RID, name: 'Amul Butter', unit: 'g' });
    const p = await prefillLine({ restaurantId: RID, ingredientId: butter._id });
    assert.deepEqual([p.source, p.gstRatePercent, p.hsnCode], ['none', null, null]);
  });
});

test('payment terms: stores whole days 0–365, blank clears, anything else is refused', async () => {
  const created = await run(ctrl.createSupplier, { body: { name: 'Terms Co', paymentTermsDays: '15' } });
  assert.equal(created.code, 201);
  assert.equal(created.body.paymentTermsDays, 15);
  const id = String(created.body._id);
  const cleared = await run(ctrl.updateSupplier, { params: { supplierId: id }, body: { paymentTermsDays: '' } });
  assert.equal(cleared.body.paymentTermsDays, null);
  for (const bad of [-1, 366, 2.5, 'abc']) {
    const r = await run(ctrl.updateSupplier, { params: { supplierId: id }, body: { paymentTermsDays: bad } });
    assert.equal(r.code, 400, `value ${bad}`);
    assert.equal(r.body.error, 'Payment terms must be whole days from 0 to 365');
  }
});
