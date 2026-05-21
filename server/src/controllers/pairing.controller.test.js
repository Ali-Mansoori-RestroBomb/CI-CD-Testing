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
