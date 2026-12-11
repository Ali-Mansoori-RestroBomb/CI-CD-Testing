// print-agent-desktop/src/hub/loginLimiter.js

const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_MAX_ATTEMPTS = 10;

/**
 * A small in-memory per-IP limiter for `POST /api/v1/auth/login` on the hub.
 *
 * High/Medium #6 of the final review: the cloud's equivalent route has `loginLimiter`
 * (express-rate-limit, in `server/src/routes/auth.routes.js`); the hub had nothing,
 * on a server bound to `0.0.0.0` on the shop wifi. Each attempt costs a
 * `bcrypt.compare` on the same single-threaded event loop that drives the printers,
 * so an unthrottled login is both a brute-force surface against the staff roster
 * and a way for anyone on shared wifi to stall KOT printing mid-service.
 *
 * The plan forbids a new agent dependency beyond `bcryptjs`, so this is not
 * `express-rate-limit` — a fixed-window counter in a `Map` is enough for a single
 * Express process with no reverse proxy in front of it.
 */
export function createLoginLimiter({ windowMs = DEFAULT_WINDOW_MS, max = DEFAULT_MAX_ATTEMPTS, now = () => Date.now() } = {}) {
  const hits = new Map(); // ip -> { count, resetAt }

  return {
    /** True if this IP may attempt another login right now; false to fail closed. */
    check(ip) {
      const key = ip || 'unknown';
      const t = now();
      const entry = hits.get(key);
      if (!entry || entry.resetAt <= t) {
        hits.set(key, { count: 1, resetAt: t + windowMs });
        return true;
      }
      if (entry.count >= max) return false;
      entry.count += 1;
      return true;
    },

    /**
     * Drop windows that have already expired. Called on a timer — the same
     * pattern as `createAuth`'s `sweep()` — so a long outage, or someone simply
     * scanning IPs, cannot grow the map without bound.
     */
    sweep() {
      const t = now();
      for (const [ip, entry] of hits) if (entry.resetAt <= t) hits.delete(ip);
    },
  };
}
