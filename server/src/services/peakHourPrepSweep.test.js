/**
 * runPeakHourPrepWhatsAppSweep — the 08:00 IST "Today's Prep Sheet" WhatsApp.
 *
 * Same bug class as runDailyStockReminderSweep (dailyStockReminderSweep.test.js):
 * no isTestStore exclusion, so a test store on an active paid plan with a
 * phone on file — kept that way specifically to test crons like this one —
 * got the real message every morning like a paying customer.
 */
import { test, describe, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, brain, runPeakHourPrepWhatsAppSweep;

const PREDICTION = { predictions: { Lunch: [{ item_name: 'Chai', quantity: 5 }] } };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ brain } = await import('./brainClient.js'));
  ({ runPeakHourPrepWhatsAppSweep } = await import('./cron.service.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Restaurant.deleteMany({});
});

const mkRestaurant = (over = {}) => Restaurant.create({
  name: 'R', slug: 'r-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
  owner: { name: 'Owner', email: 'o-' + Math.random().toString(36).slice(2) + '@x.com', phone: '9000000001', passwordHash: 'h' },
  plan: { tier: 'growth', isActive: true },
  ...over,
});

describe('runPeakHourPrepWhatsAppSweep', () => {
  test('messages a normal active-plan restaurant with a non-empty prediction', async () => {
    const r = await mkRestaurant();
    const spy = mock.method(brain, 'getPrepPrediction', async () => PREDICTION);
    try {
      const messaged = await runPeakHourPrepWhatsAppSweep();
      assert.deepEqual(messaged, [String(r._id)]);
    } finally {
      spy.mock.restore();
    }
  });

  test('skips a test store even though it matches every other criterion', async () => {
    await mkRestaurant({ name: 'Sip & Kush', isTestStore: true });
    const real = await mkRestaurant({ name: 'Real Customer' });
    const spy = mock.method(brain, 'getPrepPrediction', async () => PREDICTION);
    try {
      const messaged = await runPeakHourPrepWhatsAppSweep();
      assert.deepEqual(messaged, [String(real._id)]);
    } finally {
      spy.mock.restore();
    }
  });

  test('skips a restaurant whose plan has no inventory feature (starter)', async () => {
    await mkRestaurant({ plan: { tier: 'starter', isActive: true } });
    const spy = mock.method(brain, 'getPrepPrediction', async () => PREDICTION);
    try {
      const messaged = await runPeakHourPrepWhatsAppSweep();
      assert.deepEqual(messaged, []);
    } finally {
      spy.mock.restore();
    }
  });

  test('skips a restaurant with an empty prediction', async () => {
    await mkRestaurant();
    const spy = mock.method(brain, 'getPrepPrediction', async () => ({ predictions: { Lunch: [], Dinner: [] } }));
    try {
      const messaged = await runPeakHourPrepWhatsAppSweep();
      assert.deepEqual(messaged, []);
    } finally {
      spy.mock.restore();
    }
  });
});
