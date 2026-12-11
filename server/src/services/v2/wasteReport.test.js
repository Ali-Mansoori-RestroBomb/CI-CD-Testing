import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, Recipe, StockLog, ledger, report;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'wasteReportTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  Recipe = (await import('../../models/v2/Recipe.js')).default;
  ledger = await import('./stockLedger.service.js');
  report = await import('./wasteReport.js');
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
// Same fixed window shape as stockReport.test.js / task-7-brief.md Step 1.
const WINDOW = { start: new Date('2026-09-01T00:00:00Z'), end: new Date('2026-09-02T00:00:00Z') };

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });

/** The invariant is the spine — assert it after every mutation, in every test. */
async function assertInvariant(rid = RID) {
  const result = await ledger.verifyLedgerInvariant(rid);
  assert.equal(result.ok, true, `ledger drift: ${JSON.stringify(result.mismatches)}`);
}

/**
 * Apply one waste (or other) ledger change through the real mutator, then pin
 * the resulting row's createdAt so it lands where the test needs it relative
 * to WINDOW. Backdating a row changes no quantity, so the invariant holds.
 */
async function addRow(restaurantId, ingredientId, delta, type, { referenceType, unitCost, reason, note, createdAt } = {}) {
  const meta = { type };
  if (referenceType) meta.referenceType = referenceType;
  if (reason) meta.reason = reason;
  if (note) meta.note = note;
  await ledger.applyStockChange(restaurantId, [{ ingredientId, delta, unitCost }], meta);
  const query = { restaurantId, ingredientId, type, quantity: delta };
  const row = await StockLog.findOne(query).sort({ _id: -1 });
  if (createdAt) await StockLog.collection.updateOne({ _id: row._id }, { $set: { createdAt } });
  return row;
}

