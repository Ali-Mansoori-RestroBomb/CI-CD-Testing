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
    await assertInvariant();
  });

  it('(i) a concurrent count between this handler\'s read and its write does not corrupt the response', async () => {
    // Stock starts at 5. Simulate operator B's count landing — via a second,
    // independent applyStockChange call — in the window between this handler's
    // own read of the ingredient and its own write. The handler's cached `was`
    // is now stale (5), but applyStockChange resolves `set` against the fresh
    // row it reads at write time (6), not against anything this handler cached.
    // A's response must still describe what actually got written: A counted 4,
    // so `now` must be 4 — not `was + delta` computed off the stale read, which
    // would report 3.
    const ing = await make({ name: 'Paneer', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });

    const originalFindOne = Ingredient.findOne;
    let intercepted = false;
    Ingredient.findOne = function (...args) {
      const query = originalFindOne.apply(Ingredient, args);
      const originalLean = query.lean.bind(query);
      query.lean = async function () {
        const doc = await originalLean();
        if (!intercepted && doc && String(doc._id) === String(ing._id)) {
          intercepted = true;
          // Operator B's count commits behind this handler's back, after it has
          // read but before it writes.
          await ledger.applyStockChange(RID, [{ ingredientId: ing._id, set: 6 }], {
            type: 'adjustment',
            referenceType: 'stock_take',
          });
        }
        return doc;
      };
      return query;
    };

    let res;
    try {
      res = mockRes();
      await ctrl.countStock(mockReq(ing._id, { counted: 4 }), res, (e) => { throw e; });
    } finally {
      delete Ingredient.findOne;
    }

    assert.equal(res.body.now, 4, 'now must be the counted target, not was + a stale delta');
    assert.deepEqual(
      { was: res.body.was, now: res.body.now, delta: res.body.delta },
      { was: res.body.now - res.body.delta, now: res.body.now, delta: res.body.delta },
      'was/now/delta must be internally consistent',
    );

    const stored = await Ingredient.findOne({ _id: ing._id }).lean();
    assert.equal(stored.stock, 4, 'the database must hold the counted figure');
    await assertInvariant();
  });

  it('(k) a count stamps lastCountedAt so the register stops asking', async () => {
    const ing = await make({ name: 'Paneer', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });
    await ctrl.countStock(mockReq(ing._id, { counted: 4 }), mockRes(), (e) => { throw e; });
    const after = await Ingredient.findById(ing._id).lean();
    assert.ok(after.lastCountedAt instanceof Date);
    await assertInvariant();
  });

  it('(l) a count that CONFIRMS the shelf exactly still stamps lastCountedAt, even though no ledger row is written', async () => {
    // Finding 8, whole-slice review: the comment's whole point is that a
    // confirming count (zero delta, no ledger row) still stamps
    // lastCountedAt — "matches what's on the shelf" is still a count. Test
    // (k) above counts 4 against a stock of 5, a REAL delta, so it cannot
    // catch an implementation that moved the updateOne inside
    // `if (entries.length)`. This one counts the exact current stock.
    const ing = await make({ name: 'Paneer', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });
    const before = await StockLog.countDocuments({ restaurantId: RID });

    await ctrl.countStock(mockReq(ing._id, { counted: 5 }), mockRes(), (e) => { throw e; });

    assert.equal(await StockLog.countDocuments({ restaurantId: RID }), before, 'a confirming count writes no ledger row');
    const after = await Ingredient.findById(ing._id).lean();
    assert.ok(after.lastCountedAt instanceof Date, 'lastCountedAt must still be stamped unconditionally');
    await assertInvariant();
  });
});

