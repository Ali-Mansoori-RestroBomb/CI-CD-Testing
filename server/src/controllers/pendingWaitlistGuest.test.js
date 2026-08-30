/**
 * Punch-time pre-fill: the party a host most recently seated at this table off
 * the waitlist, so the captain doesn't have to ask the guest for their number a
 * second time. Time-boxed to an hour — a seating from hours ago belongs to
 * whoever occupied the table before, not tonight's new arrival.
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

describe('getPendingWaitlistGuest', () => {
  let mongoServer;
  let WaitlistEntry, getPendingWaitlistGuest;
  const restaurantId = new mongoose.Types.ObjectId();
  const tableId = new mongoose.Types.ObjectId();

  const req = () => ({
    params: { restaurantId: String(restaurantId), tableId: String(tableId) },
    user: { restaurantId: String(restaurantId) },
  });

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    WaitlistEntry = (await import('../models/WaitlistEntry.js')).default;
    ({ getPendingWaitlistGuest } = await import('./table.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await WaitlistEntry.deleteMany({});
  });

  it('returns the guest just seated at this table', async () => {
    await WaitlistEntry.create({
      restaurantId, tableId, status: 'seated', guestName: 'Priya', phone: '9876543210',
      seatedAt: new Date(),
    });
    const res = mockRes();
    await getPendingWaitlistGuest(req(), res, next);
    assert.deepEqual(res.body, { guest: { name: 'Priya', phone: '9876543210' } });
  });

  it('returns null for a table nobody was seated at', async () => {
    const res = mockRes();
    await getPendingWaitlistGuest(req(), res, next);
    assert.deepEqual(res.body, { guest: null });
  });

  it('ignores a seating from over an hour ago — a different party by now', async () => {
    await WaitlistEntry.create({
      restaurantId, tableId, status: 'seated', guestName: 'Old Party', phone: '9111111111',
      seatedAt: new Date(Date.now() - 90 * 60 * 1000),
    });
    const res = mockRes();
    await getPendingWaitlistGuest(req(), res, next);
    assert.deepEqual(res.body, { guest: null });
  });

  it('ignores an entry still waiting (not yet seated)', async () => {
    await WaitlistEntry.create({
      restaurantId, tableId, status: 'waiting', guestName: 'Still Waiting', phone: '9222222222',
    });
    const res = mockRes();
    await getPendingWaitlistGuest(req(), res, next);
    assert.deepEqual(res.body, { guest: null });
  });

  it('picks the MOST RECENT seating when a table has turned over more than once', async () => {
    await WaitlistEntry.create({
      restaurantId, tableId, status: 'seated', guestName: 'First Party', phone: '9333333333',
      seatedAt: new Date(Date.now() - 20 * 60 * 1000),
    });
    await WaitlistEntry.create({
      restaurantId, tableId, status: 'seated', guestName: 'Second Party', phone: '9444444444',
      seatedAt: new Date(Date.now() - 2 * 60 * 1000),
    });
    const res = mockRes();
    await getPendingWaitlistGuest(req(), res, next);
    assert.deepEqual(res.body, { guest: { name: 'Second Party', phone: '9444444444' } });
  });

  it('never suggests a party seated at a DIFFERENT table', async () => {
    const otherTable = new mongoose.Types.ObjectId();
    await WaitlistEntry.create({
      restaurantId, tableId: otherTable, status: 'seated', guestName: 'Wrong Table', phone: '9555555555',
      seatedAt: new Date(),
    });
    const res = mockRes();
    await getPendingWaitlistGuest(req(), res, next);
    assert.deepEqual(res.body, { guest: null });
  });

  it('a seated entry with no phone and no name yields no suggestion at all', async () => {
    await WaitlistEntry.create({ restaurantId, tableId, status: 'seated', seatedAt: new Date() });
    const res = mockRes();
    await getPendingWaitlistGuest(req(), res, next);
    assert.deepEqual(res.body, { guest: null });
  });
});
