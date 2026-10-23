import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { canAccessGroupPath } from '../config/groupModules.js';
import { GROUP_ROLE_PRESETS } from '../config/groupRoles.js';

/** Route-level coverage for the chain console Utility Bills endpoints. */
describe('chain bills routes', () => {
  let mongod, app, M, signToken, localNow;
  let r1, r2, r3, rOut, group, utilCat, rentCat;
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
    name: `Branch ${++n}`, slug: `gbills-${Date.now()}-${n}`, orderType: 'delivery',
    owner: { name: 'O', email: `o${n}${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
    plan: { tier: 'growth', isActive: true }, flags: { utilityBills: true }, ...over,
  });
  const memberTok = async (perms, { name = 'Asha', title = 'COO' } = {}) => {
    const m = await M.GroupMember.create({ groupId: group._id, name, title, email: `m${++n}@x.com`, passwordHash: 'h', permissions: perms });
    return issue({
      id: String(m._id), role: 'group_member', groupId: String(group._id), chainTier: 'member',
      groupMemberId: String(m._id), groupPerms: perms,
    }, 'RestaurantGroup', m._id);
  };
  const ownerTok = async () => {
    const o = await M.GroupMember.create({ groupId: group._id, name: 'Ravi', title: 'Owner', email: `own${++n}@x.com`, passwordHash: 'h', isOwner: true });
    return issue({
      id: String(group._id), role: 'group_owner', groupId: String(group._id), chainTier: 'owner', groupMemberId: String(o._id),
    }, 'RestaurantGroup', group._id);
  };

  const g = (p = '') => `/api/v1/group/bills${p}`;
  const auth = (tok) => ({ Authorization: `Bearer ${tok}` });
  const today = () => localNow('Asia/Kolkata').ymd;
  const rentBody = { name: 'Shop rent', kind: 'rent', dueDay: 5, usualAmount: 30000, paidTo: 'Landlord' };

  async function mkBill(rest, over = {}) {
    return M.UtilityBill.create({
      restaurantId: rest._id, name: 'Electricity', kind: 'electricity', cycle: 'monthly', dueDay: 5,
      usualAmount: 9000, expenseCategoryId: utilCat._id, startsOn: '2020-01-01', ...over,
    });
  }
  async function mkOpenOcc(rest, bill) {
    const t = today();
    return M.BillOccurrence.create({ restaurantId: rest._id, billId: bill._id, periodKey: t.slice(0, 7), dueDate: t, amount: 9000 });
  }
  const payBody = (over = {}) => ({ amount: 9000, paidOn: today(), mode: 'bank', ...over });

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    M = {
      Restaurant: (await import('../models/Restaurant.js')).default,
      RestaurantGroup: (await import('../models/RestaurantGroup.js')).default,
      GroupMember: (await import('../models/GroupMember.js')).default,
      Session: (await import('../models/Session.js')).default,
      UtilityBill: (await import('../models/UtilityBill.js')).default,
      BillOccurrence: (await import('../models/BillOccurrence.js')).default,
      Expense: (await import('../models/Expense.js')).default,
      ExpenseCategory: (await import('../models/ExpenseCategory.js')).default,
      ChainAuditLog: (await import('../models/ChainAuditLog.js')).default,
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
    r3 = await mkRest({ flags: { utilityBills: false } });
    rOut = await mkRest();
    group = await M.RestaurantGroup.create({
      name: `G${++n}`, owner: { name: 'O', email: `g${n}@x.com`, phone: '9000000000', passwordHash: 'x' },
      branches: [r1, r2, r3].map((b) => ({ restaurantId: b._id, access: 'full' })),
    });
  });

  describe('permission config', () => {
    test('bills is Full; view sees; view+pay pays and edits a month; manage adds the rest', () => {
      const rid = String(new mongoose.Types.ObjectId());
      const id = String(new mongoose.Types.ObjectId());
      const pay = [['POST', `/group/bills/${rid}/occurrences/${id}/pay`], ['PATCH', `/group/bills/${rid}/occurrences/${id}`]];
      const manage = [
        ['POST', `/group/bills/${rid}/templates`],
        ['PATCH', `/group/bills/${rid}/templates/${id}`],
        ['POST', `/group/bills/${rid}/templates/${id}/archive`],
        ['POST', `/group/bills/${rid}/occurrences/${id}/skip`],
        ['POST', `/group/bills/${rid}/occurrences/${id}/unpay`],
      ];
      const can = (perms, [m, p]) => canAccessGroupPath(perms, p, m);
      for (const perms of [['bills'], ['bills:view'], ['bills:view', 'bills:pay']]) {
        assert.equal(canAccessGroupPath(perms, '/group/bills', 'GET'), true, perms.join());
        assert.equal(canAccessGroupPath(perms, '/group/bills/attention', 'GET'), true, perms.join());
      }
      for (const r of [...pay, ...manage]) {
        assert.equal(can(['bills'], r), true, `Full: ${r}`);
        assert.equal(can(['bills:view'], r), false, `view: ${r}`);
        assert.equal(can(['bills:view', 'bills:pay', 'bills:manage'], r), true, `view+pay+manage: ${r}`);
      }
      for (const r of pay) assert.equal(can(['bills:view', 'bills:pay'], r), true, `view+pay: ${r}`);
      for (const r of manage) assert.equal(can(['bills:view', 'bills:pay'], r), false, `view+pay: ${r}`);
      assert.equal(canAccessGroupPath(['finance'], '/group/bills', 'GET'), false);
    });

    test('COO and CEO presets hold bills (Full); COO gets branch bills', () => {
      for (const k of ['coo', 'ceo']) {
        assert.ok(GROUP_ROLE_PRESETS[k].permissions.includes('bills'), `${k} lacks bills`);
      }
      assert.ok(GROUP_ROLE_PRESETS.coo.branchPermissions.includes('bills'));
      for (const k of ['cfo', 'cmo', 'rnd']) {
        assert.ok(!GROUP_ROLE_PRESETS[k].permissions.some((p) => p.startsWith('bills')), `${k} gained bills`);
      }
    });
  });

  describe('member with bills:view + bills:pay', () => {
    test('GET lists flagged branches with names; template create 403; pay 200 and pending', async () => {
      const tok = await memberTok(['bills:view', 'bills:pay']);
      await mkOpenOcc(r1, await mkBill(r1));
      await mkOpenOcc(r2, await mkBill(r2, { name: 'Water', kind: 'water' }));
      await mkOpenOcc(r3, await mkBill(r3, { name: 'Gas', kind: 'gas' }));

      let res = await request(app).get(g()).set(auth(tok));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const rids = new Set(res.body.occurrences.map((o) => String(o.restaurantId)));
      assert.deepEqual([...rids].sort(), [String(r1._id), String(r2._id)].sort());
      const row = res.body.occurrences.find((o) => String(o.restaurantId) === String(r1._id));
      assert.equal(row.branchName, r1.name);
      assert.ok(res.body.occurrences.every((o, i, a) => i === 0 || a[i - 1].dueDate <= o.dueDate));

      res = await request(app).get(g(`?rid=${r2._id}`)).set(auth(tok));
      assert.equal(res.status, 200);
      assert.deepEqual([...new Set(res.body.occurrences.map((o) => String(o.restaurantId)))], [String(r2._id)]);

      res = await request(app).get(g('/attention')).set(auth(tok));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.rows.length, 2);
      assert.ok(res.body.rows.every((r) => r.branchName));
      assert.ok(res.body.rows.every((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.todayYmd)));

      res = await request(app).post(g(`/${r1._id}/templates`)).set(auth(tok)).send(rentBody);
      assert.equal(res.status, 403);

      const occ = await M.BillOccurrence.findOne({ restaurantId: r1._id });
      res = await request(app).post(g(`/${r1._id}/occurrences/${occ._id}/pay`)).set(auth(tok)).send(payBody());
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const exp = await M.Expense.findOne({ restaurantId: r1._id }).lean();
      assert.equal(exp.amount, 9000);
      assert.equal(exp.approval.status, 'pending');
      assert.equal(exp.recordedBy.role, 'chain');
      assert.equal(exp.recordedBy.name, 'Asha (COO)');
      const after = await M.BillOccurrence.findById(occ._id).lean();
      assert.equal(after.paid.via, 'chain');

      const audit = await M.ChainAuditLog.findOne({ action: 'bills.paid' }).lean();
      assert.ok(audit, 'expected a bills.paid audit row');
      assert.equal(String(audit.restaurantId), String(r1._id));
      assert.equal(audit.amount, 9000);
    });

    test('a trailing slash on the template POST is still refused', async () => {
      const tok = await memberTok(['bills:view', 'bills:pay']);
      const res = await request(app).post(g(`/${r1._id}/templates/`)).set(auth(tok)).send(rentBody);
      assert.equal(res.status, 403);
      assert.equal(await M.UtilityBill.countDocuments({}), 0);
    });

    test('every handler re-checks its power itself, without the route gate', async () => {
      const ctrl = await import('./groupBills.controller.js');
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      const id = String(new mongoose.Types.ObjectId());
      const call = async (fn, perms, params) => {
        const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } };
        const req = {
          params: { rid: String(r1._id), ...params }, query: {}, body: {}, ip: '',
          user: { id, groupMemberId: id, role: 'group_member', chainTier: 'member', groupId: String(group._id), groupPerms: perms },
          app: { get: () => null },
        };
        await fn(req, res, (e) => { throw e; });
        return res.statusCode;
      };
      const viewPay = ['bills:view', 'bills:pay'];
      for (const [fn, params] of [
        [ctrl.createGroupBillTemplate, {}],
        [ctrl.updateGroupBillTemplate, { tid: String(occ.billId) }],
        [ctrl.archiveGroupBillTemplate, { tid: String(occ.billId) }],
        [ctrl.skipGroupBillOccurrence, { id: String(occ._id) }],
        [ctrl.unpayGroupBillOccurrence, { id: String(occ._id) }],
      ]) assert.equal(await call(fn, viewPay, params), 403, fn.name);
      for (const fn of [ctrl.payGroupBillOccurrence, ctrl.patchGroupBillOccurrence]) {
        assert.equal(await call(fn, ['bills:view'], { id: String(occ._id) }), 403, fn.name);
      }
      assert.equal(await M.Expense.countDocuments({}), 0);
      assert.equal((await M.BillOccurrence.findById(occ._id).lean()).status, 'open');
    });

    test('unpay and skip are refused', async () => {
      const tok = await memberTok(['bills:view', 'bills:pay']);
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      for (const v of ['skip', 'unpay']) {
        const res = await request(app).post(g(`/${r1._id}/occurrences/${occ._id}/${v}`)).set(auth(tok));
        assert.equal(res.status, 403, v);
      }
    });
  });

  describe('member with bills:view only', () => {
    test('reads, but cannot pay or edit a month', async () => {
      const tok = await memberTok(['bills:view']);
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      let res = await request(app).get(g()).set(auth(tok));
      assert.equal(res.status, 200);
      res = await request(app).post(g(`/${r1._id}/occurrences/${occ._id}/pay`)).set(auth(tok)).send(payBody());
      assert.equal(res.status, 403);
      res = await request(app).patch(g(`/${r1._id}/occurrences/${occ._id}`)).set(auth(tok)).send({ amount: 1 });
      assert.equal(res.status, 403);
      assert.equal(await M.Expense.countDocuments({}), 0);
    });
  });

  describe('member with bills (Full)', () => {
    test('pay is approved straight away, recorded as chain', async () => {
      const tok = await memberTok(['bills']);
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      const res = await request(app).post(g(`/${r1._id}/occurrences/${occ._id}/pay`)).set(auth(tok)).send(payBody());
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const exp = await M.Expense.findOne({ restaurantId: r1._id }).lean();
      assert.equal(exp.amount, 9000);
      assert.equal(exp.approval.status, 'approved');
      assert.equal(exp.recordedBy.role, 'chain');
    });

    test('view + pay + manage ticks: pay is approved too', async () => {
      const tok = await memberTok(['bills:view', 'bills:pay', 'bills:manage']);
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      const res = await request(app).post(g(`/${r1._id}/occurrences/${occ._id}/pay`)).set(auth(tok)).send(payBody());
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal((await M.Expense.findOne({ restaurantId: r1._id }).lean()).approval.status, 'approved');
    });

    test('cash is refused from the chain console', async () => {
      const tok = await memberTok(['bills']);
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      const res = await request(app).post(g(`/${r1._id}/occurrences/${occ._id}/pay`)).set(auth(tok))
        .send(payBody({ mode: 'cash', cashSource: 'drawer' }));
      assert.equal(res.status, 400);
      assert.equal(await M.Expense.countDocuments({}), 0);
    });

    test('templates: create, update, archive — each audited', async () => {
      const tok = await memberTok(['bills']);
      let res = await request(app).post(g(`/${r1._id}/templates`)).set(auth(tok)).send(rentBody);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(String(res.body.bill.restaurantId), String(r1._id));
      assert.equal(String(res.body.bill.expenseCategoryId), String(rentCat._id));
      assert.equal(res.body.bill.createdBy.role, 'chain');
      const tid = res.body.bill._id;

      res = await request(app).patch(g(`/${r1._id}/templates/${tid}`)).set(auth(tok)).send({ usualAmount: 31000 });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.bill.usualAmount, 31000);

      res = await request(app).post(g(`/${r1._id}/templates/${tid}/archive`)).set(auth(tok));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.bill.archived, true);

      const actions = (await M.ChainAuditLog.find({}).lean()).map((a) => a.action).sort();
      assert.deepEqual(actions, ['bills.template_archived', 'bills.template_created', 'bills.template_updated']);
    });

    test("a template id from another branch is not found through this branch", async () => {
      const tok = await memberTok(['bills']);
      const bill = await mkBill(r2);
      const res = await request(app).patch(g(`/${r1._id}/templates/${bill._id}`)).set(auth(tok)).send({ usualAmount: 1 });
      assert.equal(res.status, 404);
    });
  });

  describe('branch checks', () => {
    test('a branch outside the group => 403', async () => {
      const tok = await memberTok(['bills']);
      const occ = await mkOpenOcc(rOut, await mkBill(rOut));
      let res = await request(app).post(g(`/${rOut._id}/occurrences/${occ._id}/pay`)).set(auth(tok)).send(payBody());
      assert.equal(res.status, 403);
      res = await request(app).post(g(`/${rOut._id}/templates`)).set(auth(tok)).send(rentBody);
      assert.equal(res.status, 403);
      res = await request(app).get(g(`?rid=${rOut._id}`)).set(auth(tok));
      assert.equal(res.status, 200);
      assert.equal(res.body.occurrences.length, 0);
      assert.equal(await M.Expense.countDocuments({}), 0);
    });

    test('a view-only branch => 403', async () => {
      await M.RestaurantGroup.updateOne({ _id: group._id, 'branches.restaurantId': r1._id }, { $set: { 'branches.$.access': 'view' } });
      const tok = await memberTok(['bills']);
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      const res = await request(app).post(g(`/${r1._id}/occurrences/${occ._id}/pay`)).set(auth(tok)).send(payBody());
      assert.equal(res.status, 403);
    });

    test('flag off => excluded from GET and 404 on writes', async () => {
      const tok = await memberTok(['bills']);
      const occ = await mkOpenOcc(r3, await mkBill(r3));
      let res = await request(app).get(g(`?rid=${r3._id}`)).set(auth(tok));
      assert.equal(res.status, 200);
      assert.equal(res.body.occurrences.length, 0);
      res = await request(app).post(g(`/${r3._id}/occurrences/${occ._id}/pay`)).set(auth(tok)).send(payBody());
      assert.equal(res.status, 404);
      assert.deepEqual(res.body, { error: 'Not found' });
      res = await request(app).post(g(`/${r3._id}/templates`)).set(auth(tok)).send(rentBody);
      assert.equal(res.status, 404);
    });

    test('a member without bills => 403', async () => {
      const tok = await memberTok(['finance']);
      let res = await request(app).get(g()).set(auth(tok));
      assert.equal(res.status, 403);
      res = await request(app).get(g('/attention')).set(auth(tok));
      assert.equal(res.status, 403);
    });
  });

  describe('business date', () => {
    test("each branch's todayYmd is its BUSINESS date (timezone + businessDayStart)", async () => {
      await M.Restaurant.updateOne({ _id: r1._id }, { $set: { 'settings.businessDayStart': '23:59' } });
      const tok = await memberTok(['bills']);
      const res = await request(app).get(g()).set(auth(tok));
      assert.equal(res.status, 200);
      const b1 = res.body.branches.find((b) => b.restaurantId === String(r1._id));
      assert.equal(b1.todayYmd, localNow('Asia/Kolkata', new Date(Date.now() - 1439 * 60000)).ymd);
    });
  });

  describe('earlier months', () => {
    test('GET /group/bills returns earlierOpen across branches, with branchName and access', async () => {
      const tok = await memberTok(['bills']);
      const t = today();
      const [y, m] = t.split('-').map(Number);
      const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
      const b1 = await mkBill(r1);
      const old = await M.BillOccurrence.create({ restaurantId: r1._id, billId: b1._id, periodKey: prev, dueDate: `${prev}-05`, amount: 9000 });
      const bOut = await mkBill(rOut);
      await M.BillOccurrence.create({ restaurantId: rOut._id, billId: bOut._id, periodKey: prev, dueDate: `${prev}-05`, amount: 1 });
      const res = await request(app).get(g()).set(auth(tok));
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.earlierOpen.map((o) => String(o._id)), [String(old._id)]);
      assert.equal(res.body.earlierOpen[0].branchName, r1.name);
      assert.equal(res.body.earlierOpen[0].state, 'overdue');
    });
  });

  describe('attention rows carry branch access', () => {
    test('each row says whether its branch is full or view-only', async () => {
      await M.RestaurantGroup.updateOne({ _id: group._id, 'branches.restaurantId': r2._id }, { $set: { 'branches.$.access': 'view' } });
      const tok = await memberTok(['bills']);
      await mkOpenOcc(r1, await mkBill(r1));
      await mkOpenOcc(r2, await mkBill(r2));
      const res = await request(app).get(g('/attention')).set(auth(tok));
      assert.equal(res.status, 200);
      const byRid = Object.fromEntries(res.body.rows.map((r) => [String(r.restaurantId), r.access]));
      assert.deepEqual(byRid, { [String(r1._id)]: 'full', [String(r2._id)]: 'view' });
    });
  });

  describe('audit is best-effort after a committed write', () => {
    test('a failing audit label never turns a committed pay or skip into a 500', async () => {
      const tok = await memberTok(['bills']);
      const occ = await mkOpenOcc(r1, await mkBill(r1));
      const occ2 = await mkOpenOcc(r1, await mkBill(r1, { name: 'Gas' }));
      const real = M.UtilityBill.findById;
      M.UtilityBill.findById = () => { throw new Error('db blip'); };
      try {
        let res = await request(app).post(g(`/${r1._id}/occurrences/${occ._id}/pay`)).set(auth(tok)).send(payBody());
        assert.equal(res.status, 200, JSON.stringify(res.body));
        res = await request(app).post(g(`/${r1._id}/occurrences/${occ2._id}/skip`)).set(auth(tok));
        assert.equal(res.status, 200, JSON.stringify(res.body));
        res = await request(app).patch(g(`/${r1._id}/occurrences/${occ2._id}`)).set(auth(tok)).send({ amount: 5 });
        assert.equal(res.status, 409); // skipped now — the service's answer, not the audit's
      } finally {
        M.UtilityBill.findById = real;
      }
      assert.equal((await M.BillOccurrence.findById(occ._id).lean()).status, 'paid');
      assert.equal(await M.Expense.countDocuments({ restaurantId: r1._id }), 1);
    });
  });

  describe('chain owner', () => {
    test('everything works, and pay is approved', async () => {
      const tok = await ownerTok();
      let res = await request(app).get(g()).set(auth(tok));
      assert.equal(res.status, 200);
      res = await request(app).get(g('/attention')).set(auth(tok));
      assert.equal(res.status, 200);

      res = await request(app).post(g(`/${r1._id}/templates`)).set(auth(tok))
        .send({ name: 'MSEB', kind: 'electricity', dueDay: 5, usualAmount: 9000 });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      const tid = res.body.bill._id;
      res = await request(app).patch(g(`/${r1._id}/templates/${tid}`)).set(auth(tok)).send({ name: 'MSEB meter 2' });
      assert.equal(res.status, 200, JSON.stringify(res.body));

      const t = today();
      const occ = await M.BillOccurrence.create({ restaurantId: r1._id, billId: tid, periodKey: t.slice(0, 7), dueDate: t, amount: 9000 });
      res = await request(app).patch(g(`/${r1._id}/occurrences/${occ._id}`)).set(auth(tok)).send({ amount: 9500 });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.occurrence.amount, 9500);

      res = await request(app).post(g(`/${r1._id}/occurrences/${occ._id}/pay`)).set(auth(tok)).send(payBody({ amount: 9500 }));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const exp = await M.Expense.findOne({ restaurantId: r1._id }).lean();
      assert.equal(exp.approval.status, 'approved');
      assert.equal(exp.recordedBy.name, 'Ravi (Owner)');

      res = await request(app).post(g(`/${r1._id}/occurrences/${occ._id}/unpay`)).set(auth(tok));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      res = await request(app).post(g(`/${r1._id}/occurrences/${occ._id}/skip`)).set(auth(tok));
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal((await M.BillOccurrence.findById(occ._id).lean()).status, 'skipped');

      res = await request(app).post(g(`/${r1._id}/templates/${tid}/archive`)).set(auth(tok));
      assert.equal(res.status, 200, JSON.stringify(res.body));

      const actions = (await M.ChainAuditLog.find({}).lean()).map((a) => a.action).sort();
      assert.deepEqual(actions, [
        'bills.occurrence_edited', 'bills.paid', 'bills.skipped', 'bills.template_archived',
        'bills.template_created', 'bills.template_updated', 'bills.unpaid',
      ]);
    });
  });
});
