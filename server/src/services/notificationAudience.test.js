import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Notification, svc, ctrl;
const RID = new mongoose.Types.ObjectId();

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Notification = (await import('../models/Notification.js')).default;
  svc = await import('./notification.service.js');
  ctrl = await import('../controllers/notification.controller.js');
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });
beforeEach(() => Notification.deleteMany({}));

const emits = [];
const io = { to: (room) => ({ emit: (event, payload) => emits.push({ room, event, payload }) }) };
const mockRes = () => ({ body: null, statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const req = (role, extra = {}) => ({
  params: { restaurantId: String(RID), ...extra.params },
  query: extra.query || {},
  user: { id: 'u1', role, restaurantId: String(RID) },
  app: { get: () => io },
});
const next = (e) => { if (e) throw e; };

async function seed() {
  const ownerOnly = await svc.createNotification(io, {
    restaurantId: RID, type: 'ops_case_pending_owner', title: 'Penalty to decide: Mgr', refId: new mongoose.Types.ObjectId(),
  });
  const everyone = await svc.createNotification(io, {
    restaurantId: RID, type: 'ops_case_pending', title: 'Penalty to decide: Cook', refId: new mongoose.Types.ObjectId(),
  });
  return { ownerOnly, everyone };
}

const list = async (role, query) => {
  const res = mockRes();
  await ctrl.list(req(role, { query }), res, next);
  return res.body.notifications.map((n) => n.type).sort();
};

test('ops_case_pending_owner is stored with audienceRoles [owner]; ordinary types have none', async () => {
  const { ownerOnly, everyone } = await seed();
  assert.deepEqual([...ownerOnly.audienceRoles], ['owner']);
  assert.equal(everyone.audienceRoles, undefined);
});

test('a manager listing notifications does not see an owner-only row; the owner does', async () => {
  await seed();
  assert.deepEqual(await list('manager'), ['ops_case_pending']);
  assert.deepEqual(await list('owner'), ['ops_case_pending', 'ops_case_pending_owner']);
  assert.deepEqual(await list('cashier'), ['ops_case_pending']);
});

test('unread counts match per role', async () => {
  await seed();
  assert.equal((await list('manager', { status: 'unread' })).length, 1);
  assert.equal((await list('owner', { status: 'unread' })).length, 2);
});

test('a manager mark-all-read leaves the owner-only row unread', async () => {
  await seed();
  await ctrl.readAll(req('manager'), mockRes(), next);
  assert.deepEqual(await list('owner', { status: 'unread' }), ['ops_case_pending_owner']);
});

test('a manager cannot mark an owner-only row read by id', async () => {
  const { ownerOnly } = await seed();
  await ctrl.read(req('manager', { params: { id: String(ownerOnly._id) } }), mockRes(), next);
  assert.equal((await Notification.findById(ownerOnly._id)).status, 'unread');
});

test('an owner-only notification is not emitted to the restaurant room', async () => {
  emits.length = 0;
  await seed();
  const types = emits.filter((e) => e.event === 'notification:new').map((e) => e.payload.type);
  assert.deepEqual(types, ['ops_case_pending']);
});
