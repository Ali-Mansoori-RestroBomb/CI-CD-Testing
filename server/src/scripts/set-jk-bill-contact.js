/**
 * Jalaram Kathiyawadi — the phone and address printed on the bill.
 *
 * The header is built in printer.service.js:277-279 as
 *
 *   [address, addressLine2, [city, state, pincode].join(' ')].filter(Boolean).join(', ')
 *   Mob No: <owner.phone>
 *
 * so the owner's phone IS the bill's phone, and the address is composed from the
 * five fields rather than stored as one string. The same fields feed the GST
 * invoice PDF (invoice.service.js:76).
 *
 * This REPLACES the earlier city of "Chikhli". The address the owner has now
 * given is in Gandevi taluka, Navsari — Endhal, pincode 396430 — so Chikhli was
 * either a stand-in or a different site.
 *
 * `stateCode` is set for completeness. It is display-only: gstReport.service.js
 * prints it on the GST report, and nothing computes CGST/SGST-vs-IGST from it,
 * so adding it changes no tax on any bill.
 *
 *   node src/scripts/set-jk-bill-contact.js            # DRY RUN
 *   node src/scripts/set-jk-bill-contact.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';

const APPLY = process.argv.includes('--apply');
const RID = '6a01ac8535155700d6263123';
const EXPECTED_NAME = /jalaram/i;

const NEXT = {
  'owner.phone': '8866077882',
  address: 'NH48 NEAR ENDHAL, DUWADA PATIYA TA GANDEVI',
  addressLine2: 'Endhal, Gandevi',
  city: 'Navsari',
  state: 'Gujarat',
  stateCode: '24', // Gujarat
  pincode: '396430',
};

/** Exactly how printer.service.js assembles the header address line. */
function billAddress(r) {
  return [r.address, r.addressLine2, [r.city, r.state, r.pincode].filter(Boolean).join(' ')]
    .filter(Boolean).join(', ');
}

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

  const before = { ...r, 'owner.phone': r.owner?.phone };
  console.log('\n━━ fields ━━');
  const $set = {};
  for (const [k, v] of Object.entries(NEXT)) {
    const cur = k === 'owner.phone' ? (r.owner?.phone ?? '') : (r[k] ?? '');
    if (String(cur) === v) { console.log(`  ok      ${k.padEnd(14)} already "${v}"`); continue; }
    console.log(`  ${APPLY ? '✓' : 'WOULD'}  ${k.padEnd(14)} "${cur || '(unset)'}" → "${v}"`);
    $set[k] = v;
  }
  if (APPLY && Object.keys($set).length) await Restaurant.updateOne({ _id: RID }, { $set });

  const after = APPLY ? await Restaurant.findById(RID).lean() : { ...r, ...NEXT };
  // 58mm prints 32 columns, 80mm prints 48 — the same mapping printer.service uses.
  const cols = Number(r.settings?.paperWidth) === 80 ? 48 : 32;
  console.log(`\n━━ what the bill will print (${r.settings?.paperWidth ?? 58}mm, ${cols} cols) ━━`);
  console.log(`  ${r.name.trim()}`);
  for (const line of billAddress(after).match(new RegExp(`.{1,${cols}}(\\s|$)`, 'g')) || []) console.log(`  ${line.trim()}`);
  console.log(`  Mob No: ${APPLY ? after.owner?.phone : NEXT['owner.phone']}`);
  console.log(`  ${after.gstin ? `GST No. ${after.gstin}` : '(no GSTIN set — no GST line printed)'}`);

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  ${Object.keys($set).length} field(s) ${APPLY ? 'written' : 'to write'}`);
  console.log('  stateCode is display-only on the GST report — no tax changes.');
  console.log(`  Preview wrapped to the outlet's real paper width (${r.settings?.paperWidth ?? 58}mm).`);
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
