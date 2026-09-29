import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, PO, Expense, ctrl, purchasing, ledger, poMod;
const RID = new mongoose.Types.ObjectId();
const USER = new mongoose.Types.ObjectId();

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'poReceiveTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  StockLog = (await import('../../models/v2/StockLog.js')).default;
  poMod = await import('../../models/v2/PurchaseOrder.js');
  PO = poMod.default;
  Expense = (await import('../../models/Expense.js')).default;
  ctrl = await import('./purchaseReceive.controller.js');
  purchasing = await import('./purchasing.controller.js');
  ledger = await import('../../services/v2/stockLedger.service.js');
  await PO.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Ingredient.deleteMany({}), StockLog.deleteMany({}), PO.deleteMany({}), Expense.deleteMany({})]);
});

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const req = (poId, body) => ({ params: { restaurantId: String(RID), poId: String(poId) }, body, query: {}, user: { restaurantId: String(RID), id: String(USER), name: 'Owner', role: 'owner' } });
const receive = async (poId, body) => { const res = mockRes(); await ctrl.receiveOrder(req(poId, body), res, (e) => { throw e; }); return res; };
async function assertInvariant() {
  const r = await ledger.verifyLedgerInvariant(RID);
  assert.equal(r.ok, true, `ledger drift: ${JSON.stringify(r.mismatches)}`);
}

async function setup({ ordered = 10, cost = 50, status = 'sent' } = {}) {
  const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 50 });
  const po = await poMod.createWithNumber({
    restaurantId: RID, status,
    lines: [{ ingredientId: ing._id, name: 'Milk', unit: 'litre', orderedQty: ordered, unitCost: cost }],
  });
  return { ing, po, lineId: String(po.lines[0]._id) };
}

