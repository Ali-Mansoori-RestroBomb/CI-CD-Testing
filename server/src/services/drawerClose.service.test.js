/**
 * Auto day-close: a drawer left open past the business-day boundary is closed
 * automatically AT the boundary, flagged autoClosed, with the same math as a
 * manual close. Orders punched after the boundary belong to the next drawer.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Order, Expense, Restaurant, svc;
before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  ({ default: ShiftReport } = await import('../models/ShiftReport.js'));
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Expense } = await import('../models/Expense.js'));
  ({ default: Restaurant } = await import('../models/Restaurant.js'));
  await import('../models/ExpenseCategory.js');
  await import('../models/PurchaseOrder.js');
  svc = await import('./drawerClose.service.js');
});
after(async () => { await mongoose.disconnect(); await mem.stop(); });
beforeEach(async () => { await Promise.all([ShiftReport.deleteMany({}), Order.deleteMany({}), Expense.deleteMany({}), Restaurant.deleteMany({})]); });

async function seedRestaurant(businessDayStart, autoDayClose = true) {
  const uniq = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  return Restaurant.create({
    name: 'AutoClose Cafe', slug: 'ac-' + uniq,
    owner: { name: 'O', email: `o-${uniq}@x.c`, phone: '1', passwordHash: 'h' },
    settings: {
      ...(businessDayStart ? { businessDayStart } : {}),
      ...(autoDayClose === undefined ? {} : { cashRegister: { autoDayClose } }),
    },
  });
}

// IST helper: today (IST) at HH:MM, on any host clock (mirrors how openShift computes the boundary).
const IST_MS = 330 * 60000;
const DAY_MS = 86400000;
const at = (dayOffset, h, m = 0) => new Date(
  Math.floor((Date.now() + IST_MS) / DAY_MS) * DAY_MS - IST_MS + dayOffset * DAY_MS + (h * 60 + m) * 60000,
);

describe('businessDayStartFor', () => {
  it('returns the most recent boundary at or before now', () => {
    const now = at(0, 10);
    assert.equal(+svc.businessDayStartFor(now, 0), +at(0, 0), 'midnight offset');
    assert.equal(+svc.businessDayStartFor(now, 360), +at(0, 6), '6am offset, after 6am');
    const early = at(0, 4);
    assert.equal(+svc.businessDayStartFor(early, 360), +at(-1, 6), '4am is still yesterday\'s business day');
  });
});

/**
 * Review round 2, NEW-C: businessDayStartFor reads `now` through the host
 * PROCESS's own local clock (`setHours`) — correct only when the server
 * happens to run in IST, which nothing in the deploy actually pins (no
 * `server/.env.example` entry, no Dockerfile, no PM2 config, no
 * `process.env.TZ`). businessDateIST exists so the ops-checklist date can be
 * computed from a real instant WITHOUT that assumption: it reasons
 * explicitly in Asia/Kolkata via `Intl`'s `timeZone` option, the same
 * mechanism `todayIST()` (opsAutoSatisfy.service.js) already relies on for
 * host-independence.
 *
 * Every instant below is written as a fixed UTC ISO string (never `new
 * Date()`/`at()`, which read the host clock) specifically so these tests are
 * independent of both the host's timezone AND the moment they happen to run.
 */
describe('businessDateIST', () => {
  it('an instant AFTER the business-day boundary belongs to that calendar day', () => {
    // 2026-08-11 18:00 IST, businessDayStart 05:00 (300min) — well after the
    // boundary.
    assert.equal(svc.businessDateIST(new Date('2026-08-11T12:30:00.000Z'), 300), '2026-08-11');
  });

  it('an instant BEFORE the business-day boundary belongs to the PREVIOUS calendar day', () => {
    // 2026-08-11 04:00 IST, businessDayStart 05:00 (300min) — one hour short
    // of the boundary, so this is still 08-10's business day.
    assert.equal(svc.businessDateIST(new Date('2026-08-10T22:30:00.000Z'), 300), '2026-08-10');
  });

  it("matches the reviewer's own example: a 16:00 IST close against a 05:00 boundary is the SAME calendar day", () => {
    assert.equal(svc.businessDateIST(new Date('2026-08-12T10:30:00.000Z'), 300), '2026-08-12');
  });

  it('defaults the offset to midnight (0) when the outlet has no businessDayStart set', () => {
    // 00:05 IST on the 13th — one minute is enough to prove it isn't rolling
    // back to the 12th when offsetMin is omitted.
    assert.equal(svc.businessDateIST(new Date('2026-08-12T18:35:00.000Z')), '2026-08-13');
  });

  it('is independent of the host process timezone: spawned fresh under TZ=UTC, still answers in IST', async () => {
    // The strongest form of this proof: not "I reasoned it must be
    // TZ-independent" but a genuinely separate Node process, its own default
    // timezone forced to UTC, importing the real module fresh and computing
    // the same case as the first test above. If businessDateIST ever
    // regressed to server-local arithmetic (the exact NEW-C defect), this
    // resolves to '2026-08-10' instead — a full day early — on a UTC host.
    const { execFileSync } = await import('node:child_process');
    const moduleHref = new URL('./drawerClose.service.js', import.meta.url).href;
    const script = `import('${moduleHref}').then((m) => { process.stdout.write(m.businessDateIST(new Date('2026-08-11T04:30:00.000Z'), 300)); });`;
    const out = execFileSync(process.execPath, ['-e', script], {
      env: { ...process.env, TZ: 'UTC' },
      encoding: 'utf8',
    });
    assert.equal(out, '2026-08-11');
  });
});

