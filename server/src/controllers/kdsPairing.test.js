import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import crypto from 'crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('KDS pairing', () => {
  let mongod, app, Restaurant, PairingSession, startKdsPairing, restaurant;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PairingSession = (await import('../models/PairingSession.js')).default;
    let claimKdsPairing, claimPairing;
    ({ startKdsPairing, claimKdsPairing, claimPairing } = await import('./pairing.controller.js'));
    app = express();
    app.use(express.json());
    app.post('/start', (req, _res, next) => { req.user = { restaurantId: String(restaurant._id), role: 'owner' }; next(); }, startKdsPairing);
    app.post('/claim', claimKdsPairing);
    // Mounted separately so a test can attempt to hijack a KDS session through the
    // UNTOUCHED print-agent claim endpoint — see "a KDS pairing code cannot be hijacked...".
    app.post('/claim-agent', claimPairing);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), PairingSession.deleteMany({})]);
    // flags.tvKds: true — this whole describe block is exercising pairing
    // mechanics that predate the flag gate; the gate itself is tested below,
    // against a restaurant that does NOT carry the flag.
    restaurant = await Restaurant.create({
      name: 'KDS Cafe', slug: 'kds-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      flags: { tvKds: true },
    });
  });

  // ─────────────────────────────────────────────── flags.tvKds gate (start only)

  /**
   * House rule: a new feature ships OFF everywhere and is switched on per
   * store via set-store-flag.js. The UI gate keeps an owner from finding the
   * button, but the endpoint has to refuse on its own — otherwise the
   * feature is reachable by anyone who knows the URL regardless of the flag.
   * Claim and revoke are deliberately NOT gated: a screen paired before the
   * flag was turned off must still be revocable.
   */
  test('start refuses when flags.tvKds is off — the default for every store', async () => {
    const offRestaurant = await Restaurant.create({
      name: 'No Flag Cafe', slug: 'kds-noflag-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      // flags.tvKds intentionally absent — the schema default (false) is the case that matters.
    });
    const offApp = express();
    offApp.use(express.json());
    offApp.post('/start', (req, _res, next) => { req.user = { restaurantId: String(offRestaurant._id), role: 'owner' }; next(); }, startKdsPairing);

    const res = await request(offApp).post('/start').send({ deviceLabel: 'Kitchen TV' });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.match(res.body.error, /not enabled/i);

    const count = await PairingSession.countDocuments({ restaurantId: offRestaurant._id });
    assert.equal(count, 0, 'no pairing session must be created while the flag is off');
  });

  test('start refuses when flags.tvKds is explicitly false, same as absent', async () => {
    const offRestaurant = await Restaurant.create({
      name: 'Explicit Off Cafe', slug: 'kds-explicitoff-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      flags: { tvKds: false },
    });
    const offApp = express();
    offApp.use(express.json());
    offApp.post('/start', (req, _res, next) => { req.user = { restaurantId: String(offRestaurant._id), role: 'owner' }; next(); }, startKdsPairing);

    const res = await request(offApp).post('/start').send({});
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });

  test('start issues a 6-character code marked as a kitchen screen', async () => {
    const res = await request(app).post('/start').send({ deviceLabel: 'Kitchen TV' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.match(res.body.shortCode.replace('-', ''), /^[0-9A-Z]{6}$/);
    const s = await PairingSession.findById(res.body.pairingId).lean();
    assert.equal(s.deviceKind, 'kds');
  });

  test('claim mints a token and stores the screen, not a print agent', async () => {
    const started = await request(app).post('/start').send({ deviceLabel: 'Kitchen TV' });
    const res = await request(app).post('/claim')
      .send({ code: started.body.shortCode, deviceId: 'tv-1', platform: 'android_tv', appVersion: '1.0.0' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(res.body.token, 'a device token is returned');

    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.kdsDevices.length, 1);
    assert.equal(r.kdsDevices[0].token, res.body.token);
    assert.equal(r.kdsDevices[0].deviceLabel, 'Kitchen TV');
    assert.equal((r.printAgents || []).length, 0, 'a screen must never land in printAgents');
  });

  /**
   * The TV has to be able to build an allowlisted URL of its own — every route a
   * screen may call is `/restaurants/:restaurantId/...`, and pairing is the one
   * moment it can learn which outlet it belongs to. Without this it can neither
   * detect its own revocation nor read anything at all.
   */
  test('claim tells the screen which outlet it now belongs to', async () => {
    const started = await request(app).post('/start').send({ deviceLabel: 'Kitchen TV' });
    const res = await request(app).post('/claim')
      .send({ code: started.body.shortCode, deviceId: 'tv-1', platform: 'android_tv' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.restaurantId, String(restaurant._id));
  });

  test('the idempotent re-claim carries the restaurant id too', async () => {
    const started = await request(app).post('/start').send({});
    const body = { code: started.body.shortCode, deviceId: 'tv-1', platform: 'android_tv' };
    await request(app).post('/claim').send(body);
    const second = await request(app).post('/claim').send(body);
    assert.equal(second.status, 200, JSON.stringify(second.body));
    assert.equal(second.body.restaurantId, String(restaurant._id),
      'a TV that missed our first response must still learn its outlet on the retry');
  });

  test('a print-agent code cannot be claimed as a screen', async () => {
    const s = await PairingSession.create({
      restaurantId: restaurant._id, shortCode: 'PRNT23', agentToken: 't',
      deviceKind: 'print_agent', expiresAt: new Date(Date.now() + 60000),
    });
    const res = await request(app).post('/claim')
      .send({ code: s.shortCode, deviceId: 'tv-1', platform: 'android_tv' });
    assert.equal(res.status, 404, 'wrong device kind must not pair');
  });

  test('a KDS pairing code cannot be hijacked through the print-agent claim endpoint', async () => {
    const started = await request(app).post('/start').send({ deviceLabel: 'Kitchen TV' });

    // An attacker (or a misconfigured print agent) tries to claim the in-progress
    // KDS code through claimPairing — the untouched print-agent endpoint.
    const hijack = await request(app).post('/claim-agent')
      .send({ code: started.body.shortCode, agentId: 'sneaky-agent', platform: 'windows', appVersion: '1.0' });
    assert.equal(hijack.status, 404, 'the print-agent endpoint must not be able to claim a KDS session');

    // The session must still be pending, unclaimed by the print agent — so the real
    // TV's own claim afterwards still succeeds instead of getting "not valid" for a
    // code that was silently stolen out from under it.
    const kdsClaim = await request(app).post('/claim')
      .send({ code: started.body.shortCode, deviceId: 'tv-1', platform: 'android_tv' });
    assert.equal(kdsClaim.status, 200, 'the legitimate TV claim must still succeed after the hijack attempt');
    assert.ok(kdsClaim.body.token);

    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal((r.printAgents || []).length, 0, 'the hijack must not have created a printAgents[] entry');
    assert.equal(r.kdsDevices.length, 1, 'exactly one legitimate kdsDevices[] entry, owned by the real TV');
    assert.equal(r.kdsDevices[0].deviceId, 'tv-1');
  });

  test('a second claim with the same deviceId is idempotent, not a duplicate', async () => {
    const started = await request(app).post('/start').send({});
    const body = { code: started.body.shortCode, deviceId: 'tv-1', platform: 'android_tv' };
    const first = await request(app).post('/claim').send(body);
    const second = await request(app).post('/claim').send(body);
    assert.equal(second.status, 200);
    assert.equal(second.body.token, first.body.token);
    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.kdsDevices.length, 1, 'one device, not two');
  });

  test('re-pairing the same TV replaces its old row instead of adding a second', async () => {
    // A TV keeps its deviceId across an unpair; the owner may never have revoked the
    // old row. Another screen's row must survive untouched.
    await Restaurant.updateOne({ _id: restaurant._id }, {
      $push: { kdsDevices: { $each: [
        { token: 'old-tok', deviceId: 'tv-1', platform: 'android_tv', deviceLabel: 'Old' },
        { token: 'other-tok', deviceId: 'tv-2', platform: 'android_tv' },
      ] } },
    });
    const started = await request(app).post('/start').send({ deviceLabel: 'Kitchen TV' });
    const res = await request(app).post('/claim')
      .send({ code: started.body.shortCode, deviceId: 'tv-1', platform: 'android_tv', appVersion: '1.1.0' });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    const r = await Restaurant.findById(restaurant._id).lean();
    const tv1 = r.kdsDevices.filter((d) => d.deviceId === 'tv-1');
    assert.equal(tv1.length, 1, 'one row per deviceId');
    assert.equal(tv1[0].token, res.body.token, 'the new token replaced the old one');
    assert.equal(tv1[0].deviceLabel, 'Kitchen TV');
    assert.equal(tv1[0].version, '1.1.0');
    assert.equal(tv1[0].screen, 'kitchen');
    assert.ok(r.kdsDevices.some((d) => d.token === 'other-tok'), 'a different screen is untouched');
    assert.equal(r.kdsDevices.some((d) => d.token === 'old-tok'), false);

    // The idempotent retry still answers with the same token and adds nothing.
    const again = await request(app).post('/claim')
      .send({ code: started.body.shortCode, deviceId: 'tv-1', platform: 'android_tv' });
    assert.equal(again.body.token, res.body.token);
    assert.equal((await Restaurant.findById(restaurant._id).lean()).kdsDevices.length, 2);
  });

  test('a deviceId shaped like a field path is stored literally', async () => {
    const started = await request(app).post('/start').send({});
    const res = await request(app).post('/claim')
      .send({ code: started.body.shortCode, deviceId: '$name', platform: 'android_tv' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.kdsDevices.length, 1);
    assert.equal(r.kdsDevices[0].deviceId, '$name');
  });

  test('concurrent claims of one code with different deviceIds: exactly one wins, one device is pushed', async () => {
    const started = await request(app).post('/start').send({ deviceLabel: 'Kitchen TV' });
    const bodyA = { code: started.body.shortCode, deviceId: 'tv-A', platform: 'android_tv' };
    const bodyB = { code: started.body.shortCode, deviceId: 'tv-B', platform: 'android_tv' };

    const [resA, resB] = await Promise.all([
      request(app).post('/claim').send(bodyA),
      request(app).post('/claim').send(bodyB),
    ]);

    const statuses = [resA.status, resB.status].sort();
    assert.deepEqual(statuses, [200, 404], 'exactly one claim wins; the loser gets 404 (not already_claimed, since a losing TV should retry pairing fresh)');

    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.kdsDevices.length, 1, 'race: only one kdsDevices[] entry pushed');

    const winner = resA.status === 200 ? resA : resB;
    assert.equal(r.kdsDevices[0].token, winner.body.token);
  });
});

/**
 * Guards the routing decision from fix round 1: the KDS routes live on their OWN
 * routers (restaurantKdsRouter/publicKdsRouter), mounted in app.js at
 * /api/v1/restaurants/me/kds and /api/v1/kds — deliberately not nested under
 * /print-agent. Everything above this point mounts the handlers directly on a bare
 * Express app at literal /start and /claim, which tests handler behavior but can't
 * catch a future app.js mount edit going wrong. This suite imports the REAL app.
 */
describe('KDS pairing — mounted through the real app.js', () => {
  let mongod, app, Restaurant, PairingSession, Session, signToken, restaurant, ownerToken;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'b'.repeat(32);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PairingSession = (await import('../models/PairingSession.js')).default;
    Session = (await import('../models/Session.js')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    app = (await import('../app.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), PairingSession.deleteMany({}), Session.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'KDS Cafe', slug: 'kds-app-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      flags: { tvKds: true },
    });
    ownerToken = signToken({
      id: restaurant._id.toString(),
      restaurantId: restaurant._id.toString(),
      email: restaurant.owner.email,
      role: 'owner',
    });
    const tokenHash = crypto.createHash('sha256').update(ownerToken).digest('hex');
    await Session.create({
      userId: restaurant._id, userModel: 'Restaurant', restaurantId: restaurant._id,
      tokenHash, isRevoked: false,
    });
  });

  test('POST /api/v1/restaurants/me/kds/pair/start is reachable at the documented path (not nested under /print-agent)', async () => {
    const res = await request(app)
      .post('/api/v1/restaurants/me/kds/pair/start')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ deviceLabel: 'Kitchen TV' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.ok(res.body.pairingId);
    assert.match(res.body.shortCode.replace('-', ''), /^[0-9A-Z]{6}$/);

    const s = await PairingSession.findById(res.body.pairingId).lean();
    assert.equal(s.deviceKind, 'kds');

    // The path this used to (wrongly) land on before fix round 1 must be gone.
    const wrongPath = await request(app)
      .post('/api/v1/restaurants/me/print-agent/kds/pair/start')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ deviceLabel: 'Kitchen TV' });
    assert.equal(wrongPath.status, 404, 'the old (wrong) nested-under-print-agent path must not exist');
  });

  test('POST /api/v1/kds/pair/claim is reachable at the documented path and completes a real start->claim round trip', async () => {
    const started = await request(app)
      .post('/api/v1/restaurants/me/kds/pair/start')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ deviceLabel: 'Kitchen TV' });
    assert.equal(started.status, 200, JSON.stringify(started.body));

    const claimed = await request(app)
      .post('/api/v1/kds/pair/claim')
      .send({ code: started.body.shortCode, deviceId: 'tv-real-1', platform: 'android_tv', appVersion: '1.0.0' });
    assert.equal(claimed.status, 200, JSON.stringify(claimed.body));
    assert.ok(claimed.body.token);
    assert.ok(claimed.body.serverUrl);
    assert.equal(claimed.body.restaurantId, String(restaurant._id));

    const r = await Restaurant.findById(restaurant._id).lean();
    assert.equal(r.kdsDevices.length, 1);
    assert.equal(r.kdsDevices[0].token, claimed.body.token);
    assert.equal(r.kdsDevices[0].deviceId, 'tv-real-1');

    // The old (wrong) nested-under-print-agent claim path must not exist either.
    const wrongPath = await request(app)
      .post('/api/v1/print-agent/kds/pair/claim')
      .send({ code: started.body.shortCode, deviceId: 'tv-real-1', platform: 'android_tv' });
    assert.equal(wrongPath.status, 404, 'the old (wrong) nested-under-print-agent claim path must not exist');
  });

  test('POST /api/v1/restaurants/me/kds/pair/start refuses through the real app when flags.tvKds is off', async () => {
    const offRestaurant = await Restaurant.create({
      name: 'No Flag Cafe App', slug: 'kds-app-noflag-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
    });
    const offOwnerToken = signToken({
      id: offRestaurant._id.toString(), restaurantId: offRestaurant._id.toString(),
      email: offRestaurant.owner.email, role: 'owner',
    });
    const tokenHash = crypto.createHash('sha256').update(offOwnerToken).digest('hex');
    await Session.create({
      userId: offRestaurant._id, userModel: 'Restaurant', restaurantId: offRestaurant._id,
      tokenHash, isRevoked: false,
    });

    const res = await request(app)
      .post('/api/v1/restaurants/me/kds/pair/start')
      .set('Authorization', `Bearer ${offOwnerToken}`)
      .send({ deviceLabel: 'Kitchen TV' });
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });

  test('the existing print-agent mount is untouched by the new KDS mounts', async () => {
    // No auth needed to prove the route exists and is wired to the same handler as
    // before — an invalid/expired code still 404s exactly like pairing.controller.test.js
    // already covers in isolation. This just proves app.js still routes there at all.
    const res = await request(app)
      .post('/api/v1/print-agent/pair/claim')
      .send({ code: 'NOTREAL', agentId: 'a', platform: 'android', appVersion: '1.0' });
    assert.equal(res.status, 404);
    assert.equal(res.body.error, 'invalid_or_expired');
  });
});
