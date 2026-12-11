import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, UtilityBill, BillOccurrence, Restaurant, ExpenseCategory, svc;
let rid, bill;
const actor = { id: String(new mongoose.Types.ObjectId()), name: 'Owner O', role: 'owner' };

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined },
  });
  await mongoose.connect(mongod.getUri(), { dbName: 'billTemplateTest' });
  UtilityBill = (await import('../../models/UtilityBill.js')).default;
  BillOccurrence = (await import('../../models/BillOccurrence.js')).default;
  Restaurant = (await import('../../models/Restaurant.js')).default;
  ExpenseCategory = (await import('../../models/ExpenseCategory.js')).default;
  svc = await import('./billTemplate.service.js');
  await BillOccurrence.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Promise.all([UtilityBill, BillOccurrence, Restaurant, ExpenseCategory].map((M) => M.deleteMany({})));
  const r = await Restaurant.create({ name: 'Sip & Kush', owner: { name: 'o', email: 'o@x.com', phone: '1', passwordHash: 'h' } });
  rid = r._id;
  const cat = await ExpenseCategory.create({ restaurantId: null, name: 'Utilities', kind: 'expense' });
  bill = await UtilityBill.create({
    restaurantId: rid, name: 'Water', kind: 'water', cycle: 'monthly', dueDay: 25,
    usualAmount: 900, expenseCategoryId: cat._id, startsOn: '2026-01-01',
  });
  for (const periodKey of ['2026-10', '2026-11', '2026-12']) {
    await BillOccurrence.create({ restaurantId: rid, billId: bill._id, periodKey, dueDate: `${periodKey}-25`, amount: 900 });
  }
});

describe('updateTemplate — cycle / start month change', () => {
  it('skips open, unedited occurrences in months the bill no longer falls in', async () => {
    await BillOccurrence.updateOne({ billId: bill._id, periodKey: '2026-12' }, { $set: { editedAmount: true, amount: 950 } });
    await svc.updateTemplate(rid, bill._id, { cycle: 'quarterly', startMonth: 11 }, actor);
    const rows = await BillOccurrence.find({ billId: bill._id }).sort('periodKey').lean();
    assert.deepEqual(rows.map((r) => [r.periodKey, r.status]),
      [['2026-10', 'skipped'], ['2026-11', 'open'], ['2026-12', 'open']]);
    const oct = rows[0];
    assert.equal(oct.skipped.byName, 'Owner O');
    assert.equal(oct.history.at(-1).action, 'skipped');
    assert.equal(oct.history.at(-1).byName, 'Owner O');
  });

  it('a paid occurrence is never touched; an unchanged cycle skips nothing', async () => {
    await BillOccurrence.updateOne({ billId: bill._id, periodKey: '2026-10' }, { $set: { status: 'paid' } });
    await svc.updateTemplate(rid, bill._id, { usualAmount: 1000 }, actor);
    assert.equal(await BillOccurrence.countDocuments({ billId: bill._id, status: 'skipped' }), 0);
    await svc.updateTemplate(rid, bill._id, { cycle: 'yearly', startMonth: 12 }, actor);
    const rows = await BillOccurrence.find({ billId: bill._id }).sort('periodKey').lean();
    assert.deepEqual(rows.map((r) => [r.periodKey, r.status]),
      [['2026-10', 'paid'], ['2026-11', 'skipped'], ['2026-12', 'open']]);
  });
});