/**
 * The server runs in UTC. A 09:00 business day read through the host clock is
 * 09:00 UTC = 14:30 IST, so the sweep closed every 09:00-23:00 outlet's drawer at
 * 14:30 in the middle of service. Instants are fixed UTC strings and each case
 * runs in a fresh process under TZ=UTC, so a host in IST cannot hide a regression.
 */
describe('businessDayStartFor on a UTC host', () => {
  const underUtc = async (nowIso, offsetMin) => {
    const { execFileSync } = await import('node:child_process');
    const moduleHref = new URL('./drawerClose.service.js', import.meta.url).href;
    const script = `import('${moduleHref}').then((m) => { process.stdout.write(m.businessDayStartFor(new Date('${nowIso}'), ${offsetMin}).toISOString()); process.exit(0); });`;
    return execFileSync(process.execPath, ['-e', script], { env: { ...process.env, TZ: 'UTC' }, encoding: 'utf8' });
  };

  it('a 09:00 start is 09:00 IST, not 14:30 IST', async () => {
    // 15:00 IST on 3 Nov, 09:00 start → today 09:00 IST (03:30Z).
    assert.equal(await underUtc('2026-11-03T09:30:00.000Z', 540), '2026-11-03T03:30:00.000Z');
  });

  it('before the start it is still the previous business day', async () => {
    // 08:00 IST on 3 Nov, 09:00 start → 2 Nov 09:00 IST.
    assert.equal(await underUtc('2026-11-03T02:30:00.000Z', 540), '2026-11-02T03:30:00.000Z');
  });

  it('a midnight start is IST midnight, across the UTC date change', async () => {
    // 01:00 IST on 3 Nov is still 2 Nov in UTC → 3 Nov 00:00 IST.
    assert.equal(await underUtc('2026-11-02T19:30:00.000Z', 0), '2026-11-02T18:30:00.000Z');
  });
});

