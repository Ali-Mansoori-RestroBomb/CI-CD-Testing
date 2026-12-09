import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as svc from '../payment.service.js';
import { __clearTokenCache } from '../phonepeToken.js';

const cfg = { clientId: 'C', clientSecret: 'S', clientVersion: '1' };

function makeFetch() {
  return vi.fn(async (url) => {
    if (url.includes('/oauth/token')) return { ok: true, json: async () => ({ access_token: 'T', token_type: 'O-Bearer', expires_at: 10_000 }) };
    if (url.includes('/checkout/v2/pay')) return { ok: true, json: async () => ({ orderId: 'OMO1', state: 'PENDING', redirectUrl: 'https://mercury/pay?token=x' }) };
    if (url.includes('/order/') && url.includes('/status')) return { ok: true, json: async () => ({ orderId: 'OMO1', state: 'COMPLETED', amount: 1000 }) };
    throw new Error('unexpected url ' + url);
  });
}

beforeEach(() => { __clearTokenCache(); svc.__setFetch(makeFetch()); });

describe('phonepe v2 handler', () => {
  it('createOrder posts PG_CHECKOUT and returns redirectUrl', async () => {
    const out = await svc.__phonepe.createOrder(cfg, { amount: 1000, currency: 'INR', receipt: 'order_ORD-1' });
    expect(out.redirectUrl).toContain('mercury');
    expect(out.gatewayOrderId).toBe('order_ORD-1');
    expect(out.gatewayPublicKey).toBe('C');
  });
  it('verifyPayment true only for COMPLETED', async () => {
    expect(await svc.__phonepe.verifyPayment(cfg, { gatewayOrderId: 'order_ORD-1' })).toBe(true);
  });
  it('getStatus returns the state string', async () => {
    expect((await svc.__phonepe.getStatus(cfg, { gatewayOrderId: 'order_ORD-1' })).state).toBe('COMPLETED');
  });
  it('createOrder sends O-Bearer auth and PG_CHECKOUT body', async () => {
    const f = makeFetch(); svc.__setFetch(f);
    await svc.__phonepe.createOrder(cfg, { amount: 1000, currency: 'INR', receipt: 'order_ORD-2' });
    const payCall = f.mock.calls.find(([u]) => u.includes('/checkout/v2/pay'));
    expect(payCall[1].headers.Authorization).toBe('O-Bearer T');
    const body = JSON.parse(payCall[1].body);
    expect(body.merchantOrderId).toBe('order_ORD-2');
    expect(body.paymentFlow.type).toBe('PG_CHECKOUT');
    expect(body.paymentFlow.merchantUrls.redirectUrl).toContain('/payment/callback');
  });
});
