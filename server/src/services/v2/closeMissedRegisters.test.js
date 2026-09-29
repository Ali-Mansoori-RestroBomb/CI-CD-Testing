import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import DailyStock from '../../models/v2/DailyStock.js';
import Restaurant from '../../models/Restaurant.js';
import { closeMissedRegisters, isMissed, hourInTZ, previousYmd } from './closeMissedRegisters.js';

let mongod;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

const KOLKATA = 'Asia/Kolkata';   // UTC+5:30
const NEW_YORK = 'America/New_York';

describe('isMissed — the grace window', () => {
  // 2026-08-16T00:20:00Z is 05:50 on the 16th in Kolkata: past midnight,
  // before the 06:00 grace hour.
  const beforeGrace = new Date('2026-08-16T00:20:00Z');
  // ...and 00:40Z is 06:10, just past it.
  const afterGrace = new Date('2026-08-16T00:40:00Z');

  test("today's register is never missed", () => {
    assert.equal(isMissed('2026-08-16', afterGrace, KOLKATA), false);
  });

  test("yesterday's survives until the grace hour, then is missed", () => {
    // A late shift closing at 01:00 is still counting yesterday; closing it out
    // from under them would lose the count being typed.
    assert.equal(isMissed('2026-08-15', beforeGrace, KOLKATA), false);
    assert.equal(isMissed('2026-08-15', afterGrace, KOLKATA), true);
  });

  test('anything older than yesterday is missed with no grace left', () => {
    assert.equal(isMissed('2026-08-14', beforeGrace, KOLKATA), true);
  });

  test('the window is the OUTLET\'s local one, not the server\'s', () => {
    // Same instant. In Kolkata it is 05:50 on the 16th (before grace); in New
    // York it is 20:20 on the 15th, so the 15th is still TODAY and untouchable.
    assert.equal(isMissed('2026-08-15', beforeGrace, KOLKATA), false);
    assert.equal(isMissed('2026-08-15', beforeGrace, NEW_YORK), false);
    // Six hours later Kolkata has passed grace; New York is still on the 15th.
    const later = new Date('2026-08-16T06:00:00Z'); // 11:30 IST 16th / 02:00 EDT 16th
    assert.equal(isMissed('2026-08-15', later, KOLKATA), true);
    assert.equal(isMissed('2026-08-15', later, NEW_YORK), false); // 02:00, before 06:00
  });
});

describe('hourInTZ / previousYmd', () => {
  test('renders midnight as 0, not 24', () => {
    assert.equal(hourInTZ(new Date('2026-08-15T18:30:00Z'), KOLKATA), 0);
  });
  test('steps back across a month boundary', () => {
    assert.equal(previousYmd('2026-08-01'), '2026-07-31');
    assert.equal(previousYmd('2026-03-01'), '2026-02-28');
  });
});

describe('closeMissedRegisters', () => {
  let rid;
  beforeEach(async () => {
    await DailyStock.deleteMany({});
    await Restaurant.deleteMany({});
    const r = await Restaurant.create({
      name: 'Test', slug: `t${Date.now()}`, settings: { timezone: KOLKATA },
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9000000000', passwordHash: 'x' },
    });
    rid = r._id;
  });

  const mk = (date, status = 'draft') => DailyStock.create({
    restaurantId: rid, date: new Date(`${date}T00:00:00Z`), status,
    entries: [], submissions: [],
  });

  test('closes a stale draft, and writes NO stock consequence', async () => {
    const doc = await mk('2026-08-14');
    const res = await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') });
    assert.equal(res.closed, 1);
    const after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.status, 'missed');
    assert.ok(after.missedAt, 'records when it was closed unmarked');
    // The whole point: an auto-close must never move stock.
    assert.deepEqual(after.entries, []);
    assert.deepEqual(after.submissions, []);
  });

  test("leaves today's draft alone", async () => {
    const doc = await mk('2026-08-16');
    const res = await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') });
    assert.equal(res.closed, 0);
    assert.equal((await DailyStock.findById(doc._id).lean()).status, 'draft');
  });

  test('never touches a submitted register', async () => {
    const doc = await mk('2026-08-14', 'submitted');
    const res = await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') });
    assert.equal(res.closed, 0);
    assert.equal((await DailyStock.findById(doc._id).lean()).status, 'submitted');
  });

  test('is idempotent — a second sweep closes nothing more', async () => {
    await mk('2026-08-14');
    const now = new Date('2026-08-16T00:40:00Z');
    assert.equal((await closeMissedRegisters({ now })).closed, 1);
    assert.equal((await closeMissedRegisters({ now })).closed, 0);
  });

  test('an outlet with no timezone set falls back to Asia/Kolkata', async () => {
    await Restaurant.updateOne({ _id: rid }, { $unset: { 'settings.timezone': '' } });
    await mk('2026-08-14');
    const res = await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') });
    assert.equal(res.closed, 1);
  });
});
