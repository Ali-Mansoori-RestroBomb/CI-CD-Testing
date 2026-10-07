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
