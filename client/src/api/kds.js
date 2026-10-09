import axios from './axiosInstance.js';

const base = (rid) => `/restaurants/${rid}/orders`;

/**
 * How long a board tap waits for the server before giving up. Benne Podi's TV had
 * taps sit in flight for minutes (2026-10-08) with the card frozen on "Saving…";
 * a tap that gives up says so on the card and can simply be tapped again — every
 * KDS write is idempotent (done sets preparedQty = quantity), so a late arrival of
 * the first one is harmless.
 */
export const KDS_TAP_TIMEOUT_MS = 10000;
const bounded = { timeout: KDS_TAP_TIMEOUT_MS };

export async function kdsDone(restaurantId, orderId, { itemIndexes, station = null }) {
  const { data } = await axios.post(`${base(restaurantId)}/${orderId}/kds/done`, { itemIndexes, ...(station ? { station } : {}) }, bounded);
  return data;
}

export async function kdsDoneMany(restaurantId, entries, station = null) {
  const { data } = await axios.post(`${base(restaurantId)}/kds/done-many`, { entries, ...(station ? { station } : {}) }, bounded);
  return data;
}

export async function kdsUndo(restaurantId, orderId, itemIndexes) {
  const { data } = await axios.post(`${base(restaurantId)}/${orderId}/kds/undo`, { itemIndexes }, bounded);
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
  const { data } = await axios.patch(`${base(restaurantId)}/${orderId}/status`, { status: 'served' }, bounded);
  return data;
}
