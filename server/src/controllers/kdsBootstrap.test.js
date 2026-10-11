import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/**
 * GET /api/v1/kds/bootstrap — the ONLY restaurant read a kitchen screen may make.
 *
 * `/restaurants/me` returns the whole document: plan tier, integration tokens,
 * payment-gateway credentials, every paired print agent and every other screen's
 * token. A TV lifted off a kitchen wall must not be a way into any of that, so it
 * is deliberately NOT in the device allowlist and this narrow route stands in its
 * place.
 *
 * The load-bearing half of this file is the refusal list and the exact-keys
 * assertions, not the happy path: they are what fails when someone widens the
 * projection, or when a field added to the schema later would otherwise ride
 * along for free.
 */
describe('KDS bootstrap', () => {
  let mongod, app, Restaurant, Session, signToken;
  let restaurant, otherRestaurant, deviceToken, otherDeviceToken, ownerToken, kitchenToken;

  /** A real staff session: a signed JWT plus the Session row `authenticate` looks up. */
  async function issueUserToken({ restaurantId, role = 'owner', id }) {
    const jwt = signToken({ id: String(id), role, restaurantId: String(restaurantId), email: 'o@x.com' });
    await Session.create({
      userId: id,
      userModel: 'Restaurant',
      restaurantId,
      tokenHash: crypto.createHash('sha256').update(jwt).digest('hex'),
    });
    return jwt;
  }

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Session = (await import('../models/Session.js')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    app = (await import('../app.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Session.deleteMany({})]);
    deviceToken = 'kds-token-1';
    otherDeviceToken = 'kds-token-2';
    restaurant = await Restaurant.create({
      name: 'Test Kitchen',
      slug: 'kds-boot-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      segment: 'cafe',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'hunter2-hash' },
      // Everything below is what must NOT come back. Real values, not empty
      // objects — an assertion that a field is absent proves nothing if the field
      // was never populated in the first place.
      plan: { tier: 'growth', isActive: true },
      integrations: { dyno: { enabled: true, tokenSecret: 'dyno-secret-do-not-leak' } },
      paymentConfig: {
        activeGateway: 'razorpay',
        razorpay: { keyId: 'rzp_live_leak', keySecretEncrypted: 'enc:leak', webhookSecret: 'wh-leak', webhookSecretEncrypted: 'enc:wh-leak' },
        upiId: 'owner@upi',
      },
      printAgents: [{ token: 'print-agent-token-leak', agentId: 'pa-1', platform: 'windows' }],
      kdsDevices: [
        { token: deviceToken, deviceId: 'tv-1', deviceLabel: 'Pass', platform: 'android_tv' },
        { token: 'kds-token-sibling', deviceId: 'tv-3', platform: 'android_tv' },
      ],
      flags: { tvKds: true, spotMapOrdering: true },
      settings: {
        kitchen: {
          mode: 'kds',
          railModeEnabled: true,
          cafeMode: false,
          autoFireBufferMinutes: 7,
          stations: [
            { name: 'Grill', courseOrders: [1, 2], chefCount: 3, printerKey: 'kot-grill' },
          ],
        },
      },
    });
    otherRestaurant = await Restaurant.create({
      name: 'Other Diner',
      slug: 'kds-boot-b-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O2', email: `o2${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      kdsDevices: [{ token: otherDeviceToken, deviceId: 'tv-2', platform: 'android_tv' }],
    });
    ownerToken = await issueUserToken({ restaurantId: restaurant._id, id: restaurant._id });
    kitchenToken = await issueUserToken({ restaurantId: restaurant._id, id: restaurant._id, role: 'kitchen' });
  });

  const get = (token) => {
    const r = request(app).get('/api/v1/kds/bootstrap');
    return token ? r.set('Authorization', `Bearer ${token}`) : r;
  };

  // ───────────────────────────────────────────────────────────── what it returns

  test('a paired screen gets only what the board reads', async () => {
    const res = await get(deviceToken);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.name, 'Test Kitchen');
    assert.equal(res.body._id, String(restaurant._id));
    assert.equal(res.body.segment, 'cafe');

    for (const secret of [
      'plan', 'integrations', 'printAgents', 'kdsDevices', 'paymentGateway', 'paymentConfig',
      'owner', 'slug', 'tables', 'lastInvoiceNumber', '__v',
    ]) {
      assert.equal(res.body[secret], undefined, `${secret} must not reach a screen`);
    }
    // `flags` is no longer entirely absent: the board needs `unifiedKds` to pick
    // which of the four boards it renders. Everything else on flags is still
    // withheld — only this one key is named in BOARD_FIELDS.
    assert.deepEqual(Object.keys(res.body.flags), ['unifiedKds']);
    assert.equal(res.body.settings.paymentGateway, undefined, 'settings.paymentGateway must not reach a screen');
  });

  /**
   * The exact key list, not just "the secrets I thought of". This is the assertion
   * that fails when someone widens the projection or swaps it for a delete-list —
   * a delete-list silently passes anything added to the schema afterwards.
   */
  test('the response carries EXACTLY the board\'s fields and no others', async () => {
    const res = await get(deviceToken);
    assert.equal(res.status, 200);
    // `device` describes the CALLER, not the outlet — which board this screen was
    // told to render. It sits beside the projection precisely so that widening it
    // cannot widen what a screen learns about the restaurant.
    assert.deepEqual(Object.keys(res.body).sort(), ['_id', 'device', 'flags', 'name', 'segment', 'settings']);
    assert.deepEqual(Object.keys(res.body.flags), ['unifiedKds']);
    assert.deepEqual(Object.keys(res.body.device), ['screen']);
    assert.deepEqual(Object.keys(res.body.settings), ['kitchen']);
    assert.deepEqual(
      Object.keys(res.body.settings.kitchen).sort(),
      ['autoFireBufferMinutes', 'cafeMode', 'kds', 'mode', 'railModeEnabled', 'stations'],
    );
  });

  test('a screen is told which board it renders', async () => {
    const res = await get(deviceToken);
    assert.equal(res.body.device.screen, 'kitchen');
  });

  test('a screen paired before the field existed is a kitchen board', async () => {
    // Every device row on prod today has no `screen`. Defaulting anywhere other
    // than "kitchen" would silently turn live kitchen screens into pickup boards.
    await Restaurant.updateOne(
      { _id: restaurant._id },
      { $unset: { 'kdsDevices.$[].screen': '' } },
    );
    const res = await get(deviceToken);
    assert.equal(res.body.device.screen, 'kitchen');
  });

  test('a pickup screen is told so', async () => {
    await Restaurant.updateOne(
      { _id: restaurant._id },
      { $set: { 'kdsDevices.$[].screen': 'pickup' } },
    );
    const res = await get(deviceToken);
    assert.equal(res.body.device.screen, 'pickup');
  });

  test('the board gets each station\'s name, courses and chef count — not its printer', async () => {
    const res = await get(deviceToken);
    assert.equal(res.status, 200);
    const [station] = res.body.settings.kitchen.stations;
    assert.equal(station.name, 'Grill');
    assert.deepEqual(station.courseOrders, [1, 2]);
    assert.equal(station.chefCount, 3);
    assert.equal(station.printerKey, undefined, 'a screen has no printer to route to');
  });

  test('an outlet on printed tickets tells the screen so, instead of the screen guessing', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'settings.kitchen.mode': 'kot_only' } });
    const res = await get(deviceToken);
    assert.equal(res.status, 200);
    assert.equal(res.body.settings.kitchen.mode, 'kot_only');
  });

  test('a screen paired to one outlet reads that outlet, never the other', async () => {
    const res = await get(otherDeviceToken);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body._id, String(otherRestaurant._id));
    assert.equal(res.body.name, 'Other Diner');
  });

  // ────────────────────────────────────────────────────────────── who is refused

  test('a staff JWT is refused — this route is for devices', async () => {
    const res = await get(ownerToken);
    assert.equal(res.status, 401, JSON.stringify(res.body));
  });

  test('a kitchen-role JWT is refused too — the role is not the point, the device is', async () => {
    const res = await get(kitchenToken);
    assert.equal(res.status, 401, JSON.stringify(res.body));
  });

  test('no credential at all is refused', async () => {
    const res = await get(null);
    assert.equal(res.status, 401, JSON.stringify(res.body));
  });

  test('a made-up token is refused', async () => {
    const res = await get('not-a-real-token');
    assert.equal(res.status, 401, JSON.stringify(res.body));
  });

  /**
   * `printAgents[]` and `kdsDevices[]` live on the same document and both hold
   * long-lived device tokens; `allowKdsDevice` matches only the second. A printer
   * bridge on the counter PC is not a screen, and its token must not read one.
   */
  test('a print agent\'s token is not a screen\'s token', async () => {
    const res = await get('print-agent-token-leak');
    assert.equal(res.status, 401, JSON.stringify(res.body));
  });

  /**
   * Revocation is the only control a device token has — there is no expiry — so it
   * has to bite on the next request, not on the next restart.
   */
  test('a revoked screen is refused immediately', async () => {
    await Restaurant.updateOne(
      { _id: restaurant._id },
      { $pull: { kdsDevices: { token: deviceToken } } },
    );
    const res = await get(deviceToken);
    assert.equal(res.status, 401, JSON.stringify(res.body));
  });

  test('the refusal is the documented error shape, not an HTML page', async () => {
    const res = await get(ownerToken);
    assert.equal(res.status, 401);
    assert.equal(typeof res.body.error, 'string');
  });

  // ───────────────────────────────────────── the boundary this route exists for

  /**
   * If this ever passes for a device token, the whole point of the route is gone.
   */
  test('/restaurants/me stays shut to a screen', async () => {
    const res = await request(app)
      .get('/api/v1/restaurants/me')
      .set('Authorization', `Bearer ${deviceToken}`);
    assert.equal(res.status, 401, `a screen must not be able to read the whole restaurant — got ${res.status}`);
  });
});
