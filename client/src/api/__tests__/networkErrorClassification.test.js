// "No HTTP response" was treated as proof the network is dead. It isn't — an
// aborted request has no response either, and the app aborts requests routinely
// when a screen unmounts or the user moves between POS views. Each one was
// flipping the offline banner and queueing a duplicate write.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../services/inventoryUnlock.js', () => ({ installInventoryUnlock: () => {} }));
vi.mock('../../services/offlineCache.js', () => ({
  isCacheableGet: () => false, cacheReadResponse: () => {}, readCache: async () => null,
}));
vi.mock('../../services/offlineOutbox.js', () => ({ matchQueueable: () => null, queueWrite: async () => ({}) }));

import { isNetworkError } from '../axiosInstance.js';

describe('isNetworkError', () => {
  it('is true for a genuine unreachable server', () => {
    expect(isNetworkError({ message: 'Network Error' })).toBe(true);
  });

  it('is false when the server answered at all', () => {
    expect(isNetworkError({ response: { status: 500 } })).toBe(false);
    expect(isNetworkError({ response: { status: 401 } })).toBe(false);
  });

  it('is false for a request WE cancelled — that is not evidence of an outage', () => {
    expect(isNetworkError({ code: 'ERR_CANCELED', message: 'canceled' })).toBe(false);
    expect(isNetworkError({ name: 'CanceledError', message: 'canceled' })).toBe(false);
    expect(isNetworkError({ name: 'AbortError', message: 'aborted' })).toBe(false);
  });

  it('is false for our own synthetic offline rejection (already handled upstream)', () => {
    expect(isNetworkError({ code: 'ERR_OFFLINE', message: 'offline' })).toBe(false);
  });
});
