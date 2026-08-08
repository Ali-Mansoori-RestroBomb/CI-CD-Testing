import axios from 'axios';
import { installInventoryUnlock } from '../services/inventoryUnlock.js';
import { useAuthStore } from '../store/authStore.js';
import { useConnectionStore } from '../store/connectionStore.js';
import { isCacheableGet, cacheReadResponse, readCache } from '../services/offlineCache.js';
import { matchQueueable, queueWrite } from '../services/offlineOutbox.js';

const baseURL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';

const axiosInstance = axios.create({
  baseURL,
  headers: { 'Content-Type': 'application/json' },
  withCredentials: true,
});

const isNetworkError = (err) => !err.response; // no HTTP response = offline / unreachable

/**
 * Endpoints where a 401 is an ANSWER, not an expired session.
 *
 * Wrong password on /auth/login is the obvious one: it 401s by design. Treating
 * that as a dead session logged the user out and hard-navigated to /login,
 * which reloaded the page out from under the "Invalid email or password"
 * message they were supposed to read — so a typo looked like the app crashing.
 *
 * The same is true of the reset flow (a bad or expired OTP 401s) and of the
 * bootstrap calls, which probe for a session that may legitimately not exist.
 */
const AUTH_ANSWER_401 = [
  '/auth/login',
  '/auth/superadmin/login',
  '/auth/forgot-password',
  '/auth/reset-password',
  '/auth/me',
  '/sessions/logout',
];

export const isAuthAnswer401 = (url = '') => AUTH_ANSWER_401.some((p) => url.includes(p));
const queuedResponse = (config, data) => ({ data, status: 202, statusText: 'Queued (offline)', headers: {}, config, _queued: true });
const cachedResponse = (config, data) => ({ data, status: 200, statusText: 'OK (offline cache)', headers: {}, config, _fromCache: true });

// Request: when the app KNOWS it's offline, never touch the network (a dead network can
// leave XHRs pending forever, which would hang the UI). Serve cacheable reads from
// IndexedDB, queue writes into the outbox, and fail everything else fast.
axiosInstance.interceptors.request.use(async (config) => {
  if (config._skipOfflineQueue || config._offlineReplay) return config; // health ping etc. must probe
  if (useConnectionStore.getState().online) return config;

  const method = (config.method || 'get').toLowerCase();
  if (matchQueueable(config)) {
    const optimistic = await queueWrite(config);
    config.adapter = () => Promise.resolve(queuedResponse(config, optimistic));
    return config;
  }
  if (method === 'get' && isCacheableGet(config.url)) {
    const cached = await readCache(config.url);
    if (cached != null) {
      config.adapter = () => Promise.resolve(cachedResponse(config, cached));
      return config;
    }
  }
  // Offline + not queueable + no cache → fail fast so callers' .catch runs (no hang).
  config.adapter = () => Promise.reject(Object.assign(new Error('offline'), { config, code: 'ERR_OFFLINE', request: {} }));
  return config;
});

axiosInstance.interceptors.response.use(
  (res) => {
    // Cache read GETs so the order screens render offline.
    if (res.config?.method === 'get' && isCacheableGet(res.config?.url)) {
      cacheReadResponse(res.config.url, res.data);
    }
    return res;
  },
  async (err) => {
    const cfg = err.config || {};
    const url = cfg.url || '';

    // Offline safety net: a queueable write that hit a network error (e.g. wifi dropped
    // before the health-ping flipped us offline) → queue it instead of losing the order.
    if (isNetworkError(err) && matchQueueable(cfg) && !cfg._skipOfflineQueue && !cfg._offlineReplay) {
      useConnectionStore.getState().setOnline(false);
      const optimistic = await queueWrite(cfg);
      return queuedResponse(cfg, optimistic);
    }

    // Offline: serve a cached copy of read GETs instead of failing the screen.
    if (isNetworkError(err) && cfg.method === 'get' && isCacheableGet(url) && !cfg._skipOfflineQueue) {
      const cached = await readCache(url);
      if (cached != null) {
        return { data: cached, status: 200, statusText: 'OK (offline cache)', headers: {}, config: cfg, _fromCache: true };
      }
    }

    // Real 401 (server reachable, session invalid) → log out. Never on a network
    // error: offline must not force a logout.
    if (err.response?.status === 401 && !isAuthAnswer401(url)) {
      useAuthStore.getState().logout();
      const path = window.location.pathname;
      window.location.href = path.startsWith('/superadmin') ? '/superadmin/login' : '/login';
    }
    return Promise.reject(err);
  },
);

// Inventory password gate (#5): attaches a live unlock grant and, on a 423,
// prompts once and retries the original request. Installed centrally so every
// inventory screen is covered and none can be missed.
installInventoryUnlock(axiosInstance);

export default axiosInstance;
