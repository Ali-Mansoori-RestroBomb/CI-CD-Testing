// detectors/ristro365.js — skeleton; mappers will be fleshed out when real sample exports land
export const meta = { name: 'ristro365', version: '0.1.0' };

const MARKER_HEADERS = new Set([
  'r3_bill_no', 'r3_outlet', 'r3_customer_mobile',
]);

export function detect(headers /* , rows */) {
  if (!headers || !headers.length) return 0;
  const hits = headers.filter((h) => MARKER_HEADERS.has(h)).length;
  return Math.min(1, hits / 2); // 2+ hits → >= 1.0
}

export function mapOrders(rows) { return []; }
export function mapMenu(rows) { return []; }
export function mapCustomers(rows) { return []; }
export function mapInventory(rows) { return []; }
