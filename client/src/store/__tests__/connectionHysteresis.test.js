// The offline banner is supposed to be slow to trigger and quick to clear —
// two consecutive failed /health pings before it shows. A single response-less
// axios error was bypassing that entirely and flipping the banner instantly,
// so an aborted punch (screen change, sleep, or a pm2 restart landing mid-request)
// read as "the network died" and the banner flickered all day.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const get = vi.fn();
vi.mock('../../api/axiosInstance.js', () => ({ default: { get: (...a) => get(...a) } }));

// Spy on the actual jump so the hub-switch tests below can assert it was (or was not)
// attempted, without a real window.location.assign in jsdom.
const switchToHub = vi.fn();
vi.mock('../../services/hubSwitch.js', () => ({
  HUB_URL_KEY: 'rb_hub_url',
  switchToHub: (...a) => switchToHub(...a),
}));

const HEALTHY = { data: { status: 'ok', ok: true, server: 'restrobomb', db: 'connected' } };

let useConnectionStore;
beforeEach(async () => {
  vi.resetModules();
  get.mockReset();
  get.mockResolvedValue(HEALTHY);
  ({ useConnectionStore } = await import('../connectionStore.js'));
  // Module load fires an immediate ping; settle it and start from a known state.
  await useConnectionStore.getState().ping();
  useConnectionStore.setState({ online: true, forcedOffline: false });
});

afterEach(() => vi.restoreAllMocks());

describe('noteNetworkFailure — one bad request is not an outage', () => {
  it('does NOT flip the banner when the very next health ping is fine', async () => {
    get.mockResolvedValue(HEALTHY);
    await useConnectionStore.getState().noteNetworkFailure();
    expect(useConnectionStore.getState().online).toBe(true);
  });

  it('DOES flip the banner when the health ping confirms the network is gone', async () => {
    get.mockRejectedValue(new Error('network down'));
    await useConnectionStore.getState().noteNetworkFailure();
    expect(useConnectionStore.getState().online).toBe(false);
  });

  it('a confirming ping clears the strike, so the next lone failure is still tolerated', async () => {
    get.mockResolvedValue(HEALTHY);
    await useConnectionStore.getState().noteNetworkFailure();
    await useConnectionStore.getState().noteNetworkFailure();
    expect(useConnectionStore.getState().online).toBe(true);
  });

  it('respects forced-offline test mode', async () => {
    useConnectionStore.getState().setForcedOffline(true);
    get.mockResolvedValue(HEALTHY);
    await useConnectionStore.getState().ping();
    expect(useConnectionStore.getState().online).toBe(false);
  });
});

describe('cross-tab sync goes through setOnline, not raw setState', () => {
  it('a broadcast cannot override forced-offline test mode', async () => {
    useConnectionStore.getState().setForcedOffline(true);
    useConnectionStore.getState().applyRemoteOnline(true);
    expect(useConnectionStore.getState().online).toBe(false);
  });

  it('a broadcast still propagates a normal state change', async () => {
    useConnectionStore.setState({ online: true, forcedOffline: false });
    useConnectionStore.getState().applyRemoteOnline(false);
    expect(useConnectionStore.getState().online).toBe(false);
  });
});

describe('the hub switch only fires for a failed CLOUD ping, never for the device\'s own dead network', () => {
  const originalOnLine = navigator.onLine;

  beforeEach(() => {
    switchToHub.mockClear();
    try { localStorage.setItem('rb_hub_url', 'http://192.168.0.10:7180'); } catch { /* ignore */ }
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'onLine', { value: originalOnLine, configurable: true });
    try { localStorage.removeItem('rb_hub_url'); } catch { /* ignore */ }
  });

  it('does NOT attempt a switch when navigator.onLine is false, even with a cached hub URL', async () => {
    // No Wi-Fi at all: the LAN hub cannot be reached by definition, so the device
    // must stay on Phase 1 device-only mode rather than blind-navigate anywhere.
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    await useConnectionStore.getState().ping();
    expect(useConnectionStore.getState().online).toBe(false);
    expect(switchToHub).not.toHaveBeenCalled();
  });

  it('DOES attempt a switch on a genuine cloud-ping failure while the device still has network', async () => {
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
    get.mockRejectedValue(new Error('cloud unreachable'));
    await useConnectionStore.getState().noteNetworkFailure();
    await useConnectionStore.getState().noteNetworkFailure();
    expect(useConnectionStore.getState().online).toBe(false);
    expect(switchToHub).toHaveBeenCalledTimes(1);
  });
});
