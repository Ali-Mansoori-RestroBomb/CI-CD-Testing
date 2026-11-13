import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, ShiftReport, EnvelopeDeposit, CashEnvelope, svc;
const D = (s) => new Date(s);

describe('cash envelope service', () => {
  let r;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../../models/Restaurant.js')).default;
    ShiftReport = (await import('../../models/ShiftReport.js')).default;
    EnvelopeDeposit = (await import('../../models/EnvelopeDeposit.js')).default;
    CashEnvelope = (await import('../../models/CashEnvelope.js')).default;
    svc = await import('./envelope.service.js');
    // The unique restaurantId index backs the 409-on-restart-with-live-deposits
    // guarantee and the three-concurrent-deposits test below — build it up front
    // rather than relying on Mongoose's lazy background index build.
    await CashEnvelope.init();
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, ShiftReport, EnvelopeDeposit, CashEnvelope].map((M) => M.deleteMany({})));
    r = await Restaurant.create({ name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' }, flags: { cashEnvelope: true, dailyReportBankOut: true } });
  });
  const close = (closedAt, actual, expected, retainedFloat) => ShiftReport.create({
    restaurantId: r._id, status: 'closed', openedAt: new Date(closedAt.getTime() - 3600e3), closedAt, shiftDate: closedAt,
    retainedFloat, paymentSummary: { cash: { actual, expected } },
  });

  it('addition = counted − float; expected when counted missing; 0 without float', () => {
    assert.equal(svc.envelopeAddition({ retainedFloat: 105, paymentSummary: { cash: { actual: 815, expected: 900 } } }), 710);
    assert.equal(svc.envelopeAddition({ retainedFloat: 100, paymentSummary: { cash: { expected: 400 } } }), 300);
    assert.equal(svc.envelopeAddition({ retainedFloat: null, paymentSummary: { cash: { actual: 815 } } }), 0);
    assert.equal(svc.envelopeAddition({ retainedFloat: 900, paymentSummary: { cash: { actual: 815 } } }), 0);
  });

  it('balance = opening + additions since start − deposits; earlier closes ignored', async () => {
    await close(D('2026-10-01T22:00:00Z'), 1000, 1000, 100); // before start
    await svc.startEnvelope(r._id, { openingBalance: 200, startedAt: D('2026-10-02T00:00:00Z') });
    await close(D('2026-10-02T22:00:00Z'), 815, 815, 105);   // +710
    await close(D('2026-10-03T22:00:00Z'), 300, 300, null);  // +0
    await svc.createDeposit(r._id, { amount: 500, recordedBy: { name: 'M' } });
    const e = await svc.getEnvelope(r._id);
    assert.equal(e.balance, 410);
    assert.equal(e.additions.length >= 1, true);
  });

  it('deposit over balance refused; void restores; start locked after a deposit', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 300, startedAt: D('2026-10-01T00:00:00Z') });
    await assert.rejects(svc.createDeposit(r._id, { amount: 300.01, recordedBy: {} }), (err) => err.status === 400 && /only has/i.test(err.message));
    const d = await svc.createDeposit(r._id, { amount: 300, recordedBy: {} });
    assert.equal((await svc.getEnvelope(r._id)).balance, 0);
    await assert.rejects(svc.startEnvelope(r._id, { openingBalance: 999 }), (err) => err.status === 409);
    await svc.voidDeposit(r._id, String(d._id), { byName: 'O', reason: 'wrong' });
    assert.equal((await svc.getEnvelope(r._id)).balance, 300);
  });

  it('concurrent deposits cannot overdraw', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 100, startedAt: D('2026-10-01T00:00:00Z') });
    const res = await Promise.allSettled([svc.createDeposit(r._id, { amount: 80, recordedBy: {} }), svc.createDeposit(r._id, { amount: 80, recordedBy: {} })]);
    assert.equal(res.filter((x) => x.status === 'fulfilled').length, 1);
    assert.ok((await svc.getEnvelope(r._id)).balance >= 0);
  });

  it('not started → deposit refused', async () => {
    await assert.rejects(svc.createDeposit(r._id, { amount: 1, recordedBy: {} }), (err) => err.status === 400 && /start/i.test(err.message));
  });

  // Fix round 1 — hole 1: a claim→create window let a THIRD racer slip through
  // the old rev scheme. Three deposits of 40 against a balance of 100 can fit
  // at most two (40+40=80<=100, +40=120>100); the live-depositedPaise claim
  // must stop exactly one of the three, however they interleave.
  it('three concurrent deposits: at most two of three fit, balance never negative', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 100, startedAt: D('2026-10-01T00:00:00Z') });
    const res = await Promise.allSettled([
      svc.createDeposit(r._id, { amount: 40, recordedBy: {} }),
      svc.createDeposit(r._id, { amount: 40, recordedBy: {} }),
      svc.createDeposit(r._id, { amount: 40, recordedBy: {} }),
    ]);
    const fulfilled = res.filter((x) => x.status === 'fulfilled').length;
    assert.ok(fulfilled <= 2, `at most two of three 40s fit in 100, got ${fulfilled}`);
    const rejected = res.filter((x) => x.status === 'rejected');
    for (const x of rejected) assert.equal(x.reason.status, 400);
    const e = await svc.getEnvelope(r._id);
    assert.ok(e.balance >= 0, 'balance must never go negative');
    assert.equal(e.balance, 100 - fulfilled * 40);
  });

  // Fix round 1 — hole 3: startEnvelope used to do exists() then an
  // unconditional update, so a deposit landing in between left the start
  // changed after a live deposit. Fix round 2 tightened createDeposit's claim
  // to also pin startedAt/openingBalance (not just depositedPaise), so a
  // restart racing a deposit is now ALWAYS mutually exclusive with it landing
  // — never both, never neither.
  it('deposit and startEnvelope racing: exactly one of the two lands, never both', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 1000, startedAt: D('2026-10-01T00:00:00Z') });
    const newStart = D('2026-10-05T00:00:00Z');
    const [depositRes, startRes] = await Promise.allSettled([
      svc.createDeposit(r._id, { amount: 800, recordedBy: {} }),
      svc.startEnvelope(r._id, { openingBalance: 1000, startedAt: newStart }),
    ]);
    const fulfilledCount = [depositRes, startRes].filter((x) => x.status === 'fulfilled').length;
    assert.equal(fulfilledCount, 1, 'exactly one of deposit/restart must land when they race');
    const e = await svc.getEnvelope(r._id);
    assert.ok(e.balance >= 0, 'balance must never go negative');
    if (startRes.status === 'fulfilled') {
      assert.equal(new Date(e.startedAt).getTime(), newStart.getTime(), 'start really took effect');
      assert.equal(depositRes.reason.status, 409, 'the losing deposit must be refused, not silently dropped or landed stale');
    } else {
      assert.equal(startRes.reason.status, 409, 'a losing restart must be refused, not silently ignored');
      assert.equal(e.balance, 200);
    }
  });

  // Fix round 2 — the finding that triggered this round: createDeposit's claim
  // filter only pinned `depositedPaise`, not `startedAt`/`openingBalance`. A
  // restart is allowed through WHILE depositedPaise is 0 (that's its own
  // guard), so a deposit that read the envelope BEFORE a restart and claimed
  // AFTER it would still match on stale numbers. Deterministic repro: patch
  // CashEnvelope.updateOne to run a competing restart in the exact window
  // between createDeposit's read and its atomic claim (recognised by its
  // distinctive `depositedPaise: { $lte: ... }` filter shape), restoring the
  // real implementation once triggered.
  it('restart changes openingBalance 1000→0 while an 800 deposit is in flight: deposit does not land', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 1000, startedAt: D('2026-10-01T00:00:00Z') });
    const originalUpdateOne = CashEnvelope.updateOne.bind(CashEnvelope);
    let intercepted = false;
    CashEnvelope.updateOne = function (filter, update, options) {
      if (!intercepted && filter?.depositedPaise && typeof filter.depositedPaise === 'object' && '$lte' in filter.depositedPaise) {
        intercepted = true;
        return svc.startEnvelope(r._id, { openingBalance: 0, startedAt: D('2026-10-01T00:00:00Z') })
          .then(() => originalUpdateOne(filter, update, options));
      }
      return originalUpdateOne(filter, update, options);
    };
    try {
      await assert.rejects(
        svc.createDeposit(r._id, { amount: 800, recordedBy: {} }),
        (err) => err.status === 409 && /restart/i.test(err.message),
      );
    } finally {
      CashEnvelope.updateOne = originalUpdateOne;
    }
    const env = await CashEnvelope.findOne({ restaurantId: r._id }).lean();
    assert.equal(env.depositedPaise, 0, 'depositedPaise must stay 0 — the deposit must not have landed');
    assert.equal(env.openingBalance, 0, 'the restart that raced it did take effect');
    const e = await svc.getEnvelope(r._id);
    assert.ok(e.balance >= 0);
  });

  it('restart moves startedAt past the deposit\'s date while in flight: deposit does not land', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 1000, startedAt: D('2026-10-01T00:00:00Z') });
    const originalUpdateOne = CashEnvelope.updateOne.bind(CashEnvelope);
    let intercepted = false;
    CashEnvelope.updateOne = function (filter, update, options) {
      if (!intercepted && filter?.depositedPaise && typeof filter.depositedPaise === 'object' && '$lte' in filter.depositedPaise) {
        intercepted = true;
        return svc.startEnvelope(r._id, { openingBalance: 1000, startedAt: D('2026-10-03T00:00:00Z') })
          .then(() => originalUpdateOne(filter, update, options));
      }
      return originalUpdateOne(filter, update, options);
    };
    try {
      // Dated 10-02: valid against the ORIGINAL startedAt (10-01) at the point
      // createDeposit validates it; the racing restart moves startedAt to
      // 10-03, past this date, before the claim executes.
      await assert.rejects(
        svc.createDeposit(r._id, { amount: 800, depositedAt: D('2026-10-02T00:00:00Z'), recordedBy: {} }),
        (err) => err.status === 409 && /restart/i.test(err.message),
      );
    } finally {
      CashEnvelope.updateOne = originalUpdateOne;
    }
    const env = await CashEnvelope.findOne({ restaurantId: r._id }).lean();
    assert.equal(env.depositedPaise, 0, 'depositedPaise must stay 0 — the deposit must not have landed');
  });

  // Fix round 1 — voidDeposit must not decrement depositedPaise for a deposit
  // that belongs to a cycle a restart has since reset (a restart only ever
  // succeeds once every live deposit has already been voided to zero, so by
  // the time startedAt moves forward past an old deposit's date, that deposit
  // is either already voided or was never counted toward the NEW cycle).
  it('void of a deposit dated before a restart does not touch depositedPaise', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 100, startedAt: D('2026-09-01T00:00:00Z') });
    const d1 = await svc.createDeposit(r._id, { amount: 40, depositedAt: D('2026-09-02T00:00:00Z'), recordedBy: {} });
    // Simulate a later restart directly (svc.startEnvelope would correctly
    // refuse this with 409 while d1 is still live) to exercise the guard.
    await CashEnvelope.updateOne({ restaurantId: r._id }, { $set: { startedAt: D('2026-10-01T00:00:00Z'), openingBalance: 500 } });
    const before = (await CashEnvelope.findOne({ restaurantId: r._id }).lean()).depositedPaise;
    await svc.voidDeposit(r._id, String(d1._id), { byName: 'O', reason: 'old cycle' });
    const after = (await CashEnvelope.findOne({ restaurantId: r._id }).lean()).depositedPaise;
    assert.equal(after, before, 'depositedPaise must be untouched by voiding a deposit dated before the current startedAt');
  });

  // Final review #3: voidDeposit voids the row first, then decrements. If the
  // decrement throws, the row must be un-voided (so the void can be retried) and
  // depositedPaise left untouched — otherwise the money is stranded for good.
  it('void whose decrement fails leaves the deposit live and depositedPaise unchanged', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 300, startedAt: D('2026-10-01T00:00:00Z') });
    const d = await svc.createDeposit(r._id, { amount: 120, recordedBy: {} });
    const before = (await CashEnvelope.findOne({ restaurantId: r._id }).lean()).depositedPaise;
    const originalUpdateOne = CashEnvelope.updateOne.bind(CashEnvelope);
    CashEnvelope.updateOne = function (filter, update, options) {
      if (update?.$inc?.depositedPaise < 0) return Promise.reject(new Error('write failed'));
      return originalUpdateOne(filter, update, options);
    };
    try {
      await assert.rejects(
        svc.voidDeposit(r._id, String(d._id), { byName: 'O', reason: 'x' }),
        (err) => err.status === 503 && /could not void/i.test(err.message),
      );
    } finally {
      CashEnvelope.updateOne = originalUpdateOne;
    }
    const row = await EnvelopeDeposit.findById(d._id).lean();
    assert.equal(row.voided.isVoided, false, 'the row must be live again');
    assert.equal(row.voided.at, null);
    assert.equal((await CashEnvelope.findOne({ restaurantId: r._id }).lean()).depositedPaise, before);
    // ...and the retry now works.
    await svc.voidDeposit(r._id, String(d._id), { byName: 'O', reason: 'retry' });
    assert.equal((await svc.getEnvelope(r._id)).balance, 300);
  });

  // Final review #8: a duplicate-key on start means either live deposits exist
  // (locked) or a concurrent FIRST start won — the messages must differ.
  it('start losing to a concurrent first start says "just started", not "already has deposits"', async () => {
    const originalUpdateOne = CashEnvelope.updateOne.bind(CashEnvelope);
    let intercepted = false;
    CashEnvelope.updateOne = async function (filter, update, options) {
      if (!intercepted && options?.upsert) {
        intercepted = true;
        // The concurrent winner inserts first; our upsert then hits the unique index.
        await CashEnvelope.create({ restaurantId: r._id, startedAt: D('2026-10-01T00:00:00Z'), openingBalance: 50, depositedPaise: 0 });
        const e = new Error('E11000 duplicate key'); e.code = 11000; throw e;
      }
      return originalUpdateOne(filter, update, options);
    };
    try {
      await assert.rejects(
        svc.startEnvelope(r._id, { openingBalance: 100, startedAt: D('2026-10-01T00:00:00Z') }),
        (err) => err.status === 409 && /just started/i.test(err.message),
      );
    } finally {
      CashEnvelope.updateOne = originalUpdateOne;
    }
  });

  it('start with live deposits still says "already has deposits"', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 300, startedAt: D('2026-10-01T00:00:00Z') });
    await svc.createDeposit(r._id, { amount: 10, recordedBy: {} });
    await assert.rejects(
      svc.startEnvelope(r._id, { openingBalance: 999, startedAt: D('2026-10-01T00:00:00Z') }),
      (err) => err.status === 409 && /already has deposits/i.test(err.message),
    );
  });

  it('future startedAt is refused', async () => {
    await assert.rejects(
      svc.startEnvelope(r._id, { openingBalance: 100, startedAt: D(Date.now() + 3600e3) }),
      (err) => err.status === 400,
    );
  });

  it('getEnvelope with an invalid `from` is refused', async () => {
    await svc.startEnvelope(r._id, { openingBalance: 100, startedAt: D('2026-10-01T00:00:00Z') });
    await assert.rejects(svc.getEnvelope(r._id, { from: 'not-a-date' }), (err) => err.status === 400);
  });

  // Fix round 1: `enabled` must require BOTH flags.cashEnvelope AND
  // flags.dailyReportBankOut — the envelope's additions are derived from each
  // shift's retained-float close, which only exists when the extended daily
  // report is on. cashEnvelope alone must not read as enabled.
  it('enabled requires both flags.cashEnvelope AND flags.dailyReportBankOut', async () => {
    await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.dailyReportBankOut': false } });
    assert.equal((await svc.getEnvelope(r._id)).enabled, false);
    await Restaurant.updateOne({ _id: r._id }, { $set: { 'flags.dailyReportBankOut': true } });
    assert.equal((await svc.getEnvelope(r._id)).enabled, true);
  });
});
