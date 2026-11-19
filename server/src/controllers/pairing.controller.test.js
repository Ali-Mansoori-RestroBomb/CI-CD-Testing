import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('pairing.controller — startPairing', () => {
  let mongoServer, Restaurant, PairingSession, startPairing;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PairingSession = (await import('../models/PairingSession.js')).default;
    await PairingSession.syncIndexes();
    ({ startPairing } = await import('./pairing.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    await PairingSession.deleteMany({});
  });

  function mockRes() {
    const res = {
      statusCode: 200,
      _json: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this._json = payload; return this; },
    };
    return res;
  }

  test('creates pending session, returns shortCode + qrPayload', async () => {
    const r = await Restaurant.create({
      name: 'R', slug: 'r-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: 'o@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
    });
    const req = { user: { restaurantId: r._id.toString() }, body: { deviceLabel: 'Counter PC' } };
    const res = mockRes();
    const next = () => assert.fail('next called');

    await startPairing(req, res, next);

    assert.equal(res.statusCode, 200);
    assert.ok(res._json);
    assert.match(res._json.pairingId, /^[0-9a-f]{24}$/, 'pairingId is a Mongo ObjectId hex string');
    assert.match(res._json.shortCode, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
    assert.ok(res._json.qrPayload.includes('"code"'));
    assert.ok(res._json.expiresAt);

    const sessions = await PairingSession.find({ restaurantId: r._id });
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].status, 'pending');
    assert.equal(sessions[0].deviceLabel, 'Counter PC');
  });

  test('returns 404 if restaurantId missing', async () => {
    const req = { user: {}, body: {} };
    const res = mockRes();
    await startPairing(req, res, () => {});
    assert.equal(res.statusCode, 404);
  });
});

