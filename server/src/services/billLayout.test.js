// Bill layout polish — align the printed bill with the reference receipt the
// clients asked for (KYC's format): an explicit BILL NO / TABLE NO / DATE block,
// an items summary line, and a "SCAN TO PAY <amount>" + "UPI: <id>" wrapper
// around the QR so a customer knows what the square is for.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { escPosOrderBody } from './printer.service.js';

const STORE = {
  name: 'Test Cafe',
  owner: { phone: '9876543210' },
  paymentConfig: { upiId: 'testcafe@okaxis' },
  settings: { gstRatePercent: 5, timezone: 'Asia/Kolkata', billLayout: { showUpiQr: true } },
};

const ORDER = {
  orderNumber: 'ORD-146',
  createdAt: new Date('2026-07-30T17:20:48Z'),
  orderType: 'dine_in',
  tableNumber: 6,
  tokenNumber: 0,
  total: 200,
  subtotal: 190,
  items: [{ name: 'Chur Chur Naan', quantity: 1, price: 190 }],
};

/** Printable text with ESC/POS control bytes stripped. */
function text(order = ORDER, store = STORE) {
  return escPosOrderBody(order, store).toString('binary')
    .replace(/\x1d\x28\x6b[\s\S]*?\x1d\x28\x6b\x03\x00\x31\x51\x30/g, '\n[QR]\n')
    .replace(/\x1b[!aE][\s\S]/g, '')
    .replace(/\x1d[BvV][\s\S]/g, '')
    .replace(/\x1b@/g, '');
}

describe('bill meta block', () => {
  test('prints BILL NO', () => {
    assert.match(text(), /BILL NO: ORD-146/);
  });

  test('prints TABLE NO for a dine-in order — previously missing entirely', () => {
    assert.match(text(), /TABLE NO: 6/);
  });

  test('omits TABLE NO when there is no table (counter / takeaway)', () => {
    const t = text({ ...ORDER, orderType: 'counter', tableNumber: undefined });
    assert.doesNotMatch(t, /TABLE NO/);
  });

  test('prints a labelled DATE including seconds', () => {
    assert.match(text(), /DATE: \d{2}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/);
  });

  test('shows the token alongside the bill number when present', () => {
    assert.match(text(), /BILL NO: ORD-146 \/ Token: 0/);
  });

  test('omits the token portion when the order has none', () => {
    const t = text({ ...ORDER, tokenNumber: undefined });
    assert.match(t, /BILL NO: ORD-146/);
    assert.doesNotMatch(t, /Token:/);
  });
});

describe('items summary', () => {
  test('prints an ITEMS / QTY / AMT recap under the lines', () => {
    const t = text({
      ...ORDER,
      items: [
        { name: 'Chur Chur Naan', quantity: 1, price: 190 },
        { name: 'Lassi', quantity: 2, price: 50 },
      ],
      subtotal: 290,
    });
    assert.match(t, /ITEMS: 2/);
    assert.match(t, /QTY: 3/);
  });
});

describe('UPI QR wrapper', () => {
  test('labels the QR with the amount to pay', () => {
    assert.match(text(), /SCAN TO PAY Rs\.200\.00/);
  });

  test('prints the UPI id under the QR so it can be typed if scanning fails', () => {
    assert.match(text(), /UPI: testcafe@okaxis/);
  });

  test('prints neither wrapper line when the store has no upiId', () => {
    const t = text(ORDER, { ...STORE, paymentConfig: {} });
    assert.doesNotMatch(t, /SCAN TO PAY/);
    assert.doesNotMatch(t, /UPI: /);
  });

  test('respects showUpiQr = false', () => {
    const t = text(ORDER, { ...STORE, settings: { ...STORE.settings, billLayout: { showUpiQr: false } } });
    assert.doesNotMatch(t, /SCAN TO PAY/);
  });
});

describe('width correctness of the meta rows', () => {
  test('the date/type row spans the full paper on 80mm', () => {
    // This row is built by a multi-line rowLine() call that was missed when the
    // paper-width change was applied, leaving it pinned at 32 columns.
    const wide = { ...STORE, settings: { ...STORE.settings, paperWidth: 80 } };
    const line = text(ORDER, wide).split('\n').find((l) => /DINE IN/.test(l));
    assert.ok(line, 'order-type row missing');
    assert.equal(line.length, 48);
  });
});
