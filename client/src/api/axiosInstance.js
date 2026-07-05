import axios from 'axios';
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
const queuedResponse = (config, data) => ({ data, status: 202, statusText: 'Queued (offline)', headers: {}, config, _queued: true });

// Request: when known-offline, short-circuit queueable writes into the outbox and
// resolve optimistically (adapter override → no network call is made).
axiosInstance.interceptors.request.use(async (config) => {
  if (config._skipOfflineQueue || config._offlineReplay) return config;
  if (matchQueueable(config) && !useConnectionStore.getState().online) {
    const optimistic = await queueWrite(config);
    config.adapter = () => Promise.resolve(queuedResponse(config, optimistic));
  }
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

    // Real 401 (server reachable, session invalid) → log out. Skip auth-bootstrap URLs
    // and never on a network error (offline must not force a logout).
    if (err.response?.status === 401 && !url.includes('/auth/me') && !url.includes('/sessions/logout')) {
      useAuthStore.getState().logout();
      const path = window.location.pathname;
      window.location.href = path.startsWith('/superadmin') ? '/superadmin/login' : '/login';
    }
    return Promise.reject(err);
  },
);

export default axiosInstance;
