/**
 * takeawayOnly: true  ->  serviceTypes: ['takeaway','delivery']
 *
 * Delivery is included deliberately. A dish that only travels packed to a
 * counter also travels packed on a bike; converting to ['takeaway'] alone would
 * silently drop Kill your cravings' sizzlers off delivery, which is a regression.
 *
 * Dry run by default. Re-runnable: rows that already carry a non-empty
 * serviceTypes are skipped, so a second --apply changes nothing.
 *
 *   node src/scripts/migrate-menu-service-types.js            # dry run
 *   node src/scripts/migrate-menu-service-types.js --apply    # writes
 */
import 'dotenv/config';
import mongoose from 'mongoose';

export const CONVERTED_TO = ['takeaway', 'delivery'];

/**
 * Pure, so the decision is testable without a database.
 *
 * @param {Array<{_id: any, name: string, takeawayOnly?: boolean, serviceTypes?: string[]}>} rows
 * @returns {{toConvert: Array<{_id: any, name: string}>, skipped: number}}
 */
export function planMigration(rows) {
  const toConvert = [];
  let skipped = 0;
  for (const r of rows || []) {
    if (r.takeawayOnly !== true) continue;
    // An EMPTY array is not "already migrated" — the API refuses to store one,
    // but a hand-edited document could hold it, and skipping would leave the
    // item restricted to nothing for good.
    if (Array.isArray(r.serviceTypes) && r.serviceTypes.length > 0) {
      skipped += 1;
      continue;
    }
    toConvert.push({ _id: r._id, name: r.name });
  }
  return { toConvert, skipped };
}

async function main() {
  const APPLY = process.argv.includes('--apply');
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  console.log(`\nDatabase: ${db.databaseName}   mode: ${APPLY ? 'APPLY (writes)' : 'DRY RUN (no writes)'}\n`);

  const col = db.collection('menuitems');
  const rows = await col
    .find(
      { takeawayOnly: true },
      { projection: { name: 1, takeawayOnly: 1, serviceTypes: 1, restaurantId: 1 } }
    )
    .toArray();

  const { toConvert, skipped } = planMigration(rows);

  for (const r of toConvert) {
    console.log(`  ${APPLY ? 'APPLY' : ' DRY '}  ${r.name}  ->  [${CONVERTED_TO.join(', ')}]`);
  }
  if (skipped) console.log(`\n  ${skipped} row(s) already had serviceTypes — skipped.`);
  if (!toConvert.length) console.log('  Nothing to convert.');

  if (APPLY && toConvert.length) {
    const res = await col.updateMany(
      { _id: { $in: toConvert.map((r) => r._id) } },
      { $set: { serviceTypes: CONVERTED_TO } }
    );
    console.log(`\n  Updated ${res.modifiedCount} row(s).`);
  }
  if (!APPLY) console.log('\nNothing was written. Re-run with --apply to perform the above.');

  await mongoose.disconnect();
}

// Only connect when run directly, so importing this for tests touches no database.
if (process.argv[1] && process.argv[1].endsWith('migrate-menu-service-types.js')) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
