import axios from '../api/axiosInstance.js';

// GET /restaurants/me no longer carries logoPrint (~55 KB at stores with a receipt
// logo). The screens that draw it — browser print and the receipt designer — load
// it here, once per page per restaurant.
const cache = new Map(); // restaurantId -> Promise<logoPrint|null>

export function loadLogoPrint(restaurant) {
  // An older server still sends logoPrint inline — use it as-is.
  if (restaurant && restaurant.logoPrint !== undefined) return Promise.resolve(restaurant.logoPrint || null);
  if (!restaurant?.hasLogoPrint) return Promise.resolve(null);
  const key = String(restaurant._id || '');
  if (!cache.has(key)) {
    cache.set(key, axios.get('/restaurants/me/logo-print')
      .then(({ data }) => data?.logoPrint || null)
      .catch(() => { cache.delete(key); return null; }));
  }
  return cache.get(key);
}

export async function withLogoPrint(restaurant) {
  if (!restaurant || restaurant.logoPrint !== undefined) return restaurant;
  return { ...restaurant, logoPrint: await loadLogoPrint(restaurant) };
}

export function invalidateLogoPrint() {
  cache.clear();
}
