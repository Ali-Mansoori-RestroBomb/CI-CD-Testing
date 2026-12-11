// /chotu/today: the notebook's one payload.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

let mongod, app, Restaurant, Staff, Session, ChotuNote, ChotuDay, ChotuGoal, signToken, businessDayKey;
let on, seq = 0;

before(async () => {
  process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
  process.env.JWT_SECRET = 'x'.repeat(40);
  mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongod.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  Staff = (await import('../models/Staff.js')).default;
  Session = (await import('../models/Session.js')).default;
  ChotuNote = (await import('../models/ChotuNote.js')).default;
  ChotuDay = (await import('../models/ChotuDay.js')).default;
  ChotuGoal = (await import('../models/ChotuGoal.js')).default;
  ({ signToken } = await import('../services/auth.service.js'));
  ({ businessDayKey } = await import('../utils/analyticsPeriod.js'));
  app = (await import('../app.js')).default;
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

const TZ = 'Asia/Kolkata';
const mk = (name, extra = {}) => Restaurant.create({
  name,
  slug: `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
  plan: { tier: 'growth', isActive: true },
  flags: { chotuNotes: true },
  ...extra,
});
const hashOf = (jwt) => crypto.createHash('sha256').update(jwt).digest('hex');
async function ownerToken(rest) {
  const jwt = signToken({ id: String(rest._id), restaurantId: String(rest._id), role: 'owner', email: rest.owner.email });
  await Session.create({ userId: rest._id, userModel: 'Restaurant', restaurantId: rest._id, tokenHash: hashOf(jwt) });
  return jwt;
}
const today = () => businessDayKey(new Date(), TZ, 0);
const note = (rest, staffId, o = {}) => ChotuNote.create({
  restaurantId: rest._id, staffId, kind: 'alert', topic: 't', body: 'b',
  businessDay: today(), dedupeKey: `k${++seq}`, ...o,
});
const get = (r, jwt) => request(app).get(`/api/v1/restaurants/${r._id}/chotu/today`).set('Authorization', `Bearer ${jwt}`);
const goal = (o = {}) => ChotuGoal.create({
  restaurantId: on._id, createdBy: on._id, type: 'custom', title: 'g', startDay: today(), endDay: today(), ...o,
});

beforeEach(async () => {
  await Promise.all([Restaurant, Staff, Session, ChotuNote, ChotuDay, ChotuGoal].map((M) => M.deleteMany({})));
  on = await mk('on');
});

describe('/chotu/today', () => {
  test('empty outlet', async () => {
    const res = await get(on, await ownerToken(on));
    assert.equal(res.status, 200);
    assert.equal(res.body.day, null);
    assert.deepEqual(res.body.attention, []);
    assert.deepEqual(res.body.notes, []);
    assert.deepEqual(res.body.goals, []);
    assert.equal(res.body.unreadCount, 0);
    assert.equal(res.body.businessDay, today());
    assert.ok(['light', 'full'].includes(res.body.tier));
  });

  test('day score with my reply only', async () => {
    const jwt = await ownerToken(on);
    await ChotuDay.create({
      restaurantId: on._id, businessDay: today(), score: 4,
      reasons: [{ key: 'a', text: 'A' }],
      replies: [
        { staffId: new mongoose.Types.ObjectId(), value: 1, raw: 'x', at: new Date() },
        { staffId: on._id, value: 5, raw: 'y', at: new Date() },
      ],
    });
    const { body } = await get(on, jwt);
    assert.equal(body.day.score, 4);
    assert.equal(body.day.reasons[0].key, 'a');
    assert.equal(body.day.myReply.value, 5);
  });

  test('attention caps at 3 and skips info / read / done', async () => {
    const jwt = await ownerToken(on);
    for (let i = 0; i < 5; i++) await note(on, on._id, { severity: 'urgent', title: `u${i}` });
    await note(on, on._id, { severity: 'info' });
    await note(on, on._id, { severity: 'urgent', status: 'read' });
    await note(on, on._id, { severity: 'attention', status: 'done' });
    const { body } = await get(on, jwt);
    assert.equal(body.attention.length, 3);
    assert.ok(body.attention.every((n) => ['urgent', 'attention'].includes(n.severity)));
    assert.equal(body.unreadCount, 6);
  });

  test('expired snooze counts in unreadCount', async () => {
    const jwt = await ownerToken(on);
    await note(on, on._id, { status: 'snoozed', snoozedUntil: new Date(Date.now() - 60000) });
    await note(on, on._id, { status: 'snoozed', snoozedUntil: new Date(Date.now() + 3600000) });
    const { body } = await get(on, jwt);
    assert.equal(body.unreadCount, 1);
  });

  test("notes holds only today's businessDay", async () => {
    const jwt = await ownerToken(on);
    await note(on, on._id);
    await note(on, on._id, { businessDay: '2020-01-01' });
    const { body } = await get(on, jwt);
    assert.equal(body.notes.length, 1);
    assert.equal(body.notes[0].businessDay, today());
  });

  test('businessDayStart 06:00 shifts the day', async () => {
    const r = await mk('late', { settings: { timezone: TZ, businessDayStart: '06:00' } });
    const { body } = await get(r, await ownerToken(r));
    assert.equal(body.businessDay, businessDayKey(new Date(), TZ, 360));
  });

  test('goals lists active only', async () => {
    const jwt = await ownerToken(on);
    await goal({ title: 'live' });
    await goal({ title: 'done', status: 'done' });
    await goal({ title: 'arch', status: 'archived' });
    const { body } = await get(on, jwt);
    assert.equal(body.goals.length, 1);
    assert.equal(body.goals[0].title, 'live');
  });

  test("another person's notes never appear", async () => {
    const jwt = await ownerToken(on);
    await note(on, new mongoose.Types.ObjectId(), { severity: 'urgent' });
    const { body } = await get(on, jwt);
    assert.equal(body.notes.length, 0);
    assert.equal(body.attention.length, 0);
    assert.equal(body.unreadCount, 0);
  });

  test('businessDayStart pinned: 02:00 IST belongs to the previous business day', async () => {
    const { buildToday } = await import('../services/chotu/notes.service.js');
    const now = new Date('2026-10-25T20:30:00Z'); // 02:00 IST on 2026-10-26
    const staffId = new mongoose.Types.ObjectId();
    const rid = new mongoose.Types.ObjectId();
    const late = { _id: rid, flags: { chotuNotes: true }, settings: { timezone: TZ, businessDayStart: '06:00' } };
    await ChotuNote.create({
      restaurantId: rid, staffId, kind: 'alert', topic: 't', body: 'b',
      businessDay: '2026-10-25', dedupeKey: `k${++seq}`,
    });
    const a = await buildToday({ restaurant: late, staffId, tier: 'full' }, now);
    assert.equal(a.businessDay, '2026-10-25');
    assert.equal(a.notes.length, 1);
    const b = await buildToday({ restaurant: { ...late, settings: { timezone: TZ } }, staffId, tier: 'full' }, now);
    assert.equal(b.businessDay, '2026-10-26');
    assert.equal(b.notes.length, 0);
  });

  test('attention reaches back past today, newest first', async () => {
    const jwt = await ownerToken(on);
    await note(on, on._id, { severity: 'urgent', title: 'old', businessDay: '2020-01-01', createdAt: new Date(Date.now() - 86400000) });
    await note(on, on._id, { severity: 'urgent', title: 'new' });
    const { body } = await get(on, jwt);
    assert.deepEqual(body.attention.map((n) => n.title), ['new', 'old']);
  });

  test('expired snooze shows in attention as unread', async () => {
    const jwt = await ownerToken(on);
    await note(on, on._id, { severity: 'urgent', status: 'snoozed', snoozedUntil: new Date(Date.now() - 60000) });
    const { body } = await get(on, jwt);
    assert.equal(body.attention.length, 1);
    assert.equal(body.attention[0].status, 'unread');
  });
});
