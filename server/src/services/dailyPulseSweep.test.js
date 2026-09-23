/**
 * runDailyPulseWhatsAppSweep — the 07:00 IST WhatsApp Daily Pulse send.
 *
 * Fourth instance of the same bug class found investigating a client report
 * (dailyStockReminderSweep.test.js / peakHourPrepSweep.test.js /
 * peakPrepAlertTestStoreFilter.test.js): no isTestStore exclusion. Sip & Kush
 * is the live pilot store for this exact feature (kept on an active paid
 * plan with a real phone on file specifically to test it) and was getting
 * the real pulse every morning, indistinguishable from a paying customer.
 *
 * deliverPulse (Baileys gateway) and sendAdvisorBrief's Brain call are both
 * safe no-ops here with no WhatsApp instance / Brain service running in this
 * test env — asserted by the sweep's own return value, not by mocking them.
 */
import { test, describe, before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, brain, runDailyPulseWhatsAppSweep;

const PULSE = { order_count: 12, revenue: 5000 };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ brain } = await import('./brainClient.js'));
  ({ runDailyPulseWhatsAppSweep } = await import('./cron.service.js'));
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

describe('runDailyPulseWhatsAppSweep', () => {
  test('messages a normal active-plan restaurant whose pulse had orders', async () => {
    const r = await mkRestaurant();
    const spy = mock.method(brain, 'pulse', async () => PULSE);
    try {
      const messaged = await runDailyPulseWhatsAppSweep();
      assert.deepEqual(messaged, [String(r._id)]);
    } finally {
      spy.mock.restore();
    }
  });

  test('skips a test store (e.g. Sip & Kush) even though it matches every other criterion', async () => {
    await mkRestaurant({ name: 'Sip & Kush', isTestStore: true });
    const real = await mkRestaurant({ name: 'Real Customer' });
    const spy = mock.method(brain, 'pulse', async () => PULSE);
    try {
      const messaged = await runDailyPulseWhatsAppSweep();
      assert.deepEqual(messaged, [String(real._id)]);
    } finally {
      spy.mock.restore();
    }
  });

  test('skips a restaurant whose pulse had no orders yesterday', async () => {
    await mkRestaurant();
    const spy = mock.method(brain, 'pulse', async () => ({ order_count: 0 }));
    try {
      const messaged = await runDailyPulseWhatsAppSweep();
      assert.deepEqual(messaged, []);
    } finally {
      spy.mock.restore();
    }
  });
});
