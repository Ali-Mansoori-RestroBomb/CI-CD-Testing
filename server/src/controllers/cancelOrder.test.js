/**
 * TDD test for cancelOrder (Task B3).
 *
 * Seeds a real MongoMemoryServer instance with:
 *   - Restaurant (with owner.passwordHash)
 *   - Staff user (manager with passwordHash)
 *   - MenuItem + Recipe + Ingredient (for stock-restore verification)
 *   - TableSession (open and closed/paid variants)
 *   - Order
 *
 * Cases:
 *   1. Unsettled order, correct password → 200, order.status === 'cancelled', stock restored
 *   2. Settled order (session.payment.status === 'paid'), no password → 403
 *   3. Settled order + correct manager password → 200, cancelled, stock restored;
 *      second cancel attempt → 400 (no double-restore)
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { hashPassword } from '../services/auth.service.js';

// Models (dynamically imported after Mongo connects)
let Restaurant, Staff, Order, TableSession, Table, MenuItem, Recipe, Ingredient, StockLog;

let mongoServer;
let app;

const OWNER_PASSWORD = 'OwnerPass123!';
const MANAGER_PASSWORD = 'ManagerPass123!';

/** Tiny helper: make a JSON POST request to the local test server. */
function jsonPost(server, path, body, headers = {}) {
  const port = server.address().port;
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      {
        hostname: 'localhost',
        port,
        path,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...headers,
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode, body: data });
          }
        });
      }
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

