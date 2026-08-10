import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('KDS pairing', () => {
  let mongod, app, Restaurant, PairingSession, restaurant;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    PairingSession = (await import('../models/PairingSession.js')).default;
    const { startKdsPairing, claimKdsPairing } = await import('./pairing.controller.js');
    app = express();
    app.use(express.json());
    app.post('/start', (req, _res, next) => { req.user = { restaurantId: String(restaurant._id), role: 'owner' }; next(); }, startKdsPairing);
    app.post('/claim', claimKdsPairing);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), PairingSession.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'KDS Cafe', slug: 'kds-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
    });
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

  test('a print-agent code cannot be claimed as a screen', async () => {
    const s = await PairingSession.create({
      restaurantId: restaurant._id, shortCode: 'PRNT23', agentToken: 't',
      deviceKind: 'print_agent', expiresAt: new Date(Date.now() + 60000),
    });
    const res = await request(app).post('/claim')
      .send({ code: s.shortCode, deviceId: 'tv-1', platform: 'android_tv' });
    assert.equal(res.status, 404, 'wrong device kind must not pair');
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
