// detectors/petpooja.js
export const meta = { name: 'petpooja', version: '1.0.0' };

const KNOWN_HEADERS = new Set([
  'Restaurant ID', 'Bill No', 'Date', 'KOT', 'Customer Name', 'Customer Phone',
  'Bill Amount', 'Discount', 'Tax', 'Payment Mode', 'Order Type', 'Items',
]);

export function detect(headers /* , rows */) {
  if (!headers || !headers.length) return 0;
  const hits = headers.filter((h) => KNOWN_HEADERS.has(h)).length;
  return Math.min(1, hits / 6); // 6 hits → 1.0
}

export function mapOrders(rows) {
  return rows.map((r) => ({
    externalOrderId: r['Bill No'],
    placedAt: r['Date'] ? new Date(r['Date']) : null,
    total: parseFloat(r['Bill Amount']) || 0,
    paymentMethod: (r['Payment Mode'] || '').toLowerCase() || null,
    channel: (r['Order Type'] || 'dinein').toString().toLowerCase().replace(/[^a-z]/g, ''),
    customer: r['Customer Phone']
      ? { name: r['Customer Name'] || null, phone: r['Customer Phone'] }
      : null,
    items: parseItems(r['Items']),
  }));
}

function parseItems(s) {
  if (!s) return [];
  return s
    .split(';')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((token) => {
      const m = token.match(/^(.+?)\s*[xX×]\s*(\d+)\s*[@]\s*([\d.]+)$/);
      if (!m) return { name: token, quantity: 1, price: 0 };
      return { name: m[1].trim(), quantity: parseInt(m[2], 10), price: parseFloat(m[3]) };
    });
}

export function mapMenu(rows) {
  return rows
    .map((r) => ({
      externalItemId: r['Item ID'] || r['Item Code'],
      name: r['Item Name'],
      category: r['Category'] || 'uncategorised',
      price: parseFloat(r['Price']) || 0,
    }))
    .filter((x) => x.externalItemId && x.name);
}

export function mapCustomers(rows) {
  return rows
    .map((r) => ({
      name: r['Name'] || null,
      phone: r['Phone'] || r['Mobile'],
      email: r['Email'] || null,
    }))
    .filter((x) => x.phone);
}

export function mapInventory(/* rows */) {
  return [];
}
