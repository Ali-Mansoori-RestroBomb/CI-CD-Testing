import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/**
 * #265 Bug 5: a chef's Chotu mic never reached the server.
 *
 * The app's one global mic (GlobalVoiceMic) posts every utterance to
 * /pos/voice/utterance, whoever is signed in, and the controller behind it was
 * built for a chef — C3 picks the kitchen grammar from the speaker's role. The
 * route guard in front of it still named only the floor roles, so a kitchen
 * login got a 403 on every utterance and Chotu went deaf in the kitchen.
 *
 * An empty body is enough to prove the guard: the controller answers 400
 * "audio required" only AFTER the role, the plan and the tenant check have all
 * let the request through, and it needs no STT key to get there.
 */
describe('POST /restaurants/:rid/pos/voice/utterance — who may speak', () => {
  let mongod, app, Restaurant, Staff, Session, signToken;
  let restaurant;

  async function issueStaffToken(role) {
    const staff = await Staff.create({
      restaurantId: restaurant._id,
      email: `${role}-${Math.random().toString(36).slice(2)}@test.com`,
      passwordHash: 'unused-in-this-test',
      name: role,
      role,
    });
    const jwt = signToken({ id: String(staff._id), role, restaurantId: String(restaurant._id), email: staff.email });
    await Session.create({
      userId: staff._id,
      userModel: 'Staff',
      restaurantId: restaurant._id,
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
    Staff = (await import('../models/Staff.js')).default;
    Session = (await import('../models/Session.js')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    app = (await import('../app.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant, Staff, Session].map((M) => M.deleteMany({})));
    restaurant = await Restaurant.create({
      name: 'Kitchen Voice Cafe',
      slug: 'kv-' + Date.now() + Math.random().toString(36).slice(2, 8),
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true, featureOverrides: { posVoice: true } },
      // Voice's master switch — every voice route requires it (voiceSpine.middleware.js).
      flags: { posVoiceSpine: true },
    });
  });

  const speak = (token, rid = restaurant._id) => request(app)
    .post(`/api/v1/restaurants/${rid}/pos/voice/utterance`)
    .set('Authorization', `Bearer ${token}`)
    .set('Content-Type', 'audio/wav')
    .send(Buffer.alloc(0));

  test('a kitchen login reaches the controller instead of a 403', async () => {
    const res = await speak(await issueStaffToken('kitchen'));
    assert.notEqual(res.status, 403, `kitchen was refused at the gate: ${JSON.stringify(res.body)}`);
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.match(res.body.error, /audio required/);
  });

  test('a captain still reaches it (unchanged)', async () => {
    const res = await speak(await issueStaffToken('captain'));
    assert.equal(res.status, 400, JSON.stringify(res.body));
  });

  test('an accountant is still refused — widening for the kitchen is not widening for everyone', async () => {
    const res = await speak(await issueStaffToken('accountant'));
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });

  test('a kitchen login cannot speak into another restaurant', async () => {
    const token = await issueStaffToken('kitchen');
    const other = new mongoose.Types.ObjectId();
    const res = await speak(token, other);
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });
});
