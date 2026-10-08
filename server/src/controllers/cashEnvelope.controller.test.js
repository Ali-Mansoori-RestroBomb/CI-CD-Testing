import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, Restaurant, CashEnvelope, EnvelopeDeposit, ctrl, flag;
const res = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } });
const next = (e) => { throw e; };

describe('cashEnvelope.controller', () => {
  let rest;
  before(async () => {
    mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    CashEnvelope = (await import('../models/CashEnvelope.js')).default;
    EnvelopeDeposit = (await import('../models/EnvelopeDeposit.js')).default;
    await CashEnvelope.init();
    ctrl = await import('./cashEnvelope.controller.js');
    flag = await import('../services/cashEnvelope/flag.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, CashEnvelope, EnvelopeDeposit].map((M) => M.deleteMany({})));
    rest = await Restaurant.create({
      name: 'R', owner: { name: 'O', email: `o${Date.now()}@t.com`, phone: '9', passwordHash: 'h' },
      flags: { cashEnvelope: true, dailyReportBankOut: true }, settings: { timezone: 'Asia/Kolkata' },
    });
  });
  const req = (extra = {}) => ({
    params: { restaurantId: String(rest._id), ...(extra.params || {}) },
    query: extra.query || {},
    body: extra.body || {},
    user: { id: String(new mongoose.Types.ObjectId()), role: 'owner', name: 'Owner', restaurantId: String(rest._id) },
  });

  it('GET returns started:false initially', async () => {
    const r = res(); await ctrl.getEnvelopeHandler(req(), r, next);
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.started, false);
    assert.equal(r.body.balance, 0);
  });

  it('PUT start as owner → ok, sets opening balance', async () => {
    const r = res(); await ctrl.startEnvelopeHandler(req({ body: { openingBalance: 500 } }), r, next);
    assert.equal(r.statusCode, 200);
    assert.equal(r.body.openingBalance, 500);
    const g = res(); await ctrl.getEnvelopeHandler(req(), g, next);
    assert.equal(g.body.started, true);
    assert.equal(g.body.balance, 500);
  });

  it('POST deposit as cashier → 201 and GET balance falls', async () => {
    await ctrl.startEnvelopeHandler(req({ body: { openingBalance: 500 } }), res(), next);
    const cashierReq = req({ body: { amount: 200, note: 'bank run' } });
    cashierReq.user = { id: String(new mongoose.Types.ObjectId()), role: 'cashier', name: 'Casher', restaurantId: String(rest._id) };
    const r = res(); await ctrl.createDepositHandler(cashierReq, r, next);
    assert.equal(r.statusCode, 201);
    assert.equal(r.body.amount, 200);
    assert.equal(r.body.recordedBy.role, 'cashier');
    const g = res(); await ctrl.getEnvelopeHandler(req(), g, next);
    assert.equal(g.body.balance, 300);
  });

  it('over-balance deposit → 400 with message', async () => {
    await ctrl.startEnvelopeHandler(req({ body: { openingBalance: 100 } }), res(), next);
    const r = res(); await ctrl.createDepositHandler(req({ body: { amount: 150 } }), r, next);
    assert.equal(r.statusCode, 400);
    assert.match(r.body.error, /only has/i);
  });

  it('void as owner → balance restored', async () => {
    await ctrl.startEnvelopeHandler(req({ body: { openingBalance: 500 } }), res(), next);
    const created = res(); await ctrl.createDepositHandler(req({ body: { amount: 200 } }), created, next);
    const afterDeposit = res(); await ctrl.getEnvelopeHandler(req(), afterDeposit, next);
    assert.equal(afterDeposit.body.balance, 300);

    const voided = res();
    await ctrl.voidDepositHandler(req({ params: { id: created.body._id }, body: { reason: 'wrong amount' } }), voided, next);
    assert.equal(voided.statusCode, 200);

    const restored = res(); await ctrl.getEnvelopeHandler(req(), restored, next);
    assert.equal(restored.body.balance, 500);
  });

  it('voiding an unknown deposit → 404', async () => {
    await ctrl.startEnvelopeHandler(req({ body: { openingBalance: 500 } }), res(), next);
    const r = res();
    await ctrl.voidDepositHandler(req({ params: { id: String(new mongoose.Types.ObjectId()) }, body: { reason: 'x' } }), r, next);
    assert.equal(r.statusCode, 404);
  });

  it("another outlet's user cannot read this outlet's envelope", async () => {
    const q = req(); q.user.restaurantId = String(new mongoose.Types.ObjectId());
    let err; await ctrl.getEnvelopeHandler(q, res(), (e) => { err = e; });
    assert.equal(err.status, 403);
  });

  it("another outlet's user cannot start or deposit into this outlet's envelope", async () => {
    const startReq = req(); startReq.user.restaurantId = String(new mongoose.Types.ObjectId());
    let startErr; await ctrl.startEnvelopeHandler(startReq, res(), (e) => { startErr = e; });
    assert.equal(startErr.status, 403);

    const depositReq = req({ body: { amount: 10 } }); depositReq.user.restaurantId = String(new mongoose.Types.ObjectId());
    let depositErr; await ctrl.createDepositHandler(depositReq, res(), (e) => { depositErr = e; });
    assert.equal(depositErr.status, 403);
  });

  it('flag off → requireCashEnvelope answers 404', async () => {
    await Restaurant.updateOne({ _id: rest._id }, { $set: { 'flags.cashEnvelope': false } });
    const r = res();
    let called = false;
    await flag.requireCashEnvelope({ params: { restaurantId: String(rest._id) } }, r, () => { called = true; });
    assert.equal(called, false);
    assert.equal(r.statusCode, 404);
  });

  it('flag on → requireCashEnvelope calls next()', async () => {
    let called = false;
    await flag.requireCashEnvelope({ params: { restaurantId: String(rest._id) } }, res(), () => { called = true; });
    assert.equal(called, true);
  });

  // Fix round 1, finding 2: the envelope's additions are derived from the
  // retained-float close, which only exists when flags.dailyReportBankOut is
  // also on. cashEnvelope alone must not be enough — either flag off alone
  // must 404, and getEnvelope() must report `enabled: false`.
  it('cashEnvelope on + dailyReportBankOut off → requireCashEnvelope 404 and getEnvelope().enabled is false', async () => {
    await Restaurant.updateOne({ _id: rest._id }, { $set: { 'flags.cashEnvelope': true, 'flags.dailyReportBankOut': false } });
    const r = res();
    let called = false;
    await flag.requireCashEnvelope({ params: { restaurantId: String(rest._id) } }, r, () => { called = true; });
    assert.equal(called, false);
    assert.equal(r.statusCode, 404);

    const g = res(); await ctrl.getEnvelopeHandler(req(), g, next);
    assert.equal(g.body.enabled, false);
  });

  it('both flags on → requireCashEnvelope passes and getEnvelope().enabled is true', async () => {
    await Restaurant.updateOne({ _id: rest._id }, { $set: { 'flags.cashEnvelope': true, 'flags.dailyReportBankOut': true } });
    let called = false;
    await flag.requireCashEnvelope({ params: { restaurantId: String(rest._id) } }, res(), () => { called = true; });
    assert.equal(called, true);

    const g = res(); await ctrl.getEnvelopeHandler(req(), g, next);
    assert.equal(g.body.enabled, true);
  });

  // Fix round 1, finding 1: businessRange() (reused from supplierCredit.controller.js)
  // throws ServiceError on a bad from/to — before the fix this fell through to
  // `next(err)` and, under the global error handler, lost its specific message
  // behind a generic 500 in production.
  //
  // NOTE: businessRange()'s own guard is a literal `/^\d{4}-\d{2}-\d{2}$/` shape
  // check, and dateRangeInTZ() (server/src/utils/dateRange.js) builds the Date
  // via Date.UTC(y, m - 1, d), which SILENTLY ROLLS OVER an out-of-range month
  // or day rather than throwing — so a calendar-invalid-but-well-shaped string
  // like "2026-13-99" does NOT reach the ServiceError path (confirmed by
  // running it: it returns 200). A string that fails the shape check itself
  // (used here, and the same value envelope.service.test.js's
  // "getEnvelope with an invalid `from`" test already uses) is what actually
  // exercises this branch.
  it('GET with an invalid date (from=not-a-date) → 400 with the specific message', async () => {
    const r = res();
    await ctrl.getEnvelopeHandler(req({ query: { from: 'not-a-date' } }), r, next);
    assert.equal(r.statusCode, 400);
    assert.match(r.body.error, /YYYY-MM-DD/);
  });
});

