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
vi.mock('../offlineDeviceLabel.js', () => ({ nextOfflineRef: async () => 'A-1' }));
vi.mock('../../utils/businessDay.js', () => ({ businessToday: () => '2026-09-03' }));
vi.mock('../offlineCache.js', () => ({ readCache: async () => null }));
vi.mock('../hubOrigin.js', () => ({ isHubOrigin: (...a) => isHubOriginMock(...a) }));
vi.mock('../hubOps.js', () => ({ postOpToHub: (...a) => postOpToHubMock(...a) }));
vi.mock('../../store/connectionStore.js', () => ({
  useConnectionStore: {
    getState: () => ({ setUnsyncedCount: setUnsyncedCountMock, setStuckCount: setStuckCountMock }),
  },
}));

import { queueWrite } from '../offlineOutbox.js';

const settleConfig = () => ({ method: 'post', url: '/restaurants/r1/orders/o1/settle', data: {} });

beforeEach(() => {
  vi.clearAllMocks();
  isHubOriginMock.mockReturnValue(false);
  postOpToHubMock.mockResolvedValue(null);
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
