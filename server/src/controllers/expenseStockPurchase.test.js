/**
 * Stock-purchase expense: createExpense with inventoryItems ADDS stock (StockLog
 * referenceType 'expense') + refreshes cost; voidExpense REVERSES the stock.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, createExpense, voidExpense, Ingredient, StockLog, Expense, ExpenseCategory;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: Ingredient } = await import('../models/Ingredient.js'));
  ({ default: StockLog } = await import('../models/StockLog.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ default: ExpenseCategory } = await import('../models/ExpenseCategory.js'));
  await import('../models/MenuItem.js');
  await import('../models/Recipe.js');
  await import('../models/Restaurant.js');
  ({ createExpense, voidExpense } = await import('./expenses.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({}); });

function mockRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}

describe('stock-purchase expense', () => {
  it('adds stock + cost on create, reverses on void', async () => {
    const rid = new mongoose.Types.ObjectId();
    const uid = new mongoose.Types.ObjectId();
    const cat = await ExpenseCategory.create({ restaurantId: rid, name: 'Vegetables & Fruits', kind: 'expense', pnlGroup: 'cogs' });
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Tomato', unit: 'kg', currentStock: 5 });

    const req = {
      params: { restaurantId: String(rid) },
      user: { restaurantId: String(rid), id: String(uid), role: 'owner', name: 'Owner' },
      body: {
        type: 'expense', paymentMode: 'cash', category: String(cat._id), paidTo: 'Local Market',
        inventoryItems: [{ ingredientId: String(ing._id), quantity: 2, amount: 100 }],
      },
    };
    const res = mockRes();
    await createExpense(req, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(res.body.amount, 100, 'expense amount = sum of lines');
    const expId = res.body._id;

    const afterAdd = await Ingredient.findById(ing._id).lean();
    assert.equal(afterAdd.currentStock, 7, 'stock 5 + 2 = 7');
    assert.equal(afterAdd.costPerUnit, 50, 'cost = 100/2 = 50/kg');
    const addLog = await StockLog.findOne({ ingredientId: ing._id, referenceType: 'expense' }).lean();
    assert.ok(addLog, 'StockLog referenceType=expense written');
    assert.equal(addLog.quantity, 2);

    // void → reverse
    const vreq = { params: { restaurantId: String(rid), id: String(expId) }, user: req.user, body: { reason: 'test' } };
    const vres = mockRes();
    await voidExpense(vreq, vres, (e) => { if (e) throw e; });
    assert.equal(vres.statusCode, 200);
    const afterVoid = await Ingredient.findById(ing._id).lean();
    assert.equal(afterVoid.currentStock, 5, 'stock reversed back to 5');
    const voidLog = await StockLog.findOne({ ingredientId: ing._id, referenceType: 'expense_void' }).lean();
    assert.ok(voidLog, 'reversal StockLog written');
    assert.equal(voidLog.quantity, -2);
  });

  it('a plain expense (no inventoryItems) touches no stock', async () => {
    const rid = new mongoose.Types.ObjectId();
    const cat = await ExpenseCategory.create({ restaurantId: rid, name: 'Rent', kind: 'expense', pnlGroup: 'operating' });
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Onion', unit: 'kg', currentStock: 3 });
    const req = {
      params: { restaurantId: String(rid) },
      user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'owner', name: 'O' },
      body: { type: 'expense', amount: 500, paymentMode: 'cash', category: String(cat._id) },
    };
    const res = mockRes();
    await createExpense(req, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 201);
    assert.equal((await Ingredient.findById(ing._id).lean()).currentStock, 3, 'unchanged');
    assert.equal(await StockLog.countDocuments({ restaurantId: rid }), 0);
  });
});
