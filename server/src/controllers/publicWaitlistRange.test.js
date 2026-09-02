/**
 * Guest-facing wait ranges on the public waitlist endpoints.
 *
 * Staff keep the exact minute count on the dashboard — that is what they schedule
 * against. The guest's phone gets an honest band instead ("15-20 min"), because the
 * engine's number is an average, not a promise. `estimatedWaitMinutes` stays in the
 * payload alongside it: the field is additive so a cached PWA that predates it keeps
 * rendering, and nothing downstream has to change at once.
 *
 * Run:
 *   cd server && node --test src/controllers/publicWaitlistRange.test.js
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
  };
}
const next = (err) => { throw err; };

describe('public waitlist — approximate turnaround range', () => {
  let mongoServer;
  let Restaurant, WaitlistEntry;
  let joinWaitlist, getMyWaitlistEntry, getWaitlistView;
  let seq = 0;

  async function makeRestaurant() {
    seq += 1;
    return Restaurant.create({
      name: `Range Test Cafe ${seq}`,
      owner: { name: 'Owner', email: `range-${seq}-${Date.now()}@test.com`, phone: '9000000002', passwordHash: 'hash' },
      // waitlist is a Growth+ feature; the endpoints 404 below that tier.
      plan: { tier: 'growth', isActive: true },
      segment: 'cafe',
    });
  }

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    WaitlistEntry = (await import('../models/WaitlistEntry.js')).default;
    ({ joinWaitlist, getMyWaitlistEntry, getWaitlistView } = await import('./public.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await WaitlistEntry.deleteMany({});
  });

  it('joinWaitlist returns a waitRange alongside the raw estimate', async () => {
    const r = await makeRestaurant();
    const res = mockRes();

    await joinWaitlist(
      { params: { restaurantId: String(r._id) }, query: {}, body: { guestName: 'Aarti', partySize: 2 } },
      res,
      next
    );

    assert.equal(res.statusCode, 201);
    assert.ok(res.body.waitRange, 'waitRange missing from join response');
    assert.equal(typeof res.body.waitRange.label, 'string');
    assert.ok(res.body.waitRange.label.length > 0);
    // The exact number stays — the range is additive, not a replacement.
    assert.equal(typeof res.body.estimatedWaitMinutes, 'number');
  });

  it('getMyWaitlistEntry returns a waitRange for a waiting guest', async () => {
    const r = await makeRestaurant();
    const joinRes = mockRes();
    await joinWaitlist(
      { params: { restaurantId: String(r._id) }, query: {}, body: { guestName: 'Rohit', partySize: 4 } },
      joinRes,
      next
    );
    const { entryId, viewToken } = joinRes.body;

    const res = mockRes();
    await getMyWaitlistEntry(
      { params: { restaurantId: String(r._id), entryId: String(entryId) }, query: { viewToken }, body: {} },
      res,
      next
    );

    assert.equal(res.body.status, 'waiting');
    assert.ok(res.body.waitRange, 'waitRange missing from my-entry response');
    assert.equal(typeof res.body.waitRange.label, 'string');
  });

  it('getWaitlistView gives every listed party a range, not just the caller', async () => {
    const r = await makeRestaurant();
    for (const name of ['Aarti', 'Rohit', 'Meera']) {
      await joinWaitlist(
        { params: { restaurantId: String(r._id) }, query: {}, body: { guestName: name, partySize: 2 } },
        mockRes(),
        next
      );
    }

    const res = mockRes();
    await getWaitlistView({ params: { restaurantId: String(r._id) }, query: {}, body: {} }, res, next);

    assert.equal(res.body.entries.length, 3);
    for (const e of res.body.entries) {
      assert.ok(e.waitRange, `waitRange missing for ${e.guestName}`);
      assert.equal(typeof e.waitRange.label, 'string');
    }
  });

  it('the range always contains the estimate it was built from', async () => {
    // The guest must never be quoted a window they will fall outside of.
    const r = await makeRestaurant();
    const res = mockRes();
    await joinWaitlist(
      { params: { restaurantId: String(r._id) }, query: {}, body: { guestName: 'Sana', partySize: 2 } },
      res,
      next
    );

    const { estimatedWaitMinutes: est, waitRange: range } = res.body;
    if (est > 0) {
      assert.ok(est >= range.low && est <= range.high, `${est} outside ${range.low}-${range.high}`);
    } else {
      assert.equal(range.label, 'ready now');
    }
  });
});
