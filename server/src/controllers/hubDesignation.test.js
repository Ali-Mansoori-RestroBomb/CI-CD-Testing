import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { pickHubUrl } from './hubDesignation.controller.js';

describe('hubDesignation — pickHubUrl', () => {
  const agents = [
    { agentId: 'a-1', lanAddresses: ['192.168.0.10'], connected: true },
    { agentId: 'a-2', lanAddresses: ['192.168.0.20', '10.8.0.2'], connected: true },
  ];

  test('builds the URL from the designated agent', () => {
    assert.equal(pickHubUrl(agents, { agentId: 'a-2', port: 7180 }), 'http://192.168.0.20:7180');
  });

  test('prefers a private 192.168/10/172.16 address over anything else', () => {
    const a = [{ agentId: 'x', lanAddresses: ['100.64.0.1', '192.168.1.5'], connected: true }];
    assert.equal(pickHubUrl(a, { agentId: 'x', port: 7180 }), 'http://192.168.1.5:7180');
  });

  test('a valid but non-private address (e.g. CGNAT/VPN) with no private address available yields no URL', () => {
    // 100.64.0.1 is a strict, well-formed IPv4 address — it just is not in a range a
    // shop tablet on the LAN can reach. The client's isSafeHubUrl (hubSwitch.js)
    // accepts ONLY private ranges, so pickHubUrl must agree and refuse it too, rather
    // than falling back to it as "better than nothing" — a URL the client silently
    // refuses is worse than no URL, because it looks configured and does nothing.
    const a = [{ agentId: 'x', lanAddresses: ['100.64.0.1'], connected: true }];
    assert.equal(pickHubUrl(a, { agentId: 'x', port: 7180 }), null);
  });

  test('no designation means no hub', () => {
    assert.equal(pickHubUrl(agents, null), null);
    assert.equal(pickHubUrl(agents, { agentId: null, port: 7180 }), null);
  });

  test('a designated agent that never reported an address yields no URL', () => {
    assert.equal(pickHubUrl([{ agentId: 'a-3', lanAddresses: [], connected: true }], { agentId: 'a-3', port: 7180 }), null);
  });

  test('a designation pointing at an agent that no longer exists yields no URL', () => {
    assert.equal(pickHubUrl(agents, { agentId: 'gone', port: 7180 }), null);
  });

  test('a string that merely starts with a private prefix is not treated as an address (host-injection guard)', () => {
    // "192.168.1.1@evil.com" is not a strict dotted-quad — a browser parses it as
    // host "evil.com" with "192.168.1.1" as userinfo. It must never survive into hubUrl.
    const a = [{ agentId: 'x', lanAddresses: ['192.168.1.1@evil.com'], connected: true }];
    assert.equal(pickHubUrl(a, { agentId: 'x', port: 7180 }), null);
  });

  test('an unvalidatable address never becomes a URL, even as a last-resort fallback', () => {
    const a = [{ agentId: 'x', lanAddresses: ['not-an-ip'], connected: true }];
    assert.equal(pickHubUrl(a, { agentId: 'x', port: 7180 }), null);
  });
});

