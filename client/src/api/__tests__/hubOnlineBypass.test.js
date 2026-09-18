// Fix-round CRITICAL: `postOpToHub` was unreachable while the hub is healthy — which
// is nearly the whole outage. The hub's own `/health` answers the exact body
// `connectionStore.ping()` requires, so `online` is true almost throughout, and the
// request interceptor's `if (online) return config` short-circuit sent every punch
// straight to axios's real transport before `matchQueueable`/`queueWrite` ever ran.
// That hit a cloud-shaped URL the hub doesn't implement — a genuine 503, not a network
// error, so the queue-on-network-error fallback in the response interceptor never
// fired either. Nothing reached `/hub/ops`. Nothing reached IndexedDB. The punch just
// failed.
//
// This drives a REAL punch through the REAL `axiosInstance.js` request interceptor —
// not `queueWrite` directly, which is exactly what let a green unit-test suite hide
// the bug: a function nothing in the request path ever called can pass every test
// written against it directly.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { postOpToHubMock, idbSetMock, isHubOriginMock } = vi.hoisted(() => ({
  postOpToHubMock: vi.fn(async () => ({ seq: 1, clientOpId: 'x' })),
  idbSetMock: vi.fn(async () => {}),
  isHubOriginMock: vi.fn(() => true),
}));

vi.mock('../../services/inventoryUnlock.js', () => ({ installInventoryUnlock: () => {} }));
vi.mock('../../services/hubOrigin.js', () => ({
  isHubOrigin: (...a) => isHubOriginMock(...a),
  apiBaseUrl: (builtIn) => builtIn,
  socketUrl: (builtIn) => builtIn,
}));
vi.mock('../../services/hubOps.js', async () => {
  const actual = await vi.importActual('../../services/hubOps.js');
  return { postOpToHub: (...a) => postOpToHubMock(...a), HubRefused: actual.HubRefused };
});
vi.mock('../../services/offlineDb.js', () => ({
  idbSet: (...a) => idbSetMock(...a),
  idbGet: async () => null,
  idbAll: async () => [],
  idbDel: async () => {},
}));
// `online: true` throughout — the hub is healthy, which is the whole point of the bug.
vi.mock('../../store/connectionStore.js', () => ({
  useConnectionStore: {
    getState: () => ({
      online: true,
      setUnsyncedCount: () => {},
      setStuckCount: () => {},
      noteNetworkFailure: async () => true,
    }),
  },
}));
vi.mock('../../store/authStore.js', () => ({
  useAuthStore: { getState: () => ({ user: { id: 'u1', role: 'cashier', restaurantId: 'r1' } }) },
}));
// `matchQueueable`/`queueWrite`/`persistOp` run for REAL — this is the module the
// batch review said was never proven reachable from the actual request path.
// (offlineOutbox.js, offlineDeviceLabel.js, offlineCache.js, businessDay.js,
// offlineDevice.js are all the real modules, backed only by the mocked offlineDb.js.)

import axiosInstance from '../axiosInstance.js';
import { HubRefused } from '../../services/hubOps.js';

beforeEach(() => {
  postOpToHubMock.mockClear();
  idbSetMock.mockClear();
  isHubOriginMock.mockReturnValue(true);
  postOpToHubMock.mockResolvedValue({ seq: 1, clientOpId: 'x' });
});

describe('a hub-origin punch reaches postOpToHub even though the hub reports online', () => {
  it('a real POST /orders/manual through axiosInstance is handed to postOpToHub, not sent to the real transport', async () => {
    const res = await axiosInstance.post('/restaurants/r1/orders/manual', {
      items: [{ menuItemId: 'm1', price: 60, quantity: 2 }],
      orderType: 'counter',
    });

    expect(postOpToHubMock).toHaveBeenCalledTimes(1);
    const [sentOp] = postOpToHubMock.mock.calls[0];
    expect(sentOp.opType).toBe('create_order');
    expect(sentOp.payload.items).toEqual([{ menuItemId: 'm1', price: 60, quantity: 2 }]);

    // Never touched IndexedDB — the hub took it.
    expect(idbSetMock).not.toHaveBeenCalled();

    // The caller (the POS screen) gets back exactly what it always gets for a queued
    // write — a 202 with the optimistic order — same as the offline path.
    expect(res.status).toBe(202);
    expect(res.data.offlineQueued).toBe(true);
  });

  it('a settle punch is routed the same way', async () => {
    await axiosInstance.post('/restaurants/r1/orders/o1/settle', { paymentMethod: 'cash' });
    expect(postOpToHubMock).toHaveBeenCalledTimes(1);
    expect(postOpToHubMock.mock.calls[0][0].opType).toBe('settle');
    expect(idbSetMock).not.toHaveBeenCalled();
  });

  it('falls back to IndexedDB when the hub is unreachable/fails, even though online is true', async () => {
    postOpToHubMock.mockResolvedValue(null);
    const res = await axiosInstance.post('/restaurants/r1/orders/manual', { items: [] });
    expect(postOpToHubMock).toHaveBeenCalledTimes(1);
    expect(idbSetMock).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(202);
  });

  it('a role refusal (403) reaches the caller as a real error — not queued, not swallowed', async () => {
    // IMPORTANT 1 of the fix round, proven end-to-end: a captain whose role the hub
    // declines must find out immediately, not have the punch silently queued for a
    // cloud retry that will fail again hours later with no explanation.
    postOpToHubMock.mockRejectedValue(
      new HubRefused(403, { error: "role 'custom' cannot punch or print orders on the hub" }),
    );
    await expect(
      axiosInstance.post('/restaurants/r1/orders/manual', { items: [] }),
    ).rejects.toMatchObject({
      response: { status: 403, data: { error: "role 'custom' cannot punch or print orders on the hub" } },
    });
    expect(idbSetMock).not.toHaveBeenCalled();
  });

  it('off a hub origin, online:true still takes the ORIGINAL fast path — postOpToHub is never called', async () => {
    isHubOriginMock.mockReturnValue(false);
    // Off a hub origin the interceptor never reassigns `config.adapter` on this path
    // (`online` is true, so it returns the config untouched) — so a per-request
    // adapter override here reaches the real transport unchanged, letting this test
    // prove the hub bypass did NOT fire without making an actual network call.
    const stubAdapter = () => Promise.resolve({ data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config: {} });
    const res = await axiosInstance.post('/restaurants/r1/orders/manual', { items: [] }, { adapter: stubAdapter });
    expect(res.status).toBe(200);
    expect(postOpToHubMock).not.toHaveBeenCalled();
    expect(idbSetMock).not.toHaveBeenCalled();
  });
});
