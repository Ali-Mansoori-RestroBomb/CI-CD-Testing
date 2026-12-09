/**
 * One-off, run ONCE at the deploy that ships the Settings → Upsell main switch.
 *
 * Before that deploy the POS never read `settings.upsell.enabled`, so every store
 * on a plan with upsell saw POS suggestions even though nearly all of them have
 * `enabled: false` stored (the schema default). Once the POS obeys the switch,
 * those stores would lose upsell overnight — 9 Teas' "Goes well with" on 59
 * dishes per outlet included. This turns the main switch ON for every store that
 * has it off, so nothing changes for anyone until an owner switches it off.
 * Per-place switches are left alone (unset = on).
 *
 * Idempotent: a store already on is not matched again. Writes by exact _id.
 *
 *   node src/scripts/enable-upsell-main-switch.mjs            # dry run (prod)
 *   node src/scripts/enable-upsell-main-switch.mjs --apply    # write
 *   USE_DEV_DB=1 node src/scripts/enable-upsell-main-switch.mjs [--apply]   # test DB
 */
import 'dotenv/config';
import { MongoClient } from 'mongodb';

const APPLY = process.argv.includes('--apply');
const useDev = process.env.USE_DEV_DB === '1';
const client = new MongoClient(useDev ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI);
await client.connect();
const db = useDev ? client.db('restrobomb_test') : client.db();

const off = await db.collection('restaurants')
  .find({ 'settings.upsell.enabled': { $ne: true } }, { projection: { name: 1 } })
  .sort({ name: 1 })
  .toArray();

console.log(`${db.databaseName} — ${APPLY ? 'APPLYING' : 'DRY RUN'}: ${off.length} store(s) get the upsell main switch turned ON\n`);
for (const r of off) console.log(`  ${r.name}`);

if (!APPLY) {
  console.log('\nNothing written. Re-run with --apply to switch them on.');
  await client.close();
  process.exit(0);
}

const res = await db.collection('restaurants').updateMany(
  { _id: { $in: off.map((r) => r._id) }, 'settings.upsell.enabled': { $ne: true } },
  { $set: { 'settings.upsell.enabled': true } },
);
console.log(`\nWrote: ${res.modifiedCount} store(s) switched on.`);
await client.close();
