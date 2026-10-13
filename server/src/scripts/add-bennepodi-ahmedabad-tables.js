/**
 * Benne Podi Ahmedabad — add 15 dine-in tables (5-19), owner's ask 2026-10-13.
 *
 * Labels are bare numbers ("5", not "Table 5"): the KOT prints "Table <label>" and
 * the bill "TABLE NO: <label>", so the old "Table 1" labels printed "Table Table 1".
 * Tables 1-4 are relabelled the same way — label only, their qrToken is untouched.
 * The counter row is left alone.
 *
 * Idempotent: an existing table number is never recreated.
 *
 *   node src/scripts/add-bennepodi-ahmedabad-tables.js            # DRY RUN
 *   node src/scripts/add-bennepodi-ahmedabad-tables.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import Table from '../models/Table.js';
import { generateTableToken, getQrUrlForToken } from '../services/qr.service.js';

const APPLY = process.argv.includes('--apply');
const RID = '6abd10a9439ae90603cdb954';
const LAST = 19;

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}   ${APPLY ? '*** APPLY ***' : 'dry run — nothing will be written'}\n`);
  const r = await Restaurant.findById(RID).lean();
  if (!r || !/benne\s*podi.*ahmedabad/i.test(r.name || '')) throw new Error(`${RID} is "${r?.name}", not Benne Podi Ahmedabad — refusing.`);

  const existing = await Table.find({ restaurantId: RID, tableType: 'dine_in' }).lean();
  const byNumber = new Map(existing.map((t) => [Number(t.tableNumber), t]));
  let created = 0; let relabelled = 0;
  for (let n = 1; n <= LAST; n++) {
    const t = byNumber.get(n);
    if (t) {
      if (t.label === String(n)) continue;
      console.log(`  relabel ${n}: "${t.label}" -> "${n}"`);
      relabelled++;
      if (APPLY) await Table.updateOne({ _id: t._id }, { $set: { label: String(n) } });
      continue;
    }
    created++;
    if (APPLY) {
      const token = generateTableToken();
      await Table.create({
        restaurantId: RID, tableType: 'dine_in', tableNumber: n, label: String(n),
        qrToken: token, qrUrl: getQrUrlForToken(RID, token, r.slug, 'dine_in'),
        isActive: true, orderingEnabled: true, capacity: 4, isAc: false,
      });
    }
  }
  const total = await Table.countDocuments({ restaurantId: RID, tableType: 'dine_in' });
  console.log(`\n  ${created} table(s) ${APPLY ? 'created' : 'to create'} · ${relabelled} relabelled · dine-in tables ${APPLY ? 'now' : 'today'}: ${total}`);
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
