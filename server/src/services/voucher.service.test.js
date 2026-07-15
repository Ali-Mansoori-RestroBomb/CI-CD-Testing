import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('voucher.service', () => {
  let mongoServer; let Voucher; let issueVoucher;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Voucher = (await import('../models/Voucher.js')).default;
    ({ issueVoucher } = await import('./voucher.service.js'));
    await Voucher.syncIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('issues a follow voucher with 6-char code and expiry', async () => {
    const rid = new mongoose.Types.ObjectId();
    const v = await issueVoucher({
      restaurantId: rid,
      phone: '9876543210',
      source: 'follow',
      rewardText: 'Free cookie',
    });
    assert.match(v.code, /^[A-Z2-9]{6}$/);
    assert.equal(v.status, 'active');
    assert.ok(v.expiresAt > new Date());
  });

  test('second follow claim for same phone+restaurant throws 409', async () => {
    const rid = new mongoose.Types.ObjectId();
    await issueVoucher({ restaurantId: rid, phone: '9876500000', source: 'follow', rewardText: 'Free cookie' });
    await assert.rejects(
      () => issueVoucher({ restaurantId: rid, phone: '9876500000', source: 'follow', rewardText: 'Free cookie' }),
      (err) => err.status === 409
    );
  });

  test('same phone can claim follow voucher at a DIFFERENT restaurant', async () => {
    const v = await issueVoucher({
      restaurantId: new mongoose.Types.ObjectId(),
      phone: '9876500000',
      source: 'follow',
      rewardText: 'Free cookie',
    });
    assert.equal(v.status, 'active');
  });
});
