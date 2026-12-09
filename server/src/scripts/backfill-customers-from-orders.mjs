/**
 * One-off: create / enrich Customers from past customer-placed orders that
 * carried a name + phone but were never attributed (before
 * attributeOrderToCustomer covered kiosk / QR / customer-PWA orders, only the
 * POS punch saved customers).
 *
 * Scope: orders with a customerPhone and NO customerId, not cancelled/rejected,
 * not internal (bogus punch), not still awaiting approval/prepayment.
 * Per restaurant + phone: upsert the Customer (fill a blank name from the most
 * recent order's name, never overwrite a real one), add those orders to
 * orderCount / totalSpend, keep first/last seen, then link each order by _id.
 *
 * Idempotent: a linked order has a customerId and is never picked up again.
 *
 *   node src/scripts/backfill-customers-from-orders.mjs            # dry run (prod)
 *   node src/scripts/backfill-customers-from-orders.mjs --apply    # write
 *   USE_DEV_DB=1 node src/scripts/backfill-customers-from-orders.mjs [--apply]
 */
import 'dotenv/config';
import { MongoClient } from 'mongodb';

const APPLY = process.argv.includes('--apply');
const useDev = process.env.USE_DEV_DB === '1';
const client = new MongoClient(useDev ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI);
await client.connect();
const db = useDev ? client.db('restrobomb_test') : client.db();

const groups = await db.collection('orders').aggregate([
  {
    $match: {
      customerPhone: { $nin: [null, ''] },
      $or: [{ customerId: { $exists: false } }, { customerId: null }],
      status: { $nin: ['cancelled', 'rejected', 'pending_approval', 'payment_pending'] },
      'internal.isInternal': { $ne: true },
    },
  },
  { $sort: { createdAt: 1 } },
  {
    $group: {
      _id: { restaurantId: '$restaurantId', phone: '$customerPhone' },
      orderIds: { $push: '$_id' },
      orders: { $sum: 1 },
      spend: { $sum: { $ifNull: ['$total', 0] } },
      first: { $min: '$createdAt' },
      last: { $max: '$createdAt' },
      lastOrderId: { $last: '$_id' },
      names: { $push: '$customerName' },
    },
  },
]).toArray();

const restaurantIds = [...new Set(groups.map((g) => String(g._id.restaurantId)))];
const names = new Map((await db.collection('restaurants')
  .find({ _id: { $in: groups.map((g) => g._id.restaurantId) } }, { projection: { name: 1 } }).toArray())
  .map((r) => [String(r._id), r.name]));

// Which phones already have a Customer (so the summary says new vs enriched).
const existing = new Set();
for (const rid of restaurantIds) {
  const phones = groups.filter((g) => String(g._id.restaurantId) === rid).map((g) => g._id.phone);
  const found = await db.collection('customers')
    .find({ restaurantId: groups.find((g) => String(g._id.restaurantId) === rid)._id.restaurantId, phone: { $in: phones } }, { projection: { phone: 1 } })
    .toArray();
  for (const c of found) existing.add(`${rid}|${c.phone}`);
}

const summary = new Map();
for (const g of groups) {
  const rid = String(g._id.restaurantId);
  const s = summary.get(rid) || { phones: 0, created: 0, enriched: 0, orders: 0 };
  s.phones += 1; s.orders += g.orders;
  if (existing.has(`${rid}|${g._id.phone}`)) s.enriched += 1; else s.created += 1;
  summary.set(rid, s);
}
console.log(`${db.databaseName} — ${APPLY ? 'APPLYING' : 'DRY RUN'}: ${groups.length} customer(s) from ${groups.reduce((s, g) => s + g.orders, 0)} order(s)\n`);
console.log('new  existing  orders  restaurant');
for (const [rid, s] of [...summary].sort((a, b) => b[1].phones - a[1].phones)) {
  console.log(`${String(s.created).padStart(3)}  ${String(s.enriched).padStart(8)}  ${String(s.orders).padStart(6)}  ${names.get(rid) || rid}`);
}

if (!APPLY) {
  console.log('\nNothing written. Re-run with --apply to create the customers and link the orders.');
  await client.close();
  process.exit(0);
}

let customers = 0;
let linked = 0;
for (const g of groups) {
  const nm = String([...g.names].reverse().find((n) => n && String(n).trim()) || '').trim();
  const cust = await db.collection('customers').findOneAndUpdate(
    { restaurantId: g._id.restaurantId, phone: g._id.phone },
    [{
      $set: {
        name: { $cond: [{ $in: [{ $ifNull: ['$name', ''] }, ['', null]] }, nm, '$name'] },
        orderCount: { $add: [{ $ifNull: ['$orderCount', 0] }, g.orders] },
        totalSpend: { $add: [{ $ifNull: ['$totalSpend', 0] }, g.spend] },
        firstSeenAt: { $min: [{ $ifNull: ['$firstSeenAt', g.first] }, g.first] },
        lastSeenAt: { $max: [{ $ifNull: ['$lastSeenAt', g.last] }, g.last] },
        lastOrderAt: { $max: [{ $ifNull: ['$lastOrderAt', g.last] }, g.last] },
        lastOrderId: { $cond: [{ $gt: [g.last, { $ifNull: ['$lastOrderAt', new Date(0)] }] }, g.lastOrderId, '$lastOrderId'] },
        createdAt: { $ifNull: ['$createdAt', '$$NOW'] },
        updatedAt: '$$NOW',
      },
    }],
    { upsert: true, returnDocument: 'after' },
  );
  const id = cust?._id ?? cust?.value?._id;
  if (!id) continue;
  customers += 1;
  const r = await db.collection('orders').updateMany(
    { _id: { $in: g.orderIds }, $or: [{ customerId: { $exists: false } }, { customerId: null }] },
    { $set: { customerId: id } },
  );
  linked += r.modifiedCount;
}
console.log(`\nWrote: ${customers} customer(s) created/enriched, ${linked} order(s) linked.`);
await client.close();
