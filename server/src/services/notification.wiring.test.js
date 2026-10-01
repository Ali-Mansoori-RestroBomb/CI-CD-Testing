import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// Pure unit tests for orderNotificationType — no DB / Mongo needed.
describe('orderNotificationType', () => {
  it('returns order_punched for source=manual', async () => {
    const { orderNotificationType } = await import('./notification.service.js');
    assert.equal(orderNotificationType({ source: 'manual' }), 'order_punched');
  });

  it('returns order_punched for source=counter', async () => {
    const { orderNotificationType } = await import('./notification.service.js');
    assert.equal(orderNotificationType({ source: 'counter' }), 'order_punched');
  });

  it('returns order_punched for source=waiter', async () => {
    const { orderNotificationType } = await import('./notification.service.js');
    assert.equal(orderNotificationType({ source: 'waiter' }), 'order_punched');
  });

  it('returns order_punched for orderType=counter (even if no source)', async () => {
    const { orderNotificationType } = await import('./notification.service.js');
    assert.equal(orderNotificationType({ orderType: 'counter' }), 'order_punched');
  });

  it('staffPunch: a POS table or delivery punch is order_punched, never a PWA order', async () => {
    const { orderNotificationType } = await import('./notification.service.js');
    // What createManualOrder actually saves for a Fast POS table punch.
    assert.equal(orderNotificationType({ source: 'direct', orderType: 'dine_in', intake: 'pos' }, { staffPunch: true }), 'order_punched');
    assert.equal(orderNotificationType({ source: 'direct', orderType: 'delivery' }, { staffPunch: true }), 'order_punched');
    // Without the flag the same shape stays a customer order (intake is not trusted).
    assert.equal(orderNotificationType({ source: 'direct', orderType: 'dine_in', intake: 'pos' }), 'pwa_order');
  });

  it('returns pwa_order for a typical PWA dine-in order', async () => {
    const { orderNotificationType } = await import('./notification.service.js');
    assert.equal(orderNotificationType({ source: 'dinein', orderType: 'dine_in' }), 'pwa_order');
  });

  it('returns pwa_order for a delivery order', async () => {
    const { orderNotificationType } = await import('./notification.service.js');
    assert.equal(orderNotificationType({ source: 'delivery', orderType: 'delivery' }), 'pwa_order');
  });

  it('returns pwa_order for empty/null order', async () => {
    const { orderNotificationType } = await import('./notification.service.js');
    assert.equal(orderNotificationType({}), 'pwa_order');
    assert.equal(orderNotificationType(null), 'pwa_order');
  });
});
