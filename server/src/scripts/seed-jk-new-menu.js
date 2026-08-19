/**
 * Jalaram Kathiyawadi — replace the menu from the 14-Aug-2026 "NEW OPENING"
 * cards, and add floor staff.
 *
 * SOURCE  Two 12-page PDFs, AC and NON-AC. Pages 2-11 are menu; page 1 is the
 * house-rules cover and page 12 the back cover. Both carry an identical item
 * list at different prices, transcribed to jk-new-menu-2026-08-14.json as
 * [category, name, acPrice, nonAcPrice] — 319 items across 35 categories.
 *
 * ZONE PRICING  order.controller.js:364 resolves the zone as
 * `table?.isAc === true ? 'ac' : null`, so a null zone falls back to the base
 * price. Therefore base `price` MUST be the NON-AC number, with the AC number
 * carried in zonePrices[{zone:'ac'}] and zonePricingMode 'explicit'. Getting
 * this backwards would charge AC rates to every non-AC table.
 *
 * A global markup was not an option: the AC uplift is not a fixed percentage
 * (Fafda +Rs 10, Aloo Parotha +Rs 30, Extra Sambhar +Rs 0), so both numbers are
 * stored per item.
 *
 * GST  Both covers read "GST 5% Extra", so these prices are GST-EXCLUSIVE and
 * settings.gstRatePercent is set to 5. This REVERSES the store's old
 * convention, where gstRatePercent was unset and the 222 old prices were
 * GST-inclusive. Old and new prices must never coexist — which is why this is a
 * full replace, not an upsert.
 *
 * INVERTED PAIRS  13 items are printed with the non-AC price ABOVE the AC price
 * — 7 of the 10 Punjabi Paneer dishes among them, where the non-AC card repeats
 * a flat Rs 330 against Rs 288-298 on the AC card. Verified against the rendered
 * pages, so these are errors in the source PDFs, not the transcription.
 *
 * The owner's rule is that AC is always dearer than non-AC. So rather than trust
 * which column a number was printed in, each pair is normalised: the HIGHER of
 * the two printed numbers becomes AC, the LOWER becomes non-AC. That fixes all
 * 13 while inventing nothing — both numbers still come off the cards — and it is
 * idempotent, since a correctly-ordered pair is already max/min. Every swap is
 * listed on each run.
 *
 * STAFF  Adds 2 managers and 9 captains with simple, typeable passwords —
 * these get entered on a POS terminal mid-service. Existing staff untouched.
 *
 *   node src/scripts/seed-jk-new-menu.js            # DRY RUN
 *   node src/scripts/seed-jk-new-menu.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import Staff from '../models/Staff.js';
import { hashPassword } from '../services/auth.service.js';

const APPLY = process.argv.includes('--apply');
const __dirname = dirname(fileURLToPath(import.meta.url));
const RID = '6a01ac8535155700d6263123';
const GST = 5;

/** 1=Starters 2=Main 3=Rice/Bread 4=Desserts 5=Beverages */
const COURSE = {
  'Kathiyawadi Nasta & Snacks': 1, 'South Indian Dishes': 2, 'Tea & Coffee': 5,
  Soup: 1, 'Chinese Starter': 1, 'Tandoor Starter': 1, Pasta: 2,
  Sandwich: 2, Pizza: 2, Sizzler: 2, 'Kathiyawadi Starter': 1,
  Accompaniments: 1, 'Rajasthani Special': 2, Sweet: 4,
  'Kathiyawadi Premium': 2, 'Kathiyawadi Special': 2, 'Kathiyawadi Jain': 2,
  'Punjabi Paneer': 2, 'Punjabi Veg': 2, 'Punjabi Kaju & Kofta': 2,
  'Punjabi Cheese': 2, 'Punjabi Mushroom': 2, 'Premium Punjabi Dishes': 2,
  Tawa: 3, Tandoor: 3, Khichdi: 3, Rice: 3, Dal: 2,
  'Chinese Rice & Noodles': 3, Thali: 2,
  'Fresh Juice': 5, Lassi: 5, Milkshake: 5, Mocktail: 5, Dessert: 4,
};

const STAFF = [
  ...Array.from({ length: 2 }, (_, i) => ({ role: 'manager', n: i + 1 })),
  ...Array.from({ length: 9 }, (_, i) => ({ role: 'captain', n: i + 1 })),
].map(({ role, n }) => ({
  role,
  name: `${role[0].toUpperCase()}${role.slice(1)} ${n}`,
  email: `jk.${role}${n}@restrobomb.com`,
  password: `${role}${n}@2026`,
}));

