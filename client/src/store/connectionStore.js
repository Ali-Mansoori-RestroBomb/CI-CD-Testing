import { create } from 'zustand';
import axios from '../api/axiosInstance.js';
import { HUB_URL_KEY, switchToHub, installHubHandoffBridge } from '../services/hubSwitch.js';
import { isHubOrigin } from '../services/hubOrigin.js';

// Phase 1: online | offline (relay mode arrives in Phase 2).
// Hysteresis: slow to go offline (2 consecutive ping failures), quick to return
// (1 valid ping), so flaky wifi doesn't thrash the banner.
const PING_MS = 10000;
// 8s, not 4s. The first request from a tablet that has just woken is slow — the radio
// reassociates, DNS re-resolves — and timing it out turned a normal wake into a strike.
// Being slower to declare an outage costs nothing: a punch made while the flag is still
// optimistically `true` hits a real network error and the outbox catches it either way.
const PING_TIMEOUT = 8000;
// Deliberately still 2. Raising it to 3 looked like a cheap way to stop false offline
// flips, but it breaks a stronger signal: `noteNetworkFailure` + a confirming failed
// ping is TWO independent observations that the network is gone, and that path is meant
// to flip fast. The false flips came from waking, not from this — see the
// visibilitychange handler below.
const FAIL_THRESHOLD = 2;

let bc = null;
try {
  bc = new BroadcastChannel('rb-offline');
  bc.onmessage = (e) => {
    if (e.data && typeof e.data.online === 'boolean') {
      useConnectionStore.getState().applyRemoteOnline(e.data.online);
    }
  };
} catch { /* BroadcastChannel unsupported — single-tab only */ }

let fails = 0;

