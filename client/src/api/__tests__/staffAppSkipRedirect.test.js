import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../services/inventoryUnlock.js', () => ({ installInventoryUnlock: () => {} }));
vi.mock('../../services/offlineCache.js', () => ({
  isCacheableGet: () => false, cacheReadResponse: () => {}, readCache: async () => null,
}));
vi.mock('../../services/offlineOutbox.js', () => ({ matchQueueable: () => null, queueWrite: async () => ({}) }));

import axiosInstance, { STAFF_APP_SESSION_EXPIRED } from '../axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';

const reject401 = (config) => Promise.reject(Object.assign(new Error('401'), { config, response: { status: 401, data: {}, config } }));

describe('skipAuthRedirect', () => {
  beforeEach(() => { window.location.href = 'http://localhost/staff-app'; });

  it('a flagged 401 raises the app event and leaves the dashboard session alone', async () => {
    const logout = vi.spyOn(useAuthStore.getState(), 'logout');
    const seen = vi.fn();
    window.addEventListener(STAFF_APP_SESSION_EXPIRED, seen);
    await expect(axiosInstance.get('/restaurants/r1/ops/today', { adapter: reject401, skipAuthRedirect: true })).rejects.toBeTruthy();
    window.removeEventListener(STAFF_APP_SESSION_EXPIRED, seen);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(logout).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/staff-app');
  });

  it('an unflagged 401 still logs the dashboard out', async () => {
    const logout = vi.spyOn(useAuthStore.getState(), 'logout').mockImplementation(() => {});
    await expect(axiosInstance.get('/restaurants/r1/orders', { adapter: reject401 })).rejects.toBeTruthy();
    expect(logout).toHaveBeenCalled();
  });
});
