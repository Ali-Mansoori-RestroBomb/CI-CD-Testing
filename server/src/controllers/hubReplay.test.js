import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, Order, OfflineOpAudit, MenuItem, Staff, hubReplay, restaurant, menuItem;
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
    ({ default: Staff } = await import('../models/Staff.js'));
    ({ hubReplay } = await import('./hubReplay.controller.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer?.stop(); });

  beforeEach(async () => {
    await Restaurant.deleteMany({}); await Order.deleteMany({}); await OfflineOpAudit.deleteMany({});
    await MenuItem.deleteMany({}); await Staff.deleteMany({});
    restaurant = await Restaurant.create({
      name: 'Replay Test', slug: 'rep-' + Date.now(), orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      // `openItems` is on because the escalation the security tests below prove is
      // reachable only at an outlet that sells open items — order.controller.js's
      // role gate ("a field where you type your own price is how a POS gets robbed")
      // sits behind orderItems.service.js's per-store flag. With the flag off the
      // punch is refused for an unrelated reason and the tests pass for the wrong one.
      flags: { offlineHub: true, openItems: true },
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
    // Every op the hub actually sends carries the acting staff member's own
    // identity, stamped at write time from their session
    // (print-agent-desktop/src/hub/api.js) — never omitted.
    //
    // `staffId` is the OWNER's real roster row id, which is the restaurant's own
    // `_id` (hubSnapshot.controller.js's buildSnapshot pushes the owner onto the
    // roster under that id). It used to be the string 's1' — a value no hub could
    // ever stamp, and the reason a batch of these fixtures stayed green while the
    // cloud was accepting whatever identity the payload claimed.
    staffId: String(restaurant._id), staffRole: 'owner',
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

  /**
   * The flag decides whether the hub may TAKE NEW ORDERS. It must not decide
   * whether takings already recorded may be HANDED BACK.
   *
   * The deploy runbook names "turn the flag off" as the fastest rollback, and a
   * plan can lapse mid-shift. Either way the ops already on the counter PC exist,
   * were legitimate when they were punched, and are held in a file no tablet can
   * see — IndexedDB is per-origin. Refusing them here left the takings unreachable
   * by BOTH ways back (this drain and the owner's upload), with nothing anywhere
   * telling anyone that switching the flag on again was the remedy.
   */
  test('the flag being off does not strand the shift the hub is still holding', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.offlineHub': false } });
    const r = res();
    await hubReplay(req([op('c1', 'A-1')]), r, () => {});
    assert.equal(r._code, 200, 'a rollback must not make a punched order unrecoverable');
    assert.equal(r.body.results[0].status, 'applied');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });

  test('the flag being off widens what may be DELIVERED, never what may be taken', async () => {
    // The per-op checks are the ones that decide what a batch may contain, and
    // they are untouched: an op naming an identity the roster does not have is
    // still refused, flag or no flag.
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.offlineHub': false } });
    const r = res();
    await hubReplay(req([{
      ...op('c-off-escalate', 'A-45'), staffId: 'anything', staffRole: 'owner', payload: openItemPayload,
    }]), r, () => {});
    assert.equal(r._code, 200);
    assert.equal(r.body.results[0].status, 'error');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  test('the plan gate is NOT widened — an inactive plan still refuses the replay', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, {
      $set: { 'flags.offlineHub': false, 'plan.isActive': false },
    });
    const r = res();
    await hubReplay(req([op('c-noplan', 'A-46')]), r, () => {});
    assert.equal(r._code, 403);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  test('the flag being off does not turn a stranger into a hub', async () => {
    // Widening the flag must not widen WHO. An agent that is neither the current
    // hub nor a recently demoted one is still refused.
    await Restaurant.updateOne({ _id: restaurant._id }, {
      $set: { 'flags.offlineHub': false, 'hub.agentId': 'someone-else' },
    });
    const r = res();
    await hubReplay(req([op('c-stranger', 'A-47')]), r, () => {});
    assert.equal(r._code, 403);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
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

  // --- Fix round: IMPORTANT 2 — the actor must be per-op, not a single owner ---

  test('an op with neither staffId nor staffRole is refused, not silently attributed to the owner', async () => {
    const bare = {
      clientOpId: 'c-noattr', opType: 'create_order', ref: 'A-9', deviceId: 'dev-1',
      clientTs: new Date().toISOString(),
      payload: { orderType: 'counter', items: [{ menuItemId: String(menuItem._id), quantity: 1, price: 20 }] },
    };
    const r = res();
    await hubReplay(req([bare]), r, () => {});
    assert.equal(r._code, 200);
    assert.equal(r.body.results[0].status, 'error');
    assert.match(r.body.results[0].error, /staffId|staffRole/);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0, 'a write with no attribution must never apply');
  });

  test("a replayed op's audit attribution names the staff member who punched it, not the restaurant", async () => {
    const cashier = await Staff.create({
      restaurantId: restaurant._id, name: 'Asha', phone: '9990000001', passwordHash: 'h', role: 'cashier',
    });
    const r = res();
    await hubReplay(req([{ ...op('c-attr', 'A-8'), staffId: String(cashier._id), staffRole: 'cashier' }]), r, () => {});
    assert.equal(r._code, 200);
    assert.equal(r.body.results[0].status, 'applied');
    const audit = await OfflineOpAudit.findOne({ restaurantId: restaurant._id, clientOpId: 'c-attr' }).lean();
    assert.equal(audit.staffId, String(cashier._id), "audit attribution must name the staff member, not the restaurant's own id");
    assert.equal(audit.staffRole, 'cashier');
    assert.notEqual(audit.staffId, String(restaurant._id));
  });

  test('a mixed batch dispatches attributed ops and refuses the unattributed one alongside it', async () => {
    const bare = {
      clientOpId: 'c-mixed-bare', opType: 'create_order', ref: 'A-11', deviceId: 'dev-1',
      clientTs: new Date().toISOString(),
      payload: { orderType: 'counter', items: [{ menuItemId: String(menuItem._id), quantity: 1, price: 20 }] },
    };
    const r = res();
    await hubReplay(req([op('c-mixed-ok', 'A-10'), bare]), r, () => {});
    assert.equal(r._code, 200);
    const byId = Object.fromEntries(r.body.results.map((x) => [x.clientOpId, x]));
    assert.equal(byId['c-mixed-ok'].status, 'applied');
    assert.equal(byId['c-mixed-bare'].status, 'error');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });

  // --- Fix round: IMPORTANT 3 — the agent token must not confer identity ---
  //
  // The only credential on this endpoint is the agent token: plaintext in the
  // counter PC's config file, and the same token every store already uses for
  // printing. Until this endpoint existed, holding it could only make a printer
  // print. These tests are the line between that and "holding it lets you be
  // whoever you say you are".

  /** A line with a price the caller typed — the open-item gate's whole subject. */
  const openItemPayload = {
    orderType: 'counter', paymentMethod: 'cash',
    items: [{ isOpenItem: true, name: 'Misc', price: 5000, quantity: 1 }],
  };

  test('an op claiming staffRole owner with a staffId from ANOTHER restaurant is refused outright', async () => {
    const other = await Restaurant.create({
      name: 'Someone Else', slug: 'other-' + Date.now(), orderType: 'delivery',
      owner: { name: 'X', email: 'x@x.com', phone: '0000000001', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
    });
    const foreign = await Staff.create({
      restaurantId: other._id, name: 'Not Ours', phone: '9990000002', passwordHash: 'h', role: 'manager',
    });
    const r = res();
    await hubReplay(req([{
      ...op('c-escalate', 'A-20'), staffId: String(foreign._id), staffRole: 'owner', payload: openItemPayload,
    }]), r, () => {});
    assert.equal(r._code, 200);
    assert.equal(r.body.results[0].status, 'error', 'an unresolvable actor must be refused, never applied');
    assert.match(r.body.results[0].error, /roster/i);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
    assert.equal(await Order.countDocuments({ restaurantId: other._id }), 0);
  });

  test('a staffId that resolves to nothing at all is refused, not crashed on', async () => {
    // The review's own proof-of-concept payload, verbatim: `staffId: "anything"`.
    // Not a castable ObjectId, so this also pins the guard that stops the roster
    // lookup throwing a CastError and 500ing the whole batch.
    const r = res();
    await hubReplay(req([{
      ...op('c-junk', 'A-21'), staffId: 'anything', staffRole: 'owner', payload: openItemPayload,
    }]), r, () => {});
    assert.equal(r._code, 200);
    assert.equal(r.body.results[0].status, 'error');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  test('an honest op applies with the role the DATABASE says, not the one the payload claims', async () => {
    const cashier = await Staff.create({
      restaurantId: restaurant._id, name: 'Asha', phone: '9990000003', passwordHash: 'h', role: 'cashier',
    });
    const r = res();
    await hubReplay(req([{
      ...op('c-honest', 'A-22'), staffId: String(cashier._id), staffRole: 'owner',
    }]), r, () => {});
    assert.equal(r.body.results[0].status, 'applied', 'a real roster member must still be able to punch');
    const audit = await OfflineOpAudit.findOne({ restaurantId: restaurant._id, clientOpId: 'c-honest' }).lean();
    assert.equal(audit.staffRole, 'cashier', 'the role must come from the Staff row, not from op.staffRole');
    assert.equal(audit.staffId, String(cashier._id));
  });

  test("a payload claiming 'owner' cannot walk an open item past the price gate", async () => {
    // The escalation the review proved: order.controller.js's open-item gate
    // admits owner/manager by default, so a cashier's op that CLAIMS owner must
    // still be refused by that gate once the role comes from the database.
    const cashier = await Staff.create({
      restaurantId: restaurant._id, name: 'Asha', phone: '9990000004', passwordHash: 'h', role: 'cashier',
    });
    const r = res();
    await hubReplay(req([{
      ...op('c-openitem', 'A-23'), staffId: String(cashier._id), staffRole: 'owner', payload: openItemPayload,
    }]), r, () => {});
    assert.notEqual(r.body.results[0].status, 'applied');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  test('a deactivated staff member cannot punch through the hub replay', async () => {
    const gone = await Staff.create({
      restaurantId: restaurant._id, name: 'Left Last Month', phone: '9990000005', passwordHash: 'h',
      role: 'cashier', isActive: false,
    });
    const r = res();
    await hubReplay(req([{ ...op('c-gone', 'A-24'), staffId: String(gone._id), staffRole: 'cashier' }]), r, () => {});
    assert.equal(r.body.results[0].status, 'error');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  test('a staff member on a CustomRole preset is refused, exactly as the hub itself refuses them', async () => {
    // requireWriteRole (print-agent-desktop/src/hub/api.js) refuses a preset
    // because the preset's permissions are not in the snapshot. The cloud refuses
    // it for the mirror-image reason: the actor it would build carries `role:
    // 'manager'` and no permissions, so a restricted person would be dispatched
    // as an unrestricted one.
    const preset = await Staff.create({
      restaurantId: restaurant._id, name: 'Restricted', phone: '9990000006', passwordHash: 'h',
      role: 'manager', customRoleId: new mongoose.Types.ObjectId(),
    });
    const r = res();
    await hubReplay(req([{ ...op('c-preset', 'A-25'), staffId: String(preset._id), staffRole: 'manager' }]), r, () => {});
    assert.equal(r.body.results[0].status, 'error');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  test('a module-permission restriction the hub cannot evaluate is refused rather than over-granted', async () => {
    const narrowed = await Staff.create({
      restaurantId: restaurant._id, name: 'Narrowed', phone: '9990000007', passwordHash: 'h',
      role: 'manager', permissions: ['orders'],
    });
    const r = res();
    await hubReplay(req([{ ...op('c-perm', 'A-26'), staffId: String(narrowed._id), staffRole: 'manager' }]), r, () => {});
    assert.equal(r.body.results[0].status, 'error');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  test('a role that cannot punch on the hub cannot punch on the replay either', async () => {
    const cook = await Staff.create({
      restaurantId: restaurant._id, name: 'Cook', phone: '9990000008', passwordHash: 'h', role: 'kitchen',
    });
    const r = res();
    await hubReplay(req([{ ...op('c-kitchen', 'A-27'), staffId: String(cook._id), staffRole: 'cashier' }]), r, () => {});
    assert.equal(r.body.results[0].status, 'error');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  // --- Fix round: IMPORTANT 7 — a demoted hub must still be able to deliver ---

  /** Move the role to a second paired agent, `ago` ms in the past. */
  async function demote(ago) {
    await Restaurant.updateOne({ _id: restaurant._id }, {
      $push: { printAgents: { token: 'tok-new-hub', agentId: 'a-2', platform: 'windows', createdAt: new Date() } },
      $set: {
        'hub.agentId': 'a-2',
        'hub.previousAgentId': 'a-1',
        'hub.demotedAt': new Date(Date.now() - ago),
      },
    });
  }

  test('a hub demoted an hour ago can still drain the shift it is holding', async () => {
    await demote(60 * 60 * 1000);
    const r = res();
    await hubReplay(req([op('c-demoted', 'A-40')]), r, () => {});
    assert.equal(r._code, 200, 'the ops on a demoted machine are legitimate — it WAS the hub when they were punched');
    assert.equal(r.body.results[0].status, 'applied');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });

  test('the grace runs out after 24 hours', async () => {
    await demote(25 * 60 * 60 * 1000);
    const r = res();
    await hubReplay(req([op('c-stale', 'A-41')]), r, () => {});
    assert.equal(r._code, 403);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  test('a paired agent that was never the hub gets no grace', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, {
      $set: { 'hub.agentId': 'a-2', 'hub.previousAgentId': 'a-9', 'hub.demotedAt': new Date() },
    });
    const r = res();
    await hubReplay(req([op('c-never', 'A-42')]), r, () => {});
    assert.equal(r._code, 403);
  });

  test('the grace widens which agent may deliver, never what may be delivered', async () => {
    // Every per-op check still applies inside the window — I3's included.
    await demote(60 * 60 * 1000);
    const r = res();
    await hubReplay(req([{
      ...op('c-demoted-escalate', 'A-43'), staffId: 'anything', staffRole: 'owner', payload: openItemPayload,
    }]), r, () => {});
    assert.equal(r._code, 200);
    assert.equal(r.body.results[0].status, 'error');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  test('a demoted hub delivers even with the flag off — the two worst days at once', async () => {
    // The role moved to a new counter PC AND the owner rolled the feature back.
    // Both of the old machine's ways home used to close at once; neither may.
    await demote(60 * 60 * 1000);
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.offlineHub': false } });
    const r = res();
    await hubReplay(req([op('c-demoted-off', 'A-44')]), r, () => {});
    assert.equal(r._code, 200);
    assert.equal(r.body.results[0].status, 'applied');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });

  test('the grace still expires with the flag off — it is a window, not an exemption', async () => {
    await demote(25 * 60 * 60 * 1000);
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.offlineHub': false } });
    const r = res();
    await hubReplay(req([op('c-demoted-off-stale', 'A-48')]), r, () => {});
    assert.equal(r._code, 403);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);
  });

  test('a refused op does not take the honest ops in its batch down with it', async () => {
    const r = res();
    await hubReplay(req([
      op('c-batch-ok', 'A-28'),
      { ...op('c-batch-bad', 'A-29'), staffId: 'anything', staffRole: 'owner' },
    ]), r, () => {});
    const byId = Object.fromEntries(r.body.results.map((x) => [x.clientOpId, x]));
    assert.equal(byId['c-batch-ok'].status, 'applied');
    assert.equal(byId['c-batch-bad'].status, 'error');
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });
});
