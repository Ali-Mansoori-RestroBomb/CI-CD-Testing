import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let mongod, Ingredient, SupplierItem, Restaurant, backfillSupplierItems, backfillIngredientGst, parseArgs, snapshotDir;
before(async () => {
  process.env.HSN_DEFAULTS_ENABLED = 'true';
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri());
  Ingredient = (await import('../models/v2/Ingredient.js')).default;
  SupplierItem = (await import('../models/v2/SupplierItem.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  await SupplierItem.init();
  ({ backfillSupplierItems } = await import('./backfill-supplier-items.js'));
  ({ backfillIngredientGst } = await import('./backfill-ingredient-gst.js'));
  ({ parseArgs } = await import('./backfillCli.js'));
});
after(async () => { delete process.env.HSN_DEFAULTS_ENABLED; await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Ingredient.deleteMany({}), SupplierItem.deleteMany({}), Restaurant.collection.deleteMany({})]);
  // Every --apply in this file writes its rollback snapshot to a throwaway dir.
  snapshotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'backfill-snap-'));
});
const snapshots = () => fs.readdirSync(snapshotDir);

const RID = new mongoose.Types.ObjectId();

test('supplier items: one per ingredient with a supplier; idempotent; skips made items', async () => {
  const sup = new mongoose.Types.ObjectId();
  await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', supplierId: sup, cost: 30, packSize: 10, purchaseUnit: 'bag' });
  await Ingredient.create({ restaurantId: RID, name: 'Gravy', unit: 'kg', kind: 'made', supplierId: sup });
  await Ingredient.create({ restaurantId: RID, name: 'Salt', unit: 'kg' });
  const first = await backfillSupplierItems({ apply: true, snapshotDir });
  assert.equal(first.created, 1);
  const si = await SupplierItem.findOne({}).lean();
  assert.deepEqual([si.lastPrice, si.lastPricePerStockUnit, si.purchaseUnit, si.packSize, si.isPreferred, si.supplierItemName], [300, 30, 'bag', 10, true, 'Onion']);
  const second = await backfillSupplierItems({ apply: true, snapshotDir });
  assert.equal(second.created, 0);
  assert.equal(await SupplierItem.countDocuments(), 1);
});

test('dry run writes nothing', async () => {
  await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', supplierId: new mongoose.Types.ObjectId() });
  const r = await backfillSupplierItems({ apply: false, snapshotDir });
  assert.equal(r.created, 1);
  assert.equal(await SupplierItem.countDocuments(), 0);
  const g = await backfillIngredientGst({ apply: false, snapshotDir });
  assert.equal(g.suggested, 1);
  assert.deepEqual(snapshots(), [], 'a dry run writes no snapshot');
  assert.equal(r.snapshotPath, null);
  assert.equal(g.snapshotPath, null);
  assert.equal((await Ingredient.findOne({}).lean()).gstRatePercent, null);
});

test('ingredient GST: suggests where empty, never overwrites an owner rate', async () => {
  await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg' });
  await Ingredient.create({ restaurantId: RID, name: 'Butter', unit: 'g', gstRatePercent: 12, gstRateSource: 'owner' });
  await Ingredient.create({ restaurantId: RID, name: 'Mystery', unit: 'kg' });
  const r = await backfillIngredientGst({ apply: true, snapshotDir });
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
    await assert.rejects(() => backfillIngredientGst({ apply: true, snapshotDir }), /GST defaults are disabled/);
    const dry = await backfillIngredientGst({ apply: false });
    assert.equal(dry.suggested, 1);
    assert.equal(dry.defaultsEnabled, false);
  });
  assert.equal((await Ingredient.findOne({}).lean()).gstRatePercent, null);
});

test('both backfills report counts per restaurant, with the restaurant name', async () => {
  const A = new mongoose.Types.ObjectId(); const B = new mongoose.Types.ObjectId();
  await Restaurant.collection.insertMany([{ _id: A, name: 'Andheri', owner: { email: 'a@x.test' } }, { _id: B, name: 'Bandra', owner: { email: 'b@x.test' } }]);
  const sup = new mongoose.Types.ObjectId();
  await Ingredient.create({ restaurantId: A, name: 'Onion', unit: 'kg', supplierId: sup });
  await Ingredient.create({ restaurantId: A, name: 'Tomato', unit: 'kg', supplierId: sup });
  await Ingredient.create({ restaurantId: B, name: 'Potato', unit: 'kg', supplierId: sup });
  await Ingredient.create({ restaurantId: B, name: 'Mystery', unit: 'kg' });
  const si = await backfillSupplierItems({ apply: false });
  const byName = (rows) => Object.fromEntries(rows.map((x) => [x.name, [String(x.restaurantId), x.count]]));
  assert.deepEqual(byName(si.byRestaurant), { Andheri: [String(A), 2], Bandra: [String(B), 1] });
  const g = await backfillIngredientGst({ apply: false });
  assert.deepEqual(byName(g.byRestaurant), { Andheri: [String(A), 2], Bandra: [String(B), 1] });
  const onlyB = await backfillSupplierItems({ apply: false, restaurantId: String(B) });
  assert.deepEqual(byName(onlyB.byRestaurant), { Bandra: [String(B), 1] });
});

