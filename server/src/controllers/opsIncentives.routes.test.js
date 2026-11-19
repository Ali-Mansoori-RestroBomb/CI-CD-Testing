import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/** Route-level coverage for the Ops incentives endpoints (outlet + chain). */
describe('ops incentives endpoints', () => {
  let mongod, app, M, signToken;
  let r1, r2, r3, group, otherGroup, ownerTok, managerTok, cooTok, cfoTok;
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
    name: `R${++n}`, slug: `ops-inc-${Date.now()}-${n}`, orderType: 'delivery',
    owner: { name: 'O', email: `o${n}${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
    plan: { tier: 'growth', isActive: true }, flags: { ops: true, opsIncentives: true }, ...over,
  });
  const mkGroup = (branches) => M.RestaurantGroup.create({
    name: `G${++n}`, owner: { name: 'O', email: `g${n}@x.com`, phone: '9000000000', passwordHash: 'x' },
    branches: branches.map((b) => ({ restaurantId: b._id, access: 'full' })),
  });
  const mkCase = async (rest, over = {}) => {
    const staff = await M.Staff.create({ restaurantId: rest._id, name: 'Ramesh', role: 'cashier', passwordHash: 'h', phone: `98${String(++n).padStart(8, '0')}` });
    const rule = await M.OpsRule.create({
      restaurantId: rest._id, name: 'Rule', effect: 'penalty', amount: 100,
      condition: { kind: 'missed_streak', n: 2 },
    });
    return M.OpsCase.create({
      restaurantId: rest._id, ruleId: rule._id, ruleName: 'Rule', effect: 'penalty', staffId: staff._id,
      staffName: 'Ramesh', proposedAmount: 100, windowEnd: '2026-10-22', firingKey: `k${++n}`, ...over,
    });
  };
  const rule = { name: 'Skip', effect: 'penalty', amount: 50, mode: 'escalate', condition: { kind: 'missed_streak', n: 3 } };

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    M = {
      Restaurant: (await import('../models/Restaurant.js')).default,
      RestaurantGroup: (await import('../models/RestaurantGroup.js')).default,
      Session: (await import('../models/Session.js')).default,
      Staff: (await import('../models/Staff.js')).default,
      OpsRule: (await import('../models/OpsRule.js')).default,
      OpsCase: (await import('../models/OpsCase.js')).default,
      StaffAdjustment: (await import('../models/StaffAdjustment.js')).default,
    };
    ({ signToken } = await import('../services/auth.service.js'));
    app = (await import('../app.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all(Object.values(M).map((m) => m.deleteMany({})));
    r1 = await mkRest();
    r2 = await mkRest();
    r3 = await mkRest();
    group = await mkGroup([r1, r2]);
    otherGroup = await mkGroup([r3]);
    ownerTok = await issue({ id: String(r1._id), role: 'owner', restaurantId: String(r1._id) }, 'Restaurant', r1._id, r1._id);
    const mgrId = new mongoose.Types.ObjectId();
    managerTok = await issue({ id: String(mgrId), role: 'manager', restaurantId: String(r1._id) }, 'Staff', mgrId, r1._id);
    const cooId = new mongoose.Types.ObjectId();
    cooTok = await issue({ id: String(cooId), role: 'group_member', groupId: String(group._id), chainTier: 'member', groupMemberId: String(cooId), groupPerms: ['operations'] }, 'RestaurantGroup', cooId);
    const cfoId = new mongoose.Types.ObjectId();
    cfoTok = await issue({ id: String(cfoId), role: 'group_member', groupId: String(group._id), chainTier: 'member', groupMemberId: String(cfoId), groupPerms: ['finance'] }, 'RestaurantGroup', cfoId);
  });

  const o = (rid, p) => `/api/v1/restaurants/${rid}/ops/${p}`;
  const g = (p) => `/api/v1/group/operations/${p}`;

  describe('outlet', () => {
    test('flag off => 404', async () => {
      await M.Restaurant.updateOne({ _id: r1._id }, { $set: { 'flags.opsIncentives': false } });
      for (const p of ['rules', 'cases']) {
        const res = await request(app).get(o(r1._id, p)).set('Authorization', `Bearer ${ownerTok}`);
        assert.equal(res.status, 404, p);
      }
    });

    test('manager cannot create a rule (403); owner can, with activeFrom set', async () => {
      let res = await request(app).post(o(r1._id, 'rules')).set('Authorization', `Bearer ${managerTok}`).send(rule);
      assert.equal(res.status, 403);
      res = await request(app).post(o(r1._id, 'rules')).set('Authorization', `Bearer ${ownerTok}`).send(rule);
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.match(res.body.rule.activeFrom, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(String(res.body.rule.restaurantId), String(r1._id));
      assert.equal(res.body.rule.createdBy.kind, 'owner');
      res = await request(app).get(o(r1._id, 'rules')).set('Authorization', `Bearer ${managerTok}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.rules.length, 1);
    });

    test('rule validation rejects bad input with 400', async () => {
      const bad = [
        { ...rule, amount: 0 },
        { ...rule, effect: 'x' },
        { ...rule, mode: 'x' },
        { ...rule, condition: { kind: 'missed_streak', n: 0 } },
        { ...rule, condition: { kind: 'missed_streak', n: 1.5 } },
        { ...rule, condition: { kind: 'missed_count', n: 2, days: 61 } },
        { ...rule, condition: { kind: 'rate_below', rate: 101, days: 7 } },
        { ...rule, condition: { kind: 'rate_at_least', rate: 50, days: 0 } },
        { ...rule, condition: { kind: 'nope' } },
        { ...rule, items: { kind: 'checklist_line' } },
        { ...rule, items: { kind: 'category' } },
        { ...rule, roles: ['wizard'] },
      ];
      for (const body of bad) {
        const res = await request(app).post(o(r1._id, 'rules')).set('Authorization', `Bearer ${ownerTok}`).send(body);
        assert.equal(res.status, 400, JSON.stringify(body));
        assert.ok(res.body.error);
      }
    });

    test('PATCH re-stamps activeFrom, ignores ownership fields, 404 on another outlet rule', async () => {
      const mine = await M.OpsRule.create({ restaurantId: r1._id, name: 'A', effect: 'penalty', amount: 10, condition: { kind: 'missed_streak', n: 2 }, activeFrom: '2020-01-01' });
      let res = await request(app).patch(o(r1._id, `rules/${mine._id}`)).set('Authorization', `Bearer ${ownerTok}`)
        .send({ amount: 20, groupId: String(group._id), restaurantId: String(r2._id) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const row = await M.OpsRule.findById(mine._id).lean();
      assert.equal(row.amount, 20);
      assert.notEqual(row.activeFrom, '2020-01-01');
      assert.equal(String(row.restaurantId), String(r1._id));
      assert.equal(row.groupId, null);
      const theirs = await M.OpsRule.create({ restaurantId: r2._id, name: 'B', effect: 'penalty', amount: 10, condition: { kind: 'missed_streak', n: 2 } });
      res = await request(app).patch(o(r1._id, `rules/${theirs._id}`)).set('Authorization', `Bearer ${ownerTok}`).send({ amount: 5 });
      assert.equal(res.status, 404);
    });

    test('cases list returns pendingCount; decide works; cross-tenant case id => 404', async () => {
      const c = await mkCase(r1);
      await mkCase(r1, { status: 'waived' });
      const foreign = await mkCase(r2);
      let res = await request(app).get(o(r1._id, 'cases')).set('Authorization', `Bearer ${managerTok}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.cases.length, 2);
      assert.equal(res.body.pendingCount, 1);
      res = await request(app).get(o(r1._id, 'cases?status=pending')).set('Authorization', `Bearer ${managerTok}`);
      assert.equal(res.body.cases.length, 1);

      res = await request(app).post(o(r1._id, `cases/${foreign._id}/decide`)).set('Authorization', `Bearer ${ownerTok}`).send({ action: 'waive', reason: 'x' });
      assert.equal(res.status, 404);

      res = await request(app).post(o(r1._id, `cases/${c._id}/decide`)).set('Authorization', `Bearer ${managerTok}`).send({ action: 'apply' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.case.status, 'applied');
      res = await request(app).post(o(r1._id, `cases/${c._id}/decide`)).set('Authorization', `Bearer ${managerTok}`).send({ action: 'apply' });
      assert.equal(res.status, 409);
    });

    test('a manager cannot decide a cooOnly case (403) or reverse (403); owner reverses', async () => {
      const coo = await mkCase(r1, { cooOnly: true });
      let res = await request(app).post(o(r1._id, `cases/${coo._id}/decide`)).set('Authorization', `Bearer ${managerTok}`).send({ action: 'apply' });
      assert.equal(res.status, 403);
      const c = await mkCase(r1);
      await request(app).post(o(r1._id, `cases/${c._id}/decide`)).set('Authorization', `Bearer ${ownerTok}`).send({ action: 'apply' });
      res = await request(app).post(o(r1._id, `cases/${c._id}/reverse`)).set('Authorization', `Bearer ${managerTok}`).send({ reason: 'oops' });
      assert.equal(res.status, 403);
      res = await request(app).post(o(r1._id, `cases/${c._id}/reverse`)).set('Authorization', `Bearer ${ownerTok}`).send({ reason: 'oops' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.case.status, 'reversed');
    });

    test('malformed ids => 400', async () => {
      const res = await request(app).post(o(r1._id, 'cases/zzz/decide')).set('Authorization', `Bearer ${ownerTok}`).send({});
      assert.equal(res.status, 400);
    });
  });

  describe('chain', () => {
    test('COO can create a chain rule; CFO cannot', async () => {
      let res = await request(app).post(g('rules')).set('Authorization', `Bearer ${cooTok}`).send({ ...rule, restaurantIds: [String(r1._id)] });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      assert.equal(String(res.body.rule.groupId), String(group._id));
      assert.equal(res.body.rule.restaurantId, null);
      assert.ok(res.body.rule.activeFrom);
      assert.equal(res.body.rule.createdBy.kind, 'group');
      res = await request(app).post(g('rules')).set('Authorization', `Bearer ${cfoTok}`).send(rule);
      assert.equal(res.status, 403);
      res = await request(app).get(g('rules')).set('Authorization', `Bearer ${cooTok}`);
      assert.equal(res.body.rules.length, 1);
    });

    test('a chain rule naming a branch outside the group is refused', async () => {
      const res = await request(app).post(g('rules')).set('Authorization', `Bearer ${cooTok}`).send({ ...rule, restaurantIds: [String(r3._id)] });
      assert.equal(res.status, 400);
    });

    test('PATCH a rule of another group => 404; own rule keeps ownership', async () => {
      const foreign = await M.OpsRule.create({ groupId: otherGroup._id, name: 'F', effect: 'penalty', amount: 10, condition: { kind: 'missed_streak', n: 2 } });
      let res = await request(app).patch(g(`rules/${foreign._id}`)).set('Authorization', `Bearer ${cooTok}`).send({ amount: 5 });
      assert.equal(res.status, 404);
      const mine = await M.OpsRule.create({ groupId: group._id, name: 'M', effect: 'penalty', amount: 10, condition: { kind: 'missed_streak', n: 2 } });
      res = await request(app).patch(g(`rules/${mine._id}`)).set('Authorization', `Bearer ${cooTok}`).send({ amount: 5, groupId: String(otherGroup._id) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      const row = await M.OpsRule.findById(mine._id).lean();
      assert.equal(String(row.groupId), String(group._id));
      assert.equal(row.amount, 5);
    });

    test('cases list spans flagged branches only; decide on outside branch => 404; flag-off branch => 404', async () => {
      const a = await mkCase(r1);
      const outside = await mkCase(r3);
      let res = await request(app).get(g('cases')).set('Authorization', `Bearer ${cooTok}`);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.cases.map((c) => String(c._id)), [String(a._id)]);
      assert.equal(res.body.pendingCount, 1);
      res = await request(app).post(g(`cases/${outside._id}/decide`)).set('Authorization', `Bearer ${cooTok}`).send({ action: 'waive', reason: 'x' });
      assert.equal(res.status, 404);
      res = await request(app).get(g(`cases?restaurantId=${r3._id}`)).set('Authorization', `Bearer ${cooTok}`);
      assert.equal(res.status, 404);
      await M.Restaurant.updateOne({ _id: r1._id }, { $set: { 'flags.opsIncentives': false } });
      res = await request(app).post(g(`cases/${a._id}/decide`)).set('Authorization', `Bearer ${cooTok}`).send({ action: 'waive', reason: 'x' });
      assert.equal(res.status, 404);
    });

    test('COO decides and reverses; actor kind is group', async () => {
      const c = await mkCase(r1, { cooOnly: true });
      let res = await request(app).post(g(`cases/${c._id}/decide`)).set('Authorization', `Bearer ${cooTok}`).send({ action: 'apply', amount: 80 });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.case.decision.by.kind, 'group');
      assert.equal(res.body.case.amount, 80);
      res = await request(app).post(g(`cases/${c._id}/reverse`)).set('Authorization', `Bearer ${cooTok}`).send({ reason: 'mistake' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.case.status, 'reversed');
    });

    test('CFO (no operations) cannot read cases', async () => {
      const res = await request(app).get(g('cases')).set('Authorization', `Bearer ${cfoTok}`);
      assert.equal(res.status, 403);
    });
  });
  describe('fix round 1', () => {
    const branchTok = (over, rid = r1._id) => {
      const id = new mongoose.Types.ObjectId();
      return issue({ id: String(id), role: 'manager', restaurantId: String(rid), actingAs: 'group', groupId: String(group._id), groupMemberId: String(id), chainTier: 'member', groupPerms: [], ...over }, 'Restaurant', id, rid);
    };

    test('chain malformed ruleId/caseId => 400', async () => {
      let res = await request(app).post(g('cases/zzz/decide')).set('Authorization', `Bearer ${cooTok}`).send({});
      assert.equal(res.status, 400);
      res = await request(app).post(g('cases/zzz/reverse')).set('Authorization', `Bearer ${cooTok}`).send({});
      assert.equal(res.status, 400);
      res = await request(app).patch(g('rules/zzz')).set('Authorization', `Bearer ${cooTok}`).send({});
      assert.equal(res.status, 400);
    });

    test('branch-entry token without operations cannot decide a cooOnly case; with operations it can', async () => {
      const c = await mkCase(r1, { cooOnly: true });
      const noOps = await branchTok({ groupPerms: ['finance'] });
      let res = await request(app).post(o(r1._id, `cases/${c._id}/decide`)).set('Authorization', `Bearer ${noOps}`).send({ action: 'apply' });
      assert.equal(res.status, 403, JSON.stringify(res.body));
      const withOps = await branchTok({ groupPerms: ['operations'] });
      res = await request(app).post(o(r1._id, `cases/${c._id}/decide`)).set('Authorization', `Bearer ${withOps}`).send({ action: 'apply' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.case.decision.by.kind, 'group');
    });

    test('a chain rule cannot name a view-only branch', async () => {
      await M.RestaurantGroup.updateOne({ _id: group._id, 'branches.restaurantId': r2._id }, { $set: { 'branches.$.access': 'view' } });
      let res = await request(app).post(g('rules')).set('Authorization', `Bearer ${cooTok}`).send({ ...rule, restaurantIds: [String(r2._id)] });
      assert.equal(res.status, 400);
      const mine = await M.OpsRule.create({ groupId: group._id, name: 'M', effect: 'penalty', amount: 10, condition: { kind: 'missed_streak', n: 2 } });
      res = await request(app).patch(g(`rules/${mine._id}`)).set('Authorization', `Bearer ${cooTok}`).send({ restaurantIds: [String(r2._id)] });
      assert.equal(res.status, 400);
    });

    test('rulesFor skips group rules for a branch the group only views', async () => {
      const { rulesFor } = await import('../services/opsFire.service.js');
      await M.OpsRule.create({ groupId: group._id, name: 'All', effect: 'penalty', amount: 10, condition: { kind: 'missed_streak', n: 2 } });
      await M.OpsRule.create({ restaurantId: r2._id, name: 'Own', effect: 'penalty', amount: 10, condition: { kind: 'missed_streak', n: 2 } });
      assert.equal((await rulesFor(r2._id, group._id)).length, 2);
      await M.RestaurantGroup.updateOne({ _id: group._id, 'branches.restaurantId': r2._id }, { $set: { 'branches.$.access': 'view' } });
      const rules = await rulesFor(r2._id, group._id);
      assert.deepEqual(rules.map((x) => x.name), ['Own']);
    });

    test('decide amount must be finite, > 0 and <= proposed', async () => {
      const c = await mkCase(r1);
      for (const amount of ['abc', -5, 0, 101]) {
        const res = await request(app).post(o(r1._id, `cases/${c._id}/decide`)).set('Authorization', `Bearer ${ownerTok}`).send({ action: 'apply', amount });
        assert.equal(res.status, 400, String(amount));
      }
      // JSON.stringify turns Infinity into null, so send the raw literal.
      const inf = await request(app).post(o(r1._id, `cases/${c._id}/decide`)).set('Authorization', `Bearer ${ownerTok}`).set('Content-Type', 'application/json').send('{"action":"apply","amount":1e999}');
      assert.equal(inf.status, 400);
      const res = await request(app).post(o(r1._id, `cases/${c._id}/decide`)).set('Authorization', `Bearer ${ownerTok}`).send({ action: 'apply', amount: 40 });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.case.amount, 40);
    });

    test('a custom role is refused on outlet cases list/decide even with an ops tick', async () => {
      const c = await mkCase(r1);
      const id = new mongoose.Types.ObjectId();
      const tok = await issue({ id: String(id), role: 'custom', restaurantId: String(r1._id), modulePerms: ['ops'] }, 'Staff', id, r1._id);
      let res = await request(app).get(o(r1._id, 'cases')).set('Authorization', `Bearer ${tok}`);
      assert.equal(res.status, 403);
      res = await request(app).post(o(r1._id, `cases/${c._id}/decide`)).set('Authorization', `Bearer ${tok}`).send({ action: 'apply' });
      assert.equal(res.status, 403);
    });

    test('a view-only branch token is refused on decide, reverse and rule writes', async () => {
      const c = await mkCase(r1);
      const id = new mongoose.Types.ObjectId();
      const tok = await issue({ id: String(id), role: 'owner', restaurantId: String(r1._id), actingAs: 'group', groupId: String(group._id), chainTier: 'owner', access: 'view' }, 'Restaurant', id, r1._id);
      for (const [m, p, b] of [['post', `cases/${c._id}/decide`, { action: 'apply' }], ['post', `cases/${c._id}/reverse`, { reason: 'x' }], ['post', 'rules', rule]]) {
        const res = await request(app)[m](o(r1._id, p)).set('Authorization', `Bearer ${tok}`).send(b);
        assert.equal(res.status, 403, p);
      }
      assert.equal((await M.OpsCase.findById(c._id)).status, 'pending');
    });

    test('PATCH rule amount 0 => 400', async () => {
      const mine = await M.OpsRule.create({ restaurantId: r1._id, name: 'A', effect: 'penalty', amount: 10, condition: { kind: 'missed_streak', n: 2 } });
      const res = await request(app).patch(o(r1._id, `rules/${mine._id}`)).set('Authorization', `Bearer ${ownerTok}`).send({ amount: 0 });
      assert.equal(res.status, 400);
    });

    test('chain member with only operations:view or a segment key cannot write', async () => {
      const c = await mkCase(r1);
      for (const perms of [['operations:view'], ['operations:rules', 'operations:cases']]) {
        const id = new mongoose.Types.ObjectId();
        const tok = await issue({ id: String(id), role: 'group_member', groupId: String(group._id), chainTier: 'member', groupMemberId: String(id), groupPerms: perms }, 'RestaurantGroup', id);
        let res = await request(app).post(g('rules')).set('Authorization', `Bearer ${tok}`).send(rule);
        assert.equal(res.status, 403);
        res = await request(app).post(g(`cases/${c._id}/decide`)).set('Authorization', `Bearer ${tok}`).send({ action: 'apply' });
        assert.equal(res.status, 403);
        res = await request(app).get(g('cases')).set('Authorization', `Bearer ${tok}`);
        assert.equal(res.status, 200);
      }
    });
  });
});
