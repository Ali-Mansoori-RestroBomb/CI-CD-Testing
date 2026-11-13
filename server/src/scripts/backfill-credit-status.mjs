/**
 * Optional, idempotent: give existing credit bills an explicit credit state
 * ({ paidAmount: 0, status: 'unpaid' }) where none exists. Bills without the
 * field already read as unpaid, so this only makes the data explicit.
 *
 *   node src/scripts/backfill-credit-status.mjs            # dry run (prod)
 *   node src/scripts/backfill-credit-status.mjs --apply    # write
 *   USE_DEV_DB=1 node src/scripts/backfill-credit-status.mjs [--apply]
 */
import 'dotenv/config';
import { MongoClient } from 'mongodb';

const APPLY = process.argv.includes('--apply');
const useDev = process.env.USE_DEV_DB === '1';
const client = new MongoClient(useDev ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI);
await client.connect();
const db = useDev ? client.db('restrobomb_test') : client.db();

const filter = { type: 'expense', paymentMode: 'credit', credit: { $exists: false } };
const byRest = await db.collection('expenses').aggregate([
  { $match: filter },
  { $group: { _id: '$restaurantId', n: { $sum: 1 }, amt: { $sum: '$amount' } } },
  { $lookup: { from: 'restaurants', localField: '_id', foreignField: '_id', as: 'r' } },
  { $sort: { n: -1 } },
]).toArray();
console.log(`${db.databaseName} — ${APPLY ? 'APPLYING' : 'DRY RUN'}: ${byRest.reduce((s, r) => s + r.n, 0)} credit bill(s)\n`);
for (const r of byRest) console.log(`${String(r.n).padStart(5)}  Rs.${Math.round(r.amt).toString().padStart(9)}  ${r.r[0]?.name || r._id}`);
if (!APPLY) { console.log('\nNothing written. Re-run with --apply.'); await client.close(); process.exit(0); }
const res = await db.collection('expenses').updateMany(filter, { $set: { credit: { paidAmount: 0, status: 'unpaid' } } });
console.log(`\nWrote: ${res.modifiedCount} bill(s).`);
await client.close();
