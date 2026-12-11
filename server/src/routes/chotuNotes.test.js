// /chotu/notes: list my notes, mark read / snooze / done. Ownership is
// (outlet, req.user.id); anything else is a 404, never a 403.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

let mongod, app, Restaurant, Staff, Session, ChotuNote, signToken;
let on, other, seq = 0;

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

const mk = (name, flags) => Restaurant.create({
  name,
  slug: `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
  plan: { tier: 'growth', isActive: true },
  flags,
});
const hashOf = (jwt) => crypto.createHash('sha256').update(jwt).digest('hex');

async function ownerToken(rest) {
  const jwt = signToken({ id: String(rest._id), restaurantId: String(rest._id), role: 'owner', email: rest.owner.email });
  await Session.create({ userId: rest._id, userModel: 'Restaurant', restaurantId: rest._id, tokenHash: hashOf(jwt) });
  return jwt;
}
async function managerToken(rest) {
  const staff = await Staff.create({
    restaurantId: rest._id, email: `m-${Math.random().toString(36).slice(2)}@test.com`,
    passwordHash: 'unused', name: 'm', role: 'manager',
  });
  const jwt = signToken({ id: String(staff._id), role: 'manager', restaurantId: String(rest._id), email: staff.email });
  await Session.create({ userId: staff._id, userModel: 'Staff', restaurantId: rest._id, tokenHash: hashOf(jwt) });
  return { jwt, staff };
}
const note = (rest, staffId, o = {}) => ChotuNote.create({
  restaurantId: rest._id, staffId, kind: 'alert', topic: 't', body: 'b',
  businessDay: '2026-10-25', dedupeKey: `k${++seq}`, ...o,
});
const base = (r) => `/api/v1/restaurants/${r._id}/chotu/notes`;
const auth = (req, jwt) => req.set('Authorization', `Bearer ${jwt}`);

beforeEach(async () => {
  await Promise.all([Restaurant, Staff, Session, ChotuNote].map((M) => M.deleteMany({})));
  on = await mk('on', { chotuNotes: true });
  other = await mk('other', { chotuNotes: true });
});

describe('/chotu/notes', () => {
  test('GET /notes returns my notes only', async () => {
    const { jwt, staff } = await managerToken(on);
    const oj = await ownerToken(on);
    await note(on, on._id); await note(on, on._id); await note(on, staff._id);
    const res = await auth(request(app).get(base(on)), oj);
    assert.equal(res.status, 200);
    assert.equal(res.body.notes.length, 2);
    assert.equal(res.body.nextBefore, null);
    const m = await auth(request(app).get(base(on)), jwt);
    assert.equal(m.body.notes.length, 1);
  });

  test('bad status and bad before are 400', async () => {
    const jwt = await ownerToken(on);
    assert.equal((await auth(request(app).get(`${base(on)}?status=bogus`), jwt)).status, 400);
    assert.equal((await auth(request(app).get(`${base(on)}?before=nope`), jwt)).status, 400);
    assert.equal((await auth(request(app).get(`${base(on)}?before=2026-10-25T00:00:00.000Z`), jwt)).status, 400);
    assert.equal((await auth(request(app).get(`${base(on)}?topic[$ne]=x`), jwt)).status, 400);
  });

  test('POST read/snooze/done return the updated note', async () => {
    const jwt = await ownerToken(on);
    const n = await note(on, on._id);
    const r = await auth(request(app).post(`${base(on)}/${n._id}/read`), jwt);
    assert.equal(r.status, 200); assert.equal(r.body.note.status, 'read');
    const s = await auth(request(app).post(`${base(on)}/${n._id}/snooze`).send({ minutes: 30 }), jwt);
    assert.equal(s.status, 200); assert.equal(s.body.note.status, 'snoozed');
    const d = await auth(request(app).post(`${base(on)}/${n._id}/done`), jwt);
    assert.equal(d.status, 200); assert.equal(d.body.note.status, 'done');
  });

  test('snooze defaults to 120 minutes; out of range is 400', async () => {
    const jwt = await ownerToken(on);
    const n = await note(on, on._id);
    const def = await auth(request(app).post(`${base(on)}/${n._id}/snooze`), jwt);
    assert.equal(def.status, 200);
    const mins = (new Date(def.body.note.snoozedUntil) - Date.now()) / 60000;
    assert.ok(mins > 118 && mins <= 120, String(mins));
    for (const minutes of [5, 2000, 'x', 30.5]) {
      const res = await auth(request(app).post(`${base(on)}/${n._id}/snooze`).send({ minutes }), jwt);
      assert.equal(res.status, 400, String(minutes));
    }
  });

  test("manager acting on the owner's note is 404", async () => {
    const { jwt } = await managerToken(on);
    const n = await note(on, on._id);
    const res = await auth(request(app).post(`${base(on)}/${n._id}/read`), jwt);
    assert.equal(res.status, 404);
    assert.equal((await ChotuNote.findById(n._id)).status, 'unread');
  });

  test('note from another outlet via my outlet URL is 404; my token on their URL is 403', async () => {
    const jwt = await ownerToken(on);
    const n = await note(other, other._id);
    assert.equal((await auth(request(app).post(`${base(on)}/${n._id}/read`), jwt)).status, 404);
    assert.equal((await auth(request(app).get(base(other)), jwt)).status, 403);
  });

  test('malformed id is 400', async () => {
    const jwt = await ownerToken(on);
    assert.equal((await auth(request(app).post(`${base(on)}/nope/read`), jwt)).status, 400);
  });

  test('flag off is 404', async () => {
    const off = await mk('off', {});
    assert.equal((await auth(request(app).get(base(off)), await ownerToken(off))).status, 404);
  });
});
