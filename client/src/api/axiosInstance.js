import axios from 'axios';
import { useAuthStore } from '../store/authStore.js';
import { isCacheableGet, cacheReadResponse, readCache } from '../services/offlineCache.js';

const baseURL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';

const axiosInstance = axios.create({
  baseURL,
  headers: { 'Content-Type': 'application/json' },
  withCredentials: true,
});

const isNetworkError = (err) => !err.response; // no HTTP response = offline / unreachable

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
