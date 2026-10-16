// server/src/services/kitchen/__tests__/askTiming.test.js
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import OpenQuestion from '../../../models/OpenQuestion.js';
import { prepMinByIds, pushAskNoEarlierThan, setAskAt } from '../askTiming.js';

const oid = () => String(new mongoose.Types.ObjectId());
const T = Date.UTC(2026, 9, 16, 12, 0, 0);

const fakeMenu = (rows) => {
  const calls = [];
  return {
    calls,
    find(q) {
      calls.push(q);
      return { select: () => ({ lean: async () => rows.filter((r) => q._id.$in.includes(String(r._id))) }) };
    },
  };
};

describe('K2 — ask timing', () => {
  let mem;
  before(async () => { mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } }); await mongoose.connect(mem.getUri()); });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });

  const ask = async (extra = {}) => {
    const key = { restaurantId: oid(), orderId: oid(), stationName: 'Tandoor' };
    await OpenQuestion.create({
      restaurantId: key.restaurantId, askedOf: oid(),
      about: { orderId: key.orderId, stationName: key.stationName },
      expecting: 'item_ready', phase: 'pending', nextAskAt: new Date(T + 120_000), ...extra,
    });
    return key;
  };
  const askAt = async (key) => (await OpenQuestion.findOne({ 'about.orderId': key.orderId }).lean()).nextAskAt.getTime();

  it('prep minutes by menu item id', async () => {
    const m1 = oid();
    const m2 = oid();
    const menu = fakeMenu([{ _id: m1, prepTime: 20 }, { _id: m2, prepTime: 5 }]);
    const got = await prepMinByIds([m1, m2, m1], menu);
    assert.equal(got.get(m1), 20);
    assert.equal(got.get(m2), 5);
    assert.deepEqual(menu.calls[0]._id.$in.sort(), [m1, m2].sort());
  });

  it('non-ObjectId ids are skipped, and nothing valid means no query', async () => {
    const menu = fakeMenu([]);
    const got = await prepMinByIds(['i1', null, 'abcdefghijkl'], menu);
    assert.equal(got.size, 0);
    assert.equal(menu.calls.length, 0);
  });

  it('pushes a pending ask later', async () => {
    const key = await ask();
    assert.equal(await pushAskNoEarlierThan(key, T + 900_000), true);
    assert.equal(await askAt(key), T + 900_000);
  });

  it('never pulls a pending ask earlier', async () => {
    const key = await ask({ nextAskAt: new Date(T + 3_600_000) });
    assert.equal(await pushAskNoEarlierThan(key, T + 900_000), false);
    assert.equal(await askAt(key), T + 3_600_000);
  });

  it('leaves a question already asked alone', async () => {
    const key = await ask({ phase: 'asked' });
    assert.equal(await pushAskNoEarlierThan(key, T + 900_000), false);
    assert.equal(await setAskAt(key, T + 900_000), false);
    assert.equal(await askAt(key), T + 120_000);
  });

  it('setAskAt can move a pending ask earlier', async () => {
    const key = await ask({ nextAskAt: new Date(T + 1_800_000) });
    assert.equal(await setAskAt(key, T + 300_000), true);
    assert.equal(await askAt(key), T + 300_000);
  });

  it('only the question for that station moves', async () => {
    const key = await ask();
    await OpenQuestion.create({
      restaurantId: key.restaurantId, askedOf: oid(), about: { orderId: key.orderId, stationName: 'Curry' },
      expecting: 'item_ready', phase: 'pending', nextAskAt: new Date(T + 120_000),
    });
    await pushAskNoEarlierThan(key, T + 900_000);
    const curry = await OpenQuestion.findOne({ 'about.orderId': key.orderId, 'about.stationName': 'Curry' }).lean();
    assert.equal(curry.nextAskAt.getTime(), T + 120_000);
  });
});