export const useConnectionStore = create((set, get) => ({
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  lastCheck: 0,
  unsyncedCount: 0,
  forcedOffline: false, // "Simulate offline (test)" — sticky, ignored by the ping
  setUnsyncedCount: (n) => set({ unsyncedCount: Number(n) || 0 }),
  /** Ops we have stopped retrying. Surfaced even when online — a silent stuck op
   *  is what made a frozen spot look like a mystery. */
  stuckCount: 0,
  setStuckCount: (n) => set({ stuckCount: Number(n) || 0 }),
  setForcedOffline: (v) => {
    set({ forcedOffline: !!v });
    if (v) get().setOnline(false);
    else { fails = 0; get().ping(); }
  },
  setOnline: (online) => {
    if (online && get().forcedOffline) return; // forced-offline test mode wins over any in-flight ping
    if (get().online !== online) {
      set({ online });
      try { bc?.postMessage({ online }); } catch { /* ignore */ }
      // Going offline on the cloud origin with a known hub: move there. Not on the
      // hub itself — it is already the destination. Its own /health (implemented
      // by print-agent-desktop/src/hub/api.js) is SAME-ORIGIN there, answering the
      // exact body shape the ping() check below requires; it is a separate route
      // on a separate server, not somehow "the cloud's" — the two just speak the
      // same contract so this store doesn't need to know which one it is talking to.
      //
      // navigator.onLine === true is required, not just assumed: when the browser's own
      // signal says the device has no network at all (navigator.onLine === false, or the
      // DOM 'offline' event below), the LAN hub cannot be reached by definition — Wi-Fi
      // itself is down — so a switch attempt there is guaranteed to fail and has no
      // hysteresis, unlike the /health ping's two-failure threshold. Only a failed CLOUD
      // ping (this device still has some network, just not a route to the cloud) is a
      // legitimate reason to try the LAN. A device that has genuinely lost Wi-Fi stays put
      // and runs Phase 1 device-only mode.
      const hasNetwork = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (!online && !isHubOrigin() && !get().forcedOffline && hasNetwork) {
        let hubUrl = null;
        try { hubUrl = localStorage.getItem(HUB_URL_KEY); } catch { /* ignore */ }
        if (hubUrl) {
          switchToHub({
            hubUrl,
            pathname: window.location.pathname,
            cart: get().pendingCart,
          });
        }
      }
    }
  },
  /**
   * The in-flight cart, so it survives the jump to the hub.
   *
   * Written by the punch screens through `useCartHandoff`
   * (hooks/useCartHandoff.js + services/cartHandoff.js): QsrPosPage and the spot
   * map's OrderScreen — the dine-in floor and the takeaway lane both — publish here
   * whenever their cart changes, and read the fragment back on the far side.
   * `switchToHub` picks it up below at the moment it decides to jump.
   *
   * This is what makes the automatic switch safe to do with no countdown (spec §3:
   * "Safe only because the in-flight cart travels with the navigation"). It must
   * travel WITH the navigation and not through storage — every browser store is
   * origin-scoped, and the hub is a different origin, so its stores are empty.
   */
  pendingCart: null,
  setPendingCart: (cart) => set({ pendingCart: cart }),
  /**
   * A sibling tab told us its state. Goes through setOnline rather than a raw
   * setState so the forced-offline guard still applies — otherwise a broadcast
   * could quietly switch a tab that is deliberately pinned offline for testing.
   * No re-broadcast: setOnline only posts when the value actually changes, and
   * the sender already told everyone.
   */
  applyRemoteOnline: (online) => get().setOnline(online),
  /**
   * A request came back with no HTTP response. That is ONE data point, not proof
   * the network is gone — the same shape arrives when a request is reset mid-flight
   * (a pm2 restart, a sleeping device). So count it as a single strike and let the
   * health ping cast the deciding vote: if the network really is down the ping
   * fails too and we flip within ~4s; if it was a one-off the ping clears the strike
   * and the banner never appears.
   */
  noteNetworkFailure: async () => {
    fails += 1;
    if (fails >= FAIL_THRESHOLD) { get().setOnline(false); return false; }
    return get().ping();
  },
  /** Ping /health and require a real restrobomb body (defeats captive portals). */
  ping: async () => {
    if (get().forcedOffline) { get().setOnline(false); return false; }
    // The browser's own signal is instant + authoritative when false (no network at all).
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { get().setOnline(false); return false; }
    try {
      const res = await axios.get('/health', { timeout: PING_TIMEOUT, _skipOfflineQueue: true });
      // Server must be reachable AND its DB connected. A server that can't reach its
      // database can't serve orders — treat that as offline (in dev the server is local
      // so it answers /health even when the laptop's wifi — and thus Atlas — is down).
      const ok = res?.data?.server === 'restrobomb' && res?.data?.db !== 'disconnected';
      if (ok) { fails = 0; get().setOnline(true); }
      else { fails += 1; if (fails >= FAIL_THRESHOLD) get().setOnline(false); }
      set({ lastCheck: Date.now() });
      return ok;
    } catch {
      fails += 1;
      if (fails >= FAIL_THRESHOLD) get().setOnline(false);
      set({ lastCheck: Date.now() });
      return false;
    }
  },
}));

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => { fails = 0; useConnectionStore.getState().ping(); });
  window.addEventListener('offline', () => useConnectionStore.getState().setOnline(false));

  /**
   * Re-check the moment the till is picked up again.
   *
   * A restaurant tablet sleeps between every order. Android suspends timers and drops
   * the wifi association while it does, so the ping either never fires or fires into a
   * radio that has not reassociated yet. Two of those and the banner goes up — and with
   * only a 10s interval to clear it, a captain who picks up a tablet is shown "Offline"
   * for another 10-20 seconds while nothing is actually wrong. Staff at Jalaram
   * described it as "sometimes it connects, sometimes it doesn't".
   *
   * Waking clears the strike count first: those failures happened while the device was
   * asleep and say nothing about the network now. This is the same reset the `online`
   * event above performs, for the same reason.
   */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    fails = 0;
    useConnectionStore.getState().ping();
  });
  setInterval(() => useConnectionStore.getState().ping(), PING_MS);
  useConnectionStore.getState().ping();

  /**
   * Tell the Android POS shell where this page would jump, so it can probe the hub
   * natively before moving instead of navigating blind.
   *
   * Installed here and not in hubSwitch.js for one reason: the cart lives in this
   * store, and hubSwitch.js must not import it — this file already imports
   * hubSwitch, and the reverse import would be a real cycle. main.jsx imports this
   * store on every dashboard load, so the bridge exists on every page.
   *
   * Harmless in a plain browser: it defines one function nothing calls.
   */
  installHubHandoffBridge(() => useConnectionStore.getState().pendingCart);
}
