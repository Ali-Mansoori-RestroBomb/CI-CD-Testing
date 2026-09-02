/**
 * Critical #1 — a punch that missed the hub must still reach it.
 *
 * On a hub origin `persistOp` falls back to IndexedDB when the hub post fails. That
 * IndexedDB belongs to the HUB origin: the cloud cannot see it (storage is
 * origin-scoped), the hub's `oplog.jsonl` does not contain it, and `syncNow()` used to
 * POST `/restaurants/:rid/offline/replay` — a route the hub does not implement, so its
 * catch-all answered 503 for ever. The money was simply gone, with no banner.
 *
 * These tests drive a REAL punch through the real outbox and the real `hubOps`, with
 * only storage, the origin marker and the two stores stubbed. Nothing here asserts
 * "a helper was called": the assertion is that the op's own envelope arrives at
 * `POST /api/v1/hub/ops`, and that the outbox is empty afterwards.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { store, isHubOriginMock, onlineRef, axiosPostMock } = vi.hoisted(() => ({
  store: new Map(),
  isHubOriginMock: vi.fn(() => true),
  onlineRef: { value: true },
  axiosPostMock: vi.fn(async () => ({ data: { results: [] } })),
}));

// A real (if tiny) store, not a spy: the point is that an op survives one module and
// is picked up by the next, exactly as IndexedDB would carry it.
vi.mock('../offlineDb.js', () => ({
  idbSet: async (_s, k, v) => { store.set(k, v); },
  idbAll: async () => [...store.values()],
  idbDel: async (_s, k) => { store.delete(k); },
}));
vi.mock('../offlineDevice.js', () => ({ getDeviceId: () => 'dev-1' }));
// Null, because that is what a device on a hub origin genuinely produces — the
// counter it reads is origin-scoped and empty there. The hub assigns the real one.
vi.mock('../offlineDeviceLabel.js', () => ({
  nextOfflineRef: async () => null,
  ensureDeviceLabel: async () => null,
}));
vi.mock('../../utils/businessDay.js', () => ({ businessToday: () => '2026-09-03' }));
vi.mock('../offlineCache.js', () => ({ readCache: async () => null }));
vi.mock('../hubOrigin.js', () => ({ isHubOrigin: (...a) => isHubOriginMock(...a) }));
vi.mock('../../store/connectionStore.js', () => ({
  useConnectionStore: {
    getState: () => ({
      online: onlineRef.value,
      setUnsyncedCount: () => {},
      setStuckCount: () => {},
    }),
    subscribe: () => () => {},
  },
}));
vi.mock('../../store/authStore.js', () => ({
  useAuthStore: { getState: () => ({ user: { restaurantId: 'r1' } }) },
}));
vi.mock('../../api/axiosInstance.js', () => ({ default: { post: (...a) => axiosPostMock(...a) } }));

import { queueWrite, allOps } from '../offlineOutbox.js';
import { syncNow, startHubDrainCadence, HUB_DRAIN_INTERVAL_MS } from '../offlineSync.js';

const punch = () => ({
  method: 'post',
  url: '/restaurants/r1/orders/manual',
  data: { orderType: 'counter', paymentMethod: 'cash', items: [{ menuItemId: 'm1', quantity: 4, price: 60 }] },
});

/** Every POST the page made, as { url, body }. */
let sent = [];
/** Queue of answers `fetch` gives, in order. A function may throw to simulate a dead hub. */
let answers = [];

const hubFetch = vi.fn(async (url, opts) => {
  sent.push({ url, body: JSON.parse(opts.body) });
  const next = answers.shift();
  if (typeof next === 'function') return next();
  return next ?? { ok: true, status: 200, json: async () => ({ seq: sent.length, ref: 'A-1' }) };
});

beforeEach(() => {
  store.clear();
  sent = [];
  answers = [];
  vi.clearAllMocks();
  isHubOriginMock.mockReturnValue(true);
  onlineRef.value = true;
  global.fetch = hubFetch;
});

