/**
 * B8.1 (#217) — GET /chotu/strip?screen=
 *
 * One note per screen, hidden when there is nothing to say. A strip that is
 * always there stops being read within a week, so "nothing to say" has to be
 * the normal answer and has to be cheap to render as nothing at all.
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

let mongod, app, Restaurant, Staff, Session, ChotuNote, signToken;

before(async () => {
  process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.JWT_SECRET = 'x'.repeat(40);
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Staff = (await import('../models/Staff.js')).default;
  Session = (await import('../models/Session.js')).default;
  ChotuNote = (await import('../models/ChotuNote.js')).default;
  ({ signToken } = await import('../services/auth.service.js'));
  app = (await import('../app.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

const mk = (extra = {}) => Restaurant.create({
  name: 'Sip',
  slug: `sip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
  plan: { tier: 'growth', isActive: true },
  flags: { chotuNotes: true },
  ...extra,
});
const hashOf = (jwt) => crypto.createHash('sha256').update(jwt).digest('hex');
async function tokenFor(rest, id, role) {
  const jwt = signToken({ id: String(id), restaurantId: String(rest._id), role, email: 'x@y.com' });
  await Session.create({ userId: id, userModel: role === 'owner' ? 'Restaurant' : 'Staff', restaurantId: rest._id, tokenHash: hashOf(jwt) });
  return jwt;
}
const get = (rest, jwt, qs) => request(app)
  .get(`/api/v1/restaurants/${rest._id}/chotu/strip${qs}`)
  .set('Authorization', `Bearer ${jwt}`);

let seq = 0;
const note = (rest, staffId, over = {}) => ChotuNote.create({
  restaurantId: rest._id, staffId, role: 'owner', kind: 'alert', topic: 'stock',
  severity: 'attention', body: `B${++seq}`, lang: 'hinglish', businessDay: '2026-11-13',
  dedupeKey: `k${seq}-${Math.random()}`, status: 'unread', ...over,
});

describe('GET /chotu/strip', () => {
  beforeEach(async () => {
    await Promise.all([Restaurant.deleteMany({}), Staff.deleteMany({}), Session.deleteMany({}), ChotuNote.deleteMany({})]);
  });

  test('nothing to say: the strip is empty, and that is a 200, not a 404', async () => {
    const rest = await mk();
    const res = await get(rest, await tokenFor(rest, rest._id, 'owner'), '?screen=inventory');
    assert.equal(res.status, 200);
    assert.equal(res.body.note, null);
    assert.equal(res.body.more, 0);
    assert.deepEqual(res.body.marks, []);
  });

  test('a stock note lands on inventory, by its topic alone', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    await note(rest, rest._id, { body: 'Paneer 600 g bacha.' });
    const res = await get(rest, jwt, '?screen=inventory');
    assert.equal(res.body.note.body, 'Paneer 600 g bacha.');
    assert.equal(res.body.note.topic, 'stock');
  });

  test('and shows on no other screen', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    await note(rest, rest._id);
    for (const screen of ['reports', 'cash', 'menu', 'tables']) {
      assert.equal((await get(rest, jwt, `?screen=${screen}`)).body.note, null, screen);
    }
  });

  test('an explicit screen is obeyed over the topic', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    await note(rest, rest._id, { topic: 'stock', screen: 'cash' });
    assert.equal((await get(rest, jwt, '?screen=inventory')).body.note, null);
    assert.ok((await get(rest, jwt, '?screen=cash')).body.note);
  });

  test('one note, never a list — the most urgent, and the rest are counted', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    await note(rest, rest._id, { severity: 'info', body: 'info one' });
    await note(rest, rest._id, { severity: 'urgent', body: 'urgent one' });
    await note(rest, rest._id, { severity: 'attention', body: 'attention one' });
    const res = await get(rest, jwt, '?screen=inventory');
    assert.equal(res.body.note.body, 'urgent one');
    assert.equal(res.body.more, 2);
  });

  test('at equal severity the newest wins', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    const old = await note(rest, rest._id, { body: 'older' });
    await ChotuNote.updateOne({ _id: old._id }, { $set: { createdAt: new Date('2026-11-01') } });
    await note(rest, rest._id, { body: 'newer' });
    assert.equal((await get(rest, jwt, '?screen=inventory')).body.note.body, 'newer');
  });

  test('a read note is not a strip — the strip is what is still waiting', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    await note(rest, rest._id, { status: 'read', readAt: new Date() });
    assert.equal((await get(rest, jwt, '?screen=inventory')).body.note, null);
  });

  test('a done note is not a strip either', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    await note(rest, rest._id, { status: 'done', doneAt: new Date() });
    assert.equal((await get(rest, jwt, '?screen=inventory')).body.note, null);
  });

  test('a snooze that has run out comes back; one still running does not', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    const live = await note(rest, rest._id, { status: 'snoozed', snoozedUntil: new Date(Date.now() + 36e5), body: 'later' });
    assert.equal((await get(rest, jwt, '?screen=inventory')).body.note, null);
    await ChotuNote.updateOne({ _id: live._id }, { $set: { snoozedUntil: new Date(Date.now() - 1000) } });
    assert.equal((await get(rest, jwt, '?screen=inventory')).body.note.body, 'later');
  });

  test('a note that names a row puts a mark on it, and the mark names its note', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    const refId = new mongoose.Types.ObjectId();
    const n = await note(rest, rest._id, { refType: 'ingredient', refId, severity: 'urgent' });
    const res = await get(rest, jwt, '?screen=inventory');
    assert.equal(res.body.marks.length, 1);
    assert.equal(res.body.marks[0].refType, 'ingredient');
    assert.equal(res.body.marks[0].refId, String(refId));
    // The whole note rides along: a mark opens it without a second request.
    assert.equal(res.body.marks[0].note.id, String(n._id));
    assert.equal(res.body.marks[0].note.body, n.body);
    assert.equal(res.body.marks[0].note.severity, 'urgent');
    assert.equal(res.body.note.id, String(n._id), 'the strip note and the mark are one note (C6)');
  });

  test('a note with no row puts no mark anywhere', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    await note(rest, rest._id);
    assert.deepEqual((await get(rest, jwt, '?screen=inventory')).body.marks, []);
  });

  test('somebody else\'s note is not mine, even on my own outlet', async () => {
    const rest = await mk();
    const mgr = await Staff.create({ restaurantId: rest._id, name: 'M', email: `m${Date.now()}@y.com`, phone: '1', role: 'manager', passwordHash: 'h' });
    await note(rest, mgr._id, { role: 'manager' });
    assert.equal((await get(rest, await tokenFor(rest, rest._id, 'owner'), '?screen=inventory')).body.note, null);
    assert.ok((await get(rest, await tokenFor(rest, mgr._id, 'manager'), '?screen=inventory')).body.note);
  });

  test('another outlet\'s note is never mine', async () => {
    const mine = await mk();
    const theirs = await mk();
    await note(theirs, theirs._id);
    assert.equal((await get(mine, await tokenFor(mine, mine._id, 'owner'), '?screen=inventory')).body.note, null);
  });

  test('an unknown screen is refused, not answered with nothing', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    for (const qs of ['', '?screen=', '?screen=pos', '?screen=kds', '?screen=INVENTORY']) {
      assert.equal((await get(rest, jwt, qs)).status, 400, qs);
    }
  });

  test('POS and KDS are not screens — a note cannot be aimed at them', async () => {
    const rest = await mk();
    const jwt = await tokenFor(rest, rest._id, 'owner');
    await note(rest, rest._id, { screen: 'pos' });
    await note(rest, rest._id, { screen: 'kds' });
    for (const screen of ['reports', 'inventory', 'cash', 'menu', 'tables']) {
      assert.equal((await get(rest, jwt, `?screen=${screen}`)).body.note, null, screen);
    }
  });

  test('the flag is off: the endpoint does not exist, as everywhere else in Chotu', async () => {
    const rest = await mk({ flags: { chotuNotes: false } });
    const jwt = await tokenFor(rest, rest._id, 'owner');
    assert.equal((await get(rest, jwt, '?screen=inventory')).status, 404);
  });

  test('no token is 401', async () => {
    const rest = await mk();
    const res = await request(app).get(`/api/v1/restaurants/${rest._id}/chotu/strip?screen=inventory`);
    assert.equal(res.status, 401);
  });
});
