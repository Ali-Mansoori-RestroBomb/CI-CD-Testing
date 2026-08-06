import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, LegacyIngredient, LegacyPreparation, IngredientV2, StockLogV2, mig, svc;

const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'migrateInvV2Test' });
  LegacyIngredient = (await import('../models/Ingredient.js')).default;
  LegacyPreparation = (await import('../models/Preparation.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  StockLogV2 = (await import('../models/v2/StockLog.js')).default;
  svc = await import('../services/v2/stockLedger.service.js');
  mig = await import('./migrate-inventory-v2.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([
    LegacyIngredient.deleteMany({}), LegacyPreparation.deleteMany({}),
    IngredientV2.deleteMany({}), StockLogV2.deleteMany({}),
  ]);
});

describe('migrateIngredients', () => {
  it('(a) copies a bought ingredient, renaming the legacy fields', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Milk', unit: 'litre',
      currentStock: 12, minimumStock: 5, costPerUnit: 60,
      purchase: { unit: 'crate', stockPerUnit: 12, packLabel: '12 L crate' },
    });
    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 1);
    const v2 = await IngredientV2.findOne({ restaurantId: RID, name: 'Milk' }).lean();
    assert.equal(v2.stock, 12);
    assert.equal(v2.par, 5);
    assert.equal(v2.cost, 60);
    assert.equal(v2.purchaseUnit, 'crate');
    assert.equal(v2.packSize, 12);
    assert.equal(v2.packLabel, '12 L crate');
    assert.equal(v2.kind, 'bought');
    assert.equal(v2.legacySource, 'ingredient');
  });

  it('(b) writes an opening_balance row so the invariant holds', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Rice', unit: 'kg', currentStock: 30,
    });
    await mig.migrateIngredients(RID);
    const inv = await svc.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
    const v2 = await IngredientV2.findOne({ name: 'Rice' }).lean();
    const rows = await StockLogV2.find({ ingredientId: v2._id }).lean();
    assert.equal(rows[0].referenceType, 'opening_balance');
  });

  it('(c) converts a Preparation into a made ingredient', async () => {
    await LegacyPreparation.create({
      restaurantId: RID, name: 'Coconut chutney', yield: 10, price: 20, isActive: true,
    });
    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 1);
    const v2 = await IngredientV2.findOne({ name: 'Coconut chutney' }).lean();
    assert.equal(v2.kind, 'made');
    assert.equal(v2.legacySource, 'preparation');
    assert.equal(v2.stock, 0, 'preparations hold no stock today');
    assert.equal(v2.price, undefined, 'Preparation.price is intentionally dropped');
  });

  it('(d) is idempotent — a second run creates nothing', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Sugar', unit: 'kg', currentStock: 4,
    });
    await mig.migrateIngredients(RID);
    const second = await mig.migrateIngredients(RID);
    assert.equal(second.created, 0);
    assert.equal(second.skipped, 1);
    assert.equal(await IngredientV2.countDocuments({ restaurantId: RID }), 1);
  });

  it('(e) does not migrate another restaurant\'s ingredients', async () => {
    await LegacyIngredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Elsewhere', unit: 'kg', currentStock: 1,
    });
    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 0);
  });

  it('(f) repairs a row left ledger-less by an interrupted previous run', async () => {
    const legacy = await LegacyIngredient.create({
      restaurantId: RID, name: 'Interrupted', unit: 'kg', currentStock: 12,
    });
    await mig.migrateIngredients(RID);
    const v2 = await IngredientV2.findOne({ legacyId: legacy._id }).lean();

    // Reproduce the crash window: document written, ledger write never happened.
    await StockLogV2.deleteMany({ ingredientId: v2._id });
    await IngredientV2.updateOne({ _id: v2._id }, { $set: { stock: 0 } });

    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 0, 'must not create a duplicate row');
    assert.equal(res.repaired, 1);
    const healed = await IngredientV2.findById(v2._id).lean();
    assert.equal(healed.stock, 12, 'opening balance recovered');
    const inv = await svc.verifyLedgerInvariant(RID);
    assert.equal(inv.ok, true, JSON.stringify(inv.mismatches));
  });

  it('(g) a healthy re-run repairs nothing', async () => {
    await LegacyIngredient.create({
      restaurantId: RID, name: 'Healthy', unit: 'kg', currentStock: 7,
    });
    await mig.migrateIngredients(RID);
    const res = await mig.migrateIngredients(RID);
    assert.equal(res.created, 0);
    assert.equal(res.skipped, 1);
    assert.equal(res.repaired, 0, 'a complete row must never be touched again');
  });

  it('(h) an ingredient can never hold two opening balances', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Guarded', unit: 'kg', stock: 5 });
    await StockLogV2.syncIndexes();
    await assert.rejects(
      StockLogV2.create({
        restaurantId: RID, ingredientId: ing._id, type: 'purchase',
        quantity: 5, referenceType: 'opening_balance',
      }),
      (err) => err.code === 11000,
      'the database must reject a second opening balance',
    );
    // Other ledger types stay unconstrained.
    await StockLogV2.create({
      restaurantId: RID, ingredientId: ing._id, type: 'consumption',
      quantity: -1, referenceType: 'order',
    });
    await StockLogV2.create({
      restaurantId: RID, ingredientId: ing._id, type: 'consumption',
      quantity: -1, referenceType: 'order',
    });
  });
});
