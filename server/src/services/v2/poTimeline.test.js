import { test } from 'node:test';
import assert from 'node:assert/strict';
import { invoiceStatusOf, buildTimeline } from './poTimeline.js';

const d = (h) => new Date(Date.UTC(2026, 9, 1, h));
const po = {
  createdAt: d(1), sentAt: d(2), sentVia: 'whatsapp', confirmedAt: d(3), expectedDeliveryAt: d(20),
  lines: [{ _id: 'l1', name: 'Milk', unit: 'litre', orderedQty: 20, receivedQty: 20, unitCost: 50 }],
  receipts: [
    { seq: 0, at: d(5), lines: [{ lineId: 'l1', arrived: 10, damaged: 1, unitCost: 50 }], invoiceId: 'b1' },
    { seq: 2, at: d(8), lines: [{ lineId: 'l1', arrived: 10, damaged: 0, unitCost: null }], invoiceId: null },
  ],
};

test('invoice status compares posted bills with what was received', () => {
  assert.equal(invoiceStatusOf(po, []), 'none');
  // Rounding tolerance: 0.5 % of a large receipt.
  const big = { lines: [{ _id: 'l1', receivedQty: 1000, unitCost: 33.333333 }], receipts: [{ seq: 0, at: d(5), lines: [{ lineId: 'l1', arrived: 1000, damaged: 0, unitCost: null }] }] };
  assert.equal(invoiceStatusOf(big, [{ status: 'posted', totals: { taxable: 33330 } }]), 'invoiced');
  // Received 4 before receipts existed, 6 after: the 4 still count.
  const mixed = { lines: [{ _id: 'l1', receivedQty: 10, unitCost: 10 }], receipts: [{ seq: 3, at: d(5), lines: [{ lineId: 'l1', arrived: 6, damaged: 0, unitCost: 10 }] }] };
  assert.equal(invoiceStatusOf(mixed, [{ status: 'posted', totals: { taxable: 60 } }]), 'partial');
  const ev = buildTimeline({ ...mixed, createdAt: d(1) }, { bills: [] });
  assert.deepEqual(ev.map((e) => [e.kind, e.beforeTracking ?? false, e.lines?.[0]?.arrived]), [['created', false, undefined], ['received', true, 4], ['received', false, 6]]);
  assert.equal(invoiceStatusOf(po, [{ status: 'posted', totals: { taxable: 500 } }]), 'partial');
  assert.equal(invoiceStatusOf(po, [{ status: 'posted', totals: { taxable: 999.5 } }]), 'invoiced');
  assert.equal(invoiceStatusOf(po, [{ status: 'draft', totals: { taxable: 1000 } }, { status: 'voided', totals: { taxable: 1000 } }]), 'none');
  // Received before receipts existed: fall back to the lines.
  assert.equal(invoiceStatusOf({ ...po, receipts: [] }, [{ status: 'posted', totals: { taxable: 1000 } }]), 'invoiced');
  // Nothing received yet.
  assert.equal(invoiceStatusOf({ ...po, receipts: [], lines: [{ receivedQty: 0, unitCost: 5 }] }, []), 'none');
});

test('timeline is chronological and carries what a person needs', () => {
  const events = buildTimeline(po, {
    bills: [{ _id: 'b1', invoiceNumber: 'HP-1', status: 'posted', createdAt: d(6), postedAt: d(9), totals: { grandTotal: 525 }, files: [{ url: 'u' }] }],
    payments: [{ occurredAt: d(10), amount: 525, paymentMode: 'cash' }, { occurredAt: d(11), amount: 100, paymentMode: 'cash' }],
  });
  assert.deepEqual(events.map((e) => e.kind), ['created', 'sent', 'confirmed', 'received', 'received', 'bill', 'payment', 'payment']);
  assert.deepEqual(events[3].lines, [{ name: 'Milk', unit: 'litre', arrived: 10, damaged: 1 }]);
  assert.deepEqual([events[5].invoiceNumber, events[5].grandTotal, events[5].fileUrl, +events[5].at], ['HP-1', 525, 'u', +d(9)]);
  assert.deepEqual(buildTimeline({ createdAt: d(1), lines: [], receipts: [] }, { bills: [] }).map((e) => e.kind), ['created']);
  // Legacy PO: received without receipts → one summary event at receivedAt.
  const legacy = buildTimeline({ createdAt: d(1), receivedAt: d(4), lines: [{ _id: 'l1', name: 'Rice', unit: 'kg', receivedQty: 5, damagedQty: 0 }], receipts: [] }, { bills: [] });
  assert.deepEqual(legacy.map((e) => e.kind), ['created', 'received']);
});
