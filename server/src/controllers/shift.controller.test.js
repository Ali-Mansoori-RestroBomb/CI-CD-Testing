import { describe, it, mock, before } from 'node:test';
import assert from 'node:assert/strict';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import ShiftReport from '../models/ShiftReport.js';
import Restaurant from '../models/Restaurant.js';

const RID = '507f1f77bcf86cd799439011';
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(d){this.body=d;return this;} }; }
function mockReq(body = {}) { return { params: { restaurantId: RID }, body, user: { id: 'u1', name: 'Owner', role: 'owner', restaurantId: RID } }; }
function findLean(docs) { return { lean: async () => docs }; }
/** The close report reads the outlet's GST rate; this file mocks every model access. */
function mockRestaurantRate(rate = 0) {
  return mock.method(Restaurant, 'findById', () => ({ select: () => ({ lean: async () => ({ settings: { gstRatePercent: rate } }) }) }));
}

describe('shift.controller closeShift cash reconciliation', () => {
  let closeShift;
  before(async () => { ({ closeShift } = await import('./shift.controller.js')); });

  it('expected = float + cashSales + deposits - expenses - withdrawals', async () => {
    // No open drawer → legacy ad-hoc path.
    const findOneSpy = mock.method(ShiftReport, 'findOne', async () => null);
    const restSpy = mockRestaurantRate(0);
    // 2 cash orders = 1000 cash sales
    const orderSpy = mock.method(Order, 'find', () => findLean([
      { status: 'received', total: 600, paymentMethod: 'cash' },
      { status: 'received', total: 400, paymentMethod: 'cash' },
    ]));
    // approved cash expenses: expense 300, withdrawal 200, deposit 100
    const expSpy = mock.method(Expense, 'aggregate', async () => ([
      { _id: 'expense', total: 300 }, { _id: 'withdrawal', total: 200 }, { _id: 'deposit', total: 100 },
    ]));
    let saved = null;
    const shiftSpy = mock.method(ShiftReport, 'create', async (doc) => { saved = doc; return { _id: 's1', ...doc }; });
    try {
      const res = mockRes();
      // openingFloat 500, actualCash 1050
      await closeShift(mockReq({ openingFloat: 500, actualCash: 1050 }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      // expected = 500 + 1000 + 100 - 300 - 200 = 1100
      assert.equal(saved.paymentSummary.cash.expected, 1100);
      assert.equal(saved.paymentSummary.cash.expenses, 300);
      assert.equal(saved.paymentSummary.cash.withdrawals, 200);
      assert.equal(saved.openingFloat, 500);
      // variance = 1050 - 1100 = -50 (Under)
      assert.equal(saved.paymentSummary.cash.variance, -50);
    } finally { findOneSpy.mock.restore(); restSpy.mock.restore(); orderSpy.mock.restore(); expSpy.mock.restore(); shiftSpy.mock.restore(); }
  });

  it('clamps a negative opening float and sanitises denominations', async () => {
    const findOneSpy = mock.method(ShiftReport, 'findOne', async () => null);
    const restSpy = mockRestaurantRate(0);
    const orderSpy = mock.method(Order, 'find', () => findLean([]));
    const expSpy = mock.method(Expense, 'aggregate', async () => ([]));
    let saved = null;
    const shiftSpy = mock.method(ShiftReport, 'create', async (doc) => { saved = doc; return { _id: 's2', ...doc }; });
    try {
      const res = mockRes();
      await closeShift(mockReq({ openingFloat: -100, denominations: [{ note: 500, count: 2 }, { note: 0, count: 5 }, 'bad', { note: 100, count: -1 }] }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      assert.equal(saved.openingFloat, 0); // negative clamped to 0
      assert.deepEqual(saved.denominations, [{ note: 500, count: 2 }]); // only the valid row survives
    } finally { findOneSpy.mock.restore(); restSpy.mock.restore(); orderSpy.mock.restore(); expSpy.mock.restore(); shiftSpy.mock.restore(); }
  });
});
