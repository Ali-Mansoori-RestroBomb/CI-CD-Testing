import { describe, it, mock, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Order from '../models/Order.js';
import Expense from '../models/Expense.js';
import ShiftReport from '../models/ShiftReport.js';
import Restaurant from '../models/Restaurant.js';
import OpsProcess from '../models/OpsProcess.js';
import OpsRun from '../models/OpsRun.js';

const RID = '507f1f77bcf86cd799439011';
function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(d){this.body=d;return this;} }; }
function mockReq(body = {}) { return { params: { restaurantId: RID }, body, user: { id: 'u1', name: 'Owner', role: 'owner', restaurantId: RID } }; }
function findLean(docs) { return { lean: async () => docs }; }
/** The close report reads the outlet's GST rate + businessDayStart; this file mocks every model access. */
function mockRestaurantRate(rate = 0, businessDayStart) {
  return mock.method(Restaurant, 'findById', () => ({ select: () => ({ lean: async () => ({ settings: { gstRatePercent: rate, businessDayStart } }) }) }));
}

// A live (in-memory) Mongo connection for the WHOLE file, not just the
// ops-date describe below: closeShift's fire-and-forget markAutoSatisfied
// call touches the real OpsProcess/OpsRun models on every test in this file,
// mocked-DB or not. Without a connection those calls just buffer for ~10s
// before timing out (harmless — markAutoSatisfied never throws — but it used
// to make this file needlessly slow); with one, they resolve immediately.
let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => { await OpsProcess.deleteMany({}); await OpsRun.deleteMany({}); });

