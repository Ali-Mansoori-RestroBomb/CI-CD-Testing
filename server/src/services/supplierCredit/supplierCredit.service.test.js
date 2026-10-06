import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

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
});
