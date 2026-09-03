import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, Order, OfflineOpAudit, recoverFromLog, restaurant;

// The payload must carry a real menuItemId. A bare { name, price, quantity } trips
// createManualOrder's open-item guard, which requires flags.openItems, and the whole
// op fails with "No valid items" — see offline.replay.test.js for the working pattern.
let menuItemId;
const line = (id, ref) => JSON.stringify({
  seq: 1, clientOpId: id, opType: 'create_order', ref, deviceId: 'd1',
  clientTs: new Date().toISOString(),
  payload: { orderType: 'counter', items: [{ menuItemId: String(menuItemId), name: 'Chai', price: 20, quantity: 1 }] },
});

function res() {
  return { _code: 200, body: null, status(c) { this._code = c; return this; }, json(b) { this.body = b; return this; } };
}
const req = (text) => ({
  user: { restaurantId: String(restaurant._id), id: String(restaurant._id), role: 'owner' },
  file: text === undefined ? undefined : { buffer: Buffer.from(text) },
  app: { get: () => undefined },
});

describe('hubRecovery', () => {
  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    ({ default: Restaurant } = await import('../models/Restaurant.js'));
    ({ default: Order } = await import('../models/Order.js'));
    ({ default: OfflineOpAudit } = await import('../models/OfflineOpAudit.js'));
    ({ recoverFromLog } = await import('./hubRecovery.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer?.stop(); });

  beforeEach(async () => {
    await Restaurant.deleteMany({}); await Order.deleteMany({}); await OfflineOpAudit.deleteMany({});
    restaurant = await Restaurant.create({
      name: 'Recovery Test', slug: 'rec-' + Date.now(), orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { offlineHub: true },
    });
    const { default: MenuItem } = await import('../models/MenuItem.js');
    await MenuItem.deleteMany({});
    menuItemId = (await MenuItem.create({
      restaurantId: restaurant._id, name: 'Chai', category: 'Beverages', price: 20, isAvailable: true,
    }))._id;
  });

  test('a valid log replays and creates the orders', async () => {
    const r = res();
    await recoverFromLog(req(line('c1', 'A-1') + '\n' + line('c2', 'A-2') + '\n'), r, () => {});
    assert.equal(r._code, 200);
    assert.equal(r.body.recovered, 2);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 2);
  });

  test('uploading the same file twice cannot double the takings', async () => {
    const text = line('c1', 'A-1') + '\n';
    await recoverFromLog(req(text), res(), () => {});
    const r2 = res();
    await recoverFromLog(req(text), r2, () => {});
    assert.equal(r2.body.recovered, 0);
    assert.equal(r2.body.alreadyPresent, 1);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });

  test('a torn line is counted and skipped, the intact ones still replay', async () => {
    const r = res();
    await recoverFromLog(req(line('c1', 'A-1') + '\n{"clientOpId":"tr\n' + line('c2', 'A-2') + '\n'), r, () => {});
    assert.equal(r.body.recovered, 2);
    assert.equal(r.body.unreadable, 1);
  });

  test('drain markers carry no opType and are skipped without counting as unreadable', async () => {
    const marker = JSON.stringify({ clientOpId: 'c1', seq: 1, drainedAt: new Date().toISOString() });
    const r = res();
    await recoverFromLog(req(line('c1', 'A-1') + '\n' + marker + '\n'), r, () => {});
    assert.equal(r.body.recovered, 1);
    assert.equal(r.body.unreadable, 0);
  });

  test('no file is a 400 with the standard error shape', async () => {
    const r = res();
    await recoverFromLog(req(undefined), r, () => {});
    assert.equal(r._code, 400);
    assert.ok(r.body.error);
  });

  /**
   * This route is the LAST way back for a shift: the counter PC died, or the owner
   * rolled the feature back, and `oplog.jsonl` is the only copy of those punches.
   * Gating it on the same flag that gates taking new orders meant the rollback the
   * deploy runbook recommends also closed the door on the takings already recorded
   * — and closed the drain at the same time, so there was no other way in either.
   *
   * The flag governs what may be TAKEN. This route only hands back what was.
   */
  test('the flag being off does not block the owner recovering a shift', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.offlineHub': false } });
    const r = res();
    await recoverFromLog(req(line('c1', 'A-1') + '\n'), r, () => {});
    assert.equal(r._code, 200, 'a rollback must not make an uploaded shift unrecoverable');
    assert.equal(r.body.recovered, 1);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });

  test('the plan gate is NOT widened — an inactive plan still refuses the upload', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, {
      $set: { 'flags.offlineHub': false, 'plan.isActive': false },
    });
    const r = res();
    await recoverFromLog(req(line('c1', 'A-1') + '\n'), r, () => {});
    assert.equal(r._code, 403);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  test('an empty file is accepted and reports nothing recovered', async () => {
    const r = res();
    await recoverFromLog(req(''), r, () => {});
    assert.equal(r._code, 200);
    assert.equal(r.body.recovered, 0);
  });

  // --- Fix round: IMPORTANT 3 — attribution comes from the roster, not the file ---

  test("a recovered op is attributed with the roster's role, not the one the file claims", async () => {
    const { default: Staff } = await import('../models/Staff.js');
    await Staff.deleteMany({});
    const cashier = await Staff.create({
      restaurantId: restaurant._id, name: 'Asha', phone: '9990000011', passwordHash: 'h', role: 'cashier',
    });
    const doctored = JSON.parse(line('c-role', 'A-30'));
    doctored.staffId = String(cashier._id);
    doctored.staffRole = 'owner';
    const r = res();
    await recoverFromLog(req(JSON.stringify(doctored) + '\n'), r, () => {});
    assert.equal(r.body.recovered, 1);
    const audit = await OfflineOpAudit.findOne({ restaurantId: restaurant._id, clientOpId: 'c-role' }).lean();
    assert.equal(audit.staffRole, 'cashier', 'the role must come from the Staff row, not from the uploaded file');
  });

  test('an op whose staff member has since left is still recovered, attributed to the owner who uploaded it', async () => {
    // The takings are real. Refusing them (as the hub-replay endpoint does, where
    // the credential is a device token) would destroy a shift's orders to guard
    // against an escalation that cannot happen on an owner-only route.
    const orphan = JSON.parse(line('c-orphan', 'A-31'));
    orphan.staffId = 'someone-who-left';
    orphan.staffRole = 'owner';
    const r = res();
    await recoverFromLog(req(JSON.stringify(orphan) + '\n'), r, () => {});
    assert.equal(r.body.recovered, 1, 'a shift\'s takings must not be lost because someone left');
    const audit = await OfflineOpAudit.findOne({ restaurantId: restaurant._id, clientOpId: 'c-orphan' }).lean();
    assert.equal(audit.staffId, String(restaurant._id), 'attributed to the owner who recovered it');
    assert.equal(audit.staffRole, 'owner');
  });
});
