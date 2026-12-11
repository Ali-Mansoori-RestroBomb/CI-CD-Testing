// server/src/services/attendanceLockCron.test.js
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, StaffEmployment, DailyAttendance, lockYesterdayForAllRestaurants;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  StaffEmployment = (await import('../models/StaffEmployment.js')).default;
  DailyAttendance = (await import('../models/DailyAttendance.js')).default;
  ({ lockYesterdayForAllRestaurants } = await import('./attendanceDayLock.service.js'));
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Restaurant.deleteMany({}), StaffEmployment.deleteMany({}), DailyAttendance.deleteMany({})]);
});

const makeRestaurant = async (tier) => Restaurant.create({
  name: `R${Math.random()}`,
  owner: { name: 'O', email: `o${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
  plan: { tier, isActive: true },
});

describe('lockYesterdayForAllRestaurants — per-store business day', () => {
  // A store whose business day starts at 05:00 is still serving at 00:20 IST
  // when the sweep runs. Computing "today" at offset 0 for everyone would lock
  // a day still in service — and a locked day freezes lateness and refuses
  // edits. The drawer-close hook already passes each store's real offset;
  // the sweep must agree with it.
  test('does not lock the current day of a store whose business day starts at 05:00', async () => {
    const r = await Restaurant.create({
      name: 'Late Start Cafe',
      owner: { name: 'O', email: `o${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true },
      settings: { businessDayStart: '05:00' },
    });
    // 02:00 IST on the 19th. At offset 0 that reads as the 19th, so the 18th
    // looks stale. With a 05:00 start the business day is still the 18th.
    const now = new Date('2026-08-18T20:30:00.000Z');
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)), entries: [] });

    await lockYesterdayForAllRestaurants(now);

    const doc = await DailyAttendance.findOne({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)) });
    assert.equal(doc.status, 'draft', 'the day is still in service — locking it would freeze a day mid-shift');
  });

  test('still locks a genuinely past day for that same store', async () => {
    const r = await Restaurant.create({
      name: 'Late Start Cafe 2',
      owner: { name: 'O', email: `o${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true },
      settings: { businessDayStart: '05:00' },
    });
    const now = new Date('2026-08-18T20:30:00.000Z');
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 16)), entries: [] });

    await lockYesterdayForAllRestaurants(now);

    const doc = await DailyAttendance.findOne({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 16)) });
    assert.equal(doc.status, 'locked');
  });
});

describe('lockYesterdayForAllRestaurants', () => {
  test('locks yesterday and leaves today alone', async () => {
    const r = await makeRestaurant('growth');
    const now = new Date('2026-08-19T02:00:00.000Z'); // 07:30 IST on the 19th
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)), entries: [] });
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 19)), entries: [] });

    const { locked } = await lockYesterdayForAllRestaurants(now);
    assert.equal(locked, 1);

    const y = await DailyAttendance.findOne({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)) });
    const t = await DailyAttendance.findOne({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 19)) });
    assert.equal(y.status, 'locked');
    assert.equal(t.status, 'draft');
  });

  test('locks for a base-tier store too — locking must not depend on shiftReports', async () => {
    const r = await makeRestaurant('starter');
    const now = new Date('2026-08-19T02:00:00.000Z');
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)), entries: [] });
    const { locked } = await lockYesterdayForAllRestaurants(now);
    assert.equal(locked, 1);
  });

  test('is safe to run twice', async () => {
    const r = await makeRestaurant('growth');
    const now = new Date('2026-08-19T02:00:00.000Z');
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)), entries: [] });
    await lockYesterdayForAllRestaurants(now);
    const second = await lockYesterdayForAllRestaurants(now);
    assert.equal(second.locked, 0);
  });

  // B2 (final review, blocking): the previous implementation derived a single
  // `yesterday` and locked only that date, so a draft older than yesterday —
  // the ordinary case of a manager backfilling last Sunday on Monday, or
  // later — stayed editable forever.
  test('locks a two-day-old draft too, not just yesterday', async () => {
    const r = await makeRestaurant('growth');
    const now = new Date('2026-08-19T02:00:00.000Z'); // 07:30 IST on the 19th
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 17)), entries: [] }); // 2 days old
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)), entries: [] }); // yesterday
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 19)), entries: [] }); // today

    const { locked } = await lockYesterdayForAllRestaurants(now);
    assert.equal(locked, 2);

    const twoDaysAgo = await DailyAttendance.findOne({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 17)) });
    const yesterday = await DailyAttendance.findOne({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)) });
    const today = await DailyAttendance.findOne({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 19)) });
    assert.equal(twoDaysAgo.status, 'locked');
    assert.equal(yesterday.status, 'locked');
    assert.equal(today.status, 'draft');
  });

  test('excludes a suspended restaurant, matching startDigestCron', async () => {
    const r = await makeRestaurant('growth');
    await Restaurant.updateOne({ _id: r._id }, { $set: { isSuspended: true } });
    const now = new Date('2026-08-19T02:00:00.000Z');
    await DailyAttendance.create({ restaurantId: r._id, date: new Date(Date.UTC(2026, 7, 18)), entries: [] });

    const { locked } = await lockYesterdayForAllRestaurants(now);
    assert.equal(locked, 0);
    const doc = await DailyAttendance.findOne({ restaurantId: r._id });
    assert.equal(doc.status, 'draft');
  });
});