describe('receiveOrder', () => {
  it('(a) exact delivery: stock up by the amount, PO received, one purchase row tagged to the PO', async () => {
    const { ing, po, lineId } = await setup();
    const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10 }] });
    assert.equal(res.body.status, 'received');
    assert.equal(res.body.lines[0].receivedQty, 10);
    assert.equal((await Ingredient.findById(ing._id)).stock, 10);
    const rows = await StockLog.find({ ingredientId: ing._id }).lean();
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].type, rows[0].referenceType, String(rows[0].referenceId), rows[0].quantity],
      ['purchase', 'purchase_order', String(po._id), 10]);
    await assertInvariant();
  });

  it('(b) short delivery leaves the PO partial; the rest arriving later completes it', async () => {
    const { ing, po, lineId } = await setup();
    const first = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 6 }] });
    assert.equal(first.body.status, 'partial');
    const second = await receive(po._id, { receiveSeq: 1, lines: [{ lineId, arrived: 4 }] });
    assert.equal(second.body.status, 'received');
    assert.equal(second.body.lines[0].receivedQty, 10);
    assert.equal((await Ingredient.findById(ing._id)).stock, 10, 'incremental, never re-added');
    await assertInvariant();
  });

  it('(c) over delivery is accepted as it arrived', async () => {
    const { ing, po, lineId } = await setup();
    const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 12 }] });
    assert.equal(res.body.status, 'received');
    assert.equal((await Ingredient.findById(ing._id)).stock, 12);
    await assertInvariant();
  });

  it('(d) damaged is recorded but never enters stock', async () => {
    const { ing, po, lineId } = await setup();
    const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 8, damaged: 2 }] });
    assert.equal(res.body.lines[0].damagedQty, 2);
    assert.equal(res.body.status, 'partial', 'damaged goods do not count as received');
    assert.equal((await Ingredient.findById(ing._id)).stock, 8);
    await assertInvariant();
  });

  it('(e) a changed price writes exactly one costHistory row and updates cost', async () => {
    const { ing, po, lineId } = await setup();
    await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10, unitCost: 55 }] });
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.cost, 55);
    assert.equal(after.costHistory.length, 1);
    assert.equal(after.costHistory[0].source, 'purchase_order');
  });

  it('(f) an unchanged price writes no costHistory row', async () => {
    const { ing, po, lineId } = await setup();
    await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10, unitCost: 50 }] });
    assert.equal((await Ingredient.findById(ing._id).lean()).costHistory.length, 0);
  });

  it('(g) a double submit with the same receiveSeq moves stock once', async () => {
    const { ing, po, lineId } = await setup();
    const body = { receiveSeq: 0, lines: [{ lineId, arrived: 10 }] };
    const [a, b] = await Promise.all([receive(po._id, body), receive(po._id, body)]);
    assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 409]);
    assert.equal((await Ingredient.findById(ing._id)).stock, 10);
    assert.equal(await StockLog.countDocuments({ ingredientId: ing._id }), 1);
    await assertInvariant();
  });

  it('(h) an ingredient deactivated since the draft refuses the whole receipt, naming it', async () => {
    const { ing, po, lineId } = await setup();
    await Ingredient.updateOne({ _id: ing._id }, { $set: { isActive: false } });
    const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10 }] });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /Milk/);
    assert.equal(await StockLog.countDocuments(), 0);
    assert.equal((await PO.findById(po._id)).receiveSeq, 0, 'a refused receipt does not consume the sequence');
  });

  it('(i) a cancelled or received PO refuses with 409 and moves nothing', async () => {
    for (const status of ['cancelled', 'received']) {
      await StockLog.deleteMany({});
      const { po, lineId } = await setup({ status });
      const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 1 }] });
      assert.equal(res.statusCode, 409, status);
      assert.equal(await StockLog.countDocuments(), 0);
    }
  });

  it('(j) bad input: negative, non-number, unknown line, nothing arriving', async () => {
    const { po, lineId } = await setup();
    for (const lines of [
      [{ lineId, arrived: -1 }],
      [{ lineId, arrived: 'ten' }],
      [{ lineId: String(new mongoose.Types.ObjectId()), arrived: 1 }],
      [{ lineId, arrived: 0 }],
      [{ lineId, arrived: 1, unitCost: -5 }],
    ]) {
      const res = await receive(po._id, { receiveSeq: 0, lines });
      assert.equal(res.statusCode, 400, JSON.stringify(lines));
    }
    assert.equal(await StockLog.countDocuments(), 0);
  });

  it('(k) paying cash books one approved expense linked to the PO', async () => {
    const { po, lineId } = await setup();
    const catId = new mongoose.Types.ObjectId();
    const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10 }], paymentMode: 'cash', expenseCategoryId: String(catId) });
    assert.equal(res.body.paymentStatus, 'paid');
    const exp = await Expense.findById(res.body.paidExpenseId).lean();
    assert.equal(exp.amount, 500);
    assert.equal(String(exp.poId), String(po._id));
    assert.equal(exp.inventoryItems?.length || 0, 0, 'the PO already moved the stock; the expense must not move it again');
  });

  it('(l) each cash receipt on the same PO books its own expense, valued at that receipt', async () => {
    const { po, lineId } = await setup();
    const catId = new mongoose.Types.ObjectId();
    const first = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 6 }], paymentMode: 'cash', expenseCategoryId: String(catId) });
    assert.equal(first.body.paymentStatus, 'paid');
    const second = await receive(po._id, { receiveSeq: 1, lines: [{ lineId, arrived: 4 }], paymentMode: 'cash', expenseCategoryId: String(catId) });
    assert.equal(second.body.paymentStatus, 'paid');
    const expenses = await Expense.find({ poId: po._id }).sort({ createdAt: 1 }).lean();
    assert.equal(expenses.length, 2);
    assert.deepEqual(expenses.map((e) => e.amount), [300, 200]);
    for (const e of expenses) assert.equal(e.inventoryItems?.length || 0, 0, 'the PO already moved the stock; the expense must not move it again');
  });

  it('(m) a ledger failure after the claim restores the PO and leaves no ledger rows behind', async () => {
    const { ing, po, lineId } = await setup();
    ctrl.__setStockApplier(async () => { throw new Error('simulated ledger failure'); });
    try {
      await assert.rejects(
        () => receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10 }] }),
        /simulated ledger failure/,
      );
      const after = await PO.findById(po._id).lean();
      assert.equal(after.receiveSeq, 1, 'the sequence stays bumped — no reuse, the client refetches and retries');
      assert.equal(after.status, 'sent', 'status restored to what it was before this receipt');
      assert.equal(after.lines[0].receivedQty, 0, 'receivedQty restored');
      assert.equal(after.totalAmount, po.totalAmount, 'totalAmount restored');
      assert.equal(await StockLog.countDocuments({ ingredientId: ing._id }), 0);
      assert.equal((await Ingredient.findById(ing._id)).stock, 0);
      await assertInvariant();
    } finally {
      ctrl.__setStockApplier(null);
    }
  });

  it('(n) a draft edit landing between the read and the claim gets 409 and moves nothing', async () => {
    const { ing, po, lineId } = await setup({ status: 'draft' });
    ctrl.__setPreClaimHook(async () => {
      // The real concurrent writer: updateOrder, the only other write to
      // `lines`. It bumps receiveSeq, and that is what the claim catches.
      const res = mockRes();
      await purchasing.updateOrder(
        { params: { restaurantId: String(RID), poId: String(po._id) }, body: { lines: [{ ingredientId: ing._id, orderedQty: 99, unitCost: 50 }] }, user: { restaurantId: String(RID) } },
        res, (e) => { throw e; },
      );
      assert.equal(res.statusCode, 200);
    });
    try {
      const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10 }] });
      assert.equal(res.statusCode, 409);
      assert.equal(await StockLog.countDocuments(), 0);
      const after = await PO.findById(po._id).lean();
      assert.equal(after.lines[0].orderedQty, 99, 'the concurrent edit is not clobbered by the refused receipt');
      assert.equal(after.receiveSeq, 1, 'the edit bumped the sequence; the refused receipt did not');
      assert.equal(after.lines[0].receivedQty, 0);
      await assertInvariant();
    } finally {
      ctrl.__setPreClaimHook(null);
    }
  });

  it('(o) a cancel landing between the read and the claim gets 409 and moves nothing', async () => {
    const { po, lineId } = await setup();
    ctrl.__setPreClaimHook(async () => {
      const res = mockRes();
      await purchasing.cancelOrder({ params: { restaurantId: String(RID), poId: String(po._id) }, body: {}, user: { restaurantId: String(RID) } }, res, (e) => { throw e; });
      assert.equal(res.body.status, 'cancelled');
    });
    try {
      const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10 }] });
      assert.equal(res.statusCode, 409);
      assert.equal(await StockLog.countDocuments(), 0);
      const after = await PO.findById(po._id).lean();
      assert.equal(after.status, 'cancelled');
      assert.equal(after.receiveSeq, 0);
      await assertInvariant();
    } finally {
      ctrl.__setPreClaimHook(null);
    }
  });

  it('(p) a PO whose stored line lacks a defaulted field, in a different key order, is still receivable', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Milk', unit: 'litre', cost: 50 });
    const lineId = new mongoose.Types.ObjectId();
    const { insertedId } = await PO.collection.insertOne({
      restaurantId: RID, poNumber: 'PO-0077', status: 'sent', receiveSeq: 0, totalAmount: 500,
      // No damagedQty / suggestedQty / packSize; keys not in schema order — as a migrated or older row can be.
      lines: [{ unitCost: 50, orderedQty: 10, _id: lineId, name: 'Milk', ingredientId: ing._id, unit: 'litre', receivedQty: 0 }],
    });
    const res = await receive(insertedId, { receiveSeq: 0, lines: [{ lineId: String(lineId), arrived: 10 }] });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal(res.body.status, 'received');
    assert.equal((await Ingredient.findById(ing._id)).stock, 10);
    await assertInvariant();
  });
  it('(q) C1: a receipt line with no unitCost keeps the line price and never touches the ingredient cost', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Saffron', unit: 'g', cost: 0.05 });
    const po = await poMod.createWithNumber({
      restaurantId: RID, status: 'sent',
      lines: [{ ingredientId: ing._id, name: 'Saffron', unit: 'g', packSize: 1000, purchaseUnit: 'pack', orderedQty: 1000, unitCost: 0.045 }],
    });
    const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId: String(po.lines[0]._id), arrived: 1000 }], paymentMode: 'cash' });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.lines[0].unitCost, 0.045);
    assert.equal(res.body.totalAmount, 45);
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.cost, 0.05, 'no price was typed, so the cost is not rewritten');
    assert.equal(after.costHistory.length, 0);
    assert.equal((await Expense.findById(res.body.paidExpenseId).lean()).amount, 45);
    await assertInvariant();
  });

  it('(r) a price within float noise (1e-6) of the current cost writes no costHistory row', async () => {
    const ing = await Ingredient.create({ restaurantId: RID, name: 'Saffron', unit: 'g', cost: 0.3 });
    const po = await poMod.createWithNumber({
      restaurantId: RID, status: 'sent',
      lines: [{ ingredientId: ing._id, name: 'Saffron', unit: 'g', orderedQty: 100, unitCost: 0.3 }],
    });
    await receive(po._id, { receiveSeq: 0, lines: [{ lineId: String(po.lines[0]._id), arrived: 100, unitCost: 0.1 + 0.2 }] }); // 0.30000000000000004
    assert.equal((await Ingredient.findById(ing._id).lean()).costHistory.length, 0);
    await assertInvariant();
  });

  it('(s, Slice 7) an edited price on the receipt line writes that price as the ledger row\'s unitCost', async () => {
    const { ing, po, lineId } = await setup({ cost: 50 });
    await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10, unitCost: 55 }] });
    const row = await StockLog.findOne({ ingredientId: ing._id, type: 'purchase' }).lean();
    assert.equal(row.unitCost, 55);
    await assertInvariant();
  });

  it('(t, Slice 7) with no price sent, the ledger row carries the PO line\'s unitCost, not the ingredient\'s current cost', async () => {
    // setup() always creates the ingredient with cost 50; pass a different
    // line price so the two cannot be confused for one another.
    const { ing, po, lineId } = await setup({ cost: 60 });
    await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10 }] });
    const row = await StockLog.findOne({ ingredientId: ing._id, type: 'purchase' }).lean();
    assert.equal(row.unitCost, 60);
    await assertInvariant();
  });
});
