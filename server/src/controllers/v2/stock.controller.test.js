import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, ctrl;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'stockControllerTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  ctrl = await import('./stock.controller.js');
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

/** Minimal Express doubles — these controllers only ever call res.json / next. */
function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}
const mockReq = (over = {}) => ({
  params: { restaurantId: String(RID), ...(over.params || {}) },
  query: over.query || {},
  body: over.body || {},
  user: { restaurantId: String(RID), id: String(new mongoose.Types.ObjectId()) },
});

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });

describe('listStock', () => {
  it('(a) marks stock at or below par as low, and zero as out', async () => {
    await make({ name: 'Paneer', stock: 4, par: 5 });
    await make({ name: 'Rice', stock: 0, par: 2 });
    await make({ name: 'Salt', stock: 9, par: 1 });

    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });

    const byName = Object.fromEntries(res.body.rows.map((r) => [r.name, r.status]));
    assert.equal(byName.Paneer, 'low');
    assert.equal(byName.Rice, 'out');
    assert.equal(byName.Salt, 'ok');
  });

  it('(b) an ingredient with no par set is never low — only out', async () => {
    await make({ name: 'Bay leaf', stock: 0.2, par: 0 });
    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows[0].status, 'ok');
  });

  it('(b2) float noise from a delta write does not lift an at-par item out of low', async () => {
    await make({ name: 'Syrup', stock: 4.94 - 1.94, par: 3 });
    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows[0].status, 'low');
  });

  it('(c) out sorts before low, low before ok, then by name', async () => {
    await make({ name: 'Zucchini', stock: 0, par: 1 });
    await make({ name: 'Apple', stock: 50, par: 1 });
    await make({ name: 'Milk', stock: 1, par: 4 });

    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });
    assert.deepEqual(res.body.rows.map((r) => r.name), ['Zucchini', 'Milk', 'Apple']);
  });

  it('(d) summary counts and totals shelf value', async () => {
    await make({ name: 'Paneer', stock: 4, par: 5, cost: 300 });
    await make({ name: 'Rice', stock: 0, par: 2, cost: 60 });

    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.summary.total, 2);
    assert.equal(res.body.summary.outCount, 1);
    assert.equal(res.body.summary.lowCount, 1);
    assert.equal(res.body.summary.valueOnShelf, 1200);
  });

  // Task 13: without these fields on the row, the details sheet's "edit sends
  // the whole form on every save" would blank an ingredient's existing
  // supplier/pack on the next unrelated save (see IngredientDetailsSheet.jsx).
  it('(v) buying details (purchaseUnit, packSize, packLabel, supplierId) are carried on the row', async () => {
    const supplierId = new mongoose.Types.ObjectId();
    await make({
      name: 'Paneer', stock: 4, purchaseUnit: 'bag', packSize: 25, packLabel: '25 kg bag', supplierId,
    });
    await make({ name: 'Salt', stock: 9 });

    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });

    const byName = Object.fromEntries(res.body.rows.map((r) => [r.name, r]));
    assert.equal(byName.Paneer.purchaseUnit, 'bag');
    assert.equal(byName.Paneer.packSize, 25);
    assert.equal(byName.Paneer.packLabel, '25 kg bag');
    assert.equal(byName.Paneer.supplierId, String(supplierId));
    // An ingredient with none of these set gets blanks, not `undefined` keys
    // dropped from the payload — the client's form needs a stable shape.
    assert.equal(byName.Salt.purchaseUnit, '');
    assert.equal(byName.Salt.packSize, '');
    assert.equal(byName.Salt.packLabel, '');
    assert.equal(byName.Salt.supplierId, null);
  });

  it('(e) inactive ingredients are excluded', async () => {
    await make({ name: 'Retired', stock: 3, isActive: false });
    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows.length, 0);
  });

  it('(f) another restaurant\'s ingredients are never returned', async () => {
    await Ingredient.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', stock: 5 });
    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });
    assert.equal(res.body.rows.length, 0);
  });

  it('(g) a restaurantId that is not the caller\'s own is refused', async () => {
    const req = mockReq({ params: { restaurantId: String(new mongoose.Types.ObjectId()) } });
    let caught = null;
    await ctrl.listStock(req, mockRes(), (e) => { caught = e; });
    assert.equal(caught?.status, 403);
  });
});

describe('listStock — suggested par (S13)', () => {
  it('carries the Brain suggestion on each row, null when there is none', async () => {
    const at = new Date('2026-09-26T20:30:00Z');
    await make({ name: 'Paneer', stock: 4, par: 0, suggestedPar: 6, suggestedParAt: at, suggestedParBasis: '1.5 kg/day × 3 days × 1.2' });
    await make({ name: 'Salt', stock: 9, par: 1 });

    const res = mockRes();
    await ctrl.listStock(mockReq(), res, (e) => { throw e; });

    const byName = Object.fromEntries(res.body.rows.map((r) => [r.name, r]));
    assert.equal(byName.Paneer.suggestedPar, 6);
    assert.equal(new Date(byName.Paneer.suggestedParAt).toISOString(), at.toISOString());
    assert.equal(byName.Paneer.suggestedParBasis, '1.5 kg/day × 3 days × 1.2');
    assert.equal(byName.Salt.suggestedPar, null);
    assert.equal(byName.Salt.suggestedParAt, null);
    assert.equal(byName.Salt.suggestedParBasis, null);
  });
});

describe('ingredientHistory', () => {
  it('(h) returns this ingredient\'s ledger rows, newest first', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    await StockLog.create([
      { restaurantId: RID, ingredientId: ing._id, type: 'purchase', quantity: 10, createdAt: new Date('2026-08-01') },
      { restaurantId: RID, ingredientId: ing._id, type: 'waste', quantity: -2, createdAt: new Date('2026-08-02') },
    ]);
    const res = mockRes();
    await ctrl.ingredientHistory(
      mockReq({ params: { ingredientId: String(ing._id) } }), res, (e) => { throw e; },
    );
    assert.equal(res.body.rows.length, 2);
    assert.equal(res.body.rows[0].type, 'waste');
  });
});
