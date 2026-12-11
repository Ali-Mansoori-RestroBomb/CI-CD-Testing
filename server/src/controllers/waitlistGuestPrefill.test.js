/**
 * #322 Bug 7b — the name on the spot tile and the name in the cart disagreed.
 *
 * The tile shows the name off the session's latest order; this endpoint returned
 * the most recently seated party within an hour, of ANY session. Once two
 * parties had touched one table, Party 1 showed on the spot and Party 2 in the
 * cart. Fixing Bug 7 stops two parties landing on one table; this closes the
 * residual by scoping the suggestion to the session the cart belongs to.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('waitlist guest prefill (#322 Bug 7b)', () => {
  let mongoServer, app, server, Restaurant, Table, TableSession, WaitlistEntry, restaurant, table;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    WaitlistEntry = (await import('../models/WaitlistEntry.js')).default;
    const { getPendingWaitlistGuest } = await import('./table.controller.js');

    app = express();
    app.use(express.json());
    app.get('/t/:restaurantId/tables/:tableId/waitlist-guest',
      (req, _r, n) => { req.user = { id: 'u1', role: 'owner', restaurantId: req.params.restaurantId }; req.app.set('io', null); n(); },
      getPendingWaitlistGuest);
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
  });

  after(async () => { server?.close(); await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Table.deleteMany({}), TableSession.deleteMany({}), WaitlistEntry.deleteMany({})]);
    restaurant = await Restaurant.create({
      name: 'Test Cafe', slug: `t${Date.now()}`,
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9000000001', passwordHash: 'x' },
    });
    table = await Table.create({ restaurantId: restaurant._id, tableNumber: 5, qrToken: `q${Date.now()}` });
  });

  const get = async () => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/t/${restaurant._id}/tables/${table._id}/waitlist-guest`);
    return res.json();
  };

  const seat = (name, phone, seatedAt) => WaitlistEntry.create({
    restaurantId: restaurant._id, tableId: table._id, guestName: name, phone,
    status: 'seated', seatedAt, viewToken: `v${Math.random()}`,
  });

  test('with no session, the most recent seating within the hour is suggested', async () => {
    await seat('Party One', '9820011111', new Date(Date.now() - 10 * 60 * 1000));
    const { guest } = await get();
    assert.equal(guest.name, 'Party One');
  });

  test('a seating that PREDATES the open session is never suggested', async () => {
    // Party One sat, left, and Party Two's session is the one open now. The old
    // seating must not prefill Party Two's cart.
    await seat('Party One', '9820011111', new Date(Date.now() - 40 * 60 * 1000));
    await TableSession.create({ restaurantId: restaurant._id, tableId: table._id, startedAt: new Date(Date.now() - 20 * 60 * 1000) });
    const { guest } = await get();
    assert.equal(guest, null, 'the previous party is not this cart\'s guest');
  });

  test('a seating INSIDE the open session is suggested', async () => {
    await TableSession.create({ restaurantId: restaurant._id, tableId: table._id, startedAt: new Date(Date.now() - 30 * 60 * 1000) });
    await seat('Party Two', '9820022222', new Date(Date.now() - 5 * 60 * 1000));
    const { guest } = await get();
    assert.equal(guest.name, 'Party Two');
    assert.equal(guest.phone, '9820022222');
  });

  test('the newest seating inside the session still wins', async () => {
    await TableSession.create({ restaurantId: restaurant._id, tableId: table._id, startedAt: new Date(Date.now() - 50 * 60 * 1000) });
    await seat('Earlier', '9820033333', new Date(Date.now() - 30 * 60 * 1000));
    await seat('Later', '9820044444', new Date(Date.now() - 2 * 60 * 1000));
    const { guest } = await get();
    assert.equal(guest.name, 'Later');
  });

  test('the one-hour window still applies with no session', async () => {
    await seat('Ancient', '9820055555', new Date(Date.now() - 90 * 60 * 1000));
    const { guest } = await get();
    assert.equal(guest, null);
  });

  test('a merged table reads the surviving session', async () => {
    const other = await Table.create({ restaurantId: restaurant._id, tableNumber: 6, qrToken: `q2${Date.now()}` });
    await TableSession.create({
      restaurantId: restaurant._id, tableId: other._id, mergedTableIds: [table._id],
      startedAt: new Date(Date.now() - 20 * 60 * 1000),
    });
    await seat('Before The Merge', '9820066666', new Date(Date.now() - 45 * 60 * 1000));
    const { guest } = await get();
    assert.equal(guest, null, 'the merged session started after that seating');
  });
});
