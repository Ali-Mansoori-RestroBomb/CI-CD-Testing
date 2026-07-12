/**
 * editExpense — fix a mistaken date/amount/mode in place instead of void + re-enter.
 * Owner/manager only (route-gated); keeps an editHistory audit trail on the doc.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, Expense, editExpense;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ editExpense } = await import('./expenses.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Expense.deleteMany({}); });

const RID = new mongoose.Types.ObjectId();
function mockRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } };
}
function req(id, body) {
  return {
    params: { restaurantId: String(RID), id: String(id) },
    body,
    user: { id: String(new mongoose.Types.ObjectId()), role: 'owner', name: 'Owner O', restaurantId: String(RID) },
  };
}
async function seed(over = {}) {
  return Expense.create({
    restaurantId: RID, type: 'expense', amount: 255, paymentMode: 'upi',
    paidTo: 'Veg vendor', occurredAt: new Date('2026-07-10T10:00:00Z'),
    approval: { status: 'approved' }, ...over,
  });
}

describe('editExpense', () => {
  it('edits amount, date, mode, paidTo, notes and records an editHistory entry', async () => {
    const e = await seed();
    const res = mockRes();
    await editExpense(req(e._id, {
      amount: 525, occurredAt: '2026-07-11T09:00:00Z', paymentMode: 'cash',
      paidTo: 'New vendor', notes: 'typo fixed',
    }), res, (err) => { throw err; });

    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const saved = await Expense.findById(e._id).lean();
    assert.equal(saved.amount, 525);
    assert.equal(saved.paymentMode, 'cash');
    assert.equal(saved.paidTo, 'New vendor');
    assert.equal(saved.notes, 'typo fixed');
    assert.equal(new Date(saved.occurredAt).toISOString(), '2026-07-11T09:00:00.000Z');
    assert.equal(saved.editHistory.length, 1);
    assert.equal(saved.editHistory[0].byName, 'Owner O');
    const fields = saved.editHistory[0].changes.map((c) => c.field).sort();
    assert.deepEqual(fields, ['amount', 'notes', 'occurredAt', 'paidTo', 'paymentMode']);
    const amountChange = saved.editHistory[0].changes.find((c) => c.field === 'amount');
    assert.equal(amountChange.from, '255');
    assert.equal(amountChange.to, '525');
  });

  it('rejects editing a voided expense with 409', async () => {
    const e = await seed({ voided: { isVoided: true, reason: 'x', at: new Date() } });
    const res = mockRes();
    await editExpense(req(e._id, { amount: 100 }), res, (err) => { throw err; });
    assert.equal(res.statusCode, 409);
  });

  it('rejects amount <= 0 with 400', async () => {
    const e = await seed();
    const res = mockRes();
    await editExpense(req(e._id, { amount: 0 }), res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
  });

  it('rejects an invalid paymentMode with 400', async () => {
    const e = await seed();
    const res = mockRes();
    await editExpense(req(e._id, { paymentMode: 'crypto' }), res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
  });

  it('blocks amount edits on stock-purchase expenses (inventory already moved) but allows date/notes', async () => {
    const e = await seed({
      inventoryItems: [{ ingredientId: new mongoose.Types.ObjectId(), name: 'Maida', quantity: 2, unit: 'kg', amount: 255 }],
    });
    // amount → 400
    let res = mockRes();
    await editExpense(req(e._id, { amount: 300 }), res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /stock/i);
    // date/notes → fine
    res = mockRes();
    await editExpense(req(e._id, { occurredAt: '2026-07-09T08:00:00Z', notes: 'right day' }), res, (err) => { throw err; });
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const saved = await Expense.findById(e._id).lean();
    assert.equal(saved.notes, 'right day');
    assert.equal(saved.amount, 255); // untouched
  });

  it('blocks amount edits on PO-linked expenses', async () => {
    const e = await seed({ poId: new mongoose.Types.ObjectId() });
    const res = mockRes();
    await editExpense(req(e._id, { amount: 999 }), res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /purchase order/i);
  });

  it('no-op body (nothing editable) → 400', async () => {
    const e = await seed();
    const res = mockRes();
    await editExpense(req(e._id, {}), res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
  });

  it('404 for an expense from another restaurant', async () => {
    const other = await Expense.create({
      restaurantId: new mongoose.Types.ObjectId(), type: 'expense', amount: 10,
      paymentMode: 'cash', approval: { status: 'approved' },
    });
    const res = mockRes();
    await editExpense(req(other._id, { amount: 20 }), res, (err) => { throw err; });
    assert.equal(res.statusCode, 404);
  });
});
