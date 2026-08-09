import { describe, it, expect } from 'vitest';
import { incomingSelfOrders, mergeIncomingOrder } from '../QsrPosPage.jsx';

describe('incomingSelfOrders', () => {
  it('keeps only active self_qr orders, newest first', () => {
    const out = incomingSelfOrders([
      { _id: 'a', intake: 'self_qr', status: 'received', tokenNumber: 1, createdAt: 1 },
      { _id: 'b', intake: 'pos', status: 'received', tokenNumber: 2, createdAt: 2 },
      { _id: 'c', intake: 'self_qr', status: 'served', tokenNumber: 3, createdAt: 3 },
      { _id: 'd', intake: 'self_qr', status: 'preparing', tokenNumber: 4, createdAt: 4 },
    ]);
    expect(out.map((o) => o._id)).toEqual(['d', 'a']);
  });
  it('returns empty for no orders', () => {
    expect(incomingSelfOrders()).toEqual([]);
  });
});

describe('mergeIncomingOrder — socket payload applied in place', () => {
  const base = [
    { _id: 'a', intake: 'self_qr', status: 'received', createdAt: 1 },
    { _id: 'd', intake: 'self_qr', status: 'preparing', createdAt: 4 },
  ];

  it('adds a new self-order in the right position (newest first)', () => {
    const out = mergeIncomingOrder(base, { _id: 'z', intake: 'self_qr', status: 'received', createdAt: 9 });
    expect(out.map((o) => o._id)).toEqual(['z', 'd', 'a']);
  });

  it('replaces an order in place rather than duplicating it', () => {
    const out = mergeIncomingOrder(base, { _id: 'a', intake: 'self_qr', status: 'preparing', createdAt: 1 });
    expect(out.map((o) => o._id)).toEqual(['d', 'a']);
    expect(out.find((o) => o._id === 'a').status).toBe('preparing');
  });

  it('drops an order once it leaves the active set (settled / served)', () => {
    const out = mergeIncomingOrder(base, { _id: 'd', intake: 'self_qr', status: 'served', createdAt: 4 });
    expect(out.map((o) => o._id)).toEqual(['a']);
  });

  it('drops an order that was cancelled', () => {
    const out = mergeIncomingOrder(base, { _id: 'a', intake: 'self_qr', status: 'cancelled', createdAt: 1 });
    expect(out.map((o) => o._id)).toEqual(['d']);
  });

  it('ignores a staff punch — the strip is customer self-orders only', () => {
    const out = mergeIncomingOrder(base, { _id: 'p', intake: 'pos', status: 'received', createdAt: 9 });
    expect(out.map((o) => o._id)).toEqual(['d', 'a']);
  });

  it('is defensive about junk payloads', () => {
    expect(mergeIncomingOrder(base, undefined)).toBe(base);
    expect(mergeIncomingOrder(base, {})).toBe(base);
    expect(mergeIncomingOrder(undefined, { _id: 'z', intake: 'self_qr', status: 'received', createdAt: 1 }))
      .toHaveLength(1);
  });
});