describe('hubDesignation — setHub (cross-tenant guard)', () => {
  let mongoServer, Restaurant, getHub, setHub, restaurantA, restaurantB;

  before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
    ({ default: Restaurant } = await import('../models/Restaurant.js'));
    ({ getHub, setHub } = await import('./hubDesignation.controller.js'));
    // Fixture shape copied from server/src/sockets/agentLanAddresses.test.js — Restaurant
    // requires slug and the owner subdoc, and creation fails validation without them.
    restaurantA = await Restaurant.create({
      name: 'Hub Test A', slug: 'hub-a-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'A', email: 'huba@test.com', phone: '0000000001', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      // offlineHub ON for A — the rest of this suite exercises designation mechanics,
      // not the flag gate itself (that has its own describe block below), and B is
      // left at the schema default (off) specifically to cover the gated case.
      flags: { offlineHub: true },
      printAgents: [{ token: 'tok-a', agentId: 'a-1', platform: 'windows', createdAt: new Date() }],
    });
    restaurantB = await Restaurant.create({
      name: 'Hub Test B', slug: 'hub-b-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'B', email: 'hubb@test.com', phone: '0000000002', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      printAgents: [{ token: 'tok-b', agentId: 'b-1', platform: 'windows', createdAt: new Date() }],
    });
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer?.stop();
  });

  function makeRes() {
    const res = { statusCode: 200 };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (payload) => { res.body = payload; return res; };
    return res;
  }

  async function callSetHub(restaurantId, body) {
    const req = { user: { restaurantId: restaurantId.toString() }, body };
    const res = makeRes();
    let nextErr = null;
    await setHub(req, res, (err) => { nextErr = err; });
    if (nextErr) throw nextErr;
    return res;
  }

  test('designating a paired agent succeeds', async () => {
    const res = await callSetHub(restaurantA._id, { agentId: 'a-1', port: 7180 });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.agentId, 'a-1');
    const fresh = await Restaurant.findById(restaurantA._id).lean();
    assert.equal(fresh.hub.agentId, 'a-1');
    assert.equal(fresh.hub.port, 7180);
    assert.ok(fresh.hub.designatedAt);
  });

  test('designating an agentId that belongs to a DIFFERENT restaurant is refused, and does not mutate the caller', async () => {
    const before_ = await Restaurant.findById(restaurantA._id).lean();
    const res = await callSetHub(restaurantA._id, { agentId: 'b-1', port: 7180 });
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error, 'That device is not paired with this restaurant');
    const after_ = await Restaurant.findById(restaurantA._id).lean();
    // Unchanged from before this call — the escalation attempt left no trace.
    assert.deepEqual(after_.hub, before_.hub);
    // And restaurant B, whose agent was named, was never touched either.
    const bFresh = await Restaurant.findById(restaurantB._id).lean();
    assert.equal(bFresh.hub.agentId, null);
  });

  test('clearing the designation with agentId: null succeeds', async () => {
    // Designate first so there is something to clear.
    await callSetHub(restaurantA._id, { agentId: 'a-1', port: 7180 });
    const res = await callSetHub(restaurantA._id, { agentId: null });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.agentId, null);
    assert.equal(res.body.hubUrl, null);
    const fresh = await Restaurant.findById(restaurantA._id).lean();
    assert.equal(fresh.hub.agentId, null);
    assert.equal(fresh.hub.designatedAt, null);
  });

  // --- Fix round: IMPORTANT 7 — a displaced hub is still holding a shift ---

  describe('recording the previous hub', () => {
    /** Its own restaurant: these tests move the role about, and the suite above
     *  shares one fixture across tests in file order. */
    async function twoAgentStore() {
      return Restaurant.create({
        name: 'Hub Move', slug: 'hub-move-' + Date.now() + '-' + Math.random().toString(36).slice(2),
        orderType: 'delivery',
        owner: { name: 'M', email: `m${Date.now()}${Math.random()}@test.com`, phone: '0000000003', passwordHash: 'h' },
        plan: { tier: 'starter', isActive: true },
        flags: { offlineHub: true },
        printAgents: [
          { token: 'tok-m1', agentId: 'm-1', platform: 'windows', createdAt: new Date() },
          { token: 'tok-m2', agentId: 'm-2', platform: 'windows', createdAt: new Date() },
        ],
      });
    }

    test('moving the role records which machine lost it, and when', async () => {
      const r = await twoAgentStore();
      await callSetHub(r._id, { agentId: 'm-1', port: 7180 });
      await callSetHub(r._id, { agentId: 'm-2', port: 7180 });
      const fresh = await Restaurant.findById(r._id).lean();
      assert.equal(fresh.hub.agentId, 'm-2');
      assert.equal(fresh.hub.previousAgentId, 'm-1');
      assert.ok(fresh.hub.demotedAt, 'without this stamp the old machine cannot drain what it holds');
    });

    test('clearing the designation records the demotion too', async () => {
      const r = await twoAgentStore();
      await callSetHub(r._id, { agentId: 'm-1', port: 7180 });
      await callSetHub(r._id, { agentId: null });
      const fresh = await Restaurant.findById(r._id).lean();
      assert.equal(fresh.hub.agentId, null);
      assert.equal(fresh.hub.previousAgentId, 'm-1');
      assert.ok(fresh.hub.demotedAt);
    });

    test('the two-step move (clear, then designate elsewhere) keeps the demotion record', async () => {
      // How an owner actually moves the role from the Settings screen. The second
      // call must not wipe the record written by the first.
      const r = await twoAgentStore();
      await callSetHub(r._id, { agentId: 'm-1', port: 7180 });
      await callSetHub(r._id, { agentId: null });
      const stamped = (await Restaurant.findById(r._id).lean()).hub.demotedAt;
      await callSetHub(r._id, { agentId: 'm-2', port: 7180 });
      const fresh = await Restaurant.findById(r._id).lean();
      assert.equal(fresh.hub.previousAgentId, 'm-1');
      assert.equal(Number(fresh.hub.demotedAt), Number(stamped), 'the demotion is not restamped by a later designation');
    });

    test('re-saving the same agent does not restamp the demotion', async () => {
      const r = await twoAgentStore();
      await callSetHub(r._id, { agentId: 'm-1', port: 7180 });
      await callSetHub(r._id, { agentId: 'm-2', port: 7180 });
      const stamped = (await Restaurant.findById(r._id).lean()).hub.demotedAt;
      await callSetHub(r._id, { agentId: 'm-2', port: 7181 });
      const fresh = await Restaurant.findById(r._id).lean();
      assert.equal(fresh.hub.port, 7181);
      assert.equal(fresh.hub.previousAgentId, 'm-1');
      assert.equal(Number(fresh.hub.demotedAt), Number(stamped));
    });
  });

  describe('flags.offlineHub gate', () => {
    // The offline hub stays off everywhere until switched on per outlet. restaurantB
    // is left at the schema default — flags.offlineHub: false — specifically so it can
    // stand in for a shop that has not had the feature turned on; restaurantA has it
    // on from setup, standing in for a shop that has.

    test('a restaurant without flags.offlineHub cannot designate a hub', async () => {
      const before_ = await Restaurant.findById(restaurantB._id).lean();
      const res = await callSetHub(restaurantB._id, { agentId: 'b-1', port: 7180 });
      assert.equal(res.statusCode, 403);
      assert.equal(res.body.error, 'Offline hub is not enabled for this restaurant');
      const after_ = await Restaurant.findById(restaurantB._id).lean();
      // The refusal left no trace — same as the cross-tenant guard above.
      assert.deepEqual(after_.hub, before_.hub);
    });

    test('a restaurant with flags.offlineHub can designate a hub', async () => {
      const res = await callSetHub(restaurantA._id, { agentId: 'a-1', port: 7180 });
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.agentId, 'a-1');
      const fresh = await Restaurant.findById(restaurantA._id).lean();
      assert.equal(fresh.hub.agentId, 'a-1');
    });

    test('the 403 fires even when clearing (agentId: null) — the flag gates every write, not just designation', async () => {
      const res = await callSetHub(restaurantB._id, { agentId: null });
      assert.equal(res.statusCode, 403);
      assert.equal(res.body.error, 'Offline hub is not enabled for this restaurant');
    });
  });
});

