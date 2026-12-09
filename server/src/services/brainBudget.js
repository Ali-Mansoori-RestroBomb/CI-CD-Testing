/**
 * Brain budget — per-restaurant daily limits for brain API calls.
 * Same Redis-with-fallback pattern as claudeBudget.js.
 * Reads limits from plan tier (brainDailyLimit/brainLlmLimit when added to plans).
 *
 * Per spec Section 9:
 * Starter: 30 brain, 10 LLM
 * Growth: 200 brain, 80 LLM
 * Pro: 1000 brain, 400 LLM
 * Enterprise: 5000 brain, 2000 LLM
 */

import { createClient } from 'redis';

const BRAIN_DAILY_LIMIT = {
  starter: 30,
  growth: 200,
  pro: 1000,
  enterprise: 5000,
};
const BRAIN_LLM_LIMIT = {
  starter: 10,
  growth: 80,
  pro: 400,
  enterprise: 2000,
};
const DEFAULT_BRAIN_LIMIT = 30;
const DEFAULT_LLM_LIMIT = 10;

let redisClient = null;
let redisFailedOnce = false;

async function getRedis() {
  if (redisFailedOnce) return null;
  if (redisClient) return redisClient;
  const client = createClient({
    url: process.env.REDIS_URL || 'redis://localhost:6379',
    socket: {
      connectTimeout: 2000,
      reconnectStrategy: false,
    },
  });
  client.on('error', () => {});
  try {
    await client.connect();
    redisClient = client;
    return redisClient;
  } catch (err) {
    if (!redisFailedOnce) {
      redisFailedOnce = true;
      console.warn('[brainBudget] Redis unavailable, using in-memory budget:', err.message);
    }
    return null;
  }
}

function getUTCDateKey() {
  return new Date().toISOString().slice(0, 10);
}

const memBudget = new Map();

function getBudgetKey(restaurantId, suffix) {
  return `brain:${suffix}:${restaurantId}:${getUTCDateKey()}`;
}

/**
 * Returns { allowed, used, limit } for a brain API call.
 * If allowed, the counter was incremented.
 * @param {string} restaurantId
 * @param {string} planTier - starter | growth | pro | enterprise
 * @param {'brain'|'llm'} type - 'brain' for total calls, 'llm' for LLM-only
 */
export async function checkAndIncrementBrainBudget(restaurantId, planTier, type = 'brain') {
  const limits = type === 'llm' ? BRAIN_LLM_LIMIT : BRAIN_DAILY_LIMIT;
  const limit = limits[planTier] ?? (type === 'llm' ? DEFAULT_LLM_LIMIT : DEFAULT_BRAIN_LIMIT);
  const key = getBudgetKey(restaurantId, type);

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