async function main() {
  const MENU = JSON.parse(readFileSync(join(__dirname, 'jk-new-menu-2026-08-14.json'), 'utf8'));
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m\n' : '\x1b[33mdry run — nothing will be written\x1b[0m\n');

  const r = await Restaurant.findById(RID).lean();
  if (!r) throw new Error(`Restaurant ${RID} not found`);
  console.log(`outlet: ${r.name.trim()} (${r._id})  segment=${r.segment}`);
  console.log(`gstRatePercent: ${r.settings?.gstRatePercent ?? 'unset'} -> ${GST}\n`);

  // ── normalise each pair so AC is always the dearer side (owner's rule) ──
  const inverted = MENU.filter(([, , ac, na]) => na > ac);
  const bigGap = MENU.filter(([, , ac, na]) => Math.abs(ac - na) / Math.max(ac, na) > 0.25);
  console.log('━━ price-pair normalisation ━━');
  console.log(`  AC is always the higher of the two printed numbers. ${inverted.length} pair(s) were`);
  console.log('  printed the wrong way round on the cards and are swapped:');
  for (const [c, n, ac, na] of inverted) {
    console.log(`      ${(c + ' / ' + n).padEnd(52)} printed AC ${String(ac).padStart(4)} / non-AC ${String(na).padStart(4)}  ->  AC ${String(na).padStart(4)} / non-AC ${String(ac).padStart(4)}`);
  }
  console.log(`\n  Still worth the owner's eye — unusually wide gaps, left as printed (${bigGap.length}):`);
  for (const [c, n, ac, na] of bigGap) {
    console.log(`      ${(c + ' / ' + n).padEnd(52)} AC ${Math.max(ac, na)} / non-AC ${Math.min(ac, na)}`);
  }

  // ── 1. GST ──
  console.log('\n━━ 1. GST ━━');
  if (APPLY) await Restaurant.updateOne({ _id: RID }, { $set: { 'settings.gstRatePercent': GST } });
  console.log(`  ${APPLY ? '✓' : 'WOULD'}  settings.gstRatePercent = ${GST}  (cards read "GST 5% Extra" => prices are GST-exclusive)`);

  // ── 2. Replace menu ──
  console.log('\n━━ 2. Menu — full replace ━━');
  const oldCount = await MenuItem.countDocuments({ restaurantId: RID });
  console.log(`  ${APPLY ? '✓' : 'WOULD'}  delete ${oldCount} existing items`);
  if (APPLY) await MenuItem.deleteMany({ restaurantId: RID });

  const docs = MENU.map(([category, name, p1, p2], i) => {
    const course = COURSE[category];
    if (!course) throw new Error(`no courseOrder mapped for category "${category}"`);
    // AC is always the dearer side, whichever column it was printed in.
    const ac = Math.max(p1, p2);
    const nonAc = Math.min(p1, p2);
    return {
      restaurantId: RID, category, name,
      price: nonAc,                                   // base = NON-AC (null zone)
      zonePrices: [{ zone: 'ac', price: ac }],        // AC zone overlay
      zonePricingMode: 'explicit',
      isVeg: true, isAvailable: true, courseOrder: course, sortOrder: i,
    };
  });
  if (APPLY) await MenuItem.insertMany(docs);
  console.log(`  ${APPLY ? '✓' : 'WOULD'}  insert ${docs.length} items across ${new Set(MENU.map((m) => m[0])).size} categories`);
  console.log('           base price = NON-AC · zonePrices[ac] = AC · mode=explicit');

  // ── 3. Staff ──
  console.log('\n━━ 3. Staff ━━');
  for (const s of STAFF) {
    const existing = await Staff.findOne({ email: s.email });
    if (existing) { console.log(`  SKIP  ${s.email} (exists)`); continue; }
    if (APPLY) {
      await Staff.create({
        restaurantId: RID, email: s.email, name: s.name, role: s.role,
        passwordHash: await hashPassword(s.password), isActive: true,
        createdBy: RID, createdByModel: 'Restaurant',
      });
    }
    console.log(`  ${APPLY ? '✓' : 'WOULD'}  ${s.role.padEnd(8)} ${s.name.padEnd(11)} ${s.email.padEnd(32)} ${s.password}`);
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  menu ${oldCount} -> ${APPLY ? await MenuItem.countDocuments({ restaurantId: RID }) : docs.length}`);
  console.log(`  staff total: ${APPLY ? await Staff.countDocuments({ restaurantId: RID }) : (await Staff.countDocuments({ restaurantId: RID })) + STAFF.length}`);
  console.log('  ⚠ tables are all isAc=false — every order bills NON-AC until you mark the AC tables.');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
