import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEntries, settle, ledgerView, summaryRow, billPaymentMap, defaultAllocations, toPaise,
} from './supplierLedger.js';
import { deliveriesOf } from './poTimeline.js';

const D = (s) => new Date(`${s}T06:00:00.000Z`);
const NOW = D('2026-10-06');
let n = 0;
const oid = () => `id${++n}`;
const supplier = (o = {}) => ({ _id: 'S1', name: 'Anand Dairy', isActive: true, openingBalance: 0, openingBalanceAt: null, paymentTermsDays: null, createdAt: D('2026-01-01'), ...o });
const bill = (o = {}) => ({ _id: oid(), invoiceNumber: 'A-1', invoiceDate: D('2026-09-01'), dueDate: null, status: 'posted', postedAt: D('2026-09-01'), voidedAt: null, poId: null, receiptSeq: null, totals: { grandTotal: 1050, taxable: 1000 }, ...o });
const pay = (o = {}) => ({ _id: oid(), amount: 500, occurredAt: D('2026-09-10'), paymentMode: 'upi', notes: '', poId: null, invoiceAllocations: [], inventoryItems: [], approval: { status: 'approved' }, ...o });
const po = (o = {}) => ({
  _id: oid(), poNumber: 'PO-7', createdAt: D('2026-09-01'), updatedAt: D('2026-09-02'),
  lines: [{ _id: 'L1', unitCost: 100, receivedQty: 10 }],
  receipts: [{ seq: 1, at: D('2026-09-02'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: null }],
  ...o,
});
const books = (o = {}) => ({ supplier: supplier(o.supplier), bills: o.bills || [], pos: o.pos || [], expenses: o.expenses || [] });
const balanceOf = (entries) => entries.reduce((s, e) => s + (e.side === 'debit' ? e.amount : -e.amount), 0);

describe('deliveriesOf', () => {
  it('values each receipt at its own cost, else the line cost, and puts pre-receipt quantity first as seq 0', () => {
    const p = po({
      lines: [{ _id: 'L1', unitCost: 100, receivedQty: 15 }],
      receipts: [{ seq: 1, at: D('2026-09-03'), lines: [{ lineId: 'L1', arrived: 10, unitCost: 90 }], invoiceId: 'B9' }],
    });
    assert.deepEqual(deliveriesOf(p).map((d) => [d.seq, d.value, d.invoiceId]), [[0, 500, null], [1, 900, 'B9']]);
  });
});

describe('buildEntries', () => {
  it('opening balance, a bill, a payment; balance = debits − credits', () => {
    const { entries } = buildEntries(books({ supplier: { openingBalance: 200 }, bills: [bill()], expenses: [pay()] }));
    assert.deepEqual(entries.map((e) => [e.kind, e.side, e.amount]), [['opening', 'debit', 20000], ['bill', 'debit', 105000], ['payment', 'credit', 50000]]);
    assert.equal(balanceOf(entries), 75000);
  });
  it('negative opening balance is an advance (credit)', () => {
    const { entries } = buildEntries(books({ supplier: { openingBalance: -300 } }));
    assert.deepEqual(entries.map((e) => [e.kind, e.side, e.amount]), [['advance', 'credit', 30000]]);
  });
  it('a voided bill shows as a non-settling pair', () => {
    const { entries } = buildEntries(books({ bills: [bill({ status: 'voided', voidedAt: D('2026-09-05'), invoiceNumber: 'V-1' })] }));
    assert.deepEqual(entries.map((e) => [e.kind, e.label, e.settles]), [['bill', 'Bill V-1', false], ['bill_void', 'Bill V-1 voided', false]]);
    assert.equal(balanceOf(entries), 0);
  });
  it('a delivery with no posted bill is owed; one billed by a posted bill is not', () => {
    const b = bill({ _id: 'B1', receiptSeq: 1 });
    const billed = po({ receipts: [{ seq: 1, at: D('2026-09-02'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: 'B1' }] });
    assert.deepEqual(buildEntries(books({ pos: [po()] })).entries.map((e) => [e.kind, e.amount, e.label]), [['delivery', 100000, 'PO-7 delivery 1 — no bill yet']]);
    assert.deepEqual(buildEntries(books({ pos: [billed], bills: [b] })).entries.map((e) => e.kind), ['bill']);
    // the same receipt pointing at a voided bill is owed again
    const voided = { ...b, status: 'voided', voidedAt: D('2026-09-04') };
    assert.ok(buildEntries(books({ pos: [billed], bills: [voided] })).entries.some((e) => e.kind === 'delivery'));
  });
  it('a manual bill linked to the PO without a receipt covers deliveries oldest first by its taxable value', () => {
    const p = po({
      lines: [{ _id: 'L1', unitCost: 100, receivedQty: 20 }],
      receipts: [
        { seq: 1, at: D('2026-09-02'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: null },
        { seq: 2, at: D('2026-09-04'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: null },
      ],
    });
    const manual = bill({ poId: p._id, receiptSeq: null, totals: { grandTotal: 1260, taxable: 1200 } });
    const deliveries = buildEntries(books({ pos: [p], bills: [manual] })).entries.filter((e) => e.kind === 'delivery');
    assert.deepEqual(deliveries.map((e) => [e.ref.seq, e.amount]), [[2, 80000]]);
  });
  it('credit-mode expense is a purchase on credit; an expense with inventoryItems is a non-settling pair; pending is listed apart', () => {
    const { entries, pending } = buildEntries(books({
      expenses: [
        pay({ paymentMode: 'credit', amount: 400, notes: 'udhaar' }),
        pay({ amount: 250, inventoryItems: [{ ingredientId: 'I1', quantity: 1, amount: 250 }] }),
        pay({ amount: 999, approval: { status: 'pending' } }),
      ],
    }));
    assert.deepEqual(entries.map((e) => [e.kind, e.side, e.amount, e.settles]), [
      ['credit_purchase', 'debit', 40000, true],
      ['spot_purchase', 'debit', 25000, false],
      ['payment', 'credit', 25000, false],
    ]);
    assert.equal(entries[0].label, 'Bought on credit · udhaar');
    assert.deepEqual(pending.map((p) => p.amount), [999]);
  });
  it('cut-off drops older entries and a voided pair together by its bill date', () => {
    const { entries } = buildEntries(books({
      supplier: { openingBalance: 100, openingBalanceAt: D('2026-09-05') },
      bills: [bill({ invoiceDate: D('2026-09-01'), status: 'voided', voidedAt: D('2026-09-20') }), bill({ invoiceDate: D('2026-09-06') })],
      expenses: [pay({ occurredAt: D('2026-09-04') }), pay({ occurredAt: D('2026-09-07') })],
    }));
    assert.deepEqual(entries.map((e) => e.kind), ['opening', 'bill', 'payment']);
  });
  it('due date: bill dueDate wins, else bill date + terms, else none', () => {
    const { entries } = buildEntries(books({
      supplier: { paymentTermsDays: 15 },
      bills: [bill({ dueDate: D('2026-09-03') }), bill({ invoiceDate: D('2026-09-10') })],
    }));
    assert.deepEqual(entries.map((e) => e.dueAt.toISOString().slice(0, 10)), ['2026-09-03', '2026-09-25']);
    assert.equal(buildEntries(books({ bills: [bill()] })).entries[0].dueAt, null);
  });
});

describe('settle', () => {
  it('pays oldest first when nothing is allocated; leftover is the advance', () => {
    const b1 = bill({ invoiceDate: D('2026-09-01'), totals: { grandTotal: 300, taxable: 300 } });
    const b2 = bill({ invoiceDate: D('2026-09-02'), totals: { grandTotal: 300, taxable: 300 } });
    const { entries } = buildEntries(books({ bills: [b2, b1], expenses: [pay({ amount: 700 })] }));
    const { outstanding, advance } = settle(entries);
    assert.equal(outstanding.get(`bill:${b1._id}`), 0);
    assert.equal(outstanding.get(`bill:${b2._id}`), 0);
    assert.equal(advance, 10000);
  });
  it('explicit allocation beats age; excess over the bill goes to the pool', () => {
    const old = bill({ invoiceDate: D('2026-09-01'), totals: { grandTotal: 300, taxable: 300 } });
    const recent = bill({ invoiceDate: D('2026-09-05'), totals: { grandTotal: 300, taxable: 300 } });
    const p = pay({ amount: 400, invoiceAllocations: [{ invoiceId: recent._id, amount: 400 }] });
    const { outstanding } = settle(buildEntries(books({ bills: [old, recent], expenses: [p] })).entries);
    assert.equal(outstanding.get(`bill:${recent._id}`), 0);
    assert.equal(outstanding.get(`bill:${old._id}`), 20000);
  });
  it('cash on receipt settles the PO\'s bill, not an older bill', () => {
    const older = bill({ invoiceDate: D('2026-08-01'), totals: { grandTotal: 500, taxable: 500 } });
    const p = po({ receipts: [{ seq: 1, at: D('2026-09-02'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: 'PB' }] });
    const poBill = bill({ _id: 'PB', poId: p._id, receiptSeq: 1, invoiceDate: D('2026-09-02'), totals: { grandTotal: 1000, taxable: 1000 } });
    const cash = pay({ amount: 1000, poId: p._id, occurredAt: D('2026-09-02'), paymentMode: 'cash' });
    const { outstanding, advance } = settle(buildEntries(books({ bills: [older, poBill], pos: [p], expenses: [cash] })).entries);
    assert.equal(outstanding.get('bill:PB'), 0);
    assert.equal(outstanding.get(`bill:${older._id}`), 50000);
    assert.equal(advance, 0);
  });
  it('a payment allocated to a bill that was later voided returns to the pool', () => {
    const gone = bill({ status: 'voided', voidedAt: D('2026-09-20'), totals: { grandTotal: 500, taxable: 500 } });
    const live = bill({ invoiceDate: D('2026-09-15'), totals: { grandTotal: 500, taxable: 500 } });
    const p = pay({ amount: 500, invoiceAllocations: [{ invoiceId: gone._id, amount: 500 }] });
    const { entries } = buildEntries(books({ bills: [gone, live], expenses: [p] }));
    const { outstanding, advance } = settle(entries);
    assert.equal(outstanding.get(`bill:${live._id}`), 0);
    assert.equal(advance, 0);
    assert.equal(balanceOf(entries), 0);
  });
  it('invariant: balance = Σ outstanding − advance, over a mixed book', () => {
    const { entries } = buildEntries(books({
      supplier: { openingBalance: 123.45 },
      bills: [bill({ totals: { grandTotal: 999, taxable: 950 } }), bill({ status: 'voided', voidedAt: D('2026-09-09') })],
      pos: [po()],
      expenses: [pay({ amount: 333.33 }), pay({ paymentMode: 'credit', amount: 50 }), pay({ amount: 5000, occurredAt: D('2026-10-01') })],
    }));
    const { outstanding, advance } = settle(entries);
    const sumOut = [...outstanding.values()].reduce((s, v) => s + v, 0);
    assert.equal(balanceOf(entries), sumOut - advance);
  });
});

describe('ledgerView', () => {
  it('opening before from, entries in range with running balance, closing, totals; bills with status', () => {
    const b1 = bill({ invoiceDate: D('2026-08-20'), totals: { grandTotal: 1000, taxable: 1000 } });
    const b2 = bill({ invoiceDate: D('2026-09-05'), totals: { grandTotal: 400, taxable: 400 }, invoiceNumber: 'A-2' });
    const v = ledgerView({ ...books({ bills: [b1, b2], expenses: [pay({ amount: 600, occurredAt: D('2026-09-10') })] }), from: D('2026-09-01'), to: null, now: NOW });
    assert.equal(v.openingBalance, 1000);
    assert.deepEqual(v.entries.map((e) => [e.kind, e.debit, e.credit, e.balance]), [['bill', 400, 0, 1400], ['payment', 0, 600, 800]]);
    assert.equal(v.closingBalance, 800);
    assert.deepEqual(v.totals, { debit: 400, credit: 600 });
    assert.deepEqual(v.bills.map((b) => [b.invoiceNumber, b.status, b.paid, b.outstanding]), [['A-1', 'partial', 600, 400], ['A-2', 'unpaid', 0, 400]]);
    assert.equal(v.balance, 800);
  });
  it('overdue and ageing from outstanding debits; to excludes later entries from the closing', () => {
    const v = ledgerView({
      ...books({ supplier: { paymentTermsDays: 30 }, bills: [bill({ invoiceDate: D('2026-07-01'), totals: { grandTotal: 700, taxable: 700 } }), bill({ invoiceDate: D('2026-10-01'), totals: { grandTotal: 300, taxable: 300 } })] }),
      from: null, to: D('2026-09-01'), now: NOW,
    });
    assert.equal(v.overdue, 700);
    assert.deepEqual(v.ageing, { d0_30: 300, d31_60: 0, d61_90: 0, d90p: 700 });
    assert.equal(v.closingBalance, 700);
    assert.equal(v.balance, 1000);
  });
});

describe('summaryRow / billPaymentMap / defaultAllocations', () => {
  it('purchases and paid count only the range; voided bills are not purchases', () => {
    const r = summaryRow({
      ...books({
        bills: [bill({ invoiceDate: D('2026-09-10') }), bill({ invoiceDate: D('2026-08-10') }), bill({ invoiceDate: D('2026-09-11'), status: 'voided', voidedAt: D('2026-09-12') })],
        pos: [po({ receipts: [{ seq: 1, at: D('2026-09-15'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: null }] })],
        expenses: [pay({ occurredAt: D('2026-09-20') }), pay({ occurredAt: D('2026-08-20') })],
      }),
      from: D('2026-09-01'), to: D('2026-10-01'), now: NOW,
    });
    assert.equal(r.purchases, 1050 + 1000);
    assert.equal(r.paid, 500);
    assert.equal(r.balance, 1050 * 2 + 1000 - 1000);
    assert.equal(r.lastBillAt.toISOString().slice(0, 10), '2026-09-10'); // the voided Sep 11 bill does not count
  });
  it('billPaymentMap and defaultAllocations', () => {
    const b1 = bill({ invoiceDate: D('2026-09-01'), totals: { grandTotal: 300, taxable: 300 } });
    const b2 = bill({ invoiceDate: D('2026-09-02'), totals: { grandTotal: 300, taxable: 300 } });
    const bk = books({ bills: [b1, b2], expenses: [pay({ amount: 100 })] });
    const m = billPaymentMap(bk);
    assert.deepEqual(m.get(String(b1._id)), { status: 'partial', paid: 100, outstanding: 200 });
    assert.deepEqual(m.get(String(b2._id)), { status: 'unpaid', paid: 0, outstanding: 300 });
    assert.deepEqual(defaultAllocations(bk, 350), [{ invoiceId: String(b1._id), amount: 200 }, { invoiceId: String(b2._id), amount: 150 }]);
    assert.equal(toPaise(0.1 + 0.2), 30);
  });
});

describe('phase 4 final review fixes', () => {
  it('F1: only a plain settling payment with no PO is voidable from the ledger', () => {
    const p = po();
    const v = ledgerView({
      ...books({
        pos: [p],
        expenses: [
          pay({ _id: 'PLAIN', amount: 100 }),
          pay({ _id: 'SPOT', amount: 250, inventoryItems: [{ ingredientId: 'I1', quantity: 1, amount: 250 }] }),
          pay({ _id: 'POCASH', amount: 1000, poId: p._id, paymentMode: 'cash' }),
        ],
      }),
      now: NOW,
    });
    const byId = Object.fromEntries(v.entries.map((e) => [e.id, e.voidable]));
    assert.equal(byId['exp:PLAIN'], true);
    assert.equal(byId['exp:SPOT'], false);
    assert.equal(byId['exp:POCASH'], false);
    assert.equal(byId['spot:SPOT'], false);
    assert.ok(v.entries.filter((e) => e.kind !== 'payment').every((e) => e.voidable === false));
  });

  it('F2: PO cash on receipt at the pre-tax value leaves the GST part of its bill owed', () => {
    const p = po({ receipts: [{ seq: 1, at: D('2026-09-02'), lines: [{ lineId: 'L1', arrived: 10, unitCost: null }], invoiceId: 'RB' }] });
    const receiptBill = bill({ _id: 'RB', poId: p._id, receiptSeq: 1, invoiceDate: D('2026-09-02'), totals: { grandTotal: 1050, taxable: 1000 } });
    const cash = pay({ amount: 1000, poId: p._id, occurredAt: D('2026-09-02'), paymentMode: 'cash' });
    const v = ledgerView({ ...books({ pos: [p], bills: [receiptBill], expenses: [cash] }), now: NOW });
    assert.deepEqual(v.bills.map((b) => [b.billId, b.status, b.outstanding]), [['RB', 'partial', 50]]);
    assert.equal(v.balance, 50);
  });

  it('M1: a negative allocation can never inflate the pool', () => {
    const b = bill({ totals: { grandTotal: 1050, taxable: 1000 } });
    const p = pay({ amount: 500, invoiceAllocations: [{ invoiceId: b._id, amount: -100 }] });
    const { entries } = buildEntries(books({ bills: [b], expenses: [p] }));
    const { outstanding, advance } = settle(entries);
    assert.equal(outstanding.get(`bill:${b._id}`), 55000);
    assert.equal(advance, 0);
  });

  it('M5: a delivery is billed when a posted bill names its PO and receipt, even if the receipt lost the invoiceId', () => {
    const p = po(); // receipt seq 1 with invoiceId null
    const b = bill({ poId: p._id, receiptSeq: 1, totals: { grandTotal: 1050, taxable: 1000 } });
    const { entries } = buildEntries(books({ pos: [p], bills: [b] }));
    assert.deepEqual(entries.map((e) => e.kind), ['bill']);
    // a voided bill for that receipt does not count
    const gone = { ...b, status: 'voided', voidedAt: D('2026-09-04') };
    assert.ok(buildEntries(books({ pos: [p], bills: [gone] })).entries.some((e) => e.kind === 'delivery'));
  });
});
