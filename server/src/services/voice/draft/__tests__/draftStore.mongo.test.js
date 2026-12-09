import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { makeDraftStore } from '../draftStore.js';
import { makeTurnLog } from '../turnLog.js';

describe('draftStore + turnLog against Mongo', () => {
  let mongod, VoiceDraft, VoiceTurn, store, clock;
  const rid = new mongoose.Types.ObjectId();
  const table = { _id: new mongoose.Types.ObjectId(), tableNumber: 4, isAc: true };
  const line = (n = 1) => ({ lineId: `L${n}`, menuItemId: String(new mongoose.Types.ObjectId()), name: 'Naan', qty: n });

  before(async () => {
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    VoiceDraft = (await import('../../../../models/VoiceDraft.js')).default;
    VoiceTurn = (await import('../../../../models/VoiceTurn.js')).default;
    await VoiceDraft.syncIndexes();
    await VoiceTurn.syncIndexes();
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await VoiceDraft.deleteMany({});
    await VoiceTurn.deleteMany({});
    clock = new Date('2026-10-15T12:00:00Z');
    store = makeDraftStore({ VoiceDraft, now: () => clock });
  });

  it('opens, finds again by device, and hands back string ids', async () => {
    const d = await store.open({ restaurantId: rid, deviceId: 'dev-1', staffId: 's1', table });
    assert.equal(typeof d._id, 'string');
    assert.equal(d.tableNumber, 4);
    assert.equal(d.isAc, true);
    const again = await store.active(rid, 'dev-1');
    assert.equal(again._id, d._id);
    assert.equal(await store.active(rid, 'dev-2'), null);
  });

  it('holds at most one active draft per device — the index, not the caller', async () => {
    await store.open({ restaurantId: rid, deviceId: 'dev-1', table });
    await assert.rejects(store.open({ restaurantId: rid, deviceId: 'dev-1', table }), { code: 'DRAFT_CONFLICT' });
  });

  it('replaces an empty draft but never one with a dish on it', async () => {
    const a = await store.open({ restaurantId: rid, deviceId: 'dev-1', table });
    const b = await store.open({ restaurantId: rid, deviceId: 'dev-1', table: { ...table, tableNumber: 7 }, replacing: a });
    assert.equal((await store.active(rid, 'dev-1'))._id, b._id);

    await store.saveLines(b, [line()]);
    await assert.rejects(
      store.open({ restaurantId: rid, deviceId: 'dev-1', table, replacing: b }),
      { code: 'DRAFT_CONFLICT' },
    );
    assert.equal((await store.active(rid, 'dev-1')).lines.length, 1);
  });

  it('refuses a line write from a stale read, so two racing turns cannot drop a dish', async () => {
    const d = await store.open({ restaurantId: rid, deviceId: 'dev-1', table });
    const saved = await store.saveLines(d, [line(1)]);
    assert.equal(saved.rev, 1);
    assert.equal(typeof saved.lines[0].menuItemId, 'string');
    await assert.rejects(store.saveLines(d, [line(2)]), { code: 'DRAFT_CONFLICT' });
  });

  it('lets exactly one of two concurrent punches through', async () => {
    const d = await store.saveLines(await store.open({ restaurantId: rid, deviceId: 'dev-1', table }), [line()]);
    const [a, b] = await Promise.all([store.beginPunch(d), store.beginPunch(d)]);
    assert.equal([a, b].filter(Boolean).length, 1);
  });

  it('will not punch an empty draft', async () => {
    const d = await store.open({ restaurantId: rid, deviceId: 'dev-1', table });
    assert.equal(await store.beginPunch(d), null);
  });

  it('a finished punch frees the device and is remembered as recently punched', async () => {
    const d = await store.saveLines(await store.open({ restaurantId: rid, deviceId: 'dev-1', table }), [line()]);
    const p = await store.beginPunch(d);
    const orderId = new mongoose.Types.ObjectId();
    await store.finishPunch(p, { orderId, orderNumber: 'ORD-0007' });
    assert.equal(await store.active(rid, 'dev-1'), null);
    const recent = await store.recentlyPunched(rid, 'dev-1');
    assert.equal(recent.orderNumber, 'ORD-0007');
    clock = new Date(clock.getTime() + 11 * 60 * 1000);
    assert.equal(await store.recentlyPunched(rid, 'dev-1'), null);
  });

  it('a failed punch reopens the draft with its lines and the reason', async () => {
    const d = await store.saveLines(await store.open({ restaurantId: rid, deviceId: 'dev-1', table }), [line()]);
    const back = await store.failPunch(await store.beginPunch(d), 'Valid tableId required');
    assert.equal(back.status, 'open');
    assert.equal(back.punchError, 'Valid tableId required');
    assert.equal(back.lines.length, 1);
    assert.ok(await store.beginPunch(back), 'it can be punched again');
  });

  it('releases a punch that never finished instead of pinning the device', async () => {
    const d = await store.saveLines(await store.open({ restaurantId: rid, deviceId: 'dev-1', table }), [line()]);
    await store.beginPunch(d);
    store = makeDraftStore({ VoiceDraft, now: () => new Date(Date.now() + 3 * 60 * 1000) });
    assert.equal(await store.active(rid, 'dev-1'), null);
    const row = await VoiceDraft.findById(d._id).lean();
    assert.equal(row.status, 'abandoned');
    assert.equal(row.punchError, 'punch did not finish');
  });

  it('abandons on purpose', async () => {
    const d = await store.open({ restaurantId: rid, deviceId: 'dev-1', table });
    await store.abandon(d);
    assert.equal(await store.active(rid, 'dev-1'), null);
  });

  describe('turnLog', () => {
    it('runs a new turn, replays a finished one, and holds off a duplicate in flight', async () => {
      const log = makeTurnLog({ VoiceTurn });
      assert.deepEqual(await log.begin(rid, 'dev-1', 't1'), { state: 'fresh' });
      assert.deepEqual(await log.begin(rid, 'dev-1', 't1'), { state: 'in_flight' });
      await log.finish(rid, 'dev-1', 't1', { turnId: 't1', speak: [] });
      assert.deepEqual(await log.begin(rid, 'dev-1', 't1'), { state: 'replay', response: { turnId: 't1', speak: [] } });
    });

    it('scopes ids per device', async () => {
      const log = makeTurnLog({ VoiceTurn });
      await log.begin(rid, 'dev-1', 't1');
      assert.deepEqual(await log.begin(rid, 'dev-2', 't1'), { state: 'fresh' });
    });

    it('lets a retry run again after the first attempt was dropped', async () => {
      const log = makeTurnLog({ VoiceTurn });
      await log.begin(rid, 'dev-1', 't1');
      await log.drop(rid, 'dev-1', 't1');
      assert.deepEqual(await log.begin(rid, 'dev-1', 't1'), { state: 'fresh' });
    });

    it('takes over a claim a crashed request left pending', async () => {
      await makeTurnLog({ VoiceTurn }).begin(rid, 'dev-1', 't1');
      const later = makeTurnLog({ VoiceTurn, now: () => new Date(Date.now() + 2 * 60 * 1000) });
      assert.deepEqual(await later.begin(rid, 'dev-1', 't1'), { state: 'fresh' });
    });
  });
});
