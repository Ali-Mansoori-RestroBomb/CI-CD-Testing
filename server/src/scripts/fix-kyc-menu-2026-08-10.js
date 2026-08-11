/**
 * Kill Your Cravings — menu corrections, 10 Aug 2026.
 *
 * Checked the live menu against both sides of the printed A5 card (pages 1–2 dine-in,
 * page 3 takeaway). The 14 items carrying dine-in/takeaway prices all matched exactly,
 * and the other 23 are priced identically on both cards, so nothing needed converting.
 * Two things did not match:
 *
 *  1. Two base prices are wrong on BOTH cards' reading — not a takeaway difference, a
 *     data-entry slip. The odd non-round values gave it away: every other kulcha is
 *     210 / 270 / 300 / 370.
 *
 *       Amritsari Kulche             ₹229 → ₹240   (undercharging ₹11 a plate)
 *       Cheese Paneer Garlic Kulche  ₹328 → ₹340   (undercharging ₹12 a plate)
 *
 *  2. Three sizzlers appear only on the takeaway card, never on the dine-in one. They
 *     are takeaway-only dishes and should not be orderable on a table.
 *
 * `takeawayOnly` is written alongside `serviceTypes` because it is derived in
 * menu.controller.js rather than by a model hook — a direct write that set only
 * serviceTypes would leave SpotMap's flag-off path reading a stale boolean.
 *
 *   node src/scripts/fix-kyc-menu-2026-08-10.js            # dry run
 *   node src/scripts/fix-kyc-menu-2026-08-10.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { normalizeServiceTypes, deriveTakeawayOnly } from '../utils/serviceTypes.js';

const APPLY = process.argv.includes('--apply');

/** Base-price corrections. `from` is asserted before writing, so a re-run is a no-op. */
const PRICE_FIXES = [
  { name: 'Amritsari Kulche', from: 229, to: 240 },
  { name: 'Cheese Paneer Garlic Kulche', from: 328, to: 340 },
];

/** Dishes the dine-in card does not carry at all. */
const TAKEAWAY_ONLY = ['KYC Special Sizzler', 'Tandoori Sizzler', 'Pav Bhaji Sizzler'];

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  console.log(`db: ${db.databaseName}`);
  console.log(APPLY ? '*** APPLY ***\n' : 'dry run — nothing will be written\n');

  const r = await db.collection('restaurants').findOne({ name: /kill your cravings/i }, { projection: { name: 1 } });
  if (!r) throw new Error('Kill Your Cravings not found');
  console.log(`outlet: ${r.name} (${r._id})\n`);

  const items = db.collection('menuitems');
  const snapshot = [];

  console.log('--- base price corrections ---');
  for (const fix of PRICE_FIXES) {
    const it = await items.findOne({ restaurantId: r._id, name: fix.name });
    if (!it) { console.log(`  ${fix.name.padEnd(30)} NOT FOUND — skipped`); continue; }
    if (Number(it.price) === fix.to) { console.log(`  ${fix.name.padEnd(30)} already ₹${fix.to} — nothing to do`); continue; }
    if (Number(it.price) !== fix.from) {
      console.log(`  ${fix.name.padEnd(30)} REFUSED — expected ₹${fix.from}, found ₹${it.price}`);
      continue;
    }
    // These two carry no priceVariants, so `price` is the whole story. Guarded anyway:
    // rewriting `price` under an item that has variants would desync the two.
    if (Array.isArray(it.priceVariants) && it.priceVariants.length) {
      console.log(`  ${fix.name.padEnd(30)} REFUSED — has priceVariants, needs a variant-aware edit`);
      continue;
    }
    console.log(`  ${fix.name.padEnd(30)} ₹${it.price} → ₹${fix.to}`);
    snapshot.push({ _id: it._id, name: it.name, price: it.price });
    if (APPLY) await items.updateOne({ _id: it._id }, { $set: { price: fix.to } });
  }

  console.log('\n--- takeaway-only dishes ---');
  const st = normalizeServiceTypes(['takeaway']);
  if (st.action !== 'set') throw new Error(`unexpected serviceTypes normalisation: ${JSON.stringify(st)}`);
  for (const name of TAKEAWAY_ONLY) {
    const it = await items.findOne({ restaurantId: r._id, name });
    if (!it) { console.log(`  ${name.padEnd(30)} NOT FOUND — skipped`); continue; }
    const already = Array.isArray(it.serviceTypes) && it.serviceTypes.length === 1 && it.serviceTypes[0] === 'takeaway';
    if (already) { console.log(`  ${name.padEnd(30)} already takeaway-only`); continue; }
    console.log(`  ${name.padEnd(30)} ${JSON.stringify(it.serviceTypes ?? 'all channels')} → ["takeaway"]`);
    snapshot.push({ _id: it._id, name: it.name, serviceTypes: it.serviceTypes ?? null, takeawayOnly: it.takeawayOnly ?? false });
    if (APPLY) {
      await items.updateOne(
        { _id: it._id },
        { $set: { serviceTypes: st.value, takeawayOnly: deriveTakeawayOnly(st.value) } },
      );
    }
  }

  if (!APPLY) {
    console.log('\nRe-run with --apply to write these changes.');
    return;
  }
  console.log(`\napplied. rollback snapshot (${snapshot.length} docs):`);
  console.log(JSON.stringify(snapshot, null, 2));
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());
