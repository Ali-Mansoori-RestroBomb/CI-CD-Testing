import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, SupplierItem, backfillSupplierItems, backfillIngredientGst;
before(async () => {
  process.env.HSN_DEFAULTS_ENABLED = 'true';
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri());
  Ingredient = (await import('../models/v2/Ingredient.js')).default;
  SupplierItem = (await import('../models/v2/SupplierItem.js')).default;
  await SupplierItem.init();
  ({ backfillSupplierItems } = await import('./backfill-supplier-items.js'));
  ({ backfillIngredientGst } = await import('./backfill-ingredient-gst.js'));
});
after(async () => { delete process.env.HSN_DEFAULTS_ENABLED; await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([Ingredient.deleteMany({}), SupplierItem.deleteMany({})]); });

const RID = new mongoose.Types.ObjectId();

test('supplier items: one per ingredient with a supplier; idempotent; skips made items', async () => {
  const sup = new mongoose.Types.ObjectId();
  await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', supplierId: sup, cost: 30, packSize: 10, purchaseUnit: 'bag' });
  await Ingredient.create({ restaurantId: RID, name: 'Gravy', unit: 'kg', kind: 'made', supplierId: sup });
  await Ingredient.create({ restaurantId: RID, name: 'Salt', unit: 'kg' });
  const first = await backfillSupplierItems({ apply: true });
  assert.equal(first.created, 1);
  const si = await SupplierItem.findOne({}).lean();
  assert.deepEqual([si.lastPrice, si.lastPricePerStockUnit, si.purchaseUnit, si.packSize, si.isPreferred, si.supplierItemName], [300, 30, 'bag', 10, true, 'Onion']);
  const second = await backfillSupplierItems({ apply: true });
  assert.equal(second.created, 0);
  assert.equal(await SupplierItem.countDocuments(), 1);
});

test('dry run writes nothing', async () => {
  await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', supplierId: new mongoose.Types.ObjectId() });
  const r = await backfillSupplierItems({ apply: false });
  assert.equal(r.created, 1);
  assert.equal(await SupplierItem.countDocuments(), 0);
  const g = await backfillIngredientGst({ apply: false });
  assert.equal(g.suggested, 1);
  assert.equal((await Ingredient.findOne({}).lean()).gstRatePercent, null);
});

test('ingredient GST: suggests where empty, never overwrites an owner rate', async () => {
  await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
  await Ingredient.create({ restaurantId: RID, name: 'Butter', unit: 'g', gstRatePercent: 12, gstRateSource: 'owner' });
  await Ingredient.create({ restaurantId: RID, name: 'Mystery', unit: 'kg' });
  const r = await backfillIngredientGst({ apply: true });
  assert.deepEqual([r.suggested, r.skipped], [1, 2]);
  const onion = await Ingredient.findOne({ name: 'Onion' }).lean();
  const butter = await Ingredient.findOne({ name: 'Butter' }).lean();
  assert.deepEqual([onion.gstRatePercent, onion.gstRateSource], [0, 'hsn_default']);
  assert.deepEqual([butter.gstRatePercent, butter.gstRateSource], [12, 'owner']);
});

// Defaults stay off until the HSN table is owner-reviewed (HSN_TABLE_META.ownerReviewed).
async function withDefaultsOff(fn) {
  delete process.env.HSN_DEFAULTS_ENABLED;
  try { return await fn(); } finally { process.env.HSN_DEFAULTS_ENABLED = 'true'; }
}

test('ingredient GST: --apply refuses while defaults are disabled; dry run still reports', async () => {
  await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
  await withDefaultsOff(async () => {
    await assert.rejects(() => backfillIngredientGst({ apply: true }), /GST defaults are disabled/);
    const dry = await backfillIngredientGst({ apply: false });
    assert.equal(dry.suggested, 1);
    assert.equal(dry.defaultsEnabled, false);
  });
  assert.equal((await Ingredient.findOne({}).lean()).gstRatePercent, null);
});
