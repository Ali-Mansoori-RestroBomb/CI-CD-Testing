/**
 * runTokenRolloverSweep (cron.service.js) — renumbers a still-open bill into the
 * new business day's token sequence the moment the boundary rolls over, for
 * both shapes of "still open": dine-in TableSessions and standalone counter /
 * Flash-POS Order tabs. See 2026-08-30-open-table-token-rollover-design.md.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function recordingIo() {
  const emits = [];
  const sink = (room, ns) => ({
    emit(event, payload) { emits.push({ ns, room, event, payload }); },
  });
  return {
    emits,
    to(room) { return sink(room, null); },
    of(ns) { return { to(room) { return sink(room, ns); } }; },
    emitted(event) { return emits.filter((e) => e.event === event); },
  };
}

describe('runTokenRolloverSweep', () => {
  let mongoServer, Restaurant, Table, TableSession, Order, runTokenRolloverSweep;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    Order = (await import('../models/Order.js')).default;
    ({ runTokenRolloverSweep } = await import('./cron.service.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  let restaurant, table;
  // Business day is 00:00 IST (UTC+5:30, no businessDayStart override). "Yesterday"
  // is any instant before today's 18:30-UTC-previous-day boundary.
  const yesterday = new Date(Date.now() - 24 * 3600e3);

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Table.deleteMany({}), TableSession.deleteMany({}), Order.deleteMany({}),
    ]);
    restaurant = await Restaurant.create({
      name: 'Rollover Cafe', slug: 'rollover-' + Date.now() + Math.random().toString(36).slice(2, 6),
      orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
      settings: { timezone: 'Asia/Kolkata' },
    });
    table = await Table.create({ restaurantId: restaurant._id, tableNumber: 5, qrToken: `t-${Date.now()}` });
  });

  test('a dine-in table open since yesterday gets a fresh today token, cascaded to every live round', async () => {
    const session = await TableSession.create({
      restaurantId: restaurant._id, tableId: table._id, endedAt: null,
      tokenNumber: 47, tokenMintedAt: yesterday, checkNumber: 'ORD-0047', roundCount: 2,
    });
    const live1 = await Order.create({
      restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', tableType: 'dine_in', orderNumber: 'ORD-0047', status: 'served',
      tokenNumber: 47, tokenMintedAt: yesterday, items: [{ name: 'A', quantity: 1, price: 100 }], total: 100,
    });
    const live2 = await Order.create({
      restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', tableType: 'dine_in', orderNumber: 'ORD-0047-2', status: 'served',
      tokenNumber: 47, tokenMintedAt: yesterday, items: [{ name: 'B', quantity: 1, price: 50 }], total: 50,
    });
    const cancelled = await Order.create({
      restaurantId: restaurant._id, tableId: table._id, sessionId: session._id,
      orderType: 'dine_in', tableType: 'dine_in', orderNumber: 'ORD-0047-3', status: 'cancelled',
      tokenNumber: 47, tokenMintedAt: yesterday, items: [], total: 0,
    });

    const io = recordingIo();
    await runTokenRolloverSweep(io);

    const freshSession = await TableSession.findById(session._id).lean();
    assert.notEqual(freshSession.tokenNumber, 47, 'session got a new token');
    assert.ok(freshSession.tokenMintedAt > yesterday, 'tokenMintedAt refreshed');

    const freshLive1 = await Order.findById(live1._id).lean();
    const freshLive2 = await Order.findById(live2._id).lean();
    assert.equal(freshLive1.tokenNumber, freshSession.tokenNumber, 'live round 1 matches the new session token');
    assert.equal(freshLive2.tokenNumber, freshSession.tokenNumber, 'live round 2 matches the new session token');

    const freshCancelled = await Order.findById(cancelled._id).lean();
    assert.equal(freshCancelled.tokenNumber, 47, 'a cancelled round is left alone');

    // emitToBoards fans one order:updated out to both the restaurant room and the
    // kds room (order:updated is a board event), plus a third to the /customer
    // room — 3 emits per live round, none for the cancelled one.
    const updates = io.emitted('order:updated');
    assert.equal(updates.length, 6, 'two live rounds × 3 rooms each, none for the cancelled round');
    const touchedOrderIds = new Set(updates.map((u) => String(u.payload._id)));
    assert.deepEqual([...touchedOrderIds].sort(), [String(live1._id), String(live2._id)].sort());
  });

  test('an already-closed session is left alone', async () => {
    const session = await TableSession.create({
      restaurantId: restaurant._id, tableId: table._id, endedAt: yesterday,
      tokenNumber: 47, tokenMintedAt: yesterday,
    });
    await runTokenRolloverSweep(recordingIo());
    const fresh = await TableSession.findById(session._id).lean();
    assert.equal(fresh.tokenNumber, 47, 'a settled/closed session never gets swept');
  });

  test('a session already renumbered today is a no-op on the next tick', async () => {
    const session = await TableSession.create({
      restaurantId: restaurant._id, tableId: table._id, endedAt: null,
      tokenNumber: 47, tokenMintedAt: yesterday,
    });
    await runTokenRolloverSweep(recordingIo());
    const afterFirst = await TableSession.findById(session._id).lean();
    assert.notEqual(afterFirst.tokenNumber, 47);

    await runTokenRolloverSweep(recordingIo());
    const afterSecond = await TableSession.findById(session._id).lean();
    assert.equal(afterSecond.tokenNumber, afterFirst.tokenNumber, 'already current — second tick does not re-mint');
  });

  test('a counter/Flash-POS tab (no TableSession) gets its own fresh token', async () => {
    const counterTable = await Table.create({
      restaurantId: restaurant._id, tableType: 'counter', tableNumber: 0, label: 'Counter Pickup', qrToken: `c-${Date.now()}`,
    });
    const tab = await Order.create({
      restaurantId: restaurant._id, tableId: counterTable._id, orderType: 'counter',
      orderNumber: 'ORD-0009', status: 'preparing', tokenNumber: 9, tokenMintedAt: yesterday,
      payment: { status: 'pending' }, items: [{ name: 'X', quantity: 1, price: 80 }], total: 80,
    });

    const io = recordingIo();
    await runTokenRolloverSweep(io);

    const fresh = await Order.findById(tab._id).lean();
    assert.notEqual(fresh.tokenNumber, 9, 'the open counter tab gets a fresh today token');
    assert.ok(fresh.tokenMintedAt > yesterday);
    // emitToBoards fans one order:updated out to 2 rooms, plus a third to /customer.
    assert.equal(io.emitted('order:updated').length, 3);
  });

  test('a paid (settled) counter tab is left alone', async () => {
    const counterTable = await Table.create({
      restaurantId: restaurant._id, tableType: 'counter', tableNumber: 0, label: 'Counter Pickup', qrToken: `c2-${Date.now()}`,
    });
    const tab = await Order.create({
      restaurantId: restaurant._id, tableId: counterTable._id, orderType: 'counter',
      orderNumber: 'ORD-0010', status: 'served', tokenNumber: 10, tokenMintedAt: yesterday,
      payment: { status: 'paid', paidAt: yesterday }, items: [], total: 80,
    });
    await runTokenRolloverSweep(recordingIo());
    const fresh = await Order.findById(tab._id).lean();
    assert.equal(fresh.tokenNumber, 10, 'already settled — not "still open", never swept');
  });

  // Benne Podi Ahmedabad, 4 Oct: 39 kiosk orders the KDS had marked served but
  // nobody had settled took #1-#39 of the new day, so it opened at #40.
  test('a SERVED but unpaid kiosk / customer-QR order is a finished sale, not a running tab — left on its own day', async () => {
    const counterTable = await Table.create({
      restaurantId: restaurant._id, tableType: 'counter', tableNumber: 0, label: 'Counter Pickup', qrToken: `ck-${Date.now()}`,
    });
    const mk = (n, intake, status) => Order.create({
      restaurantId: restaurant._id, tableId: counterTable._id, orderType: 'counter', intake,
      orderNumber: `ORD-00${n}`, status, tokenNumber: n, tokenMintedAt: yesterday,
      payment: { status: 'pending' }, items: [{ name: 'Dose', quantity: 1, price: 150 }], total: 150,
    });
    const kioskServed = await mk(21, 'kiosk', 'served');
    const qrServed = await mk(22, 'self_qr', 'served');
    const kioskCooking = await mk(23, 'kiosk', 'preparing');
    const posTabServed = await mk(24, 'pos', 'served');

    await runTokenRolloverSweep(recordingIo());

    const get = async (o) => Order.findById(o._id).lean();
    assert.equal((await get(kioskServed)).tokenNumber, 21, 'served kiosk order keeps its number');
    assert.equal(String((await get(kioskServed)).tokenMintedAt), String(yesterday), '...and its day');
    assert.equal((await get(qrServed)).tokenNumber, 22, 'served self-order QR order keeps its number');
    assert.notEqual((await get(kioskCooking)).tokenNumber, 23, 'a kiosk order the kitchen never finished still rolls over');
    assert.notEqual((await get(posTabServed)).tokenNumber, 24, 'a staff POS (Flash) tab still rolls over — it may still be running');
  });

  test('a table already on today\'s token (no rollover due) is untouched', async () => {
    const now = new Date();
    const session = await TableSession.create({
      restaurantId: restaurant._id, tableId: table._id, endedAt: null,
      tokenNumber: 3, tokenMintedAt: now,
    });
    const io = recordingIo();
    await runTokenRolloverSweep(io);
    const fresh = await TableSession.findById(session._id).lean();
    assert.equal(fresh.tokenNumber, 3);
    assert.equal(io.emitted('order:updated').length, 0);
  });

  // Regression: live incident on Jalaram, 2026-08-30. tokenMintedAt is a brand
  // new field — every session/order that existed before this feature shipped
  // has it as null, including ones punched THIS MORNING, well after midnight.
  // The first sweep after deploy treated null as "definitely from before
  // today" and mass-renumbered every open table regardless of when it was
  // actually punched — burning several of today's token numbers (a gap from
  // #28 straight to #31-#33) on tables that already had a correct number.
  test('a table punched TODAY with no tokenMintedAt yet (pre-migration data) is NOT renumbered', async () => {
    const today = new Date();
    const session = await TableSession.create({
      restaurantId: restaurant._id, tableId: table._id, endedAt: null,
      tokenNumber: 29, tokenMintedAt: null, startedAt: today,
    });
    const io = recordingIo();
    await runTokenRolloverSweep(io);
    const fresh = await TableSession.findById(session._id).lean();
    assert.equal(fresh.tokenNumber, 29, 'already correctly numbered for today — a null tokenMintedAt must not force a renumber');
    assert.equal(io.emitted('order:updated').length, 0);
  });

  test('a table opened YESTERDAY with no tokenMintedAt yet (genuine pre-migration carryover) still gets backfilled', async () => {
    const session = await TableSession.create({
      restaurantId: restaurant._id, tableId: table._id, endedAt: null,
      tokenNumber: 47, tokenMintedAt: null, startedAt: yesterday,
    });
    await runTokenRolloverSweep(recordingIo());
    const fresh = await TableSession.findById(session._id).lean();
    assert.notEqual(fresh.tokenNumber, 47, 'genuinely carried over from yesterday — still needs the fresh token');
    assert.ok(fresh.tokenMintedAt, 'tokenMintedAt is now backfilled, so future ticks leave it alone');
  });

  // The owner's exact question, pinned: "if there are 5 tables running when it
  // hits 12:00 AM, they all shift to the new day and get renumbered from #1".
  test('5 tables still running at midnight all move to the new day, renumbered #1-#5', async () => {
    const sessions = [];
    for (let i = 0; i < 5; i++) {
      const t = await Table.create({ restaurantId: restaurant._id, tableNumber: 10 + i, qrToken: `m-${i}-${Date.now()}` });
      const s = await TableSession.create({
        restaurantId: restaurant._id, tableId: t._id, endedAt: null,
        tokenNumber: 201 + i, tokenMintedAt: yesterday, checkNumber: `ORD-0${201 + i}`, roundCount: 2,
      });
      // Two rounds each — the whole bill must move, not just its first round.
      for (let rnd = 1; rnd <= 2; rnd++) {
        await Order.create({
          restaurantId: restaurant._id, tableId: t._id, sessionId: s._id,
          orderType: 'dine_in', tableType: 'dine_in', status: 'served',
          orderNumber: `ORD-0${201 + i}${rnd > 1 ? `-${rnd}` : ''}`,
          tokenNumber: 201 + i, tokenMintedAt: yesterday,
          items: [{ name: 'X', quantity: 1, price: 100 }], total: 100,
        });
      }
      sessions.push(s);
    }

    await runTokenRolloverSweep(recordingIo());

    const fresh = await TableSession.find({ _id: { $in: sessions.map((s) => s._id) } }).lean();
    const newTokens = fresh.map((s) => s.tokenNumber).sort((a, b) => a - b);
    assert.deepEqual(newTokens, [1, 2, 3, 4, 5], 'the new business day starts its sequence over at #1');

    for (const s of fresh) {
      assert.ok(s.tokenMintedAt > yesterday, 'session now belongs to the new day');
      const rounds = await Order.find({ sessionId: s._id }).lean();
      assert.equal(rounds.length, 2);
      for (const o of rounds) {
        assert.equal(o.tokenNumber, s.tokenNumber, 'every round carries the bill\'s new number');
        assert.equal(
          o.tokenMintedAt.getTime(), s.tokenMintedAt.getTime(),
          'every round agrees with its bill on the day — so revenue cannot split across two days',
        );
      }
    }

    // A walk-in seated after midnight continues the SAME sequence, not a parallel one.
    const walkIn = await Order.create({
      restaurantId: restaurant._id, tableId: table._id, orderType: 'counter',
      orderNumber: 'ORD-9001', status: 'received',
      items: [{ name: 'Tea', quantity: 1, price: 20 }], total: 20,
    });
    assert.equal(walkIn.tokenNumber, 6, 'the next new customer gets #6, sharing the day\'s counter');
  });

  /**
   * Live on Jalaram, 2026-08-31: four tables carried over and were renumbered
   * 1321→#1, 1322→#2, 1323→#3, 1320→#4 — the table seated FIRST (23:43) got the
   * LAST number. Without a sort this is Mongo's natural order, which is
   * undefined and shifts as documents are updated; the earliest session had
   * been relocated by its own round updates.
   */
  test('carried-over tables are renumbered oldest-first, whatever order the DB returns them in', async () => {
    // Created newest-first, then the oldest one is updated so natural order
    // cannot coincidentally be correct.
    const mk = async (minutesAgo, label) => {
      const t = await Table.create({ restaurantId: restaurant._id, tableNumber: 60 + minutesAgo, qrToken: `o-${label}-${Date.now()}` });
      return TableSession.create({
        restaurantId: restaurant._id, tableId: t._id, endedAt: null,
        tokenNumber: 300 + minutesAgo, tokenMintedAt: yesterday,
        startedAt: new Date(Date.now() - (24 * 60 + minutesAgo) * 60000),
        checkNumber: label,
      });
    };
    const newest = await mk(10, 'ORD-C');   // seated last
    const middle = await mk(20, 'ORD-B');
    const oldest = await mk(30, 'ORD-A');   // seated first
    // Touch the oldest so it is no longer in insertion position on disk.
    await TableSession.updateOne({ _id: oldest._id }, { $set: { roundCount: 2 } });

    await runTokenRolloverSweep(recordingIo());

    const byId = Object.fromEntries(
      (await TableSession.find({ _id: { $in: [oldest._id, middle._id, newest._id] } }).lean())
        .map((s) => [String(s._id), s.tokenNumber]),
    );
    assert.equal(byId[String(oldest._id)], 1, 'seated first → #1');
    assert.equal(byId[String(middle._id)], 2);
    assert.equal(byId[String(newest._id)], 3, 'seated last → #3');
  });

  test('a counter tab punched TODAY with no tokenMintedAt yet is NOT renumbered', async () => {
    const counterTable = await Table.create({
      restaurantId: restaurant._id, tableType: 'counter', tableNumber: 0, label: 'Counter Pickup', qrToken: `c3-${Date.now()}`,
    });
    const today = new Date();
    const tab = await Order.create({
      restaurantId: restaurant._id, tableId: counterTable._id, orderType: 'counter',
      orderNumber: 'ORD-0011', status: 'preparing', tokenNumber: 30, tokenMintedAt: null, createdAt: today,
      payment: { status: 'pending' }, items: [], total: 50,
    });
    const io = recordingIo();
    await runTokenRolloverSweep(io);
    const fresh = await Order.findById(tab._id).lean();
    assert.equal(fresh.tokenNumber, 30, 'punched today — a null tokenMintedAt must not force a renumber');
    assert.equal(io.emitted('order:updated').length, 0);
  });
});
