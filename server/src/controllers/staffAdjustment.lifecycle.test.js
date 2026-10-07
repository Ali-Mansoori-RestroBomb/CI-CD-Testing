import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Staff, StaffAdjustment, Restaurant, ctrl, rid, staffId;

const mockRes = () => ({
  statusCode: 200, body: null,
  status(c) { this.statusCode = c; return this; },
  json(b) { this.body = b; return this; },
});
const next = (err) => { if (err) throw err; };

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Staff = (await import('../models/Staff.js')).default;
  StaffAdjustment = (await import('../models/StaffAdjustment.js')).default;
  Restaurant = (await import('../models/Restaurant.js')).default;
  ctrl = await import('./staffAdjustment.controller.js');
  // The lease is only exclusive once its unique index exists; without this
  // the concurrency tests below would pass for the wrong reason.
  await (await import('../models/LedgerLock.js')).default.init();
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

beforeEach(async () => {
  await Promise.all([Staff.deleteMany({}), StaffAdjustment.deleteMany({}), Restaurant.deleteMany({})]);
  const r = await Restaurant.create({
    name: 'Test Cafe',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9', passwordHash: 'x' },
    plan: { tier: 'growth', isActive: true },
  });
  rid = r._id.toString();
  const s = await Staff.create({
    restaurantId: rid, name: 'Ramesh', phone: '9876543210', passwordHash: 'x', role: 'kitchen',
  });
  staffId = s._id.toString();
});

const owner = (id, body = {}) => ({
  params: { restaurantId: rid, id },
  user: { id: rid, role: 'owner', restaurantId: rid, name: 'Owner' },
  body,
});
const pendingRow = (over = {}) => StaffAdjustment.create({
  restaurantId: rid, staffId, kind: 'advance', amount: 5000, paymentMode: 'cash', ...over,
});

/**
 * Runs `mutate()` in the window between a handler's FIRST read and its write.
 *
 * Both handlers under test here read the row, verify it, then write — so the
 * race that matters is a state change landing in between. Promise.all cannot
 * stage that reliably (the two handlers do different numbers of round trips),
 * so the read itself is intercepted once: real query, then the interleaved
 * write, then the stale row is handed back to the handler exactly as it was.
 */
async function interleave(mutate, run) {
  const real = StaffAdjustment.findOne;
  let fired = false;
  StaffAdjustment.findOne = function (...args) {
    if (fired) return real.apply(this, args);
    fired = true;
    const self = this;
    return (async () => {
      const row = await real.apply(self, args);
      await mutate();
      return row;
    })();
  };
  try { return await run(); } finally { StaffAdjustment.findOne = real; }
}

