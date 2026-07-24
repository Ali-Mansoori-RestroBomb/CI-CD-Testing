import { describe, it, expect } from 'vitest';
import { incomingSelfOrders } from '../QsrPosPage.jsx';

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
