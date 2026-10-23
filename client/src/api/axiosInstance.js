import axios from 'axios';
import { installInventoryUnlock } from '../services/inventoryUnlock.js';
import { useAuthStore } from '../store/authStore.js';
import { useConnectionStore } from '../store/connectionStore.js';
import { isCacheableGet, cacheReadResponse, readCache, cacheKey } from '../services/offlineCache.js';
import { matchQueueable, queueWrite } from '../services/offlineOutbox.js';
import { kdsDeviceSession } from '../utils/kdsDeviceToken.js';
import { apiBaseUrl, isHubOrigin } from '../services/hubOrigin.js';

export const STAFF_APP_SESSION_EXPIRED = 'staffapp:session-expired';

const BUILT_IN_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';
const baseURL = apiBaseUrl(BUILT_IN_BASE);

const axiosInstance = axios.create({
  baseURL,
  headers: { 'Content-Type': 'application/json' },
  withCredentials: true,
});

/**
 * Did this request fail because the server was unreachable?
 *
 * "No HTTP response" alone is not enough. A request WE cancelled has no response
 * either, and the POS cancels routinely — a screen unmounts, the user moves
 * between views mid-flight. Treating those as an outage flipped the offline
 * banner constantly and queued a duplicate of a write the server may well have
 * already applied. Our own synthetic offline rejection is excluded too: the
 * request interceptor has already dealt with it.
 */
const CANCELLED = new Set(['ERR_CANCELED', 'ERR_OFFLINE']);
export const isNetworkError = (err) => {
  if (!err || err.response) return false;
  if (CANCELLED.has(err.code)) return false;
  if (err.name === 'CanceledError' || err.name === 'AbortError') return false;
  return true;
};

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
  // A paired kitchen screen has no auth cookie and no user. It carries a device
  // token instead, which is what `allowKdsDevice` (server) reads — and only ever
  // when nobody is logged in, so a human's request is byte-for-byte unchanged.
  const kdsToken = kdsDeviceSession(useAuthStore.getState().user);
  if (kdsToken && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${kdsToken}`;
  }

  if (config._skipOfflineQueue || config._offlineReplay) return config; // health ping etc. must probe

  /**
   * On a hub origin, a queueable write goes to the hub REGARDLESS of `online`.
   *
   * The hub's own `GET /health` answers exactly the body `connectionStore.ping()`
   * requires (print-agent-desktop/src/hub/api.js) — that is deliberate, so the client
   * does not sit under a false "offline" banner while the hub is up. But it also means
   * `online` is true for nearly the whole outage, and the `online` short-circuit below
   * would hand a punch straight to axios's real transport, which sends it to a
   * cloud-shaped URL (`/orders/manual`, `/orders/:id/settle`, ...) the hub does not
   * implement. That comes back a genuine 503 — a response exists, so
   * `isNetworkError()` is false and the response interceptor's queue-on-network-error
   * fallback never fires either. Nothing would reach `/hub/ops`, nothing would reach
   * IndexedDB, and the punch would simply fail. This check must run BEFORE the
   * `online` check for exactly that reason. Off a hub origin `isHubOrigin()` is false
   * and this changes nothing — the `online` gate below keeps its exact current
   * behaviour, which is what every production store depends on today.
   */
  if (isHubOrigin() && matchQueueable(config)) {
    const optimistic = await queueWrite(config);
    config.adapter = () => Promise.resolve(queuedResponse(config, optimistic));
    return config;
  }

  if (useConnectionStore.getState().online) return config;

  const method = (config.method || 'get').toLowerCase();
  if (matchQueueable(config)) {
    const optimistic = await queueWrite(config);
    config.adapter = () => Promise.resolve(queuedResponse(config, optimistic));
    return config;
  }
  if (method === 'get' && isCacheableGet(config.url)) {
    const cached = await readCache(cacheKey(config.url, config.params));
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
      cacheReadResponse(cacheKey(res.config.url, res.config.params), res.data);
    }
    return res;
  },
  async (err) => {
    const cfg = err.config || {};
    const url = cfg.url || '';

    // Offline safety net: a queueable write that hit a network error (e.g. wifi dropped
    // before the health-ping flipped us offline) → queue it instead of losing the order.
    if (isNetworkError(err) && matchQueueable(cfg) && !cfg._skipOfflineQueue && !cfg._offlineReplay) {
      // Queue first — losing an order is the unrecoverable outcome, so that happens
      // regardless. But do NOT declare the app offline off this one request: report
      // it as a strike and let the health ping decide, or a single reset connection
      // blanks the banner across every tab on the counter.
      const optimistic = await queueWrite(cfg);
      useConnectionStore.getState().noteNetworkFailure();
      return queuedResponse(cfg, optimistic);
    }

    // Offline: serve a cached copy of read GETs instead of failing the screen.
    if (isNetworkError(err) && cfg.method === 'get' && isCacheableGet(url) && !cfg._skipOfflineQueue) {
      const cached = await readCache(cacheKey(url, cfg.params));
      if (cached != null) {
        return { data: cached, status: 200, statusText: 'OK (offline cache)', headers: {}, config: cfg, _fromCache: true };
      }
    }

    // Real 401 (server reachable, session invalid) → log out. Never on a network
    // error: offline must not force a logout.
    // The staff app has its own sign-in. Its requests carry `skipAuthRedirect`: a dead
    // session there must raise the app's own "sign in again" state, never log the
    // dashboard store out and hard-navigate to /login (which would drop a half-typed
    // note or a photo already taken).
    if (err.response?.status === 401 && cfg.skipAuthRedirect) {
      window.dispatchEvent(new Event(STAFF_APP_SESSION_EXPIRED));
    } else if (err.response?.status === 401 && !isAuthAnswer401(url)) {
      /**
       * A kitchen screen has nobody to log in and no login to go back to, so it is
       * never sent to one — a login form above a kitchen pass reads as a crash.
       * The 401 is simply handed back to the caller, which for the board means the
       * error it already knows how to show.
       *
       * Deliberately NOT read as "this screen was revoked". A device token is
       * refused by every route outside the eight-route allowlist, so a 401 here is
       * ambiguous: `PATCH /orders/:id/assign-rider` is a normal kitchen action on a
       * route no device may call, and treating it as a revoke would blank the board
       * permanently — recoverable only by walking to the TV. The one route whose
       * 401 is unambiguous is `/kds/bootstrap`, which a device is entitled to call
       * and which fails only when the token is no longer paired. KdsDeviceLayout
       * owns that decision.
       */
      if (!kdsDeviceSession(useAuthStore.getState().user)) {
        useAuthStore.getState().logout();
        const path = window.location.pathname;
        window.location.href = path.startsWith('/superadmin') ? '/superadmin/login' : '/login';
      }
    }
    return Promise.reject(err);
  },
);

// Inventory password gate (#5): attaches a live unlock grant and, on a 423,
// prompts once and retries the original request. Installed centrally so every
// inventory screen is covered and none can be missed.
installInventoryUnlock(axiosInstance);

export default axiosInstance;
