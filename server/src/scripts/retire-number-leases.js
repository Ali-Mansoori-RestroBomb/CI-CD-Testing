/**
 * Retire the NumberLease collection.
 *
 * Leases reserved contiguous blocks of order / token / invoice numbers by ADVANCING the
 * live counters. Reserving 200 tokens moved the day's first customer to #201, and because
 * nothing ever expired a lease, `computeNextOrderNumber` kept skipping past all of them —
 * Sip & Kush reached ORD-6253 on 1,692 real orders.
 *
 * The code no longer reads this collection at all (the join was removed from
 * computeNextOrderNumber on 2026-08-10), so numbering is already correct once that deploys.
 * This script is housekeeping: it marks the rows released and reports what each outlet's
 * next order number becomes, so the change is auditable.
 *
 * Nothing here touches an Order, an invoice or a DailyCounter. Numbers never move
 * backwards — the generator is MAX(real orders) + 1 — so no issued document is affected.
 *
 *   node src/scripts/retire-number-leases.js                 # dry run, prints the report
 *   node src/scripts/retire-number-leases.js --apply         # mark leases released
 *   node src/scripts/retire-number-leases.js --apply --drop  # ...and drop the collection
 */
import 'dotenv/config';
import mongoose from 'mongoose';

const APPLY = process.argv.includes('--apply');
const DROP = process.argv.includes('--drop');

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  console.log(`db: ${db.databaseName}`);
  console.log(APPLY ? '*** APPLY ***' : 'dry run — nothing will be written\n');

  const leases = db.collection('numberleases');
  if (!(await db.listCollections({ name: 'numberleases' }).hasNext())) {
    console.log('numberleases collection does not exist — nothing to do.');
    return;
  }

  const total = await leases.countDocuments();
  const active = await leases.countDocuments({ status: 'active' });
  const expiredActive = await leases.countDocuments({ status: 'active', expiresAt: { $lt: new Date() } });
  console.log(`leases: ${total} total, ${active} active, ${expiredActive} of those past expiry\n`);

  // Per outlet: what the next ORD was (max real order vs max active lease end) and what it
  // becomes once leases stop counting. This is the whole effect of the change.
  const rids = await leases.distinct('restaurantId');
  console.log('outlet                     realMax   wasNext   nowNext   reclaimed');
  console.log('-'.repeat(72));
  let reclaimed = 0;
  for (const rid of rids) {
    const r = await db.collection('restaurants').findOne({ _id: rid }, { projection: { name: 1 } });
    const [maxAgg] = await db.collection('orders').aggregate([
      { $match: { restaurantId: rid, orderNumber: { $regex: /^ORD-\d+$/ } } },
      { $project: { num: { $toLong: { $arrayElemAt: [{ $split: ['$orderNumber', '-'] }, 1] } } } },
      { $group: { _id: null, max: { $max: '$num' } } },
    ]).toArray();
    const [leaseAgg] = await leases.aggregate([
      { $match: { restaurantId: rid, status: 'active', 'orderNumber.end': { $ne: null } } },
      { $group: { _id: null, max: { $max: '$orderNumber.end' } } },
    ]).toArray();
    const realMax = maxAgg?.max ?? 0;
    const wasNext = Math.max(realMax, leaseAgg?.max ?? 0) + 1;
    const nowNext = realMax + 1;
    reclaimed += wasNext - nowNext;
    console.log(
      `${String(r?.name || rid).slice(0, 24).padEnd(24)} ${String(realMax).padStart(9)}`
      + ` ${String(wasNext).padStart(9)} ${String(nowNext).padStart(9)} ${String(wasNext - nowNext).padStart(11)}`,
    );
  }
  console.log('-'.repeat(72));
  console.log(`${reclaimed} numbers reclaimed across ${rids.length} outlets\n`);

  if (!APPLY) {
    console.log('Re-run with --apply to mark these leases released (add --drop to remove the collection).');
    return;
  }

  const res = await leases.updateMany({ status: 'active' }, { $set: { status: 'released', releasedAt: new Date() } });
  console.log(`marked ${res.modifiedCount} leases released`);
  if (DROP) {
    await db.collection('numberleases').drop();
    console.log('dropped the numberleases collection');
  }
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