describe('approveAdjustment', () => {
  test('a pending row becomes approved and stamped', async () => {
    const doc = await pendingRow();
    const res = mockRes();
    await ctrl.approveAdjustment(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 200);
    const after = await StaffAdjustment.findById(doc._id).lean();
    assert.equal(after.approval.status, 'approved');
    assert.ok(after.approval.at);
    assert.equal(after.approval.byName, 'Owner');
  });

  // Terminal states are terminal. Without this, a rejected row could be
  // resurrected into a debt nobody agreed to.
  test('a rejected row can never later be approved', async () => {
    const doc = await pendingRow({ approval: { status: 'rejected' } });
    const res = mockRes();
    await ctrl.approveAdjustment(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal((await StaffAdjustment.findById(doc._id).lean()).approval.status, 'rejected');
  });

  test('approving twice is refused rather than silently re-stamping', async () => {
    const doc = await pendingRow();
    await ctrl.approveAdjustment(owner(doc._id.toString()), mockRes(), next);
    const res = mockRes();
    await ctrl.approveAdjustment(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
  });

  // The client may have been looking at a stale balance. The decision is
  // re-made against the database, not against what it last saw.
  test('re-checks the balance at approval, so a repayment cannot overdraw', async () => {
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 1000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const repay = await pendingRow({ kind: 'repayment', amount: 800 });
    const other = await pendingRow({ kind: 'repayment', amount: 800 });
    await ctrl.approveAdjustment(owner(repay._id.toString()), mockRes(), next);
    const res = mockRes();
    await ctrl.approveAdjustment(owner(other._id.toString()), res, next);
    assert.equal(res.statusCode, 400, 'the second would take the balance negative');
    assert.equal((await StaffAdjustment.findById(other._id).lean()).approval.status, 'pending');
  });
});

// The clamp inside computeBalances used to swallow an over-recovery whole:
// both balances read zero, the person dropped out of the balances table into
// the "settled" list, and money they had actually repaid stopped being owed
// to them anywhere on the screen. These two pin the arithmetic end to end.
describe('over-recovery', () => {
  const balanceFor = async () => {
    const res = mockRes();
    await ctrl.listAdjustments(owner(null), res, next);
    return res.body.balances.find((b) => String(b.staffId) === String(staffId)) || null;
  };

  test('voiding an advance leaves the repaid money owed back, not vanished', async () => {
    const adv = mockRes();
    await ctrl.recordAdjustment(
      owner(null, { staffId, kind: 'advance', amount: 5000, paymentMode: 'cash' }), adv, next);
    assert.equal(adv.statusCode, 200);
    const repay = mockRes();
    await ctrl.recordAdjustment(
      owner(null, { staffId, kind: 'repayment', amount: 2000, paymentMode: 'cash' }), repay, next);
    assert.equal(repay.statusCode, 200);
    assert.equal((await balanceFor()).advanceOutstanding, 3000, 'the ledger before the void');

    await ctrl.voidAdjustment(
      owner(adv.body._id.toString(), { reason: 'never handed over' }), mockRes(), next);

    const b = await balanceFor();
    assert.ok(b, 'the person must still be listed — the business now owes them 2000');
    assert.equal(b.advanceOutstanding, 0);
    assert.equal(b.overRecovered, 2000);
  });

  // The read-verify-write in approveAdjustment is now taken under a per-person
  // lease (services/ledgerLock.service.js), so the two calls cannot interleave:
  // the loser re-reads the ledger inside its own turn, sees the winner's
  // repayment, and is refused. Before the lease, both landed -- every time,
  // within a single process -- and the person was left over-recovered.
  test('two repayments approved concurrently cannot both land', async () => {
    await StaffAdjustment.create({
      restaurantId: rid, staffId, kind: 'advance', amount: 1000, paymentMode: 'cash',
      approval: { status: 'approved' },
    });
    const first = await pendingRow({ kind: 'repayment', amount: 800 });
    const second = await pendingRow({ kind: 'repayment', amount: 800 });

    const a = mockRes();
    const b = mockRes();
    await Promise.all([
      ctrl.approveAdjustment(owner(first._id.toString()), a, next),
      ctrl.approveAdjustment(owner(second._id.toString()), b, next),
    ]);

    const landed = await StaffAdjustment.find({
      staffId, kind: 'repayment', 'approval.status': 'approved', 'voided.isVoided': false,
    }).lean();
    assert.equal(landed.length, 1, 'both repayments landed -- the approvals were not serialised');

    assert.deepEqual(
      [a.statusCode, b.statusCode].sort(), [200, 400],
      'exactly one approval succeeds; the other is refused, not 500'
    );

    const entry = await balanceFor();
    assert.equal(entry.overRecovered, 0, 'nothing may be over-recovered');
    assert.equal(entry.advanceOutstanding, 200, '1000 advanced, 800 repaid');
  });
});

// recordAdjustment turned a Mongoose ValidationError into a 400; the four
// lifecycle handlers write through the same doc.save() and did not, so a
// malformed payload 500'd instead. One shared catch, so the fifth handler
// cannot be the one that forgets.
describe('a malformed payload is the caller\'s fault, not a server error', () => {
  const record = (body) => {
    const res = mockRes();
    return ctrl
      .recordAdjustment(owner(null, { kind: 'advance', amount: 500, paymentMode: 'cash', ...body }), res, next)
      .then(() => res);
  };

  test('a staffId that is not an id is refused with 400, not a CastError 500', async () => {
    const res = await record({ staffId: 'not-an-id' });
    assert.equal(res.statusCode, 400);
    assert.equal(await StaffAdjustment.countDocuments({}), 0, 'and nothing is written');
  });

  // Pins existing behaviour as much as the guard above: the scoped Staff
  // lookup is not what refuses this, and a reader should not assume it is.
  test('an operator object in staffId is refused rather than run as a query', async () => {
    const res = await record({ staffId: { $ne: null } });
    assert.equal(res.statusCode, 400);
    assert.equal(await StaffAdjustment.countDocuments({}), 0);
  });

  test('approve refuses a non-string note with 400 rather than 500ing', async () => {
    const doc = await pendingRow();
    const res = mockRes();
    await ctrl.approveAdjustment(owner(doc._id.toString(), { note: { $set: 1 } }), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal(
      (await StaffAdjustment.findById(doc._id).lean()).approval.status, 'pending',
      'and nothing is written'
    );
  });
});

describe('rejectAdjustment', () => {
  test('a pending row becomes rejected, with the reason kept', async () => {
    const doc = await pendingRow();
    const res = mockRes();
    await ctrl.rejectAdjustment(owner(doc._id.toString(), { note: 'wrong person' }), res, next);
    const after = await StaffAdjustment.findById(doc._id).lean();
    assert.equal(after.approval.status, 'rejected');
    assert.equal(after.approval.note, 'wrong person');
  });

  // Both endpoints are owner-only on the same row, and reject writes the very
  // field countsTowardBalance reads. Left as a read-then-doc.save(), a reject
  // that read the row as pending overwrote an approval that landed while it
  // was deciding — and for a repayment that means the owner is told the money
  // was recorded while the row says rejected, so the advance stays outstanding
  // and the employee is charged for it a second time.
  test('a reject cannot overwrite an approval that landed in between', async () => {
    const doc = await pendingRow({ kind: 'repayment', amount: 800 });
    const res = mockRes();
    await interleave(
      () => StaffAdjustment.collection.updateOne(
        { _id: doc._id }, { $set: { 'approval.status': 'approved' } }),
      () => ctrl.rejectAdjustment(owner(doc._id.toString(), { note: 'too late' }), res, next)
    );
    assert.equal(res.statusCode, 409, 'a conflict the caller may retry, not a silent overwrite');
    assert.equal(
      (await StaffAdjustment.findById(doc._id).lean()).approval.status, 'approved',
      'the approval stands — the repayment really was recorded'
    );
  });

  test('an approved row cannot be rejected — void it instead', async () => {
    const doc = await pendingRow({ approval: { status: 'approved' } });
    const res = mockRes();
    await ctrl.rejectAdjustment(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
  });
});

describe('voidAdjustment', () => {
  test('an approved row is voided in place, with a reason and who did it', async () => {
    const doc = await pendingRow({ approval: { status: 'approved' } });
    const res = mockRes();
    await ctrl.voidAdjustment(owner(doc._id.toString(), { reason: 'entered twice' }), res, next);
    const after = await StaffAdjustment.findById(doc._id).lean();
    assert.equal(after.voided.isVoided, true);
    assert.equal(after.voided.reason, 'entered twice');
    assert.equal(after.voided.byName, 'Owner');
    assert.ok(await StaffAdjustment.findById(doc._id), 'the row still exists — nothing is deleted');
  });

  test('a pending row cannot be voided — reject it instead', async () => {
    const doc = await pendingRow();
    const res = mockRes();
    await ctrl.voidAdjustment(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('voiding twice is refused', async () => {
    const doc = await pendingRow({ approval: { status: 'approved' } });
    await ctrl.voidAdjustment(owner(doc._id.toString(), { reason: 'a' }), mockRes(), next);
    const res = mockRes();
    await ctrl.voidAdjustment(owner(doc._id.toString(), { reason: 'b' }), res, next);
    assert.equal(res.statusCode, 400);
  });

  // An approved hand-recorded row (payRunId still null, the schema default)
  // is exactly the case void was built for — this must keep working.
  test('an approved hand-recorded repayment still voids', async () => {
    const doc = await pendingRow({
      kind: 'repayment', paymentMode: 'cash', approval: { status: 'approved' },
    });
    const res = mockRes();
    await ctrl.voidAdjustment(owner(doc._id.toString(), { reason: 'entered twice' }), res, next);
    assert.equal(res.statusCode, 200);
    assert.equal((await StaffAdjustment.findById(doc._id).lean()).voided.isVoided, true);
  });

  // A repayment stamped with a payRunId describes money already withheld
  // from a wage that was paid — voiding it would re-arm a recovery that
  // physically happened. Refuse with 400, and the row must stay unvoided.
  test('an approved repayment written by a pay run cannot be voided', async () => {
    const doc = await pendingRow({
      kind: 'repayment', paymentMode: 'payroll', approval: { status: 'approved' },
      payRunId: new mongoose.Types.ObjectId(),
    });
    const res = mockRes();
    await ctrl.voidAdjustment(owner(doc._id.toString(), { reason: 'mistake' }), res, next);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /pay run/i);
    const after = await StaffAdjustment.findById(doc._id).lean();
    assert.equal(after.voided.isVoided, false, 'the row must still be unvoided in the database');
  });

  // Same rule for the over-recovery reversal a pay run writes as `advance`
  // (`kind` alone does not identify a pay-run row — `payRunId` does).
  test('an approved over-recovery advance written by a pay run cannot be voided', async () => {
    const doc = await pendingRow({
      kind: 'advance', paymentMode: 'payroll', approval: { status: 'approved' },
      payRunId: new mongoose.Types.ObjectId(),
    });
    const res = mockRes();
    await ctrl.voidAdjustment(owner(doc._id.toString(), { reason: 'mistake' }), res, next);
    assert.equal(res.statusCode, 400);
    const after = await StaffAdjustment.findById(doc._id).lean();
    assert.equal(after.voided.isVoided, false);
  });
});

describe('markIncentivePaid', () => {
  test('an approved incentive is marked paid and stops being owed', async () => {
    const doc = await pendingRow({ kind: 'incentive', amount: 1500, approval: { status: 'approved' } });
    const res = mockRes();
    await ctrl.markIncentivePaid(owner(doc._id.toString()), res, next);
    assert.ok((await StaffAdjustment.findById(doc._id).lean()).paidAt);
  });

  test('refuses a pending incentive', async () => {
    const doc = await pendingRow({ kind: 'incentive', amount: 1500 });
    const res = mockRes();
    await ctrl.markIncentivePaid(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('refuses an advance — only an incentive gets paid out', async () => {
    const doc = await pendingRow({ approval: { status: 'approved' } });
    const res = mockRes();
    await ctrl.markIncentivePaid(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
  });

  test('refuses a second mark-paid on the same row', async () => {
    const doc = await pendingRow({ kind: 'incentive', amount: 1500, approval: { status: 'approved' } });
    await ctrl.markIncentivePaid(owner(doc._id.toString()), mockRes(), next);
    const res = mockRes();
    await ctrl.markIncentivePaid(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
  });

  // The voided/paidAt guards above are read-then-write, so a void landing
  // between them produced exactly the state the comment beside them says must
  // never happen: voided and paid at once, with paidAt the field a pay run
  // reads to decide what gets disbursed. The CAS is the backstop.
  test('a void landing concurrently cannot leave the row both voided and paid', async () => {
    const doc = await pendingRow({ kind: 'incentive', amount: 1500, approval: { status: 'approved' } });
    const res = mockRes();
    await interleave(
      () => StaffAdjustment.collection.updateOne(
        { _id: doc._id }, { $set: { 'voided.isVoided': true } }),
      () => ctrl.markIncentivePaid(owner(doc._id.toString()), res, next)
    );
    assert.equal(res.statusCode, 409);
    const after = await StaffAdjustment.findById(doc._id).lean();
    assert.equal(after.paidAt, null, 'voided and paid must never both be true');
    assert.equal(after.voided.isVoided, true);
  });

  // A voided row's approval.status deliberately stays 'approved', so this is
  // the one guard markIncentivePaid must make on its own. Without it, a
  // voided incentive could still be marked paid: simultaneously voided and
  // paid, and paidAt is the field an eventual pay run reads to disburse money.
  test('a voided incentive cannot be marked paid — voided and paid must never both be true', async () => {
    const doc = await pendingRow({ kind: 'incentive', amount: 1500, approval: { status: 'approved' } });
    await ctrl.voidAdjustment(owner(doc._id.toString(), { reason: 'entered twice' }), mockRes(), next);
    const res = mockRes();
    await ctrl.markIncentivePaid(owner(doc._id.toString()), res, next);
    assert.equal(res.statusCode, 400);
    assert.equal((await StaffAdjustment.findById(doc._id).lean()).paidAt, null);
  });
});
