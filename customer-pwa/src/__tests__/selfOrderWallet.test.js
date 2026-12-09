import { describe, it, expect, beforeEach } from 'vitest';
import { addOrder, getOrders, updateOrderStatus } from '../selfOrderWallet.js';

const R = 'r1';
const mk = (over = {}) => ({ orderId: 'o1', orderNumber: 'ORD-1', tokenNumber: 42, items: [{ name: 'Tea', qty: 1 }], total: 20, paymentStatus: 'unpaid', orderStatus: 'received', placedAt: Date.now(), ...over });

beforeEach(() => localStorage.clear());

describe('selfOrderWallet', () => {
  it('adds and reads newest-first', () => {
    addOrder(R, mk({ orderId: 'o1', tokenNumber: 1 }));
    addOrder(R, mk({ orderId: 'o2', tokenNumber: 2 }));
    const list = getOrders(R);
    expect(list.map((o) => o.orderId)).toEqual(['o2', 'o1']);
  });
  it('de-dupes by orderId, keeping it at front', () => {
    addOrder(R, mk({ orderId: 'o1' }));
    addOrder(R, mk({ orderId: 'o2' }));
    addOrder(R, mk({ orderId: 'o1' }));
    expect(getOrders(R).map((o) => o.orderId)).toEqual(['o1', 'o2']);
    expect(getOrders(R)).toHaveLength(2);
  });
  it('prunes entries older than 24h', () => {
    addOrder(R, mk({ orderId: 'old', placedAt: Date.now() - 25 * 3600 * 1000 }));
    addOrder(R, mk({ orderId: 'new' }));
    expect(getOrders(R).map((o) => o.orderId)).toEqual(['new']);
  });
  it('updateOrderStatus patches paid + status', () => {
    addOrder(R, mk({ orderId: 'o1', paymentStatus: 'unpaid', orderStatus: 'received' }));
    updateOrderStatus(R, 'o1', { orderStatus: 'ready', paymentStatus: 'paid' });
    const [e] = getOrders(R);
    expect(e.orderStatus).toBe('ready');
    expect(e.paymentStatus).toBe('paid');
  });
  it('never throws when reading an empty restaurant', () => {
    expect(() => getOrders('nope')).not.toThrow();
    expect(getOrders('nope')).toEqual([]);
  });
});
