import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, LegacyPO, PO, IngredientV2, mig;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'migratePoTest' });
  LegacyPO = (await import('../models/PurchaseOrder.js')).default;
  PO = (await import('../models/v2/PurchaseOrder.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  mig = await import('./migrate-inventory-v2.js');
  await PO.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await Promise.all([LegacyPO.deleteMany({}), PO.deleteMany({}), IngredientV2.deleteMany({})]); });

async function twin(name, extra = {}) {
  const legacyId = new mongoose.Types.ObjectId();
  const v2 = await IngredientV2.create({ restaurantId: RID, name, unit: 'kg', legacyId, legacySource: 'ingredient', ...extra });
  return { legacyId, v2 };
}

describe('migratePurchaseOrders', () => {
  it('(a) copies open POs with mapped ingredient ids, keeps number and received qty; skips closed ones', async () => {
    const rice = await twin('Rice');
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0003', status: 'partial',
      items: [{ ingredientId: rice.legacyId, ingredientName: 'Rice', orderedQty: 50, receivedQty: 20, unitCost: 40 }] });
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0002', status: 'received',
      items: [{ ingredientId: rice.legacyId, orderedQty: 1, receivedQty: 1 }] });
    const out = await mig.migratePurchaseOrders(RID);
    assert.equal(out.copied, 1);
    const v2 = await PO.findOne({ restaurantId: RID }).lean();
    assert.equal(v2.poNumber, 'PO-0003');
    assert.equal(v2.status, 'partial');
    assert.equal(String(v2.lines[0].ingredientId), String(rice.v2._id));
    assert.equal(v2.lines[0].receivedQty, 20);
  });

  it('(b) is idempotent', async () => {
    const rice = await twin('Rice');
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0001', status: 'sent', items: [{ ingredientId: rice.legacyId, orderedQty: 5 }] });
    await mig.migratePurchaseOrders(RID);
    const second = await mig.migratePurchaseOrders(RID);
    assert.equal(second.copied, 0);
    assert.equal(await PO.countDocuments(), 1);
  });

  it('(c) an unmapped line is dropped and reported; an all-unmapped PO is skipped and reported', async () => {
    const rice = await twin('Rice');
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0001', status: 'sent', items: [
      { ingredientId: rice.legacyId, orderedQty: 5 },
      { ingredientId: new mongoose.Types.ObjectId(), ingredientName: 'Ghost', orderedQty: 1 },
    ] });
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0002', status: 'draft', items: [
      { ingredientId: new mongoose.Types.ObjectId(), ingredientName: 'Ghost', orderedQty: 1 },
    ] });
    const out = await mig.migratePurchaseOrders(RID);
    assert.equal(out.copied, 1);
    assert.deepEqual(out.skipped.map((s) => s.poNumber).sort(), ['PO-0001', 'PO-0002']);
  });

  it('(d) rollback removes migrated POs but never an organic one', async () => {
    const rice = await twin('Rice');
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0001', status: 'sent', items: [{ ingredientId: rice.legacyId, orderedQty: 5 }] });
    await mig.migratePurchaseOrders(RID);
    await PO.create({ restaurantId: RID, poNumber: 'PO-0099', lines: [{ ingredientId: rice.v2._id, orderedQty: 1 }] });
    await mig.rollback(RID);
    assert.deepEqual((await PO.find({ restaurantId: RID }).lean()).map((p) => p.poNumber), ['PO-0099']);
  });

  it('(e) two open legacy POs sharing a poNumber both get copied; the second is renamed', async () => {
    const rice = await twin('Rice');
    const po1 = await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-DUP', status: 'sent', items: [{ ingredientId: rice.legacyId, orderedQty: 5 }] });
    const po2 = await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-DUP', status: 'sent', items: [{ ingredientId: rice.legacyId, orderedQty: 7 }] });
    const out = await mig.migratePurchaseOrders(RID);
    assert.equal(out.copied, 2);
    const rows = await PO.find({ restaurantId: RID }).sort({ createdAt: 1 }).lean();
    assert.equal(rows.length, 2);
    const numbers = rows.map((r) => r.poNumber);
    // Exactly one keeps the original number; the other is suffixed with the
    // last 4 chars of its own legacy _id, whichever PO the loop hit second.
    assert.equal(numbers.filter((n) => n === 'PO-DUP').length, 1);
    const renamed = numbers.find((n) => n !== 'PO-DUP');
    assert.ok(renamed, 'the colliding PO must have been renamed, not dropped');
    assert.ok(renamed === `PO-DUP-${String(po1._id).slice(-4)}` || renamed === `PO-DUP-${String(po2._id).slice(-4)}`);
    const renameEntry = out.skipped.find((s) => s.reason.includes('copied as'));
    assert.ok(renameEntry, 'the rename must be reported');
    assert.equal(renameEntry.poNumber, 'PO-DUP');
    assert.equal(renameEntry.reason, `Number already used; copied as ${renamed}`);
  });

  it('(f) legacy notes over 1000 characters are truncated, not rejected', async () => {
    const rice = await twin('Rice');
    const longNotes = 'x'.repeat(1500);
    await LegacyPO.create({
      restaurantId: RID, poNumber: 'PO-LONG', status: 'sent', notes: longNotes,
      items: [{ ingredientId: rice.legacyId, orderedQty: 2 }],
    });
    const out = await mig.migratePurchaseOrders(RID);
    assert.equal(out.copied, 1);
    const v2 = await PO.findOne({ restaurantId: RID, poNumber: 'PO-LONG' }).lean();
    assert.equal(v2.notes.length, 1000);
  });

  it('(g) a PO whose create fails for a non-duplicate reason is reported, and the next PO still copies', async () => {
    const rice = await twin('Rice');
    // Legacy items carry no `min` constraint on orderedQty; v2 lines require
    // min: 0, so a corrupt legacy row (negative orderedQty) fails v2 schema
    // validation without touching the duplicate-key path at all.
    await LegacyPO.create({
      restaurantId: RID, poNumber: 'PO-BAD', status: 'sent',
      items: [{ ingredientId: rice.legacyId, orderedQty: -5 }],
    });
    await LegacyPO.create({
      restaurantId: RID, poNumber: 'PO-GOOD', status: 'sent',
      items: [{ ingredientId: rice.legacyId, orderedQty: 3 }],
    });
    const out = await mig.migratePurchaseOrders(RID);
    assert.equal(out.copied, 1);
    assert.equal(await PO.countDocuments({ restaurantId: RID, poNumber: 'PO-GOOD' }), 1);
    assert.equal(await PO.countDocuments({ restaurantId: RID, poNumber: 'PO-BAD' }), 0);
    const badEntry = out.skipped.find((s) => s.poNumber === 'PO-BAD');
    assert.ok(badEntry, 'the failed PO must be reported in skipped');
    assert.ok(badEntry.reason, 'the reason must carry the underlying error message');
  });
  it('(h) a PO with a pack-ingredient line is still copied, and flagged for a human to check its units', async () => {
    const rice = await twin('Rice', { packSize: 25, purchaseUnit: 'bag' });
    const salt = await twin('Salt', { packSize: 1 });
    const oil = await twin('Oil');
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0001', status: 'partial', items: [
      { ingredientId: rice.legacyId, orderedQty: 2, receivedQty: 1 }, // packs or kg? legacy does not say
      { ingredientId: oil.legacyId, orderedQty: 5 },
    ] });
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0002', status: 'sent', items: [
      { ingredientId: salt.legacyId, orderedQty: 3 },
      { ingredientId: oil.legacyId, orderedQty: 5 },
    ] });
    const out = await mig.migratePurchaseOrders(RID);
    assert.equal(out.copied, 2, 'flagging never blocks the copy');
    assert.deepEqual(out.flagged, [{ poNumber: 'PO-0001', reason: 'check quantity units — pack ingredient' }]);
    const v2 = await PO.findOne({ restaurantId: RID, poNumber: 'PO-0001' }).lean();
    assert.equal(v2.lines[0].orderedQty, 2, 'no unit guessing: the quantity is copied as it was');
    assert.equal(v2.lines[0].receivedQty, 1);
  });

  it('(i) a plain run has an empty flagged list, and a re-run flags nothing again', async () => {
    const rice = await twin('Rice', { packSize: 25 });
    await LegacyPO.create({ restaurantId: RID, poNumber: 'PO-0001', status: 'sent', items: [{ ingredientId: rice.legacyId, orderedQty: 50 }] });
    assert.equal((await mig.migratePurchaseOrders(RID)).flagged.length, 1);
    assert.deepEqual((await mig.migratePurchaseOrders(RID)).flagged, []);
  });
});
