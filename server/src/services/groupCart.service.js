/**
 * Group order cart store. Uses Redis when available (shared across workers); otherwise in-memory.
 * Keyed by groupId. Cart: { items, updatedAt, restaurantId, memberCount }. TTL 30 minutes.
 */

import { createClient } from 'redis';

const TTL_MS = 30 * 60 * 1000;
const TTL_SECONDS = 30 * 60;
const KEY_PREFIX = 'group:cart:';

const store = new Map();
let redisClient = null;
let redisFailedOnce = false;

async function getRedis() {
  if (redisFailedOnce) return null;
  if (redisClient) return redisClient;
  const client = createClient({ url: process.env.REDIS_URL || 'redis://localhost:6379' });
  client.on('error', () => {});
  try {
    await client.connect();
    redisClient = client;
    return redisClient;
  } catch (err) {
    if (!redisFailedOnce) {
      redisFailedOnce = true;
      console.warn('[groupCart] Redis unavailable, using in-memory store:', err.message);
    }
    return null;
  }
}

function pruneExpiredMemory() {
  const now = Date.now();
  for (const [id, data] of store.entries()) {
    if (data.updatedAt && now - data.updatedAt > TTL_MS) store.delete(id);
  }
}

function makeId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id = '';
  for (let i = 0; i < 6; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

function getDataIfValidMemory(groupId) {
  if (!groupId) return null;
  const data = store.get(groupId);
  if (!data) return null;
  if (data.updatedAt && Date.now() - data.updatedAt > TTL_MS) {
    store.delete(groupId);
    return null;
  }
  return data;
}

async function getDataRedis(groupId) {
  const r = await getRedis();
  if (!r) return null;
  try {
    const raw = await r.get(KEY_PREFIX + groupId);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data.updatedAt && Date.now() - data.updatedAt > TTL_MS) {
      await r.del(KEY_PREFIX + groupId);
      return null;
    }
    return data;
  } catch (_) {
    return null;
  }
}

async function setDataRedis(groupId, data) {
  const r = await getRedis();
  if (!r) return false;
  try {
    const payload = JSON.stringify({ ...data, updatedAt: Date.now() });
    await r.setEx(KEY_PREFIX + groupId, TTL_SECONDS, payload);
    return true;
  } catch (_) {
    return false;
  }
}

async function getData(groupId) {
  const fromRedis = await getDataRedis(groupId);
  if (fromRedis) return fromRedis;
  return getDataIfValidMemory(groupId);
}

/** Create group; returns groupId. Uses Redis when available so all workers see it. */
export async function createGroup(restaurantId) {
  const rid = restaurantId ? String(restaurantId) : null;
  const r = await getRedis();
  if (r) {
    for (let i = 0; i < 20; i++) {
      const groupId = makeId();
      const key = KEY_PREFIX + groupId;
      const data = JSON.stringify({
        items: [],
        updatedAt: Date.now(),
        restaurantId: rid,
        memberCount: 1,
      });
      try {
        const ok = await r.set(key, data, { NX: true, EX: TTL_SECONDS });
        if (ok) return groupId;
      } catch (_) {
        break;
      }
    }
  }
  pruneExpiredMemory();
  let groupId = makeId();
  while (store.has(groupId)) groupId = makeId();
  const now = Date.now();
  store.set(groupId, {
    items: [],
    updatedAt: now,
    restaurantId: rid,
    memberCount: 1,
  });
  return groupId;
}

export async function getCart(groupId) {
  const data = await getData(groupId);
  return data ? data.items || [] : null;
}

export async function getCartWithMeta(groupId) {
  const data = await getData(groupId);
  if (!data) return null;
  return {
    items: data.items || [],
    memberCount: typeof data.memberCount === 'number' ? data.memberCount : 1,
  };
}

export async function joinGroup(groupId) {
  const data = await getData(groupId);
  if (!data) return null;
  data.memberCount = (data.memberCount || 1) + 1;
  data.updatedAt = Date.now();
  const r = await getRedis();
  if (r) {
    try {
      await r.setEx(KEY_PREFIX + groupId, TTL_SECONDS, JSON.stringify(data));
      return { items: data.items || [], memberCount: data.memberCount };
    } catch (_) {
      return null;
    }
  }
  store.set(groupId, data);
  return { items: data.items || [], memberCount: data.memberCount };
}

export async function leaveGroup(groupId) {
  const data = await getData(groupId);
  if (!data) return null;
  data.memberCount = Math.max(0, (data.memberCount || 1) - 1);
  data.updatedAt = Date.now();
  const r = await getRedis();
  if (r) {
    try {
      await r.setEx(KEY_PREFIX + groupId, TTL_SECONDS, JSON.stringify(data));
      return { items: data.items || [], memberCount: data.memberCount };
    } catch (_) {
      return null;
    }
  }
  store.set(groupId, data);
  return { items: data.items || [], memberCount: data.memberCount };
}

export async function setCart(groupId, items) {
  const data = await getData(groupId);
  if (!data) return null;
  const normalized = Array.isArray(items)
    ? items.filter((i) => i && i.menuItemId != null && i.quantity > 0).map((i) => ({
        menuItemId: i.menuItemId,
        name: i.name ?? '',
        price: Number(i.price) || 0,
        quantity: Number(i.quantity) || 1,
        instructions: i.instructions ? String(i.instructions).slice(0, 200) : undefined,
      }))
    : [];
  data.items = normalized;
  data.updatedAt = Date.now();
  const r = await getRedis();
  if (r) {
    try {
      await r.setEx(KEY_PREFIX + groupId, TTL_SECONDS, JSON.stringify(data));
      return normalized;
    } catch (_) {
      return null;
    }
  }
  store.set(groupId, data);
  return normalized;
}

export async function groupExists(groupId) {
  const data = await getData(groupId);
  return data != null;
}

export async function getGroupRestaurantId(groupId) {
  const data = await getData(groupId);
  return data ? data.restaurantId ?? null : null;
}