describe('addStock', () => {
  it('(a) a delivery in the stock unit raises stock and writes a purchase row', async () => {
    const ing = await make({ name: 'Paneer', stock: 0 });
    const res = mockRes();
    await ctrl.addStock(mockReq(ing._id, { quantity: 6 }), res, (e) => { throw e; });

    assert.deepEqual({ was: res.body.was, now: res.body.now, delta: res.body.delta }, { was: 0, now: 6, delta: 6 });
    const rows = await StockLog.find({ ingredientId: ing._id, type: 'purchase' }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].referenceType, 'manual');
    await assertInvariant();
  });

  it('(b) a quantity entered in a sub-unit is converted to the stock unit', async () => {
    const ing = await make({ name: 'Paneer', unit: 'kg', stock: 0 });
    const res = mockRes();
    await ctrl.addStock(mockReq(ing._id, { quantity: 500, unit: 'g' }), res, (e) => { throw e; });
    assert.equal(res.body.now, 0.5);
    await assertInvariant();
  });

  it('(b2) a unit that does not convert is refused, not counted at factor 1', async () => {
    const sugar = await make({ name: 'Sugar', unit: 'g', stock: 0 });
    const bun = await make({ name: 'Bun', unit: 'piece', stock: 0 });
    for (const [ing, unit] of [[sugar, 'kg'], [bun, 'g']]) {
      const res = mockRes();
      await ctrl.addStock(mockReq(ing._id, { quantity: 2, unit }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400, unit);
    }
    assert.equal(await StockLog.countDocuments({ ingredientId: { $in: [sugar._id, bun._id] }, type: 'purchase' }), 0);
  });

  it('(c) zero and negative quantities are refused — this screen only adds', async () => {
    const ing = await make({ name: 'Rice', stock: 0 });
    for (const quantity of [0, -3]) {
      const res = mockRes();
      await ctrl.addStock(mockReq(ing._id, { quantity }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400, `quantity ${quantity} should be refused`);
    }
  });

  it('(d) a new cost overwrites the current cost and appends one history row', async () => {
    const ing = await make({ name: 'Paneer', stock: 0, cost: 300 });
    await ctrl.addStock(mockReq(ing._id, { quantity: 2, cost: 340 }), mockRes(), (e) => { throw e; });

    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.cost, 340, 'last price still wins');
    assert.equal(after.costHistory.length, 1);
    assert.equal(after.costHistory[0].cost, 340);
    assert.equal(after.costHistory[0].source, 'add_stock');
  });

  it('(e) an unchanged cost writes no history row', async () => {
    const ing = await make({ name: 'Paneer', stock: 0, cost: 300 });
    await ctrl.addStock(mockReq(ing._id, { quantity: 2, cost: 300 }), mockRes(), (e) => { throw e; });
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal((after.costHistory || []).length, 0);
  });

  it('(f) omitting cost leaves the current cost untouched', async () => {
    const ing = await make({ name: 'Paneer', stock: 0, cost: 300 });
    await ctrl.addStock(mockReq(ing._id, { quantity: 2 }), mockRes(), (e) => { throw e; });
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.cost, 300);
    assert.equal((after.costHistory || []).length, 0);
  });

  it('(g) the cost history keeps only the 50 most recent rows', async () => {
    const ing = await make({ name: 'Paneer', stock: 0, cost: 0 });
    for (let i = 1; i <= 55; i += 1) {
      await ctrl.addStock(mockReq(ing._id, { quantity: 1, cost: i }), mockRes(), (e) => { throw e; });
    }
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.costHistory.length, 50);
    assert.equal(after.costHistory.at(-1).cost, 55, 'the newest row survives');
    await assertInvariant();
  });

  it('(h) another restaurant\'s ingredient is not found', async () => {
    const other = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', stock: 5,
    });
    const res = mockRes();
    await ctrl.addStock(mockReq(other._id, { quantity: 1 }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 404);
  });

  it('(Slice 7) a supplied cost is stamped as the ledger row\'s unitCost', async () => {
    const ing = await make({ name: 'Paneer', stock: 0, cost: 300 });
    await ctrl.addStock(mockReq(ing._id, { quantity: 5, cost: 48 }), mockRes(), (e) => { throw e; });
    const row = await StockLog.findOne({ ingredientId: ing._id, type: 'purchase' }).lean();
    assert.equal(row.unitCost, 48);
    await assertInvariant();
  });

  it('(Slice 7) without a cost, the ledger row carries the ingredient\'s existing cost', async () => {
    const ing = await make({ name: 'Paneer', stock: 0, cost: 300 });
    await ctrl.addStock(mockReq(ing._id, { quantity: 5 }), mockRes(), (e) => { throw e; });
    const row = await StockLog.findOne({ ingredientId: ing._id, type: 'purchase' }).lean();
    assert.equal(row.unitCost, 300);
    await assertInvariant();
  });

  // DEVIATION FROM BRIEF: the brief's addStock formula (`now: round3(was +
  // delta)`) reports `now` from a `was` cached before applyStockChange's own
  // write-time read. Under a concurrent mutation on the same ingredient — this
  // handler's dispatch instructions require handling it the same way Task 2's
  // countStock race test (i) does — that cached `was` can already be stale by
  // the time the write lands, so `was + delta` would describe a database state
  // that never existed. The fix re-reads the ingredient after applyStockChange
  // returns and reports `now` from that authoritative post-write value.
  it('(i) a concurrent add between this handler\'s read and its write does not corrupt the response', async () => {
    // Stock starts at 5. Simulate operator B's delivery landing — via a second,
    // independent applyStockChange call — in the window between this handler's
    // own read of the ingredient and its own write. The handler's initial read
    // is now stale (5), but its own applyStockChange call resolves the delta
    // against whatever the ledger holds at write time (5 + 3 = 8), so the true
    // post-write stock is 8 + 4 = 12 — not the naive was(5) + delta(4) = 9 the
    // brief's formula would have reported.
    const ing = await make({ name: 'Paneer', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });

    const originalFindOne = Ingredient.findOne;
    let intercepted = false;
    Ingredient.findOne = function (...args) {
      const query = originalFindOne.apply(Ingredient, args);
      const originalLean = query.lean.bind(query);
      query.lean = async function () {
        const doc = await originalLean();
        if (!intercepted && doc && String(doc._id) === String(ing._id)) {
          intercepted = true;
          // Operator B's delivery commits behind this handler's back, after it
          // has read but before it writes.
          await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 3 }], {
            type: 'purchase',
            referenceType: 'manual',
          });
        }
        return doc;
      };
      return query;
    };

    let res;
    try {
      res = mockRes();
      await ctrl.addStock(mockReq(ing._id, { quantity: 4 }), res, (e) => { throw e; });
    } finally {
      delete Ingredient.findOne;
    }

    assert.equal(res.body.now, 12, 'now must be the true post-write stock, not was + delta off a stale read');
    assert.deepEqual(
      { was: res.body.was, now: res.body.now, delta: res.body.delta },
      { was: res.body.now - res.body.delta, now: res.body.now, delta: res.body.delta },
      'was/now/delta must be internally consistent',
    );

    const stored = await Ingredient.findOne({ _id: ing._id }).lean();
    assert.equal(stored.stock, 12, 'the database must hold the true post-write stock');
    await assertInvariant();
  });

  // Added per code-review Finding C on Task 6: a negative cost was previously
  // silently ignored here (stock still moved, cost left untouched), while
  // createIngredientHandler silently persisted it. Now all three handlers
  // refuse it as a 400, and — because the check runs before applyStockChange —
  // refusing must leave stock untouched too, not just the cost.
  it('(j) a negative cost is refused, and nothing moves', async () => {
    const ing = await make({ name: 'Paneer', stock: 0, cost: 300 });
    const res = mockRes();
    await ctrl.addStock(mockReq(ing._id, { quantity: 2, cost: -5 }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.stock, 0, 'a refused request must not move stock either');
    assert.equal(after.cost, 300, 'cost must be unchanged');
    assert.equal(await StockLog.countDocuments({ ingredientId: ing._id }), 0);
  });
});