test('GST --apply writes a rollback snapshot of the before-values it changes', async () => {
  const onion = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', hsnCode: '0703' });
  await Ingredient.create({ restaurantId: RID, name: 'Butter', unit: 'g', gstRatePercent: 12, gstRateSource: 'owner' });
  const r = await backfillIngredientGst({ apply: true, snapshotDir });
  assert.equal(snapshots().length, 1);
  assert.match(snapshots()[0], /^backfill-ingredient-gst-.+\.json$/);
  assert.equal(r.snapshotPath, path.join(snapshotDir, snapshots()[0]));
  const snap = JSON.parse(fs.readFileSync(r.snapshotPath, 'utf8'));
  assert.deepEqual(snap.rows, [{ _id: String(onion._id), hsnCode: '0703', gstRatePercent: null, gstRateSource: null }]);
});

test('supplier-items --apply writes a snapshot of the keys it inserts', async () => {
  const sup = new mongoose.Types.ObjectId();
  const onion = await Ingredient.create({ restaurantId: RID, name: 'Onion', unit: 'kg', supplierId: sup });
  const r = await backfillSupplierItems({ apply: true, snapshotDir });
  assert.equal(snapshots().length, 1);
  assert.match(snapshots()[0], /^backfill-supplier-items-.+\.json$/);
  const snap = JSON.parse(fs.readFileSync(r.snapshotPath, 'utf8'));
  assert.deepEqual(snap.rows, [{ restaurantId: String(RID), supplierId: String(sup), ingredientId: String(onion._id) }]);
});

test('parseArgs: --apply and --restaurant, refusing a missing, flag-like or invalid id', () => {
  const id = String(new mongoose.Types.ObjectId());
  assert.deepEqual(parseArgs([]), { apply: false, restaurantId: null });
  assert.deepEqual(parseArgs(['--apply', '--restaurant', id]), { apply: true, restaurantId: id });
  assert.throws(() => parseArgs(['--restaurant']), /--restaurant needs a restaurant id/);
  assert.throws(() => parseArgs(['--restaurant', '--apply']), /--restaurant needs a restaurant id/);
  assert.throws(() => parseArgs(['--restaurant', 'abc']), /not a valid restaurant id/);
  assert.throws(() => parseArgs(['--restaurant', 'aaaaaaaaaaaa']), /not a valid restaurant id/);
});

test('parseArgs: --restaurant=<id> is the same as --restaurant <id>', () => {
  const id = String(new mongoose.Types.ObjectId());
  assert.deepEqual(parseArgs(['--restaurant=' + id]), { apply: false, restaurantId: id });
  assert.deepEqual(parseArgs(['--apply', `--restaurant=${id}`]), { apply: true, restaurantId: id });
  assert.deepEqual(parseArgs(['--restaurant', id, '--apply']), { apply: true, restaurantId: id });
});

test('parseArgs: a typo or bad value never widens the run to every outlet', () => {
  const id = String(new mongoose.Types.ObjectId());
  assert.throws(() => parseArgs(['--restaurant=']), /needs a restaurant id/);
  assert.throws(() => parseArgs(['--restaurant=abc']), /not a valid restaurant id/);
  assert.throws(() => parseArgs([`--resturant=${id}`]), /Unknown argument "--resturant=/);
  assert.throws(() => parseArgs(['--resturant', id]), /Unknown argument "--resturant"/);
  assert.throws(() => parseArgs(['--restaurant', '--apply']), /needs a restaurant id/);
  assert.throws(() => parseArgs([`--restaurant=${id}`, `--restaurant=${id}`]), /more than once/);
  assert.deepEqual(parseArgs(['--dry-run']), { apply: false, restaurantId: null });
  assert.deepEqual(parseArgs([]), { apply: false, restaurantId: null });
});
