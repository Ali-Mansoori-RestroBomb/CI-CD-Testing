/**
 * Jalaram Kathiyawadi — switch the printed bill to the `classic` layout.
 *
 * The owner handed us a printed slip to match. Differences from the default,
 * all of them in printer.service.js under `layout.template === 'classic'`:
 *
 *   - two-column meta: Date / Cashier left, Dine In / Bill No. right
 *   - `Name:` always printed, leaving a ruled line to write on
 *   - bare amounts — no "Rs." in the item or tax columns
 *   - tax heads read CGST@2.5 / SGST@2.5
 *   - round off carries its sign  (+0.25)
 *   - Grand Total in title case with a spaced currency
 *   - footer: "Thank You! Visit Again!"
 *
 * Per-store, never global. A bill is customer-facing and 50+ other outlets are
 * happy with what they print; none of them asked for a redesign.
 *
 * NOT set here, because only the owner can supply them:
 *   gstin  — unset. The GST line does not print at all without it.
 *   fssai  — unset. Same. The number on the reference slip belongs to the
 *            Palghar outlet (GST 27...), not this Navsari one (24...).
 * Both print the moment they are filled in; no further code change needed.
 *
 *   node src/scripts/set-jk-bill-template.js            # DRY RUN
 *   node src/scripts/set-jk-bill-template.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const APPLY = process.argv.includes('--apply');
const RID = '6a01ac8535155700d6263123';
const EXPECTED_NAME = /jalaram/i;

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

  const before = r.settings?.billLayout?.template || 'default';
  console.log('\n━━ settings.billLayout.template ━━');
  if (before === 'classic') {
    console.log('  already "classic" — nothing to do');
  } else {
    console.log(`  "${before}" → "classic"   ${APPLY ? '✓ written' : 'WOULD write'}`);
    if (APPLY) {
      await Restaurant.updateOne({ _id: RID }, { $set: { 'settings.billLayout.template': 'classic' } });
      const fresh = await Restaurant.findById(RID).lean();
      if (fresh.settings?.billLayout?.template !== 'classic') throw new Error('write did not stick');
    }
  }

  console.log('\n━━ still missing, and only the owner has them ━━');
  console.log(`  gstin : ${r.gstin || '\x1b[33mUNSET — no GST line will print\x1b[0m'}`);
  console.log(`  fssai : ${r.fssai || '\x1b[33mUNSET — no FSSAI line will print\x1b[0m'}`);
  console.log('  Both appear automatically once filled in.');

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  paperWidth is ${r.settings?.paperWidth ?? 58}mm — the layout is built for that width.`);
  console.log('  Other outlets are untouched: the template defaults to "default".');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
