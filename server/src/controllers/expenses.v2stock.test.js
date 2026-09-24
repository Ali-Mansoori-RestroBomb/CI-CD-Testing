/**
 * Expense stock lines on a v2 outlet (Slice 6 Task 8).
 *
 * createExpense's inventoryItems branch and voidExpense's reversal branch
 * used to refuse with 409 on a v2 outlet (server/src/controllers/v2/legacyRefusal.test.js
 * covers the five siblings that still do). These two now move stock through
 * the v2 ledger instead — create writes a `purchase` row tagged to the
 * expense, void writes the negative `purchase` reversal tagged expense_void
 * (D7: a negative PURCHASE, not a `waste`/`adjustment`, so the ledger's
 * Purchased column nets to what was really bought).
 *
 * Legacy-outlet behavior is unchanged and covered separately in
 * expenseStockPurchase.test.js / expensesLegacyRefusal.test.js.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, IngredientV2, StockLogV2, Expense, ctrl, flag, ledger;

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'expensesV2StockTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  StockLogV2 = (await import('../models/v2/StockLog.js')).default;
  Expense = (await import('../models/Expense.js')).default;
  ctrl = await import('./expenses.controller.js');
  flag = await import('../services/v2/inventoryFlag.js');
  ledger = await import('../services/v2/stockLedger.service.js');
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), IngredientV2.deleteMany({}), StockLogV2.deleteMany({}), Expense.deleteMany({})]);
  flag.__clearFlagCache();
});

const owner = () => ({ name: 'O', email: `o-${Math.random()}@x.com`, phone: '9999999999', passwordHash: 'x' });
const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const req = (rid, body, params = {}) => ({
  params: { restaurantId: String(rid), ...params }, body, query: {},
  user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'owner', name: 'Owner' },
});

describe('expense stock lines on a v2 outlet', () => {
  it('(a) create adds stock through the v2 ledger, tagged to the expense', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const ing = await IngredientV2.create({ restaurantId: r._id, name: 'Sugar', unit: 'kg' });
    const res = mockRes();
    await ctrl.createExpense(req(r._id, {
      type: 'expense', paymentMode: 'cash', category: String(new mongoose.Types.ObjectId()),
      inventoryItems: [{ ingredientId: String(ing._id), quantity: 5, amount: 250 }],
    }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal((await IngredientV2.findById(ing._id)).stock, 5);
    const row = await StockLogV2.findOne({ ingredientId: ing._id }).lean();
    assert.deepEqual([row.type, row.referenceType, String(row.referenceId)], ['purchase', 'expense', String(res.body._id)]);
    assert.equal((await ledger.verifyLedgerInvariant(r._id)).ok, true);
  });

  it('(b) a legacy ingredient id on a v2 outlet is refused, not silently written to legacy', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const res = mockRes();
    await ctrl.createExpense(req(r._id, {
      type: 'expense', paymentMode: 'cash', category: String(new mongoose.Types.ObjectId()),
      inventoryItems: [{ ingredientId: String(new mongoose.Types.ObjectId()), quantity: 1, amount: 10 }],
    }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.equal(await Expense.countDocuments(), 0);
  });

  it('(c) void reverses with a negative purchase row tagged expense_void; the invariant holds', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const ing = await IngredientV2.create({ restaurantId: r._id, name: 'Sugar', unit: 'kg' });
    const made = mockRes();
    await ctrl.createExpense(req(r._id, {
      type: 'expense', paymentMode: 'cash', category: String(new mongoose.Types.ObjectId()),
      inventoryItems: [{ ingredientId: String(ing._id), quantity: 5, amount: 250 }],
    }), made, (e) => { throw e; });
    const voided = mockRes();
    await ctrl.voidExpense(req(r._id, { reason: 'wrong entry' }, { id: String(made.body._id) }), voided, (e) => { throw e; });
    assert.equal((await IngredientV2.findById(ing._id)).stock, 0);
    const rev = await StockLogV2.findOne({ referenceType: 'expense_void' }).lean();
    assert.deepEqual([rev.type, rev.quantity], ['purchase', -5]);
    assert.equal((await ledger.verifyLedgerInvariant(r._id)).ok, true);
  });
});
