import axios from './axiosInstance.js';

const base = (rid) => `/restaurants/${rid}/orders`;

export async function kdsDone(restaurantId, orderId, { itemIndexes, station = null }) {
  const { data } = await axios.post(`${base(restaurantId)}/${orderId}/kds/done`, { itemIndexes, ...(station ? { station } : {}) });
  return data;
}

export async function kdsDoneMany(restaurantId, entries, station = null) {
  const { data } = await axios.post(`${base(restaurantId)}/kds/done-many`, { entries, ...(station ? { station } : {}) });
  return data;
}

export async function kdsUndo(restaurantId, orderId, itemIndexes) {
  const { data } = await axios.post(`${base(restaurantId)}/${orderId}/kds/undo`, { itemIndexes });
  return data;
}

// Fix round 1 item 2: Served used to go through useKitchenActions.updateStatus,
// whose errors land on the page banner (invisible on a scrolled TV) and which
// has no per-order pending state (so a double-tap can fire the PATCH twice).
// Routing it through the same board hook as every other tap gives it the same
// per-card pending/error treatment.
// No `version`: Order has no such field (an earlier draft sent order.version,
// which was always undefined).
export async function kdsServe(restaurantId, orderId) {
  const { data } = await axios.patch(`${base(restaurantId)}/${orderId}/status`, { status: 'served' });
  return data;
}
