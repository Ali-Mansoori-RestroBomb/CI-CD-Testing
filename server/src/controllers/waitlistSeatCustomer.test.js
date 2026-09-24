/**
 * Seating a waitlist party stores their name/phone as a Customer record right
 * then — independent of whether an order ever gets punched off it. A party
 * that leaves before ordering, or whose captain clears the punch-screen
 * pre-fill, must not lose data the guest already handed over to get seated.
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

describe('waitlist seat — Customer capture', () => {
  let mongoServer;
  let WaitlistEntry, Customer, Restaurant, update;
  let restaurantId, tableId;

  const req = (entryId, body) => ({
    params: { restaurantId: String(restaurantId), entryId },
    user: { restaurantId: String(restaurantId) },
    body,
    app: { get: () => null },
  });

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    WaitlistEntry = (await import('../models/WaitlistEntry.js')).default;
    Customer = (await import('../models/Customer.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ update } = await import('./waitlist.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([WaitlistEntry.deleteMany({}), Customer.deleteMany({}), Restaurant.deleteMany({})]);
    const r = await Restaurant.create({
      name: 'Waitlist Test Cafe',
      owner: { name: 'O', email: 'o' + Date.now() + '@x.com', phone: '9000000000', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
    });
    restaurantId = r._id;
    tableId = new mongoose.Types.ObjectId();
  });

  it('creates a Customer record the moment a party is seated, before any order exists', async () => {
    const entry = await WaitlistEntry.create({
      restaurantId, guestName: 'Priya', phone: '9876543210', status: 'waiting',
    });
    const res = mockRes();
    await update(req(String(entry._id), { status: 'seated', tableId: String(tableId) }), res, next);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    const cust = await Customer.findOne({ restaurantId, phone: '9876543210' }).lean();
    assert.ok(cust, 'no Customer record was created on seating');
    assert.equal(cust.name, 'Priya');
    assert.equal(cust.orderCount, 0, 'seating is not an order — must not bump orderCount');
  });

  it('does not create a Customer when the party has no phone', async () => {
    const entry = await WaitlistEntry.create({ restaurantId, guestName: 'No Phone', status: 'waiting' });
    const res = mockRes();
    await update(req(String(entry._id), { status: 'seated', tableId: String(tableId) }), res, next);
    assert.equal(res.statusCode, 200);
    const count = await Customer.countDocuments({ restaurantId });
    assert.equal(count, 0);
  });

  it('fills a blank name from the waitlist entry but does not clobber an existing real name', async () => {
    await Customer.create({ restaurantId, phone: '9111111111', name: 'Priya Sharma', orderCount: 3 });
    const entry = await WaitlistEntry.create({
      restaurantId, guestName: 'Priya', phone: '9111111111', status: 'waiting',
    });
    const res = mockRes();
    await update(req(String(entry._id), { status: 'seated', tableId: String(tableId) }), res, next);
    const cust = await Customer.findOne({ restaurantId, phone: '9111111111' }).lean();
    assert.equal(cust.name, 'Priya Sharma', 'a real existing name must not be overwritten by the shorter waitlist one');
    assert.equal(cust.orderCount, 3, 'unrelated order history must be untouched');
  });

  it('cancelling a waitlist entry does not create a Customer', async () => {
    const entry = await WaitlistEntry.create({
      restaurantId, guestName: 'Leaving', phone: '9222222222', status: 'waiting',
    });
    const res = mockRes();
    await update(req(String(entry._id), { status: 'cancelled' }), res, next);
    assert.equal(res.statusCode, 200);
    const count = await Customer.countDocuments({ restaurantId });
    assert.equal(count, 0);
  });
});
