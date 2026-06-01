// server/src/scripts/migrate-add-data-origin-field.js
// Idempotent backfill: set dataOrigin.kind='native' on Orders, MenuItems, Customers, StockLogs.
// Safe to re-run; only touches documents missing the field.

import 'dotenv/config';
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import MenuItem from '../models/MenuItem.js';
import Customer from '../models/Customer.js';
import StockLog from '../models/StockLog.js';

async function backfill(Model, name) {
  const res = await Model.updateMany(
    { 'dataOrigin.kind': { $exists: false } },
    { $set: { 'dataOrigin.kind': 'native' } }
  );
  console.log(`${name}: matched=${res.matchedCount} modified=${res.modifiedCount}`);
}

(async () => {
  if (!process.env.MONGODB_URI) {
    console.error('MONGODB_URI not set');
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGODB_URI);
  await backfill(Order, 'Order');
  await backfill(MenuItem, 'MenuItem');
  await backfill(Customer, 'Customer');
  await backfill(StockLog, 'StockLog');
  await mongoose.disconnect();
  console.log('Migration complete.');
})().catch(err => { console.error('Migration failed:', err); process.exit(1); });
