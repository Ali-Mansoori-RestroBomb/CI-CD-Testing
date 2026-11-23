import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../../models/Restaurant.js';
import OpenQuestion from '../../../models/OpenQuestion.js';
import StaffVoiceSession from '../../../models/StaffVoiceSession.js';
import { onChefPromoted, startNoticeWhisper } from '../startNotice.js';
import { getChefQueue, __resetChefQueue } from '../chefQueue.instance.js';

const oid = () => String(new mongoose.Types.ObjectId());
const T = Date.UTC(2026, 9, 16, 12, 0, 0);
const settle = () => new Promise((r) => setTimeout(r, 200));

describe('K2 — start notice', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { __resetChefQueue(); await mongoose.disconnect(); await mem.stop(); });

  let n = 0;
  const makeRestaurant = (flags) => Restaurant.create({
    name: `SN ${++n}`, slug: `sn-${Date.now()}-${n}`, segment: 'restro',
    owner: { name: 'O', email: `sn${n}-${Date.now()}@t.com`, phone: '1', passwordHash: 'h' },
    flags,
  });

  async function setup({ flags = { posVoiceSpine: true, posVoiceKitchenQueue: true }, phase = 'pending', itemIds = [], session = 'live' } = {}) {
    const r = await makeRestaurant(flags);
    const entry = {
      id: 'q1', restaurantId: String(r._id), chefId: oid(), orderId: oid(), stationName: 'Tandoor',
      label: 'Table 4', items: [{ name: 'tandoor naan', qty: 4 }], itemIds, startedAt: new Date(T),
    };
    await OpenQuestion.create({
      restaurantId: entry.restaurantId, askedOf: entry.chefId, about: { orderId: entry.orderId, stationName: 'Tandoor' },
      expecting: 'item_ready', phase, nextAskAt: new Date(T + 1_800_000),
    });
    if (session) {
      await StaffVoiceSession.create({
        restaurantId: entry.restaurantId, staffId: entry.chefId, deviceId: `d-${entry.chefId}`,
        ...(session === 'disconnected' ? { disconnectedAt: new Date() } : {}),
      });
    }
    const said = [];
    const spine = { whisperer: { whisper: async (w) => { said.push(w); } } };
    const askAt = async () => (await OpenQuestion.findOne({ 'about.orderId': entry.orderId }).lean()).nextAskAt.getTime();
    return { entry, said, spine, askAt };
  }

  it('the whisper names the chef, the line, the order and its dishes', () => {
    assert.deepEqual(startNoticeWhisper({ chefId: 'c1', label: 'Table 4', items: [{ name: 'Naan', qty: 4 }] }), {
      staffId: 'c1', lineId: 'queue_start_next', params: { label: 'Table 4', items: [{ name: 'Naan', qty: 4 }] }, priority: 'routine',
    });
  });

  it('tells the chef to start, and asks once the dish\'s own prep time has passed', async () => {
    const { entry, said, spine, askAt } = await setup();
    await onChefPromoted(entry, { now: () => T, getSpine: () => spine, prepLookup: async () => new Map() });
    assert.equal(said.length, 1);
    assert.equal(said[0].staffId, entry.chefId);
    assert.equal(said[0].lineId, 'queue_start_next');
    assert.deepEqual(said[0].params, { label: 'Table 4', items: [{ name: 'tandoor naan', qty: 4 }] });
    assert.equal(said[0].priority, 'routine');
    // Pulled EARLIER than the 30-min punch estimate: the dish really started now.
    assert.equal(await askAt(), T + 600 * 1000);
  });

