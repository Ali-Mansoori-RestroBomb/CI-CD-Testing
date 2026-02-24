import { createClient } from 'redis';

let redisClient = null;

async function getRedis() {
  if (!redisClient) {
    redisClient = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
    redisClient.on('error', (err) => console.warn('[aiCache] Redis error, falling back to memory:', err.message));
    await redisClient.connect().catch(() => {
      redisClient = null;
    });
  }
  return redisClient;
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