describe('wasteStock', () => {
  it('(u) a unit that does not convert is refused, not counted at factor 1', async () => {
    const milk = await make({ name: 'Milk', unit: 'ml', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: milk._id, delta: 5000 }], { type: 'purchase' });
    const res = mockRes();
    await ctrl.wasteStock(mockReq(milk._id, { quantity: 1, unit: 'litre', reason: 'spoilage' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.equal((await Ingredient.findById(milk._id).lean()).stock, 5000);
  });

  it('(a) waste lowers stock and writes one negative waste row', async () => {
    const ing = await make({ name: 'Milk', unit: 'litre', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.wasteStock(mockReq(ing._id, { quantity: 2, reason: 'spoilage' }), res, (e) => { throw e; });

    assert.deepEqual({ was: res.body.was, now: res.body.now, delta: res.body.delta }, { was: 10, now: 8, delta: -2 });
    const rows = await StockLog.find({ ingredientId: ing._id, type: 'waste' }).lean();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].quantity, -2);
    assert.equal(rows[0].referenceType, 'waste_log');
    await assertInvariant();
  });

  it('(b) the reason is required', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    const res = mockRes();
    await ctrl.wasteStock(mockReq(ing._id, { quantity: 1 }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(c) an unrecognised reason is refused', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    const res = mockRes();
    await ctrl.wasteStock(mockReq(ing._id, { quantity: 1, reason: 'vibes' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  it('(d) the reason and note are both recorded on the ledger row', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });

    await ctrl.wasteStock(
      mockReq(ing._id, { quantity: 1, reason: 'cooking_error', note: 'dropped crate' }),
      mockRes(), (e) => { throw e; },
    );
    const row = await StockLog.findOne({ ingredientId: ing._id, type: 'waste' }).lean();
    assert.match(row.note, /cooking_error/);
    assert.match(row.note, /dropped crate/);
    await assertInvariant();
  });

  it('(e) a sub-unit quantity is converted', async () => {
    const ing = await make({ name: 'Paneer', unit: 'kg', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 2 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.wasteStock(mockReq(ing._id, { quantity: 250, unit: 'g', reason: 'spoilage' }), res, (e) => { throw e; });
    assert.equal(res.body.now, 1.75);
    await assertInvariant();
  });

  it('(f) waste beyond what is on hand is allowed and drives stock negative', async () => {
    const ing = await make({ name: 'Curd', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 1 }], { type: 'purchase' });

    const res = mockRes();
    await ctrl.wasteStock(mockReq(ing._id, { quantity: 3, reason: 'spoilage' }), res, (e) => { throw e; });
    assert.equal(res.body.now, -2);
    await assertInvariant();
  });

  it('(g) zero and negative quantities are refused', async () => {
    const ing = await make({ name: 'Curd', stock: 0 });
    for (const quantity of [0, -1]) {
      const res = mockRes();
      await ctrl.wasteStock(mockReq(ing._id, { quantity, reason: 'spoilage' }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 400, `quantity ${quantity} should be refused`);
    }
  });

  it('(h) no WasteLog document is written — the ledger row is the record', async () => {
    const WasteLog = (await import('../../models/WasteLog.js')).default;
    const before = await WasteLog.countDocuments({});
    const ing = await make({ name: 'Milk', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });
    await ctrl.wasteStock(mockReq(ing._id, { quantity: 1, reason: 'spoilage' }), mockRes(), (e) => { throw e; });
    assert.equal(await WasteLog.countDocuments({}), before);
    await assertInvariant();
  });

  it('(i) another restaurant\'s ingredient is not found', async () => {
    const other = await Ingredient.create({
      restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', stock: 5,
    });
    const res = mockRes();
    await ctrl.wasteStock(mockReq(other._id, { quantity: 1, reason: 'spoilage' }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 404);
  });

  // DEVIATION FROM BRIEF (see task-4-report.md): the brief's wasteStock formula
  // (`now: round3(was - amount)`) reports `now` from a `was` cached before
  // applyStockChange's own write-time read — the same bug Task 2's countStock
  // race test (i) and Task 3's addStock race test (i) already caught. The fix
  // mirrors addStock: re-read the ingredient after applyStockChange returns and
  // report `now` from that authoritative post-write value.
  it('(j) a concurrent purchase between this handler\'s read and its write does not corrupt the response', async () => {
    // Stock starts at 5. Simulate operator B's delivery landing — via a second,
    // independent applyStockChange call — in the window between this handler's
    // own read of the ingredient and its own write. The handler's initial read
    // is now stale (5), but its own applyStockChange call resolves the delta
    // against whatever the ledger holds at write time (5 + 3 = 8), so the true
    // post-write stock is 8 - 2 = 6 — not the naive was(5) - amount(2) = 3 the
    // brief's formula would have reported.
    const ing = await make({ name: 'Milk', unit: 'litre', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });

    const originalFindOne = Ingredient.findOne;
    let intercepted = false;
    Ingredient.findOne = function (...args) {
      const query = originalFindOne.apply(Ingredient, args);
      const originalLean = query.lean.bind(query);
      query.lean = async function () {
        const doc = await originalLean();
        if (!intercepted && doc && String(doc._id) === String(ing._id)) {
          intercepted = true;
          // Operator B's delivery commits behind this handler's back, after it
          // has read but before it writes.
          await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 3 }], {
            type: 'purchase',
            referenceType: 'manual',
          });
        }
        return doc;
      };
      return query;
    };

    let res;
    try {
      res = mockRes();
      await ctrl.wasteStock(mockReq(ing._id, { quantity: 2, reason: 'spoilage' }), res, (e) => { throw e; });
    } finally {
      delete Ingredient.findOne;
    }

    assert.equal(res.body.now, 6, 'now must be the true post-write stock, not was - amount off a stale read');
    assert.deepEqual(
      { was: res.body.was, now: res.body.now, delta: res.body.delta },
      { was: res.body.now - res.body.delta, now: res.body.now, delta: res.body.delta },
      'was/now/delta must be internally consistent',
    );

    const stored = await Ingredient.findOne({ _id: ing._id }).lean();
    assert.equal(stored.stock, 6, 'the database must hold the true post-write stock');
    await assertInvariant();
  });

  it('(Slice 7) writes the structured reason, and keeps the "reason — note" note format', async () => {
    const ing = await make({ name: 'Milk', stock: 0 });
    await ledger.applyStockChange(RID, [{ ingredientId: ing._id, delta: 5 }], { type: 'purchase' });

    await ctrl.wasteStock(
      mockReq(ing._id, { quantity: 1, reason: 'breakage', note: 'jar fell' }),
      mockRes(), (e) => { throw e; },
    );
    const row = await StockLog.findOne({ ingredientId: ing._id, type: 'waste' }).lean();
    assert.equal(row.reason, 'breakage');
    assert.equal(row.note, 'breakage — jar fell');
    await assertInvariant();
  });
});
