import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseWebhook, mapOutgoingStatus } from './zomatoAdapter.js';

const loadFixture = async (name) => {
  const raw = await fs.readFile(new URL(`../../__fixtures__/dyno/${name}.json`, import.meta.url), 'utf8');
  return JSON.parse(raw);
};

describe('zomatoAdapter.parseWebhook', () => {
  it('parses a basic single-item order', async () => {
    const raw = await loadFixture('zomato-order-basic');
    const n = parseWebhook(raw);
    assert.equal(n.externalOrderId, 'ZM-98765');
    assert.equal(n.customerName, 'Arjun Rao');
    assert.equal(n.items.length, 1);
    assert.equal(n.items[0].externalItemId, 'zo_item_501');
    assert.equal(n.items[0].priceEach, 280);
    assert.equal(n.subtotal, 280);
    assert.equal(n.deliveryCharge, 25);
    assert.equal(n.total, 305);
  });

  it('parses multi-item', async () => {
    const raw = await loadFixture('zomato-order-multiitem');
    const n = parseWebhook(raw);
    assert.equal(n.items.length, 2);
    assert.equal(n.items[1].quantity, 4);
  });

  it('throws on missing orderId', () => {
    assert.throws(() => parseWebhook({ orderItems: [] }), /orderId/);
  });
});

describe('zomatoAdapter.mapOutgoingStatus', () => {
  it('maps all three action statuses', () => {
    assert.deepEqual(mapOutgoingStatus('received'), { path: '/orders/accept_order', body: {} });
    assert.deepEqual(mapOutgoingStatus('ready'), { path: '/mark_ready', body: {} });
    assert.deepEqual(mapOutgoingStatus('rejected'), { path: '/reject', body: {} });
  });
  it('returns null for no-op', () => {
    assert.equal(mapOutgoingStatus('preparing'), null);
  });
});
