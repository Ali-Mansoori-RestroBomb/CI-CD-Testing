/**
 * Orders page "Today" list must follow a bill's CURRENT token, not when it was
 * punched — the same question the token-rollover cron answers when it renumbers
 * a still-open table into the new business day (runTokenRolloverSweep,
 * cron.service.js). Before this, a table renumbered at midnight showed its
 * fresh #1 token but stayed listed under yesterday: the number said "new day",
 * the list said "old day". See 2026-08-30-open-table-token-rollover-design.md.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('listOrders — day-membership follows tokenMintedAt, not createdAt', () => {
  let mongoServer, app, server, Restaurant, Order;
  let rid;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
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

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Order.deleteMany({})]);
    const r = await Restaurant.create({
      name: 'T', segment: 'restro',
      owner: { name: 'O', email: `o${Math.random()}@x.c`, phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
    });
    rid = r._id.toString();
  });

  // Default settings ⇒ tz Asia/Kolkata, businessDayStart offset 0, real IST midnight.
  const yesterdayNoon = new Date('2026-08-29T06:30:00.000Z'); // noon IST, Aug 29
  const todayJustAfterMidnight = new Date('2026-08-30T00:05:00.000Z'); // 05:35 IST, Aug 30 — when the rollover cron would have swept

  test('a table punched yesterday and rolled over shows up under TODAY, not yesterday', async () => {
    const sessionId = new mongoose.Types.ObjectId();
    await Order.create({
      restaurantId: rid, sessionId, orderNumber: 'ORD-0047', orderType: 'dine_in',
      tableType: 'dine_in', tableNumber: 5, status: 'served',
      items: [{ name: 'X', price: 100, quantity: 1 }], subtotal: 100, total: 100,
      tokenNumber: 1, tokenMintedAt: todayJustAfterMidnight, // rollover cron already swept it
      createdAt: yesterdayNoon, // but it was actually punched yesterday
    });

    const today = await get('groupBySession=1&startDate=2026-08-30&endDate=2026-08-30&limit=25&skip=0');
    assert.equal(today.total, 1, 'the rolled-over bill counts as a TODAY bill');
    assert.equal(today.orders.length, 1);
    assert.equal(today.orders[0].tokenNumber, 1);

    const yesterday = await get('groupBySession=1&startDate=2026-08-29&endDate=2026-08-29&limit=25&skip=0');
    assert.equal(yesterday.total, 0, 'it no longer counts as a YESTERDAY bill — its token says otherwise');
  });

  test('a rolled-over bill that then gets a NEW round today keeps every round together under today', async () => {
    const sessionId = new mongoose.Types.ObjectId();
    // Round 1: punched yesterday, then rolled over (tokenMintedAt bumped to today by the cron).
    await Order.create({
      restaurantId: rid, sessionId, orderNumber: 'ORD-0001', orderType: 'dine_in',
      tableType: 'dine_in', tableNumber: 5, status: 'served',
      items: [{ name: 'X', price: 100, quantity: 1 }], subtotal: 100, total: 100,
      tokenNumber: 1, tokenMintedAt: todayJustAfterMidnight, createdAt: yesterdayNoon,
    });
    // Round 2: a fresh punch today, going through reserveRoundNumbering — it inherits
    // the session's (already-rolled) tokenMintedAt, per checkNumber.service.js.
    await Order.create({
      restaurantId: rid, sessionId, orderNumber: 'ORD-0001-2', orderType: 'dine_in',
      tableType: 'dine_in', tableNumber: 5, status: 'served',
      items: [{ name: 'Y', price: 50, quantity: 1 }], subtotal: 50, total: 50,
      tokenNumber: 1, tokenMintedAt: todayJustAfterMidnight, createdAt: todayJustAfterMidnight,
    });

    const today = await get('groupBySession=1&startDate=2026-08-30&endDate=2026-08-30&limit=25&skip=0');
    assert.equal(today.total, 1, 'still one bill');
    assert.equal(today.orders.length, 2, 'both rounds come back together');
  });

  test('a rolled-over counter/Flash-POS tab (no session) also moves to TODAY', async () => {
    await Order.create({
      restaurantId: rid, orderNumber: 'ORD-0009', orderType: 'counter', status: 'served',
      items: [{ name: 'Tea', price: 20, quantity: 1 }], subtotal: 20, total: 20,
      tokenNumber: 2, tokenMintedAt: todayJustAfterMidnight, createdAt: yesterdayNoon,
    });
    const today = await get('groupBySession=1&startDate=2026-08-30&endDate=2026-08-30&limit=25&skip=0');
    assert.equal(today.total, 1);
    assert.equal(today.orders[0].tokenNumber, 2);
    const yesterday = await get('groupBySession=1&startDate=2026-08-29&endDate=2026-08-29&limit=25&skip=0');
    assert.equal(yesterday.total, 0);
  });

  test('a genuinely legacy bill (no tokenMintedAt at all) still falls back to when it was punched', async () => {
    const mintedAtField = null;
    await Order.create({
      restaurantId: rid, orderNumber: 'ORD-OLD', orderType: 'counter', status: 'served',
      items: [{ name: 'Tea', price: 20, quantity: 1 }], subtotal: 20, total: 20,
      tokenNumber: 99, tokenMintedAt: mintedAtField, createdAt: yesterdayNoon,
    });
    const yesterday = await get('groupBySession=1&startDate=2026-08-29&endDate=2026-08-29&limit=25&skip=0');
    assert.equal(yesterday.total, 1, 'falls back to createdAt since there is no token-based day');
    const today = await get('groupBySession=1&startDate=2026-08-30&endDate=2026-08-30&limit=25&skip=0');
    assert.equal(today.total, 0);
  });

  test('a normal same-day table (no rollover involved) is unaffected', async () => {
    const sessionId = new mongoose.Types.ObjectId();
    await Order.create({
      restaurantId: rid, sessionId, orderNumber: 'ORD-0050', orderType: 'dine_in',
      tableType: 'dine_in', tableNumber: 6, status: 'served',
      items: [{ name: 'X', price: 100, quantity: 1 }], subtotal: 100, total: 100,
      tokenNumber: 50, tokenMintedAt: todayJustAfterMidnight, createdAt: todayJustAfterMidnight,
    });
    const today = await get('groupBySession=1&startDate=2026-08-30&endDate=2026-08-30&limit=25&skip=0');
    assert.equal(today.total, 1);
    assert.equal(today.orders[0].tokenNumber, 50);
  });

  test('search still narrows a grouped, date-filtered page (candidate pass keeps the $or from search)', async () => {
    const sessionId = new mongoose.Types.ObjectId();
    await Order.create({
      restaurantId: rid, sessionId, orderNumber: 'ORD-0060', orderType: 'dine_in',
      tableType: 'dine_in', tableNumber: 7, status: 'served', customerName: 'Rahul',
      items: [{ name: 'X', price: 100, quantity: 1 }], subtotal: 100, total: 100,
      tokenNumber: 60, tokenMintedAt: todayJustAfterMidnight, createdAt: todayJustAfterMidnight,
    });
    await Order.create({
      restaurantId: rid, orderNumber: 'ORD-0061', orderType: 'counter', status: 'served', customerName: 'Priya',
      items: [{ name: 'Y', price: 50, quantity: 1 }], subtotal: 50, total: 50,
      tokenNumber: 61, tokenMintedAt: todayJustAfterMidnight, createdAt: todayJustAfterMidnight,
    });
    const matched = await get('groupBySession=1&search=Rahul&startDate=2026-08-30&endDate=2026-08-30&limit=25&skip=0');
    assert.equal(matched.total, 1, 'only Rahul\'s bill matches — the search filter must survive the candidate pass');
    assert.equal(matched.orders[0].customerName, 'Rahul');
  });
});
