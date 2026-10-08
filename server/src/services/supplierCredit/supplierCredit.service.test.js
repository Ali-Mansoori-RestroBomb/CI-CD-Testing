import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { billStatus } from './pure.js';

let mongod, Expense, SupplierPayment, ChainSupplier, ShiftReport, svc;
const oid = () => new mongoose.Types.ObjectId();

describe('supplierCredit.service', () => {
  const R1 = oid(); const R2 = oid(); const S1 = oid(); const S2 = oid(); const G = oid();
  const actor = { userId: oid(), name: 'Mgr', role: 'manager', via: 'outlet' };
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Expense = (await import('../../models/Expense.js')).default;
    SupplierPayment = (await import('../../models/SupplierPayment.js')).default;
    ChainSupplier = (await import('../../models/ChainSupplier.js')).default;
    ShiftReport = (await import('../../models/ShiftReport.js')).default;
    svc = await import('./supplierCredit.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => { await Promise.all([Expense, SupplierPayment, ChainSupplier, ShiftReport].map((M) => M.deleteMany({}))); });

  const bill = (restaurantId, supplierId, amount, day, extra = {}) => Expense.create({
    restaurantId, supplierId, type: 'expense', paymentMode: 'credit', amount,
    occurredAt: new Date(`2026-09-${String(day).padStart(2, '0')}T06:00:00Z`),
    credit: { paidAmount: 0, status: 'unpaid' }, ...extra,
  });
  const outlet = (amount, extra = {}) => ({ scope: { restaurantId: String(R1) }, supplierId: String(S1), amount, paidAt: new Date('2026-09-20T06:00:00Z'), mode: 'upi', recordedBy: actor, ...extra });
  const state = async (id) => (await Expense.findById(id).lean()).credit;

  it('lump sum pays oldest first and sets statuses', async () => {
    const a = await bill(R1, S1, 500, 1); const b = await bill(R1, S1, 300, 2);
    await svc.createPayment(outlet(600));
    assert.deepEqual(await state(a._id), { paidAmount: 500, status: 'paid' });
    assert.deepEqual(await state(b._id), { paidAmount: 100, status: 'part_paid' });
  });

  it('overpayment becomes advance; apply advance later pays a new bill', async () => {
    await bill(R1, S1, 100, 1);
    const p = await svc.createPayment(outlet(250));
    assert.equal(p.unallocated, 150);
    const c = await bill(R1, S1, 120, 5);
    const after2 = await svc.applyAdvance({ paymentId: String(p._id), scope: { restaurantId: String(R1) } });
    assert.equal(after2.unallocated, 30);
    assert.deepEqual(await state(c._id), { paidAmount: 120, status: 'paid' });
  });

  it('explicit bills; rejected and voided bills are not open', async () => {
    const a = await bill(R1, S1, 500, 1); const b = await bill(R1, S1, 300, 2);
    await bill(R1, S1, 999, 3, { approval: { status: 'rejected' } });
    await bill(R1, S1, 999, 4, { voided: { isVoided: true } });
    const open = await svc.openBills({ restaurantIds: [String(R1)], supplierIds: [String(S1)] });
    assert.equal(open.length, 2);
    await svc.createPayment(outlet(300, { allocations: [{ expenseId: String(b._id), amount: 300 }] }));
    assert.equal((await state(a._id)).status, 'unpaid');
    assert.equal((await state(b._id)).status, 'paid');
  });

  it('allocations: [] means every bill was unticked — the whole payment is advance', async () => {
    const a = await bill(R1, S1, 500, 1);
    const pv = await svc.previewPayment(outlet(200, { allocations: [] }));
    assert.deepEqual(pv.allocations, []);
    assert.equal(pv.unallocated, 200);
    const p = await svc.createPayment(outlet(200, { allocations: [] }));
    assert.equal(p.allocations.length, 0);
    assert.equal(p.unallocated, 200);
    assert.deepEqual(await state(a._id), { paidAmount: 0, status: 'unpaid' });
  });

  it('an outlet payment cannot touch another outlet or supplier', async () => {
    const other = await bill(R2, S1, 100, 1);
    await assert.rejects(svc.createPayment(outlet(100, { allocations: [{ expenseId: String(other._id), amount: 100 }] })), (e) => e.status === 400);
  });

  it('void puts the money back on the bills', async () => {
    const a = await bill(R1, S1, 500, 1);
    const p = await svc.createPayment(outlet(500));
    await svc.voidPayment({ paymentId: String(p._id), scope: { restaurantId: String(R1) }, actor, reason: 'wrong' });
    assert.deepEqual(await state(a._id), { paidAmount: 0, status: 'unpaid' });
    await assert.rejects(svc.voidPayment({ paymentId: String(p._id), scope: { restaurantId: String(R1) }, actor, reason: 'again' }), (e) => e.status === 404);
  });

  it('race: two payments for the same last rupees — one wins, never overpaid', async () => {
    const a = await bill(R1, S1, 100, 1);
    const explicit = (amt) => outlet(amt, { allocations: [{ expenseId: String(a._id), amount: amt }] });
    const results = await Promise.allSettled([svc.createPayment(explicit(100)), svc.createPayment(explicit(100))]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(results.find((r) => r.status === 'rejected').reason.status, 409);
    assert.equal((await state(a._id)).paidAmount, 100);
    assert.equal(await SupplierPayment.countDocuments({}), 1);
  });

  it('a back-dated cash-from-drawer payment into a closed day is refused', async () => {
    await bill(R1, S1, 100, 1);
    await ShiftReport.create({ restaurantId: R1, status: 'closed', openedAt: new Date('2026-09-10T00:00:00Z'), closedAt: new Date('2026-09-10T22:00:00Z'), shiftDate: new Date('2026-09-10T00:00:00Z') });
    await assert.rejects(svc.createPayment(outlet(100, { mode: 'cash', paidAt: new Date('2026-09-10T12:00:00Z') })), (e) => e.status === 409 && /drawer is closed/i.test(e.message));
    const ok = await svc.createPayment(outlet(100, { mode: 'cash', cashSource: 'reserve', paidAt: new Date('2026-09-10T12:00:00Z') }));
    assert.equal(ok.cashSource, 'reserve');
  });

  it('release and trim a bill move its money to advance', async () => {
    const a = await bill(R1, S1, 500, 1);
    const p = await svc.createPayment(outlet(500));
    await svc.trimBill(String(a._id), 300);
    assert.equal((await SupplierPayment.findById(p._id).lean()).unallocated, 200);
    await svc.releaseBill(String(a._id));
    const fresh = await SupplierPayment.findById(p._id).lean();
    assert.equal(fresh.unallocated, 500);
    assert.equal(fresh.allocations.length, 0);
  });

  it('head-office payment across linked outlets', async () => {
    const a = await bill(R1, S1, 100, 1); const b = await bill(R2, S2, 100, 2);
    const cs = await ChainSupplier.create({ groupId: G, name: 'Hyperpure', links: [{ restaurantId: R1, supplierId: S1 }, { restaurantId: R2, supplierId: S2 }] });
    await svc.createPayment({ scope: { groupId: String(G), chainSupplierId: String(cs._id) }, amount: 200, paidAt: new Date(), mode: 'bank', recordedBy: { ...actor, via: 'chain' } });
    assert.equal((await state(a._id)).status, 'paid');
    assert.equal((await state(b._id)).status, 'paid');
  });

  it('dues and statement', async () => {
    await bill(R1, S1, 500, 1); await bill(R1, S1, 300, 2, { approval: { status: 'pending' } });
    await svc.createPayment(outlet(600));
    const dues = await svc.supplierDues({ restaurantIds: [String(R1)] });
    const row = dues.find((d) => d.supplierId === String(S1));
    assert.equal(row.due, 200); assert.equal(row.pendingCount, 1); assert.equal(row.advance, 0);
    const st = await svc.supplierStatement({ restaurantIds: [String(R1)], supplierIds: [String(S1)] });
    assert.deepEqual(st.rows.map((r) => [r.kind, r.balance]), [['bill', 500], ['bill', 800], ['payment', 200]]);
    assert.equal(st.closing, 200);
  });

  // --- Fix round 1: concurrency + head-office statement coverage ---

  it('ten concurrent ten-rupee explicit payments against one hundred-rupee bill never overpay', async () => {
    const a = await bill(R1, S1, 100, 1);
    const explicit10 = () => outlet(10, { allocations: [{ expenseId: String(a._id), amount: 10 }] });
    const results = await Promise.allSettled(Array.from({ length: 10 }, () => svc.createPayment(explicit10())));
    for (const r of results) assert.ok(r.status === 'fulfilled' || r.reason?.status === 409);
    const agg = await SupplierPayment.aggregate([
      { $match: { 'voided.isVoided': { $ne: true }, 'allocations.expenseId': a._id } },
      { $unwind: '$allocations' },
      { $match: { 'allocations.expenseId': a._id } },
      { $group: { _id: null, sum: { $sum: '$allocations.amount' } } },
    ]);
    const sumAllocated = agg[0]?.sum || 0;
    const fresh = await state(a._id);
    assert.ok(fresh.paidAmount <= 100.005, `paidAmount ${fresh.paidAmount} overpaid a 100-rupee bill`);
    assert.ok(Math.abs(fresh.paidAmount - sumAllocated) <= 0.005, `paidAmount ${fresh.paidAmount} != live allocations ${sumAllocated}`);
  });

  it('paidAmount tracks live allocations through a mixed create/void/apply/release/trim sequence', async () => {
    const a = await bill(R1, S1, 500, 1);
    const b = await bill(R1, S1, 300, 2);
    const p1 = await svc.createPayment(outlet(500));
    const p2 = await svc.createPayment(outlet(400));
    await svc.voidPayment({ paymentId: String(p1._id), scope: { restaurantId: String(R1) }, actor, reason: 'wrong' });
    await svc.applyAdvance({ paymentId: String(p2._id), scope: { restaurantId: String(R1) } });
    await svc.releaseBill(String(a._id));
    await svc.trimBill(String(b._id), 200);

    for (const billDoc of [a, b]) {
      const agg = await SupplierPayment.aggregate([
        { $match: { 'voided.isVoided': { $ne: true }, 'allocations.expenseId': billDoc._id } },
        { $unwind: '$allocations' },
        { $match: { 'allocations.expenseId': billDoc._id } },
        { $group: { _id: null, sum: { $sum: '$allocations.amount' } } },
      ]);
      const sumAllocated = agg[0]?.sum || 0;
      const fresh = await Expense.findById(billDoc._id).select('amount credit').lean();
      assert.ok(Math.abs(fresh.credit.paidAmount - sumAllocated) <= 0.005, `bill ${billDoc._id}: paidAmount ${fresh.credit.paidAmount} != live allocations ${sumAllocated}`);
      assert.equal(fresh.credit.status, billStatus(fresh.amount, fresh.credit.paidAmount));
    }
  });

  it('outlet statement folds in the portion of a head-office payment, matching supplierDues', async () => {
    const a = await bill(R1, S1, 500, 1);
    const cs = await ChainSupplier.create({ groupId: G, name: 'HQ', links: [{ restaurantId: R1, supplierId: S1 }] });
    await svc.createPayment({ scope: { groupId: String(G), chainSupplierId: String(cs._id) }, amount: 300, paidAt: new Date('2026-09-15T06:00:00Z'), mode: 'bank', recordedBy: { ...actor, via: 'chain' } });
    const st = await svc.supplierStatement({ restaurantIds: [String(R1)], supplierIds: [String(S1)] });
    assert.deepEqual(st.rows.map((r) => [r.kind, r.amount, r.balance, !!r.headOffice]), [['bill', 500, 500, false], ['payment', 300, 200, true]]);
    const dues = await svc.supplierDues({ restaurantIds: [String(R1)] });
    const row = dues.find((d) => d.supplierId === String(S1));
    assert.equal(st.closing, row.due);
  });

  it('supplierDues reports a non-zero advance after an overpayment', async () => {
    await bill(R1, S1, 100, 1);
    await svc.createPayment(outlet(250));
    const dues = await svc.supplierDues({ restaurantIds: [String(R1)] });
    const row = dues.find((d) => d.supplierId === String(S1));
    assert.equal(row.advance, 150);
  });

  it('a fractional amount is rounded to the nearest paise and allocations still balance', async () => {
    const a = await bill(R1, S1, 50, 1);
    const p = await svc.createPayment(outlet(100.555));
    assert.equal(p.amount, 100.56);
    const sumAllocations = p.allocations.reduce((s, al) => s + al.amount, 0);
    assert.ok(Math.abs(sumAllocations + p.unallocated - p.amount) <= 0.005);
  });

  it('a malformed supplier id is refused as a 400, not a raw cast error', async () => {
    await bill(R1, S1, 100, 1);
    await assert.rejects(svc.createPayment(outlet(50, { supplierId: 'not-an-id' })), (e) => e.status === 400);
  });

  // --- Fix round 2: applyAdvance double-apply, trimBill duplicate lines, mid-loop leak, legacy rev ---

  it('two concurrent applyAdvance calls on one payment never double-apply the advance', async () => {
    const p = await svc.createPayment(outlet(100));
    assert.equal(p.unallocated, 100);
    const a = await bill(R1, S1, 200, 5); // room for both 100-rupee contributions
    const results = await Promise.allSettled([
      svc.applyAdvance({ paymentId: String(p._id), scope: { restaurantId: String(R1) } }),
      svc.applyAdvance({ paymentId: String(p._id), scope: { restaurantId: String(R1) } }),
    ]);
    for (const r of results) assert.ok(r.status === 'fulfilled' || r.reason?.status === 409);
    const fresh = await SupplierPayment.findById(p._id).lean();
    assert.ok(fresh.unallocated >= -0.005, `unallocated went negative: ${fresh.unallocated}`);
    const totalApplied = fresh.allocations.reduce((s, al) => s + al.amount, 0);
    assert.ok(totalApplied <= 100.005, `applied ${totalApplied} > the 100-rupee advance`);
    const liveAgg = await SupplierPayment.aggregate([
      { $match: { 'voided.isVoided': { $ne: true }, 'allocations.expenseId': a._id } },
      { $unwind: '$allocations' },
      { $match: { 'allocations.expenseId': a._id } },
      { $group: { _id: null, sum: { $sum: '$allocations.amount' } } },
    ]);
    const liveSum = liveAgg[0]?.sum || 0;
    const billFresh = await Expense.findById(a._id).select('credit').lean();
    assert.ok(Math.abs(billFresh.credit.paidAmount - liveSum) <= 0.005, `bill paidAmount ${billFresh.credit.paidAmount} != live allocations ${liveSum}`);
  });

  it('trimBill handles a payment with two allocation lines to the same bill', async () => {
    const x = await bill(R1, S1, 150, 1);
    const p = await svc.createPayment(outlet(150, { allocations: [{ expenseId: String(x._id), amount: 100 }, { expenseId: String(x._id), amount: 50 }] }));
    assert.equal(p.allocations.length, 2);
    await svc.trimBill(String(x._id), 120);
    const fresh = await SupplierPayment.findById(p._id).lean();
    const sumToX = fresh.allocations.filter((al) => String(al.expenseId) === String(x._id)).reduce((s, al) => s + al.amount, 0);
    assert.equal(sumToX, 120);
    assert.equal(fresh.unallocated, 30);
    const billFresh = await Expense.findById(x._id).select('credit').lean();
    assert.equal(billFresh.credit.paidAmount, 120);
    const liveAgg = await SupplierPayment.aggregate([
      { $match: { 'voided.isVoided': { $ne: true }, 'allocations.expenseId': x._id } },
      { $unwind: '$allocations' },
      { $match: { 'allocations.expenseId': x._id } },
      { $group: { _id: null, sum: { $sum: '$allocations.amount' } } },
    ]);
    assert.equal(liveAgg[0]?.sum, 120);
  });

  it('releaseBill applies each payment\'s freed amount immediately, even if a later payment keeps conflicting', async () => {
    const a = await bill(R1, S1, 100, 1);
    const p1 = await svc.createPayment(outlet(60, { allocations: [{ expenseId: String(a._id), amount: 60 }], paidAt: new Date('2026-09-20T06:00:00Z') }));
    const p2 = await svc.createPayment(outlet(40, { allocations: [{ expenseId: String(a._id), amount: 40 }], paidAt: new Date('2026-09-20T07:00:00Z') }));

    const origFindOneAndUpdate = SupplierPayment.findOneAndUpdate.bind(SupplierPayment);
    SupplierPayment.findOneAndUpdate = function forceFailOnP2(filter, update, opts) {
      if (filter && filter._id && String(filter._id) === String(p2._id)) {
        return { lean: async () => null }; // simulate this one payment's conditional write always losing the race
      }
      return origFindOneAndUpdate(filter, update, opts);
    };
    try {
      await assert.rejects(svc.releaseBill(String(a._id)), (e) => e.status === 409);
    } finally {
      SupplierPayment.findOneAndUpdate = origFindOneAndUpdate;
    }

    const billFresh = await Expense.findById(a._id).select('credit').lean();
    const liveAgg = await SupplierPayment.aggregate([
      { $match: { 'voided.isVoided': { $ne: true }, 'allocations.expenseId': a._id } },
      { $unwind: '$allocations' },
      { $match: { 'allocations.expenseId': a._id } },
      { $group: { _id: null, sum: { $sum: '$allocations.amount' } } },
    ]);
    const liveSum = liveAgg[0]?.sum || 0;
    assert.equal(liveSum, 40, 'only p2 (which kept conflicting) should still be allocated to the bill');
    assert.ok(Math.abs(billFresh.credit.paidAmount - liveSum) <= 0.005, `bill paidAmount ${billFresh.credit.paidAmount} != live allocations ${liveSum} — p1's freed amount leaked`);
  });

  it('a payment created before rev existed can still be voided or released', async () => {
    const a = await bill(R1, S1, 100, 1);
    const b = await bill(R1, S1, 50, 2);
    const legacyInsert = (id, expenseId, amount) => SupplierPayment.collection.insertOne({
      _id: id, restaurantId: R1, supplierId: S1, amount, paidAt: new Date('2026-09-20T06:00:00Z'), mode: 'upi', cashSource: 'drawer',
      allocations: [{ restaurantId: R1, expenseId, amount }], unallocated: 0, note: '', receiptUrl: '',
      recordedBy: { userId: actor.userId, name: actor.name, role: actor.role, via: actor.via },
      voided: { isVoided: false, by: null, byName: '', at: null, reason: '' },
      createdAt: new Date(), updatedAt: new Date(),
      // deliberately no `rev` field — simulates a doc written before it existed
    });
    const legacyVoidId = oid(); const legacyReleaseId = oid();
    await legacyInsert(legacyVoidId, a._id, 100);
    await legacyInsert(legacyReleaseId, b._id, 50);
    await Expense.updateOne({ _id: a._id }, { $set: { 'credit.paidAmount': 100, 'credit.status': 'paid' } });
    await Expense.updateOne({ _id: b._id }, { $set: { 'credit.paidAmount': 50, 'credit.status': 'paid' } });

    await svc.voidPayment({ paymentId: String(legacyVoidId), scope: { restaurantId: String(R1) }, actor, reason: 'legacy void' });
    assert.deepEqual(await state(a._id), { paidAmount: 0, status: 'unpaid' });

    await svc.releaseBill(String(b._id));
    assert.deepEqual(await state(b._id), { paidAmount: 0, status: 'unpaid' });
    const freshLegacy = await SupplierPayment.findById(legacyReleaseId).lean();
    assert.equal(freshLegacy.allocations.length, 0);
    assert.equal(freshLegacy.unallocated, 50);
  });
});
