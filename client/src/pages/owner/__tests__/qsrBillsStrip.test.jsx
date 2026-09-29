import { describe, it, expect } from 'vitest';
import { billsAwaitingOrders, mergeBillsOrder } from '../QsrPosPage.jsx';

describe('billsAwaitingOrders', () => {
  it('keeps only unpaid staff-punched counter/delivery orders in an active status', () => {
    const out = billsAwaitingOrders([
      { _id: 'a', intake: 'pos', status: 'served', payment: { status: 'pending' }, createdAt: 1 },
      { _id: 'b', intake: 'self_qr', status: 'received', payment: { status: 'pending' }, createdAt: 2 },
      { _id: 'c', intake: 'pos', status: 'received', payment: { status: 'paid' }, createdAt: 3 },
      { _id: 'd', intake: 'pos', status: 'cancelled', payment: { status: 'pending' }, createdAt: 4 },
      { _id: 'e', intake: 'pos', status: 'preparing', createdAt: 5 },
    ]);
    expect(out.map((o) => o._id).sort()).toEqual(['a', 'e']);
  });

  it('bills already sent (billRequestedAt set) sort ahead of ones that have not been asked for yet', () => {
    const out = billsAwaitingOrders([
      { _id: 'active', intake: 'pos', status: 'received', createdAt: 2 },
      { _id: 'sent', intake: 'pos', status: 'served', createdAt: 1, billRequestedAt: '2026-01-01T00:00:00Z' },
    ]);
    expect(out.map((o) => o._id)).toEqual(['sent', 'active']);
  });

  it('returns empty for no orders', () => {
    expect(billsAwaitingOrders()).toEqual([]);
  });
});

describe('mergeBillsOrder — socket payload applied in place', () => {
  const base = [
    { _id: 'a', intake: 'pos', status: 'received', createdAt: 1 },
    { _id: 'd', intake: 'pos', status: 'served', billRequestedAt: '2026-01-01', createdAt: 4 },
  ];

  it('adds a newly-punched order, and it sorts after an already-sent bill', () => {
    const out = mergeBillsOrder(base, { _id: 'z', intake: 'pos', status: 'received', createdAt: 9 });
    expect(out.map((o) => o._id)).toEqual(['d', 'z', 'a']);
  });

  it('replaces an order in place — a Send Bill tap updates billRequestedAt without duplicating the row', () => {
    // Both 'a' and 'd' now have billRequestedAt set, so they tie-break on
    // createdAt (newest first): 'd' (4) still sorts ahead of 'a' (1).
    const out = mergeBillsOrder(base, { _id: 'a', intake: 'pos', status: 'served', billRequestedAt: '2026-01-02', createdAt: 1 });
    expect(out.map((o) => o._id)).toEqual(['d', 'a']);
    expect(out.find((o) => o._id === 'a').billRequestedAt).toBe('2026-01-02');
  });

  it('drops an order once it is settled', () => {
    const out = mergeBillsOrder(base, { _id: 'd', status: 'served', payment: { status: 'paid' }, createdAt: 4 });
    expect(out.map((o) => o._id)).toEqual(['a']);
  });

  it('drops an order that was cancelled', () => {
    const out = mergeBillsOrder(base, { _id: 'a', intake: 'pos', status: 'cancelled', createdAt: 1 });
    expect(out.map((o) => o._id)).toEqual(['d']);
  });

  it('ignores a self-order-QR order — that belongs on the Incoming strip, not here', () => {
    const out = mergeBillsOrder(base, { _id: 'q', intake: 'self_qr', status: 'received', createdAt: 9 });
    expect(out.map((o) => o._id)).toEqual(['d', 'a']);
  });

  it('is defensive about junk payloads', () => {
    expect(mergeBillsOrder(base, undefined)).toBe(base);
    expect(mergeBillsOrder(base, {})).toBe(base);
    expect(mergeBillsOrder(undefined, { _id: 'z', intake: 'pos', status: 'received', createdAt: 1 }))
      .toHaveLength(1);
  });
});
