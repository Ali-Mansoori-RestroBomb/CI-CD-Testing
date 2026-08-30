/**
 * A party the host adds at the counter must be reachable.
 *
 * `WaitlistEntry.phone` drives the "your spot is ready" WhatsApp on seating, but
 * only the PWA self-join wrote it — the staff create endpoint dropped the field, so
 * the walk-in the host typed in never got a message. That is the common case at a
 * cafe counter, where the guest hands over a name and number rather than scanning.
 *
 * Run:
 *   cd server && node --test src/controllers/waitlistCreatePhone.test.js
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

describe('waitlist create — phone capture', () => {
  let mongoServer;
  let WaitlistEntry, create;
  const restaurantId = new mongoose.Types.ObjectId();

  const req = (body) => ({
    params: { restaurantId: String(restaurantId) },
    user: { restaurantId: String(restaurantId) },
    body,
  });

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    WaitlistEntry = (await import('../models/WaitlistEntry.js')).default;
    ({ create } = await import('./waitlist.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await WaitlistEntry.deleteMany({});
  });

  it('persists the phone number the host typed in', async () => {
    const res = mockRes();
    await create(req({ guestName: 'Aarti', partySize: 2, phone: '9876543210' }), res, next);

    assert.equal(res.statusCode, 201);
    const saved = await WaitlistEntry.findById(res.body._id).lean();
    assert.equal(saved.phone, '9876543210');
  });

  it('trims surrounding whitespace off the number', async () => {
    const res = mockRes();
    await create(req({ guestName: 'Rohit', partySize: 4, phone: '  9876543210  ' }), res, next);

    const saved = await WaitlistEntry.findById(res.body._id).lean();
    assert.equal(saved.phone, '9876543210');
  });

  it('leaves phone unset when the host does not ask for one', async () => {
    // Plenty of walk-ins will not give a number; that must stay a valid entry.
    const res = mockRes();
    await create(req({ guestName: 'Walk-in', partySize: 1 }), res, next);

    const saved = await WaitlistEntry.findById(res.body._id).lean();
    assert.equal(saved.phone, undefined);
  });
});
