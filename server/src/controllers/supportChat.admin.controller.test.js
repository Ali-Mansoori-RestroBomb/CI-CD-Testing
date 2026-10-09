import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);
for (const k of Object.keys(process.env)) if (/^(R2_|DO_SPACES_)/.test(k)) delete process.env[k];

// Real router, real auth chain: admins carry a signed JWT (admin roles use no
// Session row), so the permission gate and the claimant gate are both exercised.
describe('support chat admin routes', () => {
  let mongoServer, app, supertest, svc, signToken;
  let Admin, Restaurant, Staff, Session, SupportTicket, SupportMessage, AuditLog;
  let rid, rid2, owner, asha, ravi, root, nobody;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    const express = (await import('express')).default;
    const cookieParser = (await import('cookie-parser')).default;
    supertest = (await import('supertest')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    Admin = (await import('../models/Admin.js')).default;
    Restaurant = (await import('../models/Restaurant.js')).default;
    Staff = (await import('../models/Staff.js')).default;
    Session = (await import('../models/Session.js')).default;
    SupportTicket = (await import('../models/SupportTicket.js')).default;
    SupportMessage = (await import('../models/SupportMessage.js')).default;
    AuditLog = (await import('../models/AuditLog.js')).default;
    await SupportTicket.syncIndexes();
    await SupportMessage.syncIndexes();
    svc = await import('../services/supportChat.service.js');
    svc.setNotifier(() => {});
    const adminRoutes = (await import('../routes/supportChat.admin.routes.js')).default;
    const ownerRoutes = (await import('../routes/supportChat.owner.routes.js')).default;
    app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.use('/admin', adminRoutes);
    app.use('/api/v1/restaurants', ownerRoutes);
    app.use((err, _req, res, _next) => res.status(500).json({ error: err.message }));
  });
  after(async () => { svc.setNotifier(null); await mongoose.disconnect(); await mongoServer.stop(); });

  const mkAdmin = async (username, role, permissions) => {
    const a = await Admin.create({ username, email: `${username}@rb.com`, displayName: username, passwordHash: 'h', role, permissions });
    return { id: String(a._id), name: username, role, permissions };
  };
  const as = (a) => ({ Authorization: `Bearer ${signToken({ id: a.id, role: a.role, displayName: a.name, permissions: a.permissions })}` });

  beforeEach(async () => {
    await Promise.all([Admin, Restaurant, Staff, Session, SupportTicket, SupportMessage, AuditLog].map((m) => m.deleteMany({})));
    const [r1, r2] = await Promise.all([
      Restaurant.create({ name: 'Spice Hut', owner: { name: 'Rakesh', email: 'owner@x.com', phone: '9876543210', passwordHash: 'h' } }),
      Restaurant.create({ name: 'Cafe Two', owner: { name: 'Other', phone: '9123456780', passwordHash: 'h' } }),
    ]);
    rid = String(r1._id); rid2 = String(r2._id);
    owner = { id: String(new mongoose.Types.ObjectId()), name: 'Rakesh', role: 'owner' };
    asha = await mkAdmin('asha', 'support', ['support_chat']);
    ravi = await mkAdmin('ravi', 'sales', ['support_chat']);
    root = await mkAdmin('boss', 'root', []);
    nobody = await mkAdmin('nobody', 'support', ['dashboard']);
  });

  const send = (restaurantId, body, clientMsgId, user = owner) => svc.ownerSend({ restaurantId, user, body, clientMsgId });
  const claim = (t, a) => supertest(app).post(`/admin/${t._id}/claim`).set(as(a));

  test('permission gate: no token 401, admin without support_chat 403', async () => {
    assert.equal((await supertest(app).get('/admin/pool')).status, 401);
    assert.equal((await supertest(app).get('/admin/pool').set(as(nobody))).status, 403);
  });

  test('pool: open rows carry preview + restaurantName; others\' claimed rows carry no preview/body', async () => {
    await send(rid, 'printer secret', 'p1');
    const { ticket: t2 } = await send(rid2, 'billing secret', 'p2');
    await svc.claim({ ticketId: t2._id, admin: ravi });
    const res = await supertest(app).get('/admin/pool').set(as(asha));
    assert.equal(res.status, 200);
    assert.equal(res.body.open.length, 1);
    assert.equal(res.body.open[0].lastMessagePreview, 'printer secret');
    assert.equal(res.body.open[0].restaurantName, 'Spice Hut');
    assert.equal(res.body.claimedByOthers.length, 1);
    const c = res.body.claimedByOthers[0];
    assert.ok(!JSON.stringify(res.body.claimedByOthers).includes('billing secret'));
    assert.equal(c.claimedByName, 'ravi');
    assert.equal(c.restaurantName, 'Cafe Two');
    assert.equal(c.lastMessagePreview, undefined);
    assert.equal(c.subject, undefined);
    assert.ok(Array.isArray(res.body.online));
  });

  test('pool: a failing presence lookup still answers 200 with online: []', async () => {
    const { setIO } = await import('../sockets/io.js');
    setIO({ of: () => { throw new Error('socket layer down'); } });
    const origErr = console.error; console.error = () => {};
    try {
      const res = await supertest(app).get('/admin/pool').set(as(asha));
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.online, []);
    } finally { console.error = origErr; setIO(null); }
  });

  test('pool: my own claimed tickets are not in claimedByOthers; /mine has name + preview', async () => {
    const { ticket } = await send(rid, 'mine q', 'm1');
    await claim(ticket, asha).expect(200);
    const pool = await supertest(app).get('/admin/pool').set(as(asha));
    assert.equal(pool.body.claimedByOthers.length, 0);
    const mine = await supertest(app).get('/admin/mine').set(as(asha));
    assert.equal(mine.status, 200);
    assert.equal(mine.body.tickets.length, 1);
    assert.equal(mine.body.tickets[0].restaurantName, 'Spice Hut');
    assert.equal(typeof mine.body.tickets[0].lastMessagePreview, 'string');
    assert.equal((await supertest(app).get('/admin/mine').set(as(ravi))).body.tickets.length, 0);
  });

  test('non-claimant: 403 on thread, send, read, contact, attachments, release, resolve; claimant 200', async () => {
    const { ticket } = await send(rid, 'q', 'n1');
    await claim(ticket, asha).expect(200);
    const png = { filename: 'a.png', contentType: 'image/png' };
    for (const [m, p, b] of [['get', 'messages'], ['post', 'messages', { body: 'x', clientMsgId: 'x1' }], ['post', 'read'], ['get', 'contact'], ['post', 'release'], ['post', 'resolve']]) {
      const r = await supertest(app)[m](`/admin/${ticket._id}/${p}`).set(as(ravi)).send(b);
      assert.equal(r.status, 403, `${m} ${p}`);
    }
    assert.equal((await supertest(app).post(`/admin/${ticket._id}/attachments`).set(as(ravi)).attach('file', Buffer.from('x'), png)).status, 403);
    assert.equal(await AuditLog.countDocuments({ action: 'support.contact_revealed' }), 0);
    const ok = await supertest(app).get(`/admin/${ticket._id}/messages`).set(as(asha));
    assert.equal(ok.status, 200);
    assert.ok(ok.body.messages.length >= 1);
  });

  test('root is treated as claimant for thread and contact', async () => {
    const { ticket } = await send(rid, 'q', 'rt1');
    await claim(ticket, asha).expect(200);
    assert.equal((await supertest(app).get(`/admin/${ticket._id}/messages`).set(as(root))).status, 200);
    assert.equal((await supertest(app).get(`/admin/${ticket._id}/contact`).set(as(root))).status, 200);
  });

  test('second claim gives 409 with winner name', async () => {
    const { ticket } = await send(rid, 'q', 'c1');
    await claim(ticket, asha).expect(200);
    const r = await claim(ticket, ravi);
    assert.equal(r.status, 409);
    assert.equal(r.body.claimedByName, 'asha');
  });

  test('malformed id gives 400, not 500, on every :id route', async () => {
    const hs = as(asha);
    assert.equal((await supertest(app).post('/admin/not-an-id/claim').set(hs)).status, 400);
    assert.equal((await supertest(app).get('/admin/not-an-id/messages').set(hs)).status, 400);
    assert.equal((await supertest(app).get('/admin/not-an-id/contact').set(hs)).status, 400);
    assert.equal((await supertest(app).post('/admin/not-an-id/notes').set(hs).send({ body: 'x' })).status, 400);
    assert.equal((await supertest(app).patch('/admin/not-an-id').set(hs).send({ priority: 'urgent' })).status, 400);
  });

  test('contact: phone + email, no-store, one audit per call without the values, 403 after close', async () => {
    const { ticket } = await send(rid, 'q', 'k1');
    await claim(ticket, asha).expect(200);
    const r = await supertest(app).get(`/admin/${ticket._id}/contact`).set(as(asha));
    assert.equal(r.status, 200);
    assert.equal(r.body.ownerName, 'Rakesh');
    assert.equal(r.body.ownerPhone, '9876543210');
    assert.equal(r.body.ownerEmail, 'owner@x.com');
    assert.match(r.headers['cache-control'], /no-store/);
    await supertest(app).get(`/admin/${ticket._id}/contact`).set(as(asha)).expect(200);
    const audits = await AuditLog.find({ action: 'support.contact_revealed' }).lean();
    assert.equal(audits.length, 2);
    assert.equal(String(audits[0].targetId), String(ticket._id));
    assert.equal(audits[0].category, 'support');
    assert.equal(audits[0].targetType, 'ticket');
    const dump = JSON.stringify(audits);
    assert.ok(!dump.includes('9876543210') && !dump.includes('owner@x.com'));
    await svc.resolve({ ticketId: ticket._id, admin: { id: asha.id, name: 'asha', role: 'support' } });
    await SupportTicket.updateOne({ _id: ticket._id }, { $set: { status: 'closed', active: false } });
    assert.equal((await supertest(app).get(`/admin/${ticket._id}/contact`).set(as(asha))).status, 403);
    assert.equal(await AuditLog.countDocuments({ action: 'support.contact_revealed' }), 2);
  });

  test('contact includes manager raiser phone when raised by a manager', async () => {
    const staff = await Staff.create({ restaurantId: rid, passwordHash: 'h', name: 'Mona', phone: '9811111111', role: 'manager' });
    const { ticket } = await send(rid, 'q', 'mg1', { id: String(staff._id), name: 'Mona', role: 'manager' });
    await claim(ticket, asha).expect(200);
    const r = await supertest(app).get(`/admin/${ticket._id}/contact`).set(as(asha));
    assert.equal(r.body.raiserName, 'Mona');
    assert.equal(r.body.raiserPhone, '9811111111');
  });

  test('reassign is root-only; the old claimant is then refused a send (403)', async () => {
    const { ticket } = await send(rid, 'q', 'r1');
    await claim(ticket, asha).expect(200);
    assert.equal((await supertest(app).post(`/admin/${ticket._id}/reassign`).set(as(asha)).send({ adminId: ravi.id })).status, 403);
    assert.equal((await supertest(app).post(`/admin/${ticket._id}/reassign`).set(as(root)).send({ adminId: ravi.id })).status, 200);
    const r = await supertest(app).post(`/admin/${ticket._id}/messages`).set(as(asha)).send({ body: 'late', clientMsgId: 'late1' });
    assert.equal(r.status, 403);
    assert.equal((await supertest(app).post(`/admin/${ticket._id}/messages`).set(as(ravi)).send({ body: 'hi', clientMsgId: 'ok1' })).status, 201);
  });

  test('a released admin is refused a send (403)', async () => {
    const { ticket } = await send(rid, 'q', 'rl1');
    await claim(ticket, asha).expect(200);
    await supertest(app).post(`/admin/${ticket._id}/release`).set(as(asha)).expect(200);
    const r = await supertest(app).post(`/admin/${ticket._id}/messages`).set(as(asha)).send({ body: 'late', clientMsgId: 'late2' });
    assert.equal(r.status, 403);
  });

  test('send: 201, idempotent on clientMsgId, 2000-char cap, foreign attachments refused, admin gets full rows', async () => {
    const { ticket } = await send(rid, 'q', 's1');
    await claim(ticket, asha).expect(200);
    // Foreign URLs are refused (storage is unconfigured here; accept/cap cases live in the service test).
    const bad = await supertest(app).post(`/admin/${ticket._id}/messages`).set(as(asha))
      .send({ body: 'hello', clientMsgId: 'bad', attachments: ['https://cdn.x/1.png'] });
    assert.equal(bad.status, 400);
    const a = await supertest(app).post(`/admin/${ticket._id}/messages`).set(as(asha)).send({ body: 'hello', clientMsgId: 'dup' });
    assert.equal(a.status, 201);
    assert.equal(a.body.message.senderId, asha.id);
    const b = await supertest(app).post(`/admin/${ticket._id}/messages`).set(as(asha)).send({ body: 'hello', clientMsgId: 'dup' });
    assert.equal(b.status, 201);
    assert.equal(b.body.message._id, a.body.message._id);
    assert.equal(await SupportMessage.countDocuments({ ticketId: ticket._id, clientMsgId: 'dup' }), 1);
    const long = await supertest(app).post(`/admin/${ticket._id}/messages`).set(as(asha)).send({ body: 'x'.repeat(2001), clientMsgId: 'long' });
    assert.equal(long.status, 400);
    const thread = await supertest(app).get(`/admin/${ticket._id}/messages`).set(as(asha));
    assert.equal(thread.body.ticket.restaurantName, 'Spice Hut');
    assert.equal((await supertest(app).get(`/admin/${ticket._id}/messages?before=zzz`).set(as(asha))).status, 400);
  });

  test('notes: any support_chat admin may add; never reach the owner over HTTP', async () => {
    const { ticket } = await send(rid, 'q', 'nt1');
    await claim(ticket, asha).expect(200);
    const r = await supertest(app).post(`/admin/${ticket._id}/notes`).set(as(ravi)).send({ body: 'TOPSECRETNOTE' });
    assert.equal(r.status, 201);
    assert.equal((await supertest(app).post(`/admin/${ticket._id}/notes`).set(as(nobody)).send({ body: 'x' })).status, 403);
    const thread = await supertest(app).get(`/admin/${ticket._id}/messages`).set(as(asha));
    assert.equal(thread.body.ticket.internalNotes.length, 1);
    const tok = signTokenFor(owner, rid);
    await Session.create({ userId: owner.id, userModel: 'Staff', restaurantId: rid, tokenHash: createHash('sha256').update(tok).digest('hex') });
    const o = await supertest(app).get(`/api/v1/restaurants/${rid}/support/chat`).set({ Authorization: `Bearer ${tok}` });
    assert.equal(o.status, 200);
    assert.ok(!JSON.stringify(o.body).includes('TOPSECRETNOTE'));
    assert.ok(!JSON.stringify(o.body).includes('internalNotes'));
  });
  const signTokenFor = (u, restaurantId) => signToken({ id: u.id, email: `${u.id}@x.com`, name: u.name, role: 'owner', restaurantId });

  test('any claimant may resolve; patch changes category/priority for claimant only', async () => {
    const { ticket } = await send(rid, 'q', 'rs1');
    await claim(ticket, ravi).expect(200); // sales role
    assert.equal((await supertest(app).patch(`/admin/${ticket._id}`).set(as(asha)).send({ priority: 'urgent' })).status, 403);
    const p = await supertest(app).patch(`/admin/${ticket._id}`).set(as(ravi)).send({ priority: 'urgent', category: 'billing' });
    assert.equal(p.body.ticket.priority, 'urgent');
    const r = await supertest(app).post(`/admin/${ticket._id}/resolve`).set(as(ravi));
    assert.equal(r.status, 200);
    assert.equal(r.body.ticket.status, 'resolved');
  });
});
