import archiver from 'archiver';
import { stringify } from 'csv-stringify/sync';
import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import Customer from '../models/Customer.js';
import StockLog from '../models/StockLog.js';
import ConnectImport from '../models/ConnectImport.js';

// In-memory rate limiter — sufficient for single-process; Spec C ports this to Redis.
const RATE_LIMIT_TTL = 24 * 60 * 60 * 1000;
const lastExportByRestaurant = new Map();

function rateLimited(restaurantId) {
  const last = lastExportByRestaurant.get(String(restaurantId));
  if (!last) return false;
  return Date.now() - last < RATE_LIMIT_TTL;
}

/**
 * Neutralize spreadsheet formula injection: prefix a single quote to any string
 * cell that begins with a formula trigger so Excel/Sheets treat it as text.
 * Non-string values (numbers, booleans, Date, null, undefined) pass through unchanged.
 */
export function csvSafe(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

function flatten(docs) {
  return docs.map((d) => {
    const o = d.toObject ? d.toObject() : { ...d };
    // simple flatten one level deep — preserves dataOrigin.kind etc.
    for (const k of Object.keys(o)) {
      if (o[k] && typeof o[k] === 'object' && !Array.isArray(o[k]) && !(o[k] instanceof Date)) {
        for (const [nk, nv] of Object.entries(o[k])) o[`${k}.${nk}`] = csvSafe(nv);
        delete o[k];
      } else if (Array.isArray(o[k])) {
        o[k] = csvSafe(JSON.stringify(o[k]));
      } else {
        o[k] = csvSafe(o[k]);
      }
    }
    return o;
  });
}

export async function exportData(req, res) {
  if (rateLimited(req.user.restaurantId)) {
    return res.status(429).json({ error: 'rate-limited', code: 'EXPORT_RATE_LIMITED' });
  }
  lastExportByRestaurant.set(String(req.user.restaurantId), Date.now());

  res.attachment(`restrobomb-export-${Date.now()}.zip`);
  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.pipe(res);

  const orders = await Order.find({ restaurantId: req.user.restaurantId }).lean();
  archive.append(stringify(flatten(orders), { header: true }), { name: 'orders.csv' });

  const items = await MenuItem.find({ restaurantId: req.user.restaurantId }).lean();
  archive.append(stringify(flatten(items), { header: true }), { name: 'menu.csv' });

  const customers = await Customer.find({ restaurantId: req.user.restaurantId }).lean();
  archive.append(stringify(flatten(customers), { header: true }), { name: 'customers.csv' });

  const inventory = await StockLog.find({ restaurantId: req.user.restaurantId }).lean();
  archive.append(stringify(flatten(inventory), { header: true }), { name: 'inventory.csv' });

  const imports = await ConnectImport.find({ restaurantId: req.user.restaurantId }).lean();
  archive.append(stringify(flatten(imports), { header: true }), { name: 'imports.csv' });

  req.auditTargetCount = orders.length + items.length + customers.length + inventory.length;
  await archive.finalize();
}