describe('pairing.controller — claimPairing', () => {
  let mongoServer, Restaurant, PairingSession, claimPairing;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PairingSession = (await import('../models/PairingSession.js')).default;
    ({ claimPairing } = await import('./pairing.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    await PairingSession.deleteMany({});
  });

  function mockRes() {
    return {
      statusCode: 200,
      _json: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this._json = payload; return this; },
    };
  }

  async function makeRestaurant() {
    return Restaurant.create({
      name: 'R', slug: 'r-' + Date.now(),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
    });
  }

  test('returns token + serverUrl on valid code, marks session claimed, pushes printAgents[] entry', async () => {
    const r = await makeRestaurant();
    const session = await PairingSession.create({
      restaurantId: r._id,
      shortCode: 'F2K9XQ',
      agentToken: 'tok-abc',
      deviceLabel: 'Counter PC',
      expiresAt: new Date(Date.now() + 600_000),
    });
    const req = {
      body: { code: 'f2k-9xq', agentId: 'agent-1', platform: 'android', appVersion: '1.0.0' },
    };
    const res = mockRes();

    await claimPairing(req, res, () => {});

    assert.equal(res.statusCode, 200);
    assert.equal(res._json.token, 'tok-abc');
    assert.ok(res._json.serverUrl);

    const updated = await PairingSession.findById(session._id);
    assert.equal(updated.status, 'claimed');
    assert.equal(updated.claimedByAgentId, 'agent-1');
    assert.equal(updated.claimedByPlatform, 'android');

    const fresh = await Restaurant.findById(r._id);
    assert.equal(fresh.printAgents.length, 1);
    assert.equal(fresh.printAgents[0].token, 'tok-abc');
    assert.equal(fresh.printAgents[0].agentId, 'agent-1');
    assert.equal(fresh.printAgents[0].platform, 'android');
    assert.equal(fresh.printAgents[0].deviceLabel, 'Counter PC');
  });

  test('returns 404 on invalid code', async () => {
    const req = { body: { code: 'NOTREAL', agentId: 'a', platform: 'android', appVersion: '1.0' } };
    const res = mockRes();
    await claimPairing(req, res, () => {});
    assert.equal(res.statusCode, 404);
  });

  test('returns 404 on expired code', async () => {
    const r = await makeRestaurant();
    await PairingSession.collection.insertOne({
      restaurantId: r._id,
      shortCode: 'EXPIR1',
      agentToken: 'tok',
      status: 'pending',
      expiresAt: new Date(Date.now() - 1000),
      createdAt: new Date(Date.now() - 700_000),
    });
    const req = { body: { code: 'EXPIR1', agentId: 'a', platform: 'android', appVersion: '1.0' } };
    const res = mockRes();
    await claimPairing(req, res, () => {});
    assert.equal(res.statusCode, 404);
  });

  test('returns 409 if already claimed', async () => {
    const r = await makeRestaurant();
    await PairingSession.create({
      restaurantId: r._id,
      shortCode: 'CLAIM1',
      agentToken: 'tok-1',
      status: 'claimed',
      claimedByAgentId: 'agent-prev',
      claimedAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
    });
    const req = { body: { code: 'CLAIM1', agentId: 'agent-new', platform: 'android', appVersion: '1.0' } };
    const res = mockRes();
    await claimPairing(req, res, () => {});
    assert.equal(res.statusCode, 409);
  });

  test('idempotent on same agentId: returns same token without duplicating array entry', async () => {
    const r = await makeRestaurant();
    await PairingSession.create({
      restaurantId: r._id,
      shortCode: 'IDEMP1',
      agentToken: 'tok-idem',
      expiresAt: new Date(Date.now() + 600_000),
    });
    const body = { code: 'IDEMP1', agentId: 'agent-same', platform: 'android', appVersion: '1.0' };

    await claimPairing({ body }, mockRes(), () => {});
    // Second call: session is now 'claimed' by 'agent-same'. Should return same token.
    const res2 = mockRes();
    await claimPairing({ body }, res2, () => {});

    assert.equal(res2.statusCode, 200);
    assert.equal(res2._json.token, 'tok-idem');

    const fresh = await Restaurant.findById(r._id);
    assert.equal(fresh.printAgents.length, 1, 'array entry should not be duplicated');
    assert.equal(fresh.printAgents[0].agentId, 'agent-same', 'the slot belongs to the same agent');
  });

  test('concurrent claims with different agentIds: exactly one wins (no double-push)', async () => {
    const r = await makeRestaurant();
    await PairingSession.create({
      restaurantId: r._id,
      shortCode: 'RACE01',
      agentToken: 'tok-race',
      expiresAt: new Date(Date.now() + 600_000),
    });

    const bodyA = { code: 'RACE01', agentId: 'agent-A', platform: 'windows', appVersion: '1.0' };
    const bodyB = { code: 'RACE01', agentId: 'agent-B', platform: 'android', appVersion: '1.0' };

    // Fire both in parallel.
    const [resA, resB] = await Promise.all([
      (async () => { const res = mockRes(); await claimPairing({ body: bodyA }, res, () => {}); return res; })(),
      (async () => { const res = mockRes(); await claimPairing({ body: bodyB }, res, () => {}); return res; })(),
    ]);

    // Exactly one is 200, the other is 409.
    const codes = [resA.statusCode, resB.statusCode].sort();
    assert.deepEqual(codes, [200, 409], 'exactly one wins; the other 409s');

    const fresh = await Restaurant.findById(r._id);
    assert.equal(fresh.printAgents.length, 1, 'race: only one printAgents[] entry pushed');
  });
});