describe('syncNow on a hub origin — Critical #1', () => {
  it('an op the hub missed is later delivered to POST /hub/ops, and leaves the outbox', async () => {
    // 1. The punch: the hub post fails (an AP association drop), so the op falls back
    //    to this device's own outbox exactly as it does today.
    answers = [() => { throw new TypeError('Failed to fetch'); }];
    const optimistic = await queueWrite(punch());
    expect(optimistic.offlineQueued).toBe(true);
    expect((await allOps()).length).toBe(1);

    // 2. The hub is back. The drain is what used to go to the cloud's replay route.
    sent = [];
    await syncNow();

    const hubPosts = sent.filter((s) => String(s.url).includes('/hub/ops'));
    expect(hubPosts).toHaveLength(1);
    expect(hubPosts[0].body).toMatchObject({
      opType: 'create_order',
      deviceId: 'dev-1',
      payload: { orderType: 'counter', paymentMethod: 'cash' },
    });
    expect(hubPosts[0].body.payload.items).toHaveLength(1);
    // Delivered means gone from the outbox — not left to be sent again for ever.
    expect(await allOps()).toEqual([]);
  });

  it('never posts the cloud replay route from a hub origin — the hub 503s it for ever', async () => {
    answers = [() => { throw new TypeError('Failed to fetch'); }];
    await queueWrite(punch());
    await syncNow();
    expect(axiosPostMock).not.toHaveBeenCalled();
  });

  it('a hub session that expired while ops were queued does not lose them', async () => {
    answers = [() => { throw new TypeError('Failed to fetch'); }];
    await queueWrite(punch());

    // The hub refuses: this browser's hub session is stale (401).
    sent = [];
    answers = [{ ok: false, status: 401, json: async () => ({ error: 'Not signed in' }) }];
    await syncNow();
    expect((await allOps()).length).toBe(1);

    // Signed back in — the same op goes through untouched.
    answers = [];
    await syncNow();
    expect(await allOps()).toEqual([]);
    expect(sent.filter((s) => String(s.url).includes('/hub/ops'))).toHaveLength(2);
  });

  it('drains in clientTs order, so a create always reaches the hub before its settle', async () => {
    answers = [
      () => { throw new TypeError('Failed to fetch'); },
      () => { throw new TypeError('Failed to fetch'); },
    ];
    await queueWrite(punch());
    await new Promise((r) => setTimeout(r, 2));
    await queueWrite({ method: 'post', url: '/restaurants/r1/orders/o1/settle', data: {} });

    sent = [];
    await syncNow();
    expect(sent.map((s) => s.body.opType)).toEqual(['create_order', 'settle']);
  });

  it('stops at the first op the hub could not take, so a settle never overtakes its create', async () => {
    answers = [
      () => { throw new TypeError('Failed to fetch'); },
      () => { throw new TypeError('Failed to fetch'); },
    ];
    await queueWrite(punch());
    await new Promise((r) => setTimeout(r, 2));
    await queueWrite({ method: 'post', url: '/restaurants/r1/orders/o1/settle', data: {} });

    sent = [];
    answers = [() => { throw new TypeError('Failed to fetch'); }];
    await syncNow();
    expect(sent).toHaveLength(1);
    expect((await allOps()).length).toBe(2);
  });

  /**
   * IMPORTANT #2 leans on Critical #1 being in the same batch: giving up on a wedged
   * hub after 5s is only safe if the op that fell back actually gets there later.
   * This drives that whole chain — timeout, fallback, drain — end to end.
   */
  it('a punch abandoned on a wedged hub after 5s still reaches /hub/ops on the next drain', async () => {
    vi.useFakeTimers();
    try {
      global.fetch = vi.fn((_url, opts) => new Promise((_resolve, reject) => {
        opts?.signal?.addEventListener?.('abort', () => reject(new Error('The operation was aborted')));
      }));
      const punching = queueWrite(punch());
      await vi.advanceTimersByTimeAsync(5000);
      await punching;
    } finally { vi.useRealTimers(); }

    expect((await allOps()).length).toBe(1);

    global.fetch = hubFetch;
    sent = [];
    await syncNow();
    expect(sent.filter((s) => String(s.url).includes('/hub/ops'))).toHaveLength(1);
    expect(await allOps()).toEqual([]);
  });

  /**
   * The drain has to actually RUN. Every other one is driven by an offline→online
   * transition, and on a hub origin that never happens: the hub's own /health answers
   * throughout the outage, so `online` is true from arrival to departure. Without a
   * cadence, a stranded op would sit in IndexedDB until someone reloaded the page —
   * having somewhere to drain to is not the same as ever going there.
   */
  it('a stranded op is retried on the hub cadence, with no online transition at all', async () => {
    answers = [() => { throw new TypeError('Failed to fetch'); }];
    await queueWrite(punch());
    expect((await allOps()).length).toBe(1);

    vi.useFakeTimers();
    let timer;
    try {
      sent = [];
      timer = startHubDrainCadence(HUB_DRAIN_INTERVAL_MS);
      await vi.advanceTimersByTimeAsync(HUB_DRAIN_INTERVAL_MS);
      // The store is not touched at all here — no online flip, no reload.
      expect(sent.filter((s) => String(s.url).includes('/hub/ops'))).toHaveLength(1);
    } finally {
      clearInterval(timer);
      vi.useRealTimers();
    }
    expect(await allOps()).toEqual([]);
  });

  it('off a hub origin nothing changes — the cloud replay route is still the drain', async () => {
    isHubOriginMock.mockReturnValue(false);
    await queueWrite(punch());
    expect((await allOps()).length).toBe(1);
    await syncNow();
    expect(axiosPostMock).toHaveBeenCalledTimes(1);
    expect(axiosPostMock.mock.calls[0][0]).toBe('/restaurants/r1/offline/replay');
    expect(sent.filter((s) => String(s.url).includes('/hub/ops'))).toHaveLength(0);
  });
});
