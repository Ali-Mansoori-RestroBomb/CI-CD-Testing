/**
 * Kill Your Cravings — drop the Takeaway price tier; one Dine-in price per dish.
 *
 * The owner has moved to a single price: takeaway is now charged the same as
 * dine-in. So the Dine-in/Takeaway `priceVariants` pair comes off the 14 dishes
 * that still carry it, leaving the flat `price`.
 *
 * SAFE BECAUSE
 *  • On all 14, `price` already equals the Dine-in variant exactly, so removing
 *    the variants changes nothing a guest is charged. The script asserts this
 *    per item and REFUSES any dish where it does not hold, rather than silently
 *    repricing it.
 *  • Prices stay GST-exclusive (see fix-kyc-gst-exclusive-prices.js). This
 *    script never touches a price value.
 *  • Order history is unaffected: order lines snapshot name/price/variantLabel
 *    at order time. Several existing lines already reference `dinein`/`takeaway`
 *    on dishes whose variants were removed in an earlier pass, and they render
 *    fine — this is finishing that job for the remaining 14.
 *  • No variant carries zonePrices or aggregatorPrice, and no modifier option
 *    is stock-linked per variant (`variantLinks`), so nothing is orphaned.
 *
 * ALSO
 * `Special Cheese Pav Bhaji` has one modifier option scoped with
 * `variantKeys: ['dinein','takeaway']`. Listing every key is equivalent to
 * listing none ("empty/absent = every size"), so the stale keys are stripped —
 * behaviour is identical, and the option stops pointing at keys that no longer
 * exist. Note this option is junk regardless (group `Type`, option labelled
 * "Option", +₹0, where the other 33 items carry `Type: [JAIN]`); cleaning that
 * up is deliberately left out of scope here.
 *
 *   node src/scripts/fix-kyc-drop-takeaway-variants.js            # DRY RUN
 *   node src/scripts/fix-kyc-drop-takeaway-variants.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';

const APPLY = process.argv.includes('--apply');
const DINE_IN = /dine/i;

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m\n' : '\x1b[33mdry run — nothing will be written\x1b[0m\n');

  const r = await Restaurant.findOne({ name: /kill your cravings/i }).select('name').lean();
  if (!r) throw new Error('Kill Your Cravings not found');
  console.log(`outlet: ${r.name.trim()} (${r._id})\n`);

  const items = await MenuItem.find({ restaurantId: r._id }).sort({ category: 1, sortOrder: 1 }).lean();
  let changed = 0, refused = 0, skipped = 0;

  for (const it of items) {
    const variants = it.priceVariants || [];
    const staleOpts = (it.modifierGroups || []).some((g) => (g.options || []).some((o) => o.variantKeys?.length));
    // Left behind by the earlier pass that removed variants but not the field
    // describing them. Inert at billing time — only the dashboard edit drawer
    // reads it, and that always writes the two together (MenuItemDrawer.jsx:631).
    const orphanType = Boolean(it.variantType) && !variants.length;
    if (!variants.length && !staleOpts && !orphanType) { skipped++; continue; }
    if (orphanType && !staleOpts) {
      console.log(`  ${it.category} / ${it.name}`);
      console.log(`      clears orphaned variantType='${it.variantType}' (no variants to describe)`);
    }

    if (variants.length) {
      const dineIn = variants.find((v) => DINE_IN.test(v.label));
      if (!dineIn) {
        refused++;
        console.log(`  \x1b[31mREFUSED\x1b[0m ${it.name} — no Dine-in variant among [${variants.map((v) => v.label).join(', ')}]`);
        continue;
      }
      if (Number(dineIn.price) !== Number(it.price)) {
        refused++;
        console.log(`  \x1b[31mREFUSED\x1b[0m ${it.name} — price ${it.price} != Dine-in ${dineIn.price}; removing variants would reprice it`);
        continue;
      }
      const dropped = variants.filter((v) => !DINE_IN.test(v.label)).map((v) => `${v.label} ${v.price}`);
      console.log(`  ${it.category} / ${it.name}`);
      console.log(`      keeps ₹${it.price} · drops ${dropped.join(', ')}`);
    }

    if (APPLY) {
      const update = {};
      if (variants.length) update.$unset = { priceVariants: 1, variantType: 1 };
      else if (orphanType) update.$unset = { variantType: 1 };
      if (staleOpts) {
        update.$set = {
          modifierGroups: it.modifierGroups.map((g) => ({
            ...g,
            options: (g.options || []).map(({ variantKeys, ...o }) => o),
          })),
        };
      }
      await MenuItem.updateOne({ _id: it._id }, update);
    }
    if (staleOpts) console.log(`      also strips stale variantKeys from modifier option(s)`);
    changed++;
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  ${changed} item(s) ${APPLY ? 'updated' : 'to update'} · ${skipped} already flat · ${refused} refused · ${items.length} total`);
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