describe('autoCloseOverdueDrawers', () => {
  it('leaves a forgotten drawer open when the outlet has auto-close off', async () => {
    const r = await seedRestaurant('06:00', false);
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(-1, 10), openedAt: at(-1, 10), windowFrom: at(-1, 10), openingFloat: 0 });

    assert.equal((await svc.autoCloseOverdueDrawers(at(0, 8))).length, 0);
    assert.equal((await ShiftReport.findOne({ restaurantId: r._id }).lean()).status, 'open');
  });

  it('auto-close is off for an outlet that never set it', async () => {
    const uniq = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
    const r = await Restaurant.create({
      name: 'Default Cafe', slug: 'df-' + uniq,
      owner: { name: 'O', email: `o-${uniq}@x.c`, phone: '1', passwordHash: 'h' },
    });
    // A store saved before this setting existed has no value at all, not false.
    await Restaurant.collection.updateOne({ _id: r._id }, { $unset: { 'settings.cashRegister.autoDayClose': '' } });
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(-2, 10), openedAt: at(-2, 10), windowFrom: at(-2, 10), openingFloat: 0 });

    assert.equal((await svc.autoCloseOverdueDrawers(at(0, 8))).length, 0);
    assert.equal(r.settings.cashRegister.autoDayClose, false, 'schema default is off');
  });

  it('leaves a drawer opened at 09:05 IST open all day on a 09:00 outlet', async () => {
    const r = await seedRestaurant('09:00');
    const openedAt = new Date('2026-11-03T03:35:00.000Z'); // 09:05 IST
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: openedAt, openedAt, windowFrom: openedAt, openingFloat: 0 });

    // 14:35 IST and 22:55 IST, both inside the outlet's trading hours.
    assert.equal((await svc.autoCloseOverdueDrawers(new Date('2026-11-03T09:05:00.000Z'))).length, 0);
    assert.equal((await svc.autoCloseOverdueDrawers(new Date('2026-11-03T17:25:00.000Z'))).length, 0);
    assert.equal((await ShiftReport.findOne({ restaurantId: r._id }).lean()).status, 'open');
  });

  it("does not close today's drawer because its window reaches back into yesterday", async () => {
    // Drawers opened before the IST fix carry a windowFrom computed from the wrong
    // boundary: opened 09:05 today, window starting at last night's close.
    const r = await seedRestaurant('09:00');
    const openedAt = new Date('2026-11-03T03:35:00.000Z'); // 09:05 IST
    const windowFrom = new Date('2026-11-02T17:30:00.000Z'); // 23:00 IST the night before
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: openedAt, openedAt, windowFrom, openingFloat: 0 });

    assert.equal((await svc.autoCloseOverdueDrawers(new Date('2026-11-03T09:35:00.000Z'))).length, 0);
    assert.equal((await ShiftReport.findOne({ restaurantId: r._id }).lean()).status, 'open');
  });

  it('closes yesterday\'s forgotten drawer AT the boundary with the right totals', async () => {
    const r = await seedRestaurant('06:00');
    // Drawer opened yesterday 10:00, never closed.
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(-1, 10), openedAt: at(-1, 10), windowFrom: at(-1, 10), openingFloat: 500, openedByName: 'Ramesh' });
    // In-window cash order + a post-boundary order (this morning 07:00) that must NOT count.
    await Order.create({ restaurantId: r._id, orderNumber: 'ORD-IN', orderType: 'counter', total: 400, paymentMethod: 'cash', status: 'served', createdAt: at(-1, 20) });
    await Order.create({ restaurantId: r._id, orderNumber: 'ORD-NEXT', orderType: 'counter', total: 999, paymentMethod: 'cash', status: 'served', createdAt: at(0, 7) });

    const closed = await svc.autoCloseOverdueDrawers(at(0, 8));
    assert.equal(closed.length, 1);

    const report = await ShiftReport.findOne({ restaurantId: r._id }).lean();
    assert.equal(report.status, 'closed');
    assert.equal(report.autoClosed, true);
    assert.equal(+new Date(report.closedAt), +at(0, 6), 'closed AT the 6am boundary, not at cron time');
    assert.equal(report.totalRevenue, 400, 'post-boundary order excluded');
    assert.equal(report.paymentSummary.cash.expected, 500 + 400);
    assert.equal(report.paymentSummary.cash.variance, 0, 'no counted cash — variance not implied');
    assert.equal(report.closedByName, 'Auto day-close');
    assert.equal(report.openedByName, 'Ramesh', 'opener is preserved');
  });

  it('a split-tender bill raises expected cash by ONLY its cash portion', async () => {
    const r = await seedRestaurant('06:00');
    const shiftStart = at(-1, 10);
    const shiftEnd = at(0, 6);
    // ₹247 split: ₹100 cash + ₹147 UPI (top-level collapses to 'manual').
    await Order.create({
      restaurantId: r._id, orderNumber: 'ORD-SPLIT', orderType: 'counter',
      total: 247, paymentMethod: 'manual', status: 'served', createdAt: at(-1, 20),
      payment: { status: 'paid', split: [{ method: 'cash', amount: 100 }, { method: 'upi', amount: 147 }] },
    });
    const fields = await svc.buildCloseReportFields(r._id, { shiftStart, shiftEnd, openingFloat: 500, actualCash: 0 });
    // Expected cash = float 500 + cash slice 100 (NOT the whole ₹247).
    assert.equal(fields.paymentSummary.cash.expected, 600, 'only the ₹100 cash slice hits the drawer');
    assert.equal(fields.paymentSummary.upi.total, 147, 'UPI slice tracked separately');
    assert.equal(fields.totalRevenue, 247, 'full bill still counts as revenue');
  });

  it('leaves a drawer opened in the CURRENT business day alone', async () => {
    const r = await seedRestaurant('06:00');
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(0, 7), openedAt: at(0, 7), windowFrom: at(0, 7), openingFloat: 0 });
    const closed = await svc.autoCloseOverdueDrawers(at(0, 9));
    assert.equal(closed.length, 0);
    const report = await ShiftReport.findOne({ restaurantId: r._id }).lean();
    assert.equal(report.status, 'open');
  });

  it('before the boundary, an overnight drawer stays open (late-night trading)', async () => {
    const r = await seedRestaurant('06:00');
    // Opened yesterday evening; it's 05:00 now — same business day, don't touch.
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(-1, 20), openedAt: at(-1, 20), windowFrom: at(-1, 20), openingFloat: 0 });
    const closed = await svc.autoCloseOverdueDrawers(at(0, 5));
    assert.equal(closed.length, 0);
  });

  it('a failing drawer does not block the others', async () => {
    const rA = await seedRestaurant('06:00');
    const rB = await seedRestaurant('06:00');
    await ShiftReport.create({ restaurantId: rA._id, status: 'open', shiftDate: at(-1, 10), openedAt: at(-1, 10), openingFloat: 0 });
    // rB's restaurant doc is gone (deleted account) — must be skipped gracefully.
    await ShiftReport.create({ restaurantId: rB._id, status: 'open', shiftDate: at(-1, 10), openedAt: at(-1, 10), openingFloat: 0 });
    await Restaurant.deleteOne({ _id: rB._id });

    const closed = await svc.autoCloseOverdueDrawers(at(0, 8));
    assert.equal(closed.length, 1, 'the healthy drawer still closes');
  });

  it('a midnight outlet is not closed before the 05:00 floor, then closes AT midnight', async () => {
    const r = await seedRestaurant('00:00');
    await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(-1, 20), openedAt: at(-1, 20), windowFrom: at(-1, 20), openingFloat: 0 });
    await Order.create({ restaurantId: r._id, orderNumber: 'ORD-LATE', orderType: 'counter', total: 300, paymentMethod: 'cash', status: 'served', createdAt: at(-1, 21) });
    await Order.create({ restaurantId: r._id, orderNumber: 'ORD-AFTER', orderType: 'counter', total: 700, paymentMethod: 'cash', status: 'served', createdAt: at(0, 1) });

    assert.equal((await svc.autoCloseOverdueDrawers(at(0, 3))).length, 0, 'still trading past midnight — not pre-empted');
    assert.equal((await ShiftReport.findOne({ restaurantId: r._id }).lean()).status, 'open');

    assert.equal((await svc.autoCloseOverdueDrawers(at(0, 5, 5))).length, 1);
    const report = await ShiftReport.findOne({ restaurantId: r._id }).lean();
    assert.equal(+new Date(report.closedAt), +at(0, 0), 'closed AT midnight, not at cron time');
    assert.equal(report.totalRevenue, 300, '01:00 order excluded, 21:00 order included');
  });

  it('autoCloseDrawer closes a given drawer at a given boundary and returns it', async () => {
    const r = await seedRestaurant('00:00');
    const drawer = await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(-1, 10), openedAt: at(-1, 10), windowFrom: at(-1, 10), openingFloat: 200, openedByName: 'Ramesh' });
    const saved = await svc.autoCloseDrawer(drawer, at(0, 0));
    assert.equal(saved.status, 'closed');
    assert.equal(saved.autoClosed, true);
    assert.equal(+saved.closedAt, +at(0, 0));
    assert.equal(saved.closedByName, 'Auto day-close');
    assert.equal(saved.openedByName, 'Ramesh');
    assert.equal(svc.DRAWER_AUTOCLOSE_FLOOR_MIN, 300);
  });

  it('autoCloseDrawer on an already-closed drawer returns null and leaves it untouched', async () => {
    const r = await seedRestaurant('00:00');
    const drawer = await ShiftReport.create({ restaurantId: r._id, status: 'open', shiftDate: at(-1, 10), openedAt: at(-1, 10), windowFrom: at(-1, 10), openingFloat: 0 });
    // Someone else (cron worker / cashier) closes it first.
    await ShiftReport.updateOne({ _id: drawer._id }, { $set: { status: 'closed', closedAt: at(-1, 23), closedByName: 'Ramesh' } });
    const res = await svc.autoCloseDrawer(drawer, at(0, 0));
    assert.equal(res, null);
    const after = await ShiftReport.findById(drawer._id).lean();
    assert.equal(after.closedByName, 'Ramesh');
    assert.equal(+new Date(after.closedAt), +at(-1, 23));
    assert.ok(!after.autoClosed);
  });
});

