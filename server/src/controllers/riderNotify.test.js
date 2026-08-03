import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

describe('rider notifications', () => {
  test('parseRiderCookie pulls the rider token out of a cookie header', async () => {
    const { parseRiderCookie } = await import('../sockets/order.socket.js');
    assert.equal(parseRiderCookie('rb_rider_auth=abc123'), 'abc123');
    assert.equal(parseRiderCookie('foo=1; rb_rider_auth=abc123; bar=2'), 'abc123');
    assert.equal(parseRiderCookie('rb_auth=staff-token'), null, 'must not match the STAFF cookie');
    assert.equal(parseRiderCookie(''), null);
    assert.equal(parseRiderCookie(undefined), null);
  });

  test('parseRiderCookie url-decodes the value', async () => {
    const { parseRiderCookie } = await import('../sockets/order.socket.js');
    assert.equal(parseRiderCookie('rb_rider_auth=a%20b'), 'a b');
  });

  test('notifyRider builds a compact payload', async () => {
    const { buildRiderEvent } = await import('../services/riderNotify.service.js');
    const order = {
      _id: 'o1', orderNumber: 'ORD-1', tokenNumber: 7, status: 'ready',
      total: 250, delivery: { address: '12 Hill Rd', riderName: 'Ravi' },
      items: [{ name: 'Chai' }],
    };
    const ev = buildRiderEvent('assigned', order);
    assert.equal(ev.kind, 'assigned');
    assert.equal(ev.orderId, 'o1');
    assert.equal(ev.orderNumber, 'ORD-1');
    assert.equal(ev.tokenNumber, 7);
    assert.equal(ev.status, 'ready');
    assert.equal(ev.address, '12 Hill Rd');
    // The rider does not need the whole order document over the wire.
    assert.equal(ev.items, undefined);
  });

  test('buildRiderEvent tolerates a bare order', async () => {
    const { buildRiderEvent } = await import('../services/riderNotify.service.js');
    const ev = buildRiderEvent('unassigned', { _id: 'o2' });
    assert.equal(ev.kind, 'unassigned');
    assert.equal(ev.orderId, 'o2');
    assert.equal(ev.address, null);
  });

  test('notifyRider swallows transport errors', async () => {
    const { notifyRider } = await import('../services/riderNotify.service.js');
    // No io registered and no push configured in the test env — must resolve, not reject.
    await notifyRider('rider-1', 'assigned', { order: { _id: 'o3' } });
  });
});
