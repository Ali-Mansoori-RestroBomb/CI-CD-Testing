import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as ioc } from 'socket.io-client';

describe('support sockets', () => {
  let mongoServer, httpServer, io, url, signToken, svc, SupportTicket, Admin;
  const rid = new mongoose.Types.ObjectId().toString();
  let ashaId, raviId;

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    ({ signToken } = await import('../services/auth.service.js'));
    Admin = (await import('../models/Admin.js')).default;
    SupportTicket = (await import('../models/SupportTicket.js')).default;
    await SupportTicket.syncIndexes();
    svc = await import('../services/supportChat.service.js');
    const [a, r] = await Promise.all([
      Admin.create({ username: 'asha', email: 'a@rb.com', displayName: 'Asha', passwordHash: 'h', role: 'support', permissions: ['support_chat'] }),
      Admin.create({ username: 'ravi', email: 'r@rb.com', displayName: 'Ravi', passwordHash: 'h', role: 'sales', permissions: ['support_chat'] }),
    ]);
    ashaId = String(a._id); raviId = String(r._id);
    httpServer = http.createServer();
    io = new Server(httpServer);
    const { setIO } = await import('./io.js');
    setIO(io);
    const { attachOrderSocket } = await import('./order.socket.js');
    const { attachSupportSocket } = await import('./support.socket.js');
    attachOrderSocket(io);
    attachSupportSocket(io);
    await new Promise((res) => httpServer.listen(0, res));
    url = `http://127.0.0.1:${httpServer.address().port}`;
  });
  after(async () => {
    svc.setNotifier(null);
    await io.close();
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  const adminCookie = (id, role, perms) => `rb_auth=${signToken({ id, role, displayName: id === ashaId ? 'Asha' : 'Ravi', permissions: perms })}`;
  const connectAdmin = (cookie) => ioc(`${url}/admin`, { extraHeaders: { cookie }, transports: ['websocket'], forceNew: true });
  const connectStaff = (role) => ioc(url, { auth: { token: signToken({ id: `u-${role}`, restaurantId: rid, role }) }, transports: ['websocket'], forceNew: true });
  const once = (s, ev, ms = 2000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error(`timeout ${ev}`)), ms); s.once(ev, (p) => { clearTimeout(t); res(p); }); });
  const connected = (s) => new Promise((res, rej) => { s.on('connect', res); s.on('connect_error', rej); s.on('disconnect', () => rej(new Error('disconnected'))); });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ownerViewKeys = (o) => Object.keys(o).sort().join(',');
  const owner = { id: 'u-owner', name: 'Rakesh', role: 'owner' };

  test('/admin refuses no cookie, restaurant token, and admin without support_chat', async () => {
    for (const cookie of ['', `rb_auth=${signToken({ id: 'o', role: 'owner', restaurantId: rid })}`, adminCookie(raviId, 'sales', ['leads'])]) {
      const s = connectAdmin(cookie);
      await assert.rejects(connected(s));
      s.close();
    }
  });

  test('/admin refuses a deactivated or unknown admin even with a valid support_chat token', async () => {
    const gone = await Admin.create({ username: 'gone', email: 'g@rb.com', displayName: 'Gone', passwordHash: 'h', role: 'support', permissions: ['support_chat'], isActive: false });
    for (const id of [String(gone._id), String(new mongoose.Types.ObjectId())]) {
      const s = connectAdmin(adminCookie(id, 'support', ['support_chat']));
      await assert.rejects(connected(s));
      s.close();
    }
    const ok = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    await connected(ok);
    ok.close();
  });

  test('disconnectAdmin drops that admin\'s live sockets and nobody else\'s', async () => {
    const { disconnectAdmin } = await import('./support.socket.js');
    const a = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    const r = connectAdmin(adminCookie(raviId, 'sales', ['support_chat']));
    await Promise.all([connected(a), connected(r)]);
    const dropped = once(a, 'disconnect');
    disconnectAdmin(ashaId);
    assert.equal(await dropped, 'io server disconnect');
    await sleep(100);
    assert.equal(r.connected, true);
    a.close(); r.close();
  });

  test('pool gets open rows with subject+preview but no thread; owners and managers get messages; cashier does not', async () => {
    await SupportTicket.deleteMany({});
    const admin = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    const o1 = connectStaff('owner');
    const owner2 = connectStaff('owner');
    const manager = connectStaff('manager');
    const cashier = connectStaff('cashier');
    const kitchen = connectStaff('kitchen');
    await Promise.all([connected(admin), connected(o1), connected(owner2), connected(manager), connected(cashier), connected(kitchen)]);
    await sleep(100);
    let leaked = false;
    cashier.on('support:message', () => { leaked = true; });
    kitchen.on('support:message', () => { leaked = true; });
    cashier.on('support:ticket_updated', () => { leaked = true; });
    const poolP = once(admin, 'pool:ticket_created');
    const o2P = once(owner2, 'support:message');
    const mP = once(manager, 'support:message');
    await svc.ownerSend({ restaurantId: rid, user: owner, body: 'secret printer detail', clientMsgId: 'k1' });
    const { row } = await poolP;
    assert.equal(row.status, 'open');
    assert.equal(row.restaurantId, rid);
    assert.equal(row.messages, undefined, 'pool rows never carry a thread');
    assert.ok(row.subject, 'open rows carry the subject so admins can triage');
    assert.equal(row.lastMessagePreview, 'secret printer detail', 'open rows carry the preview');
    assert.equal(row.contact, undefined);
    await o2P; await mP;
    await sleep(150);
    assert.equal(leaked, false);
    [admin, o1, owner2, manager, cashier, kitchen].forEach((s) => s.close());
  });

  test('restaurant room payload never carries senderId, ticketId-in-message or visibility', async () => {
    await SupportTicket.deleteMany({});
    const o1 = connectStaff('owner');
    await connected(o1);
    await sleep(100);
    const { ticket } = await svc.ownerSend({ restaurantId: rid, user: owner, body: 'help', clientMsgId: 'pv1' });
    await svc.claim({ ticketId: ticket._id, admin: { id: ashaId, name: 'Asha', role: 'support' } });
    const seen = [];
    o1.on('support:message', (x) => seen.push(x));
    await svc.adminSend({ ticketId: ticket._id, admin: { id: ashaId, name: 'Asha', role: 'support' }, body: 'on it', clientMsgId: 'pv2' });
    await sleep(200);
    const p = seen.find((x) => x.message.body === 'on it');
    assert.ok(p, 'admin message reached the restaurant room');
    assert.equal(p.message.body, 'on it');
    assert.equal(p.message.senderName, 'Asha');
    assert.equal(p.message.sender, 'admin');
    for (const k of ['senderId', 'ticketId', 'visibility', 'restaurantId']) assert.equal(p.message[k], undefined, k);
    o1.close();
  });

  test('owner payloads name the ticket channel so a widget can tell chat from a form ticket', async () => {
    await SupportTicket.deleteMany({});
    const o1 = connectStaff('owner');
    await connected(o1);
    await sleep(100);
    const msgs = []; const upd = [];
    o1.on('support:message', (x) => msgs.push(x));
    o1.on('support:ticket_updated', (x) => upd.push(x));
    const asha = { id: ashaId, name: 'Asha', role: 'support' };
    const form = await svc.createFormTicket({ restaurantId: rid, user: owner, subject: 'GST', description: 'Invoice wrong' });
    await svc.claim({ ticketId: form._id, admin: asha });
    const { ticket: chat } = await svc.ownerSend({ restaurantId: rid, user: owner, body: 'hi chat', clientMsgId: 'ch-1' });
    await sleep(250);
    assert.ok(msgs.length >= 2 && upd.length >= 1);
    for (const m of msgs) assert.equal(m.channel, String(m.ticketId) === String(chat._id) ? 'chat' : 'form');
    assert.equal(upd.find((u) => u.ticket._id === String(form._id)).ticket.channel, 'form');
    assert.equal(msgs.find((m) => m.message.body === 'hi chat').channel, 'chat');
    assert.equal(ownerViewKeys(upd[0].ticket), 'channel,claimedByName,ownerUnread,resolvedAt,status,_id'.split(',').sort().join(','));
    o1.close();
  });

  test('admin-only context note never reaches the restaurant room', async () => {
    await SupportTicket.deleteMany({});
    const o1 = connectStaff('owner');
    const asha = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    await Promise.all([connected(o1), connected(asha)]);
    await sleep(100);
    const bodies = [];
    o1.on('support:message', (p) => bodies.push(p.message.body));
    await svc.ownerSend({ restaurantId: rid, user: owner, body: 'hello', clientMsgId: 'c1', context: { route: '/orders', appVersion: '1', userAgent: 'UA' } });
    await sleep(200);
    assert.deepEqual(bodies, ['hello']);
    assert.ok(!bodies.some((b) => b.startsWith('Context')));
    o1.close(); asha.close();
  });

  test('notifier never throws or rejects on a bad payload', async () => {
    const { supportNotifier } = await import('./support.socket.js');
    assert.doesNotThrow(() => supportNotifier('message', { ticket: { _id: 'x', restaurantId: null }, message: null }));
    assert.doesNotThrow(() => supportNotifier('nope', {}));
    assert.doesNotThrow(() => supportNotifier('claimed'));
    assert.equal(supportNotifier('message', { ticket: { _id: 'x' } }), undefined);
  });

  test('watch requires claimant; release evicts the old claimant from the ticket room', async () => {
    await SupportTicket.deleteMany({});
    const asha = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    const ravi = connectAdmin(adminCookie(raviId, 'sales', ['support_chat']));
    await Promise.all([connected(asha), connected(ravi)]);
    const { ticket } = await svc.ownerSend({ restaurantId: rid, user: owner, body: 'help', clientMsgId: 'w1' });
    const denied = await ravi.emitWithAck('support:watch', { ticketId: String(ticket._id) });
    assert.equal(denied.ok, false);
    const claimedP = once(ravi, 'pool:ticket_claimed');
    await svc.claim({ ticketId: ticket._id, admin: { id: ashaId, name: 'Asha', role: 'support' } });
    const { row } = await claimedP;
    assert.equal(row.claimedByName, 'Asha');
    assert.equal(row.lastMessagePreview, undefined);
    assert.equal(row.subject, undefined);
    const ok = await asha.emitWithAck('support:watch', { ticketId: String(ticket._id) });
    assert.equal(ok.ok, true);
    const got = once(asha, 'support:message');
    await svc.ownerSend({ restaurantId: rid, user: owner, body: 'more', clientMsgId: 'w2' });
    await got;
    await svc.release({ ticketId: ticket._id, admin: { id: ashaId, name: 'Asha', role: 'support' } });
    await sleep(100);
    let stillGetting = false;
    asha.on('support:message', (p) => { if (p.message?.body === 'after release') stillGetting = true; });
    await svc.ownerSend({ restaurantId: rid, user: owner, body: 'after release', clientMsgId: 'w3' });
    await sleep(200);
    assert.equal(stillGetting, false);
    asha.close(); ravi.close();
  });

  test('reassign evicts the previous claimant and notifies the new one', async () => {
    await SupportTicket.deleteMany({});
    const asha = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    const ravi = connectAdmin(adminCookie(raviId, 'sales', ['support_chat']));
    await Promise.all([connected(asha), connected(ravi)]);
    const { ticket } = await svc.ownerSend({ restaurantId: rid, user: owner, body: 'help', clientMsgId: 'r1' });
    await svc.claim({ ticketId: ticket._id, admin: { id: ashaId, name: 'Asha', role: 'support' } });
    assert.equal((await asha.emitWithAck('support:watch', { ticketId: String(ticket._id) })).ok, true);
    const assigned = once(ravi, 'support:assigned_to_you');
    await svc.reassign({ ticketId: ticket._id, admin: { id: String(new mongoose.Types.ObjectId()), name: 'Root', role: 'root' }, toAdminId: raviId });
    const a = await assigned;
    assert.equal(a.row._id, String(ticket._id));
    let leaked = false;
    asha.on('support:message', (p) => { if (p.message?.body === 'post reassign') leaked = true; });
    await svc.ownerSend({ restaurantId: rid, user: owner, body: 'post reassign', clientMsgId: 'r2' });
    await sleep(200);
    assert.equal(leaked, false);
    asha.close(); ravi.close();
  });

  test('pool row for an unpopulated ticket carries the resolved restaurantName', async () => {
    await SupportTicket.deleteMany({});
    const Restaurant = (await import('../models/Restaurant.js')).default;
    const rid2 = new mongoose.Types.ObjectId();
    await Restaurant.collection.insertOne({ _id: rid2, name: 'Spice Route' });
    const asha = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    await connected(asha);
    const created = once(asha, 'pool:ticket_created');
    await svc.ownerSend({ restaurantId: String(rid2), user: owner, body: 'hi', clientMsgId: 'n1' });
    const { row } = await created;
    assert.equal(row.restaurantName, 'Spice Route');
    asha.close();
  });

  test('service stale event reaches the pool as pool:ticket_stale', async () => {
    await SupportTicket.deleteMany({});
    const asha = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    await connected(asha);
    const { ticket } = await svc.ownerSend({ restaurantId: String(new mongoose.Types.ObjectId()), user: owner, body: 'hi', clientMsgId: 'st1' });
    await SupportTicket.collection.updateOne({ _id: ticket._id }, { $set: { createdAt: new Date(Date.now() - 11 * 60000) } });
    const stale = once(asha, 'pool:ticket_stale');
    assert.equal((await svc.findStaleOpen(10)).length, 1);
    const { row } = await stale;
    assert.equal(String(row._id ?? row.id), String(ticket._id));
    asha.close();
  });

  test('watch re-checks the claimant after joining (release between check and join)', async () => {
    await SupportTicket.deleteMany({});
    const asha = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    await connected(asha);
    const { ticket } = await svc.ownerSend({ restaurantId: rid, user: owner, body: 'help', clientMsgId: 'x1' });
    await svc.claim({ ticketId: ticket._id, admin: { id: ashaId, name: 'Asha', role: 'support' } });
    // Reassign lands right after the first claimant read, before socket.join.
    const real = SupportTicket.findById;
    let first = true;
    SupportTicket.findById = function (...a) {
      const q = real.apply(this, a);
      if (!first) return q;
      first = false;
      return { select: () => ({ lean: async () => {
        const r = await q.select('claimedBy').lean();
        await SupportTicket.updateOne({ _id: ticket._id }, { claimedBy: raviId });
        return r;
      } }) };
    };
    let res;
    try { res = await asha.emitWithAck('support:watch', { ticketId: String(ticket._id) }); } finally { SupportTicket.findById = real; }
    assert.equal(res.ok, false);
    let leaked = false;
    asha.on('support:message', (p) => { if (p.message?.body === 'after race') leaked = true; });
    await svc.ownerSend({ restaurantId: rid, user: owner, body: 'after race', clientMsgId: 'x2' });
    await sleep(200);
    assert.equal(leaked, false);
    asha.close();
  });

  test('listOnlineAdmins de-duplicates by admin id', async () => {
    const { listOnlineAdmins } = await import('./support.socket.js');
    const a1 = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    const a2 = connectAdmin(adminCookie(ashaId, 'support', ['support_chat']));
    await Promise.all([connected(a1), connected(a2)]);
    const online = await listOnlineAdmins();
    assert.equal(online.filter((o) => o.id === ashaId).length, 1);
    a1.close(); a2.close();
  });
});
