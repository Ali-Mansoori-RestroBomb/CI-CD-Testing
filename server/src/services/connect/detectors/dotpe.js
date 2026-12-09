// detectors/dotpe.js — skeleton; mappers will be fleshed out when real sample exports land
export const meta = { name: 'dotpe', version: '0.1.0' };

const MARKER_HEADERS = new Set([
  'dotpe_order_ref', 'order_value', 'phone_no', 'delivery_address',
]);

export function detect(headers /* , rows */) {
  if (!headers || !headers.length) return 0;
  const hits = headers.filter((h) => MARKER_HEADERS.has(h)).length;
  return Math.min(1, hits / 3); // 3+ hits → >= 1.0
}

export function mapOrders(rows) { return []; }
export function mapMenu(rows) { return []; }
export function mapCustomers(rows) { return []; }
export function mapInventory(rows) { return []; }
