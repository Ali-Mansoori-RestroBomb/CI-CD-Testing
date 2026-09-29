import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, Recipe, StockLog, ledger, report;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockReportTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  ledger = await import('./stockLedger.service.js');
  report = await import('./stockReport.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Ingredient.deleteMany({});
  await StockLog.deleteMany({});
  await Recipe.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();
// Fixed report window used by every test in this file (task-7-brief.md Step 1).
const WINDOW = { start: new Date('2026-09-01T00:00:00Z'), end: new Date('2026-09-02T00:00:00Z') };

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });

/** The invariant is the spine — assert it after every mutation, in every test. */
async function assertInvariant(rid = RID) {
  const result = await ledger.verifyLedgerInvariant(rid);
  assert.equal(result.ok, true, `ledger drift: ${JSON.stringify(result.mismatches)}`);
}

/**
 * Apply one ledger change through the real mutator, then pin the resulting
 * row's createdAt so it lands where the test needs it relative to WINDOW.
 * Backdating a row changes no quantity, so the invariant still holds.
 */
async function addRow(ingredientId, delta, type, referenceType, unitCost, createdAt) {
  const meta = { type };
  if (referenceType) meta.referenceType = referenceType;
  if (type === 'waste') meta.reason = 'spoilage';
  await ledger.applyStockChange(RID, [{ ingredientId, delta, unitCost }], meta);
  const query = { ingredientId, type, quantity: delta };
  if (referenceType) query.referenceType = referenceType;
  const row = await StockLog.findOne(query).sort({ _id: -1 });
  await StockLog.collection.updateOne({ _id: row._id }, { $set: { createdAt } });
  return row;
}

