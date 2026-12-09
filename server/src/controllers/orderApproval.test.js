/**
 * orderApproval.controller.js — unit tests
 *
 * Tests general approve/reject for pending_approval orders:
 *   - approve → status:received, captainActedBy set, double-approve → 409
 *   - reject with reason → status:rejected, captainNote, stock restored
 *   - reject without reason → 400
 *   - approve/reject non-pending order → 409
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *     node --test src/controllers/orderApproval.test.js
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

// ── Models (dynamic import so we can set the URI first) ──────────────────────
let Order, Ingredient, Recipe, Restaurant;

// ── Controller functions under test ─────────────────────────────────────────
let approveOrder, rejectOrder;

// ── MongoMemoryServer lifecycle ──────────────────────────────────────────────
let mongod;

before(async () => {
  mongod = await MongoMemoryServer.create({
    binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY },
  });
  const uri = mongod.getUri();
  await mongoose.connect(uri);

  // Import models after connection is established
  ({ default: Order } = await import('../models/Order.js'));
  ({ default: Ingredient } = await import('../models/Ingredient.js'));
  ({ default: Recipe } = await import('../models/Recipe.js'));
  ({ default: Restaurant } = await import('../models/Restaurant.js'));

  // Import controller functions
  ({ approveOrder, rejectOrder } = await import('./orderApproval.controller.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeReq(overrides = {}) {
  return {
    params: { restaurantId: '', orderId: '' },
    body: {},
    user: { id: new mongoose.Types.ObjectId().toString(), role: 'manager' },
    app: { get: () => null }, // no io in unit tests
    ...overrides,
  };
}

function makeRes() {
  const res = {};
  res.statusCode = 200;
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  return res;
}

/** Build a Restaurant stub (owner-level) */
async function createRestaurant() {
  return Restaurant.create({
    name: 'Test Resto',
    owner: {
      name: 'Owner',
      email: `owner-${Date.now()}@test.com`,
      phone: '9999999999',
      passwordHash: 'x',
    },
    settings: {},
  });
}

/** Build an Ingredient with known currentStock */
async function createIngredient(restaurantId, stock = 10) {
  return Ingredient.create({ restaurantId, name: 'Flour', unit: 'g', currentStock: stock, minimumStock: 0 });
}

/** Build a Recipe linking menuItemId → ingredient quantity */
async function createRecipe(restaurantId, menuItemId, ingredientId, qty = 2) {
  return Recipe.create({
    restaurantId,
    menuItemId,
    ingredients: [{ ingredientId, quantity: qty, unit: 'g' }],
  });
}

