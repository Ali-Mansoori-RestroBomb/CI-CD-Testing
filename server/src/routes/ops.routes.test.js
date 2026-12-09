import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/**
 * Route-level coverage for ops.routes.js's middleware CHAIN — not the
 * controllers behind it.
 *
 * opsProcess.controller.test.js calls listProcesses/createProcess/... directly,
 * with no Express and no route middleware in front of them, so it cannot see
 * whether `requireOwnerOrManager`, `requireOutletMatch` and `requireOpsFlag`
 * are actually WIRED into the router, or in what order. A regression that
 * dropped `requireOutletMatch` from the gate would still pass every one of
 * those tests — opsProcess.controller.js's own `ownsRestaurant` check would
 * mask it there, because the controller-level check runs regardless of what
 * the route chain did or didn't do first.
 *
 * This file hits the real mounted app (`app.js`, with `ops.routes.js` mounted
 * exactly as it is in production) over HTTP through supertest, mirroring the
 * pattern `kdsRouteScope.test.js` uses to prove the KDS device's route scope.
 */
describe('ops routes — the middleware chain, not just the controllers', () => {
  let mongod, app, Restaurant, OpsProcess, OpsRun, Session, signToken;
  let restaurant, otherRestaurant, ownerToken;

  /** A real staff session: a signed JWT plus the Session row `authenticate` looks up. */
  async function issueUserToken({ restaurantId, role = 'owner', id }) {
    const jwt = signToken({ id: String(id), role, restaurantId: String(restaurantId), email: 'o@x.com' });
    await Session.create({
      userId: id,
      userModel: 'Restaurant',
      restaurantId,
      tokenHash: crypto.createHash('sha256').update(jwt).digest('hex'),
    });
    return jwt;
  }

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    OpsProcess = (await import('../models/OpsProcess.js')).default;
    OpsRun = (await import('../models/OpsRun.js')).default;
    Session = (await import('../models/Session.js')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    app = (await import('../app.js')).default;
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), OpsProcess.deleteMany({}), OpsRun.deleteMany({}), Session.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Ops Cafe', slug: 'ops-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      flags: { ops: true },
    });
    // Deliberately created WITHOUT flags.ops (defaults false) — the
    // "flag OFF" test below depends on that to distinguish a correctly
    // ordered chain from one missing requireOutletMatch. See that test.
    otherRestaurant = await Restaurant.create({
      name: 'Other Diner', slug: 'ops-b-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O2', email: `o2${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
    });
    ownerToken = await issueUserToken({ restaurantId: restaurant._id, id: restaurant._id });
  });

  // ------------------------------------------------------------- baseline

  test('an owner reaches their own outlet processes', async () => {
    const res = await request(app)
      .get(`/api/v1/restaurants/${restaurant._id}/ops/processes`)
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test('an owner can build a process in their own outlet', async () => {
    const res = await request(app)
      .post(`/api/v1/restaurants/${restaurant._id}/ops/processes`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Daily operations', tasks: [] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });

  test('an unauthenticated request is refused', async () => {
    const res = await request(app).get(`/api/v1/restaurants/${restaurant._id}/ops/processes`);
    assert.equal(res.status, 401);
  });

  test('a store without the ops flag looks like the route does not exist', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.ops': false } });
    const res = await request(app)
      .get(`/api/v1/restaurants/${restaurant._id}/ops/processes`)
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(res.status, 404, JSON.stringify(res.body));
  });

  // -------------------------------------------------- finding C: role gate

  test('a cashier cannot build a process — that is owner/manager work', async () => {
    const cashierToken = await issueUserToken({
      restaurantId: restaurant._id, role: 'cashier', id: new mongoose.Types.ObjectId(),
    });
    const res = await request(app)
      .post(`/api/v1/restaurants/${restaurant._id}/ops/processes`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ name: 'X', tasks: [] });
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });

  test('a kitchen staff member cannot delete a process either', async () => {
    const p = await OpsProcess.create({ restaurantId: restaurant._id, name: 'X', tasks: [] });
    const kitchenToken = await issueUserToken({
      restaurantId: restaurant._id, role: 'kitchen', id: new mongoose.Types.ObjectId(),
    });
    const res = await request(app)
      .delete(`/api/v1/restaurants/${restaurant._id}/ops/processes/${p._id}`)
      .set('Authorization', `Bearer ${kitchenToken}`);
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.ok(await OpsProcess.findById(p._id), 'must not have been deleted');
  });

  test('a manager, not just an owner, can still build a process', async () => {
    const managerToken = await issueUserToken({
      restaurantId: restaurant._id, role: 'manager', id: new mongoose.Types.ObjectId(),
    });
    const res = await request(app)
      .post(`/api/v1/restaurants/${restaurant._id}/ops/processes`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ name: 'X', tasks: [] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });

  // ---------------------------------------- findings A + D: outlet match,
  // and its ordering ahead of the flag check

  /**
   * THE bite-test-sensitive assertion (finding A). `otherRestaurant` has no
   * `flags.ops` (defaults false). If `requireOutletMatch` were missing from
   * the gate, or ran AFTER `requireOpsFlag`, this request would reach
   * `requireOpsFlag` first, read otherRestaurant's flag (off), and return 404
   * — which would still "pass" a test that only checked `!== 200`, but is the
   * wrong status for the wrong reason, and is exactly finding D's oracle: a
   * cross-tenant caller learns the target's flag state from the status code.
   * Asserting the EXACT code (403, not "not 200") is what makes this
   * sensitive to requireOutletMatch's removal — see task-4-report.md for the
   * red/green evidence of removing it.
   */
  test("an owner cannot reach another outlet's processes when that outlet's ops flag is OFF", async () => {
    const res = await request(app)
      .get(`/api/v1/restaurants/${otherRestaurant._id}/ops/processes`)
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });

  /**
   * Finding D, the other half: with the flag ON at the target outlet, a
   * correctly-ordered chain still answers 403, same as when it's off — proving
   * the status code alone never reveals the target's flag state either way.
   * (This one does NOT go red if requireOutletMatch is removed, because
   * opsProcess.controller.js's own `ownsRestaurant` check — kept deliberately,
   * see its docblock — still catches it there. Only the flag-OFF test above
   * is unguarded without the route-level check; this one documents the
   * no-leak property of the fixed chain.)
   */
  test("an owner cannot reach another outlet's processes when that outlet's ops flag is ON, either — same 403 either way", async () => {
    await Restaurant.updateOne({ _id: otherRestaurant._id }, { $set: { 'flags.ops': true } });
    const res = await request(app)
      .get(`/api/v1/restaurants/${otherRestaurant._id}/ops/processes`)
      .set('Authorization', `Bearer ${ownerToken}`);
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });

  test("an owner cannot write into another outlet's processes by putting its id in the URL", async () => {
    await Restaurant.updateOne({ _id: otherRestaurant._id }, { $set: { 'flags.ops': true } });
    const res = await request(app)
      .post(`/api/v1/restaurants/${otherRestaurant._id}/ops/processes`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ name: 'Hijacked', tasks: [] });
    assert.equal(res.status, 403, JSON.stringify(res.body));
    assert.equal(await OpsProcess.countDocuments({ restaurantId: otherRestaurant._id }), 0);
  });

  // ---------------------------------------------------------------- Task 5:
  // /ops/today and /ops/runs/:runId/entries/:taskId run on `buildAccessGate`
  // (requireOpsAccess), not `buildGate` (requireOwnerOrManager) — a wider
  // role gate is the whole point, since the checklist is ticked by whoever is
  // on the floor. `requireOutletMatch` and `requireOpsFlag` are the SAME
  // middleware either way, so the ordering guarantee above must hold for
  // these routes too.
  //
  // Unlike opsProcess.controller.js, opsRun.controller.js has no inline
  // `ownsRestaurant`-style check — tickEntry only ever filters `OpsRun` by
  // the URL's restaurantId, never compares it to the caller's own
  // `req.user.restaurantId`. That comparison is `requireOutletMatch`'s job
  // alone here, so if it were missing from the gate a caller from outlet A
  // could tick outlet B's real run just by putting B's id in the URL — there
  // is no controller-level fallback to mask that the way there is for
  // /ops/processes. That is also why the cross-tenant check below MUST use a
  // flag-OFF target: a flag-ON target would make a correctly-ordered chain
  // and a chain missing requireOutletMatch look the same failure mode from
  // the outside (both would eventually reach the controller, which does not
  // 403 on its own), so only flag-OFF actually distinguishes "outlet match
  // ran first" from "it didn't."

  test('a cashier — not just an owner or manager — can view today\'s checklist', async () => {
    const cashierToken = await issueUserToken({
      restaurantId: restaurant._id, role: 'cashier', id: new mongoose.Types.ObjectId(),
    });
    const res = await request(app)
      .get(`/api/v1/restaurants/${restaurant._id}/ops/today`)
      .set('Authorization', `Bearer ${cashierToken}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
  });

  test('a kitchen staff member can tick a task — that is the point of the wider gate', async () => {
    const p = await OpsProcess.create({
      restaurantId: restaurant._id,
      name: 'Daily operations',
      tasks: [{ label: 'Opening photo', category: 'opening', proof: 'none', recurrence: { kind: 'daily' } }],
    });
    const kitchenToken = await issueUserToken({
      restaurantId: restaurant._id, role: 'kitchen', id: new mongoose.Types.ObjectId(),
    });
    const today = await request(app)
      .get(`/api/v1/restaurants/${restaurant._id}/ops/today`)
      .set('Authorization', `Bearer ${kitchenToken}`);
    assert.equal(today.status, 200, JSON.stringify(today.body));
    const run = await OpsRun.findOne({ processId: p._id });
    const taskId = run.entries[0].taskId;

    const res = await request(app)
      .post(`/api/v1/restaurants/${restaurant._id}/ops/runs/${run._id}/entries/${taskId}`)
      .set('Authorization', `Bearer ${kitchenToken}`)
      .send({});
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await OpsRun.findById(run._id)).entries[0].status, 'done');
  });

  test("a cashier cannot reach another outlet's checklist when that outlet's ops flag is OFF", async () => {
    const cashierToken = await issueUserToken({
      restaurantId: restaurant._id, role: 'cashier', id: new mongoose.Types.ObjectId(),
    });
    const res = await request(app)
      .get(`/api/v1/restaurants/${otherRestaurant._id}/ops/today`)
      .set('Authorization', `Bearer ${cashierToken}`);
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });

  test("nobody can tick another outlet's task by putting its id in the URL, when that outlet's ops flag is OFF", async () => {
    // otherRestaurant has no real run — none is needed. If requireOutletMatch
    // ran (or ran before requireOpsFlag) this never reaches OpsRun.findOne at
    // all, so a made-up but well-formed id proves the gate on its own.
    const fakeRunId = new mongoose.Types.ObjectId();
    const fakeTaskId = new mongoose.Types.ObjectId();
    const res = await request(app)
      .post(`/api/v1/restaurants/${otherRestaurant._id}/ops/runs/${fakeRunId}/entries/${fakeTaskId}`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({});
    assert.equal(res.status, 403, JSON.stringify(res.body));
  });
});
