/**
 * In-memory store for group order carts. Keyed by groupId.
 * Cart: { items: [{ menuItemId, name, price, quantity, instructions? }], updatedAt }
 * TTL 30 minutes.
 */

const store = new Map();
const TTL_MS = 30 * 60 * 1000;

function pruneExpired() {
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

export function createGroup(restaurantId) {
  pruneExpired();
  let groupId = makeId();
  while (store.has(groupId)) groupId = makeId();
  const now = Date.now();
  store.set(groupId, { items: [], updatedAt: now, restaurantId: restaurantId ? String(restaurantId) : null });
  return groupId;
}

export function getCart(groupId) {
  if (!groupId) return null;
  const data = store.get(groupId);
  if (!data) return null;
  if (data.updatedAt && Date.now() - data.updatedAt > TTL_MS) {
    store.delete(groupId);
    return null;
  }
  return data.items || [];
}

export function setCart(groupId, items) {
  if (!groupId) return null;
  const data = store.get(groupId);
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
  return data.items;
}

export function groupExists(groupId) {
  if (!groupId) return false;
  const data = store.get(groupId);
  if (!data) return false;
  if (data.updatedAt && Date.now() - data.updatedAt > TTL_MS) {
    store.delete(groupId);
    return false;
  }
  return true;
}

export function getGroupRestaurantId(groupId) {
  const data = store.get(groupId);
  if (!data || (data.updatedAt && Date.now() - data.updatedAt > TTL_MS)) return null;
  return data.restaurantId ?? null;
}
