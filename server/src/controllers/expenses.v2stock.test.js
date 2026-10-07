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
 *
 * Fix round 1 (I1): a v2 void used to reach applyStockChange with whatever
 * ingredientId the expense's inventoryItems carried, even a LEGACY id from
 * before cutover — applyStockChange silently skips an id it doesn't own, so
 * the expense went voided while nothing ever reversed. (d)/(e) below cover
 * the resolve-before-void-write fix: a legacy id resolves onto its
 * IngredientV2 migration twin (`legacyId`/`legacySource: 'ingredient'`) when
 * one exists, and refuses the whole void with 409 when it doesn't.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, IngredientV2, Ingredient, StockLogV2, Expense, ctrl, flag, ledger;

before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'expensesV2StockTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  IngredientV2 = (await import('../models/v2/Ingredient.js')).default;
  Ingredient = (await import('../models/Ingredient.js')).default;
  StockLogV2 = (await import('../models/v2/StockLog.js')).default;
  Expense = (await import('../models/Expense.js')).default;
  ctrl = await import('./expenses.controller.js');
  flag = await import('../services/v2/inventoryFlag.js');
  ledger = await import('../services/v2/stockLedger.service.js');
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), IngredientV2.deleteMany({}), Ingredient.deleteMany({}), StockLogV2.deleteMany({}), Expense.deleteMany({})]);
  flag.__clearFlagCache();
});

const owner = () => ({ name: 'O', email: `o-${Math.random()}@x.com`, phone: '9999999999', passwordHash: 'x' });
const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const req = (rid, body, params = {}) => ({
  params: { restaurantId: String(rid), ...params }, body, query: {},
  user: { restaurantId: String(rid), id: String(new mongoose.Types.ObjectId()), role: 'owner', name: 'Owner' },
});

/** An already-voidable stock-purchase expense, inserted directly (bypassing createExpense)
 * so its inventoryItems can carry a pre-cutover LEGACY ingredient id. */
