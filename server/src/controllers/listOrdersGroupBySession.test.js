/**
 * Orders list must page by BILL, not by order row.
 *
 * Jalaram ran 201 orders across 86 sessions in one day, one table taking 9
 * rounds. Because the round-merge is client-side and `skip`/`limit` applied to
 * raw rows, only rounds landing on the same page of 25 could ever join — so the
 * page showed 199 lone rounds, every bill looked split, and the order numbers
 * looked scrambled.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('listOrders — groupBySession pages bills, not rounds', () => {
  let mongoServer, app, server, Restaurant, Table, Order, TableSession;
  let rid;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    Order = (await import('../models/Order.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    const { listOrders } = await import('./order.controller.js');
    await Order.init();
    app = express();
    app.use(express.json());
    app.get('/test/:restaurantId/orders', (req, _res, next) => {
      req.user = { id: 'u', role: 'owner', restaurantId: req.params.restaurantId };
      next();
    }, listOrders);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
  });

  after(async () => { server?.close(); await mongoose.disconnect(); await mongoServer.stop(); });

  const get = async (qs) => {
    const res = await fetch(`http://localhost:${server.address().port}/test/${rid}/orders?${qs}`);
    return res.json();
  };

  /** One session, `rounds` orders — the ORD-0076..-9 shape from the real day. */
  async function seedSession(tableNumber, rounds, startMinute) {
    const sessionId = new mongoose.Types.ObjectId();
    for (let i = 0; i < rounds; i++) {
      await Order.create({
        restaurantId: rid,
        sessionId,
        orderNumber: `ORD-${String(tableNumber).padStart(4, '0')}${i ? `-${i + 1}` : ''}`,
        orderType: 'dine_in',
        tableType: 'dine_in',
        tableNumber,
        status: 'served',
        items: [{ name: 'Fulka Roti Ghee', price: 24, quantity: 1 }],
        subtotal: 24,
        total: 25,
        createdAt: new Date(Date.UTC(2026, 7, 22, 12, startMinute + i)),
      });
    }
    return sessionId;
  }

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({}), Table.deleteMany({}), TableSession.deleteMany({})]);
    const r = await Restaurant.create({
      name: 'T', segment: 'restro',
      owner: { name: 'O', email: `o${Math.random()}@x.c`, phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
    });
    rid = r._id.toString();
  });

  test('a 9-round table is ONE bill, and every round comes back with it', async () => {
    await seedSession(9, 9, 0);
    const { orders, total } = await get('groupBySession=1&limit=25&skip=0');
    assert.equal(total, 1, 'total counts bills, not rounds');
    assert.equal(orders.length, 9, 'all 9 rounds returned so the client can merge them');
    assert.equal(new Set(orders.map((o) => String(o.sessionId))).size, 1);
  });

  test('rounds are NOT split across pages — the bug being fixed', async () => {
    // 30 sessions of 2 rounds = 60 rows. Ungrouped, page 1 would hold 25 rows and
    // cut session 13 in half; grouped, it must hold 25 whole bills.
    for (let t = 1; t <= 30; t++) await seedSession(t, 2, t * 2);
    const { orders, total } = await get('groupBySession=1&limit=25&skip=0');
    assert.equal(total, 30, '30 bills, not 60 rounds');
    const bySession = new Map();
    for (const o of orders) {
      const k = String(o.sessionId);
      bySession.set(k, (bySession.get(k) || 0) + 1);
    }
    assert.equal(bySession.size, 25, 'exactly 25 bills on the page');
    for (const [k, n] of bySession) assert.equal(n, 2, `session ${k} came back whole`);
  });

  test('page 2 continues cleanly with no bill dropped or repeated', async () => {
    for (let t = 1; t <= 30; t++) await seedSession(t, 2, t * 2);
    const p1 = await get('groupBySession=1&limit=25&skip=0');
    const p2 = await get('groupBySession=1&limit=25&skip=25');
    const s1 = new Set(p1.orders.map((o) => String(o.sessionId)));
    const s2 = new Set(p2.orders.map((o) => String(o.sessionId)));
    assert.equal(s1.size, 25);
    assert.equal(s2.size, 5, 'the remaining 5 bills');
    assert.equal([...s1].filter((k) => s2.has(k)).length, 0, 'no bill on both pages');
    assert.equal(s1.size + s2.size, 30, 'every bill appears exactly once');
  });

  test('counter orders stay their own bills — never merged with each other', async () => {
    for (let i = 0; i < 4; i++) {
      await Order.create({
        restaurantId: rid, orderNumber: `C-${i}`, orderType: 'counter',
        status: 'served', items: [{ name: 'Tea', price: 20, quantity: 1 }],
        subtotal: 20, total: 21, createdAt: new Date(Date.UTC(2026, 7, 22, 13, i)),
      });
    }
    const { orders, total } = await get('groupBySession=1&limit=25&skip=0');
    assert.equal(total, 4, 'four separate counter bills');
    assert.equal(orders.length, 4);
  });

  test('a filter still narrows the ROUNDS, not just the bills', async () => {
    const sessionId = new mongoose.Types.ObjectId();
    for (const [i, status] of ['served', 'served', 'received'].entries()) {
      await Order.create({
        restaurantId: rid, sessionId, orderNumber: `ORD-1${i ? `-${i + 1}` : ''}`,
        orderType: 'dine_in', tableType: 'dine_in', tableNumber: 1, status,
        items: [{ name: 'X', price: 10, quantity: 1 }], subtotal: 10, total: 10,
        createdAt: new Date(Date.UTC(2026, 7, 22, 14, i)),
      });
    }
    const { orders, total } = await get('groupBySession=1&status=received&limit=25&skip=0');
    assert.equal(total, 1, 'one bill matches');
    assert.equal(orders.length, 1, 'only the matching round comes back');
    assert.equal(orders[0].status, 'received');
  });

  test('without the flag, behaviour is exactly as before — raw rows, raw count', async () => {
    await seedSession(9, 9, 0);
    const { orders, total } = await get('limit=5&skip=0');
    assert.equal(total, 9, 'counts rounds, unchanged');
    assert.equal(orders.length, 5, 'limit applies to rows, unchanged');
  });

  test('the kitchen view is never grouped, even if asked', async () => {
    await seedSession(9, 3, 0);
    const { orders, total } = await get('groupBySession=1&view=kitchen&limit=25&skip=0');
    // KDS needs one ticket per round.
    assert.equal(total, 3);
    assert.equal(orders.length, 3);
  });

  describe('a bill straddling the business-day boundary stays one bill on the day it opened', () => {
    // Live bug on Jalaram: a table seated at 23:30 IST added a round at 00:10 IST.
    // Filtering "today" by each round's own createdAt tore the late round off into
    // its own orphaned, unlabeled row — while the table's bill (and its earlier
    // round) correctly stayed on Yesterday. Default settings ⇒ tz Asia/Kolkata,
    // businessDayStart offset 0, so the boundary is real IST midnight.
    async function seedStraddlingSession() {
      const sessionId = new mongoose.Types.ObjectId();
      // Both rounds share the same tokenMintedAt (round 2 inherits it via
      // checkNumber.service.js's reserveRoundNumbering) — no rollover swept this
      // table between the two punches, exactly as in the live incident. Setting
      // tokenNumber explicitly is what stops the pre-save hook auto-minting
      // tokenMintedAt to "now" (real test-run time) instead of this scenario's time.
      const mintedAt = new Date('2026-08-27T18:00:00.000Z');
      await Order.create({
        restaurantId: rid, sessionId, orderNumber: 'ORD-0611', orderType: 'dine_in',
        tableType: 'dine_in', tableNumber: 48, status: 'served',
        items: [{ name: 'Fulka Roti Ghee', price: 24, quantity: 2 }],
        subtotal: 48, total: 50, tokenNumber: 611, tokenMintedAt: mintedAt,
        createdAt: mintedAt, // 23:30 IST, before midnight
      });
      await Order.create({
        restaurantId: rid, sessionId, orderNumber: 'ORD-0611-2', orderType: 'dine_in',
        tableType: 'dine_in', tableNumber: 48, status: 'served',
        items: [{ name: 'Fulka Roti Ghee', price: 24, quantity: 1 }],
        subtotal: 24, total: 25, tokenNumber: 611, tokenMintedAt: mintedAt,
        createdAt: new Date('2026-08-27T18:40:00.000Z'), // 00:10 IST next day, after midnight
      });
      return sessionId;
    }

    test('querying the NEW day does not show the round that merely landed in it', async () => {
      await seedStraddlingSession();
      const { orders, total } = await get('groupBySession=1&startDate=2026-08-28&endDate=2026-08-28&limit=25&skip=0');
      assert.equal(total, 0, 'the bill opened the day before, so it is not a "today" bill');
      assert.equal(orders.length, 0);
    });

    test('querying the day it opened returns the WHOLE bill, including the round after midnight', async () => {
      await seedStraddlingSession();
      const { orders, total } = await get('groupBySession=1&startDate=2026-08-27&endDate=2026-08-27&limit=25&skip=0');
      assert.equal(total, 1, 'one bill');
      assert.equal(orders.length, 2, 'both rounds come back, including the one dated the next calendar day');
      assert.equal(new Set(orders.map((o) => o.orderNumber)).size, 2);
    });
  });
});
