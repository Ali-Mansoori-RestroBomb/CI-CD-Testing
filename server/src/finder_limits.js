/**
 * finder_limits.js
 *
 * Per-endpoint rate-limit configuration and SSE concurrency tracker for the
 * Restaurant Finder routes.
 *
 * These per-IP limits are a cheap first filter; an IP-bouncing attacker defeats
 * them — the brain's global LLM cost-cap (FINDER_DAILY_LLM_TOKENS) is the real
 * wall.
 */

/**
 * Returns the numeric limit config for the Finder-specific rate limiters,
 * driven by optional env-var overrides.
 *
 * @param {Record<string,string>} env  - typically process.env (or a subset for tests)
 * @returns {{ recommendMax: number, conciergeMax: number, sseMaxPerIp: number }}
 */
export function getFinderLimitConfig(env) {
  // Use Number.isFinite to avoid treating '0' as "not set" (|| would skip it).
  const parseOr = (val, def) => {
    const n = parseInt(val, 10);
    return Number.isFinite(n) ? n : def;
  };
  const recommendMax = Math.max(5, parseOr(env.RATE_LIMIT_RECOMMEND_MAX, 10));
  const conciergeMax = Math.max(2, parseOr(env.RATE_LIMIT_CONCIERGE_MAX,  5));
  const sseMaxPerIp  = Math.max(1, parseOr(env.RATE_LIMIT_SSE_MAX,        3));
  return { recommendMax, conciergeMax, sseMaxPerIp };
}

/**
 * Creates an in-memory per-IP SSE concurrency tracker.
 *
 * acquire(ip) → true  if the IP has a free slot (count is incremented).
 * acquire(ip) → false if the IP has already reached maxPerIp open streams.
 * release(ip)        decrements the count for that IP (floor 0).
 *
 * @param {number} maxPerIp
 * @returns {{ acquire(ip: string): boolean, release(ip: string): void }}
 */
export function makeSseTracker(maxPerIp) {
  /** @type {Map<string, number>} */
  const counts = new Map();

  return {
    acquire(ip) {
      const current = counts.get(ip) || 0;
      if (current >= maxPerIp) return false;
      counts.set(ip, current + 1);
      return true;
    },
    release(ip) {
      const current = counts.get(ip) || 0;
      const next = current - 1;
      if (next <= 0) {
        counts.delete(ip);
      } else {
        counts.set(ip, next);
      }
    },
  };
}
