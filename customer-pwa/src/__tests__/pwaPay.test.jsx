import { describe, it, expect, beforeEach } from 'vitest';
import { resolvePwaPayAction, savePendingPayment, loadPendingPayment, clearPendingPayment } from '../layouts/pwaPay.js';

describe('resolvePwaPayAction', () => {
  it('phonepe → redirect', () => expect(resolvePwaPayAction('phonepe')).toBe('redirect'));
  it('razorpay → popup', () => expect(resolvePwaPayAction('razorpay')).toBe('popup'));
  it('cashfree → popup', () => expect(resolvePwaPayAction('cashfree')).toBe('popup'));
  it('unknown/undefined → popup', () => expect(resolvePwaPayAction(undefined)).toBe('popup'));
});

describe('pending payment context', () => {
  beforeEach(() => localStorage.clear());
  it('round-trips restaurantId + orderId', () => {
    savePendingPayment({ restaurantId: 'r1', orderId: 'o1', orderNumber: 'ORD-1', tableToken: 't' });
    expect(loadPendingPayment()).toMatchObject({ restaurantId: 'r1', orderId: 'o1', orderNumber: 'ORD-1' });
  });
  it('clear removes it', () => {
    savePendingPayment({ restaurantId: 'r1', orderId: 'o1' });
    clearPendingPayment();
    expect(loadPendingPayment()).toBeNull();
  });
  it('no-op without restaurantId/orderId', () => {
    savePendingPayment({ restaurantId: 'r1' });
    expect(loadPendingPayment()).toBeNull();
  });
});
