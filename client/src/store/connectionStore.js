import { create } from 'zustand';
import axios from '../api/axiosInstance.js';

// Phase 1: online | offline (relay mode arrives in Phase 2).
// Hysteresis: slow to go offline (2 consecutive ping failures), quick to return
// (1 valid ping), so flaky wifi doesn't thrash the banner.
const PING_MS = 10000;
const PING_TIMEOUT = 4000;
const FAIL_THRESHOLD = 2;

let bc = null;
try {
  bc = new BroadcastChannel('rb-offline');
  bc.onmessage = (e) => {
    if (e.data && typeof e.data.online === 'boolean') useConnectionStore.setState({ online: e.data.online });
  };
} catch { /* BroadcastChannel unsupported — single-tab only */ }

let fails = 0;

export const useConnectionStore = create((set, get) => ({
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  lastCheck: 0,
  unsyncedCount: 0,
  forcedOffline: false, // "Simulate offline (test)" — sticky, ignored by the ping
  setUnsyncedCount: (n) => set({ unsyncedCount: Number(n) || 0 }),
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
    }
  },
  /** Ping /health and require a real restrobomb body (defeats captive portals). */
  ping: async () => {
    if (get().forcedOffline) { get().setOnline(false); return false; }
    try {
      const res = await axios.get('/health', { timeout: PING_TIMEOUT, _skipOfflineQueue: true });
      const ok = res?.data?.server === 'restrobomb';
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
  setInterval(() => useConnectionStore.getState().ping(), PING_MS);
  useConnectionStore.getState().ping();
}
