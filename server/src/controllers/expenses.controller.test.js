/**
 * Expenses controller — unit tests (mocked Mongoose, no I/O).
 */
import { describe, it, mock, before } from 'node:test';
import assert from 'node:assert/strict';
import Expense from '../models/Expense.js';
import ExpenseCategory from '../models/ExpenseCategory.js';
import Restaurant from '../models/Restaurant.js';

const RID = '507f1f77bcf86cd799439011';

function mockRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } };
}
function mockReq({ body = {}, query = {}, params = {}, role = 'manager', name = 'Manager Mary' } = {}) {
  return { params: { restaurantId: RID, ...params }, query, body, user: { id: 'u1', role, name, restaurantId: RID } };
}
function mockRestaurantThreshold(threshold = 2000) {
  return mock.method(Restaurant, 'findById', () => ({ select: () => ({ lean: async () => ({ settings: { expenses: { approvalThreshold: threshold } } }) }) }));
}

describe('expenses.controller create', () => {
  let ctrl;
  before(async () => { ctrl = await import('./expenses.controller.js'); });

  it('creates an approved expense, stamping recordedBy from the token', async () => {
    const restSpy = mockRestaurantThreshold(2000);
    let created = null;
    const spy = mock.method(Expense, 'create', async (doc) => { created = doc; return { _id: 'e1', ...doc }; });
    try {
      const res = mockRes();
      await ctrl.createExpense(mockReq({ body: { type: 'expense', amount: 250, paymentMode: 'cash', category: '507f1f77bcf86cd799439abc' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      assert.equal(created.recordedBy.name, 'Manager Mary');
      assert.equal(created.recordedBy.role, 'manager');
      assert.equal(created.approval.status, 'approved'); // 250 < 2000 threshold → approved
      assert.equal(created.spentBy.name, 'Manager Mary'); // defaults to recorder when omitted
    } finally { spy.mock.restore(); restSpy.mock.restore(); }
  });

  it('rejects amount <= 0 with 400 before touching the DB', async () => {
    const res = mockRes();
    await ctrl.createExpense(mockReq({ body: { type: 'expense', amount: 0, paymentMode: 'cash' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /amount/i);
  });

  it('requires a category for expense/withdrawal (not for deposit)', async () => {
    const res = mockRes();
    await ctrl.createExpense(mockReq({ body: { type: 'withdrawal', amount: 100, paymentMode: 'cash' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /category/i);
  });

  it('rejects cross-restaurant access with 403', async () => {
    const req = mockReq();
    req.user.restaurantId = '507f1f77bcf86cd799439999';
    const res = mockRes();
    await ctrl.createExpense(req, res, (e) => { /* assertAccess throws → caught by next */ assert.equal(e.status, 403); });
  });

  it('rejects an invalid occurredAt with 400', async () => {
    const res = mockRes();
    await ctrl.createExpense(mockReq({ body: { type: 'deposit', amount: 100, paymentMode: 'cash', occurredAt: 'garbage' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /occurredAt/i);
  });

  it('rejects an absurdly large amount with 400', async () => {
    const res = mockRes();
    await ctrl.createExpense(mockReq({ body: { type: 'deposit', amount: 50000000, paymentMode: 'cash' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /maximum/i);
  });

  it('rejects an invalid supplierId with 400', async () => {
    const res = mockRes();
    await ctrl.createExpense(mockReq({ body: { type: 'deposit', amount: 100, paymentMode: 'cash', supplierId: 'garbage' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /supplierId/i);
  });

  it('rejects an invalid category id (body) with 400', async () => {
    const res = mockRes();
    await ctrl.createExpense(mockReq({ body: { type: 'expense', amount: 100, paymentMode: 'cash', category: 'not-an-id' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /category id/i);
  });

  it('marks a non-owner entry >= threshold as pending', async () => {
    const restSpy = mockRestaurantThreshold(2000);
    let created = null;
    const spy = mock.method(Expense, 'create', async (doc) => { created = doc; return { _id: 'e1', ...doc }; });
    try {
      const res = mockRes();
      await ctrl.createExpense(mockReq({ role: 'manager', body: { type: 'deposit', amount: 5000, paymentMode: 'cash' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      assert.equal(created.approval.status, 'pending');
      assert.equal(created.approval.by, null);
    } finally { spy.mock.restore(); restSpy.mock.restore(); }
  });

  it('auto-approves a non-owner entry below threshold', async () => {
    const restSpy = mockRestaurantThreshold(2000);
    const spy = mock.method(Expense, 'create', async (doc) => ({ _id: 'e1', ...doc }));
    try {
      const res = mockRes();
      await ctrl.createExpense(mockReq({ role: 'cashier', body: { type: 'deposit', amount: 100, paymentMode: 'cash' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      assert.equal(res.body.approval.status, 'approved');
    } finally { spy.mock.restore(); restSpy.mock.restore(); }
  });

  it('auto-approves an owner entry even above threshold (no restaurant load)', async () => {
    const spy = mock.method(Expense, 'create', async (doc) => ({ _id: 'e1', ...doc }));
    try {
      const res = mockRes();
      await ctrl.createExpense(mockReq({ role: 'owner', body: { type: 'deposit', amount: 99999, paymentMode: 'cash' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      assert.equal(res.body.approval.status, 'approved');
    } finally { spy.mock.restore(); }
  });
});

describe('expenses.controller listExpenses validation', () => {
  let ctrl;
  before(async () => { ctrl = await import('./expenses.controller.js'); });

  it('rejects a malformed category id with 400 (not 500)', async () => {
    const res = mockRes();
    await ctrl.listExpenses(mockReq({ query: { category: 'not-an-id' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /category id/i);
  });

  it('rejects a malformed from date with 400 (not 500)', async () => {
    const res = mockRes();
    await ctrl.listExpenses(mockReq({ query: { from: 'nope' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /from date/i);
  });
});

describe('expenses.controller summary', () => {
  let ctrl;
  before(async () => { ctrl = await import('./expenses.controller.js'); });

  it('shapes totals + breakdowns from the aggregate result', async () => {
    const agg = [{
      byType: [{ _id: 'expense', total: 900, count: 3 }, { _id: 'withdrawal', total: 500, count: 1 }],
      byMode: [{ _id: 'cash', total: 1400, count: 4 }],
      byCategory: [{ _id: 'c1', name: 'Rent', total: 800, count: 1 }],
      bySpentBy: [{ _id: { staffId: 's1', name: 'Mary' }, total: 1400, count: 4 }],
      grand: [{ _id: null, total: 1400, count: 4 }],
    }];
    const spy = mock.method(Expense, 'aggregate', async () => agg);
    try {
      const res = mockRes();
      await ctrl.expensesSummary(mockReq({ query: { from: '2026-06-01', to: '2026-06-08' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.total, 1400);
      assert.equal(res.body.count, 4);
      assert.equal(res.body.byType.expense.total, 900);
      assert.equal(res.body.byMode.cash.total, 1400);
      assert.equal(res.body.byCategory[0].name, 'Rent');
      assert.equal(res.body.bySpentBy[0].name, 'Mary');
      assert.equal(res.body.bySpentBy[0].staffId, 's1');
    } finally { spy.mock.restore(); }
  });

  it('rejects a malformed from date with 400', async () => {
    const res = mockRes();
    await ctrl.expensesSummary(mockReq({ query: { from: 'nope' } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /from date/i);
  });
});

describe('expenses.controller categories', () => {
  let ctrl;
  before(async () => { ctrl = await import('./expenses.controller.js'); });

  it('returns global defaults + restaurant rows, archived excluded', async () => {
    const spy = mock.method(ExpenseCategory, 'find', () => ({
      sort: () => ({ lean: async () => [
        { _id: 'g1', name: 'Rent', kind: 'expense', restaurantId: null, isDefault: true },
        { _id: 'r1', name: 'Festival Decor', kind: 'expense', restaurantId: RID },
      ] }),
    }));
    try {
      const res = mockRes();
      await ctrl.listCategories(mockReq(), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.categories.length, 2);
    } finally { spy.mock.restore(); }
  });
});

describe('expenses.controller approvals', () => {
  let ctrl;
  before(async () => { ctrl = await import('./expenses.controller.js'); });

  it('approveExpense flips a pending entry to approved', async () => {
    let filter = null;
    const spy = mock.method(Expense, 'findOneAndUpdate', async (f, u) => { filter = f; return { _id: 'e1', approval: { status: 'approved' } }; });
    try {
      const res = mockRes();
      await ctrl.approveExpense(mockReq({ role: 'owner', params: { id: 'e1' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 200);
      assert.equal(filter['approval.status'], 'pending'); // only pending rows can be decided
    } finally { spy.mock.restore(); }
  });

  it('approveExpense 404s when nothing pending matched', async () => {
    const spy = mock.method(Expense, 'findOneAndUpdate', async () => null);
    try {
      const res = mockRes();
      await ctrl.approveExpense(mockReq({ role: 'owner', params: { id: 'e1' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 404);
    } finally { spy.mock.restore(); }
  });

  it('updateExpenseSettings rejects a negative threshold', async () => {
    const res = mockRes();
    await ctrl.updateExpenseSettings(mockReq({ role: 'owner', body: { approvalThreshold: -1 } }), res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });
});
