/**
 * Share one computation between identical board reads (Perf Batch A2).
 *
 * The Spot Map, table map and KDS poll the same few endpoints — `/orders`,
 * `/orders/active-by-table`, `/bill-requests` — from every open till of a
 * restaurant, all asking the same question. Each 304 still costs the full
 * query and serialization (Express can only compute the ETag from the finished
 * body). (The older Spot Map's same-millisecond `/orders` pair is two DIFFERENT
 * scopes — counter and delivery — so it never shares a key; the client-side
 * fix in SpotMapPage removes that one.) On 2026-09-19 at 11:15 IST that
 * put the single API process at 108% CPU with event-loop p95 at 305 ms.
 *
 * This middleware sits in front of those handlers, AFTER their auth/plan
 * gates, and keys on (endpoint, restaurantId, query string). The handlers
 * read nothing else from the request, so two tills asking the same question
 * get the same answer:
 *
 *   - a read that arrives while an identical one is computing waits for it;
 *   - a finished answer is reused for `ttlMs` (2 s by default).
 *
 * Staleness is bounded by writes, not just by time. Every write to Order,
 * TableSession, Table or WaitlistEntry bumps that restaurant's version (see
 * models/plugins/readCacheInvalidation.js), and an entry is only served while
 * its version is current. A write whose restaurant can't be read off the query
 * bumps every restaurant. So a punch, settle or status change is visible to
 * the very next read — which is the read its socket event triggers. The TTL
 * only covers writes that bypass Mongoose middleware (none on these models
 * outside one-off scripts) and settings/menu changes the answers also read.
 *
 * Versions live in this process's memory. Under PM2/Node cluster mode another
 * worker's write would not bump them, so the whole thing turns itself off in a
 * cluster worker. `READ_COALESCE_DISABLED=1` is the kill switch;
 * `READ_COALESCE_TTL_MS` overrides the TTL (0 disables sharing too).
 */
import cluster from 'node:cluster';

function ttlFromEnv() {
  const raw = process.env.READ_COALESCE_TTL_MS;
  if (raw == null || raw === '') return 2000;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 2000;
}

const DEFAULT_TTL_MS = ttlFromEnv();
const MAX_ENTRIES = 2000;
const SWEEP_MS = 5000;
const STATS_LOG_MS = 5 * 60 * 1000;

function initiallyDisabled() {
  return process.env.READ_COALESCE_DISABLED === '1' || cluster.isWorker || DEFAULT_TTL_MS === 0;
}

const state = {
  disabled: initiallyDisabled(),
  globalVersion: 0,
  versions: new Map(), // restaurantId -> number
  cache: new Map(), // key -> { version, at, ttlMs, body }
  inflight: new Map(), // key -> { version, promise }
  stats: { hit: 0, joined: 0, miss: 0, uncached: 0 },
};

export function readVersion(restaurantId) {
  return `${state.globalVersion}:${state.versions.get(String(restaurantId)) || 0}`;
}

/** Called after a write that touched this restaurant's board data. */
export function bumpRestaurant(restaurantId) {
  if (restaurantId == null) return bumpAll();
  const k = String(restaurantId);
  state.versions.set(k, (state.versions.get(k) || 0) + 1);
}

/** Called after a write whose restaurant can't be determined. */
export function bumpAll() {
  state.globalVersion += 1;
}

// JSON of the sorted entries, not a hand-joined `k=v&…` string: a key or value
// containing `=`/`&`/quotes can't make two different queries collide.
function canonicalQuery(query) {
  if (!query) return '[]';
  return JSON.stringify(Object.keys(query).sort().map((k) => [k, query[k]]));
}

/** Drop entries that can never be served again: expired, or from an older version. */
export function _sweep(now = Date.now()) {
  for (const [k, e] of state.cache) {
    const rid = k.split('|')[1];
    if (now - e.at >= e.ttlMs || e.version !== readVersion(rid)) state.cache.delete(k);
  }
}

function prune(now) {
  if (state.cache.size <= MAX_ENTRIES) return;
  for (const [k, e] of state.cache) {
    if (now - e.at >= e.ttlMs) state.cache.delete(k);
  }
  // Still over after dropping expired entries: drop oldest-inserted first.
  while (state.cache.size > MAX_ENTRIES) {
    state.cache.delete(state.cache.keys().next().value);
  }
}

function sendShared(res, body, tag) {
  res.set('X-Read-Cache', tag);
  res.status(200);
  res.type('json');
  return res.send(body);
}

