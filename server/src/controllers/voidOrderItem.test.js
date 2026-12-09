/**
 * TDD test for voidOrderItem (Task 1).
 *
 * Seeds a real MongoMemoryServer instance with:
 *   - Restaurant (with settings.gstRatePercent + owner.passwordHash)
 *   - Staff user (manager with passwordHash)
 *   - Table + TableSession
 *   - Order with two items (A: qty1 @ 100, B: qty1 @ 60), unsettled by default
 *
 * Cases:
 *   1. Void item A on unsettled order → 200; A.billAdjustment.voided===true, reason set,
 *      adjustedBy/adjustedAt populated; order.total recomputed (only B counts); B untouched.
 *   2. Settled order (order.payment.status='paid') → void without password → 403.
 *   3. Settled order + correct owner password → 200.
 *   4. Already-voided item → 409.
 *   5. Cancelled order → 409.
 *   6. Unknown itemId → 404.
 *   7. Unknown orderId → 404.
 */

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { hashPassword } from '../services/auth.service.js';

// Models (dynamically imported after Mongo connects)
let Restaurant, Staff, Order, TableSession, Table;

let mongoServer;
let app;

const OWNER_PASSWORD = 'OwnerPass123!';
const MANAGER_PASSWORD = 'ManagerPass123!';
const CASHIER_PASSWORD = 'CashierPass123!';

// Item prices
const PRICE_A = 100;
const PRICE_B = 60;
const GST_RATE = 5; // %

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

