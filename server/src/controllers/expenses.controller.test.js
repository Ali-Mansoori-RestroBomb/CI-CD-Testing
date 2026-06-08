/**
 * Expenses controller — unit tests (mocked Mongoose, no I/O).
 */
import { describe, it, mock, before } from 'node:test';
import assert from 'node:assert/strict';
import Expense from '../models/Expense.js';

const RID = '507f1f77bcf86cd799439011';

function mockRes() {
  return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } };
}
function mockReq({ body = {}, query = {}, params = {}, role = 'manager', name = 'Manager Mary' } = {}) {
  return { params: { restaurantId: RID, ...params }, query, body, user: { id: 'u1', role, name, restaurantId: RID } };
}

describe('expenses.controller create', () => {
  let ctrl;
  before(async () => { ctrl = await import('./expenses.controller.js'); });

  it('creates an approved expense, stamping recordedBy from the token', async () => {
    let created = null;
    const spy = mock.method(Expense, 'create', async (doc) => { created = doc; return { _id: 'e1', ...doc }; });
    try {
      const res = mockRes();
      await ctrl.createExpense(mockReq({ body: { type: 'expense', amount: 250, paymentMode: 'cash', category: '507f1f77bcf86cd799439abc' } }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      assert.equal(created.recordedBy.name, 'Manager Mary');
      assert.equal(created.recordedBy.role, 'manager');
      assert.equal(created.approval.status, 'approved'); // M1: auto-approve
      assert.equal(created.spentBy.name, 'Manager Mary'); // defaults to recorder when omitted
    } finally { spy.mock.restore(); }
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
});
