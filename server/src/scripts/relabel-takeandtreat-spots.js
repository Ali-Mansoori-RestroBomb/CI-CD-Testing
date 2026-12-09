/**
 * Take & Treat (Bhayandar) — rename the spots to the names the owner's old POS used,
 * so the spot map, the KOT ("Table <label>") and the bill ("TABLE NO: <label>") all
 * read the same as before. Replaces the first layout from setup-takeandtreat-floor-plan.js (applied on prod 2026-10-12).
 *
 *   spot  1-10   Dining     1 … 10
 *   spot 11-20   Dining     N1 … N10
 *   spot 21-24   Dining     W1 … W4
 *   spot 25-54   Take Away  11, 12, 14 … 41   (no 13, as on the old POS)
 *   spot 55-63   Outside    B1 … B9
 *   spot 64-71   Other      N11, N12, N14 … N18, Staff
 *
 * Spot numbers stay the internal sort key (the spot map orders tiles and sections by
 * them); the label is what staff see and what prints. Labels are bare ("1", not
 * "Table 1") because the KOT prints "Table <label>".
 *
 * Spots 72-73 are no longer needed: deleted only if no order and no table session has
 * ever pointed at them, otherwise deactivated. Every existing spot keeps its qrToken.
 *
 *   node src/scripts/relabel-takeandtreat-spots.js            # DRY RUN
 *   node src/scripts/relabel-takeandtreat-spots.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import Order from '../models/Order.js';
import TableSession from '../models/TableSession.js';

const APPLY = process.argv.includes('--apply');
const RID = '6a7d64c3be2a9c8b5e8c8af3';
const EXPECTED_NAME = /take\s*(and|&)\s*treat/i;

const takeaway = [11, 12, ...Array.from({ length: 28 }, (_, i) => 14 + i)].map(String); // 11,12,14..41
const LAYOUT = [
  ...Array.from({ length: 10 }, (_, i) => ['Dining', String(i + 1)]),
  ...Array.from({ length: 10 }, (_, i) => ['Dining', `N${i + 1}`]),
  ...Array.from({ length: 4 }, (_, i) => ['Dining', `W${i + 1}`]),
  ...takeaway.map((l) => ['Take Away', l]),
  ...Array.from({ length: 9 }, (_, i) => ['Outside', `B${i + 1}`]),
  ...['N11', 'N12', 'N14', 'N15', 'N16', 'N17', 'N18', 'Staff'].map((l) => ['Other', l]),
]; // index i -> spot number i + 1

async function main() {
  if (LAYOUT.length !== 71 || takeaway.length !== 30) throw new Error('layout miscounted');
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '*** APPLY ***\n' : 'dry run — nothing will be written\n');

  const r = await Restaurant.findById(RID).lean();
  if (!r || !EXPECTED_NAME.test(r.name || '')) throw new Error(`${RID} is not Take & Treat — refusing.`);

  const spots = await Table.find({ restaurantId: RID, tableType: { $ne: 'counter' } }).sort({ tableNumber: 1 }).lean();
  const byNumber = new Map(spots.map((t) => [Number(t.tableNumber), t]));
  const extras = spots.filter((t) => Number(t.tableNumber) > LAYOUT.length);
  const missing = LAYOUT.map((_, i) => i + 1).filter((n) => !byNumber.has(n));
  if (missing.length) throw new Error(`spots missing: ${missing.join(', ')} — run setup-takeandtreat-floor-plan.js first.`);

  let changed = 0;
  const shown = {};
  for (let i = 0; i < LAYOUT.length; i++) {
    const [area, label] = LAYOUT[i];
    const t = byNumber.get(i + 1);
    (shown[area] ||= []).push(label);
    if (t.label === label && t.floorOrWing === area && t.isActive !== false) continue;
    changed++;
    if (APPLY) await Table.updateOne({ _id: t._id }, { $set: { label, floorOrWing: area, isActive: true } });
  }
  for (const [area, labels] of Object.entries(shown)) console.log(`  ${area.padEnd(10)} ${String(labels.length).padStart(2)}  ${labels.join(' ')}`);
  console.log(`\n  ${changed} spot(s) renamed / re-filed`);

  for (const t of extras) {
    const used = (await Order.exists({ restaurantId: RID, tableId: t._id })) || (await TableSession.exists({ restaurantId: RID, tableId: t._id }));
    console.log(`  spot ${t.tableNumber} (${t.label}): ${used ? 'has history -> deactivate' : 'never used -> delete'}   ${APPLY ? '✓' : 'WOULD'}`);
    if (APPLY) {
      if (used) await Table.updateOne({ _id: t._id }, { $set: { isActive: false } });
      else await Table.deleteOne({ _id: t._id, restaurantId: RID });
    }
  }
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
