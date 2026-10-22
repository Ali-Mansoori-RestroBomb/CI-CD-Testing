import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/** Route-level coverage for the Ops People report endpoints (outlet + chain). */
describe('ops people report endpoints', () => {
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
      OpsOutcome: (await import('../models/OpsOutcome.js')).default,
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


  const get = (url, tok) => request(app).get(url).set('Authorization', `Bearer ${tok}`);
  const mkOutcome = async (rest, staff, over = {}) => M.OpsOutcome.create({
    restaurantId: rest._id, ymd: '2026-10-20', itemKey: `k${++n}`, source: 'checklist', label: 'Clean grill',
    staffId: staff?._id ?? null, staffName: staff?.name ?? '', role: 'cashier', outcome: 'missed', unowned: !staff, ...over,
  });
  const mkStaff = (rest, name) => M.Staff.create({ restaurantId: rest._id, name, role: 'cashier', passwordHash: 'h', phone: `97${String(++n).padStart(8, '0')}` });
  const q = '?from=2026-10-18&to=2026-10-22';

  describe('outlet', () => {
    test('owner and manager read the report; flag off 404; bad queries 400', async () => {
      const s = await mkStaff(r1, 'Ramesh');
      await mkOutcome(r1, s);
      await mkOutcome(r1, null, { label: 'Mop' });
      for (const tok of [ownerTok, managerTok]) {
        const res = await get(o(r1._id, `people${q}`), tok);
        assert.equal(res.status, 200, JSON.stringify(res.body));
        assert.equal(res.body.people.length, 1);
        assert.equal(res.body.people[0].branchName, r1.name);
        assert.equal(res.body.noOneToCharge.length, 1);
      }
      assert.equal((await get(o(r1._id, `people${q}&outcome=nope`), ownerTok)).status, 400);
      assert.equal((await get(o(r1._id, `people${q}&staffId=zzz`), ownerTok)).status, 400);
      assert.equal((await get(o(r1._id, 'people?from=2026-01-01&to=2026-10-22'), ownerTok)).status, 400);
      assert.equal((await get(o(r1._id, 'people?from=2026-10-22&to=2026-10-01'), ownerTok)).status, 400);
      assert.equal((await get(o(r1._id, 'people'), ownerTok)).status, 200); // defaults
      await M.Restaurant.updateOne({ _id: r1._id }, { $set: { 'flags.opsIncentives': false } });
      assert.equal((await get(o(r1._id, `people${q}`), ownerTok)).status, 404);
    });

    test('another outlet is not readable; outcome and staff filters apply', async () => {
      const a = await mkStaff(r1, 'A'); const b = await mkStaff(r1, 'B');
      await mkOutcome(r1, a); await mkOutcome(r1, b, { outcome: 'done' });
      const other = await get(o(r2._id, `people${q}`), ownerTok);
      assert.ok([403, 404].includes(other.status));
      let res = await get(o(r1._id, `people${q}&outcome=done`), ownerTok);
      assert.deepEqual(res.body.people.map((p) => p.name), ['B']);
      res = await get(o(r1._id, `people${q}&staffId=${a._id}`), ownerTok);
      assert.deepEqual(res.body.people.map((p) => p.name), ['A']);
    });

    test('outcome filter narrows items/people/noOneToCharge/csv but keeps totals and rate (R29)', async () => {
      const a = await mkStaff(r1, 'A'); const b = await mkStaff(r1, 'B');
      await mkOutcome(r1, a, { outcome: 'missed' });
      await mkOutcome(r1, a, { outcome: 'done' });
      await mkOutcome(r1, b, { outcome: 'done' });
      await mkOutcome(r1, null, { label: 'Mop', outcome: 'missed' });
      await mkOutcome(r1, null, { label: 'Dust', outcome: 'late' });
      const full = (await get(o(r1._id, `people${q}`), ownerTok)).body;
      const res = await get(o(r1._id, `people${q}&outcome=missed`), ownerTok);
      assert.deepEqual(res.body.people.map((p) => p.name), ['A']);
      const pa = res.body.people[0];
      const fa = full.people.find((p) => p.name === 'A');
      assert.equal(pa.owed, 2);
      assert.equal(pa.rate, 50);
      assert.equal(pa.rate, fa.rate);
      assert.equal(pa.done, 1);
      assert.deepEqual(pa.items.map((i) => i.outcome), ['missed']);
      assert.deepEqual(res.body.noOneToCharge.map((r) => r.label), ['Mop']);
      const csv = (await get(o(r1._id, `people.csv${q}&outcome=missed`), ownerTok)).text.trim().split('\r\n');
      assert.equal(csv.length, 2);
    });

    test('malformed from/to is 400, never 500', async () => {
      for (const qs of ['to=abc', 'from=abc', 'to=a&to=b', 'from=2026-10-01&to=2026-13-45']) {
        assert.equal((await get(o(r1._id, `people?${qs}`), ownerTok)).status, 400, qs);
        assert.equal((await get(o(r1._id, `people.csv?${qs}`), ownerTok)).status, 400, qs);
        assert.equal((await get(g(`people?${qs}`), cooTok)).status, 400, qs);
      }
    });

    test('csv: headers, attachment name, escaping, formula guard', async () => {
      const s = await mkStaff(r1, '=HYPERLINK("x")');
      await mkOutcome(r1, s, { label: 'Wipe, then mop' });
      const res = await get(o(r1._id, `people.csv${q}`), ownerTok);
      assert.equal(res.status, 200);
      assert.match(res.headers['content-type'], /^text\/csv; charset=utf-8/);
      assert.match(res.headers['content-disposition'], /attachment; filename="ops-people-2026-10-18-to-2026-10-22\.csv"/);
      const lines = res.text.trim().split('\r\n');
      assert.equal(lines[0], 'Date,Branch,Person,Role,Item,Outcome,Done at,Penalty ₹,Incentive ₹');
      assert.ok(lines[1].includes('"\'=HYPERLINK(""x"")"'), lines[1]);
      assert.ok(lines[1].includes('"Wipe, then mop"'));
    });

    test('unsettled is all-time and ignores the range', async () => {
      const s = await mkStaff(r1, 'Ramesh');
      await mkOutcome(r1, s);
      await M.StaffAdjustment.create({ restaurantId: r1._id, staffId: s._id, kind: 'penalty', amount: 70, paymentMode: 'payroll', occurredAt: new Date('2025-01-01') });
      const res = await get(o(r1._id, `people${q}`), ownerTok);
      assert.equal(res.body.people[0].unsettled, 70);
    });
  });

  describe('chain', () => {
    test('COO reads every flagged branch incl. view-only; CFO is refused; unflagged and foreign branches are 404', async () => {
      await M.RestaurantGroup.updateOne({ _id: group._id, 'branches.restaurantId': r2._id }, { $set: { 'branches.$.access': 'view' } });
      const s1 = await mkStaff(r1, 'One'); const s2 = await mkStaff(r2, 'Two');
      await mkOutcome(r1, s1); await mkOutcome(r2, s2);
      let res = await get(g(`people${q}`), cooTok);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(res.body.people.map((p) => p.branchName).sort(), [r1.name, r2.name].sort());
      assert.equal((await get(g(`people${q}`), cfoTok)).status, 403);
      assert.equal((await get(g(`people.csv${q}`), cfoTok)).status, 403);
      res = await get(g(`people${q}&restaurantId=${r2._id}`), cooTok);
      assert.deepEqual(res.body.people.map((p) => p.name), ['Two']);
      assert.equal((await get(g(`people${q}&restaurantId=${r3._id}`), cooTok)).status, 404);
      await M.Restaurant.updateOne({ _id: r2._id }, { $set: { 'flags.opsIncentives': false } });
      assert.equal((await get(g(`people${q}&restaurantId=${r2._id}`), cooTok)).status, 404);
      res = await get(g(`people.csv${q}`), cooTok);
      assert.equal(res.status, 200);
      assert.equal(res.text.trim().split('\r\n').length, 2); // header + r1 only
    });
  });
});
