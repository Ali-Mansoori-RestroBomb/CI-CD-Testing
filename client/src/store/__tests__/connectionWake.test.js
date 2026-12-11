// A restaurant tablet sleeps between every order. Android suspends timers and drops the
// wifi association while it does, so the 10s health ping either never fires or fires
// into a radio that has not reassociated. Two of those and the offline banner goes up —
// and with only a 10s interval to clear it, a captain who picks the tablet up is shown
// "Offline" for another 10-20 seconds with nothing actually wrong.
//
// Staff at Jalaram described exactly this on 2026-09-04: "sometimes it connects,
// sometimes it doesn't". The server was never the problem — /health answers in well
// under half a second.
//
// So: coming back to the foreground clears the strikes accumulated while asleep (they
// describe a sleeping radio, not the network now) and re-checks immediately.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const get = vi.fn();
vi.mock('../../api/axiosInstance.js', () => ({ default: { get: (...a) => get(...a) } }));
vi.mock('../../services/hubSwitch.js', () => ({
  HUB_URL_KEY: 'rb_hub_url',
  switchToHub: vi.fn(),
  installHubHandoffBridge: vi.fn(),
}));

const HEALTHY = { data: { status: 'ok', ok: true, server: 'restrobomb', db: 'connected' } };

/** Drive the page's visibility the way Android does when a tablet is woken. */
function setVisibility(state) {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

let useConnectionStore;
beforeEach(async () => {
  vi.resetModules();
  get.mockReset();
  get.mockResolvedValue(HEALTHY);
  ({ useConnectionStore } = await import('../connectionStore.js'));
  await useConnectionStore.getState().ping();
  useConnectionStore.setState({ online: true, forcedOffline: false });
});
afterEach(() => vi.restoreAllMocks());

describe('waking the till re-checks the connection at once', () => {
  it('pings immediately when the tablet comes back to the foreground', async () => {
    get.mockClear();
    setVisibility('visible');
    await Promise.resolve();
    expect(get).toHaveBeenCalled();
  });

  it('does not ping when the tablet goes to sleep — nothing to learn', async () => {
    get.mockClear();
    setVisibility('hidden');
    await Promise.resolve();
    expect(get).not.toHaveBeenCalled();
  });

  it('clears the banner on wake when the network is in fact fine', async () => {
    // The failure this fixes. Two pings failed while the device slept, so the banner is
    // up; the moment it is picked up, a healthy check must clear it rather than leaving
    // a captain staring at "Offline" while the wifi is perfectly good.
    get.mockRejectedValue(new Error('asleep'));
    await useConnectionStore.getState().ping();
    await useConnectionStore.getState().ping();
    expect(useConnectionStore.getState().online).toBe(false);

    get.mockResolvedValue(HEALTHY);
    setVisibility('visible');
    await new Promise((r) => setTimeout(r, 0));

    expect(useConnectionStore.getState().online).toBe(true);
  });

  it('a single healthy wake clears strikes left over from sleeping', async () => {
    // One strike survived the sleep. If waking did not reset it, the very next slow
    // reply would flip the banner even though the network had just answered fine.
    get.mockRejectedValue(new Error('asleep'));
    await useConnectionStore.getState().ping();
    expect(useConnectionStore.getState().online).toBe(true); // one strike only

    get.mockResolvedValue(HEALTHY);
    setVisibility('visible');
    await new Promise((r) => setTimeout(r, 0));

    // Now a single failure must NOT be enough to flip — the wake reset the count.
    get.mockRejectedValue(new Error('one slow reply'));
    await useConnectionStore.getState().ping();
    expect(useConnectionStore.getState().online).toBe(true);
  });
});