describe('pairing.controller — getAgentVersion', () => {
  let getAgentVersion;

  before(async () => {
    ({ getAgentVersion } = await import('./pairing.controller.js'));
  });

  function mockRes() {
    return {
      statusCode: 200,
      _json: null,
      status(c) { this.statusCode = c; return this; },
      json(p) { this._json = p; return this; },
    };
  }

  test('returns windows + android + kds version info', async () => {
    process.env.PRINT_AGENT_WINDOWS_VERSION = '2.0.1';
    process.env.PRINT_AGENT_WINDOWS_URL = 'https://cdn.example.com/exe';
    process.env.PRINT_AGENT_ANDROID_VERSION = '1.0.0';
    process.env.PRINT_AGENT_ANDROID_URL = 'https://cdn.example.com/apk';
    process.env.PRINT_AGENT_KDS_VERSION = '1.2.0';
    process.env.PRINT_AGENT_KDS_URL = 'https://cdn.example.com/kds-apk';

    const res = mockRes();
    await getAgentVersion({}, res, () => {});

    assert.equal(res.statusCode, 200);
    assert.equal(res._json.windows.latest, '2.0.1');
    assert.equal(res._json.windows.url, 'https://cdn.example.com/exe');
    assert.equal(res._json.android.latest, '1.0.0');
    assert.equal(res._json.android.url, 'https://cdn.example.com/apk');
    assert.equal(res._json.kds.latest, '1.2.0');
    assert.equal(res._json.kds.url, 'https://cdn.example.com/kds-apk');
  });

  /**
   * The TV ships before anyone sets the env vars. `UpdateChecker` treats a blank
   * url as "no update info", so the default must be a shape it can parse and
   * reject — not a missing key, which would read the same as an old server and
   * hide a real update channel behind an ambiguous null.
   */
  test('kds defaults to 0.0.0/null when the env vars are unset', async () => {
    delete process.env.PRINT_AGENT_KDS_VERSION;
    delete process.env.PRINT_AGENT_KDS_URL;

    const res = mockRes();
    await getAgentVersion({}, res, () => {});

    assert.equal(res._json.kds.latest, '0.0.0');
    assert.equal(res._json.kds.url, null);
  });

  /**
   * The Android POS shell (print-agent-android/pos-shell) is a fourth device kind on
   * this one route. Its UpdateChecker reads `posShell` and nothing else: reading
   * `android` would offer a till the print agent's APK, a different applicationId that
   * Android installs ALONGSIDE — leaving the till permanently out of date behind an
   * update button that appears to work.
   */
  test('returns posShell version info for the Android POS shell', async () => {
    process.env.PRINT_AGENT_POS_SHELL_VERSION = '1.2.0';
    process.env.PRINT_AGENT_POS_SHELL_URL = 'https://cdn.example.com/pos-shell.apk';

    const res = mockRes();
    await getAgentVersion({}, res, () => {});

    assert.equal(res._json.posShell.latest, '1.2.0');
    assert.equal(res._json.posShell.url, 'https://cdn.example.com/pos-shell.apk');
  });

  test('posShell defaults to 0.0.0/null when the env vars are unset', async () => {
    delete process.env.PRINT_AGENT_POS_SHELL_VERSION;
    delete process.env.PRINT_AGENT_POS_SHELL_URL;

    const res = mockRes();
    await getAgentVersion({}, res, () => {});

    assert.equal(res._json.posShell.latest, '0.0.0');
    assert.equal(res._json.posShell.url, null);
  });
  // The staff attendance app (print-agent-android/staff-app) is a fifth device kind on
  // this route. Its UpdateChecker reads `staffApp` and nothing else.
  test('returns staffApp version info for the Android staff app', async () => {
    process.env.PRINT_AGENT_STAFF_APP_VERSION = '1.3.0';
    process.env.PRINT_AGENT_STAFF_APP_URL = 'https://cdn.example.com/staff-app.apk';

    const res = mockRes();
    await getAgentVersion({}, res, () => {});

    assert.equal(res._json.staffApp.latest, '1.3.0');
    assert.equal(res._json.staffApp.url, 'https://cdn.example.com/staff-app.apk');
  });

  test('staffApp defaults to 0.0.0/null when the env vars are unset', async () => {
    delete process.env.PRINT_AGENT_STAFF_APP_VERSION;
    delete process.env.PRINT_AGENT_STAFF_APP_URL;

    const res = mockRes();
    await getAgentVersion({}, res, () => {});

    assert.equal(res._json.staffApp.latest, '0.0.0');
    assert.equal(res._json.staffApp.url, null);
  });

  test('returns chotu version info for the voice app (#164)', async () => {
    process.env.CHOTU_ANDROID_VERSION = '0.2.0';
    process.env.CHOTU_ANDROID_URL = 'https://cdn.example.com/chotu.apk';

    const res = mockRes();
    await getAgentVersion({}, res, () => {});

    assert.equal(res._json.chotu.latest, '0.2.0');
    assert.equal(res._json.chotu.url, 'https://cdn.example.com/chotu.apk');
  });

  test('chotu defaults to 0.0.0/null when the env vars are unset', async () => {
    delete process.env.CHOTU_ANDROID_VERSION;
    delete process.env.CHOTU_ANDROID_URL;

    const res = mockRes();
    await getAgentVersion({}, res, () => {});

    assert.equal(res._json.chotu.latest, '0.0.0');
    assert.equal(res._json.chotu.url, null);
  });

  // com.restrobomb.chotu is its own applicationId, so a key of its own is not
  // tidiness: offering Chotu the print agent's APK would install a second app
  // beside it and the phone would never update.
  test('chotu is its own key, never shared with android or posShell', async () => {
    process.env.CHOTU_ANDROID_VERSION = '0.2.0';
    process.env.PRINT_AGENT_ANDROID_VERSION = '1.0.0';
    process.env.PRINT_AGENT_POS_SHELL_VERSION = '1.2.0';

    const res = mockRes();
    await getAgentVersion({}, res, () => {});

    assert.equal(res._json.chotu.latest, '0.2.0');
    assert.equal(res._json.android.latest, '1.0.0');
    assert.equal(res._json.posShell.latest, '1.2.0');
  });

});