describe('voidOrderItem', () => {
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Restaurant = (await import('../models/Restaurant.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    Order = (await import('../models/Order.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Table = (await import('../models/Table.js')).default;

    const { voidOrderItem, decrementOrderItem } = await import('./order.controller.js');
    await Order.init();

    app = express();
    app.use(express.json());

    // Route: POST /:restaurantId/orders/:orderId/items/:itemId/cancel
    // Middleware stubs req.user: uses X-User-Role header to switch between owner and manager.
    app.post(
      '/test/:restaurantId/orders/:orderId/items/:itemId/cancel',
      async (req, _res, next) => {
        try {
          const role = req.headers['x-user-role'] || 'owner';
          if (role === 'manager' || role === 'cashier') {
            const staffDoc = await Staff.findOne({
              restaurantId: req.params.restaurantId,
              role,
            }).lean();
            req.user = {
              id: staffDoc?._id?.toString() || new mongoose.Types.ObjectId().toString(),
              email: staffDoc?.email || `${role}@test.com`,
              role,
              restaurantId: req.params.restaurantId,
            };
          } else {
            // Owner: id is set to the restaurant's _id string (for password lookup)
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
      voidOrderItem
    );

    // Route: POST /:restaurantId/orders/:orderId/items/:itemId/decrement (same auth stub)
    app.post(
      '/test/:restaurantId/orders/:orderId/items/:itemId/decrement',
      async (req, _res, next) => {
        try {
          const role = req.headers['x-user-role'] || 'owner';
          if (role === 'manager') {
            const staffDoc = await Staff.findOne({ restaurantId: req.params.restaurantId, role: 'manager' }).lean();
            req.user = { id: staffDoc?._id?.toString() || new mongoose.Types.ObjectId().toString(), email: 'manager@test.com', role: 'manager', restaurantId: req.params.restaurantId };
          } else {
            req.user = { id: req.params.restaurantId, email: 'owner@test.com', role: 'owner', restaurantId: req.params.restaurantId };
          }
          req.app.set('io', null);
          next();
        } catch (err) { next(err); }
      },
      decrementOrderItem
    );

    // Simple error handler so 500s surface as JSON
    app.use((err, _req, res, _next) => {
      res.status(500).json({ error: err.message });
    });
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all(
      [Restaurant, Staff, Order, TableSession, Table]
        .filter(Boolean)
        .map((M) => M.deleteMany({}))
    );
  });

  /**
   * Seed a restaurant + order with 2 items.
   * @param {object} opts
   * @param {boolean} [opts.settled=false] - if true, sets order.payment.status='paid'
   * @param {boolean} [opts.sessionPaid=false] - if true, sets session.payment.status='paid'
   * @param {string} [opts.orderStatus='received'] - order status
   */
  async function seed({ settled = false, sessionPaid = false, orderStatus = 'received' } = {}) {
    const ownerHash = await hashPassword(OWNER_PASSWORD);
    const restaurant = await Restaurant.create({
      name: 'Void Item Test Cafe',
      slug: 'void-item-test-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      owner: {
        name: 'Owner',
        email: 'owner-' + Math.random().toString(36).slice(2) + '@test.com',
        phone: '9999999999',
        passwordHash: ownerHash,
      },
      plan: { tier: 'starter', isActive: true },
      settings: { gstRatePercent: GST_RATE },
    });

    const managerHash = await hashPassword(MANAGER_PASSWORD);
    await Staff.create({
      restaurantId: restaurant._id,
      email: 'manager-' + Math.random().toString(36).slice(2) + '@test.com',
      passwordHash: managerHash,
      name: 'Manager',
      role: 'manager',
    });

    const cashierHash = await hashPassword(CASHIER_PASSWORD);
    await Staff.create({
      restaurantId: restaurant._id,
      email: 'cashier-' + Math.random().toString(36).slice(2) + '@test.com',
      passwordHash: cashierHash,
      name: 'Cashier',
      role: 'cashier',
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

    const order = await Order.create({
      restaurantId: restaurant._id,
      tableId: table._id,
      sessionId: session._id,
      orderType: 'dine_in',
      tableType: 'dine_in',
      status: orderStatus,
      items: [
        { name: 'Item A', price: PRICE_A, quantity: 1 },
        { name: 'Item B', price: PRICE_B, quantity: 1 },
      ],
      subtotal: PRICE_A + PRICE_B,
      total: PRICE_A + PRICE_B,
      ...(settled ? { payment: { status: 'paid' } } : {}),
    });

    const itemA = order.items[0];
    const itemB = order.items[1];

    return { restaurant, table, session, order, itemA, itemB };
  }

  it('case 1: void item A on unsettled order → 200, A voided, total recomputed, B untouched', async () => {
    const { restaurant, order, itemA, itemB } = await seed();

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/cancel`,
        { reason: 'cancelled', reasonNote: 'Customer changed mind' },
        { 'X-User-Role': 'owner' }
      );

      assert.equal(result.status, 200, `Expected 200 but got ${result.status}: ${JSON.stringify(result.body)}`);

      // Reload and verify
      const updated = await Order.findById(order._id).lean();
      const updatedA = updated.items.find((i) => i._id.toString() === itemA._id.toString());
      const updatedB = updated.items.find((i) => i._id.toString() === itemB._id.toString());

      assert.ok(updatedA, 'Item A should still exist');
      assert.equal(updatedA.billAdjustment?.voided, true, 'Item A should be voided');
      assert.equal(updatedA.billAdjustment?.reason, 'cancelled', 'Item A reason should be "cancelled"');
      assert.ok(updatedA.billAdjustment?.adjustedBy, 'adjustedBy should be set');
      assert.ok(updatedA.billAdjustment?.adjustedAt, 'adjustedAt should be set');
      assert.equal(updatedA.billAdjustment?.originalQty, 1, 'originalQty should be 1');
      assert.equal(updatedA.billAdjustment?.originalPrice, PRICE_A, 'originalPrice should be 100');

      // B should be untouched
      assert.ok(updatedB, 'Item B should still exist');
      assert.equal(updatedB.billAdjustment?.voided, true === false ? true : undefined ?? false, 'Item B should NOT be voided');
      // More explicit check: voided should not be true on B
      assert.notEqual(updatedB.billAdjustment?.voided, true, 'Item B should NOT be voided');

      // Total should have dropped: only B counts, plus GST on B
      // computeSessionBill: rawSubtotal = PRICE_B = 60, grandTotal with 5% GST
      // taxable = 60, gst = 60 * 5% = 3, grandTotal = 63 (rounded)
      const expectedGrandTotal = Math.round(PRICE_B * (1 + GST_RATE / 100));
      assert.ok(
        updated.total < order.total,
        `Order total (${updated.total}) should be less than original (${order.total})`
      );
      assert.equal(
        updated.total,
        expectedGrandTotal,
        `Order total should be ${expectedGrandTotal} (B only + GST), got ${updated.total}`
      );
    } finally {
      server.close();
    }
  });

  it('decrement: qty>1 reduces by one and recomputes total', async () => {
    const { restaurant, table, session } = await seed();
    const order = await Order.create({ restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', tableType: 'dine_in', status: 'received',
      items: [{ name: 'Momos', price: 100, quantity: 3 }], subtotal: 300, total: 315 });
    const item = order.items[0];
    const server = app.listen(0);
    try {
      const r = await jsonPost(server, `/test/${restaurant._id}/orders/${order._id}/items/${item._id}/decrement`, {}, { 'X-User-Role': 'owner' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const updated = await Order.findById(order._id).lean();
      assert.equal(updated.items[0].quantity, 2, 'qty reduced 3→2');
      assert.notEqual(updated.items[0].billAdjustment?.voided, true, 'not voided');
      assert.equal(updated.status, 'received');
      assert.equal(updated.total, Math.round(200 * (1 + GST_RATE / 100)), '2×100 + GST');
    } finally { server.close(); }
  });

  it('decrement: last unit with a sibling removes the line, round stays open', async () => {
    const { restaurant, order, itemA, itemB } = await seed();
    const server = app.listen(0);
    try {
      const r = await jsonPost(server, `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/decrement`, {}, { 'X-User-Role': 'owner' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const updated = await Order.findById(order._id).lean();
      assert.equal(updated.items.length, 1, 'item A pulled');
      assert.equal(updated.items[0]._id.toString(), itemB._id.toString(), 'B remains');
      assert.notEqual(updated.status, 'cancelled', 'round still open');
    } finally { server.close(); }
  });

  it('decrement: last unit of the only item cancels the empty round', async () => {
    const { restaurant, table, session } = await seed();
    const order = await Order.create({ restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', tableType: 'dine_in', status: 'received',
      items: [{ name: 'Solo', price: 50, quantity: 1 }], subtotal: 50, total: 53 });
    const item = order.items[0];
    const server = app.listen(0);
    try {
      const r = await jsonPost(server, `/test/${restaurant._id}/orders/${order._id}/items/${item._id}/decrement`, {}, { 'X-User-Role': 'owner' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const updated = await Order.findById(order._id).lean();
      assert.equal(updated.status, 'cancelled', 'empty round cancelled');
      assert.equal(updated.items.length, 0, 'item pulled');
    } finally { server.close(); }
  });

  /**
   * Regression: cancelOrder already frees the spot when a cancel leaves no
   * billable orders (step 8, "Free the spot"); decrementOrderItem never did
   * the same. A captain removing the only item on a table's only round left
   * the TableSession open forever — invisible on the spot map (no live
   * orders, looks free), but still `endedAt: null` in the database, which is
   * ALL the midnight token-rollover sweep checks. Confirmed live at Jalaram
   * on 2026-09-08/09: one such table (P-1, cancelled 13:57 IST) was rolled
   * into the next business day and silently took token #1, so the visible
   * numbering for the day started at #2 — nobody had done anything wrong,
   * a phantom table nobody could see or find had simply taken the slot.
   */
  it('decrement: cancelling the session\'s only live round closes the session too — same as cancelOrder', async () => {
    // seed() attaches its own two-item order to this session — cancel it first
    // so the "Solo" order below really is the session's only live round, same
    // as it genuinely was for the Jalaram table this bug was found on.
    const { restaurant, table, session, order: seedOrder } = await seed();
    await Order.updateOne({ _id: seedOrder._id }, { $set: { status: 'cancelled' } });
    const order = await Order.create({ restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', tableType: 'dine_in', status: 'received',
      items: [{ name: 'Solo', price: 50, quantity: 1 }], subtotal: 50, total: 53 });
    const item = order.items[0];
    const server = app.listen(0);
    try {
      const r = await jsonPost(server, `/test/${restaurant._id}/orders/${order._id}/items/${item._id}/decrement`, {}, { 'X-User-Role': 'owner' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const freshSession = await TableSession.findById(session._id).lean();
      assert.ok(freshSession.endedAt, 'the table\'s only LIVE round is gone — the session must not stay open forever');
    } finally { server.close(); }
  });

  it('decrement: a round left open on the SAME table is not closed just because a sibling round was cancelled', async () => {
    const { restaurant, table, session } = await seed();
    // A second, still-live round on the same session — cancelling the first
    // round must NOT close a table that genuinely still has an open bill.
    await Order.create({ restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', tableType: 'dine_in', status: 'received', roundSeq: 2,
      items: [{ name: 'Chai', price: 20, quantity: 1 }], subtotal: 20, total: 21 });
    const order = await Order.create({ restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', tableType: 'dine_in', status: 'received', roundSeq: 1,
      items: [{ name: 'Solo', price: 50, quantity: 1 }], subtotal: 50, total: 53 });
    const item = order.items[0];
    const server = app.listen(0);
    try {
      const r = await jsonPost(server, `/test/${restaurant._id}/orders/${order._id}/items/${item._id}/decrement`, {}, { 'X-User-Role': 'owner' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const freshSession = await TableSession.findById(session._id).lean();
      assert.equal(freshSession.endedAt, null, 'a live sibling round means the table is genuinely still occupied');
    } finally { server.close(); }
  });

  it('decrement: settled order without password → 403', async () => {
    const { restaurant, order, itemA } = await seed({ settled: true });
    const server = app.listen(0);
    try {
      const r = await jsonPost(server, `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/decrement`, {}, { 'X-User-Role': 'owner' });
      assert.equal(r.status, 403, 'settled needs password');
    } finally { server.close(); }
  });

  it('case 2: settled order (order.payment.status=paid), void without password → 403', async () => {
    const { restaurant, order, itemA } = await seed({ settled: true });

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/cancel`,
        {},
        { 'X-User-Role': 'owner' }
      );

      assert.equal(result.status, 403, `Expected 403 but got ${result.status}: ${JSON.stringify(result.body)}`);

      // Item should not be voided
      const notVoided = await Order.findById(order._id).lean();
      const aItem = notVoided.items.find((i) => i._id.toString() === itemA._id.toString());
      assert.notEqual(aItem?.billAdjustment?.voided, true, 'Item should NOT be voided without password on settled order');
    } finally {
      server.close();
    }
  });

  it('case 3: settled order + correct owner password → 200, item voided', async () => {
    const { restaurant, order, itemA } = await seed({ settled: true });

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/cancel`,
        { password: OWNER_PASSWORD, reason: 'customer_complaint' },
        { 'X-User-Role': 'owner' }
      );

      assert.equal(result.status, 200, `Expected 200 but got ${result.status}: ${JSON.stringify(result.body)}`);

      const updated = await Order.findById(order._id).lean();
      const aItem = updated.items.find((i) => i._id.toString() === itemA._id.toString());
      assert.equal(aItem?.billAdjustment?.voided, true, 'Item A should be voided after password verification');
      assert.equal(aItem?.billAdjustment?.reason, 'customer_complaint', 'Reason should be customer_complaint');
    } finally {
      server.close();
    }
  });

  it('case 4: already-voided item → 409', async () => {
    const { restaurant, order, itemA } = await seed();

    // Pre-void item A
    await Order.updateOne(
      { _id: order._id, 'items._id': itemA._id },
      {
        $set: {
          'items.$.billAdjustment.voided': true,
          'items.$.billAdjustment.reason': 'cancelled',
          'items.$.billAdjustment.adjustedAt': new Date(),
        },
      }
    );

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/cancel`,
        {},
        { 'X-User-Role': 'owner' }
      );

      assert.equal(result.status, 409, `Expected 409 but got ${result.status}: ${JSON.stringify(result.body)}`);
      assert.ok(
        result.body?.error?.toLowerCase().includes('void') || result.body?.error?.toLowerCase().includes('already'),
        `Expected error about already voided but got: ${result.body?.error}`
      );
    } finally {
      server.close();
    }
  });

  it('case 5: cancelled order → 409', async () => {
    const { restaurant, order, itemA } = await seed({ orderStatus: 'cancelled' });

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/cancel`,
        {},
        { 'X-User-Role': 'owner' }
      );

      assert.equal(result.status, 409, `Expected 409 but got ${result.status}: ${JSON.stringify(result.body)}`);
    } finally {
      server.close();
    }
  });

  it('case 6: unknown itemId → 404', async () => {
    const { restaurant, order } = await seed();
    const fakeItemId = new mongoose.Types.ObjectId().toString();

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${order._id}/items/${fakeItemId}/cancel`,
        {},
        { 'X-User-Role': 'owner' }
      );

      assert.equal(result.status, 404, `Expected 404 but got ${result.status}: ${JSON.stringify(result.body)}`);
    } finally {
      server.close();
    }
  });

  it('case 7: unknown orderId → 404', async () => {
    const { restaurant, itemA } = await seed();
    const fakeOrderId = new mongoose.Types.ObjectId().toString();

    const server = app.listen(0);
    try {
      const result = await jsonPost(
        server,
        `/test/${restaurant._id}/orders/${fakeOrderId}/items/${itemA._id}/cancel`,
        {},
        { 'X-User-Role': 'owner' }
      );

      assert.equal(result.status, 404, `Expected 404 but got ${result.status}: ${JSON.stringify(result.body)}`);
    } finally {
      server.close();
    }
  });

  describe('refund on settled-order void (BUG-004)', () => {
    it('plain void on a settled order (refund omitted) is unchanged — no billAdjustment.refund', async () => {
      const { restaurant, order, itemA } = await seed({ settled: true });
      const server = app.listen(0);
      try {
        const r = await jsonPost(
          server,
          `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/cancel`,
          { password: OWNER_PASSWORD, reason: 'other' },
          { 'X-User-Role': 'owner' }
        );
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const updated = await Order.findById(order._id).lean();
        const a = updated.items.find((i) => i._id.toString() === itemA._id.toString());
        assert.equal(a.billAdjustment.voided, true);
        assert.equal(a.billAdjustment.refund, undefined, 'no refund requested — nothing should be recorded');
      } finally { server.close(); }
    });

    it('owner can void + refund a settled item — refund.amount/approvedBy/approvedAt recorded', async () => {
      const { restaurant, order, itemA } = await seed({ settled: true });
      const server = app.listen(0);
      try {
        const r = await jsonPost(
          server,
          `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/cancel`,
          { password: OWNER_PASSWORD, reason: 'customer_complaint', refund: true },
          { 'X-User-Role': 'owner' }
        );
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const updated = await Order.findById(order._id).lean();
        const a = updated.items.find((i) => i._id.toString() === itemA._id.toString());
        assert.equal(a.billAdjustment.voided, true);
        assert.equal(a.billAdjustment.refund.amount, PRICE_A, 'refund amount = the line\'s value at void time');
        assert.ok(a.billAdjustment.refund.approvedBy, 'approvedBy must be set');
        assert.ok(a.billAdjustment.refund.approvedAt, 'approvedAt must be set');
      } finally { server.close(); }
    });

    it('manager can void + refund (default allowedRoles = owner/manager)', async () => {
      const { restaurant, order, itemA } = await seed({ settled: true });
      const server = app.listen(0);
      try {
        const r = await jsonPost(
          server,
          `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/cancel`,
          { password: MANAGER_PASSWORD, refund: true },
          { 'X-User-Role': 'manager' }
        );
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const updated = await Order.findById(order._id).lean();
        const a = updated.items.find((i) => i._id.toString() === itemA._id.toString());
        assert.equal(a.billAdjustment.refund.amount, PRICE_A);
      } finally { server.close(); }
    });

    it('cashier cannot void + refund by default — 403 REFUND_ROLE_REQUIRED, item left untouched', async () => {
      const { restaurant, order, itemA } = await seed({ settled: true });
      const server = app.listen(0);
      try {
        const r = await jsonPost(
          server,
          `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/cancel`,
          { password: CASHIER_PASSWORD, refund: true },
          { 'X-User-Role': 'cashier' }
        );
        assert.equal(r.status, 403, JSON.stringify(r.body));
        assert.equal(r.body.code, 'REFUND_ROLE_REQUIRED');
        const untouched = await Order.findById(order._id).lean();
        const a = untouched.items.find((i) => i._id.toString() === itemA._id.toString());
        assert.notEqual(a.billAdjustment?.voided, true, 'a refused refund must not void the item either');
      } finally { server.close(); }
    });

    it('a cashier CAN void + refund once the restaurant grants it via settings.refundApproval.allowedRoles', async () => {
      const { restaurant, order, itemA } = await seed({ settled: true });
      await Restaurant.updateOne(
        { _id: restaurant._id },
        { $set: { 'settings.refundApproval.allowedRoles': ['owner', 'manager', 'cashier'] } }
      );
      const server = app.listen(0);
      try {
        const r = await jsonPost(
          server,
          `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/cancel`,
          { password: CASHIER_PASSWORD, refund: true },
          { 'X-User-Role': 'cashier' }
        );
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const updated = await Order.findById(order._id).lean();
        const a = updated.items.find((i) => i._id.toString() === itemA._id.toString());
        assert.equal(a.billAdjustment.refund.amount, PRICE_A);
      } finally { server.close(); }
    });

    it('refund:true on an UNSETTLED order is a no-op flag — ordinary void, no password needed, no refund recorded', async () => {
      const { restaurant, order, itemA } = await seed({ settled: false });
      const server = app.listen(0);
      try {
        const r = await jsonPost(
          server,
          `/test/${restaurant._id}/orders/${order._id}/items/${itemA._id}/cancel`,
          { reason: 'cancelled', refund: true },
          { 'X-User-Role': 'cashier' }
        );
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const updated = await Order.findById(order._id).lean();
        const a = updated.items.find((i) => i._id.toString() === itemA._id.toString());
        assert.equal(a.billAdjustment.voided, true);
        assert.equal(a.billAdjustment.refund, undefined, 'nothing was ever collected — refund must not be recorded');
      } finally { server.close(); }
    });
  });
});
