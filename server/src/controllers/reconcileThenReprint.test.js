/**
 * End-to-end: edit an order (add/remove items via reconcile), then reprint it,
 * and check the two agree — the printed slip must show exactly what the order
 * was actually reconciled to, on a real GST rate, not a stubbed one.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('reconcile then reprint — the numbers must agree', () => {
  let mongod, app, Restaurant, MenuItem, Order, Table, TableSession, escPosOrderBody, isItemVoided;
  let r, chai, samosa, jalebi;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    await Order.init();
    ({ escPosOrderBody } = await import('../services/printer.service.js'));
    ({ isItemVoided } = await import('../services/sessionBill.service.js'));
    const { reconcileOrderController } = await import('./order.controller.js');
    app = express();
    app.use(express.json());
    const asRole = (role) => (req, _res, next) => {
      req.user = { id: new mongoose.Types.ObjectId().toString(), role, restaurantId: req.params.restaurantId };
      req.app.set('io', null);
      next();
    };
    app.post('/o/:restaurantId/orders/:orderId/reconcile', asRole('manager'), reconcileOrderController);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    for (const c of Object.values(mongoose.connection.collections)) await c.deleteMany({});
    r = await Restaurant.create({
      name: 'GST House', slug: 'gh-' + Date.now(),
      owner: { name: 'O', email: `o${Math.random()}@x.c`, phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true }, settings: { gstRatePercent: 5, paperWidth: 80, printerType: 'agent' },
    });
    chai = await MenuItem.create({ restaurantId: r._id, name: 'Chai', price: 50, category: 'B', isAvailable: true });
    samosa = await MenuItem.create({ restaurantId: r._id, name: 'Samosa', price: 20, category: 'S', isAvailable: true });
    jalebi = await MenuItem.create({ restaurantId: r._id, name: 'Jalebi', price: 70, category: 'D', isAvailable: true });
  });

  test('add + remove on one order: reprint shows exactly the edited lines and the recomputed total', async () => {
    const { default: supertest } = await import('supertest');
    const table = await Table.create({ restaurantId: r._id, tableNumber: 7, qrToken: 'tok1', isActive: true });
    const o = await Order.create({
      restaurantId: r._id, orderType: 'dine_in', tableType: 'dine_in', tableId: table._id, tableNumber: 7,
      status: 'served', orderNumber: 'ORD-1',
      items: [
        { menuItemId: chai._id, name: 'Chai', price: 50, quantity: 2 },   // will be removed
        { menuItemId: samosa._id, name: 'Samosa', price: 20, quantity: 1 }, // qty bumped to 3
      ],
      subtotal: 120, total: 126,
    });

    const res = await supertest(app).post(`/o/${r._id}/orders/${o._id}/reconcile`).send({
      items: [
        { _id: o.items[1]._id.toString(), menuItemId: samosa._id.toString(), quantity: 3 },
        { menuItemId: jalebi._id.toString(), quantity: 1 },
        // chai's line is simply absent from the payload -> removed (soft void)
      ],
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));

    // 3 samosa @20 = 60, 1 jalebi @70 = 70, chai voided (0) -> subtotal 130.
    // CGST 3.25 + SGST 3.25 = 136.50, which the engine rounds to the nearest
    // rupee (+0.50) -> 137. Same round-off rule as every bill printed this
    // session — this is the literal ORD-0159-shaped case from the first
    // screenshot of this conversation: 130 subtotal, +0.50 round off, 137 total.
    const expectedSubtotal = 130;
    const expectedTotal = 137;
    assert.equal(res.body.order.subtotal, expectedSubtotal, 'API response subtotal');
    assert.equal(res.body.order.total, expectedTotal, 'API response total');

    // What is actually stored — this is what every OTHER screen (Orders list,
    // settle, reprint) reads from.
    const saved = await Order.findById(o._id).lean();
    assert.equal(saved.subtotal, expectedSubtotal, 'saved order.subtotal');
    assert.equal(saved.total, expectedTotal, 'saved order.total');
    assert.equal(saved.items.filter((it) => !isItemVoided(it)).length, 2, 'exactly 2 live lines');
    assert.equal(saved.items.some((it) => it.name === 'Chai' && isItemVoided(it)), true, 'Chai is soft-voided, not deleted');

    // Now REPRINT that saved order and check the slip matches to the rupee.
    const restaurantForPrint = { ...r.toObject(), settings: r.settings };
    const raw = escPosOrderBody(saved, restaurantForPrint, {}).toString('latin1');
    assert.match(raw, /Samosa/);
    assert.match(raw, /Jalebi/);
    assert.doesNotMatch(raw, /Chai/, 'a voided line must not appear on the reprinted bill');
    assert.match(raw, /Sub Total Rs\.130\.00/);
    assert.match(raw, /Round off\s+Rs\.0\.50/);
    assert.match(raw, /GRAND TOTAL\s+Rs\.137\.00/);
  });

  test('a multi-round table: editing round 1 changes the printed session total, round 2 untouched', async () => {
    const { default: supertest } = await import('supertest');
    const table = await Table.create({ restaurantId: r._id, tableNumber: 9, qrToken: 'tok2', isActive: true });
    const session = await TableSession.create({ restaurantId: r._id, tableId: table._id, startedAt: new Date() });
    const round1 = await Order.create({
      restaurantId: r._id, orderType: 'dine_in', tableType: 'dine_in', tableId: table._id, tableNumber: 9,
      sessionId: session._id, status: 'served', orderNumber: 'ORD-2',
      items: [{ menuItemId: chai._id, name: 'Chai', price: 50, quantity: 2 }],
      subtotal: 100, total: 105,
    });
    const round2 = await Order.create({
      restaurantId: r._id, orderType: 'dine_in', tableType: 'dine_in', tableId: table._id, tableNumber: 9,
      sessionId: session._id, status: 'served', orderNumber: 'ORD-2-2',
      items: [{ menuItemId: samosa._id, name: 'Samosa', price: 20, quantity: 1 }],
      subtotal: 20, total: 21,
    });

    // Add a jalebi to round 1 only.
    const res = await supertest(app).post(`/o/${r._id}/orders/${round1._id}/reconcile`).send({
      items: [
        { _id: round1.items[0]._id.toString(), menuItemId: chai._id.toString(), quantity: 2 },
        { menuItemId: jalebi._id.toString(), quantity: 1 },
      ],
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    // round 1: 2 chai (100) + 1 jalebi (70) = 170, GST 5% (4.25+4.25) = 178.50,
    // rounded to the nearest rupee -> 179.
    assert.equal(res.body.order.subtotal, 170);
    assert.equal(res.body.order.total, 179);

    const freshRound1 = await Order.findById(round1._id).lean();
    const freshRound2 = await Order.findById(round2._id).lean();
    // round 2 must be completely untouched by editing round 1.
    assert.equal(freshRound2.subtotal, 20);
    assert.equal(freshRound2.total, 21);

    // Reprint the WHOLE session (what the Print button does for a dine-in table)
    // and confirm it reflects round 1's edit plus round 2 unchanged: subtotal
    // 170 + 20 = 190, GST 5% (4.75+4.75) = 199.50, rounded to 200 — NOT the sum
    // of each round's own already-rounded total (137+21=158, wrong) or the two
    // rounds' pre-round totals added together. The session is billed as ONE
    // taxable amount, exactly as settle does it.
    const restaurantForPrint = { ...r.toObject(), settings: r.settings };
    const raw = escPosOrderBody(freshRound1, restaurantForPrint, { sessionOrders: [freshRound1, freshRound2] }).toString('latin1');
    assert.match(raw, /Jalebi/);
    assert.match(raw, /Samosa/);
    assert.match(raw, /Sub Total Rs\.190\.00/);
    assert.match(raw, /GRAND TOTAL\s+Rs\.200\.00/);
  });
});
