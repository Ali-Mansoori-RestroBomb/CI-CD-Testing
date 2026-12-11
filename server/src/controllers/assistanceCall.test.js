/**
 * #308 — a waiter / assistance call must survive long enough for the floor to
 * see it. Prod: 27 of the platform's 39 waiter calls were La Tinns', every one
 * unread, because the only surface was a notification bell nobody watches.
 *
 * Covers the two halves: `callStaff` persists the call (gated), and
 * `clearAssistance` takes it off every open session on the table.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('assistance call (#308)', () => {
  let mongoServer, app, Restaurant, Table, TableSession, restaurant, table, session;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Table = (await import('../models/Table.js')).default;
    TableSession = (await import('../models/TableSession.js')).default;
    const { callStaff } = await import('./public.controller.js');
    const { clearAssistance } = await import('./table.controller.js');

    app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.app.set('io', null); next(); });
    app.post('/public/call-staff', callStaff);
    app.post(
      '/test/:restaurantId/tables/:tableId/assistance/clear',
      (req, _res, next) => {
        req.user = { id: 'staff-1', role: 'owner', restaurantId: req.params.restaurantId };
        next();
      },
      clearAssistance
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Table.deleteMany({}), TableSession.deleteMany({}),
    ]);
    restaurant = await Restaurant.create({
      name: 'Test Cafe', slug: `t${Date.now()}`,
      owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9000000001', passwordHash: 'x' },
    });
    table = await Table.create({ restaurantId: restaurant._id, tableNumber: 5, qrToken: `q${Date.now()}` });
    session = await TableSession.create({ restaurantId: restaurant._id, tableId: table._id, startedAt: new Date() });
  });

  const post = async (path, body) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  let server;
  before(async () => { server = app.listen(0); await new Promise((r) => server.once('listening', r)); });
  after(() => server?.close());

  test('with the flag OFF nothing is stamped — turning it on later starts clean', async () => {
    const res = await post('/public/call-staff', { tableSessionId: String(session._id), type: 'waiter' });
    assert.equal(res.status, 200, 'the diner still gets an ok');
    const after = await TableSession.findById(session._id).lean();
    assert.equal(after.assistanceRequestedAt, undefined);
  });

  test('with the flag ON the call is persisted with its type', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.assistAlerts': true } });
    const res = await post('/public/call-staff', { tableSessionId: String(session._id), type: 'assistance' });
    assert.equal(res.status, 200);
    const after = await TableSession.findById(session._id).lean();
    assert.ok(after.assistanceRequestedAt instanceof Date);
    assert.equal(after.assistanceType, 'assistance');
  });

  test('a second call re-stamps rather than stacking', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.assistAlerts': true } });
    await post('/public/call-staff', { tableSessionId: String(session._id), type: 'waiter' });
    const first = (await TableSession.findById(session._id).lean()).assistanceRequestedAt;
    await new Promise((r) => setTimeout(r, 15));
    await post('/public/call-staff', { tableSessionId: String(session._id), type: 'assistance' });
    const second = await TableSession.findById(session._id).lean();
    assert.ok(second.assistanceRequestedAt > first, 'the newer call wins');
    assert.equal(second.assistanceType, 'assistance');
  });

  test('Attended clears the call', async () => {
    await TableSession.updateOne({ _id: session._id }, { $set: { assistanceRequestedAt: new Date(), assistanceType: 'waiter' } });
    const res = await post(`/test/${restaurant._id}/tables/${table._id}/assistance/clear`);
    assert.equal(res.status, 200);
    assert.equal(res.body.cleared, 1);
    const after = await TableSession.findById(session._id).lean();
    assert.equal(after.assistanceRequestedAt, undefined);
    assert.equal(after.assistanceType, undefined);
  });

  test('clearing a table nobody called from is a 200, not a 404', async () => {
    // Two waiters both tapping Attended is the normal case, not an error.
    const res = await post(`/test/${restaurant._id}/tables/${table._id}/assistance/clear`);
    assert.equal(res.status, 200);
    assert.equal(res.body.cleared, 0);
  });

  test('clearing from a MERGED table clears the shared session', async () => {
    // A merged group shows one tile. Clearing via the linked table must reach
    // the session that actually carries the call, or the badge never goes away.
    const other = await Table.create({ restaurantId: restaurant._id, tableNumber: 6, qrToken: `q2${Date.now()}` });
    await TableSession.updateOne(
      { _id: session._id },
      { $set: { mergedTableIds: [other._id], assistanceRequestedAt: new Date(), assistanceType: 'waiter' } },
    );
    const res = await post(`/test/${restaurant._id}/tables/${other._id}/assistance/clear`);
    assert.equal(res.body.cleared, 1);
    assert.equal((await TableSession.findById(session._id).lean()).assistanceRequestedAt, undefined);
  });

  test('a closed session is never touched', async () => {
    const at = new Date();
    await TableSession.updateOne({ _id: session._id }, { $set: { endedAt: new Date(), assistanceRequestedAt: at } });
    const res = await post(`/test/${restaurant._id}/tables/${table._id}/assistance/clear`);
    assert.equal(res.body.cleared, 0);
  });

  test('one restaurant cannot clear another\'s table', async () => {
    const other = await Restaurant.create({
      name: 'Other', slug: `o${Date.now()}`,
      owner: { name: 'O2', email: `o2${Date.now()}@x.com`, phone: '9000000002', passwordHash: 'x' },
    });
    await TableSession.updateOne({ _id: session._id }, { $set: { assistanceRequestedAt: new Date() } });
    const res = await post(`/test/${other._id}/tables/${table._id}/assistance/clear`);
    assert.equal(res.status, 404);
    assert.ok((await TableSession.findById(session._id).lean()).assistanceRequestedAt);
  });
});
