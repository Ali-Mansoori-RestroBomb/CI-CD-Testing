import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseWebhook, mapOutgoingStatus } from './swiggyAdapter.js';

const loadFixture = async (name) => {
  const raw = await fs.readFile(new URL(`../../__fixtures__/dyno/${name}.json`, import.meta.url), 'utf8');
  return JSON.parse(raw);
};

describe('swiggyAdapter.parseWebhook', () => {
  it('parses a basic single-item order', async () => {
    const raw = await loadFixture('swiggy-order-basic');
    const n = parseWebhook(raw);
    assert.equal(n.externalOrderId, 'SW-12345');
    assert.equal(n.customerName, 'Rohan Mehta');
    assert.equal(n.customerPhone, '+919876543210');
    assert.equal(n.deliveryAddress, 'Flat 4B, Green Heights, Bangalore');
    assert.equal(n.items.length, 1);
    assert.deepEqual(n.items[0], {
      externalItemId: 'sw_item_101',
      name: 'Masala Dosa',
      quantity: 2,
      priceEach: 120,
      modifiers: [],
    });
    assert.equal(n.subtotal, 240);
    assert.equal(n.deliveryCharge, 30);
    assert.equal(n.total, 270);
  });

  it('parses a multi-item order', async () => {
    const raw = await loadFixture('swiggy-order-multiitem');
    const n = parseWebhook(raw);
    assert.equal(n.items.length, 3);
    assert.equal(n.items[1].externalItemId, 'sw_item_202');
    assert.equal(n.items[1].quantity, 2);
  });

  it('throws on missing order_id', () => {
    assert.throws(() => parseWebhook({ items: [] }), /order_id/);
  });
});

describe('swiggyAdapter.mapOutgoingStatus', () => {
  it('maps received → accept_order', () => {
    assert.deepEqual(mapOutgoingStatus('received'), { path: '/orders/accept_order', body: {} });
  });
  it('maps ready → mark_ready', () => {
    assert.deepEqual(mapOutgoingStatus('ready'), { path: '/mark_ready', body: {} });
  });
  it('maps rejected → reject', () => {
    assert.deepEqual(mapOutgoingStatus('rejected'), { path: '/reject', body: {} });
  });
  it('returns null for no-op statuses', () => {
    assert.equal(mapOutgoingStatus('preparing'), null);
    assert.equal(mapOutgoingStatus('cancelled'), null);
  });
});