describe('cancelOrder', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    Order = (await import('../models/Order.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Recipe = (await import('../models/Recipe.js')).default;
    Ingredient = (await import('../models/Ingredient.js')).default;
    StockLog = (await import('../models/StockLog.js')).default;

    const { cancelOrder } = await import('./order.controller.js');
    await Order.init();

    app = express();
    app.use(express.json());

    // Route: POST /:restaurantId/orders/:orderId/cancel
    // Middleware stubs req.user: uses X-User-Role header to switch between owner and manager.
    app.post(
      '/test/:restaurantId/orders/:orderId/cancel',
      async (req, _res, next) => {
        try {
          const role = req.headers['x-user-role'] || 'owner';
          if (role === 'manager') {
            const staffDoc = await Staff.findOne({
              restaurantId: req.params.restaurantId,
              role: 'manager',
            }).lean();
            req.user = {
              id: staffDoc?._id?.toString() || new mongoose.Types.ObjectId().toString(),
              email: staffDoc?.email || 'manager@test.com',
              role: 'manager',
              restaurantId: req.params.restaurantId,
            };
          } else {
            // Owner: id is set to the restaurant's _id string (just for password lookup)
            req.user = {
              id: req.params.restaurantId,
              email: 'owner@test.com',
              role: 'owner',
              restaurantId: req.params.restaurantId,
            };
          }
          req.app.set('io', null);
          next();
        } catch (err) {
          next(err);
        }
      },
      cancelOrder
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all(
      [Restaurant, Staff, Order, TableSession, Table, MenuItem, Recipe, Ingredient, StockLog]
        .filter(Boolean)
        .map((M) => M.deleteMany({}))
    );
  });

  /**
   * Seed: Restaurant (with real passwordHash), Staff(manager), Table, MenuItem,
   * Ingredient, Recipe, and an Order. Session is open by default; sessionPaid=true
   * closes it with payment.status='paid'.
   */
  async function seed({ sessionPaid = false } = {}) {
    const ownerHash = await hashPassword(OWNER_PASSWORD);
    const restaurant = await Restaurant.create({
      name: 'Cancel Test Cafe',
      slug: 'cancel-test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@test.com',
        phone: '9999999999',
        passwordHash: ownerHash,
      },
      plan: { tier: 'starter', isActive: true },
      flags: { unifiedInventory: true },
    });

    const managerHash = await hashPassword(MANAGER_PASSWORD);
    const manager = await Staff.create({
      restaurantId: restaurant._id,
      email: 'manager-' + Math.random().toString(36).slice(2) + '@test.com',
      passwordHash: managerHash,
      name: 'Manager',
      role: 'manager',
    });

    const table = await Table.create({
      restaurantId: restaurant._id,
      tableNumber: 1,
      qrToken: 'qr-' + Math.random().toString(36).slice(2),
    });

    const session = await TableSession.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      startedAt: new Date(),
      endedAt: sessionPaid ? new Date() : null,
      payment: { status: sessionPaid ? 'paid' : 'unpaid' },
    });

    const ingredient = await Ingredient.create({
      restaurantId: restaurant._id,
      name: 'Flour',
      unit: 'g',
      currentStock: 1000,
    });

    const menuItem = await MenuItem.create({
      restaurantId: restaurant._id,
      name: 'Croissant',
      price: 50,
      category: 'Bakery',
      availabilityMode: 'auto',
      isAvailable: true,
    });

    await Recipe.create({
      restaurantId: restaurant._id,
      menuItemId: menuItem._id,
      yield: 1,
      ingredients: [{ ingredientId: ingredient._id, quantity: 50 }],
    });

    const order = await Order.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      tableType: 'dine_in',
      status: 'received',
      items: [{ menuItemId: menuItem._id, name: 'Croissant', price: 50, quantity: 2 }],
      subtotal: 100,
      total: 100,
    });

    return { restaurant, manager, table, session, ingredient, menuItem, order };
  }

  it('case 1: unsettled order + correct owner password → 200, cancelled, stock restored', async () => {
    const { restaurant, order, ingredient } = await seed({ sessionPaid: false });

    // Simulate prior stock deduction (as if order was placed)
    await Ingredient.findByIdAndUpdate(ingredient._id, { $set: { currentStock: 900 } });

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/cancel`,
        { password: OWNER_PASSWORD },
        { 'X-User-Role': 'owner' }
      );

      assert.equal(result.status, 200, `Expected 200 but got ${result.status}: ${JSON.stringify(result.body)}`);

      const updated = await Order.findById(order._id).lean();
      assert.equal(updated.status, 'cancelled', 'Order status should be cancelled');

      const updatedIngredient = await Ingredient.findById(ingredient._id).lean();
      assert.equal(updatedIngredient.currentStock, 1000, 'Stock should be restored to 1000 after cancel');

      const log = await StockLog.findOne({ referenceType: 'order_cancel' });
      assert.ok(log, 'StockLog with referenceType order_cancel should exist');
    } finally {
      server.close();
    }
  });

  it('case 1b: unsettled order, no password → 200, cancelled, cancelReason persisted', async () => {
    const { restaurant, order } = await seed({ sessionPaid: false });
    const TEST_REASON = 'Customer changed their mind';

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/cancel`,
        { reason: TEST_REASON },
        { 'X-User-Role': 'owner' }
      );

      assert.equal(result.status, 200, `Expected 200 but got ${result.status}: ${JSON.stringify(result.body)}`);

      const updated = await Order.findById(order._id).lean();
      assert.equal(updated.status, 'cancelled', 'Unsettled order should be cancelled without a password');
      assert.equal(updated.cancelReason, TEST_REASON, 'cancelReason should be persisted on the Order document');
      assert.ok(updated.cancelledBy, 'cancelledBy should be set');
      assert.ok(updated.cancelledAt instanceof Date || updated.cancelledAt, 'cancelledAt should be set');
    } finally {
      server.close();
    }
  });

  it('case 2: settled order (session.payment.status=paid), no password → 403', async () => {
    const { restaurant, order } = await seed({ sessionPaid: true });

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/cancel`,
        {},
        { 'X-User-Role': 'owner' }
      );

      assert.equal(result.status, 403, `Expected 403 but got ${result.status}: ${JSON.stringify(result.body)}`);

      const notCancelled = await Order.findById(order._id).lean();
      assert.equal(notCancelled.status, 'received', 'Order should not be cancelled when no password for settled session');
    } finally {
      server.close();
    }
  });

  it('case 3: settled order + correct manager password → 200, cancelled, stock restored; second cancel → 400 (no double-restore)', async () => {
    const { restaurant, order, ingredient } = await seed({ sessionPaid: true });

    // Simulate prior stock deduction
    await Ingredient.findByIdAndUpdate(ingredient._id, { $set: { currentStock: 900 } });

    const server = app.listen(0);
    try {
      // First cancel — should succeed
      const first = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/cancel`,
        { password: MANAGER_PASSWORD },
        { 'X-User-Role': 'manager' }
      );
      assert.equal(first.status, 200, `Expected 200 but got ${first.status}: ${JSON.stringify(first.body)}`);

      const updated = await Order.findById(order._id).lean();
      assert.equal(updated.status, 'cancelled', 'Order status should be cancelled');

      const updatedIngredient = await Ingredient.findById(ingredient._id).lean();
      assert.equal(updatedIngredient.currentStock, 1000, 'Stock should be restored to 1000 after settled-cancel');

      // Only one StockLog for order_cancel (no double-restore)
      const logs = await StockLog.find({ referenceType: 'order_cancel' }).lean();
      assert.equal(logs.length, 1, 'Should have exactly one order_cancel StockLog entry');
      assert.ok(logs[0].quantity > 0, 'StockLog quantity must be positive (stock returned)');

      // Second cancel attempt → 400
      const second = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/cancel`,
        { password: MANAGER_PASSWORD },
        { 'X-User-Role': 'manager' }
      );
      assert.equal(second.status, 400, `Expected 400 on second cancel but got ${second.status}: ${JSON.stringify(second.body)}`);

      // No new StockLog created (still 1)
      const logsAfter = await StockLog.find({ referenceType: 'order_cancel' }).lean();
      assert.equal(logsAfter.length, 1, 'Should still have exactly one order_cancel StockLog (no double-restore)');
    } finally {
      server.close();
    }
  });

  it('case 4: cancelling the only order frees the spot (session closed)', async () => {
    const { restaurant, order, session } = await seed({ sessionPaid: false });

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/cancel`,
        {},
        { 'X-User-Role': 'manager' }
      );
      assert.equal(result.status, 200, `Expected 200 but got ${result.status}: ${JSON.stringify(result.body)}`);

      const updatedSession = await TableSession.findById(session._id).lean();
      assert.ok(updatedSession.endedAt != null, 'Session should be closed (endedAt set) so the spot frees');
    } finally {
      server.close();
    }
  });

  it('case 5: cancelling one of two orders keeps the spot occupied (session stays open)', async () => {
    const { restaurant, order, session, table, menuItem } = await seed({ sessionPaid: false });

    // A second billable order on the same session.
    // NOTE: distinct external* fields only to dodge the (mis-designed) sparse
    // unique index on { restaurantId, externalVendor, externalOrderId } — sparse
    // is ineffective there because restaurantId is always present, so two orders
    // with absent external* fields collide on (rid, null, null) when the index is
    // built (as Order.init() does in tests). Irrelevant to the billable-count logic.
    await Order.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      tableType: 'dine_in',
      status: 'received',
      externalVendor: 'swiggy',
      externalOrderId: 'sess2-' + Date.now(),
      items: [{ menuItemId: menuItem._id, name: 'Croissant', price: 50, quantity: 1 }],
      subtotal: 50,
      total: 50,
    });

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/cancel`,
        {},
        { 'X-User-Role': 'manager' }
      );
      assert.equal(result.status, 200, `Expected 200 but got ${result.status}: ${JSON.stringify(result.body)}`);

      const updatedSession = await TableSession.findById(session._id).lean();
      assert.equal(updatedSession.endedAt, null, 'Session must stay open while a billable order remains');
    } finally {
      server.close();
    }
  });

  it('case 6: served + settled order + correct manager password → 200, cancelled, stock restored (cancel after bill-done)', async () => {
    const { restaurant, order, ingredient } = await seed({ sessionPaid: true });
    // markBillDone flips spot-map session orders to 'served'; reproduce that state.
    await Order.findByIdAndUpdate(order._id, { $set: { status: 'served', servedAt: new Date() } });
    await Ingredient.findByIdAndUpdate(ingredient._id, { $set: { currentStock: 900 } });

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/cancel`,
        { password: MANAGER_PASSWORD },
        { 'X-User-Role': 'manager' }
      );
      assert.equal(result.status, 200, `Expected 200 but got ${result.status}: ${JSON.stringify(result.body)}`);

      const updated = await Order.findById(order._id).lean();
      assert.equal(updated.status, 'cancelled', 'A served + settled order must be cancellable with the password');

      const updatedIngredient = await Ingredient.findById(ingredient._id).lean();
      assert.equal(updatedIngredient.currentStock, 1000, 'Stock should be restored after cancelling a served order');
    } finally {
      server.close();
    }
  });

  it('case 7: served + settled order, no password → 403 (still password-gated after bill-done)', async () => {
    const { restaurant, order } = await seed({ sessionPaid: true });
    await Order.findByIdAndUpdate(order._id, { $set: { status: 'served', servedAt: new Date() } });

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/cancel`,
        {},
        { 'X-User-Role': 'owner' }
      );
      assert.equal(result.status, 403, `Expected 403 but got ${result.status}: ${JSON.stringify(result.body)}`);

      const notCancelled = await Order.findById(order._id).lean();
      assert.equal(notCancelled.status, 'served', 'Served + settled order must not cancel without a password');
    } finally {
      server.close();
    }
  });
});
