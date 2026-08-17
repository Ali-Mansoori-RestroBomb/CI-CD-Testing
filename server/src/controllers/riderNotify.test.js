import { test, describe, before, after } from 'node:test';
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

  describe('rider push subscriptions', () => {
    let mongod, mongoose, RiderPushSubscription;
    before(async () => {
      mongoose = (await import('mongoose')).default;
      const { MongoMemoryServer } = await import('mongodb-memory-server');
      mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
      await mongoose.connect(mongod.getUri());
      RiderPushSubscription = (await import('../models/RiderPushSubscription.js')).default;
      await RiderPushSubscription.init();
    });
    after(async () => { await mongoose.disconnect(); await mongod.stop(); });

    test('saving is idempotent per endpoint', async () => {
      const { saveRiderPushSubscription } = await import('../services/push.service.js');
      const rid = new mongoose.Types.ObjectId();
      const riderId = new mongoose.Types.ObjectId();
      const sub = { endpoint: 'https://push.example/abc', keys: { p256dh: 'p', auth: 'a' } };
      await saveRiderPushSubscription(rid, riderId, sub);
      await saveRiderPushSubscription(rid, riderId, sub);
      assert.equal(await RiderPushSubscription.countDocuments({ riderId }), 1);
    });

    test('an invalid subscription is rejected', async () => {
      const { saveRiderPushSubscription } = await import('../services/push.service.js');
      await assert.rejects(
        () => saveRiderPushSubscription(new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId(), { endpoint: 'https://e' }),
        /Invalid subscription/,
      );
    });

    test('sendPushToRider is a no-op when push is not configured', async () => {
      const { sendPushToRider } = await import('../services/push.service.js');
      await sendPushToRider(new mongoose.Types.ObjectId(), { title: 't', body: 'b' });
    });
  });
});
