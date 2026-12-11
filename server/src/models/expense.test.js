import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';

const RID = new mongoose.Types.ObjectId();

describe('Expense model', () => {
  let Expense;
  before(async () => { ({ default: Expense } = await import('./Expense.js')); });

  it('accepts a valid expense', () => {
    const e = new Expense({ restaurantId: RID, type: 'expense', amount: 500, paymentMode: 'cash' });
    assert.equal(e.validateSync(), undefined);
    assert.equal(e.approval.status, 'approved'); // default
    assert.equal(e.voided.isVoided, false);      // default
    assert.ok(e.occurredAt instanceof Date);      // defaulted
  });

  it('rejects bad enums and non-positive amount', () => {
    const e = new Expense({ restaurantId: RID, type: 'nope', amount: 0, paymentMode: 'btc' });
    const err = e.validateSync();
    assert.ok(err.errors.type, 'type enum');
    assert.ok(err.errors.paymentMode, 'paymentMode enum');
    assert.ok(err.errors.amount, 'amount must be > 0');
  });

  it('requires restaurantId and amount', () => {
    const err = new Expense({ type: 'expense', paymentMode: 'cash' }).validateSync();
    assert.ok(err.errors.restaurantId);
    assert.ok(err.errors.amount);
  });
});