// A drawer is filed under the business day it TRADED on, not the moment it was
// opened. 9 Teas Virar (day starts 09:00) closes ~23:30 and opens the next drawer
// straight away; dated by its opening, every day's drawer landed one day early.
describe('drawer date follows its trading day', () => {
  const ist = (s) => new Date(s + '+05:30');
  const sale = (createdAt, total = 50, status = 'served') => ({ createdAt: ist(createdAt), total, status });
  const day = (instant) => svc.businessDateIST(instant, 540);

  it('a drawer opened at 23:33 that trades all next day takes the next day', () => {
    const at = svc.tradingDayAnchor({
      orders: [sale('2026-11-04T10:15'), sale('2026-11-04T13:00'), sale('2026-11-04T19:40')],
      shiftStart: ist('2026-11-03T23:33'), shiftEnd: ist('2026-11-04T23:32'), offsetMin: 540,
    });
    assert.equal(day(at), '2026-11-04');
  });

  it('a normal day drawer keeps its own start as the date', () => {
    const shiftStart = ist('2026-11-07T09:00');
    const at = svc.tradingDayAnchor({
      orders: [sale('2026-11-07T11:00'), sale('2026-11-07T18:00')],
      shiftStart, shiftEnd: ist('2026-11-07T23:53'), offsetMin: 540,
    });
    assert.equal(+at, +shiftStart);
  });

  it('a drawer opened at 08:19, before the 09:00 day start, takes that same day', () => {
    const at = svc.tradingDayAnchor({
      orders: [sale('2026-11-02T08:40'), sale('2026-11-02T12:00'), sale('2026-11-02T20:00')],
      shiftStart: ist('2026-11-01T23:36'), shiftEnd: ist('2026-11-02T23:04'), offsetMin: 540,
    });
    assert.equal(day(at), '2026-11-02');
  });

  it('a few late-night sales after opening do not outweigh the next day', () => {
    const at = svc.tradingDayAnchor({
      orders: [sale('2026-11-05T23:55', 500), sale('2026-11-06T12:00'), sale('2026-11-06T16:00')],
      shiftStart: ist('2026-11-05T23:50'), shiftEnd: ist('2026-11-07T00:06'), offsetMin: 540,
    });
    assert.equal(day(at), '2026-11-06');
  });

  it('cancelled bills do not decide the day', () => {
    const at = svc.tradingDayAnchor({
      orders: [sale('2026-11-03T23:40', 50, 'cancelled'), sale('2026-11-03T23:45', 50, 'cancelled'), sale('2026-11-04T12:00')],
      shiftStart: ist('2026-11-03T23:33'), shiftEnd: ist('2026-11-04T23:32'), offsetMin: 540,
    });
    assert.equal(day(at), '2026-11-04');
  });

  it('a drawer with no sales takes the day at the middle of its time open', () => {
    const at = svc.tradingDayAnchor({
      orders: [], shiftStart: ist('2026-11-05T23:50'), shiftEnd: ist('2026-11-07T00:06'), offsetMin: 540,
    });
    assert.equal(day(at), '2026-11-06');
  });

  it('a bill with no time is skipped instead of failing the close', () => {
    const shiftStart = ist('2026-11-07T09:00');
    const at = svc.tradingDayAnchor({
      orders: [{ total: 50, status: 'served' }, sale('2026-11-07T12:00')],
      shiftStart, shiftEnd: ist('2026-11-07T23:00'), offsetMin: 540,
    });
    assert.equal(+at, +shiftStart);
  });

  it('closing the drawer saves the trading day as its date', async () => {
    const r = await seedRestaurant('09:00', false);
    await Order.create({ restaurantId: r._id, orderNumber: 'V-1', orderType: 'counter', total: 80, paymentMethod: 'cash', status: 'served', createdAt: ist('2026-11-04T11:00') });
    await Order.create({ restaurantId: r._id, orderNumber: 'V-2', orderType: 'counter', total: 40, paymentMethod: 'cash', status: 'served', createdAt: ist('2026-11-04T18:00') });

    const fields = await svc.buildCloseReportFields(r._id, {
      shiftStart: ist('2026-11-03T23:33'), shiftEnd: ist('2026-11-04T23:32'), openingFloat: 30, actualCash: 150,
    });
    assert.equal(day(fields.shiftDate), '2026-11-04');
    assert.equal(+fields.openedAt, +ist('2026-11-03T23:33'), 'the open time itself is untouched');
    assert.equal(fields.paymentSummary.cash.expected, 150);
  });
});
