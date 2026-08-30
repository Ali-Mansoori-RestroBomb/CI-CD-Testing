/**
 * Shreenath Dosa and Pudla Sandwich — menu corrections, 17 Aug 2026.
 *
 * Diffed the live 172-item menu against all 8 pages of the printed card. Every
 * one of the card's 171 items was already present; only these came out of it:
 *
 *  1. Pizza / "Maharaja Pizza" -> "Maharaja Cheese Pizza". The card prints
 *     "Maharaja Cheese Pizza" (verified at high resolution); prod dropped the
 *     word. Price Rs 210 is correct and is not touched. Targeted by category so
 *     it cannot hit "Maharaja Grill" in Grill Sandwich, which is correct as-is.
 *
 *  2. New item: "Chinese Bhel" Rs 30, into Idli & Snacks — the store's only
 *     snacks category, alongside Samosa Rs 20 and Sambar Samosa Rs 25. Matches
 *     that category's conventions: courseOrder 1 (Starters), isVeg, auto
 *     availability, appended at sortOrder 5.
 *
 * PRICES ARE GST-INCLUSIVE ON THIS STORE.
 * `settings.gstRatePercent` is unset and all 1357 orders bill total == subtotal,
 * so Rs 30 is entered flat and bills as Rs 30. The script REFUSES to run if GST
 * has since been switched on, because a flat 30 would then bill Rs 31.50 — the
 * same double-tax trap fixed on Kill Your Cravings. If GST is ever enabled here,
 * all 172 prices need dividing by 1.05 in the same operation.
 *
 * NOT CHANGED — needs the owner: Grill Sandwich / "Schezwan Masala Cheese Chilly
 * Grill" Small is Rs 180 in prod but Rs 190 on the card. Left alone because that
 * card row is demonstrably misprinted (its Big price reads "1190"), so the card
 * is not trustworthy evidence for repricing a live dish.
 *
 *   node src/scripts/fix-shreenath-menu-2026-08-17.js            # DRY RUN
 *   node src/scripts/fix-shreenath-menu-2026-08-17.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';

const APPLY = process.argv.includes('--apply');

const RENAME = { category: 'Pizza', from: 'Maharaja Pizza', to: 'Maharaja Cheese Pizza', expectPrice: 210 };
const NEW_ITEM = {
  category: 'Idli & Snacks', name: 'Chinese Bhel', price: 30,
  courseOrder: 1, sortOrder: 5, isVeg: true, isAvailable: true, availabilityMode: 'auto',
};

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m\n' : '\x1b[33mdry run — nothing will be written\x1b[0m\n');

  const r = await Restaurant.findOne({ name: /shreenath/i }).select('name settings.gstRatePercent').lean();
  if (!r) throw new Error('Shreenath not found');
  const gst = Number(r.settings?.gstRatePercent) || 0;
  if (gst !== 0) {
    throw new Error(
      `gstRatePercent is now ${gst}. This store's prices are GST-INCLUSIVE, so adding a flat `
      + `Rs ${NEW_ITEM.price} would bill Rs ${(NEW_ITEM.price * (1 + gst / 100)).toFixed(2)}. `
      + 'Convert all 172 prices to GST-exclusive first, then re-run.',
    );
  }
  console.log(`outlet: ${r.name.trim()} (${r._id})  gstRatePercent=unset (prices billed as printed)\n`);
  const rid = r._id;

  // 1. Rename — scoped to the Pizza category so "Maharaja Grill" is untouched.
  console.log('━━ 1. Rename ━━');
  const already = await MenuItem.findOne({ restaurantId: rid, category: RENAME.category, name: RENAME.to }).lean();
  if (already) {
    console.log(`  SKIP  already named "${RENAME.to}"`);
  } else {
    const target = await MenuItem.findOne({ restaurantId: rid, category: RENAME.category, name: RENAME.from }).lean();
    if (!target) {
      console.log(`  \x1b[31mREFUSED\x1b[0m no "${RENAME.from}" in ${RENAME.category}`);
    } else if (Number(target.price) !== RENAME.expectPrice) {
      console.log(`  \x1b[31mREFUSED\x1b[0m "${RENAME.from}" is Rs ${target.price}, expected Rs ${RENAME.expectPrice} — not the item I diffed`);
    } else {
      if (APPLY) await MenuItem.updateOne({ _id: target._id }, { $set: { name: RENAME.to } });
      console.log(`  ${APPLY ? '✓' : 'WOULD'}  ${RENAME.category} / "${RENAME.from}" → "${RENAME.to}"  (Rs ${target.price} unchanged)`);
      const grill = await MenuItem.findOne({ restaurantId: rid, name: 'Maharaja Grill' }).select('name category').lean();
      if (grill) console.log(`         (left alone: ${grill.category} / "${grill.name}" — correct per the card)`);
    }
  }

  // 2. New item
  console.log('\n━━ 2. New item ━━');
  const dupe = await MenuItem.findOne({ restaurantId: rid, name: new RegExp(`^${NEW_ITEM.name}$`, 'i') }).lean();
  if (dupe) {
    console.log(`  SKIP  "${dupe.name}" already exists in ${dupe.category} at Rs ${dupe.price}`);
  } else {
    if (APPLY) await MenuItem.create({ restaurantId: rid, ...NEW_ITEM });
    console.log(`  ${APPLY ? '✓' : 'WOULD'}  add ${NEW_ITEM.category} / "${NEW_ITEM.name}" Rs ${NEW_ITEM.price}`);
    console.log(`         courseOrder=${NEW_ITEM.courseOrder} · sortOrder=${NEW_ITEM.sortOrder} · isVeg · availabilityMode=${NEW_ITEM.availabilityMode}`);
  }

  const total = await MenuItem.countDocuments({ restaurantId: rid });
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  menu now ${total} items${APPLY ? '' : ' (before any write)'}`);
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
