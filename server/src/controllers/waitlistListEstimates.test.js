/**
 * The staff waitlist list must carry position and wait estimates.
 *
 * `GET /restaurants/:rid/waitlist` returned raw entries — no position, no estimate.
 * The only enriched copy lived inside the heavy `/tables` payload, which is how the
 * Table map got its queue. The standalone Waitlist page reads this endpoint instead,
 * so the enrichment belongs here rather than being fetched via a floor plan the
 * cafe does not have.
 *
 * Staff see EXACT minutes here — the honest band is a guest-facing idea only.
 *
 * Run:
 *   cd server && node --test src/controllers/waitlistListEstimates.test.js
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

describe('waitlist list — position and estimates', () => {
  let mongoServer;
  let WaitlistEntry, Restaurant;
  let list, create;
  let restaurant;

  const req = () => ({
    params: { restaurantId: String(restaurant._id) },
    user: { restaurantId: String(restaurant._id) },
    body: {},
  });
  const createReq = (body) => ({
    params: { restaurantId: String(restaurant._id) },
    user: { restaurantId: String(restaurant._id) },
    body,
  });

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    WaitlistEntry = (await import('../models/WaitlistEntry.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ list, create } = await import('./waitlist.controller.js'));
    restaurant = await Restaurant.create({
      name: 'List Test Cafe',
      owner: { name: 'Owner', email: `list-${Date.now()}@test.com`, phone: '9000000002', passwordHash: 'hash' },
      plan: { tier: 'growth', isActive: true },
      segment: 'cafe',
    });
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await WaitlistEntry.deleteMany({});
  });

  async function seed(names) {
    for (const [guestName, partySize] of names) {
      await create(createReq({ guestName, partySize }), mockRes(), next);
    }
  }

  it('numbers the queue from 1 in arrival order', async () => {
    await seed([['Aarti', 2], ['Rohit', 4], ['Meera', 2]]);

    const res = mockRes();
    await list(req(), res, next);

    assert.equal(res.body.length, 3);
    assert.deepEqual(res.body.map((e) => e.guestName), ['Aarti', 'Rohit', 'Meera']);
    assert.deepEqual(res.body.map((e) => e.position), [1, 2, 3]);
  });

  it('gives every entry a numeric wait estimate', async () => {
    await seed([['Aarti', 2], ['Rohit', 4]]);

    const res = mockRes();
    await list(req(), res, next);

    for (const e of res.body) {
      assert.equal(typeof e.estimatedWaitMinutes, 'number', `${e.guestName} has no estimate`);
      assert.ok(Number.isFinite(e.estimatedWaitMinutes));
    }
  });

  it('returns the phone so the host can see who is reachable', async () => {
    await create(createReq({ guestName: 'Aarti', partySize: 2, phone: '9876543210' }), mockRes(), next);

    const res = mockRes();
    await list(req(), res, next);

    assert.equal(res.body[0].phone, '9876543210');
  });

  it('lists only parties still waiting', async () => {
    await seed([['Aarti', 2]]);
    const seated = await WaitlistEntry.findOne({ guestName: 'Aarti' });
    seated.status = 'seated';
    await seated.save();
    await seed([['Rohit', 4]]);

    const res = mockRes();
    await list(req(), res, next);

    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].guestName, 'Rohit');
    assert.equal(res.body[0].position, 1, 'the seated party must not hold a slot');
  });

  it('returns an empty array when nobody is waiting', async () => {
    const res = mockRes();
    await list(req(), res, next);
    assert.deepEqual(res.body, []);
  });
});
