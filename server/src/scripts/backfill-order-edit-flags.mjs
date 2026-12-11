/**
 * One-off: give orders edited BEFORE the "Edited" flag shipped the same flag,
 * computed from their OrderAudit history (actions reconcile → 'edited',
 * void_item → 'item_removed'; the same mapping recordOrderAudit uses).
 *
 * Idempotent: each order's editCount / editedAt / editKinds are SET to exactly
 * what its audit rows say, so re-running changes nothing. Writes are keyed on
 * the order's exact _id.
 *
 *   node src/scripts/backfill-order-edit-flags.mjs            # dry run (prod)
 *   node src/scripts/backfill-order-edit-flags.mjs --apply    # write
 *   USE_DEV_DB=1 node src/scripts/backfill-order-edit-flags.mjs [--apply]   # test DB
 */
import 'dotenv/config';
import { MongoClient } from 'mongodb';
import { EDIT_ACTION_KIND } from '../services/orderAudit.service.js';

const APPLY = process.argv.includes('--apply');
const useDev = process.env.USE_DEV_DB === '1';
const uri = useDev ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
const client = new MongoClient(uri);
await client.connect();
const db = useDev ? client.db('restrobomb_test') : client.db();

const actions = Object.keys(EDIT_ACTION_KIND);
const rows = await db.collection('orderaudits').aggregate([
  { $match: { action: { $in: actions }, orderId: { $ne: null } } },
  { $group: { _id: '$orderId', editCount: { $sum: 1 }, editedAt: { $max: '$createdAt' }, actions: { $addToSet: '$action' }, restaurantId: { $first: '$restaurantId' } } },
]).toArray();

const plan = rows.map((r) => ({
  _id: r._id,
  restaurantId: r.restaurantId,
  editCount: r.editCount,
  editedAt: r.editedAt,
  editKinds: [...new Set(r.actions.map((a) => EDIT_ACTION_KIND[a]))].sort(),
}));

// Per-restaurant summary so the run can be read before it is applied.
const byRestaurant = new Map();
for (const p of plan) {
  const k = String(p.restaurantId);
  const e = byRestaurant.get(k) || { orders: 0, edited: 0, itemRemoved: 0 };
  e.orders += 1;
  if (p.editKinds.includes('edited')) e.edited += 1;
  if (p.editKinds.includes('item_removed')) e.itemRemoved += 1;
  byRestaurant.set(k, e);
}
const names = new Map((await db.collection('restaurants')
  .find({ _id: { $in: [...new Set(plan.map((p) => p.restaurantId))] } }, { projection: { name: 1 } }).toArray())
  .map((r) => [String(r._id), r.name]));

console.log(`${db.databaseName} — ${APPLY ? 'APPLYING' : 'DRY RUN'}: ${plan.length} order(s) to flag\n`);
console.log('orders  edited  items-removed  restaurant');
for (const [rid, e] of [...byRestaurant].sort((a, b) => b[1].orders - a[1].orders)) {
  console.log(`${String(e.orders).padStart(6)}  ${String(e.edited).padStart(6)}  ${String(e.itemRemoved).padStart(13)}  ${names.get(rid) || rid}`);
}

if (!APPLY) {
  console.log('\nNothing written. Re-run with --apply to set the flags.');
  await client.close();
  process.exit(0);
}

let written = 0;
for (let i = 0; i < plan.length; i += 500) {
  const batch = plan.slice(i, i + 500).map((p) => ({
    updateOne: {
      filter: { _id: p._id },
      update: { $set: { editCount: p.editCount, editedAt: p.editedAt, editKinds: p.editKinds } },
    },
  }));
  const res = await db.collection('orders').bulkWrite(batch, { ordered: false });
  written += res.modifiedCount;
}
console.log(`\nWrote: ${written} order(s) updated (others already matched).`);
await client.close();
