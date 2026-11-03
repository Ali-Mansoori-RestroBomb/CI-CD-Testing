import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/**
 * QA case FLAG-1 (#266, bug 8): posVoiceSpine off = no voice anywhere. The plan
 * feature and the store's own voice settings are all ON here, so the master
 * switch is the only thing that can be saying no.
 */
describe('flags.posVoiceSpine is the master switch for every voice route', () => {
  let mongod, app, Restaurant, Session, signToken;
  let restaurant, token;
  const wav = Buffer.from('RIFF....WAVEfmt ');

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Session = (await import('../models/Session.js')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    app = (await import('../app.js')).default;
    // No real STT call can happen in this file, whatever the gate does.
    delete process.env.SARVAM_API_KEY;
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Session.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Sip Test', slug: `sip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      segment: 'cafe',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true, featureOverrides: { posVoice: true } },
      flags: { posVoiceSpine: false, posVoiceServerDraft: true, posVoiceGuestAssist: true },
      settings: { kds: { mode: 'smart', voice: { enabled: true } }, fastPos: { voiceEnabled: true } },
    });
    token = signToken({ id: String(restaurant._id), role: 'owner', restaurantId: String(restaurant._id), email: 'o@x.com' });
    await Session.create({
      userId: restaurant._id, userModel: 'Restaurant', restaurantId: restaurant._id,
      tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
    });
  });

  const base = () => `/api/v1/restaurants/${restaurant._id}`;
  const post = (path) => request(app).post(`${base()}${path}`).set('Authorization', `Bearer ${token}`);
  const CALLS = [
    ['POS utterance', () => post('/pos/voice/utterance').set('Content-Type', 'audio/wav').send(wav)],
    ['server-draft turn', () => post('/pos/voice/turn').send({ deviceId: 'd1', transcript: 'table 4 chalu kar do' })],
    ['guest assist', () => post('/pos/voice/guest').set('Content-Type', 'audio/wav').send(wav)],
    ['POS correction', () => post('/pos/voice/correction').send({ transcript: 'x', chosenItemId: 'y' })],
    ['KDS utterance', () => post('/kds/voice/utterance').set('Content-Type', 'audio/wav').send(wav)],
    ['KDS callout', () => post('/kds/voice/callout').send({ orderId: 'z' })],
    ['spoken line', () => post('/floor/voice/speak').send({ text: 'Haan boss' })],
  ];

  for (const [name, call] of CALLS) {
    test(`off: ${name} is refused with a coded 403`, async () => {
      const res = await call();
      assert.equal(res.status, 403, JSON.stringify(res.body));
      assert.equal(res.body.code, 'VOICE_SPINE_OFF');
    });

    test(`on: ${name} gets past the master switch`, async () => {
      await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.posVoiceSpine': true } });
      const res = await call();
      assert.notEqual(res.body.code, 'VOICE_SPINE_OFF', `${res.status} ${JSON.stringify(res.body)}`);
    });
  }

  test('a store that never set the flag has no voice either', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $unset: { 'flags.posVoiceSpine': 1 } });
    const res = await CALLS[0][1]();
    assert.equal(res.body.code, 'VOICE_SPINE_OFF');
  });

  test('switching it off bites on the very next utterance, with no cache in the way', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.posVoiceSpine': true } });
    assert.notEqual((await CALLS[1][1]()).body.code, 'VOICE_SPINE_OFF');
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.posVoiceSpine': false } });
    assert.equal((await CALLS[1][1]()).body.code, 'VOICE_SPINE_OFF');
  });
});
