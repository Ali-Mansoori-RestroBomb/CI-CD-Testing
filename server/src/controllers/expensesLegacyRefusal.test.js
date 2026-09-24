/**
 * expenses.controller.js — the two stock-writing paths, legacy-outlet
 * regression coverage.
 *
 * Slice 6 Task 8 moved createExpense (inventoryItems branch) and voidExpense
 * (stock reversal branch) onto the v2 ledger when the outlet is on v2 —
 * they no longer refuse with 409 (that behavior is now covered by
 * expenses.v2stock.test.js, which exercises the full v2 lifecycle against
 * real IngredientV2 rows). What this file still proves:
 *   - a legacy outlet's stock-purchase create/void is byte-for-byte unchanged
 *   - a plain expense (no inventoryItems) keeps working on every outlet,
 *     v2 or not — createExpense/voidExpense are not single-purpose handlers,
 *     most expenses never touch stock at all
 *   - a restaurant-id mismatch is still rejected with 403 before anything
 *     inventory-flag-related is even read
 *
 * A v2 outlet whose stock-purchase expense carries a *legacy* ingredient id
 * (as opposed to no id at all) is covered below too — that id is not a v2
 * ingredient no matter which outlet it's attached to, so it is refused the
 * same way an unknown id is.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, Expense, ExpenseCategory, Ingredient, createExpense, voidExpense, flag;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'expensesLegacyRefusalTest' });
  Restaurant = (await import('../models/Restaurant.js')).default;
  Expense = (await import('../models/Expense.js')).default;
  ExpenseCategory = (await import('../models/ExpenseCategory.js')).default;
  Ingredient = (await import('../models/Ingredient.js')).default;
  ({ createExpense, voidExpense } = await import('./expenses.controller.js'));
  flag = await import('../services/v2/inventoryFlag.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
  flag.__clearFlagCache();
});

function mockRes() {
  return {
    body: null,
    statusCode: 200,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

function ownerFixture() {
  return {
    name: 'Owner',
    email: `owner-${Date.now()}-${Math.random()}@example.com`,
    phone: '9999999999',
    passwordHash: 'x',
  };
}

async function outlet(v2) {
  return Restaurant.create({ name: v2 ? 'V2 Outlet' : 'Legacy Outlet', owner: ownerFixture(), flags: { inventoryV2: v2 } });
}

async function stockPurchaseReq(rid, { uid = new mongoose.Types.ObjectId() } = {}) {
  const cat = await ExpenseCategory.create({ restaurantId: rid, name: 'Vegetables', kind: 'expense', pnlGroup: 'cogs' });
  const ing = await Ingredient.create({ restaurantId: rid, name: 'Tomato', unit: 'kg', currentStock: 5 });
  return {
    ing,
    req: {
      params: { restaurantId: String(rid) },
      user: { restaurantId: String(rid), id: String(uid), role: 'owner', name: 'Owner' },
      body: {
        type: 'expense', paymentMode: 'cash', category: String(cat._id), paidTo: 'Local Market',
        inventoryItems: [{ ingredientId: String(ing._id), quantity: 2, amount: 100 }],
      },
    },
  };
}

describe('expenses.controller stock-writing paths on a v2 outlet', () => {
  it('createExpense on a v2 outlet with a legacy ingredient id is refused with 400, and creates no Expense at all', async () => {
    const r = await outlet(true);
    const { req } = await stockPurchaseReq(r._id); // stockPurchaseReq seeds a LEGACY Ingredient row
    const res = mockRes();
    await createExpense(req, res, (e) => { if (e) throw e; });

    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /not found/i);
    assert.equal(await Expense.countDocuments({ restaurantId: r._id }), 0,
      'the v2 ingredient lookup must run before Expense.create — no half-written expense');
  });

  it('createExpense with a stock line is NOT blocked when the flag is off, and touches stock as before', async () => {
    const r = await outlet(false);
    const { ing, req } = await stockPurchaseReq(r._id);
    const res = mockRes();
    await createExpense(req, res, (e) => { if (e) throw e; });

    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.currentStock, 7, 'legacy path must still add stock — guard did not over-block');
  });

  it('a plain expense (no inventoryItems) on a v2 outlet is NOT blocked — the guard is scoped to stock lines only', async () => {
    const r = await outlet(true);
    const cat = await ExpenseCategory.create({ restaurantId: r._id, name: 'Rent', kind: 'expense', pnlGroup: 'operating' });
    const req = {
      params: { restaurantId: String(r._id) },
      user: { restaurantId: String(r._id), id: String(new mongoose.Types.ObjectId()), role: 'owner', name: 'Owner' },
      body: { type: 'expense', amount: 500, paymentMode: 'cash', category: String(cat._id) },
    };
    const res = mockRes();
    await createExpense(req, res, (e) => { if (e) throw e; });
    assert.equal(res.statusCode, 201, 'a plain expense must keep working on a v2 outlet');
  });

  it('createExpense: a restaurant-id mismatch is rejected with 403 before the v2 flag is ever checked', async () => {
    const r = await outlet(true); // v2 ON — if ordering regressed, mismatch would see 409, not 403
    const { req } = await stockPurchaseReq(r._id);
    req.user.restaurantId = String(new mongoose.Types.ObjectId());
    const res = mockRes();
    let caughtErr = null;
    await createExpense(req, res, (e) => { caughtErr = e; });

    assert.ok(caughtErr, 'must reject the mismatched caller via next(err), not fall through');
    assert.equal(caughtErr.status, 403);
    assert.notEqual(res.statusCode, 409, 'must not reveal the outlet\'s v2 status to an unauthorized caller');
  });

  it('voidExpense with a stock-carrying target is NOT blocked when the flag is off, and reverses stock as before', async () => {
    const r = await outlet(false);
    const { ing, req: createReq } = await stockPurchaseReq(r._id);
    const createRes = mockRes();
    await createExpense(createReq, createRes, (e) => { if (e) throw e; });
    const expId = createRes.body._id;

    const vreq = { params: { restaurantId: String(r._id), id: String(expId) }, user: createReq.user, body: { reason: 'test' } };
    const vres = mockRes();
    await voidExpense(vreq, vres, (e) => { if (e) throw e; });

    assert.equal(vres.statusCode, 200);
    const after = await Ingredient.findById(ing._id).lean();
    assert.equal(after.currentStock, 5, 'legacy path must still reverse stock — guard did not over-block');
  });

  it('voidExpense on a pre-cutover expense with no v2 twin for its ingredient is refused (409), not silently voided', async () => {
    // Created while legacy, so inventoryItems carries a LEGACY Ingredient id —
    // then the outlet cuts over to v2 with no migration twin for that
    // ingredient. Fix round 1 (I1): this used to reach applyStockChange, which
    // silently skipped the unowned id — the expense went voided and nothing
    // ever reversed. It must now refuse the void outright.
    const legacyOwner = await outlet(false);
    const { req: createReq } = await stockPurchaseReq(legacyOwner._id);
    const createRes = mockRes();
    await createExpense(createReq, createRes, (e) => { if (e) throw e; });
    const expId = createRes.body._id;

    await Restaurant.updateOne({ _id: legacyOwner._id }, { $set: { 'flags.inventoryV2': true } });
    flag.__clearFlagCache();

    const vreq = {
      params: { restaurantId: String(legacyOwner._id), id: String(expId) },
      user: createReq.user,
      body: { reason: 'test' },
    };
    const vres = mockRes();
    await voidExpense(vreq, vres, (e) => { if (e) throw e; });

    assert.equal(vres.statusCode, 409);
    assert.match(vres.body.error, /not in the new inventory/i);
    const stillLive = await Expense.findById(expId).lean();
    assert.notEqual(stillLive.voided?.isVoided, true, 'nothing may be voided when the reversal cannot be resolved');
  });

  it('voidExpense on a v2 outlet is NOT blocked for a target with no inventoryItems', async () => {
    const r = await outlet(true);
    const cat = await ExpenseCategory.create({ restaurantId: r._id, name: 'Rent', kind: 'expense', pnlGroup: 'operating' });
    const uid = new mongoose.Types.ObjectId();
    const created = await Expense.create({
      restaurantId: r._id, type: 'expense', amount: 500, occurredAt: new Date(),
      category: cat._id, paymentMode: 'cash',
      recordedBy: { userId: uid, name: 'Owner', role: 'owner' },
      approval: { status: 'approved', by: uid, byName: 'Owner', at: new Date() },
    });

    const vreq = { params: { restaurantId: String(r._id), id: String(created._id) }, user: { restaurantId: String(r._id), id: String(uid), role: 'owner' }, body: { reason: 'test' } };
    const vres = mockRes();
    await voidExpense(vreq, vres, (e) => { if (e) throw e; });
    assert.equal(vres.statusCode, 200, 'a plain expense must keep voiding on a v2 outlet');
  });

  it('voidExpense: a restaurant-id mismatch is rejected with 403 before the v2 flag is ever checked', async () => {
    const r = await outlet(false);
    const { req: createReq } = await stockPurchaseReq(r._id);
    const createRes = mockRes();
    await createExpense(createReq, createRes, (e) => { if (e) throw e; });
    const expId = createRes.body._id;

    await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.inventoryV2': true } });
    flag.__clearFlagCache();

    const vreq = {
      params: { restaurantId: String(r._id), id: String(expId) },
      user: { restaurantId: String(new mongoose.Types.ObjectId()), id: String(new mongoose.Types.ObjectId()) },
      body: { reason: 'test' },
    };
    const vres = mockRes();
    let caughtErr = null;
    await voidExpense(vreq, vres, (e) => { caughtErr = e; });

    assert.ok(caughtErr, 'must reject the mismatched caller via next(err), not fall through');
    assert.equal(caughtErr.status, 403);
    assert.notEqual(vres.statusCode, 409, 'must not reveal the outlet\'s v2 status to an unauthorized caller');
  });
});
