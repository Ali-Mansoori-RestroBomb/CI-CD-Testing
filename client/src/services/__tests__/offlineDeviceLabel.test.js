// The device label and the per-day offline reference that replaced the number lease.
//
// The lease minted real order/token/invoice numbers on the device, drawn from blocks the
// server had carved out of its LIVE counters. This module mints nothing but a label.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { postMock, store } = vi.hoisted(() => ({ postMock: vi.fn(), store: { meta: {} } }));

vi.mock('../../api/axiosInstance.js', () => ({ default: { post: (...a) => postMock(...a) } }));
vi.mock('../offlineDb.js', () => ({
  idbGet: async (s, k) => store[s]?.[k] ?? null,
  idbSet: async (s, k, v) => { (store[s] ||= {})[k] = v; },
  idbAll: async () => [], idbDel: async () => {},
}));
vi.mock('../offlineDevice.js', () => ({ getDeviceId: () => 'dev-abc' }));
vi.mock('../../store/authStore.js', () => ({
  useAuthStore: { getState: () => ({ user: { restaurantId: 'r1' } }) },
}));

async function freshModule() {
  vi.resetModules();
  return import('../offlineDeviceLabel.js');
}

beforeEach(() => {
  postMock.mockReset();
  store.meta = {};
});

describe('ensureDeviceLabel', () => {
  it('registers once and keeps the label', async () => {
    postMock.mockResolvedValue({ data: { label: 'A' } });
    const m = await freshModule();
    expect(await m.ensureDeviceLabel()).toBe('A');
    expect(postMock).toHaveBeenCalledTimes(1);
    expect(postMock.mock.calls[0][0]).toBe('/restaurants/r1/offline/device');
  });

  it('does not call the server again once a label is cached', async () => {
    postMock.mockResolvedValue({ data: { label: 'A' } });
    const m = await freshModule();
    await m.ensureDeviceLabel();
    await m.ensureDeviceLabel();
    await m.ensureDeviceLabel();
    // The lease it replaced re-fetched whenever its block ran low, and each fetch
    // advanced the outlet's live counters. This one is a no-op after the first call.
    expect(postMock).toHaveBeenCalledTimes(1);
  });

  it('keeps working offline — returns whatever was cached, never throws', async () => {
    postMock.mockResolvedValue({ data: { label: 'B' } });
    const m = await freshModule();
    await m.ensureDeviceLabel();
    postMock.mockRejectedValue(new Error('offline'));
    expect(await m.ensureDeviceLabel()).toBe('B');
  });

  it('returns null rather than throwing when it has never registered and cannot', async () => {
    postMock.mockRejectedValue(new Error('offline'));
    const m = await freshModule();
    expect(await m.ensureDeviceLabel()).toBeNull();
  });

  it('survives the retired route answering 410', async () => {
    postMock.mockRejectedValue(Object.assign(new Error('gone'), { response: { status: 410 } }));
    const m = await freshModule();
    expect(await m.ensureDeviceLabel()).toBeNull();
  });
});

describe('nextOfflineRef', () => {
  it('numbers from 1 within a business day', async () => {
    postMock.mockResolvedValue({ data: { label: 'A' } });
    const m = await freshModule();
    await m.ensureDeviceLabel();
    expect(await m.nextOfflineRef('2026-08-10')).toBe('A-1');
    expect(await m.nextOfflineRef('2026-08-10')).toBe('A-2');
    expect(await m.nextOfflineRef('2026-08-10')).toBe('A-3');
  });

  it('restarts at 1 on the next business day, so the ref stays short', async () => {
    postMock.mockResolvedValue({ data: { label: 'A' } });
    const m = await freshModule();
    await m.ensureDeviceLabel();
    await m.nextOfflineRef('2026-08-10');
    await m.nextOfflineRef('2026-08-10');
    expect(await m.nextOfflineRef('2026-08-11')).toBe('A-1');
  });

  it('gives nothing when the device never registered — the order still queues', async () => {
    postMock.mockRejectedValue(new Error('offline'));
    const m = await freshModule();
    await m.ensureDeviceLabel();
    expect(await m.nextOfflineRef('2026-08-10')).toBeNull();
  });

  it('survives a missing business day rather than losing the counter', async () => {
    postMock.mockResolvedValue({ data: { label: 'C' } });
    const m = await freshModule();
    await m.ensureDeviceLabel();
    expect(await m.nextOfflineRef(null)).toBe('C-1');
    expect(await m.nextOfflineRef(null)).toBe('C-2');
  });
});
