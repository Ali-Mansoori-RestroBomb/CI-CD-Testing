/**
 * Jalaram Kathiyawadi — undo fix-jk-menu-prices.js. Restores the 14 dishes to
 * exactly the values they held before that script ran.
 *
 * WHY. fix-jk-menu-prices.js treated the two "NEW OPENING 14-8" PDFs as the
 * source of truth. They are not — the manager confirms the cards carry printing
 * errors, and specifically that Paneer Butter Masala is **330 in AC and 288 in
 * NON-AC**, the opposite of what the PDF pair shows.
 *
 * That inverts the whole finding. The reasoning went: "seed-jk-new-menu.js
 * normalised AC to always be the dearer side, and thereby reversed correct data."
 * The truth is the other way round — the SOURCE rows had AC and non-AC the wrong
 * way round on those items (exactly as the misprinted cards do), and the
 * normalisation was correcting them. The seeder was right; the audit was wrong.
 *
 * All 14 go back, not just the 10 obvious ones. The other four (Bhakhri Plain,
 * Bhakhri Ghee, Butter Bhakhri, Hot Milk Full) held DB values matching NEITHER
 * card, so somebody typed something wrong somewhere — but with the cards now known
 * to be unreliable there is no trustworthy source to correct them FROM. Restoring
 * the state the restaurant has actually been trading on, and asking the manager,
 * beats leaving live prices on a source known to be wrong.
 *
 * Still worth the manager's eye, in this order:
 *   Hot Milk (Full)   db 70 · card 50   — 20 a cup, the biggest live gap
 *   Bhakhri Plain     db 32 · card 40
 *   Bhakhri Ghee      db 42 · card 45
 *   Butter Bhakhri    db 50 · card 45
 *   Bread Butter      db 30/70 · card 70/30  — never applied, still open
 *
 *   node src/scripts/revert-jk-menu-prices.js            # DRY RUN
 *   node src/scripts/revert-jk-menu-prices.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';

const APPLY = process.argv.includes('--apply');
const RID = '6a01ac8535155700d6263123';
const EXPECTED_NAME = /jalaram/i;

/** [name, nonAcPrice, acPrice] — the values in place BEFORE fix-jk-menu-prices.js. */
const ORIGINAL = [
  ['Paneer Butter Masala', 288, 330],
  ['Paneer Tikka Masala', 288, 330],
  ['Paneer Handi', 298, 330],
  ['Paneer Kadai', 298, 330],
  ['Paneer Toofani', 298, 330],
  ['Palak Paneer', 288, 310],
  ['Shahi Paneer', 298, 299],
  ['Cheese Methi Lasan', 212, 218],
  ['Fulka Roti Plain', 18, 20],
  ['Methi Thepla', 68, 70],
  ['Bhakhri Plain', 32, 40],
  ['Bhakhri Ghee', 42, 45],
  ['Butter Bhakhri', 50, 55],
  ['Hot Milk (Full)', 70, 80],
];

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
  console.log('restoring the 14 dishes fix-jk-menu-prices.js changed\n');

  let restored = 0; let already = 0;
  console.log('━━ restore ━━');
  for (const [name, na, ac] of ORIGINAL) {
    const doc = await MenuItem.findOne({ restaurantId: RID, name }).lean();
    if (!doc) { console.log(`  \x1b[31mMISSING\x1b[0m  ${name}`); continue; }
    const curNa = Number(doc.price);
    const curAc = Number(doc.zonePrices?.[0]?.price);
    if (curNa === na && curAc === ac) { console.log(`  ok       ${name.padEnd(24)} already ${na}/${ac}`); already++; continue; }
    console.log(`  ${APPLY ? '✓' : 'WOULD'}  ${name.padEnd(24)} ${curNa}/${curAc}  →  ${na}/${ac}`);
    restored++;
    if (APPLY) {
      const zones = (doc.zonePrices || []).filter((z) => z.zone !== 'ac');
      zones.push({ zone: 'ac', price: ac });
      await MenuItem.updateOne({ _id: doc._id }, { $set: { price: na, zonePrices: zones, zonePricingMode: 'explicit' } });
    }
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  ${restored} restored · ${already} already at the original value`);
  console.log('  AC stays the dearer side, which is what the manager confirms.');
  console.log('  Bread Butter was never changed — it is still 30/70.');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
