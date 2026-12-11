import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Task 3: envelope deposits feed into computeCashPosition (hand -> bank) and into
// the extended daily report (cashBlock.envelopeDeposited / envelopeBalance). Drawer
// math (buildCloseReportFields' `expected`) and expensesSummary must be untouched —
// a deposit is never an expense and never touches the physical drawer count.
let mongod, Restaurant, ShiftReport, EnvelopeDeposit, CashEnvelope, Order, Expense, Supplier;
let computeCashPosition, expensesSummary, getDailyReport, buildCloseReportFields, envelopeSvc;

before(async () => {
  mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
  Restaurant = (await import('../../models/Restaurant.js')).default;
  ShiftReport = (await import('../../models/ShiftReport.js')).default;
  EnvelopeDeposit = (await import('../../models/EnvelopeDeposit.js')).default;
  CashEnvelope = (await import('../../models/CashEnvelope.js')).default;
  Order = (await import('../../models/Order.js')).default;
  Expense = (await import('../../models/Expense.js')).default;
  Supplier = (await import('../../models/Supplier.js')).default; // registered for supplierCashOut's populate
  ({ computeCashPosition } = await import('../cashPosition.service.js'));
  ({ expensesSummary } = await import('../../controllers/expenses.controller.js'));
  await import('../../models/ExpenseCategory.js'); // registered for Expense.category populate
  await import('../../models/PurchaseOrder.js');   // registered for creditPOs populate
  ({ buildCloseReportFields } = await import('../drawerClose.service.js'));
  ({ getDailyReport } = await import('../../controllers/shift.controller.js'));
  envelopeSvc = await import('./envelope.service.js');
  await CashEnvelope.init();
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mockRes() { return { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } }; }

describe('cash envelope — cash position + daily report', () => {
  let rest;

  beforeEach(async () => {
    await Promise.all([Restaurant, ShiftReport, EnvelopeDeposit, CashEnvelope, Order, Expense, Supplier].map((M) => M.deleteMany({})));
    rest = await Restaurant.create({
      name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' },
      flags: { cashEnvelope: true, dailyReportBankOut: true },
    });
  });

  it('cash position: a 500 deposit moves cash in hand -> bank, all-time and today', async () => {
    await envelopeSvc.startEnvelope(rest._id, { openingBalance: 1000, startedAt: new Date(Date.now() - 3600_000) });
    await envelopeSvc.createDeposit(rest._id, { amount: 500, recordedBy: { name: 'M' } });

    const pos = await computeCashPosition(rest._id);
    assert.equal(pos.cashInHand.total, -500);
    assert.equal(pos.cashInHand.today, -500);
    assert.equal(pos.cashInBank.total, 500);
    assert.equal(pos.cashInBank.today, 500);
  });

  it('expensesSummary total is unchanged by an envelope deposit', async () => {
    await envelopeSvc.startEnvelope(rest._id, { openingBalance: 1000, startedAt: new Date(Date.now() - 3600_000) });
    await envelopeSvc.createDeposit(rest._id, { amount: 500, recordedBy: {} });

    const res = mockRes();
    await expensesSummary({ params: { restaurantId: String(rest._id) }, query: {}, user: { restaurantId: String(rest._id) } }, res, (e) => { throw e; });
    assert.equal(res.body.total, 0);
  });

  it('drawer close `expected` is unchanged by an envelope deposit', async () => {
    const windowFrom = new Date(Date.now() - 3600_000);
    await envelopeSvc.startEnvelope(rest._id, { openingBalance: 1000, startedAt: windowFrom });
    await envelopeSvc.createDeposit(rest._id, { amount: 500, recordedBy: {} });

    const f = await buildCloseReportFields(rest._id, { shiftStart: windowFrom, shiftEnd: new Date(), openingFloat: 1000, actualCash: null });
    assert.equal(f.paymentSummary.cash.expected, 1000); // no sales/expenses in window — the deposit must not touch drawer math
  });

  it('daily report: cash.envelopeDeposited + cash.envelopeBalance when both flags are on', async () => {
    const windowFrom = new Date(Date.now() - 3600_000);
    await ShiftReport.create({ restaurantId: rest._id, status: 'open', shiftDate: windowFrom, openedAt: windowFrom, windowFrom, openingFloat: 500, openedByName: 'R' });
    await envelopeSvc.startEnvelope(rest._id, { openingBalance: 1000, startedAt: windowFrom });
    await envelopeSvc.createDeposit(rest._id, { amount: 500, recordedBy: {} });

    const user = { restaurantId: String(rest._id), id: String(new mongoose.Types.ObjectId()), name: 'R' };
    const res = mockRes();
    await getDailyReport({ params: { restaurantId: String(rest._id) }, query: {}, user }, res, (e) => { if (e) throw e; });

    assert.equal(res.body.hasData, true);
    assert.equal(res.body.cash.envelopeDeposited, 500);
    const svcBalance = (await envelopeSvc.getEnvelope(rest._id)).balance;
    assert.equal(res.body.cash.envelopeBalance, svcBalance);
  });

  // Final review #2: envelopeBalance is a live "now" figure — only on the open
  // shift or the outlet's most recent closed shift, never on an older report.
  it('daily report: latest closed shift carries envelopeBalance; an older closed shift does not', async () => {
    const t0 = Date.now();
    const older = await ShiftReport.create({
      restaurantId: rest._id, status: 'closed', shiftDate: new Date(t0 - 3 * 86400e3),
      openedAt: new Date(t0 - 3 * 86400e3), windowFrom: new Date(t0 - 3 * 86400e3), closedAt: new Date(t0 - 3 * 86400e3 + 3600e3),
      openingFloat: 500, openedByName: 'R', retainedFloat: 100, paymentSummary: { cash: { actual: 600, expected: 600 } },
    });
    const latest = await ShiftReport.create({
      restaurantId: rest._id, status: 'closed', shiftDate: new Date(t0 - 86400e3),
      openedAt: new Date(t0 - 86400e3), windowFrom: new Date(t0 - 86400e3), closedAt: new Date(t0 - 86400e3 + 3600e3),
      openingFloat: 500, openedByName: 'R', retainedFloat: 100, paymentSummary: { cash: { actual: 600, expected: 600 } },
    });
    await envelopeSvc.startEnvelope(rest._id, { openingBalance: 1000, startedAt: new Date(t0 - 4 * 86400e3) });
    const user = { restaurantId: String(rest._id), id: String(new mongoose.Types.ObjectId()), name: 'R' };

    const resLatest = mockRes();
    await getDailyReport({ params: { restaurantId: String(rest._id) }, query: { shiftId: String(latest._id) }, user }, resLatest, (e) => { if (e) throw e; });
    assert.equal(resLatest.body.cash.envelopeBalance, (await envelopeSvc.getEnvelope(rest._id)).balance);

    const resOld = mockRes();
    await getDailyReport({ params: { restaurantId: String(rest._id) }, query: { shiftId: String(older._id) }, user }, resOld, (e) => { if (e) throw e; });
    assert.equal('envelopeBalance' in resOld.body.cash, false);
    assert.equal(resOld.body.cash.envelopeDeposited, 0);
  });

  // The real 9 Teas state: extended daily report ON, envelope OFF → neither key.
  it('daily report: dailyReportBankOut on + cashEnvelope off has neither envelope key', async () => {
    const restOff = await Restaurant.create({
      name: 'R2', owner: { name: 'O', email: `o2${Date.now()}@t.com`, phone: '9', passwordHash: 'h' },
      flags: { cashEnvelope: false, dailyReportBankOut: true },
    });
    const windowFrom = new Date(Date.now() - 3600_000);
    await ShiftReport.create({ restaurantId: restOff._id, status: 'open', shiftDate: windowFrom, openedAt: windowFrom, windowFrom, openingFloat: 500, openedByName: 'R' });

    const user = { restaurantId: String(restOff._id), id: String(new mongoose.Types.ObjectId()), name: 'R' };
    const res = mockRes();
    await getDailyReport({ params: { restaurantId: String(restOff._id) }, query: {}, user }, res, (e) => { if (e) throw e; });

    assert.equal(res.body.hasData, true);
    assert.equal(res.body.extendedReport, true);
    assert.equal('envelopeDeposited' in res.body.cash, false);
    assert.equal('envelopeBalance' in res.body.cash, false);
  });
});