describe('shift.controller closeShift cash reconciliation', () => {
  let closeShift;
  before(async () => { ({ closeShift } = await import('./shift.controller.js')); });

  it('expected = float + cashSales + deposits - expenses - withdrawals', async () => {
    // No open drawer → legacy ad-hoc path.
    const findOneSpy = mock.method(ShiftReport, 'findOne', async () => null);
    const restSpy = mockRestaurantRate(0);
    // 2 cash orders = 1000 cash sales
    const orderSpy = mock.method(Order, 'find', () => findLean([
      { status: 'received', total: 600, paymentMethod: 'cash' },
      { status: 'received', total: 400, paymentMethod: 'cash' },
    ]));
    // approved cash expenses: expense 300, withdrawal 200, deposit 100
    const expSpy = mock.method(Expense, 'aggregate', async () => ([
      { _id: 'expense', total: 300 }, { _id: 'withdrawal', total: 200 }, { _id: 'deposit', total: 100 },
    ]));
    let saved = null;
    const shiftSpy = mock.method(ShiftReport, 'create', async (doc) => { saved = doc; return { _id: 's1', ...doc }; });
    try {
      const res = mockRes();
      // openingFloat 500, actualCash 1050
      await closeShift(mockReq({ openingFloat: 500, actualCash: 1050 }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      // expected = 500 + 1000 + 100 - 300 - 200 = 1100
      assert.equal(saved.paymentSummary.cash.expected, 1100);
      assert.equal(saved.paymentSummary.cash.expenses, 300);
      assert.equal(saved.paymentSummary.cash.withdrawals, 200);
      assert.equal(saved.openingFloat, 500);
      // variance = 1050 - 1100 = -50 (Under)
      assert.equal(saved.paymentSummary.cash.variance, -50);
    } finally { findOneSpy.mock.restore(); restSpy.mock.restore(); orderSpy.mock.restore(); expSpy.mock.restore(); shiftSpy.mock.restore(); }
  });

  it('clamps a negative opening float and sanitises denominations', async () => {
    const findOneSpy = mock.method(ShiftReport, 'findOne', async () => null);
    const restSpy = mockRestaurantRate(0);
    const orderSpy = mock.method(Order, 'find', () => findLean([]));
    const expSpy = mock.method(Expense, 'aggregate', async () => ([]));
    let saved = null;
    const shiftSpy = mock.method(ShiftReport, 'create', async (doc) => { saved = doc; return { _id: 's2', ...doc }; });
    try {
      const res = mockRes();
      await closeShift(mockReq({ openingFloat: -100, denominations: [{ note: 500, count: 2 }, { note: 0, count: 5 }, 'bad', { note: 100, count: -1 }] }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      assert.equal(saved.openingFloat, 0); // negative clamped to 0
      assert.deepEqual(saved.denominations, [{ note: 500, count: 2 }]); // only the valid row survives
    } finally { findOneSpy.mock.restore(); restSpy.mock.restore(); orderSpy.mock.restore(); expSpy.mock.restore(); shiftSpy.mock.restore(); }
  });
});

/**
 * Review round 2, NEW-A: the ops-checklist "day" a close ticks must come from
 * a REAL instant (a genuine drawer-open time, or the close instant itself),
 * never from the ad-hoc branch's synthesised local-midnight marker — that
 * marker isn't a moment that ever happened, and reading it through a
 * business-day lens rolls the date to the wrong day depending on the
 * outlet's businessDayStart offset. Both branches get their own test so a
 * regression in either one is caught; each waits one tick for
 * markAutoSatisfied's fire-and-forget write, then reads the ACTUAL OpsRun
 * document a real (in-memory) OpsProcess/OpsRun produced — not a spy on the
 * call args, an end-to-end proof the signal landed on the right day.
 */
describe('shift.controller closeShift ops-checklist date (review round 2, NEW-A)', () => {
  let closeShift;
  before(async () => { ({ closeShift } = await import('./shift.controller.js')); });

  const seedOpsProcess = () => OpsProcess.create({
    restaurantId: RID, name: 'Daily operations',
    tasks: [{ label: 'Close register', category: 'closing', recurrence: { kind: 'daily' }, autoSource: 'day_closed' }],
  });

  // markAutoSatisfied runs several SEQUENTIAL awaited DB round-trips
  // (OpsProcess.find, then materialiseRun's own findOne + findOneAndUpdate,
  // then an OpsRun.updateOne per entry) — one setImmediate tick is not
  // enough real event-loop time for that whole chain to land against even an
  // in-memory Mongo. Poll instead of guessing a fixed delay — and poll for
  // status === 'done' specifically, not merely for the entry to exist:
  // materialiseRun creates the PENDING entry first and the update to 'done'
  // is a separate, later write, so returning on first sight of the entry can
  // catch it mid-flight and falsely report success (or, on the wrong date,
  // falsely report failure by matching a same-named entry that will never
  // move — either way, the wrong thing to poll for).
  async function autoEntry(processId, date, { timeoutMs = 2000, intervalMs = 20 } = {}) {
    const deadline = Date.now() + timeoutMs;
    let last;
    while (Date.now() < deadline) {
      const run = await OpsRun.findOne({ processId, date });
      last = run?.entries.find((e) => e.label === 'Close register');
      if (last?.status === 'done') return last;
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    return last ?? null;
  }

  it('a genuinely-opened drawer ticks its OWN business day, not the day the close click happened to land on', async () => {
    // Opened 2026-08-11 18:00 IST, closed after midnight — most restaurants'
    // ordinary case, not an edge one. Must tick 2026-08-11, never 08-12.
    const process = await seedOpsProcess();
    const openedAt = new Date('2026-08-11T12:30:00.000Z'); // 18:00 IST, Aug 11
    const fakeOpenDrawer = {
      windowFrom: openedAt, openedAt, openingFloat: 500, openedBy: 'u0', openedByName: 'Staff',
      set(fields) { Object.assign(this, fields); },
      save: async function () { return this; },
    };
    const findOneSpy = mock.method(ShiftReport, 'findOne', async () => fakeOpenDrawer);
    const restSpy = mockRestaurantRate(0, '05:00');
    const orderSpy = mock.method(Order, 'find', () => findLean([]));
    const expSpy = mock.method(Expense, 'aggregate', async () => ([]));
    try {
      const res = mockRes();
      await closeShift(mockReq({ actualCash: 500 }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
      const entry = await autoEntry(process._id, '2026-08-11');
      assert.ok(entry, 'no OpsRun entry for 2026-08-11 — the close ticked the wrong day (or none)');
      assert.equal(entry.status, 'done');
      assert.equal(entry.auto, true);
    } finally { findOneSpy.mock.restore(); restSpy.mock.restore(); orderSpy.mock.restore(); expSpy.mock.restore(); }
  });

  it('with no genuine open time, ticks the business day of the CLOSE instant — never the synthesised midnight marker', async () => {
    // The review's own example: businessDayStart 05:00, closing at 16:00 IST
    // on 2026-08-12 (a completely ordinary daytime close with no open record —
    // the ad-hoc/legacy path). Must tick 2026-08-12. Date is faked (not read
    // from the real clock) so this is deterministic regardless of when the
    // suite happens to run.
    const process = await seedOpsProcess();
    const findOneSpy = mock.method(ShiftReport, 'findOne', async () => null); // no open drawer
    const restSpy = mockRestaurantRate(0, '05:00');
    const orderSpy = mock.method(Order, 'find', () => findLean([]));
    const expSpy = mock.method(Expense, 'aggregate', async () => ([]));
    const shiftSpy = mock.method(ShiftReport, 'create', async (doc) => ({ _id: 's-adhoc', ...doc }));
    mock.timers.enable({ apis: ['Date'], now: new Date('2026-08-12T10:30:00.000Z').getTime() }); // 16:00 IST
    try {
      const res = mockRes();
      await closeShift(mockReq({ openingFloat: 0, actualCash: 0 }), res, (e) => { throw e; });
      assert.equal(res.statusCode, 201);
    } finally {
      mock.timers.reset();
      findOneSpy.mock.restore(); restSpy.mock.restore(); orderSpy.mock.restore(); expSpy.mock.restore(); shiftSpy.mock.restore();
    }
    const entry = await autoEntry(process._id, '2026-08-12');
    assert.ok(entry, 'no OpsRun entry for 2026-08-12 — the ad-hoc close ticked the wrong day (or none)');
    assert.equal(entry.status, 'done');
    assert.equal(entry.auto, true);
  });
});
