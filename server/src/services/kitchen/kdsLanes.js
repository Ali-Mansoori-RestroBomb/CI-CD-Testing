export const FULFILLMENT = {
  COUNTER: 'counter',
  DINE_IN: 'dine_in',
  ROOM: 'room',
  DELIVERY: 'delivery',
};

const LANE_META = {
  counter: { key: 'counter', identifier: 'token', label: 'Counter' },
  dine_in: { key: 'dine_in', identifier: 'table', label: 'Dine-in' },
  room: { key: 'room', identifier: 'room', label: 'Room service' },
  delivery: { key: 'delivery', identifier: 'order', label: 'Delivery' },
};

/** Map one order to its fulfillment lane key. */
export function laneForOrder(order) {
  if (order?.source === 'swiggy' || order?.source === 'zomato') return FULFILLMENT.DELIVERY;
  if (order?.tableType === 'room') return FULFILLMENT.ROOM;
  if (order?.orderType === 'counter') return FULFILLMENT.COUNTER;
  if (order?.orderType === 'delivery') return FULFILLMENT.DELIVERY;
  return FULFILLMENT.DINE_IN;
}

/** Returns the LANE_META entry for a key (used by the plan builder). */
export function laneMeta(key) {
  return LANE_META[key] || null;
}

/**
 * Decide which lanes a restaurant runs, from settings + segment defaults.
 * Segment only sets which lane is primary; presence comes from settings.
 */
export function resolveActiveLanes(restaurant) {
  const seg = restaurant?.segment || null;
  const s = restaurant?.settings || {};
  const counterOn = s.takeawayEnabled === true || seg === 'cafe' || seg === 'qsr';
  const deliveryOn = s.deliveryEnabled === true || seg === 'cloud_kitchen';
  const roomOn = s.roomServiceEnabled === true;
  const dineInOn = seg !== 'cloud_kitchen';

  const lanes = [];
  if (counterOn) lanes.push(LANE_META.counter);
  if (dineInOn) lanes.push(LANE_META.dine_in);
  if (roomOn) lanes.push(LANE_META.room);
  if (deliveryOn) lanes.push(LANE_META.delivery);

  const primaryKey =
    seg === 'cloud_kitchen' ? 'delivery'
    : seg === 'cafe' || seg === 'qsr' ? 'counter'
    : 'dine_in';

  return { lanes, primaryKey };
}
