import Order from '../../models/Order.js';
import MenuItem from '../../models/MenuItem.js';
import Customer from '../../models/Customer.js';
import StockLog from '../../models/StockLog.js';

const CHUNK = 1000;

async function bulkUpsert(Model, records, filterFor, { onProgress, entity } = {}) {
  let written = 0;
  for (let i = 0; i < records.length; i += CHUNK) {
    const chunk = records.slice(i, i + CHUNK);
    const ops = chunk.map((rec) => ({
      updateOne: {
        filter: filterFor(rec),
        update: { $setOnInsert: rec },
        upsert: true,
      },
    }));
    const res = await Model.bulkWrite(ops, { ordered: false });
    written += (res.upsertedCount || 0) + (res.modifiedCount || 0);
    onProgress?.({ entity, done: i + chunk.length, total: records.length });
  }
  return { written };
}

export async function ingestOrders(records, opts) {
  // Order needs orderNumber too; map from externalOrderId
  const mapped = records.map((r) => ({ ...r, orderNumber: r.externalOrderId, items: r.items || [] }));
  return bulkUpsert(
    Order,
    mapped,
    (rec) => ({ restaurantId: rec.restaurantId, 'dataOrigin.kind': rec.dataOrigin.kind, externalOrderId: rec.externalOrderId }),
    { ...opts, entity: 'orders' }
  );
}

export async function ingestMenu(records, opts) {
  return bulkUpsert(
    MenuItem,
    records,
    (rec) => ({ restaurantId: rec.restaurantId, 'dataOrigin.kind': rec.dataOrigin.kind, externalItemId: rec.externalItemId }),
    { ...opts, entity: 'menu' }
  );
}

export async function ingestCustomers(records, opts) {
  // Customers keyed by (restaurantId, phone)
  return bulkUpsert(
    Customer,
    records,
    (rec) => ({ restaurantId: rec.restaurantId, phone: rec.phone }),
    { ...opts, entity: 'customers' }
  );
}

export async function ingestInventory(records, opts) {
  return bulkUpsert(
    StockLog,
    records,
    (rec) => ({ restaurantId: rec.restaurantId, 'dataOrigin.kind': rec.dataOrigin.kind, externalRefId: rec.externalRefId, timestamp: rec.timestamp }),
    { ...opts, entity: 'inventory' }
  );
}

export async function rollbackImport(importId) {
  await Promise.all([
    Order.deleteMany({ 'dataOrigin.importId': importId }),
    MenuItem.deleteMany({ 'dataOrigin.importId': importId }),
    StockLog.deleteMany({ 'dataOrigin.importId': importId }),
    // Customers keyed by phone — not rolled back here.
  ]);
}