describe("hubDesignation — getHub surfaces the designated hub's snapshot state", () => {
  // The ONE channel by which an owner reading Settings WHILE ONLINE (served by the
  // cloud, not the hub) can tell a synced hub from one that has never been left
  // online long enough — the hub's own /__hub marker is same-origin only when the
  // SPA is served BY the hub, which a cloud session never is (mixed content).
  let mongoServer2, Restaurant2, getHub2;

  before(async () => {
    mongoServer2 = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer2.getUri());
    ({ default: Restaurant2 } = await import('../models/Restaurant.js'));
    ({ getHub: getHub2 } = await import('./hubDesignation.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer2?.stop();
  });

  function makeRes2() {
    const res = { statusCode: 200 };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (payload) => { res.body = payload; return res; };
    return res;
  }

  async function callGetHub(restaurantId) {
    const req = { user: { restaurantId: restaurantId.toString() } };
    const res = makeRes2();
    let nextErr = null;
    await getHub2(req, res, (err) => { nextErr = err; });
    if (nextErr) throw nextErr;
    return res;
  }

  test("returns the designated agent's snapshot version and timestamp", async () => {
    const r = await Restaurant2.create({
      name: 'Snap Hub', slug: 'snap-hub-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'snaphub@test.com', phone: '0000000001', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      flags: { offlineHub: true },
      hub: { agentId: 'a-1', port: 7180 },
      printAgents: [{
        token: 'tok-a', agentId: 'a-1', platform: 'windows', createdAt: new Date(),
        snapshotVersion: 'snap-77', snapshotAt: new Date('2026-09-02T09:00:00.000Z'),
      }],
    });
    const res = await callGetHub(r._id);
    assert.equal(res.body.snapshotVersion, 'snap-77');
    assert.equal(res.body.snapshotAt, '2026-09-02T09:00:00.000Z');
  });

  test('a hub that has never synced reports null/null, not undefined or a stale value', async () => {
    const r = await Restaurant2.create({
      name: 'Never Synced', slug: 'never-synced-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'neversynced@test.com', phone: '0000000002', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      flags: { offlineHub: true },
      hub: { agentId: 'a-2', port: 7180 },
      printAgents: [{ token: 'tok-b', agentId: 'a-2', platform: 'windows', createdAt: new Date() }],
    });
    const res = await callGetHub(r._id);
    assert.equal(res.body.snapshotVersion, null);
    assert.equal(res.body.snapshotAt, null);
  });

  test("a non-designated agent's snapshot never leaks through — only the DESIGNATED hub's", async () => {
    const r = await Restaurant2.create({
      name: 'Wrong Agent', slug: 'wrong-agent-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'wrongagent@test.com', phone: '0000000003', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      flags: { offlineHub: true },
      hub: { agentId: 'a-designated', port: 7180 },
      printAgents: [
        {
          token: 'tok-other', agentId: 'a-other', platform: 'windows', createdAt: new Date(),
          snapshotVersion: 'snap-other', snapshotAt: new Date(),
        },
        { token: 'tok-designated', agentId: 'a-designated', platform: 'windows', createdAt: new Date() },
      ],
    });
    const res = await callGetHub(r._id);
    assert.equal(res.body.snapshotVersion, null, "the designated agent itself has never synced — a-other's snapshot must not leak through");
  });

  /**
   * IMPORTANT #6 — the takings a machine is still holding must be visible.
   *
   * Unlike snapshotVersion, this is read off EVERY paired agent, not just the
   * designated one. The whole point is the machine that USED to be the hub: the
   * owner moved the role, `hub.agentId` now points somewhere else, and the old
   * counter PC is sitting on a shift of undrained orders. Scoping this read to the
   * designated hub would hide exactly the case it exists for.
   */
  test('every device reports what it is holding — including one that is no longer the hub', async () => {
    const r = await Restaurant2.create({
      name: 'Holding Hub', slug: 'holding-hub-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'holdinghub@test.com', phone: '0000000005', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      flags: { offlineHub: true },
      hub: { agentId: 'a-new-hub', port: 7180 },
      printAgents: [
        // The DEMOTED machine: not the designated hub any more, still holding a shift.
        {
          token: 'tok-old', agentId: 'a-old-hub', deviceLabel: 'Counter PC', platform: 'windows',
          createdAt: new Date(), lanAddresses: ['192.168.0.11'], undrainedOps: 12, deadLetteredOps: 1,
        },
        {
          token: 'tok-new', agentId: 'a-new-hub', deviceLabel: 'Back office', platform: 'windows',
          createdAt: new Date(), lanAddresses: ['192.168.0.12'],
        },
      ],
    });
    const res = await callGetHub(r._id);
    const old = res.body.agents.find((a) => a.agentId === 'a-old-hub');
    const current = res.body.agents.find((a) => a.agentId === 'a-new-hub');
    assert.equal(old.undrainedOps, 12, 'the demoted machine is exactly the one an owner has to be told about');
    assert.equal(old.deadLetteredOps, 1);
    assert.equal(current.undrainedOps, 0, 'a device holding nothing reports 0, never undefined');
    assert.equal(current.deadLetteredOps, 0);
  });

  test('nothing observable when flags.offlineHub is off, even if a printAgents entry carries snapshot fields', async () => {
    const r = await Restaurant2.create({
      name: 'Flag Off', slug: 'flag-off-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'flagoff@test.com', phone: '0000000004', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      hub: { agentId: 'a-1', port: 7180 },
      printAgents: [{
        token: 'tok-off', agentId: 'a-1', platform: 'windows', createdAt: new Date(),
        snapshotVersion: 'snap-should-not-show', snapshotAt: new Date(),
      }],
    });
    const res = await callGetHub(r._id);
    assert.equal(res.body.enabled, false);
    assert.equal(res.body.snapshotVersion, null);
    assert.equal(res.body.snapshotAt, null);
  });
});
