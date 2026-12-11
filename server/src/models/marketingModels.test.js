import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('MarketingReview + MarketingScan models', () => {
  let mongoServer; let MarketingReview; let MarketingScan;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    MarketingReview = (await import('./MarketingReview.js')).default;
    MarketingScan = (await import('./MarketingScan.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('MarketingReview stores aspects, dishes, variants, ymdIST', async () => {
    const rid = new mongoose.Types.ObjectId();
    const doc = await MarketingReview.create({
      restaurantId: rid,
      name: 'Asha',
      phone: '9876543210',
      aspects: ['food', 'service'],
      dishes: [{ menuItemId: new mongoose.Types.ObjectId(), name: 'Paneer Momos' }],
      variants: ['Momos ekdum mast the!', 'Loved the paneer momos, quick service too.'],
      googleOffered: true,
      ymdIST: '2026-07-15',
    });
    assert.equal(doc.aspects.length, 2);
    assert.equal(doc.googleClicked, false);
    assert.equal(doc.selectedText, '');
  });

  test('MarketingReview rejects invalid aspect', async () => {
    const doc = new MarketingReview({
      restaurantId: new mongoose.Types.ObjectId(),
      aspects: ['vibes'],
      ymdIST: '2026-07-15',
    });
    await assert.rejects(() => doc.validate());
  });

  test('MarketingScan stores surface + ref', async () => {
    const doc = await MarketingScan.create({
      restaurantId: new mongoose.Types.ObjectId(),
      phone: '9876543210',
      surface: 'review',
      ref: 'ABC123',
    });
    assert.equal(doc.surface, 'review');
  });

  test('MarketingScan rejects invalid surface', async () => {
    const doc = new MarketingScan({ restaurantId: new mongoose.Types.ObjectId(), surface: 'homepage' });
    await assert.rejects(() => doc.validate());
  });
});
