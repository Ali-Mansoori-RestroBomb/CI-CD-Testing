import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('Restaurant.settings.marketing', () => {
  let mongoServer; let Restaurant;
  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('./Restaurant.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  test('defaults: followRewardEnabled true, dailyGoogleTarget 8, reviewDailyCap 200', async () => {
    const r = await Restaurant.create({
      name: 'Marketing Test Cafe',
      owner: { name: 'O', email: 'mk-settings@test.com', phone: '9999999999', passwordHash: 'x' },
      plan: { tier: 'marketing' },
    });
    assert.equal(r.settings.marketing.followRewardEnabled, true);
    assert.equal(r.settings.marketing.dailyGoogleTarget, 8);
    assert.equal(r.settings.marketing.reviewDailyCap, 200);
  });

  test('stores google + instagram + special fields', async () => {
    const r = await Restaurant.create({
      name: 'Marketing Test Cafe 2',
      owner: { name: 'O', email: 'mk-settings2@test.com', phone: '9999999998', passwordHash: 'x' },
      plan: { tier: 'marketing' },
      settings: {
        marketing: {
          googleReviewUrl: 'https://g.page/r/abc/review',
          googlePlaceId: 'ChIJtest',
          instagramHandle: 'testcafe',
          followRewardText: 'Free cookie at the counter',
          todaySpecial: { text: 'Adrak chai + bun maska @ 99', updatedAt: new Date() },
        },
      },
    });
    assert.equal(r.settings.marketing.googleReviewUrl, 'https://g.page/r/abc/review');
    assert.equal(r.settings.marketing.instagramHandle, 'testcafe');
    assert.equal(r.settings.marketing.todaySpecial.text, 'Adrak chai + bun maska @ 99');
  });
});
