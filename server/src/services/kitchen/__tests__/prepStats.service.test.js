import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createPrepStats } from '../prepStats.service.js';

function fakeStore(initial = {}) {
  const data = new Map(Object.entries(initial)); // rid -> { miid -> {avgPrepSec,sampleCount} }
  return {
    persisted: data,
    load: async (rid) => new Map(Object.entries(data.get(rid) || {})),
    persist: async (rid, miid, stat) => {
      if (!data.has(rid)) data.set(rid, {});
      data.get(rid)[miid] = stat;
    },
  };
}

describe('createPrepStats', () => {
  it('getPrepSecMap returns learned avg, else fallback', async () => {
    const store = fakeStore({ r1: { a: { avgPrepSec: 240, sampleCount: 5 } } });
    const stats = createPrepStats(store);
    const sec = await stats.getPrepSecMap('r1', () => 600);
    assert.equal(sec('a'), 240);
    assert.equal(sec('zzz'), 600); // unknown -> fallback fn
  });

  it('recordOrderCompletion updates the running avg and persists', async () => {
    const store = fakeStore();
    const stats = createPrepStats(store);
    const order = { items: [{ menuItemId: 'a', quantity: 1 }] };
    const seed = () => 200;
    await stats.recordOrderCompletion('r1', order, 200, seed); // first sample -> 200
    await stats.recordOrderCompletion('r1', order, 400, seed); // avg(200,400) -> 300
    const sec = await stats.getPrepSecMap('r1', () => 600);
    assert.equal(Math.round(sec('a')), 300);
    const counts = await stats.getSampleCounts('r1');
    assert.equal(counts('a'), 2);
    assert.equal(store.persisted.get('r1').a.sampleCount, 2);
  });

  it('ignores non-positive actuals', async () => {
    const store = fakeStore();
    const stats = createPrepStats(store);
    await stats.recordOrderCompletion('r1', { items: [{ menuItemId: 'a', quantity: 1 }] }, 0, () => 200);
    const counts = await stats.getSampleCounts('r1');
    assert.equal(counts('a'), 0);
  });

  it('skips stale/abandoned orders (>2h preparing→ready)', async () => {
    const store = fakeStore();
    const stats = createPrepStats(store);
    await stats.recordOrderCompletion('r1', { items: [{ menuItemId: 'a', quantity: 1 }] }, 9000, () => 200); // >7200
    const counts = await stats.getSampleCounts('r1');
    assert.equal(counts('a'), 0);
  });

  it('clamps a per-unit sample to <=30 min', async () => {
    const store = fakeStore();
    const stats = createPrepStats(store);
    await stats.recordOrderCompletion('r1', { items: [{ menuItemId: 'a', quantity: 1 }] }, 3000, () => 200); // per-unit 3000 -> clamp 1800
    const sec = await stats.getPrepSecMap('r1', () => 600);
    assert.equal(sec('a'), 1800);
  });

  it('loads each restaurant only once under concurrent first access', async () => {
    let loadCalls = 0;
    const stats = createPrepStats({
      load: async () => { loadCalls++; return new Map(); },
      persist: async () => {},
    });
    // two first-access calls fired before awaiting either -> must share one load
    await Promise.all([
      stats.getPrepSecMap('r1', () => 600),
      stats.getSampleCounts('r1'),
    ]);
    assert.equal(loadCalls, 1);
  });

  it('evicts the cache on load rejection so the next call retries', async () => {
    let calls = 0;
    const stats = createPrepStats({
      load: async () => { calls++; if (calls === 1) throw new Error('boom'); return new Map(); },
      persist: async () => {},
    });
    await assert.rejects(() => stats.getSampleCounts('r1'));
    const counts = await stats.getSampleCounts('r1'); // must retry load, not return the poisoned promise
    assert.equal(calls, 2);
    assert.equal(counts('x'), 0);
  });
});
