import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);
// Storage must be unconfigured for the 503 test, whatever the dev shell exports.
for (const k of Object.keys(process.env)) if (/^(R2_|DO_SPACES_)/.test(k)) delete process.env[k];

// Real routes, real auth chain (JWT + Session row): the point of these tests is
// the wiring — which gates the router actually carries — not just the handlers.
describe('support chat owner routes', () => {
  let mongoServer, app, supertest, ctrl, svc, Session, Restaurant, SupportTicket, SupportMessage, signToken;
  let ridA, ridB;
  const events = [];

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    const express = (await import('express')).default;
    supertest = (await import('supertest')).default;
    Session = (await import('../models/Session.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    SupportTicket = (await import('../models/SupportTicket.js')).default;
    SupportMessage = (await import('../models/SupportMessage.js')).default;
    await SupportTicket.syncIndexes();
    await SupportMessage.syncIndexes();
    ({ signToken } = await import('../services/auth.service.js'));
    svc = await import('../services/supportChat.service.js');
    svc.setNotifier((event, payload) => events.push({ event, ...payload }));
    ctrl = await import('./supportChat.owner.controller.js');
    const routes = (await import('../routes/supportChat.owner.routes.js')).default;
    app = express();
    app.use(express.json());
    app.use('/api/v1/restaurants', routes);
    app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  const mkRestaurant = async (name, plan = {}) => Restaurant.create({
    name, owner: { name: 'O', phone: '9' + Math.floor(Math.random() * 1e9), passwordHash: 'h' }, plan,
  });
  /** A signed token backed by a live Session row, as the real login makes. */
  const tokenFor = async (role, restaurantId) => {
    const id = String(new mongoose.Types.ObjectId());
    const token = signToken({ id, email: `${id}@x.com`, name: 'Rakesh', role, restaurantId: restaurantId ? String(restaurantId) : null });
    await Session.create({
      userId: id, userModel: 'Staff', restaurantId, tokenHash: createHash('sha256').update(token).digest('hex'),
    });
    return token;
  };
  const bearer = (t) => ({ Authorization: `Bearer ${t}` });
  let ownerA, ownerB, managerA, cashierA, kitchenA;

  beforeEach(async () => {
    await Promise.all([SupportTicket.deleteMany({}), SupportMessage.deleteMany({}), Session.deleteMany({}), Restaurant.deleteMany({})]);
    events.length = 0;
    const [a, b] = await Promise.all([mkRestaurant('A'), mkRestaurant('B')]);
    ridA = String(a._id); ridB = String(b._id);
    [ownerA, ownerB, managerA, cashierA, kitchenA] = await Promise.all([
      tokenFor('owner', a._id), tokenFor('owner', b._id), tokenFor('manager', a._id), tokenFor('cashier', a._id), tokenFor('kitchen', a._id),
    ]);
  });

  const post = (rid, tok, body) => supertest(app).post(`/api/v1/restaurants/${rid}/support/chat/messages`).set(bearer(tok)).send(body);
  const get = (rid, tok, suffix = '') => supertest(app).get(`/api/v1/restaurants/${rid}/support/chat${suffix}`).set(bearer(tok));

  test('first post creates ticket; get returns ticket + messages, no internal notes or claimant id', async () => {
    const r = await post(ridA, ownerA, { body: 'help', clientMsgId: 'c1' });
    assert.equal(r.status, 201);
    assert.equal(r.body.created, true);
    const g = await get(ridA, ownerA);
    assert.equal(g.status, 200);
    assert.equal(g.body.ticket.status, 'open');
    assert.equal(g.body.messages.length, 1);
    assert.equal(g.body.ticket.internalNotes, undefined);
    assert.equal(g.body.ticket.claimedBy, undefined);
    assert.equal(g.body.ticket.channel, 'chat');
    assert.equal(r.body.ticket.channel, 'chat');
    assert.equal(typeof g.body.supportHours.open, 'boolean');
  });

  test('GET with no chat yet returns ticket: null', async () => {
    const g = await get(ridA, ownerA);
    assert.equal(g.status, 200);
    assert.equal(g.body.ticket, null);
    assert.deepEqual(g.body.messages, []);
  });

  test('tenant isolation: B cannot read, post, page, mark-read or upload into A by URL', async () => {
    await post(ridA, ownerA, { body: 'A secret', clientMsgId: 'c1' });
    assert.equal((await get(ridA, ownerB)).status, 403);
    assert.equal((await get(ridA, ownerB, '/messages')).status, 403);
    assert.equal((await post(ridA, ownerB, { body: 'x', clientMsgId: 'c2' })).status, 403);
    assert.equal((await supertest(app).post(`/api/v1/restaurants/${ridA}/support/chat/read`).set(bearer(ownerB))).status, 403);
    assert.equal((await supertest(app).post(`/api/v1/restaurants/${ridA}/support/chat/attachments`).set(bearer(ownerB))
      .attach('file', Buffer.from('x'), { filename: 'a.png', contentType: 'image/png' })).status, 403);
    assert.equal(await SupportMessage.countDocuments(), 1);
  });

  test('manager of the outlet may chat; cashier and kitchen get 403 on every route', async () => {
    assert.equal((await post(ridA, managerA, { body: 'hi', clientMsgId: 'm1' })).status, 201);
    assert.equal((await get(ridA, managerA)).status, 200);
    for (const tok of [cashierA, kitchenA]) {
      assert.equal((await get(ridA, tok)).status, 403);
      assert.equal((await get(ridA, tok, '/messages')).status, 403);
      assert.equal((await post(ridA, tok, { body: 'x', clientMsgId: 'z' })).status, 403);
      assert.equal((await supertest(app).post(`/api/v1/restaurants/${ridA}/support/chat/read`).set(bearer(tok))).status, 403);
      assert.equal((await supertest(app).post(`/api/v1/restaurants/${ridA}/support/chat/attachments`).set(bearer(tok))
        .attach('file', Buffer.from('x'), { filename: 'a.png', contentType: 'image/png' })).status, 403);
    }
  });

  test('unauthenticated request is 401; malformed restaurantId is 400', async () => {
    assert.equal((await supertest(app).get(`/api/v1/restaurants/${ridA}/support/chat`)).status, 401);
    assert.equal((await get('not-an-id', ownerA)).status, 400);
  });

  test('NOT plan-gated: a store with an inactive plan can still GET and POST', async () => {
    await Restaurant.updateOne({ _id: ridA }, { $set: { 'plan.isActive': false, 'plan.tier': 'starter' } });
    assert.equal((await Restaurant.findById(ridA).lean()).plan.isActive, false);
    assert.equal((await post(ridA, ownerA, { body: 'my plan expired, help', clientMsgId: 'p1' })).status, 201);
    assert.equal((await get(ridA, ownerA)).status, 200);
  });

  test('context note never reaches the owner', async () => {
    await post(ridA, ownerA, { body: 'help', clientMsgId: 'cx', context: { route: '/orders', appVersion: '1', userAgent: 'UA' } });
    const g = await get(ridA, ownerA);
    assert.equal(g.body.messages.length, 1);
    assert.ok(!JSON.stringify(g.body).includes('Context —'));
    assert.equal(await SupportMessage.countDocuments(), 2); // the note is stored, just not served
  });

  test('400 on empty body and on body over 2000 chars; 2000 exactly is fine', async () => {
    assert.equal((await post(ridA, ownerA, { body: ' ' })).status, 400);
    assert.equal((await post(ridA, ownerA, { body: 'a'.repeat(2001), clientMsgId: 'long' })).status, 400);
    assert.equal((await post(ridA, ownerA, { body: 'a'.repeat(2000), clientMsgId: 'ok' })).status, 201);
  });

  test('attachment URLs that are not our own upload are refused with 400 (cap and accept cases live in the service test)', async () => {
    const attachments = [1, 2, 3].map((n) => `https://cdn.example.com/s${n}.png`);
    const r = await post(ridA, ownerA, { body: 'shots', clientMsgId: 'att', attachments });
    assert.equal(r.status, 400);
    assert.equal(await SupportMessage.countDocuments(), 0);
  });

  test('retry with the same clientMsgId does not duplicate and reports created: false', async () => {
    const first = await post(ridA, ownerA, { body: 'hi', clientMsgId: 'same' });
    const again = await post(ridA, ownerA, { body: 'hi', clientMsgId: 'same' });
    assert.equal(first.body.created, true);
    assert.equal(again.status, 201);
    assert.equal(again.body.created, false);
    assert.equal(again.body.message._id, first.body.message._id);
    assert.equal(await SupportMessage.countDocuments(), 1);
  });

  test('two devices of one outlet share one ticket; the notice goes through the service notifier, once per message', async () => {
    const second = await tokenFor('owner', ridA); // a second login = second device
    const a = await post(ridA, ownerA, { body: 'from phone', clientMsgId: 'd1' });
    const b = await post(ridA, second, { body: 'from desktop', clientMsgId: 'd2' });
    assert.equal(a.body.ticket._id, b.body.ticket._id);
    assert.equal(await SupportTicket.countDocuments(), 1);
    assert.deepEqual(events.map((e) => e.event), ['ticket_created', 'message', 'message']);
    assert.equal((await get(ridA, second)).body.messages.length, 2);
  });

  test('read zeroes ownerUnread and answers 204; messages paginate with ?before', async () => {
    const r = await post(ridA, ownerA, { body: 'one', clientMsgId: 'r1' });
    await post(ridA, ownerA, { body: 'two', clientMsgId: 'r2' });
    const ticket = await SupportTicket.findOne({ restaurantId: ridA });
    await SupportTicket.updateOne({ _id: ticket._id }, { $set: { ownerUnread: 4 } });
    const rd = await supertest(app).post(`/api/v1/restaurants/${ridA}/support/chat/read`).set(bearer(ownerA));
    assert.equal(rd.status, 204);
    assert.equal((await SupportTicket.findById(ticket._id).lean()).ownerUnread, 0);
    const page = await get(ridA, ownerA, `/messages?before=${(await SupportMessage.findOne({ clientMsgId: 'r2' }))._id}`);
    assert.deepEqual(page.body.messages.map((m) => m.body), ['one']);
    assert.ok(r.body.message._id);
  });

  test('owner payloads carry no internal fields (senderId, ticketId, visibility) on all three paths', async () => {
    const adm = { id: String(new mongoose.Types.ObjectId()), name: 'Asha', role: 'root' };
    const first = await post(ridA, ownerA, { body: 'help', clientMsgId: 'iv1' });
    const ticketId = first.body.ticket._id;
    await svc.claim({ ticketId, admin: adm });
    await svc.adminSend({ ticketId, admin: adm, body: 'on it', clientMsgId: 'iv2' });
    const posted = await post(ridA, ownerA, { body: 'thanks', clientMsgId: 'iv3' });
    const all = [
      ...(await get(ridA, ownerA)).body.messages,
      ...(await get(ridA, ownerA, '/messages')).body.messages,
      posted.body.message,
    ];
    assert.ok(all.length >= 7);
    for (const m of all) {
      for (const k of ['senderId', 'ticketId', 'visibility', 'restaurantId', '__v']) assert.equal(m[k], undefined, `${k} leaked`);
      assert.ok(m.body && m.createdAt && m.senderName && m._id && m.sender);
    }
    const adminMsg = all.find((m) => m.body === 'on it');
    assert.equal(adminMsg.senderName, 'Asha');
    assert.ok(!JSON.stringify(all).includes(adm.id), 'admin id must not appear anywhere');
  });

  test('?before pivot is scoped to this outlet\'s ticket: a foreign message id yields no rows', async () => {
    await post(ridA, ownerA, { body: 'a1', clientMsgId: 'b1' });
    await post(ridB, ownerB, { body: 'b1', clientMsgId: 'b2' });
    await post(ridA, ownerA, { body: 'a2', clientMsgId: 'b3' });
    const foreign = await SupportMessage.findOne({ restaurantId: ridB });
    const r = await get(ridA, ownerA, `/messages?before=${foreign._id}`);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.messages, []);
    const unknown = await get(ridA, ownerA, `/messages?before=${new mongoose.Types.ObjectId()}`);
    assert.deepEqual(unknown.body.messages, []);
  });

  describe('attachments', () => {
    const upload = (tok, file) => {
      const req = supertest(app).post(`/api/v1/restaurants/${ridA}/support/chat/attachments`).set(bearer(tok));
      return file ? req.attach('file', file.buf, { filename: file.name, contentType: file.type }) : req;
    };
    test('503 with the exact message when object storage is not configured', async () => {
      const r = await upload(ownerA, { buf: Buffer.from('png'), name: 's.png', type: 'image/png' });
      assert.equal(r.status, 503);
      assert.deepEqual(r.body, { error: 'Attachment storage is not configured' });
    });
    test('400 with no file, and with a non-image file', async () => {
      assert.equal((await upload(ownerA, null)).status, 400);
      assert.equal((await upload(ownerA, { buf: Buffer.from('%PDF'), name: 'a.pdf', type: 'application/pdf' })).status, 400);
    });
    test('413 over 5 MB', async () => {
      const r = await upload(ownerA, { buf: Buffer.alloc(5 * 1024 * 1024 + 1), name: 'big.png', type: 'image/png' });
      assert.equal(r.status, 413);
    });
  });

  describe('POST /support/chat/satisfaction', () => {
    const rate = (rid, tok, body) => supertest(app).post(`/api/v1/restaurants/${rid}/support/chat/satisfaction`).set(bearer(tok)).send(body);
    test('inactive-plan store can rate its resolved chat ticket', async () => {
      await post(ridA, ownerA, { body: 'help', clientMsgId: 's1' });
      const t = await SupportTicket.findOne({ restaurantId: ridA });
      await SupportTicket.updateOne({ _id: t._id }, { $set: { status: 'resolved', active: false, resolvedAt: new Date() } });
      await Restaurant.updateOne({ _id: ridA }, { $set: { 'plan.isActive': false } });
      const r = await rate(ridA, ownerA, { ticketId: String(t._id), rating: 5 });
      assert.equal(r.status, 200);
      assert.equal(r.body.ticket._id, String(t._id));
      assert.equal((await SupportTicket.findById(t._id).lean()).satisfaction.rating, 5);
    });
    test('foreign ticket 404; open ticket refused; bad rating 400; outlet mismatch 403', async () => {
      await post(ridB, ownerB, { body: 'b help', clientMsgId: 's2' });
      const foreign = await SupportTicket.findOne({ restaurantId: ridB });
      await SupportTicket.updateOne({ _id: foreign._id }, { $set: { status: 'resolved' } });
      assert.equal((await rate(ridA, ownerA, { ticketId: String(foreign._id), rating: 4 })).status, 404);
      await post(ridA, ownerA, { body: 'a help', clientMsgId: 's3' });
      const open = await SupportTicket.findOne({ restaurantId: ridA });
      assert.equal((await rate(ridA, ownerA, { ticketId: String(open._id), rating: 4 })).status, 404);
      assert.equal((await rate(ridA, ownerA, { ticketId: String(open._id), rating: 9 })).status, 400);
      assert.equal((await rate(ridB, ownerA, { ticketId: String(foreign._id), rating: 4 })).status, 403);
    });
  });

  test('isWithinSupportHours', () => {
    const at = (iso) => ctrl.isWithinSupportHours(new Date(iso), '09:00-21:00 Asia/Kolkata').open;
    assert.equal(at('2026-10-02T04:00:00Z'), true);   // 09:30 IST
    assert.equal(at('2026-10-02T16:00:00Z'), false);  // 21:30 IST
    assert.equal(at('2026-10-02T03:00:00Z'), false);  // 08:30 IST
    assert.equal(ctrl.isWithinSupportHours(new Date('2026-10-02T04:00:00Z'), '09:00-21:00 Asia/Kolkata').label, '09:00–21:00');
  });
});