const BEFORE_WINDOW = new Date('2026-08-25T00:00:00Z');
const IN_WINDOW = (h, m = 0) => new Date(`2026-09-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
const AFTER_WINDOW = new Date('2026-09-05T00:00:00Z');

describe('buildStockReport', () => {
  it('(a) a purchase before the window becomes opening stock', async () => {
    const ing = await make({ name: 'Paneer' });
    await addRow(ing._id, 10, 'purchase', undefined, 40, BEFORE_WINDOW);
    await assertInvariant();

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const row = rows.find((r) => r.name === 'Paneer');
    assert.equal(row.opening, 10);
    assert.equal(row.value.opening, 400);
  });

  it('(b) an ingredient created in-window with an opening balance is Opening, not Purchased', async () => {
    const ing = await ledger.createIngredient(RID, { name: 'Chili', unit: 'kg', cost: 30, stock: 5 });
    await StockLog.collection.updateOne(
      { ingredientId: ing._id, referenceType: 'opening_balance' },
      { $set: { createdAt: IN_WINDOW(6) } },
    );
    await assertInvariant();

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const row = rows.find((r) => r.name === 'Chili');
    assert.equal(row.opening, 5);
    assert.equal(row.purchased, 0);
  });

  it('(c) purchases and an expense void net into Purchased', async () => {
    const ing = await make({ name: 'Oil' });
    await addRow(ing._id, 4, 'purchase', 'purchase_order', 45, IN_WINDOW(8));
    await assertInvariant();

    let { rows } = await report.buildStockReport(RID, WINDOW);
    let row = rows.find((r) => r.name === 'Oil');
    assert.equal(row.purchased, 4);
    assert.equal(row.value.purchased, 180);

    await addRow(ing._id, -1, 'purchase', 'expense_void', 45, IN_WINDOW(9));
    await assertInvariant();

    ({ rows } = await report.buildStockReport(RID, WINDOW));
    row = rows.find((r) => r.name === 'Oil');
    assert.equal(row.purchased, 3);
    assert.equal(row.value.purchased, 135);
  });

  it('(d)+(e) a sale nets against its cancellation give-back, and a reconcile lands under Order edits', async () => {
    const ing = await make({ name: 'Rice' });
    await addRow(ing._id, 5, 'purchase', undefined, 50, BEFORE_WINDOW);
    await addRow(ing._id, -2, 'consumption', 'order', 50, IN_WINDOW(10));
    await addRow(ing._id, 1, 'adjustment', 'order_cancel', 50, IN_WINDOW(10, 5));
    await assertInvariant();

    let { rows } = await report.buildStockReport(RID, WINDOW);
    let row = rows.find((r) => r.name === 'Rice');
    assert.equal(row.sold, 1);
    assert.equal(row.orderEdits, 0);
    assert.equal(row.consumed, 1);

    await addRow(ing._id, -0.5, 'consumption', 'reconcile', 50, IN_WINDOW(10, 10));
    await assertInvariant();

    ({ rows } = await report.buildStockReport(RID, WINDOW));
    row = rows.find((r) => r.name === 'Rice');
    assert.equal(row.sold, 1);
    assert.equal(row.orderEdits, 0.5);
    assert.equal(row.consumed, 1.5);
  });

  it('(f) a production consumes its inputs into Used in mixes and credits the mix as Produced', async () => {
    const input = await make({ name: 'Tomato' });
    const mix = await make({ name: 'Tomato Sauce', kind: 'made' });
    await addRow(input._id, 5, 'purchase', undefined, 20, BEFORE_WINDOW);
    await addRow(input._id, -3, 'consumption', 'preparation', 20, IN_WINDOW(11));
    await addRow(mix._id, 2, 'production', 'preparation', 30, IN_WINDOW(11));
    await assertInvariant();

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const inputRow = rows.find((r) => r.name === 'Tomato');
    const mixRow = rows.find((r) => r.name === 'Tomato Sauce');
    assert.equal(inputRow.usedInMixes, 3);
    assert.equal(mixRow.produced, 2);
  });

  it('(g) migrated rows bucket by ledger type, not by the migration tag', async () => {
    const sold = await make({ name: 'MigSold' });
    const mix = await make({ name: 'MigMix' });
    const purchased = await make({ name: 'MigPurchased' });

    await addRow(sold._id, 5, 'purchase', undefined, 10, BEFORE_WINDOW);
    await addRow(sold._id, -1, 'consumption', 'migration', 10, IN_WINDOW(12));

    await addRow(mix._id, 5, 'purchase', undefined, 10, BEFORE_WINDOW);
    await addRow(mix._id, -1, 'production', 'migration', 10, IN_WINDOW(12));

    await addRow(purchased._id, 2, 'purchase', 'migration', 10, IN_WINDOW(12));
    await assertInvariant();

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    assert.equal(byName.MigSold.sold, 1);
    assert.equal(byName.MigMix.usedInMixes, 1);
    assert.equal(byName.MigPurchased.purchased, 2);
  });

  // Fix round 1, I1(4): migrateLedger now stamps legacyReferenceType — the
  // legacy row's real referenceType — on every migrated row (see
  // migrate-inventory-v2.js). A migrated cancel give-back has top-level
  // type: 'adjustment', referenceType: 'migration' (the idempotency key),
  // and must still net Sold down, not fall through to Adjusted.
  it('(g2) a migrated adjustment with legacyReferenceType order_cancel nets Sold, not Adjusted', async () => {
    const ing = await make({ name: 'MigCancel' });
    await addRow(ing._id, 5, 'purchase', undefined, 10, BEFORE_WINDOW);
    await addRow(ing._id, -2, 'consumption', 'migration', 10, IN_WINDOW(12));
    const cancelRow = await addRow(ing._id, 1, 'adjustment', 'migration', 10, IN_WINDOW(12, 5));
    await StockLog.collection.updateOne({ _id: cancelRow._id }, { $set: { legacyReferenceType: 'order_cancel' } });
    await assertInvariant();

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const row = rows.find((r) => r.name === 'MigCancel');
    assert.equal(row.sold, 1, 'the give-back nets the migrated sale down to 1');
    assert.equal(row.adjusted, 0, 'the give-back must not also land in Adjusted');
  });

  it('(g3) a migrated consumption with legacyReferenceType order is still Sold', async () => {
    const ing = await make({ name: 'MigSaleTagged' });
    const saleRow = await addRow(ing._id, -3, 'consumption', 'migration', 10, IN_WINDOW(12));
    await StockLog.collection.updateOne({ _id: saleRow._id }, { $set: { legacyReferenceType: 'order' } });
    await assertInvariant();

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const row = rows.find((r) => r.name === 'MigSaleTagged');
    assert.equal(row.sold, 3);
  });

  it('(g4) a migrated row with no legacyReferenceType keeps its pre-backfill bucket', async () => {
    const ing = await make({ name: 'MigUntagged' });
    await addRow(ing._id, -1, 'consumption', 'migration', 10, IN_WINDOW(12));
    await assertInvariant();

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const row = rows.find((r) => r.name === 'MigUntagged');
    assert.equal(row.sold, 1, 'unchanged: falls back to the migration-tag behaviour, same as before this fix');
  });

  it('(h) waste and a stock-take adjustment land in their own buckets', async () => {
    const ing = await make({ name: 'Flour' });
    await addRow(ing._id, 5, 'purchase', undefined, 40, BEFORE_WINDOW);
    await addRow(ing._id, -0.25, 'waste', 'waste_log', 40, IN_WINDOW(13));
    await addRow(ing._id, -0.1, 'adjustment', 'stock_take', 40, IN_WINDOW(13, 5));
    await assertInvariant();

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const row = rows.find((r) => r.name === 'Flour');
    assert.equal(row.wasted, 0.25);
    assert.equal(row.adjusted, -0.1);
  });

  it('(i) closing reconciles the bucket formula and the raw ledger sum; a row after the window is excluded from every figure', async () => {
    const ing = await make({ name: 'Butter' });
    await addRow(ing._id, 10, 'purchase', undefined, 40, BEFORE_WINDOW);
    await addRow(ing._id, 4, 'purchase', 'purchase_order', 45, IN_WINDOW(5));
    await addRow(ing._id, -2, 'consumption', 'order', 40, IN_WINDOW(6));
    await addRow(ing._id, -0.5, 'consumption', 'reconcile', 40, IN_WINDOW(6, 10));
    await addRow(ing._id, -1, 'consumption', 'preparation', 40, IN_WINDOW(6, 20));
    await addRow(ing._id, -0.25, 'waste', 'waste_log', 40, IN_WINDOW(7));
    await addRow(ing._id, -0.1, 'adjustment', 'stock_take', 40, IN_WINDOW(8));
    await addRow(ing._id, 1000, 'purchase', 'purchase_order', 40, AFTER_WINDOW);
    await assertInvariant();

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const row = rows.find((r) => r.name === 'Butter');

    // The AFTER_WINDOW row (+1000) must not leak into any figure.
    assert.equal(row.purchased, 4);

    const computed = row.opening + row.purchased + row.produced + row.adjusted
      - row.consumed - row.usedInMixes - row.wasted;
    assert.equal(Math.round(computed * 1000) / 1000, row.closing);

    const ledgerBeforeEnd = await StockLog.aggregate([
      { $match: { ingredientId: ing._id, createdAt: { $lt: WINDOW.end } } },
      { $group: { _id: null, total: { $sum: '$quantity' } } },
    ]);
    assert.equal(row.closing, Math.round((ledgerBeforeEnd[0]?.total || 0) * 1000) / 1000);
  });

  it('(j) an inactive ingredient appears only when it moved in-window, and another outlet never appears', async () => {
    const OTHER_RID = new mongoose.Types.ObjectId();

    const movedInactive = await make({ name: 'Retired Moved', isActive: false });
    await addRow(movedInactive._id, 3, 'purchase', undefined, 10, IN_WINDOW(5));

    await make({ name: 'Retired Idle', isActive: false });

    const otherIng = await Ingredient.create({ restaurantId: OTHER_RID, unit: 'kg', name: 'Other Outlet' });
    await ledger.applyStockChange(OTHER_RID, [{ ingredientId: otherIng._id, delta: 5, unitCost: 10 }], { type: 'purchase' });
    await StockLog.collection.updateOne({ ingredientId: otherIng._id }, { $set: { createdAt: IN_WINDOW(5) } });

    await assertInvariant();
    await assertInvariant(OTHER_RID);

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const names = rows.map((r) => r.name);
    assert.ok(names.includes('Retired Moved'));
    assert.equal(rows.find((r) => r.name === 'Retired Moved').isActive, false);
    assert.ok(!names.includes('Retired Idle'));
    assert.ok(!names.includes('Other Outlet'));
  });

  it('(l) a row with no stamped unitCost is valued at costsAt(end); costMissing flags a zero closing cost', async () => {
    const priced = await make({ name: 'Legacy Priced', cost: 25 });
    await StockLog.create({
      restaurantId: RID, ingredientId: priced._id, type: 'purchase', quantity: 6, referenceType: 'migration',
    });
    await StockLog.collection.updateOne({ ingredientId: priced._id }, { $set: { createdAt: IN_WINDOW(5) } });
    await Ingredient.updateOne({ _id: priced._id }, { $set: { stock: 6 } });

    const unpriced = await make({ name: 'Legacy Unpriced', cost: 0 });
    await StockLog.create({
      restaurantId: RID, ingredientId: unpriced._id, type: 'purchase', quantity: 4, referenceType: 'migration',
    });
    await StockLog.collection.updateOne({ ingredientId: unpriced._id }, { $set: { createdAt: IN_WINDOW(5) } });
    await Ingredient.updateOne({ _id: unpriced._id }, { $set: { stock: 4 } });

    await assertInvariant();

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const pricedRow = rows.find((r) => r.name === 'Legacy Priced');
    const unpricedRow = rows.find((r) => r.name === 'Legacy Unpriced');

    assert.equal(pricedRow.value.purchased, 150);
    assert.equal(pricedRow.costMissing, false);
    assert.equal(unpricedRow.value.purchased, 0);
    assert.equal(unpricedRow.costMissing, true);
  });
  it('(I1) a mix with a recipe and zero-stamped rows is valued at its recipe raw cost, not 0', async () => {
    const flour = await make({ name: 'Flour', cost: 40 });
    const oil = await make({ name: 'Oil', unit: 'litre', cost: 150 });
    // yieldPercent 50 proves the fallback is RAW (35), not usable (70).
    const batter = await make({ name: 'Batter', kind: 'made', cost: 0, yieldPercent: 50 });
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(batter._id), yield: 2,
      lines: [{ ingredientId: flour._id, qty: 1, unit: 'kg' }, { ingredientId: oil._id, qty: 200, unit: 'ml' }],
    });
    // (1 x 40 + 0.2 x 150) / 2 = 35 raw per kg of batter
    // Legacy row: pass an explicit caller price of 0 so the row is stamped 0
    // as it would have been before Slice 8a S2 — this is the case the
    // costsAt/priceWithMixFallback fallback still exists for.
    await addRow(batter._id, 2, 'production', 'preparation', 0, BEFORE_WINDOW);
    await addRow(batter._id, 4, 'production', 'preparation', 0, IN_WINDOW(8));
    await addRow(batter._id, -1, 'consumption', 'order', 0, IN_WINDOW(12));
    await assertInvariant();
    const stamps = await StockLog.find({ ingredientId: batter._id }).lean();
    assert.ok(stamps.every((r) => r.unitCost === 0), 'mix rows are stamped 0 (D6) — the fixture must reproduce that');

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const row = rows.find((r) => r.name === 'Batter');
    assert.equal(row.value.opening, 70);
    assert.equal(row.value.consumed, 35);
    assert.equal(row.value.closing, 175);
    assert.equal(row.costMissing, false);
  });

  it('(Slice 8a S2) a mix row with no caller price is stamped at its recipe raw cost, and the report values it there directly', async () => {
    const flour = await make({ name: 'Flour', cost: 40 });
    const oil = await make({ name: 'Oil', unit: 'litre', cost: 150 });
    const batter = await make({ name: 'Batter', kind: 'made', cost: 0, yieldPercent: 50 });
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(batter._id), yield: 2,
      lines: [{ ingredientId: flour._id, qty: 1, unit: 'kg' }, { ingredientId: oil._id, qty: 200, unit: 'ml' }],
    });
    // (1 x 40 + 0.2 x 150) / 2 = 35 raw per kg of batter — no explicit
    // unitCost passed, so applyStockChange itself stamps the recipe cost.
    await addRow(batter._id, 2, 'production', 'preparation', undefined, BEFORE_WINDOW);
    await addRow(batter._id, 4, 'production', 'preparation', undefined, IN_WINDOW(8));
    await addRow(batter._id, -1, 'consumption', 'order', undefined, IN_WINDOW(12));
    await assertInvariant();
    const stamps = await StockLog.find({ ingredientId: batter._id }).lean();
    assert.ok(stamps.every((r) => r.unitCost === 35), 'Slice 8a S2: mix rows are stamped at the recipe raw cost, not 0');

    const { rows } = await report.buildStockReport(RID, WINDOW);
    const row = rows.find((r) => r.name === 'Batter');
    assert.equal(row.value.opening, 70);
    assert.equal(row.value.consumed, 35);
    assert.equal(row.value.closing, 175);
    assert.equal(row.costMissing, false);
  });
});
