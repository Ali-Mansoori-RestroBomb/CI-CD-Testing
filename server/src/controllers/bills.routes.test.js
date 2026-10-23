import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/** Route-level coverage for the outlet Utility Bills endpoints. */
describe('outlet bills routes', () => {
  let mongod, app, M, signToken, localNow;
  let r1, r2, rentCat, utilCat, ownerTok, owner2Tok, managerTok, cashierTok, customTok, customNoTickTok;
  let n = 0;

  async function issue(payload, userModel, userId, restaurantId) {
    const jwt = signToken({ email: 'x@x.com', ...payload });
    await M.Session.create({
      userId, userModel, restaurantId,
      tokenHash: crypto.createHash('sha256').update(jwt).digest('hex'),
    });
    return jwt;
  }
  const mkRest = (over = {}) => M.Restaurant.create({
    name: `R${++n}`, slug: `bills-${Date.now()}-${n}`, orderType: 'delivery',
    owner: { name: 'O', email: `o${n}${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
    plan: { tier: 'growth', isActive: true }, flags: { utilityBills: true }, ...over,
  });
  const staffTok = async (rest, role, extra = {}) => {
    const id = new mongoose.Types.ObjectId();
    return issue({ id: String(id), role, restaurantId: String(rest._id), name: `${role} person`, ...extra }, 'Staff', id, rest._id);
  };

  const u = (rid, p = '') => `/api/v1/restaurants/${rid}/bills${p}`;
  const auth = (tok) => ({ Authorization: `Bearer ${tok}` });
  const today = () => localNow('Asia/Kolkata').ymd;
  const rentBody = { name: 'Shop rent', kind: 'rent', dueDay: 5, usualAmount: 30000, paidTo: 'Landlord' };

  async function mkBill(rest, over = {}) {
    return M.UtilityBill.create({
      restaurantId: rest._id, name: 'Electricity', kind: 'electricity', cycle: 'monthly', dueDay: 5,
      usualAmount: 4200, expenseCategoryId: utilCat._id, startsOn: '2020-01-01', ...over,
    });
  }
  async function mkOpenOcc(rest, bill) {
    const t = today();
    return M.BillOccurrence.create({ restaurantId: rest._id, billId: bill._id, periodKey: t.slice(0, 7), dueDate: t, amount: 4200 });
  }

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    M = {
      Restaurant: (await import('../models/Restaurant.js')).default,
      Session: (await import('../models/Session.js')).default,
      UtilityBill: (await import('../models/UtilityBill.js')).default,
      BillOccurrence: (await import('../models/BillOccurrence.js')).default,
      Expense: (await import('../models/Expense.js')).default,
      ExpenseCategory: (await import('../models/ExpenseCategory.js')).default,
      Notification: (await import('../models/Notification.js')).default,
    };
    ({ signToken } = await import('../services/auth.service.js'));
    ({ localNow } = await import('../services/bills/billSchedule.js'));
    app = (await import('../app.js')).default;
    await M.BillOccurrence.init();
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
    rentCat = await M.ExpenseCategory.create({ restaurantId: null, name: 'Rent', kind: 'expense' });
    utilCat = await M.ExpenseCategory.create({ restaurantId: null, name: 'Utilities', kind: 'expense' });
    r1 = await mkRest();
    r2 = await mkRest();
    ownerTok = await issue({ id: String(r1._id), role: 'owner', restaurantId: String(r1._id) }, 'Restaurant', r1._id, r1._id);
    owner2Tok = await issue({ id: String(r2._id), role: 'owner', restaurantId: String(r2._id) }, 'Restaurant', r2._id, r2._id);
    managerTok = await staffTok(r1, 'manager');
    cashierTok = await staffTok(r1, 'cashier');
    customTok = await staffTok(r1, 'custom', { modulePerms: ['bills'] });
    customNoTickTok = await staffTok(r1, 'custom', { modulePerms: ['orders'] });
  });

  describe('gates', () => {
    test('flag off => 404 for the owner', async () => {
      await M.Restaurant.updateOne({ _id: r1._id }, { $set: { 'flags.utilityBills': false } });
      for (const p of ['', '/attention']) {
        const res = await request(app).get(u(r1._id, p)).set(auth(ownerTok));
        assert.equal(res.status, 404, p);
        assert.deepEqual(res.body, { error: 'Not found' });
      }
    });

    test("another outlet's owner => 403, not 404, while the flag is on there", async () => {
      const res = await request(app).get(u(r1._id)).set(auth(owner2Tok));
      assert.equal(res.status, 403);
    });

    test('manager: GET 200, template create 403, pay 200', async () => {
      let res = await request(app).get(u(r1._id)).set(auth(managerTok));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      res = await request(app).post(u(r1._id, '/templates')).set(auth(managerTok)).send(rentBody);
      assert.equal(res.status, 403);
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      res = await request(app).post(u(r1._id, `/occurrences/${occ._id}/pay`)).set(auth(managerTok))
        .send({ amount: 4200, paidOn: today(), mode: 'upi' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const after = await M.BillOccurrence.findById(occ._id).lean();
      assert.equal(after.status, 'paid');
      assert.equal(after.paid.via, 'outlet');
      assert.equal(await M.Expense.countDocuments({ restaurantId: r1._id }), 1);
    });

    test('cashier => 403', async () => {
      const res = await request(app).get(u(r1._id)).set(auth(cashierTok));
      assert.equal(res.status, 403);
    });

    test('custom role with the bills tick: GET 200, pay 200, unpay 403', async () => {
      let res = await request(app).get(u(r1._id)).set(auth(customTok));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      res = await request(app).post(u(r1._id, `/occurrences/${occ._id}/pay`)).set(auth(customTok))
        .send({ amount: 4200, paidOn: today(), mode: 'cash' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      res = await request(app).post(u(r1._id, `/occurrences/${occ._id}/unpay`)).set(auth(customTok));
      assert.equal(res.status, 403);
    });

    test('custom role without the bills tick => 403', async () => {
      const res = await request(app).get(u(r1._id)).set(auth(customNoTickTok));
      assert.equal(res.status, 403);
    });
  });

  describe('templates', () => {
    test('create with no category for kind rent stores the global Rent id', async () => {
      const res = await request(app).post(u(r1._id, '/templates')).set(auth(ownerTok)).send(rentBody);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(String(res.body.bill.expenseCategoryId), String(rentCat._id));
      assert.equal(res.body.bill.createdBy.role, 'owner');
      assert.equal(String(res.body.bill.restaurantId), String(r1._id));
    });

    test('create with no category for a non-rent kind stores Utilities', async () => {
      const res = await request(app).post(u(r1._id, '/templates')).set(auth(ownerTok))
        .send({ name: 'Wifi', kind: 'internet', dueDay: 10 });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(String(res.body.bill.expenseCategoryId), String(utilCat._id));
    });

    test('supplied category must be global or this outlet, expense, not archived', async () => {
      const other = await M.ExpenseCategory.create({ restaurantId: r2._id, name: 'Theirs', kind: 'expense' });
      const wd = await M.ExpenseCategory.create({ restaurantId: r1._id, name: 'Drawings', kind: 'withdrawal' });
      const arch = await M.ExpenseCategory.create({ restaurantId: r1._id, name: 'Old', kind: 'expense', archived: true });
      for (const c of [other, wd, arch]) {
        const res = await request(app).post(u(r1._id, '/templates')).set(auth(ownerTok))
          .send({ ...rentBody, expenseCategoryId: String(c._id) });
        assert.equal(res.status, 400, c.name);
      }
      const mine = await M.ExpenseCategory.create({ restaurantId: r1._id, name: 'Mine', kind: 'expense' });
      const res = await request(app).post(u(r1._id, '/templates')).set(auth(ownerTok))
        .send({ ...rentBody, expenseCategoryId: String(mine._id) });
      assert.equal(res.status, 201);
      assert.equal(String(res.body.bill.expenseCategoryId), String(mine._id));
    });

    test('validation rejects bad input with 400 and ignores unknown fields', async () => {
      const bad = [
        { ...rentBody, name: '  ' },
        { ...rentBody, name: 'x'.repeat(81) },
        { ...rentBody, kind: 'tax' },
        { ...rentBody, cycle: 'weekly' },
        { ...rentBody, dueDay: 0 },
        { ...rentBody, dueDay: 32 },
        { ...rentBody, dueDay: 4.5 },
        { ...rentBody, cycle: 'quarterly' },
        { ...rentBody, cycle: 'yearly', startMonth: 13 },
        { ...rentBody, usualAmount: 0 },
        { ...rentBody, usualAmount: 10_000_001 },
        { ...rentBody, usualAmount: 'abc' },
        { ...rentBody, paidTo: 'x'.repeat(121) },
      ];
      for (const body of bad) {
        const res = await request(app).post(u(r1._id, '/templates')).set(auth(ownerTok)).send(body);
        assert.equal(res.status, 400, JSON.stringify(body));
      }
      const res = await request(app).post(u(r1._id, '/templates')).set(auth(ownerTok))
        .send({ ...rentBody, name: '  Rent  ', usualAmount: null, archived: true, restaurantId: String(r2._id) });
      assert.equal(res.status, 201);
      assert.equal(res.body.bill.name, 'Rent');
      assert.equal(res.body.bill.archived, false);
      assert.equal(String(res.body.bill.restaurantId), String(r1._id));
    });

    test('PATCH pushes the change into open occurrences', async () => {
      const bill = await mkBill(r1);
      const occ = await mkOpenOcc(r1, bill);
      const res = await request(app).patch(u(r1._id, `/templates/${bill._id}`)).set(auth(ownerTok)).send({ usualAmount: 5000 });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.bill.usualAmount, 5000);
      assert.equal(res.body.bill.updatedBy.role, 'owner');
      assert.equal((await M.BillOccurrence.findById(occ._id).lean()).amount, 5000);
    });

    test("PATCH of another outlet's bill => 404", async () => {
      const bill = await mkBill(r2);
      const res = await request(app).patch(u(r1._id, `/templates/${bill._id}`)).set(auth(ownerTok)).send({ usualAmount: 5000 });
      assert.equal(res.status, 404);
    });

    test('archive skips open occurrences and resolves their reminders', async () => {
      const bill = await mkBill(r1);
      const open = await mkOpenOcc(r1, bill);
      const paid = await M.BillOccurrence.create({
        restaurantId: r1._id, billId: bill._id, periodKey: '2020-01', dueDate: '2020-01-05', status: 'paid',
        paid: { at: new Date(), byName: 'x', amount: 1, mode: 'upi', via: 'outlet' },
      });
      await M.Notification.create({ restaurantId: r1._id, type: 'bill_due', title: 'due', refType: 'bill', refId: open._id });
      await M.Notification.create({ restaurantId: r1._id, type: 'bill_overdue', title: 'late', refType: 'bill', refId: open._id });

      const res = await request(app).post(u(r1._id, `/templates/${bill._id}/archive`)).set(auth(ownerTok));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal((await M.UtilityBill.findById(bill._id).lean()).archived, true);

      const o = await M.BillOccurrence.findById(open._id).lean();
      assert.equal(o.status, 'skipped');
      assert.ok(o.skipped?.at);
      assert.equal(o.skipped.byName, 'x@x.com'); // owner token carries no name: falls back to email
      assert.equal(o.history.at(-1).action, 'skipped');
      assert.equal((await M.BillOccurrence.findById(paid._id).lean()).status, 'paid');
      const notifs = await M.Notification.find({ refId: open._id }).lean();
      assert.ok(notifs.every((x) => x.status === 'resolved'));

      // Archived bills drop out of GET /bills and no longer generate occurrences.
      const list = await request(app).get(u(r1._id)).set(auth(ownerTok));
      assert.equal(list.status, 200);
      assert.equal(list.body.bills.length, 0);
    });

    test('manager cannot archive or PATCH a template', async () => {
      const bill = await mkBill(r1);
      let res = await request(app).post(u(r1._id, `/templates/${bill._id}/archive`)).set(auth(managerTok));
      assert.equal(res.status, 403);
      res = await request(app).patch(u(r1._id, `/templates/${bill._id}`)).set(auth(managerTok)).send({ usualAmount: 1 });
      assert.equal(res.status, 403);
    });
  });

  describe('calendar and occurrences', () => {
    test('GET /bills creates occurrences once and returns { occurrences, bills, todayYmd }', async () => {
      await mkBill(r1);
      let res = await request(app).get(u(r1._id)).set(auth(ownerTok));
      assert.equal(res.status, 200);
      assert.equal(res.body.todayYmd, today());
      assert.equal(res.body.bills.length, 1);
      const first = await M.BillOccurrence.countDocuments({ restaurantId: r1._id });
      assert.equal(first, 2); // this period + next
      assert.equal(res.body.occurrences.length, 2);
      res = await request(app).get(u(r1._id)).set(auth(ownerTok));
      assert.equal(res.status, 200);
      assert.equal(await M.BillOccurrence.countDocuments({ restaurantId: r1._id }), first);
    });

    test("todayYmd and pay validation use the outlet's BUSINESS date", async () => {
      // A 23:59 business-day start: almost all day long, today's business date is yesterday.
      await M.Restaurant.updateOne({ _id: r1._id }, { $set: { 'settings.businessDayStart': '23:59' } });
      const expected = localNow('Asia/Kolkata', new Date(Date.now() - 1439 * 60000)).ymd;
      let res = await request(app).get(u(r1._id)).set(auth(ownerTok));
      assert.equal(res.status, 200);
      assert.equal(res.body.todayYmd, expected);
      res = await request(app).get(u(r1._id, '/attention')).set(auth(ownerTok));
      assert.equal(res.body.todayYmd, expected);
      if (expected !== today()) {
        // The calendar date is "tomorrow" for this outlet's business day.
        const occ = await mkOpenOcc(r1, await mkBill(r1));
        res = await request(app).post(u(r1._id, `/occurrences/${occ._id}/pay`)).set(auth(ownerTok))
          .send({ amount: 4200, paidOn: today(), mode: 'upi' });
        assert.equal(res.status, 400);
        assert.match(res.body.error, /future/);
      }
    });

    test('cash paid today is stamped now, not noon', async () => {
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      const before = Date.now();
      const res = await request(app).post(u(r1._id, `/occurrences/${occ._id}/pay`)).set(auth(ownerTok))
        .send({ amount: 4200, paidOn: today(), mode: 'cash', cashSource: 'drawer' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const at = new Date(res.body.expense.occurredAt).getTime();
      assert.ok(at >= before - 1000 && at <= Date.now() + 1000, new Date(at).toISOString());
    });

    test('a new template starts today: its first occurrence is never already overdue', async () => {
      const t = today();
      const res = await request(app).post(u(r1._id, '/templates')).set(auth(ownerTok))
        .send({ ...rentBody, dueDay: 1 });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(res.body.bill.startsOn, t);
      const list = await request(app).get(u(r1._id)).set(auth(ownerTok));
      assert.equal(list.status, 200);
      const due = list.body.occurrences.map((o) => o.dueDate);
      assert.ok(due.every((d) => d >= t), due.join());
      if (t.slice(8) !== '01') assert.ok(!due.some((d) => d.startsWith(t.slice(0, 7))), 'no current-month row');
    });

    test('GET /bills returns earlierOpen: open rows due before this month, scoped to the outlet', async () => {
      const bill = await mkBill(r1);
      const t = today();
      const [y, m] = t.split('-').map(Number);
      const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
      const old = await M.BillOccurrence.create({ restaurantId: r1._id, billId: bill._id, periodKey: prev, dueDate: `${prev}-05`, amount: 4200 });
      const other = await mkBill(r2);
      await M.BillOccurrence.create({ restaurantId: r2._id, billId: other._id, periodKey: prev, dueDate: `${prev}-05`, amount: 1 });
      const res = await request(app).get(u(r1._id)).set(auth(ownerTok));
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.earlierOpen.map((o) => [String(o._id), o.state]), [[String(old._id), 'overdue']]);
      assert.equal(res.body.earlierOpen[0].billName, 'Electricity');
    });

    test('GET /bills rejects a malformed period', async () => {
      const res = await request(app).get(u(r1._id, '?from=2026-13&to=2026-10')).set(auth(ownerTok));
      assert.equal(res.status, 400);
    });

    test('GET /bills/attention lists the due-today bill', async () => {
      await mkOpenOcc(r1, await mkBill(r1));
      const res = await request(app).get(u(r1._id, '/attention')).set(auth(managerTok));
      assert.equal(res.status, 200);
      assert.equal(res.body.rows.length, 1);
      assert.equal(res.body.rows[0].state, 'due_soon');
      assert.match(res.body.todayYmd, /^\d{4}-\d{2}-\d{2}$/);
    });

    test('PATCH occurrence: amount validated, manager allowed', async () => {
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      for (const amount of [0, -1, 10_000_001, 'abc']) {
        const res = await request(app).patch(u(r1._id, `/occurrences/${occ._id}`)).set(auth(managerTok)).send({ amount });
        assert.equal(res.status, 400, String(amount));
      }
      const res = await request(app).patch(u(r1._id, `/occurrences/${occ._id}`)).set(auth(managerTok)).send({ amount: 3900 });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.occurrence.amount, 3900);
    });

    test('pay refuses credit (400) and maps service 409s', async () => {
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      let res = await request(app).post(u(r1._id, `/occurrences/${occ._id}/pay`)).set(auth(ownerTok))
        .send({ amount: 4200, paidOn: today(), mode: 'credit' });
      assert.equal(res.status, 400);
      res = await request(app).post(u(r1._id, `/occurrences/${occ._id}/pay`)).set(auth(ownerTok))
        .send({ amount: 4200, paidOn: today(), mode: 'upi' });
      assert.equal(res.status, 200);
      res = await request(app).post(u(r1._id, `/occurrences/${occ._id}/pay`)).set(auth(ownerTok))
        .send({ amount: 4200, paidOn: today(), mode: 'upi' });
      assert.equal(res.status, 409);
    });

    test('owner unpay and skip; manager cannot skip', async () => {
      const bill = await mkBill(r1);
      const occ = await mkOpenOcc(r1, bill);
      let res = await request(app).post(u(r1._id, `/occurrences/${occ._id}/skip`)).set(auth(managerTok));
      assert.equal(res.status, 403);
      res = await request(app).post(u(r1._id, `/occurrences/${occ._id}/pay`)).set(auth(ownerTok))
        .send({ amount: 4200, paidOn: today(), mode: 'upi' });
      assert.equal(res.status, 200);
      res = await request(app).post(u(r1._id, `/occurrences/${occ._id}/unpay`)).set(auth(ownerTok));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.occurrence.status, 'open');
      res = await request(app).post(u(r1._id, `/occurrences/${occ._id}/skip`)).set(auth(ownerTok));
      assert.equal(res.status, 200);
      assert.equal(res.body.occurrence.status, 'skipped');
    });

    test("occurrence of another outlet => 404 through this outlet's URL", async () => {
      const occ = await mkOpenOcc(r2, await mkBill(r2));
      const res = await request(app).patch(u(r1._id, `/occurrences/${occ._id}`)).set(auth(ownerTok)).send({ amount: 1 });
      assert.equal(res.status, 404);
    });
  });
});