it('does not automatically whisper after Chhod do, but still re-times the next dish', async () => {
  const { entry, said, spine, askAt } = await setup();

  const discarded = [];
  spine.whisperer.discardDeferred = (staffId, lineId) => {
    discarded.push({ staffId, lineId });
    return 1;
  };

  await onChefPromoted(
    { ...entry, promotionReason: 'skipped' },
    {
      now: () => T,
      getSpine: () => spine,
      prepLookup: async () => new Map(),
    },
  );

  assert.equal(said.length, 0, 'skip must not trigger a second announcement');

  assert.deepEqual(discarded, [{
    staffId: entry.chefId,
    lineId: 'queue_start_next',
  }]);

  assert.equal(await askAt(), T + 600 * 1000);
});

  it('uses the dish\'s real prep time', async () => {
    const m5 = oid();
    const { entry, spine, askAt } = await setup({ itemIds: [m5] });
    await onChefPromoted(entry, { now: () => T, getSpine: () => spine, prepLookup: async () => new Map([[m5, 5]]) });
    assert.equal(await askAt(), T + 300 * 1000);
  });

  for (const flags of [{ posVoiceSpine: true }, { posVoiceKitchenQueue: true }, {}]) {
    it(`says nothing with flags ${JSON.stringify(flags)}, but still re-times`, async () => {
      const { entry, said, spine, askAt } = await setup({ flags });
      await onChefPromoted(entry, { now: () => T, getSpine: () => spine, prepLookup: async () => new Map() });
      assert.equal(said.length, 0);
      assert.equal(await askAt(), T + 600 * 1000);
    });
  }

  for (const session of [null, 'disconnected']) {
    it(`says nothing when the chef has no live voice session (${session || 'none'}), but still re-times`, async () => {
      const { entry, said, spine, askAt } = await setup({ session });
      await onChefPromoted(entry, { now: () => T, getSpine: () => spine, prepLookup: async () => new Map() });
      assert.equal(said.length, 0);
      assert.equal(await askAt(), T + 600 * 1000);
    });
  }

  it('says nothing when the voice spine is not up, but still re-times', async () => {
    const { entry, askAt } = await setup();
    await onChefPromoted(entry, { now: () => T, getSpine: () => null, prepLookup: async () => new Map() });
    assert.equal(await askAt(), T + 600 * 1000);
  });

  it('a question the backup estimate already asked is left alone', async () => {
    const { entry, said, spine, askAt } = await setup({ phase: 'asked' });
    await onChefPromoted(entry, { now: () => T, getSpine: () => spine, prepLookup: async () => new Map() });
    assert.equal(await askAt(), T + 1_800_000);
    assert.equal(said.length, 1);
  });

  it('never throws — a failing whisper or lookup is logged', async () => {
    const { entry } = await setup();
    const spine = { whisperer: { whisper: async () => { throw new Error('tts down'); } } };
    await onChefPromoted(entry, { now: () => T, getSpine: () => spine, prepLookup: async () => { throw new Error('menu down'); } });
    await onChefPromoted(null);
    await onChefPromoted({ restaurantId: 'not-an-id', chefId: 'c', orderId: 'o', stationName: 'S' });
  });

  it('is wired into the Mongo-backed queue: closing the head re-times the next dish', async () => {
    __resetChefQueue();
    const r = await makeRestaurant({ posVoiceSpine: true, posVoiceKitchenQueue: true });
    const restaurantId = String(r._id);
    const chefId = oid();
    const o1 = oid();
    const o2 = oid();
    await OpenQuestion.create({
      restaurantId, askedOf: chefId, about: { orderId: o2, stationName: 'Tandoor' },
      expecting: 'item_ready', phase: 'pending', nextAskAt: new Date(Date.now() + 3_600_000),
    });
    const queue = getChefQueue();
    await queue.enqueue({ restaurantId, chefId, orderId: o1, stationName: 'Tandoor', items: [] });
    await queue.enqueue({ restaurantId, chefId, orderId: o2, stationName: 'Tandoor', items: [] });
    const before = Date.now();
    await queue.closeStation({ orderId: o1, stationName: 'Tandoor' }, 'done');
    await settle();
    const at = (await OpenQuestion.findOne({ 'about.orderId': o2 }).lean()).nextAskAt.getTime();
    assert.ok(at >= before + 600_000 && at <= Date.now() + 600_000, `re-timed to ~now + 10 min, got ${at - before} ms`);
  });
});
