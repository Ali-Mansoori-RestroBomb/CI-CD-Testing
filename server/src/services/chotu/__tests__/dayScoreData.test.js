// B2.2 (#203): the day-score data adapter, against a fixture store with seven
// seeded business days and four weeks of history behind them.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, Order, ShiftReport, Review, Complaint, DailyAttendance;
let loadDayFacts, dayScoreFor, mayShowDayScore, resolveScope;

before(async () => {
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  Restaurant = (await import('../../../models/Restaurant.js')).default;
  Order = (await import('../../../models/Order.js')).default;
  ShiftReport = (await import('../../../models/ShiftReport.js')).default;
  Review = (await import('../../../models/Review.js')).default;
  Complaint = (await import('../../../models/Complaint.js')).default;
  DailyAttendance = (await import('../../../models/DailyAttendance.js')).default;
  ({ loadDayFacts, dayScoreFor, mayShowDayScore } = await import('../dayScoreData.js'));
  ({ resolveScope } = await import('../scope.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

const oid = () => new mongoose.Types.ObjectId();

/** An IST wall-clock time as a UTC instant. `ist('2026-10-17', '00:30')`. */
const ist = (ymd, hhmm) => new Date(`${ymd}T${hhmm}:00+05:30`);

const mkStore = (name, extra = {}) => Restaurant.create({
  name,
  slug: `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
  plan: { tier: 'growth', isActive: true },
  flags: { chotuNotes: true, hrms: true },
  settings: { timezone: 'Asia/Kolkata', businessDayStart: '04:00' },
  ...extra,
});

/**
 * Settled bills, inserted raw: Order's pre-save stamps tokenMintedAt with the
 * real clock, which would file every fixture on today.
 */
/**
 * Every fixture bill needs its own `orderNumber`, even though nothing here
 * reads one.
 *
 * Orders carry a UNIQUE index on (restaurantId, orderNumber), and importing
 * the model after `mongoose.connect` schedules that index to build in the
 * background. Two bills with no order number are a duplicate `null` pair, so
 * this file was racing its own index build: inserts win and it passes, the
 * index wins and the whole suite dies on E11000. Alone it usually won; in a
 * long run it usually lost, which is exactly the shape that gets written off
 * as "flaky infra" and left alone.
 */
let billNo = 0;
const sales = (restaurantId, at, total, extra = {}) => Order.collection.insertOne({
  restaurantId, orderNumber: `FIX-${++billNo}`, orderType: 'counter', status: 'served', total,
  payment: { status: 'paid', paidAt: at }, tokenMintedAt: at, createdAt: at, updatedAt: at,
  ...extra,
});

const shift = (restaurantId, openedAt, closedAt, extra = {}) => ShiftReport.create({
  restaurantId, shiftDate: openedAt, openedAt, closedAt, status: 'closed', ...extra,
});

const review = (restaurantId, at, stars) => Review.collection.insertOne({
  restaurantId, orderId: oid(), dishRatings: stars.map((s) => ({ menuItemId: oid(), stars: s })),
  status: 'approved', createdAt: at, updatedAt: at,
});

const complaint = (restaurantId, at) => Complaint.collection.insertOne({
  restaurantId, orderId: oid(), category: 'food', status: 'open', createdAt: at, updatedAt: at,
});

const register = (restaurantId, ymd, statuses) => DailyAttendance.create({
  restaurantId, date: new Date(`${ymd}T00:00:00Z`),
  entries: statuses.map((status) => ({ staffId: oid(), status })),
});

/** Four weeks of ₹10,000 days, one bill at 13:00 IST, ending the day before `firstYmd`. */
async function history(restaurantId, firstYmd, days = 28) {
  const first = new Date(`${firstYmd}T00:00:00Z`);
  for (let i = 1; i <= days; i += 1) {
    const ymd = new Date(first.getTime() - i * 86400000).toISOString().slice(0, 10);
    await sales(restaurantId, ist(ymd, '13:00'), 10000);
  }
}

describe('fixture store, seven seeded days (Mon 12 Oct – Sun 18 Oct 2026)', () => {
  let store;
  const expected = {};

  before(async () => {
    store = await mkStore('sipkush');
    const r = store._id;
    await history(r, '2026-10-12');

    // D1 Mon — an ordinary day, nothing else happened.
    await sales(r, ist('2026-10-12', '13:00'), 10000);
    await shift(r, ist('2026-10-12', '10:00'), ist('2026-10-12', '23:00'));
    expected['2026-10-12'] = { score: 3, codes: ['sales_ok', 'nothing_wrong'] };

    // D2 Tue — busiest night: 20% up and closed at 01:00. The late close is
    // named but forgiven, and it lands on Tuesday, not Wednesday.
    await sales(r, ist('2026-10-13', '13:00'), 12000);
    await shift(r, ist('2026-10-13', '10:00'), ist('2026-10-14', '01:00'));
    expected['2026-10-13'] = { score: 5, codes: ['sales_up', 'late_close'] };

    // D3 Wed — flat sales, 2 complaints and one 1-2 star review (avg 1.5).
    // A 4-star review and a 2.5 average do not count as low.
    await sales(r, ist('2026-10-14', '13:00'), 10000);
    await complaint(r, ist('2026-10-14', '14:00'));
    await complaint(r, ist('2026-10-14', '20:00'));
    await review(r, ist('2026-10-14', '15:00'), [1, 2]);
    await review(r, ist('2026-10-14', '16:00'), [4]);
    await review(r, ist('2026-10-14', '17:00'), [2, 3]);
    expected['2026-10-14'] = { score: 2, codes: ['sales_ok', 'complaints'], complaints: 2, lowReviews: 1 };

    // D4 Thu — 30% down and two staff absent. Leave and week-off are planned,
    // not absences.
    await sales(r, ist('2026-10-15', '13:00'), 7000);
    await register(r, '2026-10-15', ['present', 'absent', 'absent', 'leave', 'week_off']);
    expected['2026-10-15'] = { score: 1, codes: ['sales_down', 'absences'], absences: 2 };

    // D5 Fri — ₹10,000 of which ₹3,000 settled at 00:30 Saturday. With the
    // store's 04:00 business-day start that is Friday's money, and the 01:00
    // close is Friday's close: one right day, not two wrong ones.
    await sales(r, ist('2026-10-16', '20:00'), 7000);
    await sales(r, ist('2026-10-17', '00:30'), 3000);
    await shift(r, ist('2026-10-16', '10:00'), ist('2026-10-17', '01:00'));
    expected['2026-10-16'] = { score: 2, codes: ['sales_ok', 'late_close'], netSales: 10000 };

    // D6 Sat — 6% up. The real close is 23:00; the boundary cron auto-closing a
    // forgotten drawer at 04:00 is not the shop closing late.
    await sales(r, ist('2026-10-17', '13:00'), 10600);
    await shift(r, ist('2026-10-17', '10:00'), ist('2026-10-17', '23:00'));
    await shift(r, ist('2026-10-17', '18:00'), ist('2026-10-18', '04:00'), { autoClosed: true });
    expected['2026-10-17'] = { score: 4, codes: ['sales_up', 'nothing_wrong'], netSales: 10600 };

    // D7 Sun — 5% down. HR is on but nobody filled the register: that is
    // "unknown", never "nobody was absent".
    await sales(r, ist('2026-10-18', '13:00'), 9500);
    expected['2026-10-18'] = { score: 3, codes: ['sales_ok', 'nothing_wrong'], attendanceEnabled: false };

    // Noise that must not leak into any day: another store's bill, a cancelled
    // bill, an unpaid bill.
    const other = await mkStore('neighbour');
    await sales(other._id, ist('2026-10-12', '13:00'), 99999);
    await sales(r, ist('2026-10-12', '14:00'), 5000, { status: 'cancelled' });
    await sales(r, ist('2026-10-12', '15:00'), 5000, { payment: { status: 'pending' } });
  });

  for (const ymd of ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18']) {
    test(`${ymd} scores as seeded`, async () => {
      const out = await dayScoreFor(store, ymd);
      const want = expected[ymd];
      assert.equal(out.businessDay, ymd);
      assert.equal(out.score, want.score, JSON.stringify(out));
      assert.deepEqual(out.reasons.map((x) => x.code), want.codes);
      for (const k of ['complaints', 'lowReviews', 'absences', 'netSales', 'attendanceEnabled']) {
        if (k in want) assert.equal(out.facts[k], want[k], k);
      }
    });
  }

  test('the weekday median is the same weekday over the four weeks before', async () => {
    const f = await loadDayFacts(store, '2026-10-16');
    assert.equal(f.weekdayMedian, 10000);
  });

  test('the 00:30 bill is not counted again on Saturday', async () => {
    const f = await loadDayFacts(store, '2026-10-17');
    assert.equal(f.netSales, 10600);
  });

  test('closedAt is the store-local wall clock (what dayScore reads in UTC)', async () => {
    const f = await loadDayFacts(store, '2026-10-16');
    assert.equal(f.closedAt.toISOString(), '2026-10-17T01:00:00.000Z');
  });

  test('stock-outs are reported missing, not zero, until an availability log exists', async () => {
    const f = await loadDayFacts(store, '2026-10-12');
    assert.equal(f.topDishStockOuts, 0);
    assert.deepEqual(f.missing, ['stock_outs']);
  });

  test('an injected stock-out source is used and passed the business window', async () => {
    let seen;
    const out = await dayScoreFor(store, '2026-10-12', {
      stockOuts: async (ctx) => { seen = ctx; return 2; },
    });
    assert.equal(out.facts.topDishStockOuts, 2);
    assert.deepEqual(out.facts.missing, []);
    assert.equal(seen.start.toISOString(), ist('2026-10-12', '04:00').toISOString());
    assert.equal(seen.end.toISOString(), ist('2026-10-13', '04:00').toISOString());
    assert.equal(out.score, 2); // 3 - 0.5 for two stock-outs, rounded against the day
  });
});

describe('business-day start is the store\'s own', () => {
  test('a midnight-cut store files the 00:30 bill and the 01:00 close on the next day', async () => {
    const s = await mkStore('midnight', { settings: { timezone: 'Asia/Kolkata', businessDayStart: '00:00' } });
    await sales(s._id, ist('2026-10-16', '20:00'), 7000);
    await sales(s._id, ist('2026-10-17', '00:30'), 3000);
    await shift(s._id, ist('2026-10-16', '10:00'), ist('2026-10-17', '01:00'));
    const fri = await loadDayFacts(s, '2026-10-16');
    const sat = await loadDayFacts(s, '2026-10-17');
    assert.equal(fri.netSales, 7000);
    assert.equal(sat.netSales, 3000);
    // The shift opened on Friday, so its close is still Friday's.
    assert.equal(fri.closedAt.toISOString(), '2026-10-17T01:00:00.000Z');
    assert.equal(sat.closedAt, null);
  });
});

describe('history', () => {
  test('a new store has no weekday median and scores as no_history', async () => {
    const s = await mkStore('fresh');
    await sales(s._id, ist('2026-10-12', '13:00'), 4000);
    const out = await dayScoreFor(s, '2026-10-12');
    assert.equal(out.facts.weekdayMedian, null);
    assert.equal(out.reasons[0].code, 'no_history');
  });

  test('one closed week does not erase the median', async () => {
    const s = await mkStore('diwali');
    // Mondays 21 Sep, 28 Sep, 5 Oct traded; 14 Sep the shop was shut.
    for (const [ymd, t] of [['2026-09-21', 8000], ['2026-09-28', 10000], ['2026-10-05', 12000]]) {
      await sales(s._id, ist(ymd, '13:00'), t);
    }
    const f = await loadDayFacts(s, '2026-10-12');
    assert.equal(f.weekdayMedian, 10000);
  });

  test('a single traded week is not a median', async () => {
    const s = await mkStore('oneweek');
    await sales(s._id, ist('2026-10-05', '13:00'), 10000);
    const f = await loadDayFacts(s, '2026-10-12');
    assert.equal(f.weekdayMedian, null);
  });
});

describe('attendance', () => {
  test('with HR off, a register is not read', async () => {
    const s = await mkStore('nohr', { flags: { chotuNotes: true, hrms: false } });
    await register(s._id, '2026-10-12', ['absent', 'absent']);
    const f = await loadDayFacts(s, '2026-10-12');
    assert.equal(f.attendanceEnabled, false);
    assert.equal(f.absences, 0);
  });
});

describe('gates', () => {
  test('flag off: no score', async () => {
    const s = await mkStore('off', { flags: { chotuNotes: false } });
    assert.equal(await dayScoreFor(s, '2026-10-12'), null);
  });

  test('flag on without chotuFull (light tier): no score', async () => {
    const s = await mkStore('light', { plan: { tier: 'starter', isActive: true } });
    assert.equal(await dayScoreFor(s, '2026-10-12'), null);
  });

  test('a malformed business day is refused', async () => {
    const s = await mkStore('bad');
    await assert.rejects(() => dayScoreFor(s, '12-10-2026'), /businessDay/);
  });
});

describe('scope (C9)', () => {
  const outlet = String(oid());
  test('the owner may see the day score', () => {
    assert.equal(mayShowDayScore(resolveScope({ role: 'owner', outletId: outlet }), outlet), true);
  });
  test('a cashier, whom the app does not show Reports, may not', () => {
    assert.equal(mayShowDayScore(resolveScope({ role: 'cashier', outletId: outlet }), outlet), false);
  });
  test('another outlet\'s score is refused even to its manager', () => {
    assert.equal(mayShowDayScore(resolveScope({ role: 'manager', outletId: outlet }), String(oid())), false);
  });
});
