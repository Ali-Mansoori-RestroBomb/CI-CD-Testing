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
});