/** Build a pending_approval Order */
async function createPendingOrder(restaurantId, menuItemId) {
  return Order.create({
    restaurantId,
    orderType: 'dine_in',
    orderNumber: `ORD-${Date.now()}`,
    status: 'pending_approval',
    totalAmount: 100,
    items: [
      {
        menuItemId,
        name: 'Bread',
        price: 100,
        quantity: 2,
      },
    ],
    customerName: 'Alice',
    customerPhone: '9999999999',
  });
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('approveOrder', () => {
  it('transitions pending_approval → received and sets captainActedBy', async () => {
    const resto = await createRestaurant();
    const rid = resto._id.toString();
    const menuItemId = new mongoose.Types.ObjectId();
    const order = await createPendingOrder(rid, menuItemId);
    const oid = order._id.toString();

    const staffId = new mongoose.Types.ObjectId().toString();
    const req = makeReq({
      params: { restaurantId: rid, orderId: oid },
      user: { id: staffId, role: 'manager' },
    });
    const res = makeRes();

    await approveOrder(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200, 'should 200');
    const updated = await Order.findById(oid).lean();
    assert.equal(updated.status, 'received', 'status should be received');
    assert.equal(updated.captainActedBy?.toString(), staffId, 'captainActedBy should be set');
    assert.ok(updated.captainActedAt, 'captainActedAt should be set');
  });

  it('double-approve → 409 on second call (atomic guard)', async () => {
    const resto = await createRestaurant();
    const rid = resto._id.toString();
    const menuItemId = new mongoose.Types.ObjectId();
    const order = await createPendingOrder(rid, menuItemId);
    const oid = order._id.toString();

    const req = makeReq({ params: { restaurantId: rid, orderId: oid } });

    // First approve
    const res1 = makeRes();
    await approveOrder(req, res1, (err) => { throw err; });
    assert.equal(res1.statusCode, 200, 'first approve should 200');

    // Second approve — already received, not pending_approval
    const res2 = makeRes();
    await approveOrder(req, res2, (err) => { throw err; });
    assert.equal(res2.statusCode, 409, 'second approve should 409');
    assert.ok(res2.body?.error, 'should return error message');
  });

  it('approve non-pending order → 409', async () => {
    const resto = await createRestaurant();
    const rid = resto._id.toString();
    const menuItemId = new mongoose.Types.ObjectId();
    // Create as received (not pending)
    const order = await Order.create({
      restaurantId: rid,
      orderType: 'dine_in',
      orderNumber: `ORD-NP-${Date.now()}`,
      status: 'received',
      totalAmount: 50,
      items: [{ menuItemId, name: 'Item', price: 50, quantity: 1 }],
    });

    const req = makeReq({ params: { restaurantId: rid, orderId: order._id.toString() } });
    const res = makeRes();
    await approveOrder(req, res, (err) => { throw err; });
    assert.equal(res.statusCode, 409, 'should 409 for non-pending order');
  });
});

describe('rejectOrder', () => {
  it('transitions pending_approval → rejected with captainNote', async () => {
    const resto = await createRestaurant();
    const rid = resto._id.toString();
    const menuItemId = new mongoose.Types.ObjectId();
    const order = await createPendingOrder(rid, menuItemId);
    const oid = order._id.toString();

    const req = makeReq({
      params: { restaurantId: rid, orderId: oid },
      body: { captainNote: 'Kitchen is too busy' },
    });
    const res = makeRes();
    await rejectOrder(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200, 'should 200');
    const updated = await Order.findById(oid).lean();
    assert.equal(updated.status, 'rejected', 'status should be rejected');
    assert.equal(updated.captainNote, 'Kitchen is too busy', 'captainNote should be set');
  });

  it('reject with reason field (alias) → status rejected', async () => {
    const resto = await createRestaurant();
    const rid = resto._id.toString();
    const menuItemId = new mongoose.Types.ObjectId();
    const order = await createPendingOrder(rid, menuItemId);
    const oid = order._id.toString();

    const req = makeReq({
      params: { restaurantId: rid, orderId: oid },
      body: { reason: 'Item not available' },
    });
    const res = makeRes();
    await rejectOrder(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200);
    const updated = await Order.findById(oid).lean();
    assert.equal(updated.status, 'rejected');
    assert.equal(updated.captainNote, 'Item not available');
  });

  it('restores deducted ingredient stock on reject', async () => {
    const resto = await createRestaurant();
    const rid = resto._id.toString();
    const menuItemId = new mongoose.Types.ObjectId();

    // Ingredient starts at 10; order has qty:2 items with recipe needing 2g each → 4g deducted
    const ingredient = await createIngredient(rid, 6); // 10 - 4 already deducted = 6 (simulating post-createOrder state)
    await createRecipe(rid, menuItemId, ingredient._id, 2);

    const order = await createPendingOrder(rid, menuItemId); // items[0].quantity = 2
    const oid = order._id.toString();

    const req = makeReq({
      params: { restaurantId: rid, orderId: oid },
      body: { captainNote: 'Out of stock' },
    });
    const res = makeRes();
    await rejectOrder(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 200, 'should 200');

    // Stock should be restored: 6 + (2 qty × 2g) = 10
    const updatedIngredient = await Ingredient.findById(ingredient._id).lean();
    assert.equal(updatedIngredient.currentStock, 10, 'ingredient stock should be restored to 10');
  });

  it('reject without reason → 400', async () => {
    const resto = await createRestaurant();
    const rid = resto._id.toString();
    const menuItemId = new mongoose.Types.ObjectId();
    const order = await createPendingOrder(rid, menuItemId);
    const oid = order._id.toString();

    const req = makeReq({
      params: { restaurantId: rid, orderId: oid },
      body: {},
    });
    const res = makeRes();
    await rejectOrder(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 400, 'should 400 when reason is missing');
    assert.ok(res.body?.error, 'should return error message');
  });

  it('reject non-pending order → 409', async () => {
    const resto = await createRestaurant();
    const rid = resto._id.toString();
    const menuItemId = new mongoose.Types.ObjectId();
    const order = await Order.create({
      restaurantId: rid,
      orderType: 'dine_in',
      orderNumber: `ORD-NP2-${Date.now()}`,
      status: 'received',
      totalAmount: 50,
      items: [{ menuItemId, name: 'Item', price: 50, quantity: 1 }],
    });

    const req = makeReq({
      params: { restaurantId: rid, orderId: order._id.toString() },
      body: { captainNote: 'Too late' },
    });
    const res = makeRes();
    await rejectOrder(req, res, (err) => { throw err; });

    assert.equal(res.statusCode, 409, 'should 409 for non-pending order');
  });
});
