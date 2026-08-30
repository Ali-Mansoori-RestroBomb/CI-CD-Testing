import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Replay drives the real createManualOrder, so we seed a minimal restaurant + menu item.
describe('offline replay (idempotent op-log)', () => {
  let mongod, Restaurant, MenuItem, Order, OfflineOpAudit, ctrl;
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    OfflineOpAudit = (await import('../models/OfflineOpAudit.js')).default;
    ctrl = await import('./offline.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), MenuItem.deleteMany({}), Order.deleteMany({}), OfflineOpAudit.deleteMany({})]);
  });

  const noopIo = { to: () => ({ emit() {} }), emit() {}, of: () => ({ to: () => ({ emit() {} }) }) };
  function res() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }
  const req = (rid, body) => ({ user: { restaurantId: rid.toString(), id: new mongoose.Types.ObjectId().toString(), role: 'owner' }, body, app: { get: (k) => (k === 'io' ? noopIo : undefined) } });

  async function seed() {
    const r = await Restaurant.create({
      name: 'Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      segment: 'cafe', settings: { timezone: 'Asia/Kolkata', printerType: 'none', kot: { enabled: false } },
    });
    const item = await MenuItem.create({ restaurantId: r._id, name: 'Latte', price: 100, category: 'Drinks', isAvailable: true });
    return { r, item };
  }

  // create_order ops as a device now sends them: no orderNumber, no tokenNumber — just
  // the device's own reference for the order. The server assigns the real numbers.
  function makeOps(itemId, startSuffix, n) {
    return Array.from({ length: n }, (_, i) => ({
      clientOpId: `op-${startSuffix + i}`,
      opType: 'create_order',
      ref: `A-${startSuffix + i}`,
      deviceId: 'dev1',
      clientTs: new Date(Date.now() - 60000 + i).toISOString(),
      payload: { orderType: 'counter', items: [{ menuItemId: String(itemId), quantity: 1, price: 100 }] },
    }));
  }

  test('replays a batch → the SERVER assigns the numbers, from the live sequence', async () => {
    const { r, item } = await seed();
    // The device labelled these A-501..A-503. Those must not become order numbers: a
    // device that reserved its own numbers is what pushed one outlet's live counter to
    // #201 and its ORD sequence to 6253 on 1,692 real orders.
    const ops = makeOps(item._id, 501, 3);
    const rs = res();
    await ctrl.replayOps(req(r._id, { ops }), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.results.length, 3);
    assert.ok(rs.body.results.every((x) => x.status === 'applied'), JSON.stringify(rs.body.results));
    assert.equal(await Order.countDocuments({ restaurantId: r._id }), 3);

    const rows = await Order.find({ restaurantId: r._id }).select('orderNumber tokenNumber offline').lean();
    const nums = rows.map((o) => o.orderNumber).sort();
    assert.deepEqual(nums, ['ORD-0001', 'ORD-0002', 'ORD-0003']);
    // First orders of the day for this outlet → tokens start at 1, not at the device's numbers.
    assert.deepEqual(rows.map((o) => o.tokenNumber).sort((a, b) => a - b), [1, 2, 3]);
    assert.equal(await Order.countDocuments({ restaurantId: r._id, 'offline.clientOpId': { $type: 'string' } }), 3);
  });

  test('keeps the device reference, so the slip printed during the outage stays findable', async () => {
    const { r, item } = await seed();
    await ctrl.replayOps(req(r._id, { ops: makeOps(item._id, 1, 2) }), res(), (e) => { if (e) throw e; });
    const refs = (await Order.find({ restaurantId: r._id }).select('offline.ref').lean())
      .map((o) => o.offline?.ref).sort();
    assert.deepEqual(refs, ['A-1', 'A-2']);
  });

  test('an offline order does not disturb numbering for orders already on the server', async () => {
    const { r, item } = await seed();
    await Order.create({
      restaurantId: r._id, orderType: 'counter', status: 'received',
      items: [{ menuItemId: item._id, name: 'Latte', price: 100, quantity: 1 }], total: 100,
    });
    const before = await Order.findOne({ restaurantId: r._id }).lean();
    await ctrl.replayOps(req(r._id, { ops: makeOps(item._id, 900, 1) }), res(), (e) => { if (e) throw e; });
    const replayed = await Order.findOne({ restaurantId: r._id, 'offline.ref': 'A-900' }).lean();
    // Straight after the live one — no gap, and nothing skipped past a reserved block.
    assert.equal(replayed.orderNumber, 'ORD-0002');
    assert.equal(replayed.tokenNumber, before.tokenNumber + 1);
  });

  test('replaying the SAME batch again → all duplicate, still 3 orders (idempotent)', async () => {
    const { r, item } = await seed();
    const ops = makeOps(item._id, 501, 3);
    await ctrl.replayOps(req(r._id, { ops }), res(), (e) => { if (e) throw e; });
    const rs2 = res();
    await ctrl.replayOps(req(r._id, { ops }), rs2, (e) => { if (e) throw e; });
    assert.ok(rs2.body.results.every((x) => x.status === 'duplicate'), JSON.stringify(rs2.body.results));
    assert.equal(await Order.countDocuments({ restaurantId: r._id }), 3); // no dupes
    assert.equal(await OfflineOpAudit.countDocuments({ restaurantId: r._id }), 3);
  });

  test('malformed op → error, does not block the rest', async () => {
    const { r, item } = await seed();
    const ops = [{ opType: 'create_order' /* no clientOpId */ }, ...makeOps(item._id, 700, 1)];
    const rs = res();
    await ctrl.replayOps(req(r._id, { ops }), rs, (e) => { if (e) throw e; });
    assert.equal(rs.body.results[0].status, 'error');
    assert.equal(rs.body.results[1].status, 'applied');
    assert.equal(await Order.countDocuments({ restaurantId: r._id }), 1);
  });

  /**
   * Live at Jalaram, 2026-08-30: the captain's tablet showed "2 actions on this
   * device could not be saved — show this to support." Five of the six stuck
   * actions on record were close-the-bill ops for tables the till had already
   * closed while the tablet was offline. Nothing was lost, but each was reported
   * as a failure, dead-lettered on the device, and put a red banner in front of
   * staff mid-service.
   */
  describe('an op whose end state already holds is not a failure', () => {
    test('bill_done on a table with no open session reports duplicate, not failed', async () => {
      const { r } = await seed();
      const Table = (await import('../models/Table.js')).default;
      const table = await Table.create({ restaurantId: r._id, tableNumber: 7, qrToken: `q-${Date.now()}` });
      const ops = [{
        clientOpId: 'op-billdone-1', opType: 'bill_done', tableId: String(table._id),
        deviceId: 'dev1', clientTs: new Date().toISOString(), payload: {},
      }];
      const rs = res();
      await ctrl.replayOps(req(r._id, { ops }), rs, (e) => { if (e) throw e; });

      assert.equal(rs.body.results[0].status, 'duplicate', JSON.stringify(rs.body.results));
      const audit = await OfflineOpAudit.findOne({ restaurantId: r._id, clientOpId: 'op-billdone-1' }).lean();
      assert.equal(audit.status, 'applied', 'recorded as done, so it is never re-sent or shown as stuck');
    });

    test('a refusal that turns on authority still fails — it is a real rejection', async () => {
      const { r } = await seed();
      // cancel of a non-existent order: not an end state that already holds.
      const ops = [{
        clientOpId: 'op-cancel-1', opType: 'cancel',
        targetOrderId: String(new mongoose.Types.ObjectId()),
        deviceId: 'dev1', clientTs: new Date().toISOString(), payload: {},
      }];
      const rs = res();
      await ctrl.replayOps(req(r._id, { ops }), rs, (e) => { if (e) throw e; });
      assert.equal(rs.body.results[0].status, 'failed', 'a genuine refusal must keep surfacing');
    });

    test('a create is never treated as already-done, so a lost order cannot go quiet', async () => {
      const { r } = await seed();
      const ops = [{
        clientOpId: 'op-create-bad', opType: 'create_order', ref: 'A-9', deviceId: 'dev1',
        clientTs: new Date().toISOString(),
        payload: { orderType: 'counter', items: [] }, // empty → rejected
      }];
      const rs = res();
      await ctrl.replayOps(req(r._id, { ops }), rs, (e) => { if (e) throw e; });
      assert.notEqual(rs.body.results[0].status, 'duplicate', 'a failed create must never read as done');
    });
  });
});
