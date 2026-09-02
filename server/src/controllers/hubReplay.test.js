import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, Order, OfflineOpAudit, MenuItem, hubReplay, restaurant, menuItem;
const HUB_TOKEN = 'tok-hub-replay';

function res() {
  return { _code: 200, body: null, status(c) { this._code = c; return this; }, json(b) { this.body = b; return this; } };
}
const req = (ops, token = HUB_TOKEN) => ({
  headers: { authorization: `Bearer ${token}` },
  body: { ops },
  app: { get: () => undefined },
});

describe('hubReplay', () => {
  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    ({ default: Restaurant } = await import('../models/Restaurant.js'));
    ({ default: Order } = await import('../models/Order.js'));
    ({ default: OfflineOpAudit } = await import('../models/OfflineOpAudit.js'));
    ({ default: MenuItem } = await import('../models/MenuItem.js'));
    ({ hubReplay } = await import('./hubReplay.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer?.stop(); });

  beforeEach(async () => {
    await Restaurant.deleteMany({}); await Order.deleteMany({}); await OfflineOpAudit.deleteMany({}); await MenuItem.deleteMany({});
    restaurant = await Restaurant.create({
      name: 'Replay Test', slug: 'rep-' + Date.now(), orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { offlineHub: true },
      printAgents: [{ token: HUB_TOKEN, agentId: 'a-1', platform: 'windows', createdAt: new Date() }],
      hub: { agentId: 'a-1', port: 7180 },
    });
    // A real menu item to punch against — dispatchOp runs the actual createManualOrder,
    // which (correctly) rejects a client-priced line with no menuItemId behind it unless
    // the outlet has opted into open items. Mirrors offline.replay.test.js's fixture.
    menuItem = await MenuItem.create({ restaurantId: restaurant._id, name: 'Chai', price: 20, category: 'Drinks', isAvailable: true });
  });

  const op = (id, ref) => ({
    clientOpId: id, opType: 'create_order', ref, deviceId: 'dev-1',
    clientTs: new Date().toISOString(),
    payload: { orderType: 'counter', items: [{ menuItemId: String(menuItem._id), quantity: 2, price: 20 }] },
  });

  test('an unknown agent token is refused', async () => {
    const r = res();
    await hubReplay(req([op('c1', 'A-1')], 'nope'), r, () => {});
    assert.equal(r._code, 401);
  });

  test('a paired but undesignated agent is refused', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'hub.agentId': 'someone-else' } });
    const r = res();
    await hubReplay(req([op('c1', 'A-1')]), r, () => {});
    assert.equal(r._code, 403);
  });

  test('the flag being off refuses the replay', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.offlineHub': false } });
    const r = res();
    await hubReplay(req([op('c1', 'A-1')]), r, () => {});
    assert.equal(r._code, 403);
  });

  test('applies an op and reports the real order number the cloud assigned', async () => {
    const r = res();
    await hubReplay(req([op('c1', 'A-1')]), r, () => {});
    assert.equal(r._code, 200);
    const [result] = r.body.results;
    assert.equal(result.clientOpId, 'c1');
    assert.equal(result.status, 'applied');
    assert.ok(result.orderNumber, 'the cloud must assign a real order number');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });

  test('replaying the same op twice creates ONE order — this is the property the whole design rests on', async () => {
    await hubReplay(req([op('c1', 'A-1')]), res(), () => {});
    const r2 = res();
    await hubReplay(req([op('c1', 'A-1')]), r2, () => {});
    assert.equal(r2.body.results[0].status, 'duplicate');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });

  test('a batch of distinct ops all apply, and each gets its own order', async () => {
    const r = res();
    await hubReplay(req([op('c1', 'A-1'), op('c2', 'A-2'), op('c3', 'A-3')]), r, () => {});
    assert.equal(r.body.results.filter((x) => x.status === 'applied').length, 3);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 3);
  });

  test('the device ref survives onto the order, so the printed slip stays findable', async () => {
    await hubReplay(req([op('c1', 'A-7')]), res(), () => {});
    const order = await Order.findOne({ restaurantId: restaurant._id }).lean();
    assert.equal(order.offline?.ref, 'A-7');
  });

  test('an empty batch is accepted, not an error', async () => {
    const r = res();
    await hubReplay(req([]), r, () => {});
    assert.equal(r._code, 200);
    assert.deepEqual(r.body.results, []);
  });
});
