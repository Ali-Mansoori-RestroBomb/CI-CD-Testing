/**
 * Jalaram Kathiyawadi — relabel the takeaway spots to P-1..P-10.
 *
 * Spots 61-70 in the `Takeaway` area were seeded as T1-T10 by
 * setup-jk-floor-plan.js; the owner calls them P. Label only — tableNumber,
 * qrToken, isAc and floorOrWing are all untouched, so no QR needs reprinting and
 * nothing about routing or pricing moves.
 *
 * Where the label shows: with `flags.spotMapShortLabels` on, the spot TILE prints
 * it in place of the number, so the grid reads P-1..P-10 rather than 61-70. It is
 * also what OrderScreen titles the order with and what the printed ticket carries.
 *
 * Idempotent, and keyed off the spot number rather than the old label, so a
 * re-run after a partial rename finishes the job instead of skipping it.
 *
 *   node src/scripts/rename-jk-takeaway-labels.js            # DRY RUN
 *   node src/scripts/rename-jk-takeaway-labels.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';

const APPLY = process.argv.includes('--apply');
const RID = '6a01ac8535155700d6263123';
const EXPECTED_NAME = /jalaram/i;
const AREA = 'Takeaway';

/**
 * Spot 61 is P-1, 62 is P-2 — the owner's own spelling, hyphen and all.
 *
 * It has to stay SHORT: SpotGrid only puts a label on the tile in place of the
 * number when it is 4 characters or fewer, so "P-10" is the longest that will
 * ever show. Anything longer silently falls back to the spot number.
 */
const labelFor = (n) => `P-${n - 60}`;

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m\n' : '\x1b[33mdry run — nothing will be written\x1b[0m\n');

  const r = await Restaurant.findById(RID).lean();
  if (!r) throw new Error(`Restaurant ${RID} not found`);
  if (!EXPECTED_NAME.test(r.name || '')) {
    throw new Error(`${RID} is "${r.name?.trim()}", not Jalaram Kathiyawadi — refusing.`);
  }
  console.log(`outlet: ${r.name.trim()} (${r._id})`);

  const spots = await Table.find({ restaurantId: RID, floorOrWing: AREA }).sort({ tableNumber: 1 }).lean();
  if (!spots.length) throw new Error(`No spots in the "${AREA}" area — nothing to relabel.`);
  console.log(`takeaway spots: ${spots.length}\n`);

  // Every takeaway spot must fall in 61-70, or the offset that turns a spot
  // number into P-n is wrong and would produce nonsense like P0 or P23.
  const stray = spots.filter((s) => s.tableNumber < 61 || s.tableNumber > 70);
  if (stray.length) {
    throw new Error(
      `${stray.length} takeaway spot(s) outside 61-70: ${stray.map((s) => s.tableNumber).join(', ')}\n`
      + '  The P-number offset assumes that range — refusing rather than guessing.',
    );
  }

  console.log('━━ relabel ━━');
  let changed = 0;
  for (const s of spots) {
    const next = labelFor(s.tableNumber);
    if (s.label === next) { console.log(`  ok    #${s.tableNumber}  already "${next}"`); continue; }
    changed++;
    console.log(`  ${APPLY ? '✓' : 'WOULD'}  #${s.tableNumber}  "${s.label || '(none)'}" → "${next}"`);
    if (APPLY) await Table.updateOne({ _id: s._id }, { $set: { label: next } });
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  ${changed} label(s) ${APPLY ? 'changed' : 'to change'}`);
  console.log('  Spot numbers, QR tokens, area and AC zone all untouched — no reprint needed.');
  console.log('  With flags.spotMapShortLabels on, the TILE shows this label instead of the');
  console.log('  spot number. It also rides the order screen and the printed ticket.');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
