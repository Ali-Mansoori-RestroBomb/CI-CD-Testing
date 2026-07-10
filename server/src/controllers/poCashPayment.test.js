import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, PurchaseOrder, Expense, Ingredient, ExpenseCategory, receivePurchaseOrder;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: PurchaseOrder } = await import('../models/PurchaseOrder.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ default: Ingredient } = await import('../models/Ingredient.js'));
  ({ default: ExpenseCategory } = await import('../models/ExpenseCategory.js'));
  await import('../models/MenuItem.js'); await import('../models/Recipe.js'); await import('../models/StockLog.js'); await import('../models/Restaurant.js');
  ({ receivePurchaseOrder } = await import('./inventory.controller.js'));
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([PurchaseOrder.deleteMany({}), Expense.deleteMany({}), Ingredient.deleteMany({})]); });

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('receivePurchaseOrder cash payment', () => {
  it('creates a linked cash expense and marks the PO paid', async () => {
    const rid = new mongoose.Types.ObjectId();
    const cat = await ExpenseCategory.create({ restaurantId: rid, name: 'Raw Material / Purchase', kind: 'expense', pnlGroup: 'cogs' });
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Flour', unit: 'kg', currentStock: 0 });
    const po = await PurchaseOrder.create({
      restaurantId: rid, status: 'sent', totalAmount: 900,
      items: [{ ingredientId: ing._id, orderedQty: 10, receivedQty: 0, unitCost: 90 }],
    });
    const req = {
      params: { restaurantId: String(rid), poId: String(po._id) },
      user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), name: 'R', role: 'owner' },
      body: { paymentMode: 'cash', expenseCategoryId: String(cat._id) },
    };
    const res = mockRes();
    await receivePurchaseOrder(req, res, (e) => { if (e) throw e; });
    assert.ok(res.statusCode < 400, JSON.stringify(res.body));

    const exp = await Expense.findOne({ restaurantId: rid, poId: po._id }).lean();
    assert.ok(exp, 'linked expense created');
    assert.equal(exp.amount, 900);
    assert.equal(exp.paymentMode, 'cash');
    const after = await PurchaseOrder.findById(po._id).lean();
    assert.equal(after.paymentStatus, 'paid');
    assert.equal(String(after.paidExpenseId), String(exp._id));
  });

  it('does not create an expense for a credit receive', async () => {
    const rid = new mongoose.Types.ObjectId();
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Sugar', unit: 'kg', currentStock: 0 });
    const po = await PurchaseOrder.create({ restaurantId: rid, status: 'sent', totalAmount: 500, items: [{ ingredientId: ing._id, orderedQty: 5, receivedQty: 0, unitCost: 100 }] });
    const req = { params: { restaurantId: String(rid), poId: String(po._id) }, user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), name: 'R' }, body: {} };
    await receivePurchaseOrder(req, mockRes(), (e) => { if (e) throw e; });
    assert.equal(await Expense.countDocuments({ restaurantId: rid }), 0);
    assert.equal((await PurchaseOrder.findById(po._id).lean()).paymentStatus, 'unpaid');
  });
});
