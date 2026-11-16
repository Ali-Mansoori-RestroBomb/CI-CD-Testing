import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

/**
 * #265 Bug 4 (RDY-01): the kitchen marks an order ready and the captain hears
 * nothing.
 *
 * announceReady is called from every place an order goes ready — the status
 * PATCH (KDS tap, Orders page), the cafe board's DONE ALL, Chotu's own "ho
 * gaya", the course cron — so the call sites were never the gap. The notice
 * died inside it: it reached only a Chotu phone (a StaffVoiceSession), and a
 * captain running Chotu in the web app has no such session, so nothing ever
 * reached them. "Chotu on" is the voice routes' rule: posVoiceSpine AND posVoice.
 */
describe('announceReady — who hears that an order is ready', () => {
  let mongod, Restaurant, Staff, StaffVoiceSession, announceReady;
  let restaurant, captain, chef;

  /** Records io.to(room).emit(event, payload). */
  function fakeIo() {
    const sent = [];
    return { sent, to: (room) => ({ emit: (event, payload) => sent.push({ room, event, payload }) }) };
  }
  function fakeSpine() {
    const whispers = [];
    return { whispers, whisperer: { whisper: async (w) => { whispers.push(w); return { deferred: false }; } } };
  }

  const order = (over = {}) => ({
    _id: new mongoose.Types.ObjectId(),
    restaurantId: restaurant._id,
    orderNumber: 'ORD-2987',
    orderType: 'dine_in',
    tableNumber: 10,
    items: [{ name: 'Omelette', quantity: 1 }],
    punchedBy: captain._id,
    ...over,
  });

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../../../models/Restaurant.js')).default;
    Staff = (await import('../../../models/Staff.js')).default;
    StaffVoiceSession = (await import('../../../models/StaffVoiceSession.js')).default;
    ({ announceReady } = await import('./readyNotice.js'));
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  async function makeStore({ posVoice = true, spine = true } = {}) {
    restaurant = await Restaurant.create({
      name: 'Ready Cafe',
      slug: 'rdy-' + Date.now() + Math.random().toString(36).slice(2, 8),
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@test.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true, featureOverrides: { posVoice } },
      flags: { posVoiceSpine: spine },
    });
    captain = await Staff.create({ restaurantId: restaurant._id, email: `c${Math.random()}@t.com`, passwordHash: 'x', name: 'Cap', role: 'captain' });
    chef = await Staff.create({ restaurantId: restaurant._id, email: `k${Math.random()}@t.com`, passwordHash: 'x', name: 'Chef', role: 'kitchen' });
  }

  beforeEach(async () => {
    await Promise.all([Restaurant, Staff, StaffVoiceSession].map((M) => M.deleteMany({})));
  });

  test('Chotu on: the web app hears "Table 10 ka Omelette ready hai."', async () => {
    await makeStore();
    const io = fakeIo();
    const o = order();
    await announceReady(o, { readyBy: String(chef._id), io, spine: fakeSpine() });

    const notices = io.sent.filter((s) => s.event === 'chotu:order_ready');
    assert.equal(notices.length, 1, JSON.stringify(io.sent));
    const [n] = notices;
    assert.equal(n.room, `restaurant:${restaurant._id}`);
    assert.equal(n.payload.text, 'Table 10 ka Omelette ready hai.');
    assert.equal(n.payload.orderId, String(o._id));
    assert.equal(n.payload.punchedBy, String(captain._id), 'the client needs it to pick the captain');
    assert.equal(n.payload.readyBy, String(chef._id));
  });

  test('Chotu on: the punching captain on a Chotu phone is whispered to, urgently', async () => {
    await makeStore();
    await StaffVoiceSession.create({ restaurantId: restaurant._id, staffId: captain._id, deviceId: 'cap-phone' });
    await StaffVoiceSession.create({ restaurantId: restaurant._id, staffId: chef._id, deviceId: 'chef-phone' });
    const spine = fakeSpine();
    await announceReady(order(), { readyBy: String(chef._id), io: fakeIo(), spine });

    assert.equal(spine.whispers.length, 1, JSON.stringify(spine.whispers));
    assert.equal(spine.whispers[0].staffId, String(captain._id));
    assert.equal(spine.whispers[0].lineId, 'order_ready');
    assert.equal(spine.whispers[0].priority, 'urgent');
  });

  test('the spine flag without the plan feature is off — same rule as the voice routes', async () => {
    await makeStore({ posVoice: false, spine: true });
    const io = fakeIo();
    await announceReady(order(), { io, spine: fakeSpine() });
    assert.equal(io.sent.length, 0);
  });

  test('the plan feature without the spine flag is off — the flag is the master switch', async () => {
    await makeStore({ posVoice: true, spine: false });
    const io = fakeIo();
    await announceReady(order(), { io, spine: fakeSpine() });
    assert.equal(io.sent.length, 0);
  });

  test('a store without Chotu hears nothing', async () => {
    await makeStore({ posVoice: false, spine: false });
    const io = fakeIo();
    const spine = fakeSpine();
    await StaffVoiceSession.create({ restaurantId: restaurant._id, staffId: captain._id, deviceId: 'cap-phone' });
    await announceReady(order(), { io, spine });
    assert.equal(io.sent.length, 0);
    assert.equal(spine.whispers.length, 0);
  });

  test('a counter order is named by its token, not a table', async () => {
    await makeStore();
    const io = fakeIo();
    await announceReady(order({ orderType: 'counter', tableNumber: null, tokenNumber: 16 }), { io, spine: fakeSpine() });
    assert.equal(io.sent[0].payload.text, 'Token 16 ka Omelette ready hai.');
  });

  test('a notice that cannot be sent never throws into the status change', async () => {
    await makeStore();
    const io = { to: () => { throw new Error('socket down'); } };
    await assert.doesNotReject(announceReady(order(), { io, spine: fakeSpine() }));
  });
});
