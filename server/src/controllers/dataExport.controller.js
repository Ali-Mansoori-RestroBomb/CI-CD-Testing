import archiver from 'archiver';
import { stringify } from 'csv-stringify/sync';
import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import Customer from '../models/Customer.js';
import StockLog from '../models/StockLog.js';
import ConnectImport from '../models/ConnectImport.js';
import StockLogV2 from '../models/v2/StockLog.js';
import IngredientV2 from '../models/v2/Ingredient.js';
import { isInventoryV2 } from '../services/v2/inventoryFlag.js';

const INVENTORY_V2_COLUMNS = [
  'date', 'ingredient', 'unit', 'type', 'quantity', 'unitCost',
  'referenceType', 'legacyReferenceType', 'reason', 'note', 'referenceId',
];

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

  let inventoryCount;
  if (await isInventoryV2(req.user.restaurantId)) {
    const logs = await StockLogV2.find({ restaurantId: req.user.restaurantId }).sort({ createdAt: 1 }).lean();
    const ingredients = new Map(
      (await IngredientV2.find({ restaurantId: req.user.restaurantId }).select('name unit').lean())
        .map((i) => [String(i._id), i]),
    );
    const rows = logs.map((l) => {
      const ing = ingredients.get(String(l.ingredientId));
      return {
        date: l.createdAt ? new Date(l.createdAt).toISOString() : '',
        ingredient: ing?.name || '',
        // `applyStockChange` never writes `unit` on a ledger row — only rows
        // carried over by the migration script do. Fall back to the
        // ingredient's current unit so real post-cutover rows aren't blank
        // (fix round 1, Finding I2).
        unit: l.unit || ing?.unit || '',
        type: l.type,
        quantity: l.quantity,
        unitCost: l.unitCost ?? '',
        referenceType: l.referenceType,
        legacyReferenceType: l.legacyReferenceType || '',
        reason: l.reason || '',
        note: l.note || '',
        referenceId: l.referenceId ? String(l.referenceId) : '',
      };
    });
    archive.append(
      stringify(
        rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, csvSafe(v)]))),
        { header: true, columns: INVENTORY_V2_COLUMNS },
      ),
      { name: 'inventory.csv' },
    );
    inventoryCount = rows.length;
  } else {
    const inventory = await StockLog.find({ restaurantId: req.user.restaurantId }).lean();
    archive.append(stringify(flatten(inventory), { header: true }), { name: 'inventory.csv' });
    inventoryCount = inventory.length;
  }

  const imports = await ConnectImport.find({ restaurantId: req.user.restaurantId }).lean();
  archive.append(stringify(flatten(imports), { header: true }), { name: 'imports.csv' });

  req.auditTargetCount = orders.length + items.length + customers.length + inventoryCount;
  await archive.finalize();
}