const stockExpense = (rid, ingredientId) => {
  const uid = new mongoose.Types.ObjectId();
  return Expense.create({
    restaurantId: rid, type: 'expense', amount: 250, occurredAt: new Date(),
    category: new mongoose.Types.ObjectId(), paymentMode: 'cash',
    recordedBy: { userId: uid, name: 'Owner', role: 'owner' },
    approval: { status: 'approved', by: uid, byName: 'Owner', at: new Date() },
    inventoryItems: [{ ingredientId, name: 'Sugar', unit: 'kg', quantity: 5, amount: 250 }],
  });
};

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

  it('(d) void on a pre-cutover expense reverses stock on the ingredient\'s v2 twin', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const legacyIngredientId = new mongoose.Types.ObjectId(); // never existed in ingredients_v2
    const twin = await IngredientV2.create({
      restaurantId: r._id, name: 'Sugar', unit: 'kg',
      legacyId: legacyIngredientId, legacySource: 'ingredient',
    });
    // Migration's opening balance for the twin already includes this purchase.
    await ledger.applyStockChange(r._id, [{ ingredientId: twin._id, delta: 5 }], { type: 'purchase', referenceType: 'migration', note: 'seed' });

    const exp = await stockExpense(r._id, legacyIngredientId);
    const res = mockRes();
    await ctrl.voidExpense(req(r._id, { reason: 'wrong entry' }, { id: String(exp._id) }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    assert.equal((await IngredientV2.findById(twin._id)).stock, 0, 'twin stock reversed, not left at its seeded 5');
    const rows = await StockLogV2.find({ referenceType: 'expense_void' }).lean();
    assert.equal(rows.length, 1, 'exactly one expense_void row');
    assert.deepEqual([rows[0].type, rows[0].quantity, String(rows[0].ingredientId)], ['purchase', -5, String(twin._id)]);
    assert.equal((await ledger.verifyLedgerInvariant(r._id)).ok, true);
  });

  it('(e) void on a pre-cutover expense with no v2 twin refuses (409), voids nothing', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const legacyIngredientId = new mongoose.Types.ObjectId(); // no IngredientV2 row references this as legacyId
    const exp = await stockExpense(r._id, legacyIngredientId);

    const res = mockRes();
    await ctrl.voidExpense(req(r._id, { reason: 'wrong entry' }, { id: String(exp._id) }), res, (e) => { throw e; });

    assert.equal(res.statusCode, 409);
    assert.match(res.body.error, /not in the new inventory/i);
    const stillLive = await Expense.findById(exp._id).lean();
    assert.notEqual(stillLive.voided?.isVoided, true, 'nothing may be voided when the reversal cannot be resolved');
    assert.equal(await StockLogV2.countDocuments({ referenceType: 'expense_void' }), 0);
  });

  it('(f, Slice 7) create stamps unitCost = amount / quantity on the ledger row', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const ing = await IngredientV2.create({ restaurantId: r._id, name: 'Sugar', unit: 'kg' });
    const res = mockRes();
    await ctrl.createExpense(req(r._id, {
      type: 'expense', paymentMode: 'cash', category: String(new mongoose.Types.ObjectId()),
      inventoryItems: [{ ingredientId: String(ing._id), quantity: 4, amount: 200 }],
    }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    const row = await StockLogV2.findOne({ ingredientId: ing._id, type: 'purchase' }).lean();
    assert.equal(row.unitCost, 50);
    assert.equal((await ledger.verifyLedgerInvariant(r._id)).ok, true);
  });

  it('(g, Slice 7) voiding it writes the negative row with the same unitCost', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const ing = await IngredientV2.create({ restaurantId: r._id, name: 'Sugar', unit: 'kg' });
    const made = mockRes();
    await ctrl.createExpense(req(r._id, {
      type: 'expense', paymentMode: 'cash', category: String(new mongoose.Types.ObjectId()),
      inventoryItems: [{ ingredientId: String(ing._id), quantity: 4, amount: 200 }],
    }), made, (e) => { throw e; });
    const voided = mockRes();
    await ctrl.voidExpense(req(r._id, { reason: 'wrong entry' }, { id: String(made.body._id) }), voided, (e) => { throw e; });
    const rev = await StockLogV2.findOne({ referenceType: 'expense_void' }).lean();
    assert.equal(rev.unitCost, 50);
    assert.equal((await ledger.verifyLedgerInvariant(r._id)).ok, true);
  });

  it('(h, Task 10) create updates the v2 ingredient cost + costHistory, not legacy costPerUnit', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const ing = await IngredientV2.create({ restaurantId: r._id, name: 'Sugar', unit: 'kg', cost: 40 });
    const res = mockRes();
    await ctrl.createExpense(req(r._id, {
      type: 'expense', paymentMode: 'cash', category: String(new mongoose.Types.ObjectId()),
      inventoryItems: [{ ingredientId: String(ing._id), quantity: 4, amount: 200 }],
    }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    const updated = await IngredientV2.findById(ing._id).lean();
    assert.equal(updated.cost, 50);
    assert.equal(updated.costHistory.length, 1);
    assert.equal(updated.costHistory[0].cost, 50);
    assert.equal(updated.costHistory[0].source, 'add_stock');
    assert.equal(await Ingredient.countDocuments({ costPerUnit: 50 }), 0);
  });

  it('(i, Task 10) create skips the cost write when the price is unchanged', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const ing = await IngredientV2.create({ restaurantId: r._id, name: 'Sugar', unit: 'kg', cost: 50 });
    const res = mockRes();
    await ctrl.createExpense(req(r._id, {
      type: 'expense', paymentMode: 'cash', category: String(new mongoose.Types.ObjectId()),
      inventoryItems: [{ ingredientId: String(ing._id), quantity: 4, amount: 200 }],
    }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    const updated = await IngredientV2.findById(ing._id).lean();
    assert.equal(updated.cost, 50);
    assert.equal(updated.costHistory.length, 0, 'no new history entry when the price did not change');
  });

  it('(j, Task 10 fix round 1) two lines for the same ingredient in one expense end on the LAST price, not skipped against the pre-loop snapshot', async () => {
    const r = await Restaurant.create({ name: 'V2', owner: owner(), flags: { inventoryV2: true } });
    const ing = await IngredientV2.create({ restaurantId: r._id, name: 'Sugar', unit: 'kg', cost: 40 });
    const res = mockRes();
    await ctrl.createExpense(req(r._id, {
      type: 'expense', paymentMode: 'cash', category: String(new mongoose.Types.ObjectId()),
      inventoryItems: [
        { ingredientId: String(ing._id), quantity: 1, amount: 45 }, // 45/kg
        { ingredientId: String(ing._id), quantity: 1, amount: 40 }, // back to 40/kg
      ],
    }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    const updated = await IngredientV2.findById(ing._id).lean();
    assert.equal(updated.cost, 40, 'final cost is the LAST line\'s price, not left at the first (last-price-wins)');
    assert.deepEqual(updated.costHistory.map((h) => h.cost), [45, 40], 'both real changes get their own history row, in order');
  });
});
