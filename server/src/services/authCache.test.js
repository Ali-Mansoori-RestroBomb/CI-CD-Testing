// PERF-005: every authenticated request did Session.findOne + a lastActive
// write + a Restaurant read for the plan gate. These tests pin the rules that
// make caching them safe: a revocation — by ANY of the app's revoke paths — is
// seen by the very next request, and a plan change by the next plan check.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Session, Restaurant, cache;
const uid = () => new mongoose.Types.ObjectId();

async function mkSession(extra = {}) {
  const tokenHash = `th-${Math.random().toString(36).slice(2)}`;
  await Session.create({ userId: uid(), userModel: 'Staff', restaurantId: uid(), tokenHash, ...extra });
  return tokenHash;
}

describe('authCache', () => {
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Session = (await import('../models/Session.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    cache = await import('./authCache.js');
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
  beforeEach(async () => {
    await Session.deleteMany({});
    cache._resetAuthCache({ disabled: false });
  });

  describe('sessions', () => {
    test('a repeat lookup is served from memory', async () => {
      const th = await mkSession();
      assert.ok(await cache.getActiveSession(th));
      // Prove the second read didn't hit Mongo: remove the doc behind Mongoose's back.
      await Session.collection.deleteOne({ tokenHash: th });
      assert.ok(await cache.getActiveSession(th), 'cached');
    });

    test('unknown and revoked sessions are refused (and not cached as valid)', async () => {
      assert.equal(await cache.getActiveSession('nope'), null);
      const th = await mkSession({ isRevoked: true });
      assert.equal(await cache.getActiveSession(th), null);
    });

    for (const [label, revoke] of [
      ['updateOne by tokenHash (single logout)', (th) => Session.updateOne({ tokenHash: th }, { isRevoked: true, revokedAt: new Date() })],
      ['updateMany by userId (staff deactivate / role change)', async (th) => {
        const s = await Session.findOne({ tokenHash: th }).lean();
        return Session.updateMany({ userId: s.userId, isRevoked: false }, { $set: { isRevoked: true, revokedAt: new Date() } });
      }],
      ['doc.save() with isRevoked', async (th) => {
        const s = await Session.findOne({ tokenHash: th });
        s.isRevoked = true;
        return s.save();
      }],
      ['deleteOne', (th) => Session.deleteOne({ tokenHash: th })],
      ['deleteMany', () => Session.deleteMany({})],
    ]) {
      test(`revocation via ${label} is seen by the very next request`, async () => {
        const th = await mkSession();
        assert.ok(await cache.getActiveSession(th), 'warm the cache');
        await revoke(th);
        assert.equal(await cache.getActiveSession(th), null);
      });
    }

    test('a lastActive-only update does NOT flush the cache', async () => {
      const th = await mkSession();
      await cache.getActiveSession(th);
      const before = cache.authCacheStats().sessionEntries;
      await Session.updateOne({ tokenHash: th }, { lastActive: new Date() });
      assert.equal(cache.authCacheStats().sessionEntries, before);
    });

    test('touchLastActive writes at most once per interval per session', async () => {
      const th = await mkSession({ lastActive: new Date('2020-01-01') });
      await cache.getActiveSession(th);
      cache.touchLastActive(th);
      await new Promise((r) => setTimeout(r, 50));
      const first = (await Session.findOne({ tokenHash: th }).lean()).lastActive;
      assert.ok(first > new Date('2021-01-01'), 'first touch writes');
      await Session.collection.updateOne({ tokenHash: th }, { $set: { lastActive: new Date('2020-01-01') } });
      cache.touchLastActive(th);
      await new Promise((r) => setTimeout(r, 50));
      const second = (await Session.findOne({ tokenHash: th }).lean()).lastActive;
      assert.equal(second.toISOString(), new Date('2020-01-01').toISOString(), 'second touch inside the interval is skipped');
    });

    test('entries expire after the TTL', async () => {
      cache._resetAuthCache({ disabled: false, sessionTtlMs: 30 });
      const th = await mkSession();
      await cache.getActiveSession(th);
      await Session.collection.updateOne({ tokenHash: th }, { $set: { isRevoked: true } }); // bypasses hooks
      await new Promise((r) => setTimeout(r, 45));
      assert.equal(await cache.getActiveSession(th), null);
    });

    test('disabled = every lookup reads Mongo', async () => {
      cache._resetAuthCache({ disabled: true });
      const th = await mkSession();
      assert.ok(await cache.getActiveSession(th));
      await Session.collection.deleteOne({ tokenHash: th });
      assert.equal(await cache.getActiveSession(th), null);
    });
  });

  describe('restaurant plan', () => {
    async function mkRestaurant(plan) {
      const stamp = `${Date.now()}${Math.random()}`;
      return Restaurant.create({
        name: 'Plan Cafe',
        slug: `pc-${stamp}`.replace('.', ''),
        owner: { name: 'O', email: `o${stamp}@x.test`, phone: '9999999999', passwordHash: 'x' },
        plan,
      });
    }

    test('a repeat plan read is served from memory', async () => {
      const r = await mkRestaurant({ tier: 'growth' });
      const a = await cache.getRestaurantPlan(r._id);
      await Restaurant.collection.updateOne({ _id: r._id }, { $set: { 'plan.tier': 'starter' } }); // bypasses hooks
      const b = await cache.getRestaurantPlan(String(r._id));
      assert.equal(b.plan.tier, a.plan.tier);
    });

    test('a plan change through Mongoose is seen by the next check', async () => {
      const r = await mkRestaurant({ tier: 'growth' });
      await cache.getRestaurantPlan(r._id);
      await Restaurant.updateOne({ _id: r._id }, { $set: { 'plan.currentPeriodEndsAt': new Date('2020-01-01') } });
      const after = await cache.getRestaurantPlan(r._id);
      assert.equal(after.plan.currentPeriodEndsAt.toISOString(), new Date('2020-01-01').toISOString());
    });

    test('findByIdAndUpdate and doc.save() invalidate too', async () => {
      const r = await mkRestaurant({ tier: 'growth' });
      await cache.getRestaurantPlan(r._id);
      await Restaurant.findByIdAndUpdate(r._id, { $set: { 'plan.tier': 'starter' } });
      assert.equal((await cache.getRestaurantPlan(r._id)).plan.tier, 'starter');
      const doc = await Restaurant.findById(r._id);
      doc.plan.tier = 'growth';
      await doc.save();
      assert.equal((await cache.getRestaurantPlan(r._id)).plan.tier, 'growth');
    });

    test('a missing restaurant returns null and is not cached', async () => {
      const id = uid();
      assert.equal(await cache.getRestaurantPlan(id), null);
      await Restaurant.collection.insertOne({ _id: id, name: 'late', plan: { tier: 'growth' } });
      assert.ok(await cache.getRestaurantPlan(id));
    });
  });
});