describe('cash envelope route wiring (server/src/routes/expenses.routes.js)', () => {
  let router, requireRestaurantOwner, requireOwnerOrManager, requireExpenseAccess, requireCashEnvelope;

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);
    router = (await import('../routes/expenses.routes.js')).default;
    ({ requireRestaurantOwner, requireOwnerOrManager, requireExpenseAccess } = await import('../middleware/auth.middleware.js'));
    ({ requireCashEnvelope } = await import('../services/cashEnvelope/flag.js'));
  });

  /** The middleware functions Express actually bound to this method+path. */
  function handlersFor(method, path) {
    const layer = router.stack.find((l) => l.route && l.route.path === path && l.route.methods[method]);
    assert.ok(layer, `no ${method.toUpperCase()} route registered at ${path}`);
    return layer.route.stack.map((s) => s.handle);
  }
  /** The role-checking element of a gate array (the closure requireRestaurantRole returns). */
  const roleCheckOf = (gate) => gate[1];

  it('routes are registered above the generic /:id route', () => {
    const idIdx = router.stack.findIndex((l) => l.route && l.route.path === '/:restaurantId/expenses/:id' && l.route.methods.get);
    const envIdx = router.stack.findIndex((l) => l.route && l.route.path === '/:restaurantId/expenses/envelope' && l.route.methods.get);
    assert.ok(idIdx >= 0 && envIdx >= 0, 'both routes must be mounted');
    assert.ok(envIdx < idIdx, 'envelope GET must be registered before the generic /:id route');
  });

  it('GET /expenses/envelope is open to expense access and flag-gated', () => {
    const handlers = handlersFor('get', '/:restaurantId/expenses/envelope');
    assert.ok(handlers.includes(roleCheckOf(requireExpenseAccess)), 'should use requireExpenseAccess');
    assert.ok(handlers.includes(requireCashEnvelope), 'should use requireCashEnvelope');
  });

  it('PUT /expenses/envelope/start is owner-only, not owner-or-manager', () => {
    const handlers = handlersFor('put', '/:restaurantId/expenses/envelope/start');
    assert.ok(handlers.includes(roleCheckOf(requireRestaurantOwner)), 'should use requireRestaurantOwner');
    assert.ok(!handlers.includes(roleCheckOf(requireOwnerOrManager)), 'must not be owner-or-manager');
    assert.ok(handlers.includes(requireCashEnvelope), 'should use requireCashEnvelope');
  });

  it('POST /expenses/envelope/deposits is open to expense access', () => {
    const handlers = handlersFor('post', '/:restaurantId/expenses/envelope/deposits');
    assert.ok(handlers.includes(roleCheckOf(requireExpenseAccess)), 'should use requireExpenseAccess');
    assert.ok(handlers.includes(requireCashEnvelope), 'should use requireCashEnvelope');
  });

  it('POST /expenses/envelope/deposits/:id/void is owner-or-manager', () => {
    const handlers = handlersFor('post', '/:restaurantId/expenses/envelope/deposits/:id/void');
    assert.ok(handlers.includes(roleCheckOf(requireOwnerOrManager)), 'should use requireOwnerOrManager');
    assert.ok(handlers.includes(requireCashEnvelope), 'should use requireCashEnvelope');
  });

  it('the owner-only gate itself refuses manager and admits owner', () => {
    const run = (gate, role) => {
      let status = null; let passed = false;
      const r = { status(c) { status = c; return this; }, json() { return this; } };
      roleCheckOf(gate)({ user: { id: 'u1', role, restaurantId: 'r1' }, params: { restaurantId: 'r1' } }, r, () => { passed = true; });
      return { passed, status };
    };
    assert.equal(run(requireRestaurantOwner, 'manager').passed, false);
    assert.equal(run(requireRestaurantOwner, 'manager').status, 403);
    assert.equal(run(requireRestaurantOwner, 'owner').passed, true);
  });
});
