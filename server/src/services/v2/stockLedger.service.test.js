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

/** The invariant is the spine — assert it after every mutation, in every test. */
async function assertInvariant() {
  const result = await svc.verifyLedgerInvariant(RID);
  assert.equal(result.ok, true, `ledger drift: ${JSON.stringify(result.mismatches)}`);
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
    // The document is created with stock 0 and the opening applied as a delta,
    // so the returned object must be corrected to reflect it — callers in
    // Tasks 8-11 read .stock straight off this return value.
    assert.equal(ing.stock, 8, 'returned document must reflect the applied opening');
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
    assert.equal(ing.stock, 3.5, 'returned document must reflect the applied opening');
    const fresh = await Ingredient.findById(ing._id).lean();
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    const sum = rows.reduce((s, r) => s + r.quantity, 0);
    assert.equal(fresh.stock, sum);
  });
});

describe('verifyLedgerInvariant', () => {
  it('(a) reports ok for ingredients created through the service', async () => {
    await svc.createIngredient(RID, { name: 'Tea', unit: 'kg', stock: 5 });
    await svc.createIngredient(RID, { name: 'Coffee', unit: 'kg', stock: 0 });
    const res = await svc.verifyLedgerInvariant(RID);
    assert.equal(res.ok, true);
    assert.equal(res.checked, 2);
    assert.deepEqual(res.mismatches, []);
  });

  it('(b) catches an ingredient whose stock was written behind the ledger', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Cocoa', unit: 'kg', stock: 2 });
    await Ingredient.updateOne({ _id: ing._id }, { $set: { stock: 99 } }); // simulates a bypass
    const res = await svc.verifyLedgerInvariant(RID);
    assert.equal(res.ok, false);
    assert.equal(res.mismatches.length, 1);
    assert.equal(res.mismatches[0].stock, 99);
    assert.equal(res.mismatches[0].ledgerSum, 2);
    assert.equal(res.mismatches[0].name, 'Cocoa');
  });

  it('(c) tolerates floating-point noise below 0.001', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Yeast', unit: 'kg', stock: 1 });
    await Ingredient.updateOne({ _id: ing._id }, { $set: { stock: 1.0000001 } });
    const res = await svc.verifyLedgerInvariant(RID);
    assert.equal(res.ok, true);
  });

  it('(d) scopes to one restaurant', async () => {
    const otherRid = new mongoose.Types.ObjectId();
    await svc.createIngredient(RID, { name: 'Flour', unit: 'kg', stock: 1 });
    await svc.createIngredient(otherRid, { name: 'Flour', unit: 'kg', stock: 1 });
    const res = await svc.verifyLedgerInvariant(RID);
    assert.equal(res.checked, 1);
  });

  it('(e) catches drift in the other direction — stock below the ledger sum', async () => {
    const ing = await svc.createIngredient(RID, { name: 'Jaggery', unit: 'kg', stock: 10 });
    await Ingredient.updateOne({ _id: ing._id }, { $set: { stock: 4 } }); // simulates a bypass
    const res = await svc.verifyLedgerInvariant(RID);
    assert.equal(res.ok, false);
    assert.equal(res.mismatches.length, 1);
    assert.equal(res.mismatches[0].stock, 4);
    assert.equal(res.mismatches[0].ledgerSum, 10);
  });

  it('(f) catches an ingredient created with stock but no ledger row at all', async () => {
    // Bypasses createIngredient entirely. This is exactly how legacy ingredients
    // were made, and why reopening a daily register used to wipe stock: the
    // reopen path recomputed from the ledger, which never held their opening.
    const ing = await Ingredient.create({
      restaurantId: RID, name: 'Legacy Rice', unit: 'kg', stock: 25,
    });
    const res = await svc.verifyLedgerInvariant(RID);
    assert.equal(res.ok, false);
    const hit = res.mismatches.find((m) => m.ingredientId === String(ing._id));
    assert.ok(hit, 'the ledger-less ingredient must be reported');
    assert.equal(hit.stock, 25);
    assert.equal(hit.ledgerSum, 0);
  });
});

describe('applyStockChange — price and reason (Slice 7)', () => {
  it('(a) stamps the ingredient\'s current cost when the caller gives no price', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Rice', unit: 'kg', cost: 42 });
    await svc.applyStockChange(RID, [{ ingredientId: ing._id, delta: -2 }], { type: 'consumption', referenceType: 'order' });
    const row = await StockLog.findOne({ ingredientId: ing._id }).lean();
    assert.equal(row.unitCost, 42);
    await assertInvariant();
  });

  it('(b) a caller-supplied price wins over the ingredient cost', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Rice', unit: 'kg', cost: 42 });
    await svc.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5, unitCost: 44.5 }], { type: 'purchase', referenceType: 'manual' });
    assert.equal((await StockLog.findOne({ ingredientId: ing._id }).lean()).unitCost, 44.5);
  });

  it('(c) a negative or non-numeric price falls back to the ingredient cost', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Rice', unit: 'kg', cost: 42 });
    await svc.applyStockChange(RID, [{ ingredientId: ing._id, delta: 1, unitCost: -3 }], { type: 'purchase', referenceType: 'manual' });
    await svc.applyStockChange(RID, [{ ingredientId: ing._id, delta: 1, unitCost: 'x' }], { type: 'purchase', referenceType: 'manual' });
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.deepEqual(rows.map((r) => r.unitCost), [42, 42]);
  });

  it('(d) a waste row records its reason', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 60 });
    await svc.applyStockChange(RID, [{ ingredientId: ing._id, delta: 3 }], { type: 'purchase', referenceType: 'manual' });
    await svc.applyStockChange(RID, [{ ingredientId: ing._id, delta: -1 }], { type: 'waste', referenceType: 'waste_log', reason: 'spoilage', note: 'spoilage — left out' });
    const row = await StockLog.findOne({ type: 'waste' }).lean();
    assert.equal(row.reason, 'spoilage');
    await assertInvariant();
  });

  it('(e) an unknown reason is refused before any row or stock moves', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 60, stock: 0 });
    await assert.rejects(() => svc.applyStockChange(RID, [{ ingredientId: ing._id, delta: -1 }], { type: 'waste', referenceType: 'waste_log', reason: 'eaten' }));
    assert.equal(await StockLog.countDocuments({}), 0);
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 0);
  });

  it('(f) a reason on a non-waste row is dropped, not stored', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 60 });
    await svc.applyStockChange(RID, [{ ingredientId: ing._id, delta: 1 }], { type: 'purchase', referenceType: 'manual', reason: 'spoilage' });
    assert.equal((await StockLog.findOne({}).lean()).reason, undefined);
  });
});

describe('parseWasteReason', () => {
  it('reads the reason prefix and ignores anything else', async () => {
    const { parseWasteReason } = await import('./wasteReason.js');
    assert.equal(parseWasteReason('spoilage — left out overnight'), 'spoilage');
    assert.equal(parseWasteReason('expired'), 'expired');
    assert.equal(parseWasteReason('burnt it'), null);
    assert.equal(parseWasteReason(''), null);
    assert.equal(parseWasteReason(undefined), null);
  });
});
