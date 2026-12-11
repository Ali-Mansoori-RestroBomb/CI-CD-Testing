import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('getKdsBootstrap records screen health', () => {
  let mongo, Restaurant, getKdsBootstrap, rid;
  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ getKdsBootstrap } = await import('./kdsBootstrap.controller.js'));
    const r = await Restaurant.create({
      name: 'Screen Cafe',
      owner: { name: 'O', email: `s-${Date.now()}@t.com`, phone: '9000000002', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      // Two rows share deviceId 'tv-1' — what an unpair + re-pair left behind before
      // the claim de-duplicated. Health must land on the row whose TOKEN called.
      kdsDevices: [
        { token: 't0', deviceId: 'tv-1', platform: 'android_tv' },
        { token: 't1', deviceId: 'tv-1', platform: 'android_tv' },
      ],
    });
    rid = String(r._id);
  });
  after(async () => { await mongoose.disconnect(); await mongo.stop(); });

  const call = async (query, ua, token = 't1') => {
    const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
    await getKdsBootstrap({
      device: { restaurantId: rid, deviceId: 'tv-1', screen: 'kitchen' },
      query, headers: { 'user-agent': ua, authorization: `Bearer ${token}` },
    }, res, (e) => { throw e; });
    return res;
  };
  const row = async (token = 't1') => (await Restaurant.findById(rid).lean()).kdsDevices.find((d) => d.token === token);

  it('stores app/webview and adds lost presses by reason, on the calling token\'s row only', async () => {
    const ua = 'Mozilla/5.0 Chrome/118.0 Safari/537.36 RestroBombKDS/1.1.0';
    const res = await call({ lostReplaced: '2', lostMoved: '1' }, ua);
    assert.equal(res.statusCode, 200);
    assert.equal(JSON.stringify(res.body).includes('t1'), false, 'the token is never returned');
    await call({ lostCancel: '4', lostMoved: '1' }, ua);
    const d = await row();
    assert.equal(d.health.appVersion, '1.1.0');
    assert.equal(d.health.webView, '118');
    assert.equal(d.health.lostTaps, 8);
    assert.deepEqual(d.health.lostByReason, { replaced: 2, moved: 2, cancel: 4 });
    assert.ok(d.health.reportedAt instanceof Date);
    const other = await row('t0');
    assert.equal(other.health?.reportedAt, undefined, 'the duplicate deviceId row is untouched');
    assert.equal(other.health?.lostTaps ?? 0, 0);
  });

  it('still counts an old client\'s single `lost` total into lostTaps', async () => {
    await call({ lost: '3' }, 'x');
    const d = await row();
    assert.equal(d.health.lostTaps, 11);
    assert.deepEqual(d.health.lostByReason, { replaced: 2, moved: 2, cancel: 4 });
  });

  it('ignores junk lost values, each param on its own', async () => {
    await call({ lost: '-9' }, 'x');
    await call({ lostReplaced: 'abc', lostMoved: '0' }, 'x');
    await call({ lostCancel: '100000', lostMoved: '2.5' }, 'x');
    await call({ lostReplaced: ['1', '2'] }, 'x');
    const d = await row();
    assert.equal(d.health.lostTaps, 11); // unchanged; >1000 per minute is not a real kitchen
    assert.deepEqual(d.health.lostByReason, { replaced: 2, moved: 2, cancel: 4 });
  });

  it('writes nothing for an unknown token', async () => {
    const before = await row();
    await call({ lostMoved: '5' }, 'x', 'nope');
    const after = await row();
    assert.equal(after.health.lostTaps, before.health.lostTaps);
  });
});
