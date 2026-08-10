import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Server } from 'socket.io';
import { io as Client } from 'socket.io-client';
import http from 'http';

/**
 * The board is push-driven: without the socket a TV would sit on a stale screen
 * until its next poll. The device token is the only credential it has, so the
 * handshake has to take it — and take it no further than the staff room for its
 * own restaurant.
 */
describe('order.socket — kdsToken auth via kdsDevices[]', () => {
  let mongod, Restaurant, attachOrderSocket, httpServer, ioServer, port, restaurant;
  const open = [];

  /** Connect and settle: resolves once the server has had time to reject. */
  async function connect(auth) {
    const client = Client(`http://localhost:${port}`, { auth, reconnection: false, transports: ['websocket'] });
    open.push(client);
    const connected = await new Promise((resolve, reject) => {
      let up = false;
      client.on('connect', () => { up = true; });
      client.on('disconnect', () => resolve(false));
      client.on('connect_error', reject);
      setTimeout(() => resolve(up), 500);
    });
    return { client, connected };
  }

  const idsIn = async (room) => (await ioServer.in(room).fetchSockets()).map((s) => s.id);

  /** Poll for a room to fill rather than sleeping a fixed amount — the join is
   *  server-side and asynchronous, and a fixed wait flakes on a loaded box. */
  async function idsInEventually(room, { deadlineMs = 2000 } = {}) {
    const deadline = Date.now() + deadlineMs;
    let ids = await idsIn(room);
    while (!ids.length && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
      ids = await idsIn(room);
    }
    return ids;
  }

  before(async () => {
    process.env.JWT_SECRET = 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ({ attachOrderSocket } = await import('./order.socket.js'));
    httpServer = http.createServer();
    ioServer = new Server(httpServer);
    attachOrderSocket(ioServer);
    await new Promise((resolve) => httpServer.listen(0, resolve));
    port = httpServer.address().port;
  });

  after(async () => {
    for (const c of open) c.disconnect();
    ioServer.close();
    httpServer.close();
    await mongoose.disconnect();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Restaurant.deleteMany({});
    restaurant = await Restaurant.create({
      name: 'KDS Cafe', slug: 'kds-sock-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true },
      kdsDevices: [{ token: 'kds-sock-token', deviceId: 'tv-1', platform: 'android_tv' }],
    });
  });

  test('a paired screen joins its own room and NOT the shared one', async () => {
    const { client, connected } = await connect({ kdsToken: 'kds-sock-token' });
    assert.equal(connected, true, 'a paired screen must stay connected');
    assert.deepEqual(await idsIn(`kds:${restaurant._id}`), [client.id]);
    // Asserted on membership, not on a received event: the shared room carries
    // eighteen event families and the guarantee has to hold for the nineteenth
    // that someone adds without reading any of this.
    assert.deepEqual(await idsIn(`restaurant:${restaurant._id}`), [], 'a screen must never be in the shared room');
    client.disconnect();
  });

  test('an unknown kdsToken is disconnected and joins nothing', async () => {
    const { connected } = await connect({ kdsToken: 'not-a-screen' });
    assert.equal(connected, false);
    assert.deepEqual(await idsIn(`restaurant:${restaurant._id}`), []);
  });

  test('a revoked screen cannot reconnect', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $pull: { kdsDevices: { deviceId: 'tv-1' } } });
    const { connected } = await connect({ kdsToken: 'kds-sock-token' });
    assert.equal(connected, false);
  });

  test('a screen registers itself as the kds screen for ring broadcasts', async () => {
    const { client } = await connect({ kdsToken: 'kds-sock-token' });
    client.emit('screen:register', { screen: 'kds' });
    assert.deepEqual(await idsInEventually(`screen:${restaurant._id}:kds`), [client.id]);
    client.disconnect();
  });

  test("a screen's token never lands it in another outlet's room", async () => {
    const other = await Restaurant.create({
      name: 'Other Diner', slug: 'kds-sock-b-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O2', email: `o2${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      kdsDevices: [{ token: 'other-sock-token', deviceId: 'tv-2', platform: 'android_tv' }],
    });
    const { client } = await connect({ kdsToken: 'kds-sock-token' });
    assert.deepEqual(await idsIn(`restaurant:${other._id}`), []);
    client.disconnect();
  });

  test('a handshake with no credential at all is still disconnected', async () => {
    const { connected } = await connect({});
    assert.equal(connected, false);
  });

  // ─────────────────────────────────────────────── what a screen may overhear

  /**
   * The shared restaurant room is not a permission level — it carries eighteen
   * different events, including the printed bill. These pin the rooms a device
   * is kept OUT of; the emit sites for those events target them.
   */
  test('a screen is not in the staff room, so billing and inventory traffic misses it', async () => {
    const { client } = await connect({ kdsToken: 'kds-sock-token' });
    assert.deepEqual(await idsIn(`staff:${restaurant._id}`), [], 'a screen must never be in the staff room');
    assert.deepEqual(await idsIn(`kds:${restaurant._id}`), [client.id], 'it has its own room instead');
    client.disconnect();
  });

  test('a screen is not in the print-agent room, so the ESC/POS bill misses it', async () => {
    const { client } = await connect({ kdsToken: 'kds-sock-token' });
    assert.deepEqual(await idsIn(`agents:${restaurant._id}`), []);
    client.disconnect();
  });

  /**
   * The other half of moving those events: if staff sessions did not join the
   * new room, `payment:completed`, `inventory:par_accepted` and
   * `bill:acknowledged` would silently stop reaching the dashboard. Same #28
   * gate as the shared room, so no human's subscriptions change.
   */
  test('a staff session joins the staff room as well as the shared one', async () => {
    const { signToken } = await import('../services/auth.service.js');
    const jwt = signToken({ id: String(new mongoose.Types.ObjectId()), role: 'manager', restaurantId: String(restaurant._id) });
    const { client, connected } = await connect({ token: jwt });
    assert.equal(connected, true);
    assert.deepEqual(await idsIn(`restaurant:${restaurant._id}`), [client.id]);
    assert.deepEqual(await idsIn(`staff:${restaurant._id}`), [client.id], 'billing traffic must still reach staff');
    client.disconnect();
  });

  test('a member whose ticks exclude Orders joins neither room', async () => {
    const { signToken } = await import('../services/auth.service.js');
    const jwt = signToken({
      id: String(new mongoose.Types.ObjectId()), role: 'supervisor',
      restaurantId: String(restaurant._id), modulePerms: ['menu'],
    });
    const { client } = await connect({ token: jwt });
    assert.deepEqual(await idsIn(`restaurant:${restaurant._id}`), []);
    assert.deepEqual(await idsIn(`staff:${restaurant._id}`), [], 'the #28 gate still governs both');
    client.disconnect();
  });

  test('a print agent is in the print-agent room and not the staff room', async () => {
    await Restaurant.updateOne(
      { _id: restaurant._id },
      { $set: { printAgents: [{ token: 'agent-tok', platform: 'windows', createdAt: new Date() }] } },
    );
    const { client, connected } = await connect({ agentToken: 'agent-tok' });
    assert.equal(connected, true);
    assert.deepEqual(await idsIn(`agents:${restaurant._id}`), [client.id], 'print jobs must still reach it');
    assert.deepEqual(await idsIn(`staff:${restaurant._id}`), []);
    client.disconnect();
  });

  // ──────────────────────────────────────────── what actually reaches a board

  /** Collect events by name on a client until `waitMs` of quiet. */
  function record(client, names) {
    const seen = new Map();
    for (const n of names) client.on(n, (p) => seen.set(n, p ?? null));
    return seen;
  }
  const settle = () => new Promise((r) => setTimeout(r, 150));

  /**
   * The pairwise check: every board event has to arrive at BOTH a dashboard and
   * a screen. A site missed in the conversion shows up here as a screen that
   * never hears one of the four — which is the whole reason the mirror was made
   * additive first and the screen moved out of the shared room last.
   */
  for (const event of ['order:new', 'order:updated', 'menu:stock_update', 'menu:availability_changed']) {
    test(`${event} reaches both a staff session and a screen`, async () => {
      const { signToken } = await import('../services/auth.service.js');
      const jwt = signToken({ id: String(new mongoose.Types.ObjectId()), role: 'manager', restaurantId: String(restaurant._id) });
      const staff = await connect({ token: jwt });
      const screen = await connect({ kdsToken: 'kds-sock-token' });
      const staffSeen = record(staff.client, [event]);
      const screenSeen = record(screen.client, [event]);

      const { emitToBoards } = await import('./rooms.js');
      emitToBoards(ioServer, String(restaurant._id), event, { hello: event });
      await settle();

      assert.deepEqual(staffSeen.get(event), { hello: event }, `the dashboard must still get ${event}`);
      assert.deepEqual(screenSeen.get(event), { hello: event }, `the board must get ${event}`);
      staff.client.disconnect();
      screen.client.disconnect();
    });
  }

  /**
   * The other half of the guarantee, written down executably: everything else
   * on the shared room stops at the dashboard. These are the exact events still
   * emitted straight to `restaurant:${rid}` — a screen hears none of them.
   */
  const OPERATIONAL_EVENTS = [
    'order:ready', 'table:updated', 'staff:call', 'room:order_pending',
    'restaurant:announcement', 'order:pending_approval', 'bill:requested', 'menu:item_updated',
  ];
  test('nothing else on the shared room reaches a screen', async () => {
    const { signToken } = await import('../services/auth.service.js');
    const jwt = signToken({ id: String(new mongoose.Types.ObjectId()), role: 'manager', restaurantId: String(restaurant._id) });
    const staff = await connect({ token: jwt });
    const screen = await connect({ kdsToken: 'kds-sock-token' });
    const staffSeen = record(staff.client, OPERATIONAL_EVENTS);
    const screenSeen = record(screen.client, OPERATIONAL_EVENTS);

    for (const e of OPERATIONAL_EVENTS) ioServer.to(`restaurant:${restaurant._id}`).emit(e, { e });
    await settle();

    assert.deepEqual([...staffSeen.keys()].sort(), [...OPERATIONAL_EVENTS].sort(), 'the dashboard still gets all of them');
    assert.deepEqual([...screenSeen.keys()], [], 'the board gets none of them');
    staff.client.disconnect();
    screen.client.disconnect();
  });

  /**
   * The mirror is allow-listed by construction, so routing something new
   * through `emitToBoards` by mistake cannot leak it to a wall — it can only
   * fail to mirror it. This is what keeps the guarantee from depending on
   * everyone remembering which events are board events.
   */
  test('a non-board event pushed through emitToBoards still stops at the dashboard', async () => {
    const { signToken } = await import('../services/auth.service.js');
    const jwt = signToken({ id: String(new mongoose.Types.ObjectId()), role: 'manager', restaurantId: String(restaurant._id) });
    const staff = await connect({ token: jwt });
    const screen = await connect({ kdsToken: 'kds-sock-token' });
    const staffSeen = record(staff.client, ['payment:completed']);
    const screenSeen = record(screen.client, ['payment:completed']);

    const { emitToBoards } = await import('./rooms.js');
    emitToBoards(ioServer, String(restaurant._id), 'payment:completed', { amount: 4200 });
    await settle();

    assert.deepEqual(staffSeen.get('payment:completed'), { amount: 4200 });
    assert.equal(screenSeen.size, 0, 'not a board event, so it is not mirrored');
    staff.client.disconnect();
    screen.client.disconnect();
  });

  test('the printed bill reaches an agent and neither a screen nor the dashboard', async () => {
    await Restaurant.updateOne(
      { _id: restaurant._id },
      { $set: { printAgents: [{ token: 'agent-tok-2', platform: 'windows', createdAt: new Date() }] } },
    );
    const { signToken } = await import('../services/auth.service.js');
    const jwt = signToken({ id: String(new mongoose.Types.ObjectId()), role: 'manager', restaurantId: String(restaurant._id) });
    const agent = await connect({ agentToken: 'agent-tok-2' });
    const staff = await connect({ token: jwt });
    const screen = await connect({ kdsToken: 'kds-sock-token' });
    const agentSeen = record(agent.client, ['print:job']);
    const staffSeen = record(staff.client, ['print:job']);
    const screenSeen = record(screen.client, ['print:job']);

    const { agentRoom } = await import('./rooms.js');
    ioServer.to(agentRoom(String(restaurant._id))).emit('print:job', { payload: 'BASE64-ESCPOS-BILL' });
    await settle();

    assert.deepEqual(agentSeen.get('print:job'), { payload: 'BASE64-ESCPOS-BILL' }, 'the printer must still print');
    assert.equal(screenSeen.size, 0, 'a TV on the wall must not receive the bill');
    assert.equal(staffSeen.size, 0);
    for (const c of [agent, staff, screen]) c.client.disconnect();
  });

  test('a screen still gets the aggregator ring through its screen room', async () => {
    const screen = await connect({ kdsToken: 'kds-sock-token' });
    const seen = record(screen.client, ['aggregator:ring']);
    screen.client.emit('screen:register', { screen: 'kds' });
    await idsInEventually(`screen:${restaurant._id}:kds`);

    const { getSocketEmitter } = await import('./order.socket.js');
    getSocketEmitter()(String(restaurant._id), 'aggregator:ring', { orderId: 'o1' });
    await settle();

    assert.deepEqual(seen.get('aggregator:ring'), { orderId: 'o1' }, 'the ring is screen-gated, not shared-room');
    screen.client.disconnect();
  });

  // ───────────────────────────────────────────────────────────── revocation

  /**
   * The handshake resolves the token once, at connect. Revocation is the only
   * control a device token has, and "cannot reconnect" is not the same property
   * as "is disconnected" — a TV powered on in a kitchen never reconnects on its
   * own, so without a targeted drop a revoked screen keeps the live feed for as
   * long as it stays plugged in.
   */
  test('revoking a screen drops the socket it already has open', async () => {
    const { client } = await connect({ kdsToken: 'kds-sock-token' });
    assert.deepEqual(await idsIn(`kds:${restaurant._id}`), [client.id]);

    const { disconnectKdsDevice } = await import('./order.socket.js');
    await Restaurant.updateOne({ _id: restaurant._id }, { $pull: { kdsDevices: { deviceId: 'tv-1' } } });
    const dropped = await disconnectKdsDevice(String(restaurant._id), 'kds-sock-token');

    assert.equal(dropped, 1);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(await idsIn(`kds:${restaurant._id}`), [], 'the live socket must be gone');
    assert.equal(client.connected, false);
  });

  test('revoking one screen leaves the other screens in the kitchen alone', async () => {
    await Restaurant.updateOne(
      { _id: restaurant._id },
      { $push: { kdsDevices: { token: 'second-screen', deviceId: 'tv-2', platform: 'android_tv' } } },
    );
    const first = await connect({ kdsToken: 'kds-sock-token' });
    const second = await connect({ kdsToken: 'second-screen' });

    const { disconnectKdsDevice } = await import('./order.socket.js');
    const dropped = await disconnectKdsDevice(String(restaurant._id), 'kds-sock-token');

    assert.equal(dropped, 1);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(await idsIn(`kds:${restaurant._id}`), [second.client.id], 'the pass screen keeps working');
    second.client.disconnect();
  });

  test('a revoke never reaches a staff session or another outlet', async () => {
    const other = await Restaurant.create({
      name: 'Other Diner', slug: 'kds-rev-' + Date.now() + Math.random().toString(36).slice(2, 6), orderType: 'delivery',
      owner: { name: 'O2', email: `o2${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      kdsDevices: [{ token: 'other-outlet-screen', deviceId: 'tv-x', platform: 'android_tv' }],
    });
    const mine = await connect({ kdsToken: 'kds-sock-token' });
    const theirs = await connect({ kdsToken: 'other-outlet-screen' });

    const { disconnectKdsDevice } = await import('./order.socket.js');
    // Same token value, wrong outlet: must drop nothing.
    assert.equal(await disconnectKdsDevice(String(other._id), 'kds-sock-token'), 0);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(mine.client.connected, true, "another outlet's revoke must not touch this screen");
    assert.equal(theirs.client.connected, true);
    mine.client.disconnect();
    theirs.client.disconnect();
  });
});
