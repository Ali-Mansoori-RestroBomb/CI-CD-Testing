// On a hub origin, queueWrite hands the op to the hub first and only falls back to
// IndexedDB when that post fails — see the additions to Task 4's brief: "the op is
// changing where it goes, not what it is." These pin that routing decision directly,
// separately from the plain IndexedDB-write path offlineDeadLetter.test.js and
// offlineOrders.test.js already cover.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { idbSetMock, isHubOriginMock, postOpToHubMock, setUnsyncedCountMock, setStuckCountMock } = vi.hoisted(() => ({
  idbSetMock: vi.fn(async () => {}),
  isHubOriginMock: vi.fn(() => false),
  postOpToHubMock: vi.fn(async () => null),
  setUnsyncedCountMock: vi.fn(),
  setStuckCountMock: vi.fn(),
}));

vi.mock('../offlineDb.js', () => ({
  idbSet: (...a) => idbSetMock(...a),
  idbAll: async () => [],
  idbDel: async () => {},
}));
vi.mock('../offlineDevice.js', () => ({ getDeviceId: () => 'dev-1' }));
// Returns NULL, not 'A-1'. That mock used to hand back a reference the client cannot
// actually produce on a hub origin — `nextOfflineRef` reads an ORIGIN-SCOPED store which
// is empty there, and its repair path calls a cloud route no device can reach during an
// outage. The old fixture was the purest form of the failure mode Critical #2 named: a
// green suite over a value production never makes. Null is the truth, and the hub is
// what supplies the real reference (spec §6).
vi.mock('../offlineDeviceLabel.js', () => ({ nextOfflineRef: async () => null }));
vi.mock('../../utils/businessDay.js', () => ({ businessToday: () => '2026-09-03' }));
vi.mock('../offlineCache.js', () => ({ readCache: async () => null }));
vi.mock('../hubOrigin.js', () => ({ isHubOrigin: (...a) => isHubOriginMock(...a) }));
// The real `HubRefused` class, not a stand-in — `offlineOutbox.js`'s
// `err instanceof HubRefused` check must see the genuine class the fix-round test
// below throws, the same way it would see the genuine class the real hubOps.js throws.
vi.mock('../hubOps.js', async () => {
  const actual = await vi.importActual('../hubOps.js');
  return { postOpToHub: (...a) => postOpToHubMock(...a), HubRefused: actual.HubRefused };
});
vi.mock('../../store/connectionStore.js', () => ({
  useConnectionStore: {
    getState: () => ({ setUnsyncedCount: setUnsyncedCountMock, setStuckCount: setStuckCountMock }),
  },
}));

import { queueWrite } from '../offlineOutbox.js';
import { HubRefused } from '../hubOps.js';

const settleConfig = () => ({ method: 'post', url: '/restaurants/r1/orders/o1/settle', data: {} });

beforeEach(() => {
  vi.clearAllMocks();
  isHubOriginMock.mockReturnValue(false);
  postOpToHubMock.mockResolvedValue(null);
});

describe('queueWrite — the hub supplies the reference the device cannot (Critical #2)', () => {
  const punchConfig = () => ({
    method: 'post',
    url: '/restaurants/r1/orders/manual',
    data: { orderType: 'counter', items: [{ menuItemId: 'm1', quantity: 2, price: 60 }] },
  });

  it('the optimistic order carries the ref the HUB assigned, not the null the device produced', async () => {
    isHubOriginMock.mockReturnValue(true);
    // Whatever the hub answers is the authority. Shape-checked, never compared to a
    // literal this test chose — the hub picks the letter, and which letter it picks
    // depends on what the shop has already issued.
    postOpToHubMock.mockResolvedValue({ seq: 1, clientOpId: 'x', ref: 'C-4' });
    const optimistic = await queueWrite(punchConfig());
    expect(optimistic.offlineRef).toBe('C-4');
  });

  it('the ref sent up is null — the device genuinely cannot make one on a hub origin', async () => {
    isHubOriginMock.mockReturnValue(true);
    postOpToHubMock.mockResolvedValue({ seq: 1, clientOpId: 'x', ref: 'C-5' });
    await queueWrite(punchConfig());
    expect(postOpToHubMock.mock.calls[0][0].ref).toBeNull();
  });

  it('a hub that answers without a ref leaves the optimistic order unlabelled rather than inventing one', async () => {
    isHubOriginMock.mockReturnValue(true);
    postOpToHubMock.mockResolvedValue({ seq: 1, clientOpId: 'x' });
    const optimistic = await queueWrite(punchConfig());
    expect(optimistic.offlineRef).toBeNull();
  });

  it('off a hub origin nothing changes — the device labels its own order exactly as before', async () => {
    isHubOriginMock.mockReturnValue(false);
    const optimistic = await queueWrite(punchConfig());
    // `nextOfflineRef` is null in this suite (see the mock above), and no hub answered,
    // so there is nothing to label it with. The op still queues and still syncs.
    expect(optimistic.offlineRef).toBeNull();
    expect(idbSetMock).toHaveBeenCalledTimes(1);
  });
});

