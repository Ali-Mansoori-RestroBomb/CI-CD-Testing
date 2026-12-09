import { describe, it, expect, beforeEach } from 'vitest';
import { getOrders } from '../selfOrderWallet.js';
import { recordSelfOrder } from '../layouts/counterWallet.js';
// /1

beforeEach(() => localStorage.clear());

describe('recordSelfOrder', () => {
  it('records a placed counter order into the wallet (unpaid)', () => {
    recordSelfOrder('r1', { _id: 'o1', orderNumber: 'ORD-3', tokenNumber: 7, total: 60, items: [{ name: 'Tea', quantity: 3 }], payment: { status: 'pending' } });
    const [e] = getOrders('r1');
    expect(e.orderId).toBe('o1');
    expect(e.tokenNumber).toBe(7);
    expect(e.paymentStatus).toBe('unpaid');
    expect(e.items).toEqual([{ name: 'Tea', qty: 3 }]);
  });
  it('marks paid when payment.status is paid', () => {
    recordSelfOrder('r1', { _id: 'o2', orderNumber: 'ORD-4', tokenNumber: 8, total: 100, items: [], payment: { status: 'paid' } });
    expect(getOrders('r1')[0].paymentStatus).toBe('paid');
  });
  it('is a no-op without a restaurantId or order id', () => {
    recordSelfOrder(null, { _id: 'x' });
    recordSelfOrder('r1', {});
    expect(getOrders('r1')).toEqual([]);
  });
});
