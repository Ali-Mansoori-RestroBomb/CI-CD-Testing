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

  // --- Fix round 3: a client-supplied staffId/staffRole must NOT be trusted on
  // this route. replayOps (the direct staff replay route) supplies no
  // `resolveActor`, so replayOpsFor uses the REAL, JWT-authenticated req.user for
  // both the write and the audit row — an op's own staffId/staffRole is never read
  // by replayOpsFor at all any more, on this route or any other.
  test('a captain cannot smuggle staffRole:"owner" on their own op to bypass the open-items gate', async () => {
    const { r } = await seed();
    const captainId = new mongoose.Types.ObjectId().toString();
    const captainReq = {
      user: { restaurantId: r._id.toString(), id: captainId, role: 'captain' },
      app: { get: (k) => (k === 'io' ? noopIo : undefined) },
    };
    // Open items are owner/manager only by default (settings.fastPos.openItemRoles) —
    // "a field where you type your own price is how a POS gets robbed"
    // (order.controller.js). A captain punching one directly would be refused;
    // this op tries to escape that by claiming to be the owner.
    const spoofedOp = {
      clientOpId: 'op-spoof-openitem', opType: 'create_order', ref: 'A-1', deviceId: 'dev1',
      staffId: 'someone-else-entirely', staffRole: 'owner',
      clientTs: new Date().toISOString(),
      payload: { orderType: 'counter', items: [{ isOpenItem: true, name: 'Misc', price: 500, quantity: 1 }] },
    };
    const rs = res();
    await ctrl.replayOps({ ...captainReq, body: { ops: [spoofedOp] } }, rs, (e) => { if (e) throw e; });

    assert.equal(rs.body.results[0].status, 'failed', 'the open-items gate must see the REAL captain, not the claimed owner');
    assert.match(rs.body.results[0].error, /open items/i);
    assert.equal(await Order.countDocuments({ restaurantId: r._id }), 0, 'the escalated punch must never actually apply');

    const audit = await OfflineOpAudit.findOne({ restaurantId: r._id, clientOpId: 'op-spoof-openitem' }).lean();
    assert.equal(audit.staffId, captainId, 'the recorded actor must be the real caller, not the claimed one');
    assert.equal(audit.staffRole, 'captain');
  });

  test('a client-supplied staffId/staffRole on a SUCCESSFUL op is still ignored — the real caller is what gets recorded', async () => {
    const { r, item } = await seed();
    const captainId = new mongoose.Types.ObjectId().toString();
    const captainReq = {
      user: { restaurantId: r._id.toString(), id: captainId, role: 'captain' },
      app: { get: (k) => (k === 'io' ? noopIo : undefined) },
    };
    const spoofedOp = {
      clientOpId: 'op-spoof-ok', opType: 'create_order', ref: 'A-2', deviceId: 'dev1',
      staffId: 'not-the-real-actor', staffRole: 'owner',
      clientTs: new Date().toISOString(),
      payload: { orderType: 'counter', items: [{ menuItemId: String(item._id), quantity: 1, price: 100 }] },
    };
    const rs = res();
    await ctrl.replayOps({ ...captainReq, body: { ops: [spoofedOp] } }, rs, (e) => { if (e) throw e; });

    assert.equal(rs.body.results[0].status, 'applied');
    const audit = await OfflineOpAudit.findOne({ restaurantId: r._id, clientOpId: 'op-spoof-ok' }).lean();
    assert.equal(audit.staffId, captainId, 'must never trust the op\'s own staffId on this route');
    assert.notEqual(audit.staffId, 'not-the-real-actor');
    assert.equal(audit.staffRole, 'captain');
    assert.notEqual(audit.staffRole, 'owner');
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

  /**
   * The dedupe guard exists to stop a double-apply. It was also stopping the
   * FIRST apply: any prior audit row short-circuited the replay, so an op that
   * failed once on a dropped connection could never be sent again. Live on
   * 2026-08-23, a 33-minute Atlas outage left 6 real punches with a
   * `terminal: false` audit row, no order, and no way back through the API.
   */
  describe('a failure that could still succeed is retried, not cached', () => {
    // Mirrors the prod rows exactly: the op was dispatched, the infrastructure
    // dropped it, and the order was never created.
    async function priorFailure(rid, clientOpId, { terminal, error }) {
      await OfflineOpAudit.create({
        restaurantId: rid, clientOpId, opType: 'create_order', status: 'failed',
        error, terminal, clientTs: new Date(Date.now() - 60000).toISOString(),
      });
    }

    test('a punch lost to a dropped connection is applied on the next reconnect', async () => {
      const { r, item } = await seed();
      await priorFailure(r._id, 'op-blip', { terminal: false, error: 'Socket "secureConnect" timed out after 39178ms' });

      const rs = res();
      await ctrl.replayOps(req(r._id, { ops: makeOps(item._id, 1, 1).map((o) => ({ ...o, clientOpId: 'op-blip' })) }), rs, (e) => { if (e) throw e; });

      assert.equal(rs.body.results[0].status, 'applied', JSON.stringify(rs.body.results));
      assert.equal(await Order.countDocuments({ restaurantId: r._id }), 1, 'the punch reaches the books');
      const audit = await OfflineOpAudit.findOne({ restaurantId: r._id, clientOpId: 'op-blip' }).lean();
      assert.equal(audit.status, 'applied', 'the stale failure is cleared, not left to be retried for ever');
    });

    test('a business rejection is still cached — retrying it is pointless', async () => {
      const { r, item } = await seed();
      await priorFailure(r._id, 'op-refused', { terminal: true, error: 'No open session for this table' });

      const rs = res();
      await ctrl.replayOps(req(r._id, { ops: makeOps(item._id, 1, 1).map((o) => ({ ...o, clientOpId: 'op-refused' })) }), rs, (e) => { if (e) throw e; });

      assert.equal(rs.body.results[0].status, 'failed', JSON.stringify(rs.body.results));
      assert.equal(rs.body.results[0].terminal, true, 'the client must still dead-letter it');
      assert.equal(await Order.countDocuments({ restaurantId: r._id }), 0, 'a refused op must not be re-dispatched');
    });

    test('a recovered punch is not applied twice when the device syncs again', async () => {
      const { r, item } = await seed();
      await priorFailure(r._id, 'op-blip', { terminal: false, error: 'connection pool cleared' });
      const ops = makeOps(item._id, 1, 1).map((o) => ({ ...o, clientOpId: 'op-blip' }));

      await ctrl.replayOps(req(r._id, { ops }), res(), (e) => { if (e) throw e; });
      const rs2 = res();
      await ctrl.replayOps(req(r._id, { ops }), rs2, (e) => { if (e) throw e; });

      assert.equal(rs2.body.results[0].status, 'duplicate', JSON.stringify(rs2.body.results));
      assert.equal(await Order.countDocuments({ restaurantId: r._id }), 1, 'exactly one order, however many times it replays');
    });

    /**
     * The audit row is the memory. If a retry resolves an op but the row still
     * says "failed, retryable", the device sends it again on every reconnect —
     * quieter than a lost punch, but the same stale row driving the same loop.
     */
    test('a retried bill_done that is already done clears its stale failure', async () => {
      const { r } = await seed();
      const Table = (await import('../models/Table.js')).default;
      const table = await Table.create({ restaurantId: r._id, tableNumber: 9, qrToken: `q-${Date.now()}` });
      await OfflineOpAudit.create({
        restaurantId: r._id, clientOpId: 'op-settle-blip', opType: 'bill_done', status: 'failed',
        error: 'connection pool cleared', terminal: false,
      });

      const rs = res();
      await ctrl.replayOps(req(r._id, { ops: [{
        clientOpId: 'op-settle-blip', opType: 'bill_done', tableId: String(table._id),
        deviceId: 'dev1', clientTs: new Date().toISOString(), payload: {},
      }] }), rs, (e) => { if (e) throw e; });

      assert.equal(rs.body.results[0].status, 'duplicate', JSON.stringify(rs.body.results));
      const audit = await OfflineOpAudit.findOne({ restaurantId: r._id, clientOpId: 'op-settle-blip' }).lean();
      assert.equal(audit.status, 'applied', 'the row must move on, or the device keeps re-sending it');
    });

    test('a retry that fails for a new, permanent reason is dead-lettered', async () => {
      const { r } = await seed();
      await OfflineOpAudit.create({
        restaurantId: r._id, clientOpId: 'op-turned-terminal', opType: 'cancel', status: 'failed',
        error: 'connection pool cleared', terminal: false,
      });

      const rs = res();
      await ctrl.replayOps(req(r._id, { ops: [{
        clientOpId: 'op-turned-terminal', opType: 'cancel',
        targetOrderId: String(new mongoose.Types.ObjectId()),
        deviceId: 'dev1', clientTs: new Date().toISOString(), payload: {},
      }] }), rs, (e) => { if (e) throw e; });

      assert.equal(rs.body.results[0].status, 'failed');
      assert.equal(rs.body.results[0].terminal, true, 'the device must stop retrying it');
      const audit = await OfflineOpAudit.findOne({ restaurantId: r._id, clientOpId: 'op-turned-terminal' }).lean();
      assert.equal(audit.terminal, true, 'the stale retryable row must be overwritten, not kept');
    });
  });
});
