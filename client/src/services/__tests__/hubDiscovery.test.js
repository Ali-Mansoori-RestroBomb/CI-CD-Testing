import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const fetchHub = vi.fn();
vi.mock('../../api/hub.js', () => ({ fetchHub: (...a) => fetchHub(...a) }));
vi.mock('../hubSwitch.js', () => ({ HUB_URL_KEY: 'rb-hub-url' }));
vi.mock('../hubOrigin.js', () => ({ isHubOrigin: () => false }));
vi.mock('../../store/authStore.js', () => ({ useAuthStore: { getState: () => ({ user: { restaurantId: 'r1' } }) } }));
vi.mock('../../store/connectionStore.js', () => ({ useConnectionStore: { getState: () => ({ online: true }) } }));

describe('hubDiscovery', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.resetModules(); fetchHub.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it('stops asking after a 403 (store has no offline-mode plan)', async () => {
    fetchHub.mockRejectedValue({ response: { status: 403 } });
    await import('../hubDiscovery.js');
    await vi.advanceTimersByTimeAsync(31 * 60 * 1000);
    expect(fetchHub).toHaveBeenCalledTimes(1);
  });

  it('keeps asking every 10 minutes when the answer is fine', async () => {
    fetchHub.mockResolvedValue({ hubUrl: null });
    await import('../hubDiscovery.js');
    await vi.advanceTimersByTimeAsync(31 * 60 * 1000);
    expect(fetchHub).toHaveBeenCalledTimes(4);
  });
});
