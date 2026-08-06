import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, svc;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockLedgerTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  svc = await import('./stockLedger.service.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Ingredient.deleteMany({});
  await StockLog.deleteMany({});
});

const RID = new mongoose.Types.ObjectId();

async function makeIngredient(stock = 0) {
  return Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', stock });
}

describe('applyStockChange', () => {
  it('(a) a positive delta raises stock and writes one purchase row', async () => {
    const ing = await makeIngredient(10);
    const res = await svc.applyStockChange(
      RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' },
    );
    assert.equal(res.applied, 1);
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 15);
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].quantity, 5);
    assert.equal(rows[0].type, 'purchase');
  });

  it('(b) a negative delta lowers stock and writes a negative row', async () => {
    const ing = await makeIngredient(10);
    await svc.applyStockChange(
      RID, [{ ingredientId: ing._id, delta: -3 }], { type: 'consumption' },
    );
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 7);
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(rows[0].quantity, -3);
  });

  it('(c) `set` is converted to a delta, so stock and ledger stay in step', async () => {
    const ing = await makeIngredient(10);
    await svc.applyStockChange(
      RID, [{ ingredientId: ing._id, set: 4 }], { type: 'adjustment' },
    );
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 4);
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].quantity, -6, 'ledger records the delta, not the target');
  });

  it('(d) a zero-effect change writes nothing', async () => {
    const ing = await makeIngredient(10);
    const res = await svc.applyStockChange(
      RID, [{ ingredientId: ing._id, set: 10 }], { type: 'adjustment' },
    );
    assert.equal(res.applied, 0);
    assert.equal(await StockLog.countDocuments({ ingredientId: ing._id }), 0);
  });

  it('(e) rejects a type outside the five', async () => {
    const ing = await makeIngredient(10);
    await assert.rejects(
      svc.applyStockChange(RID, [{ ingredientId: ing._id, delta: 1 }], { type: 'receive' }),
      /type must be one of/,
    );
  });

  it('(f) will not touch an ingredient belonging to another restaurant', async () => {
    const ing = await makeIngredient(10);
    const otherRid = new mongoose.Types.ObjectId();
    const res = await svc.applyStockChange(
      otherRid, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' },
    );
    assert.equal(res.applied, 0);
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 10, 'cross-tenant write must be a no-op');
  });

  it('(g) after a mixed batch, stock still equals the ledger sum', async () => {
    const a = await makeIngredient(10);
    const b = await Ingredient.create({ restaurantId: RID, name: 'Rice', unit: 'kg', stock: 2 });
    await svc.applyStockChange(
      RID,
      [{ ingredientId: a._id, delta: -4 }, { ingredientId: b._id, set: 7 }],
      { type: 'adjustment' },
    );
    for (const id of [a._id, b._id]) {
      const ing = await Ingredient.findById(id).lean();
      const rows = await StockLog.find({ ingredientId: id }).lean();
      const sum = rows.reduce((s, r) => s + r.quantity, 0);
      // seeded stock has no ledger row here, so compare movement not absolute
      const seeded = String(id) === String(a._id) ? 10 : 2;
      assert.equal(ing.stock, seeded + sum);
    }
  });

  it('(h) an invalid referenceType throws BEFORE stock or ledger is touched', async () => {
    const ing = await makeIngredient(10);
    await assert.rejects(
      svc.applyStockChange(
        RID,
        [{ ingredientId: ing._id, delta: 5 }],
        { type: 'purchase', referenceType: 'not_a_real_reference' },
      ),
      /referenceType/,
    );
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 10, 'stock must not move when the ledger row is invalid');
    assert.equal(await StockLog.countDocuments({ ingredientId: ing._id }), 0);
  });

  it('(i) an over-long note throws before either write', async () => {
    const ing = await makeIngredient(10);
    await assert.rejects(
      svc.applyStockChange(
        RID,
        [{ ingredientId: ing._id, delta: 5 }],
        { type: 'purchase', note: 'x'.repeat(501) },
      ),
      /note/,
    );
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 10);
    assert.equal(await StockLog.countDocuments({ ingredientId: ing._id }), 0);
  });
});

describe('createIngredient', () => {
  it('(a) an opening stock of 0 writes no ledger row', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Salt', unit: 'kg' });
    assert.equal(ing.stock, 0);
    assert.equal(await StockLog.countDocuments({ ingredientId: ing._id }), 0);
  });

  it('(b) a non-zero opening stock writes one opening_balance purchase row', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Sugar', unit: 'kg', stock: 8 });
    const fresh = await Ingredient.findById(ing._id).lean();
    assert.equal(fresh.stock, 8);
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].quantity, 8);
    assert.equal(rows[0].type, 'purchase');
    assert.equal(rows[0].referenceType, 'opening_balance');
  });

  it('(c) the invariant holds immediately after creation', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Ghee', unit: 'kg', stock: 3.5 });
    const fresh = await Ingredient.findById(ing._id).lean();
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    const sum = rows.reduce((s, r) => s + r.quantity, 0);
    assert.equal(fresh.stock, sum);
  });
});