const IN_WINDOW = (h, m = 0) => new Date(`2026-09-01T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
const BEFORE_WINDOW = new Date('2026-08-25T00:00:00Z');
const AFTER_WINDOW = new Date('2026-09-05T00:00:00Z');

describe('buildWasteReport', () => {
  it('(a) two spoilage rows on milk and one breakage row on a jar group by reason, in WASTE_REASONS order', async () => {
    const milk = await make({ name: 'Milk' });
    const jar = await make({ name: 'Pickle Jar' });
    await addRow(RID, milk._id, 10, 'purchase', { unitCost: 60, createdAt: BEFORE_WINDOW });
    await addRow(RID, milk._id, -1, 'waste', { reason: 'spoilage', unitCost: 60, createdAt: IN_WINDOW(6) });
    await addRow(RID, milk._id, -0.5, 'waste', { reason: 'spoilage', unitCost: 60, createdAt: IN_WINDOW(7) });
    await addRow(RID, jar._id, 5, 'purchase', { unitCost: 20, createdAt: BEFORE_WINDOW });
    await addRow(RID, jar._id, -1, 'waste', { reason: 'breakage', unitCost: 20, createdAt: IN_WINDOW(8) });
    await assertInvariant();

    const { byReason, rows } = await report.buildWasteReport(RID, WINDOW);
    assert.deepEqual(byReason.map((r) => r.reason), ['spoilage', 'breakage']);
    assert.equal(byReason[0].entries, 2);
    assert.equal(byReason[0].value, 90);
    assert.equal(byReason[1].entries, 1);
    assert.equal(byReason[1].value, 20);

    const milkRow = rows.find((r) => r.ingredientId === String(milk._id) && r.reason === 'spoilage');
    assert.equal(milkRow.quantity, 1.5);
    assert.equal(milkRow.value, 90);
  });

  it('(b) a waste row with no reason but a note starting "expired — ..." is counted as expired', async () => {
    const bread = await make({ name: 'Bread' });
    await addRow(RID, bread._id, 5, 'purchase', { unitCost: 15, createdAt: BEFORE_WINDOW });
    await addRow(RID, bread._id, -0.2, 'waste', { note: 'expired — past date', unitCost: 15, createdAt: IN_WINDOW(9) });
    await assertInvariant();

    const { byReason } = await report.buildWasteReport(RID, WINDOW);
    const expired = byReason.find((r) => r.reason === 'expired');
    assert.ok(expired, 'expired reason should be recovered from the note');
    assert.equal(expired.entries, 1);
  });

  it('(c) a waste row with no reason and an unrecognised note is not_recorded', async () => {
    const toast = await make({ name: 'Toast' });
    await addRow(RID, toast._id, 5, 'purchase', { unitCost: 10, createdAt: BEFORE_WINDOW });
    await addRow(RID, toast._id, -0.1, 'waste', { note: 'burnt', unitCost: 10, createdAt: IN_WINDOW(9) });
    await assertInvariant();

    const { byReason } = await report.buildWasteReport(RID, WINDOW);
    assert.equal(byReason.find((r) => r.reason === 'spoilage'), undefined);
    assert.equal(byReason.find((r) => r.reason === 'expired'), undefined);
    const notRecorded = byReason.find((r) => r.reason === report.NOT_RECORDED);
    assert.ok(notRecorded, '"burnt" does not match any reason and must fall to not_recorded');
    assert.equal(notRecorded.entries, 1);
  });

  it('(d) a row with no stamped unitCost is valued at costsAt(end)', async () => {
    const oil = await make({ name: 'Oil', cost: 45 });
    // Written directly (bypassing applyStockChange, like the legacy/migrated
    // rows in stockReport.test.js (l)) so unitCost is genuinely absent.
    await StockLog.create({
      restaurantId: RID, ingredientId: oil._id, type: 'waste', quantity: -2, reason: 'other',
    });
    await StockLog.collection.updateOne({ ingredientId: oil._id, type: 'waste' }, { $set: { createdAt: IN_WINDOW(10) } });
    await Ingredient.updateOne({ _id: oil._id }, { $set: { stock: -2 } });
    await assertInvariant();

    const { rows } = await report.buildWasteReport(RID, WINDOW);
    const row = rows.find((r) => r.ingredientId === String(oil._id));
    assert.equal(row.quantity, 2);
    assert.equal(row.value, 90, 'valued at the ingredient cost (45) via costsAt(end), not 0');
  });

  it('(e) non-waste rows, rows outside the window, and another outlet\'s rows are all excluded', async () => {
    const OTHER_RID = new mongoose.Types.ObjectId();
    const salt = await make({ name: 'Salt' });

    await addRow(RID, salt._id, 10, 'purchase', { unitCost: 5, createdAt: IN_WINDOW(1) });
    await addRow(RID, salt._id, -1, 'waste', { reason: 'spoilage', unitCost: 5, createdAt: BEFORE_WINDOW });
    await addRow(RID, salt._id, -1, 'waste', { reason: 'spoilage', unitCost: 5, createdAt: AFTER_WINDOW });

    const otherSalt = await Ingredient.create({ restaurantId: OTHER_RID, unit: 'kg', name: 'Other Salt' });
    await addRow(OTHER_RID, otherSalt._id, 10, 'purchase', { unitCost: 5, createdAt: IN_WINDOW(1) });
    await addRow(OTHER_RID, otherSalt._id, -1, 'waste', { reason: 'spoilage', unitCost: 5, createdAt: IN_WINDOW(2) });
    await assertInvariant();
    await assertInvariant(OTHER_RID);

    const { byReason, rows, totals } = await report.buildWasteReport(RID, WINDOW);
    assert.deepEqual(byReason, []);
    assert.deepEqual(rows, []);
    assert.equal(totals.entries, 0);
    assert.equal(totals.value, 0);
  });
  it('(I1) waste on a mix stamped 0 is valued at its recipe raw cost', async () => {
    const flour = await make({ name: 'Flour', cost: 40 });
    const oil = await make({ name: 'Oil', unit: 'litre', cost: 150 });
    const batter = await make({ name: 'Batter', kind: 'made', cost: 0, yieldPercent: 50 });
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(batter._id), yield: 2,
      lines: [{ ingredientId: flour._id, qty: 1, unit: 'kg' }, { ingredientId: oil._id, qty: 200, unit: 'ml' }],
    });
    // Legacy row: pass an explicit caller price of 0 so the row is stamped 0
    // as it would have been before Slice 8a S2 — this is the case the
    // costsAt/priceWithMixFallback fallback still exists for.
    await addRow(RID, batter._id, 3, 'production', { referenceType: 'preparation', unitCost: 0, createdAt: BEFORE_WINDOW });
    const w = await addRow(RID, batter._id, -2, 'waste', { reason: 'spoilage', unitCost: 0, createdAt: IN_WINDOW(9) });
    await assertInvariant();
    assert.equal(w.unitCost, 0);

    const { rows, totals } = await report.buildWasteReport(RID, WINDOW);
    const row = rows.find((r) => r.name === 'Batter');
    assert.equal(row.value, 70); // 2 x 35 raw
    assert.equal(totals.value, 70);
  });

  it('(Slice 8a S2) waste on a mix row stamped at its recipe cost is valued there directly', async () => {
    const flour = await make({ name: 'Flour', cost: 40 });
    const oil = await make({ name: 'Oil', unit: 'litre', cost: 150 });
    const batter = await make({ name: 'Batter', kind: 'made', cost: 0, yieldPercent: 50 });
    await Recipe.create({
      restaurantId: RID, scope: 'production', match: String(batter._id), yield: 2,
      lines: [{ ingredientId: flour._id, qty: 1, unit: 'kg' }, { ingredientId: oil._id, qty: 200, unit: 'ml' }],
    });
    // No explicit unitCost — applyStockChange itself stamps the recipe raw
    // cost (40 + 0.2*150)/2 = 35.
    await addRow(RID, batter._id, 3, 'production', { referenceType: 'preparation', createdAt: BEFORE_WINDOW });
    const w = await addRow(RID, batter._id, -2, 'waste', { reason: 'spoilage', createdAt: IN_WINDOW(9) });
    await assertInvariant();
    assert.equal(w.unitCost, 35);

    const { rows, totals } = await report.buildWasteReport(RID, WINDOW);
    const row = rows.find((r) => r.name === 'Batter');
    assert.equal(row.value, 70); // 2 x 35
    assert.equal(totals.value, 70);
  });
});
