import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, DailyStock, ledger, closeRegister;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri(), { dbName: 'closeRegisterTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  DailyStock = (await import('../../models/v2/DailyStock.js')).default;
  ledger = await import('./stockLedger.service.js');
  ({ closeRegister } = await import('./closeRegister.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Ingredient.deleteMany({}), StockLog.deleteMany({}), DailyStock.deleteMany({})]);
});

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', countCadence: 'daily', ...fields });
async function assertInvariant() {
  const r = await ledger.verifyLedgerInvariant(RID);
  assert.equal(r.ok, true, `ledger drift: ${JSON.stringify(r.mismatches)}`);
}
/** A draft opened at `openedAt` with `opening` snapshotted from live stock. */
async function openDraft(ings, openedAt = new Date(Date.now() - 60_000)) {
  const fresh = await Ingredient.find({ _id: { $in: ings.map((i) => i._id) } }).lean();
  return DailyStock.create({
    restaurantId: RID, date: new Date('2026-09-28T00:00:00Z'), openedAt,
    entries: fresh.map((i) => ({ ingredientId: i._id, unit: i.unit, location: 'unassigned', opening: i.stock })),
  });
}
const stockOf = async (id) => (await Ingredient.findById(id).lean()).stock;

describe('closeRegister', () => {
  it('(a) applies a pinned count as a correction, keeping sales made after the count', async () => {
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk]);
    // 2 sold BEFORE the count (stock now 8), then counted 7.5: the correction
    // is against the LIVE stock at count time (8), not the shown `expected`
    // (opening 10 + purchasesAtCount 0 - theoreticalAtCount 2 = 8 — same
    // figure here, but stockAtCount is the one closeRegister actually uses).
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: -2 }], { type: 'consumption', referenceType: 'order' });
    doc.entries[0].counted = 7.5;
    doc.entries[0].countedAt = new Date();
    doc.entries[0].purchasesAtCount = 0;
    doc.entries[0].theoreticalAtCount = 2;
    doc.entries[0].stockAtCount = 8;
    await doc.save();
    // Six more sold after the count.
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: -6 }], { type: 'consumption', referenceType: 'order' });

    const r = await closeRegister(doc, { dateParam: '2026-09-28', by: null });
    assert.equal(r.claimed, true);
    assert.equal(await stockOf(milk._id), 1.5, '10 - 8 sold - 0.5 correction');
    await assertInvariant();
  });

  it('(b) an unpinned (pre-existing) count still applies as set, today\'s rule', async () => {
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk]);
    doc.entries[0].counted = 9;
    await doc.save();
    await closeRegister(doc, { dateParam: '2026-09-28' });
    assert.equal(await stockOf(milk._id), 9);
    await assertInvariant();
  });

  it('(c) uncounted rows keep their stock and their lastCountedAt', async () => {
    const milk = await make({ name: 'Milk' });
    const rice = await make({ name: 'Rice' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }, { ingredientId: rice._id, delta: 5 }], { type: 'purchase' });
    const doc = await openDraft([milk, rice]);
    doc.entries[0].counted = 10;
    await doc.save();
    const r = await closeRegister(doc, { dateParam: '2026-09-28' });
    assert.equal(r.counted, 1);
    assert.equal(r.uncounted, 1);
    assert.equal(await stockOf(rice._id), 5);
    assert.equal((await Ingredient.findById(rice._id).lean()).lastCountedAt ?? null, null);
    assert.ok((await Ingredient.findById(milk._id).lean()).lastCountedAt);
    await assertInvariant();
  });

  it('(d) auto: an unexplained amber/red row gets not_explained, and the summary is stored', async () => {
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk]);
    doc.entries[0].counted = 4;   // nothing consumed: any variance is red
    await doc.save();
    const now = new Date('2026-09-29T00:00:00Z');
    const r = await closeRegister(doc, { dateParam: '2026-09-28', auto: true, now });
    assert.equal(r.notExplained, 1);
    const after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.status, 'submitted');
    assert.equal(after.entries[0].varianceReason, 'not_explained');
    assert.equal(after.autoClosedAt.toISOString(), now.toISOString());
    assert.deepEqual(after.autoSummary, { applied: 1, uncounted: 0, notExplained: 1 });
    assert.equal(after.submissions[0].auto, true);
    assert.equal(after.submissions[0].by ?? null, null);
    await assertInvariant();
  });

  it('(e) a manual close never writes not_explained', async () => {
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk]);
    doc.entries[0].counted = 4;
    doc.entries[0].varianceReason = 'wastage';
    await doc.save();
    await closeRegister(doc, { dateParam: '2026-09-28' });
    const after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.entries[0].varianceReason, 'wastage');
    assert.equal(after.autoClosedAt, null);
  });

  it('(f) a second close of the same draft is refused, and moves nothing', async () => {
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk]);
    doc.entries[0].counted = 9;
    await doc.save();
    const [a, b] = await Promise.all([
      closeRegister(doc, { dateParam: '2026-09-28' }),
      closeRegister(doc, { dateParam: '2026-09-28', auto: true }),
    ]);
    assert.equal([a.claimed, b.claimed].filter(Boolean).length, 1);
    assert.equal(await stockOf(milk._id), 9);
    assert.equal(await StockLog.countDocuments({ referenceType: 'daily_stock' }), 1);
    await assertInvariant();
  });

  it('(h) C1: an auto-close the next morning stamps lastCountedAt at the COUNT time, so the daily item is still due that day', async () => {
    const { dueIngredients } = await import('./countDue.js');
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk], new Date('2026-09-28T03:00:00Z'));
    // Counted at 20:30 IST on the 28th.
    const countedAt = new Date('2026-09-28T15:00:00Z');
    doc.entries[0].counted = 9;
    doc.entries[0].countedAt = countedAt;
    doc.entries[0].purchasesAtCount = 0;
    doc.entries[0].theoreticalAtCount = 0;
    doc.entries[0].stockAtCount = 10;
    await doc.save();
    // The sweep closes it at 03:15 IST on the 29th.
    await closeRegister(doc, { dateParam: '2026-09-28', auto: true, now: new Date('2026-09-28T21:45:00Z') });
    const stamped = (await Ingredient.findById(milk._id).lean()).lastCountedAt;
    assert.equal(stamped.toISOString(), countedAt.toISOString());
    // 09:00 IST on the 29th: Milk is due on the 29th's register.
    const due = await dueIngredients(RID, { now: new Date('2026-09-29T03:30:00Z'), timeZone: 'Asia/Kolkata' });
    assert.ok(due.some((i) => String(i._id) === String(milk._id)), 'Milk must be due the morning after an auto-close');
    await assertInvariant();
  });

  it('(i) I3b: the apply and freeze use the CLAIMED document, not a stale in-memory one', async () => {
    const { buildRegisterBody } = await import('./registerBody.js');
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk], new Date());
    doc.entries[0].counted = 8;
    await doc.save();
    const staleBody = await buildRegisterBody(RID, doc, '2026-09-28');
    // A later save lands before the claim.
    await DailyStock.updateOne({ _id: doc._id }, { $set: { 'entries.0.counted': 6 } });
    await closeRegister(doc, { dateParam: '2026-09-28', body: staleBody });
    assert.equal(await stockOf(milk._id), 6);
    const after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.entries[0].counted, 6);
    assert.equal(Math.abs(after.entries[0].variance), 4, 'frozen figures describe the applied count (10 vs 6), not the stale one (10 vs 8)');
    await assertInvariant();
  });

  it('(g) a waste row logged BEFORE the count is not taken a second time at close', async () => {
    // Controller ruling on the Task 2 review finding: `expected` (shown
    // variance) excludes waste/adjustment rows by design, so applying the
    // correction against `expected` would double-count a waste entry that
    // happened between opening and the count. `stockAtCount` — the live
    // Ingredient.stock at count time — already reflects the waste, so
    // `counted - stockAtCount` does not.
    const milk = await make({ name: 'Milk' });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 10 }], { type: 'purchase' });
    const doc = await openDraft([milk]);
    // 1 kg wasted BEFORE the count: stock 10 -> 9.
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: -1 }], { type: 'waste', referenceType: 'waste_log' });
    // Counted exactly what's on the shelf (9) — no real variance.
    doc.entries[0].counted = 9;
    doc.entries[0].countedAt = new Date();
    doc.entries[0].purchasesAtCount = 0;
    doc.entries[0].theoreticalAtCount = 0;
    doc.entries[0].stockAtCount = 9;
    await doc.save();
    // 2 sold AFTER the count: stock 9 -> 7.
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: -2 }], { type: 'consumption', referenceType: 'order' });

    await closeRegister(doc, { dateParam: '2026-09-28' });
    assert.equal(await stockOf(milk._id), 7, 'not 6 — the waste must not be applied a second time');
    await assertInvariant();
  });
});
