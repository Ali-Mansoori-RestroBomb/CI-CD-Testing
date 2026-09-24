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

async function twin(name) {
  const legacyId = new mongoose.Types.ObjectId();
  const v2 = await IngredientV2.create({ restaurantId: RID, name, unit: 'kg', legacyId, legacySource: 'ingredient' });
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
});
