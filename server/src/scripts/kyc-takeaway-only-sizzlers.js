/**
 * Kill Your Cravings — mark the sizzlers takeaway-only, and drop the JAIN tag from the
 * items where it means nothing.
 *
 * Sizzlers are printed on the takeaway card alone, so selecting one now switches the
 * order to Takeaway and pins it there (see MenuItem.takeawayOnly).
 *
 * The JAIN tag was applied store-wide, but any modifier group makes the POS open the
 * add-on sheet on every tap — so a ₹20 Butter Pav needed two taps. Removing it from the
 * plain sides/drinks keeps them one-tap. The dishes where Jain actually differs keep it.
 *
 *   node src/scripts/kyc-takeaway-only-sizzlers.js            # DRY RUN
 *   node src/scripts/kyc-takeaway-only-sizzlers.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';

const APPLY = process.argv.includes('--apply');
const RID = '6a6c3180eb43a7ccbd196604';

const TAKEAWAY_ONLY = ['KYC Special Sizzler', 'Tandoori Sizzler', 'Pav Bhaji Sizzler'];
/** Nothing to make Jain about these — they carry no onion/garlic to swap out. */
const NO_JAIN = ['Butter Pav', 'Roasted Papad', 'Butter Naan', 'Missi Roti', 'Chaas', 'Lassi'];

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(APPLY ? '── APPLY ──' : '── DRY RUN (pass --apply to write) ──');
  const rid = new mongoose.Types.ObjectId(RID);

  for (const name of TAKEAWAY_ONLY) {
    const it = await MenuItem.findOne({ restaurantId: rid, name }).lean();
    if (!it) { console.log(`  ✗ MISSING  ${name}`); continue; }
    if (it.takeawayOnly) { console.log(`  SKIP  ${name} — already takeaway-only`); continue; }
    if (APPLY) await MenuItem.updateOne({ _id: it._id }, { $set: { takeawayOnly: true } });
    console.log(`  SET   ${name} → takeaway only`);
  }

  for (const name of NO_JAIN) {
    const it = await MenuItem.findOne({ restaurantId: rid, name }).lean();
    if (!it) { console.log(`  ✗ MISSING  ${name}`); continue; }
    if (!(it.modifierGroups || []).length) { console.log(`  SKIP  ${name} — no add-ons already`); continue; }
    if (APPLY) await MenuItem.updateOne({ _id: it._id }, { $set: { modifierGroups: [] } });
    console.log(`  CLEAR ${name} → no JAIN tag (one-tap)`);
  }

  const all = await MenuItem.find({ restaurantId: rid }).select('name takeawayOnly modifierGroups').lean();
  console.log(`\n  takeaway-only : ${all.filter((x) => x.takeawayOnly).map((x) => x.name).join(', ') || '(none)'}`);
  console.log(`  one-tap items : ${all.filter((x) => !(x.modifierGroups || []).length).length} of ${all.length}`);
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');

  await mongoose.disconnect();
}

main().catch(async (e) => { console.error('ERR', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
