import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, ctrl, ledger;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockActionsTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  ctrl = await import('./stockActions.controller.js');
  ledger = await import('../../services/v2/stockLedger.service.js');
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
const USER = new mongoose.Types.ObjectId();

function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}
const mockReq = (ingredientId, body = {}) => ({
  params: { restaurantId: String(RID), ingredientId: String(ingredientId) },
  query: {},
  body,
  user: { restaurantId: String(RID), id: String(USER) },
});

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });

/** The invariant is the spine — assert it after every mutation, in every test. */
async function assertInvariant() {
  const result = await ledger.verifyLedgerInvariant(RID);
  assert.equal(result.ok, true, `ledger drift: ${JSON.stringify(result.mismatches)}`);
}

describe('countStock', () => {
  it('(a) a count below the cached figure lowers stock and writes one adjustment row', async () => {
    const ing = await make({ name: 'Paneer', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.countStock(mockReq(ing._id, { counted: 4.2 }), res, (e) => { throw e; });

    assert.deepEqual(
      { was: res.body.was, now: res.body.now, delta: res.body.delta },
      { was: 5, now: 4.2, delta: -0.8 },
    );
    const rows = await StockLog.find({ ingredientId: ing._id, type: 'adjustment' }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].referenceType, 'stock_take');
    assert.equal(rows[0].quantity, -0.8);
    await assertInvariant();
  });

  it('(b) a count above the cached figure raises stock', async () => {
    const ing = await make({ name: 'Rice', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 2 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.countStock(mockReq(ing._id, { counted: 9 }), res, (e) => { throw e; });

    assert.equal(res.body.now, 9);
    assert.equal(res.body.delta, 7);
    await assertInvariant();
  });

  it('(c) a count that confirms the figure is a no-op, not an error', async () => {
    const ing = await make({ name: 'Salt', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 3 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.countStock(mockReq(ing._id, { counted: 3 }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 200);
    assert.deepEqual({ was: res.body.was, now: res.body.now, delta: res.body.delta }, { was: 3, now: 3, delta: 0 });
    const rows = await StockLog.find({ ingredientId: ing._id, type: 'adjustment' }).lean();
    assert.equal(rows.length, 0, 'a zero delta must not write a ledger row');
    await assertInvariant();
  });

  it('(d) counting to zero is allowed', async () => {
    const ing = await make({ name: 'Coriander', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 1 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.countStock(mockReq(ing._id, { counted: 0 }), res, (e) => { throw e; });
    assert.equal(res.body.now, 0);
    await assertInvariant();
  });

  it('(e) a negative count is refused', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    const res = mockRes();
    await ctrl.countStock(mockReq(ing._id, { counted: -1 }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(f) a non-numeric count is refused', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    const res = mockRes();
    await ctrl.countStock(mockReq(ing._id, { counted: 'four' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(g) another restaurant\'s ingredient is not found', async () => {
    const other = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', stock: 5,
    });
    const res = mockRes();
    await ctrl.countStock(mockReq(other._id, { counted: 1 }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 404);
  });

  it('(h) the note and the counting user are recorded', async () => {
    const ing = await make({ name: 'Paneer', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });

    await ctrl.countStock(mockReq(ing._id, { counted: 4, note: 'back shelf' }), mockRes(), (e) => { throw e; });

    const row = await StockLog.findOne({ ingredientId: ing._id, type: 'adjustment' }).lean();
    assert.equal(row.note, 'back shelf');
    assert.equal(String(row.performedBy), String(USER));
  });
});
