import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, StockLog, PO, Expense, ctrl, ledger, poMod;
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

  it('(n) a receive against a PO whose lines were edited after the handler read them gets 409 and moves nothing', async () => {
    const { po, lineId } = await setup();
    ctrl.__setPreClaimHook(async () => {
      // Simulate a concurrent draft edit landing between this handler's
      // initial read and its claim — e.g. updateOrder changing the ordered
      // quantity on the same line. This is exactly what the claim's `lines`
      // guard exists to catch: status stays 'draft'/'sent'/'partial' and
      // receiveSeq is untouched by a plain edit, so only an exact match on
      // the lines this handler actually read can tell the two apart.
      await PO.updateOne(
        { _id: po._id, 'lines._id': new mongoose.Types.ObjectId(lineId) },
        { $set: { 'lines.$.orderedQty': 99 } },
      );
    });
    try {
      const res = await receive(po._id, { receiveSeq: 0, lines: [{ lineId, arrived: 10 }] });
      assert.equal(res.statusCode, 409);
      assert.equal(await StockLog.countDocuments(), 0);
      const after = await PO.findById(po._id).lean();
      assert.equal(after.lines[0].orderedQty, 99, 'the concurrent edit is not clobbered by the refused receipt');
      assert.equal(after.receiveSeq, 0, 'a refused receipt does not consume the sequence');
      assert.equal(after.lines[0].receivedQty, 0);
    } finally {
      ctrl.__setPreClaimHook(null);
    }
  });
});
