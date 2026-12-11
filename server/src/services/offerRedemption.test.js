import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// Dynamic import so the model registers after mongoose connects
let recordRedemption;
let OfferRedemption;

let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  // Import after connection
  ({ recordRedemption } = await import('./offerRedemption.service.js'));
  ({ default: OfferRedemption } = await import('../models/OfferRedemption.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('recordRedemption', () => {
  test('writes one OfferRedemption with correct fields + redeemedAt', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const offerId = new mongoose.Types.ObjectId();
    const orderId = new mongoose.Types.ObjectId();

    await recordRedemption({
      restaurantId,
      offer: { offerId, code: 'X', label: 'L', discountAmount: 50 },
      orderId,
      source: 'counter',
      customerPhone: undefined,
    });

    const docs = await OfferRedemption.find({ restaurantId }).lean();
    assert.equal(docs.length, 1);
    const doc = docs[0];
    assert.equal(doc.offerId.toString(), offerId.toString());
    assert.equal(doc.orderId.toString(), orderId.toString());
    assert.equal(doc.code, 'X');
    assert.equal(doc.label, 'L');
    assert.equal(doc.discountAmount, 50);
    assert.equal(doc.source, 'counter');
    assert.ok(doc.redeemedAt instanceof Date);
  });

  test('no throw and no write when offer has no offerId', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const before = await OfferRedemption.countDocuments({ restaurantId });

    await recordRedemption({
      restaurantId,
      offer: {},
      orderId: new mongoose.Types.ObjectId(),
      source: 'customer',
    });

    const after = await OfferRedemption.countDocuments({ restaurantId });
    assert.equal(after, before);
  });

  test('no throw and no write when offer is undefined', async () => {
    const restaurantId = new mongoose.Types.ObjectId();
    const before = await OfferRedemption.countDocuments({ restaurantId });

    await recordRedemption({
      restaurantId,
      offer: undefined,
      orderId: new mongoose.Types.ObjectId(),
      source: 'delivery',
    });

    const after = await OfferRedemption.countDocuments({ restaurantId });
    assert.equal(after, before);
  });
});
