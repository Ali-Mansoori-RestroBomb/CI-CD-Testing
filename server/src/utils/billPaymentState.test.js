import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { billPaymentState } from './billPaymentState.js';

describe('billPaymentState', () => {
  test('an unpaid bill says UNPAID — previously it said nothing at all', () => {
    const s = billPaymentState({ payment: { status: 'pending' } });
    assert.equal(s.statusLabel, 'UNPAID');
    assert.equal(s.paid, false);
  });

  test('a settled bill says PAID and names the tender', () => {
    const s = billPaymentState({ payment: { status: 'paid' }, paymentMethod: 'upi' });
    assert.equal(s.statusLabel, 'PAID');
    assert.equal(s.methodLabel, 'UPI');
  });

  test('does not name a tender on an unpaid bill', () => {
    // paymentMethod is often pre-set to 'cash' by default; printing "Cash" on an
    // unpaid slip reads as though the money was already taken.
    const s = billPaymentState({ payment: { status: 'pending' }, paymentMethod: 'cash' });
    assert.equal(s.methodLabel, null);
  });

  test('kiosk cash order that is unpaid → PAY AT COUNTER', () => {
    const s = billPaymentState({ intake: 'kiosk', paymentMethod: 'cash', payment: { status: 'pending' } });
    assert.equal(s.payAtCounter, true);
    assert.equal(s.statusLabel, 'UNPAID');
  });

  test('self-order QR with no tender chosen yet → PAY AT COUNTER', () => {
    const s = billPaymentState({ intake: 'self_qr', payment: { status: 'pending' } });
    assert.equal(s.payAtCounter, true);
  });

  test('once settled, the kiosk order stops saying PAY AT COUNTER', () => {
    const s = billPaymentState({ intake: 'kiosk', paymentMethod: 'cash', payment: { status: 'paid' } });
    assert.equal(s.payAtCounter, false);
    assert.equal(s.statusLabel, 'PAID');
  });

  test('a staff-punched (pos) order never says PAY AT COUNTER', () => {
    // The customer is already standing at the counter — the line would be noise.
    const s = billPaymentState({ intake: 'pos', paymentMethod: 'cash', payment: { status: 'pending' } });
    assert.equal(s.payAtCounter, false);
    assert.equal(s.statusLabel, 'UNPAID');
  });

  test('a self-order paid online does not say PAY AT COUNTER', () => {
    const s = billPaymentState({ intake: 'self_qr', paymentMethod: 'online', payment: { status: 'pending' } });
    assert.equal(s.payAtCounter, false);
  });

  test('falls back to payment.method when paymentMethod is absent', () => {
    const s = billPaymentState({ payment: { status: 'paid', method: 'phonepe' } });
    assert.equal(s.methodLabel, 'PhonePe');
  });

  test('tolerates a missing/empty order', () => {
    const s = billPaymentState(undefined);
    assert.equal(s.statusLabel, 'UNPAID');
    assert.equal(s.payAtCounter, false);
    assert.equal(s.methodLabel, null);
  });
});
