import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import DailyStock from '../../models/v2/DailyStock.js';
import Restaurant from '../../models/Restaurant.js';
import Ingredient from '../../models/v2/Ingredient.js';
import StockLog from '../../models/v2/StockLog.js';
import * as ledger from './stockLedger.service.js';
import { closeMissedRegisters, isDue, minutesInTZ, hourInTZ, previousYmd } from './closeMissedRegisters.js';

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

describe('isDue — the end-of-day close time', () => {
  const THREE = 180;
  // 2026-08-15T21:20:00Z is 02:50 on the 16th in Kolkata; 21:40Z is 03:10.
  const before3 = new Date('2026-08-15T21:20:00Z');
  const after3 = new Date('2026-08-15T21:40:00Z');

  test("today's register is never due", () => {
    assert.equal(isDue('2026-08-16', after3, KOLKATA, THREE), false);
  });
  test("yesterday's waits for 03:00, then is due", () => {
    assert.equal(isDue('2026-08-15', before3, KOLKATA, THREE), false);
    assert.equal(isDue('2026-08-15', after3, KOLKATA, THREE), true);
  });
  test('a later business-day start moves the close', () => {
    assert.equal(isDue('2026-08-15', after3, KOLKATA, 5 * 60 + 30), false);
    assert.equal(isDue('2026-08-15', new Date('2026-08-16T00:05:00Z'), KOLKATA, 5 * 60 + 30), true); // 05:35
  });
  test('anything older than yesterday is due at once', () => {
    assert.equal(isDue('2026-08-14', before3, KOLKATA, THREE), true);
  });
  test("the window is the OUTLET's local one", () => {
    assert.equal(isDue('2026-08-15', after3, NEW_YORK, THREE), false); // still the 15th in New York
  });
  test('minutesInTZ renders midnight as 0', () => {
    assert.equal(minutesInTZ(new Date('2026-08-15T18:30:00Z'), KOLKATA), 0);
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
    await Ingredient.deleteMany({});
    await StockLog.deleteMany({});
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
    assert.equal(res.missed, 1);
    assert.equal(res.autoClosed, 0);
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

  const mkCounted = async (date, { counted = 8, openedAt = new Date('2026-08-14T03:00:00Z') } = {}) => {
    const ing = await Ingredient.create({ restaurantId: rid, name: `Milk${Math.random()}`, unit: 'litre', countCadence: 'daily' });
    await ledger.applyStockChange(rid, [{ ingredientId: ing._id, delta: 10 }], { type: 'purchase' });
    const doc = await DailyStock.create({
      restaurantId: rid, date: new Date(`${date}T00:00:00Z`), openedAt,
      entries: [{ ingredientId: ing._id, unit: 'litre', opening: 10, counted, countedAt: openedAt, purchasesAtCount: 0, theoreticalAtCount: 0 }],
    });
    return { doc, ing };
  };

  test('(a) a counted draft past its close time is auto-closed and its counts applied', async () => {
    const { doc, ing } = await mkCounted('2026-08-14');
    const res = await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') });
    assert.equal(res.autoClosed, 1);
    assert.equal(res.missed, 0);
    const after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.status, 'submitted');
    assert.ok(after.autoClosedAt);
    assert.equal(after.entries[0].varianceReason, 'not_explained');
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 8);
    assert.equal((await ledger.verifyLedgerInvariant(rid)).ok, true);
  });

  test('(b) an empty draft (no counts) is still marked missed, with no stock movement', async () => {
    const ing = await Ingredient.create({ restaurantId: rid, name: 'Rice', unit: 'kg', countCadence: 'daily' });
    const doc = await DailyStock.create({
      restaurantId: rid, date: new Date('2026-08-14T00:00:00Z'),
      entries: [{ ingredientId: ing._id, unit: 'kg', opening: 0 }],
    });
    const res = await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') });
    assert.equal(res.missed, 1);
    assert.equal((await DailyStock.findById(doc._id).lean()).status, 'missed');
    assert.equal(await StockLog.countDocuments({ referenceType: 'daily_stock' }), 0);
  });

  test("(c) yesterday's counted draft is left alone before the close time", async () => {
    const { doc } = await mkCounted('2026-08-15');
    const res = await closeMissedRegisters({ now: new Date('2026-08-15T21:20:00Z') }); // 02:50 IST
    assert.equal(res.closed, 0);
    assert.equal((await DailyStock.findById(doc._id).lean()).status, 'draft');
  });

  test('(d) businessDayStart moves the close time per outlet', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'settings.businessDayStart': '05:00' } });
    const { doc } = await mkCounted('2026-08-15');
    assert.equal((await closeMissedRegisters({ now: new Date('2026-08-15T23:00:00Z') })).closed, 0); // 04:30 IST
    assert.equal((await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') })).closed, 1); // 06:10 IST
    assert.equal((await DailyStock.findById(doc._id).lean()).status, 'submitted');
  });

  test('(e) a suspended outlet is skipped', async () => {
    await Restaurant.updateOne({ _id: rid }, { $set: { isSuspended: true } });
    const { doc } = await mkCounted('2026-08-14');
    assert.equal((await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') })).closed, 0);
    assert.equal((await DailyStock.findById(doc._id).lean()).status, 'draft');
  });

  test('(f) two sweeps at once close it once, with one set of ledger rows', async () => {
    await mkCounted('2026-08-14');
    const now = new Date('2026-08-16T00:40:00Z');
    const [a, b] = await Promise.all([closeMissedRegisters({ now }), closeMissedRegisters({ now })]);
    assert.equal(a.autoClosed + b.autoClosed, 1);
    assert.equal(await StockLog.countDocuments({ referenceType: 'daily_stock' }), 1);
  });

  test('(g) a failure while applying leaves the draft intact, and the next sweep succeeds', async (t) => {
    const { doc } = await mkCounted('2026-08-14');
    const now = new Date('2026-08-16T00:40:00Z');
    const m = t.mock.method(StockLog, 'insertMany', async () => { throw new Error('boom'); });
    const first = await closeMissedRegisters({ now });
    assert.equal(first.failed, 1);
    let after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.status, 'draft');
    assert.equal(after.entries[0].counted, 8, 'the count survives');
    m.mock.restore();
    const second = await closeMissedRegisters({ now });
    assert.equal(second.autoClosed, 1);
    after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.status, 'submitted');
  });

  test('(h) I3a: one outlet with an invalid timezone does not abort the sweep for the others', async () => {
    const bad = await Restaurant.create({
      name: 'Bad TZ', slug: `b${Date.now()}`, settings: { timezone: 'Not/AZone' },
      owner: { name: 'O', email: `b${Date.now()}@x.com`, phone: '9000000001', passwordHash: 'x' },
    });
    await DailyStock.create({ restaurantId: bad._id, date: new Date('2026-08-14T00:00:00Z'), entries: [] });
    const good = await mk('2026-08-14');
    const res = await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') });
    assert.equal(res.failed, 1);
    assert.equal(res.missed, 1);
    assert.equal((await DailyStock.findById(good._id).lean()).status, 'missed');
  });

  test('(i) I3b: a count PATCHed after the sweep read its drafts is the one applied', async (t) => {
    const { doc, ing } = await mkCounted('2026-08-14', { counted: 8 });
    const realFind = DailyStock.find.bind(DailyStock);
    t.mock.method(DailyStock, 'find', async (...args) => {
      const drafts = await realFind(...args);
      // A late save lands after the sweep's up-front read, before its claim.
      await DailyStock.updateOne({ _id: doc._id }, { $set: { 'entries.0.counted': 6 } });
      return drafts;
    });
    const res = await closeMissedRegisters({ now: new Date('2026-08-16T00:40:00Z') });
    assert.equal(res.autoClosed, 1);
    assert.equal((await Ingredient.findById(ing._id).lean()).stock, 6, 'the later count (6), not the stale one (8)');
    const after = await DailyStock.findById(doc._id).lean();
    assert.equal(after.entries[0].counted, 6);
    assert.equal((await ledger.verifyLedgerInvariant(rid)).ok, true);
  });
});
