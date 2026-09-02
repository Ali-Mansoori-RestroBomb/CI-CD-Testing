import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, StaffAdjustment;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  StaffAdjustment = (await import('./StaffAdjustment.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(async () => { await StaffAdjustment.deleteMany({}); });

const base = (over = {}) => ({
  restaurantId: new mongoose.Types.ObjectId(),
  staffId: new mongoose.Types.ObjectId(),
  kind: 'advance',
  amount: 5000,
  paymentMode: 'cash',
  ...over,
});

describe('StaffAdjustment', () => {
  test('a manager-recorded row is pending until someone approves it', async () => {
    const doc = await StaffAdjustment.create(base());
    assert.equal(doc.approval.status, 'pending');
    assert.equal(doc.voided.isVoided, false);
    assert.equal(doc.paidAt, null);
  });

  test('rejects an unknown kind', async () => {
    await assert.rejects(() => StaffAdjustment.create(base({ kind: 'bonus' })));
  });

  // `kind` carries direction. A signed amount plus a kind is two sources of
  // truth, and eventually a -500 advance appears that nobody can interpret.
  test('rejects a negative amount — kind carries the sign, not the value', async () => {
    await assert.rejects(() => StaffAdjustment.create(base({ amount: -500 })));
  });

  test('rejects a zero amount', async () => {
    await assert.rejects(() => StaffAdjustment.create(base({ amount: 0 })));
  });

  test('rejects an unknown payment mode', async () => {
    await assert.rejects(() => StaffAdjustment.create(base({ paymentMode: 'barter' })));
  });

  test('defaults occurredAt so a row is always dated', async () => {
    const doc = await StaffAdjustment.create(base());
    assert.ok(doc.occurredAt instanceof Date);
  });
});
