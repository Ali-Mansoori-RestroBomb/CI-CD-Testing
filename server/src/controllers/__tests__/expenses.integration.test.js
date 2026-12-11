import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import express from 'express';
import request from 'supertest';
import { test, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';

vi.mock('../../services/storage.service.js', () => ({ putPublicObject: vi.fn(async () => 'https://cdn.test/receipt.jpg') }));

import Expense from '../../models/Expense.js';
import ExpenseCategory from '../../models/ExpenseCategory.js';
import Restaurant from '../../models/Restaurant.js';
import Order from '../../models/Order.js';
import ShiftReport from '../../models/ShiftReport.js';
import { seedGlobalExpenseCategories } from '../../scripts/seed-expense-categories.js';
import {
  createExpense, getExpense, listExpenses, voidExpense, expensesSummary,
  listCategories, createCategory, archiveCategory, uploadReceipt,
  approveExpense, rejectExpense, listPending, getExpenseSettings, updateExpenseSettings,
} from '../expenses.controller.js';
import { closeShift } from '../shift.controller.js';
import expensesRouter from '../../routes/expenses.routes.js'; // the real route file (Task 6 Step 3)

let mongo;
const RID = new mongoose.Types.ObjectId().toString();

beforeAll(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
afterAll(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => {
  await Expense.deleteMany({});
  await ExpenseCategory.deleteMany({});
  await Restaurant.deleteMany({});
  await Order.deleteMany({});
  await ShiftReport.deleteMany({});
});

// Minimal app injecting a user of role `role` for this restaurant.
function app(role = 'cashier') {
  const a = express();
  a.use(express.json());
  const inject = (req, _res, next) => { req.user = { id: 'u1', name: 'Cashy', role, restaurantId: RID }; req.params.restaurantId = RID; next(); };
  a.post('/x/expenses', inject, createExpense);
  a.get('/x/expenses', inject, listExpenses);
  a.get('/x/expenses/summary', inject, expensesSummary);
  a.get('/x/expenses/pending', inject, listPending);
  a.get('/x/expenses/settings', inject, getExpenseSettings);
  a.put('/x/expenses/settings', inject, updateExpenseSettings);
  a.get('/x/expenses/:id', inject, getExpense);
  a.post('/x/expenses/:id/void', inject, voidExpense);
  a.post('/x/expenses/:id/approve', inject, approveExpense);
  a.post('/x/expenses/:id/reject', inject, rejectExpense);
  a.get('/x/categories', inject, listCategories);
  a.post('/x/categories', inject, createCategory);
  a.post('/x/categories/:id/archive', inject, archiveCategory);
  return a;
}

test('seed is idempotent and listCategories returns defaults', async () => {
  const r1 = await seedGlobalExpenseCategories();
  const r2 = await seedGlobalExpenseCategories();
  expect(r1.inserted).toBeGreaterThan(0);
  expect(r2.inserted).toBe(0);
  const res = await request(app()).get('/x/categories');
  expect(res.status).toBe(200);
  expect(res.body.categories.length).toBe(r1.total);
});

test('create → list → get → summary → void flow', async () => {
  await seedGlobalExpenseCategories();
  const cat = await ExpenseCategory.findOne({ name: 'Rent' });

  const created = await request(app()).post('/x/expenses').send({ type: 'expense', amount: 800, paymentMode: 'cash', category: cat._id, paidTo: 'Landlord' });
  expect(created.status).toBe(201);
  expect(created.body.approval.status).toBe('approved');
  expect(created.body.recordedBy.name).toBe('Cashy');

  const list = await request(app()).get('/x/expenses');
  expect(list.body.total).toBe(1);
  expect(list.body.expenses[0].category.name).toBe('Rent'); // populated

  const summary = await request(app()).get('/x/expenses/summary?from=2000-01-01&to=2100-01-01');
  expect(summary.body.total).toBe(800);
  expect(summary.body.byMode.cash.total).toBe(800);

  // by-who breakdown groups by name even when staffId is null (M1)
  expect(summary.body.bySpentBy[0].name).toBe('Cashy');
  expect(summary.body.bySpentBy[0].staffId).toBeNull();
  // detail fetch populates category
  const one = await request(app()).get(`/x/expenses/${created.body._id}`);
  expect(one.body.category.name).toBe('Rent');

  const voided = await request(app()).post(`/x/expenses/${created.body._id}/void`).send({ reason: 'duplicate' });
  expect(voided.status).toBe(200);
  expect(voided.body.voided.isVoided).toBe(true);

  // voided rows drop out of summary + default list
  const after = await request(app()).get('/x/expenses/summary?from=2000-01-01&to=2100-01-01');
  expect(after.body.total).toBe(0);
  const list2 = await request(app()).get('/x/expenses');
  expect(list2.body.total).toBe(0);
});

test('validation: bad type/amount/missing category → 400', async () => {
  expect((await request(app()).post('/x/expenses').send({ type: 'expense', amount: 100, paymentMode: 'cash' })).status).toBe(400); // no category
  expect((await request(app()).post('/x/expenses').send({ type: 'expense', amount: 0, paymentMode: 'cash', category: new mongoose.Types.ObjectId() })).status).toBe(400);
  expect((await request(app()).post('/x/expenses').send({ type: 'deposit', amount: 100, paymentMode: 'cash' })).status).toBe(201); // deposit needs no category
});

test('custom category create + archive', async () => {
  const created = await request(app('manager')).post('/x/categories').send({ name: 'Festival Decor', kind: 'expense' });
  expect(created.status).toBe(201);
  const arch = await request(app('manager')).post(`/x/categories/${created.body._id}/archive`).send();
  expect(arch.status).toBe(200);
  const list = await request(app()).get('/x/categories');
  expect(list.body.categories.find((c) => c.name === 'Festival Decor')).toBeUndefined(); // archived excluded
});

test('rejects a custom category that duplicates a global default name', async () => {
  await seedGlobalExpenseCategories();
  const res = await request(app('manager')).post('/x/categories').send({ name: 'Rent', kind: 'expense' });
  expect(res.status).toBe(409);
});

// Exercises the REAL route file + its auth middleware composition.
test('router is mounted behind auth (401 without a token)', async () => {
  const a = express();
  a.use(express.json());
  a.use('/api/v1/restaurants', expensesRouter);
  const res = await request(a).get(`/api/v1/restaurants/${RID}/expenses`);
  expect([401, 403]).toContain(res.status); // authenticate rejects the missing token
});

test('threshold approval flow: pending → approve', async () => {
  // raw insert avoids Restaurant required-field validation — we only need the threshold readable
  await Restaurant.collection.insertOne({ _id: new mongoose.Types.ObjectId(RID), name: 'T', settings: { expenses: { approvalThreshold: 100 } } });

  // manager creates a 500 deposit → over the 100 threshold → pending
  const made = await request(app('manager')).post('/x/expenses').send({ type: 'deposit', amount: 500, paymentMode: 'cash' });
  expect(made.status).toBe(201);
  expect(made.body.approval.status).toBe('pending');

  // appears in the owner pending queue
  const pending = await request(app('owner')).get('/x/expenses/pending');
  expect(pending.body.expenses.length).toBe(1);

  // owner approves
  const ok = await request(app('owner')).post(`/x/expenses/${made.body._id}/approve`).send({ note: 'fine' });
  expect(ok.status).toBe(200);
  expect(ok.body.approval.status).toBe('approved');

  // and is gone from the pending queue
  const after = await request(app('owner')).get('/x/expenses/pending');
  expect(after.body.expenses.length).toBe(0);
});

test('closeShift nets only approved + non-voided + cash + in-window expenses', async () => {
  const ridObj = new mongoose.Types.ObjectId(RID);
  const now = new Date();

  // cash sales = 1000 (raw insert bypasses Order required-field validation;
  // explicit orderNumber avoids the unique (restaurantId, orderNumber) collision on null;
  // explicit externalOrderId avoids the sparse unique (restaurantId, externalVendor, externalOrderId)
  // collision — MongoMemoryServer 7 treats absent-field as null in that index)
  await Order.collection.insertMany([
    { restaurantId: ridObj, status: 'received', totalAmount: 600, paymentMethod: 'cash', orderNumber: 'ORD-0001', externalOrderId: 'ext-1', createdAt: now },
    { restaurantId: ridObj, status: 'received', totalAmount: 400, paymentMethod: 'cash', orderNumber: 'ORD-0002', externalOrderId: 'ext-2', createdAt: now },
  ]);

  const base = { restaurantId: ridObj, paymentMode: 'cash', occurredAt: now, approval: { status: 'approved' }, voided: { isVoided: false } };
  await Expense.create([
    { ...base, type: 'expense', amount: 300 },
    { ...base, type: 'withdrawal', amount: 200 },
    { ...base, type: 'deposit', amount: 100 },
    { ...base, type: 'expense', amount: 999, approval: { status: 'pending' } },          // excluded: pending
    { ...base, type: 'expense', amount: 999, voided: { isVoided: true } },               // excluded: voided
    { restaurantId: ridObj, type: 'expense', amount: 999, paymentMode: 'upi', occurredAt: now, approval: { status: 'approved' } }, // excluded: non-cash
    { ...base, type: 'expense', amount: 999, occurredAt: new Date('2020-01-01T00:00:00.000Z') }, // excluded: out of window
  ]);

  let body = null;
  const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(d) { body = d; return this; } };
  const req = {
    params: { restaurantId: RID },
    // openedAt: no open drawer here, so the legacy ad-hoc path needs the client's window (409 without it)
    body: { openingFloat: 500, actualCash: 1050, openedAt: new Date(Date.now() - 3600e3).toISOString() },
    user: { id: new mongoose.Types.ObjectId().toString(), name: 'Owner', role: 'owner', restaurantId: RID },
  };
  await closeShift(req, res, (e) => { throw e; });
  expect(res.statusCode).toBe(201);

  const saved = await ShiftReport.findOne({ restaurantId: ridObj }).lean();
  // expected = 500 float + 1000 sales + 100 deposit - 300 expense - 200 withdrawal = 1100
  expect(saved.paymentSummary.cash.expected).toBe(1100);
  expect(saved.paymentSummary.cash.expenses).toBe(300);
  expect(saved.paymentSummary.cash.withdrawals).toBe(200);
  expect(saved.paymentSummary.cash.payIns).toBe(100);
  expect(saved.paymentSummary.cash.variance).toBe(-50); // 1050 actual - 1100 expected
  expect(saved.openingFloat).toBe(500);
});
