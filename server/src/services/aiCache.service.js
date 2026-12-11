import { createClient } from 'redis';

let redisClient = null;
let redisFailedOnce = false;

async function getRedis() {
  if (redisFailedOnce) return null;
  if (redisClient) return redisClient;
  const client = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
  client.on('error', () => { /* log only on first connect failure below */ });
  try {
    await client.connect();
    redisClient = client;
    return redisClient;
  } catch (err) {
    if (!redisFailedOnce) {
      redisFailedOnce = true;
      console.warn('[aiCache] Redis unavailable, using in-memory cache:', err.message);
    }
    return null;
  }
}

const memFallback = new Map();

export async function getAICache(key) {
  try {
    const r = await getRedis();
    if (r) {
      const val = await r.get(`ai:${key}`);
      return val ? JSON.parse(val) : null;
    }
  } catch (_) {}
  return memFallback.get(key) ?? null;
}

export async function setAICache(key, value, ttlSeconds) {
  try {
    const r = await getRedis();
    if (r) {
      await r.setEx(`ai:${key}`, ttlSeconds, JSON.stringify(value));
      return;
    }
  } catch (_) {}
  memFallback.set(key, value);
  setTimeout(() => memFallback.delete(key), ttlSeconds * 1000);
}

export async function deleteAICacheByPattern(pattern) {
  try {
    const r = await getRedis();
    if (r) {
      const keys = await r.keys(`ai:${pattern}`);
      if (keys.length > 0) await r.del(keys);
    }
  } catch (_) {}
}
