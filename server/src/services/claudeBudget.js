import { createClient } from 'redis';

/** Per-tier daily call limits (calls per restaurant per day). */
const DAILY_BUDGET = {
  growth: 50,
  pro: 200,
  enterprise: 1000,
};
const DEFAULT_DAILY_LIMIT = 20;

let redisClient = null;

async function getRedis() {
  if (!redisClient) {
    redisClient = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
    redisClient.on('error', (err) => console.warn('[claudeBudget] Redis error, falling back to memory:', err.message));
    await redisClient.connect().catch(() => {
      redisClient = null;
    });
  }
  return redisClient;
}

function getUTCDateKey() {
  return new Date().toISOString().slice(0, 10);
}

const memBudget = new Map();

function getMemoryBudgetKey(restaurantId) {
  return `budget:${restaurantId}:${getUTCDateKey()}`;
}

/**
 * Returns { allowed, used, limit } for a Claude API call. If allowed, the counter was incremented.
 * Uses Redis when available; falls back to in-memory per-restaurant counters.
 */
export async function checkAndIncrementBudget(restaurantId, planTier) {
  const limit = DAILY_BUDGET[planTier] ?? DEFAULT_DAILY_LIMIT;
  const key = getMemoryBudgetKey(restaurantId);

  try {
    const r = await getRedis();
    if (r) {
      const count = await r.incr(key);
      if (count === 1) await r.expire(key, 86400);
      if (count > limit) {
        await r.decr(key);
        return { allowed: false, used: count - 1, limit };
      }
      return { allowed: true, used: count, limit };
    }
  } catch (_) {}

  const cur = (memBudget.get(key) ?? 0) + 1;
  memBudget.set(key, cur);
  if (cur > limit) {
    memBudget.set(key, cur - 1);
    return { allowed: false, used: cur - 1, limit };
  }
  return { allowed: true, used: cur, limit };
}

/**
 * Legacy: returns true if allowed and increments. Use checkAndIncrementBudget(restaurantId, planTier) for per-restaurant limits.
 * When CLAUDE_DAILY_MAX_CALLS is set, uses global cap; otherwise always allows (no per-restaurant check).
 */
const DAILY_MAX = process.env.CLAUDE_DAILY_MAX_CALLS
  ? Math.max(0, parseInt(process.env.CLAUDE_DAILY_MAX_CALLS, 10))
  : null;
let currentDate = '';
let count = 0;

function getTodayKey() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'UTC' });
}

export function checkAndIncrement() {
  if (DAILY_MAX == null) return true;
  const today = getTodayKey();
  if (today !== currentDate) {
    currentDate = today;
    count = 0;
  }
  if (count >= DAILY_MAX) return false;
  count += 1;
  return true;
}
