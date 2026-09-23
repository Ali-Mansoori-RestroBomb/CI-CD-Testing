/**
 * runDailyStockReminderSweep — the nightly (10:30 PM IST) "your daily stock
 * register is pending" WhatsApp nudge.
 *
 * Bug found investigating a client report: the owner's own phone (used as
 * `owner.phone` on several internal test restaurants — Sip & Kush, K-Town —
 * for exactly this kind of testing) was receiving this real nightly nag on
 * their behalf too. Unlike the sibling WhatsApp-review-nudge cron in this
 * same file, which explicitly excludes `isTestStore: true` restaurants, this
 * one had no such filter at all — every test store with an active paid plan
 * and a phone on file got messaged like a real customer, every night.
 *
 * No credentials are set in this test env, so sendWhatsApp's own early
 * return (`if (!token || !phoneId) return false`) makes it a safe no-op —
 * the sweep is asserted by its return value (which restaurant ids it
 * attempted to message), not by mocking the Meta API call itself.
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, DailyStock, runDailyStockReminderSweep;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  DailyStock = (await import('../models/DailyStock.js')).default;
  ({ runDailyStockReminderSweep } = await import('./cron.service.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), DailyStock.deleteMany({})]);
});

const mkRestaurant = (over = {}) => Restaurant.create({
  name: 'R', slug: 'r-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
  owner: { name: 'Owner', email: 'o-' + Math.random().toString(36).slice(2) + '@x.com', phone: '9000000001', passwordHash: 'h' },
  plan: { tier: 'growth', isActive: true },
  ...over,
});

describe('runDailyStockReminderSweep', () => {
  test('messages a normal active-plan restaurant with a phone on file', async () => {
    const r = await mkRestaurant();
    const messaged = await runDailyStockReminderSweep();
    assert.deepEqual(messaged, [String(r._id)]);
  });

  test('skips a test store even though it matches every other criterion', async () => {
    await mkRestaurant({ name: 'Sip & Kush', isTestStore: true });
    const real = await mkRestaurant({ name: 'Real Customer' });
    const messaged = await runDailyStockReminderSweep();
    assert.deepEqual(messaged, [String(real._id)]);
  });

  test('skips a restaurant on an inactive plan', async () => {
    await mkRestaurant({ plan: { tier: 'growth', isActive: false } });
    const messaged = await runDailyStockReminderSweep();
    assert.deepEqual(messaged, []);
  });

  test('skips a restaurant on a starter plan (not Growth+)', async () => {
    await mkRestaurant({ plan: { tier: 'starter', isActive: true } });
    const messaged = await runDailyStockReminderSweep();
    assert.deepEqual(messaged, []);
  });

  test('skips a restaurant that already submitted today\'s stock', async () => {
    const r = await mkRestaurant();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    await DailyStock.create({ restaurantId: r._id, date: today, status: 'submitted' });
    const messaged = await runDailyStockReminderSweep();
    assert.deepEqual(messaged, []);
  });

  test('still messages a restaurant whose stock for today is only a draft', async () => {
    const r = await mkRestaurant();
    const today = new Date();
    today.setUTCHours(0, 0, 0, 0);
    await DailyStock.create({ restaurantId: r._id, date: today, status: 'draft' });
    const messaged = await runDailyStockReminderSweep();
    assert.deepEqual(messaged, [String(r._id)]);
  });
});
