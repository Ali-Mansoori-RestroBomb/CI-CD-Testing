/**
 * Jalaram Kathiyawadi — put 14 dish prices back to what the printed cards say.
 *
 * Verified by transcribing BOTH the AC and NON-AC "NEW OPENING 14-8" cards and
 * diffing all 258 lines against the live menu. 243 were already right; these are
 * the rest.
 *
 * ROOT CAUSE for 10 of the 14 — seed-jk-new-menu.js carried this:
 *
 *     const inverted = MENU.filter(([, , ac, na]) => na > ac);   // "normalise"
 *
 * It assumed AC is always the dearer side and swapped any pair that disagreed.
 * But this restaurant genuinely prices some dishes LOWER in AC — the whole paneer
 * section, Bread Butter, Fulka Roti Plain, Methi Thepla, Cheese Methi Lasan. For
 * every one of those the "fix" reversed correct data, so the AC hall was charged
 * the non-AC price and vice versa. The tell is exact: db base == card AC and
 * db AC == card base, on precisely the items where card AC < card non-AC.
 *
 * The remaining 4 are ordinary transcription slips, not the swap.
 *
 * Money at stake: Paneer Butter Masala and Paneer Tikka Masala have been ringing
 * up at 288 instead of 330 on the non-AC floor — 42 a plate on two of the
 * highest-volume dishes. Hot Milk (Full) has been OVERcharging by 20.
 *
 * Both sides of every pair are written: `price` (the non-AC base) and
 * `zonePrices[{zone:'ac'}]`. Fixing one alone would leave the other hall wrong.
 *
 *   node src/scripts/fix-jk-menu-prices.js                  # DRY RUN
 *   node src/scripts/fix-jk-menu-prices.js --apply          # write to production
 *   node src/scripts/fix-jk-menu-prices.js --with-bread-butter --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';

const APPLY = process.argv.includes('--apply');
const WITH_BB = process.argv.includes('--with-bread-butter');
const RID = '6a01ac8535155700d6263123';
const EXPECTED_NAME = /jalaram/i;

/** [name, nonAcPrice, acPrice, why] — straight off the two printed cards. */
const FIXES = [
  ['Paneer Butter Masala', 330, 288, 'swap'],
  ['Paneer Tikka Masala', 330, 288, 'swap'],
  ['Paneer Handi', 330, 298, 'swap'],
  ['Paneer Kadai', 330, 298, 'swap'],
  ['Paneer Toofani', 330, 298, 'swap'],
  ['Palak Paneer', 310, 288, 'swap'],
  ['Shahi Paneer', 299, 298, 'swap'],
  ['Cheese Methi Lasan', 218, 212, 'swap'],
  ['Fulka Roti Plain', 20, 18, 'swap'],
  ['Methi Thepla', 70, 68, 'swap'],
  ['Bhakhri Plain', 40, 50, 'both sides wrong'],
  ['Bhakhri Ghee', 45, 55, 'both sides wrong'],
  ['Butter Bhakhri', 45, 55, 'base wrong'],
  ['Hot Milk (Full)', 50, 80, 'base wrong — OVERcharging by 20'],
];

/**
 * Held back deliberately. The cards read non-AC 70 / AC 30 — the AC hall paying
 * LESS THAN HALF, where every other sandwich is 10-15 dearer in AC. That is a
 * plausible misprint on the card itself, and applying it would cut a live price
 * by 40 on the owner's say-so that nobody has actually given. Confirm with the
 * restaurant, then re-run with --with-bread-butter.
 */
const HELD = ['Bread Butter', 70, 30, 'AC price on the card looks like a misprint'];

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

  const list = WITH_BB ? [...FIXES, HELD] : FIXES;
  console.log(`fixing ${list.length} item(s)${WITH_BB ? ' (including Bread Butter)' : ''}\n`);

  let changed = 0; let already = 0;
  console.log('━━ price corrections ━━');
  console.log(`  ${'dish'.padEnd(24)} ${'non-AC'.padEnd(13)} ${'AC'.padEnd(13)}  why`);

  for (const [name, na, ac, why] of list) {
    const doc = await MenuItem.findOne({ restaurantId: RID, name }).lean();
    if (!doc) { console.log(`  \x1b[31mMISSING\x1b[0m  ${name}`); continue; }

    const curNa = Number(doc.price);
    const curAc = Number(doc.zonePrices?.[0]?.price);
    if (curNa === na && curAc === ac) { console.log(`  ok       ${name.padEnd(24)} already ${na}/${ac}`); already++; continue; }

    const naTxt = curNa === na ? `${na} (ok)` : `${curNa} → ${na}`;
    const acTxt = curAc === ac ? `${ac} (ok)` : `${curAc} → ${ac}`;
    console.log(`  ${APPLY ? '✓' : 'WOULD'}  ${name.padEnd(24)} ${naTxt.padEnd(13)} ${acTxt.padEnd(13)}  ${why}`);
    changed++;

    if (APPLY) {
      // Rewrite the whole zonePrices array rather than the [0] element: an item
      // could carry a zone that is not 'ac', and a positional $set would clobber it.
      const zones = (doc.zonePrices || []).filter((z) => z.zone !== 'ac');
      zones.push({ zone: 'ac', price: ac });
      await MenuItem.updateOne({ _id: doc._id }, { $set: { price: na, zonePrices: zones, zonePricingMode: 'explicit' } });
    }
  }

  if (!WITH_BB) {
    console.log('\n━━ HELD — needs the owner\'s word ━━');
    console.log(`  ${HELD[0]}: cards read non-AC ${HELD[1]} / AC ${HELD[2]}; db has ${
      (await MenuItem.findOne({ restaurantId: RID, name: HELD[0] }).lean())?.price} / ${
      (await MenuItem.findOne({ restaurantId: RID, name: HELD[0] }).lean())?.zonePrices?.[0]?.price}`);
    console.log(`  ${HELD[3]}. Re-run with --with-bread-butter once confirmed.`);
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  ${changed} corrected · ${already} already right`);
  console.log('  Both sides written every time — price (non-AC) AND zonePrices[ac].');
  console.log('  Nothing else touched: no names, categories, availability or GST.');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
