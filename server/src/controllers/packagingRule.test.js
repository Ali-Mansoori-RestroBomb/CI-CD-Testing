/**
 * PackagingRule CRUD controller tests.
 * Uses Node's built-in test runner + MongoMemoryServer.
 * Run: cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test src/controllers/packagingRule.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// ── helpers ────────────────────────────────────────────────────────────────

function mockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
  return res;
}

function mockReq({ restaurantId, body = {}, params = {}, user = null } = {}) {
  const rid = restaurantId?.toString() ?? new mongoose.Types.ObjectId().toString();
  return {
    params: { restaurantId: rid, ...params },
    body,
    user: user ?? { restaurantId: rid, role: 'owner' },
  };
}

// ── tests ──────────────────────────────────────────────────────────────────

describe('PackagingRule controller', () => {
  let mongoServer;
  let PackagingRule;
  let ctrl;
  const rid = new mongoose.Types.ObjectId();
  const ingId = new mongoose.Types.ObjectId();

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    PackagingRule = (await import('../models/PackagingRule.js')).default;
    ctrl = await import('./packagingRule.controller.js');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  // ── create ─────────────────────────────────────────────────────────────

  it('creates a rule and returns 201', async () => {
    const req = mockReq({
      restaurantId: rid,
      body: {
        name: 'Takeaway packaging',
        scope: 'order_type',
        match: 'delivery',
        items: [{ ingredientId: ingId, quantity: 2 }],
      },
    });
    const res = mockRes();
    await ctrl.createPackagingRule(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.scope, 'order_type');
    assert.equal(res.body.match, 'delivery');
    assert.equal(res.body.active, true);
    assert.equal(res.body.items.length, 1);
    assert.equal(res.body.items[0].quantity, 2);
    assert.equal(res.body.restaurantId.toString(), rid.toString());
  });

  it('rejects create with missing scope → 400', async () => {
    const req = mockReq({
      restaurantId: rid,
      body: {
        name: 'No scope',
        items: [{ ingredientId: ingId, quantity: 1 }],
      },
    });
    const res = mockRes();
    await ctrl.createPackagingRule(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
    assert.ok(res.body.error);
  });

  it('rejects create with invalid scope → 400', async () => {
    const req = mockReq({
      restaurantId: rid,
      body: {
        name: 'Bad scope',
        scope: 'bogus',
        items: [{ ingredientId: ingId, quantity: 1 }],
      },
    });
    const res = mockRes();
    await ctrl.createPackagingRule(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
    assert.ok(res.body.error);
  });

  it('rejects create with empty items array → 400', async () => {
    const req = mockReq({
      restaurantId: rid,
      body: {
        name: 'No items',
        scope: 'bill',
        match: null,
        items: [],
      },
    });
    const res = mockRes();
    await ctrl.createPackagingRule(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
    assert.ok(res.body.error);
  });

  it('rejects create with missing items → 400', async () => {
    const req = mockReq({
      restaurantId: rid,
      body: {
        name: 'Missing items',
        scope: 'dish',
        match: new mongoose.Types.ObjectId().toString(),
      },
    });
    const res = mockRes();
    await ctrl.createPackagingRule(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
    assert.ok(res.body.error);
  });

  it('rejects create order_type scope with missing match → 400', async () => {
    const req = mockReq({
      restaurantId: rid,
      body: {
        name: 'No match order_type',
        scope: 'order_type',
        items: [{ ingredientId: ingId, quantity: 1 }],
      },
    });
    const res = mockRes();
    await ctrl.createPackagingRule(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 400);
    assert.ok(res.body.error, 'should have an error message');
  });

  it('accepts create bill scope with no match → 201', async () => {
    const req = mockReq({
      restaurantId: rid,
      body: {
        name: 'Bill packaging no match',
        scope: 'bill',
        items: [{ ingredientId: ingId, quantity: 2 }],
      },
    });
    const res = mockRes();
    await ctrl.createPackagingRule(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 201, `expected 201 but got ${res.statusCode}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.scope, 'bill');
    assert.equal(res.body.match, null);
  });

  // ── list ───────────────────────────────────────────────────────────────

  it('list returns rules scoped to the restaurant', async () => {
    // Create a rule for a different restaurant to verify scoping
    const otherRid = new mongoose.Types.ObjectId();
    await PackagingRule.create({
      restaurantId: otherRid,
      name: 'Other restaurant rule',
      scope: 'bill',
      match: null,
      items: [{ ingredientId: ingId, quantity: 1 }],
    });

    const req = mockReq({ restaurantId: rid });
    const res = mockRes();
    await ctrl.listPackagingRules(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 200);
    assert.ok(Array.isArray(res.body));
    // All returned rules belong to our restaurant
    for (const rule of res.body) {
      assert.equal(rule.restaurantId.toString(), rid.toString());
    }
    // Our "Takeaway packaging" rule is present
    assert.ok(res.body.some((r) => r.name === 'Takeaway packaging'));
    // Other restaurant's rule is absent
    assert.ok(!res.body.some((r) => r.name === 'Other restaurant rule'));
  });

  // ── update ─────────────────────────────────────────────────────────────

  it('patch toggles active to false', async () => {
    // Find the created rule
    const rule = await PackagingRule.findOne({ restaurantId: rid, name: 'Takeaway packaging' }).lean();
    assert.ok(rule);

    const req = mockReq({
      restaurantId: rid,
      params: { ruleId: rule._id.toString() },
      body: { active: false },
    });
    const res = mockRes();
    await ctrl.updatePackagingRule(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.active, false);
  });

  it('patch returns 404 for unknown rule', async () => {
    const req = mockReq({
      restaurantId: rid,
      params: { ruleId: new mongoose.Types.ObjectId().toString() },
      body: { active: false },
    });
    const res = mockRes();
    await ctrl.updatePackagingRule(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 404);
  });

  it('patch rejects cross-tenant rule (returns 403 or 404 — no cross-tenant mutation)', async () => {
    const otherRid = new mongoose.Types.ObjectId();
    const foreignRule = await PackagingRule.create({
      restaurantId: otherRid,
      name: 'Foreign rule',
      scope: 'bill',
      match: null,
      items: [{ ingredientId: ingId, quantity: 1 }],
    });

    const req = mockReq({
      restaurantId: rid,
      params: { ruleId: foreignRule._id.toString() },
      body: { active: false },
    });
    const res = mockRes();
    let caughtErr = null;
    await ctrl.updatePackagingRule(req, res, (err) => { caughtErr = err; });
    // findOne({ _id, restaurantId }) scopes the query — cross-tenant rule is
    // invisible so we get 404 (preferred: doesn't leak existence). 403 is also
    // acceptable if the controller detects the mismatch before the query.
    const isRejected = [403, 404].includes(res.statusCode) || [403, 404].includes(caughtErr?.status);
    assert.ok(isRejected, `expected 403 or 404, got status=${res.statusCode} err=${caughtErr?.status}`);
    // Crucially the rule must not have been mutated
    const unchanged = await PackagingRule.findById(foreignRule._id).lean();
    assert.equal(unchanged.active, true);
  });

  // ── delete ─────────────────────────────────────────────────────────────

  it('delete removes the rule', async () => {
    const rule = await PackagingRule.findOne({ restaurantId: rid, name: 'Takeaway packaging', active: false }).lean();
    assert.ok(rule);

    const req = mockReq({
      restaurantId: rid,
      params: { ruleId: rule._id.toString() },
    });
    const res = mockRes();
    await ctrl.deletePackagingRule(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);

    const gone = await PackagingRule.findById(rule._id).lean();
    assert.equal(gone, null);
  });

  it('delete returns 404 for unknown rule', async () => {
    const req = mockReq({
      restaurantId: rid,
      params: { ruleId: new mongoose.Types.ObjectId().toString() },
    });
    const res = mockRes();
    await ctrl.deletePackagingRule(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 404);
  });
});
