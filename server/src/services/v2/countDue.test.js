import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Ingredient, due;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'countDueTest' });
  Ingredient = (await import('../../models/v2/Ingredient.js')).default;
  due = await import('./countDue.js');
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => { await Ingredient.deleteMany({}); });

const RID = new mongoose.Types.ObjectId();
const TZ = 'Asia/Kolkata';
/** A fixed "now": 2026-08-11 20:00 IST, i.e. an evening close. */
const NOW = new Date('2026-08-11T14:30:00.000Z');

const make = (fields) => Ingredient.create({ restaurantId: RID, unit: 'kg', ...fields });
const daysBefore = (n) => new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);

describe('isDue', () => {
  it('(a) a daily ingredient never counted is due', () => {
    assert.equal(due.isDue({ countCadence: 'daily', lastCountedAt: null }, NOW, TZ), true);
  });

  it('(b) a daily ingredient counted earlier the same business day is NOT due again', () => {
    // 2026-08-11 09:00 IST — same IST day as NOW
    const earlierToday = new Date('2026-08-11T03:30:00.000Z');
    assert.equal(due.isDue({ countCadence: 'daily', lastCountedAt: earlierToday }, NOW, TZ), false);
  });

  it('(c) a daily ingredient counted yesterday is due', () => {
    const yesterday = new Date('2026-08-10T14:30:00.000Z');
    assert.equal(due.isDue({ countCadence: 'daily', lastCountedAt: yesterday }, NOW, TZ), true);
  });

  it('(d) business day, not UTC day — 23:30 IST is still today, though it is already tomorrow in UTC terms for some zones', () => {
    // 2026-08-11 23:30 IST == 2026-08-11T18:00Z. Counting then, and asking at
    // 2026-08-11 20:00 IST, must read as the same business day.
    const lateToday = new Date('2026-08-11T18:00:00.000Z');
    assert.equal(due.isDue({ countCadence: 'daily', lastCountedAt: lateToday }, NOW, TZ), false);
  });

  it('(d2) less than 24h ago but across the IST midnight boundary IS due — the actual discriminator against a naive elapsed-time check', () => {
    // 2026-08-10T16:00:00.000Z == 21:30 IST the PREVIOUS evening, ~22.5h before NOW.
    // NOW's business day (2026-08-11 IST) starts at 2026-08-10T18:30:00.000Z; this
    // lastCountedAt is before that boundary, so it belongs to the prior business day
    // even though under 24 raw hours have elapsed. A `now - last < 24h` check would
    // wrongly answer "not due" here — see the countDue.test.js discrimination check
    // in task-3-report.md for the empirical proof.
    const acrossMidnight = new Date('2026-08-10T16:00:00.000Z');
    assert.equal(due.isDue({ countCadence: 'daily', lastCountedAt: acrossMidnight }, NOW, TZ), true);
  });

  it('(d3) crossed UTC midnight but stayed inside the same IST business day is NOT due — catches a UTC-calendar-day (or UTC-host local-day) stand-in for the business-day rule', () => {
    // 2026-08-10T20:00:00.000Z == 01:30 IST on Aug 11 — a different UTC calendar
    // date (Aug 10) from NOW's (Aug 11), but the same IST business day as NOW
    // (2026-08-11 IST), which starts at 2026-08-10T18:30:00.000Z. `(d2)` alone
    // cannot catch a naive "compare UTC calendar dates" check, because its own
    // last/now UTC dates happen to differ too, same as the IST business days —
    // it agrees with the correct rule for the wrong reason. This is the mirror
    // case: UTC dates disagree while the IST business day agrees.
    const crossedUtcMidnight = new Date('2026-08-10T20:00:00.000Z');
    assert.equal(due.isDue({ countCadence: 'daily', lastCountedAt: crossedUtcMidnight }, NOW, TZ), false);
  });

  it('(e) weekly is due at 7 days, not before', () => {
    assert.equal(due.isDue({ countCadence: 'weekly', lastCountedAt: daysBefore(6) }, NOW, TZ), false);
    assert.equal(due.isDue({ countCadence: 'weekly', lastCountedAt: daysBefore(7) }, NOW, TZ), true);
  });

  it('(f) monthly is due at 30 days, not before', () => {
    assert.equal(due.isDue({ countCadence: 'monthly', lastCountedAt: daysBefore(29) }, NOW, TZ), false);
    assert.equal(due.isDue({ countCadence: 'monthly', lastCountedAt: daysBefore(30) }, NOW, TZ), true);
  });

  it('(g) never is never due, however long it has been', () => {
    assert.equal(due.isDue({ countCadence: 'never', lastCountedAt: null }, NOW, TZ), false);
    assert.equal(due.isDue({ countCadence: 'never', lastCountedAt: daysBefore(400) }, NOW, TZ), false);
  });

  it('(h) an unset cadence falls back to weekly, the schema default', () => {
    assert.equal(due.isDue({ lastCountedAt: daysBefore(8) }, NOW, TZ), true);
    assert.equal(due.isDue({ lastCountedAt: daysBefore(1) }, NOW, TZ), false);
  });
});

describe('dueIngredients', () => {
  it('(i) returns only what is due, and only this restaurant\'s', async () => {
    await make({ name: 'Paneer', countCadence: 'daily', location: 'walk-in' });
    await make({ name: 'Rice', countCadence: 'never', location: 'dry-store' });
    await make({ name: 'Cloves', countCadence: 'monthly', lastCountedAt: daysBefore(2), location: 'dry-store' });
    await Ingredient.create({ restaurantId: new mongoose.Types.ObjectId(), name: 'Theirs', unit: 'kg', countCadence: 'daily' });

    const rows = await due.dueIngredients(RID, { now: NOW, timeZone: TZ });
    assert.deepEqual(rows.map((r) => r.name), ['Paneer']);
  });

  it('(j) inactive ingredients are excluded', async () => {
    await make({ name: 'Retired', countCadence: 'daily', isActive: false });
    const rows = await due.dueIngredients(RID, { now: NOW, timeZone: TZ });
    assert.equal(rows.length, 0);
  });

  it('(k) ordered by location then name, so counting is one pass per shelf', async () => {
    await make({ name: 'Yoghurt', countCadence: 'daily', location: 'walk-in' });
    await make({ name: 'Atta', countCadence: 'daily', location: 'dry-store' });
    await make({ name: 'Butter', countCadence: 'daily', location: 'walk-in' });
    await make({ name: 'Gin', countCadence: 'daily', location: 'bar' });

    const rows = await due.dueIngredients(RID, { now: NOW, timeZone: TZ });
    assert.deepEqual(rows.map((r) => `${r.location}/${r.name}`), [
      'bar/Gin', 'dry-store/Atta', 'walk-in/Butter', 'walk-in/Yoghurt',
    ]);
  });
});