describe('queueWrite — hub routing', () => {
  it('off a hub origin, never calls the hub — goes straight to IndexedDB, as before', async () => {
    isHubOriginMock.mockReturnValue(false);
    const optimistic = await queueWrite(settleConfig());
    expect(postOpToHubMock).not.toHaveBeenCalled();
    expect(idbSetMock).toHaveBeenCalledTimes(1);
    expect(optimistic).toEqual({ ok: true, _id: 'o1', opType: 'settle', offlineQueued: true });
  });

  it('on a hub origin, a successful post does NOT also write to IndexedDB', async () => {
    isHubOriginMock.mockReturnValue(true);
    postOpToHubMock.mockResolvedValue({ seq: 1, clientOpId: 'x' });
    const optimistic = await queueWrite(settleConfig());
    expect(postOpToHubMock).toHaveBeenCalledTimes(1);
    expect(idbSetMock).not.toHaveBeenCalled();
    // The optimistic value is identical whichever path was taken.
    expect(optimistic).toEqual({ ok: true, _id: 'o1', opType: 'settle', offlineQueued: true });
  });

  it('on a hub origin, a failed post DOES fall back to IndexedDB', async () => {
    isHubOriginMock.mockReturnValue(true);
    postOpToHubMock.mockResolvedValue(null);
    const optimistic = await queueWrite(settleConfig());
    expect(postOpToHubMock).toHaveBeenCalledTimes(1);
    expect(idbSetMock).toHaveBeenCalledTimes(1);
    expect(optimistic).toEqual({ ok: true, _id: 'o1', opType: 'settle', offlineQueued: true });
  });

  it('is idempotent per-config regardless of which path handled it', async () => {
    isHubOriginMock.mockReturnValue(true);
    postOpToHubMock.mockResolvedValue({ seq: 1 });
    const config = settleConfig();
    const first = await queueWrite(config);
    const second = await queueWrite(config);
    expect(second).toBe(first);
    expect(postOpToHubMock).toHaveBeenCalledTimes(1);
  });
});

/**
 * Fix-round IMPORTANT 1: a refusal must not be treated like a failure. Before this,
 * `persistOp` fell back to IndexedDB for ANY falsy/thrown result, so a 403 (role
 * cannot write here) looked identical to a dead hub — the op got queued, and
 * `syncNow()` would later retry it against the CLOUD's replay route, a different
 * server from the one that refused it, for nothing.
 */
describe('queueWrite — a hub refusal is not a hub failure', () => {
  it('a HubRefused (403 role refusal) propagates out of queueWrite rather than being swallowed', async () => {
    isHubOriginMock.mockReturnValue(true);
    postOpToHubMock.mockRejectedValue(new HubRefused(403, { error: "role 'custom' cannot punch or print orders on the hub" }));
    await expect(queueWrite(settleConfig())).rejects.toBeInstanceOf(HubRefused);
  });

  it('does NOT fall back to IndexedDB for a refusal — queuing it would only retry it against the wrong server', async () => {
    isHubOriginMock.mockReturnValue(true);
    postOpToHubMock.mockRejectedValue(new HubRefused(401, { error: 'Not signed in' }));
    await expect(queueWrite(settleConfig())).rejects.toBeInstanceOf(HubRefused);
    expect(idbSetMock).not.toHaveBeenCalled();
  });

  it('an unexpected throw that is NOT a HubRefused is still treated as a failure — falls back to IndexedDB', async () => {
    isHubOriginMock.mockReturnValue(true);
    postOpToHubMock.mockRejectedValue(new TypeError('something else broke'));
    const optimistic = await queueWrite(settleConfig());
    expect(idbSetMock).toHaveBeenCalledTimes(1);
    expect(optimistic).toEqual({ ok: true, _id: 'o1', opType: 'settle', offlineQueued: true });
  });
});