/**
 * @param {string} name endpoint name, part of the key so two endpoints with
 *   the same query never share an answer
 * @param {{ ttlMs?: number }} [opts]
 */
export function coalesceRead(name, { ttlMs = DEFAULT_TTL_MS } = {}) {
  return function coalesceReadMiddleware(req, res, next) {
    if (state.disabled || req.method !== 'GET') return next();
    const rid = req.params?.restaurantId;
    if (!rid) return next();
    // Tenant check. On these routes the ONLY check that the caller belongs to
    // this restaurant is the handler's assertRestaurantMatch — and a shared
    // answer skips the handler. So share only with a caller the handler would
    // have let through; anyone else goes to the handler and gets its 403.
    if (req.user?.restaurantId == null || String(req.user.restaurantId) !== String(rid)) return next();

    const key = `${name}|${rid}|${canonicalQuery(req.query)}`;
    const version = readVersion(rid);
    const now = Date.now();

    const cached = state.cache.get(key);
    if (cached && cached.version === version && now - cached.at < cached.ttlMs) {
      state.stats.hit += 1;
      return sendShared(res, cached.body, 'hit');
    }

    // Join only a computation that started at the same version: a read that
    // arrives after a write must not be answered with pre-write data.
    const pending = state.inflight.get(key);
    if (pending && pending.version === version) {
      pending.promise
        .then((result) => {
          if (result) {
            state.stats.joined += 1;
            sendShared(res, result.body, 'joined');
          } else {
            next(); // the shared computation failed — compute our own
          }
        })
        .catch(next);
      return undefined;
    }

    // Leader: run the handler and capture its JSON answer.
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    const flight = { version, promise };
    state.inflight.set(key, flight);
    let settled = false;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      if (state.inflight.get(key) === flight) state.inflight.delete(key);
      resolve(result);
    };

    const originalJson = res.json;
    res.json = function coalescedJson(body) {
      res.json = originalJson;
      if (res.statusCode !== 200) {
        state.stats.uncached += 1;
        settle(null);
        return originalJson.call(res, body);
      }
      let str;
      try { str = JSON.stringify(body); } catch { str = undefined; }
      if (typeof str !== 'string') {
        state.stats.uncached += 1;
        settle(null);
        return originalJson.call(res, body);
      }
      const doneAt = Date.now();
      const result = { version, at: doneAt, ttlMs, body: str };
      // A write that landed while we computed makes this answer possibly stale:
      // hand it to the reads that were already waiting (they arrived before the
      // write), but don't keep it for later ones.
      if (readVersion(rid) === version) {
        state.cache.set(key, result);
        prune(doneAt);
      }
      state.stats.miss += 1;
      settle(result);
      res.set('X-Read-Cache', 'miss');
      res.type('json');
      return res.send(str);
    };
    // The handler answered some other way (next(err) → error handler, a send,
    // a dropped connection): release the waiters so they compute their own.
    res.once('finish', () => settle(null));
    res.once('close', () => settle(null));
    return next();
  };
}

/** Test hook: clear all state; `disabled` overrides the env/cluster default. */
export function _resetReadCoalescer({ disabled } = {}) {
  state.disabled = disabled ?? initiallyDisabled();
  state.globalVersion = 0;
  state.versions.clear();
  state.cache.clear();
  state.inflight.clear();
  state.stats = { hit: 0, joined: 0, miss: 0, uncached: 0 };
}

export function readCoalescerStats() {
  return { ...state.stats, entries: state.cache.size, disabled: state.disabled };
}

// Expired answers would otherwise sit in memory until MAX_ENTRIES forces a
// prune — every Orders-page search keystroke and page leaves one behind.
if (!state.disabled) {
  const sweep = setInterval(() => _sweep(), SWEEP_MS);
  sweep.unref?.();
}

// One line every 5 minutes so prod can confirm the hit rate from `pm2 logs`.
if (!state.disabled && process.env.NODE_ENV !== 'test') {
  const t = setInterval(() => {
    const { hit, joined, miss, uncached } = state.stats;
    const total = hit + joined + miss + uncached;
    if (!total) return;
    const shared = hit + joined;
    console.log(`[readCoalescer] 5m: ${total} reads, ${shared} shared (${Math.round((shared / total) * 100)}%) — hit ${hit}, joined ${joined}, computed ${miss}, uncached ${uncached}`);
    state.stats = { hit: 0, joined: 0, miss: 0, uncached: 0 };
  }, STATS_LOG_MS);
  t.unref?.();
}
