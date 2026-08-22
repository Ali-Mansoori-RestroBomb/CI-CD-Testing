/**
 * Jalaram Kathiyawadi — branch address city: Silvasa → Chikli.
 *
 * `city` is the ONLY address field this outlet has set — address, addressLine2,
 * state, stateCode and pincode are all empty, and there is no GSTIN. So this is
 * the whole printed address, and changing it carries no GST consequence: the
 * CGST/SGST-vs-IGST decision keys off stateCode, which stays unset either way.
 *
 * Where it shows up (both build the line the same way, skipping empty fields):
 *   printer.service.js:278,536 — the thermal bill header
 *   invoice.service.js:76      — the GST invoice PDF
 *
 * The stored value is "Silvasa " with a trailing space; the new one is written
 * clean. Nothing else on the restaurant is touched.
 *
 *   node src/scripts/set-jk-city-chikhli.js            # DRY RUN
 *   node src/scripts/set-jk-city-chikhli.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const APPLY = process.argv.includes('--apply');
const RID = '6a01ac8535155700d6263123';
const EXPECTED_NAME = /jalaram/i;
// Spelled the owner's way, not the gazetteer's. This prints on the customer's
// bill, so it matches how the branch writes its own name.
const NEW_CITY = 'Chikli';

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

  const before = r.city ?? '(unset)';
  console.log('\n━━ city ━━');
  if (String(r.city || '').trim() === NEW_CITY) {
    console.log(`  already "${NEW_CITY}" — nothing to do`);
  } else {
    console.log(`  "${before}" → "${NEW_CITY}"   ${APPLY ? '✓ written' : 'WOULD write'}`);
    if (APPLY) {
      await Restaurant.updateOne({ _id: RID }, { $set: { city: NEW_CITY } });
      const fresh = await Restaurant.findById(RID).lean();
      if (fresh.city !== NEW_CITY) throw new Error('write did not stick — check manually');
    }
  }

  // Show the bill header exactly as printer.service.js will assemble it.
  const city = APPLY ? NEW_CITY : String(r.city || '').trim();
  const line = [r.address, r.addressLine2, [city, r.state, r.pincode].filter(Boolean).join(' ')]
    .filter(Boolean).join(', ');
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  bill header address line: "${line}"`);
  console.log('  state / stateCode / pincode / GSTIN remain unset — no GST impact.');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
