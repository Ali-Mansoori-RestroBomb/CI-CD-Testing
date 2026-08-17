/**
 * MAA COLD COCO & FRUIT SALAD setup — restaurant already created via superadmin
 * (owner maacocoandfruitsalad@gmail.com). Thickshake / milkshake / juice
 * counter, 100% veg. Slug: maacoldcoco.
 *
 * Does (idempotent — safe to re-run; existing items are UPDATED in place):
 *   1. Set owner password → maacoco@2026
 *   2. Activate the store + grant ALL 55 plan features (same set the other
 *      live stores run) + the 5 standard flags + 5% GST + takeaway.
 *      *** BILLING CYCLE IS NOT TOUCHED *** — tier, customLabel,
 *      customMonthlyPrice, billingInterval, trialEndsAt and
 *      currentPeriodEndsAt are all left exactly as they are.
 *   3. Import the menu from onboard-cafe-maacoldcoco.menu.json
 *      (114 items / 8 categories), all veg.
 *   4. Attach the boxed add-on blocks: thickshake extras, milkshake extras,
 *      and the Fresh Juice "Without Ice +₹10" option.
 *   5. Create 4 dine-in tables + 1 counter
 *
 * OWNER DECISIONS baked in (from the printed card):
 *   • Every American Thickshake item is prefixed "American " — the owner asked
 *     for this, and it also de-collides ~10 names that repeat verbatim in the
 *     Milk Shake section (Cold Coffee, Chocolate, Mango, Kaju, Vanilla, ...).
 *   • The 68 thickshakes keep their 6 printed colour blocks as sub-categories
 *     rather than one flat list of 68.
 *   • Printed typos corrected: "Rosted Almond Anjeer" → Roasted Almond Anjeer,
 *     "Roasted Alomd" → Roasted Almond, "Extra Browine" → Extra Brownie.
 *   • HELD OUT, pending owner confirmation: "Chikoo Kaju" (₹208) and "Chikoo
 *     Kaju With Ice-Cream" (₹160). The card really does price the ice-cream
 *     version ₹48 LOWER — verified at high resolution — while every other
 *     pair on this menu adds ~₹30 for ice cream. Add them once confirmed.
 *
 *   node src/scripts/onboard-cafe-maacoldcoco.js            # DRY RUN
 *   node src/scripts/onboard-cafe-maacoldcoco.js --apply    # write to (production) DB
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';
import { PLAN_FEATURES } from '../config/plans.js';
import { hashPassword } from '../services/auth.service.js';

const APPLY = process.argv.includes('--apply');
const __dirname = dirname(fileURLToPath(import.meta.url));

const RID = '6a7d65d1be2a9c8b5e8c920c';
const NEW_PASSWORD = 'maacoco@2026';
const PROD_PWA_BASE = 'https://maacoldcoco.restrobomb.com';

/** Every feature key ON; the two numeric limit keys become null = unlimited. */
const FULL_ACCESS_OVERRIDES = Object.fromEntries(
  Object.keys(PLAN_FEATURES.starter).map((k) =>
    (k === 'tableLimit' || k === 'orderLimit') ? [k, null] : [k, true],
  ),
);

/** Flags the other live stores (Misal Mantra, Bestie Toastie) run. */
const FLAGS = {
  spotMapOrdering: true,
  unifiedInventoryPage: true,
  inventoryHome: true,
  pickupBoard: true,
  dailyReportBankOut: true,
};

// ── Boxed add-on blocks, one per menu section (fresh objects each call) ──
const gThickshakeExtras = () => ({
  id: 'thickshake-extras', name: 'Extras', required: false, min: 0, max: 6,
  options: [
    { id: 'x-dry-fruit', label: 'Extra Dry Fruit', priceAdjust: 60 },
    { id: 'x-chips', label: 'Extra Chips', priceAdjust: 60 },
    { id: 'x-nutella-biscoff', label: 'Extra Nutella / Biscoff', priceAdjust: 80 },
    { id: 'x-ferrero', label: 'Extra Ferrero Rocher', priceAdjust: 80 },
    { id: 'x-kitkat', label: 'Extra Kitkat', priceAdjust: 60 },
    { id: 'x-brownie', label: 'Extra Brownie', priceAdjust: 70 },
  ],
});
const gMilkshakeExtras = () => ({
  id: 'milkshake-extras', name: 'Extras', required: false, min: 0, max: 3,
  options: [
    { id: 'x-ice-cream', label: 'Extra Ice-Cream', priceAdjust: 50 },
    { id: 'x-chips', label: 'Extra Chips', priceAdjust: 50 },
    { id: 'x-kaju', label: 'Extra Kaju', priceAdjust: 70 },
  ],
});
/** "Without Ice — 10/- Rs. Extra" printed under the Fresh Juice block. */
const gJuiceIce = () => ({
  id: 'juice-ice', name: 'Ice', required: false, min: 0, max: 1,
  options: [
    { id: 'ice-with', label: 'With Ice', priceAdjust: 0 },
    { id: 'ice-without', label: 'Without Ice', priceAdjust: 10 },
  ],
});
const ADDONS = {
  thickshakeExtras: gThickshakeExtras,
  milkshakeExtras: gMilkshakeExtras,
  juiceIce: gJuiceIce,
};

async function run() {
  const MENU = JSON.parse(readFileSync(join(__dirname, 'onboard-cafe-maacoldcoco.menu.json'), 'utf8'));
  await mongoose.connect(process.env.MONGODB_URI);
  const restaurant = await Restaurant.findById(RID);
  if (!restaurant) { console.error(`Restaurant ${RID} not found.`); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\n🥤 MAA COLD COCO setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
  console.log(`   ${restaurant.name.trim()} (${rid}) · slug=${restaurant.slug} · email=${restaurant.owner?.email}`);
  console.log(`   plan=${restaurant.plan?.tier} "${restaurant.plan?.customLabel}" ₹${restaurant.plan?.customMonthlyPrice}/${restaurant.plan?.billingInterval} · active=${restaurant.plan?.isActive}\n`);

  // 1 + 2. Password + activate + all features. Billing cycle deliberately untouched.
  console.log('━━ 1-2. Password + Activate (ALL FEATURES) ━━');
  const before = Object.keys(restaurant.plan?.featureOverrides || {}).length;
  const added = Object.keys(FULL_ACCESS_OVERRIDES).filter(
    (k) => !(k in (restaurant.plan?.featureOverrides || {})),
  );
  const $set = {
    'plan.isActive': true,
    'plan.featureOverrides': FULL_ACCESS_OVERRIDES,
    'plan.tableLimitOverride': null,
    flags: { ...(restaurant.flags?.toObject?.() ?? restaurant.flags ?? {}), ...FLAGS },
    'settings.takeawayEnabled': true,
    'settings.gstRatePercent': 5,
    // NOTE: no `settings.cafeMode` — that path does not exist. The real field is
    // settings.kitchen.cafeMode (KDS cafe rail) and every live cafe runs it false,
    // so we leave it alone. The older onboard-cafe-* scripts set the bogus path
    // and Mongoose strict-mode dropped it silently.
  };
  if (APPLY) {
    $set['owner.passwordHash'] = await hashPassword(NEW_PASSWORD);
    await Restaurant.updateOne({ _id: rid }, { $set });
  }
  const verb = APPLY ? '✓' : 'WOULD';
  console.log(`  ${verb} password → ${NEW_PASSWORD}`);
  console.log(`  ${verb} plan.isActive → true`);
  console.log(`  ${verb} featureOverrides ${before} → ${Object.keys(FULL_ACCESS_OVERRIDES).length} (adds ${added.length})`);
  console.log(`  ${verb} tableLimitOverride ${restaurant.plan?.tableLimitOverride} → null (unlimited)`);
  console.log(`  ${verb} flags → ${Object.keys(FLAGS).join(', ')}`);
  console.log(`  ${verb} 5% GST + takeaway`);
  console.log('  ⚠ BILLING UNTOUCHED — tier / customLabel / customMonthlyPrice /');
  console.log(`    billingInterval / trialEndsAt (${restaurant.plan?.trialEndsAt?.toISOString?.().slice(0, 10) ?? 'unset'}) / currentPeriodEndsAt all left as-is.`);

  // 3 + 4. Menu (upsert by name + category)
  console.log('\n━━ 3-4. Menu items + add-ons ━━');
  let created = 0, updated = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const it = MENU[i];
    const c = (byCat[it.category] ||= { n: 0, addons: new Set() });
    c.n++;
    (it.addons || []).forEach((a) => c.addons.add(a));

    const modifierGroups = (it.addons || []).map((a) => ADDONS[a]());
    const doc = {
      restaurantId: rid, category: it.category, name: it.name, price: it.price,
      ...(it.description ? { description: it.description } : {}),
      ...(modifierGroups.length ? { modifierGroups } : {}),
      isVeg: true, isAvailable: true, sortOrder: i, courseOrder: it.course,
    };
    const exists = await MenuItem.findOne({ restaurantId: rid, name: it.name, category: it.category });
    if (exists) {
      if (APPLY) {
        const set = { price: it.price, isVeg: true, sortOrder: i, courseOrder: it.course };
        const unset = {};
        if (it.description) set.description = it.description; else unset.description = 1;
        if (modifierGroups.length) set.modifierGroups = modifierGroups; else unset.modifierGroups = 1;
        await MenuItem.updateOne({ _id: exists._id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
      }
      updated++;
    } else {
      if (APPLY) await MenuItem.create(doc);
      created++;
    }
  }
  for (const [cat, v] of Object.entries(byCat)) {
    console.log(`  ${cat.padEnd(34)} ${String(v.n).padStart(3)} items   +${[...v.addons].join(',')}`);
  }
  console.log(`  → ${created} ${APPLY ? 'created' : 'to create'} / ${updated} ${APPLY ? 'updated' : 'to update'} / ${MENU.length} total`);

  // 5. Tables: 4 dine-in + 1 counter
  console.log('\n━━ 5. Tables (4 dine-in + counter) ━━');
  const { generateTableToken } = await import('../services/qr.service.js');
  const ensureTable = async (spec) => {
    const existing = spec.tableType === 'counter'
      ? await Table.findOne({ restaurantId: rid, tableType: 'counter' })
      : await Table.findOne({ restaurantId: rid, tableNumber: spec.tableNumber, tableType: 'dine_in' });
    if (existing) { console.log(`  SKIP  ${spec.label} (exists)`); return existing; }
    if (!APPLY) { console.log(`  ADD   ${spec.label}`); return null; }
    const t = await Table.create({ restaurantId: rid, qrToken: generateTableToken(), isActive: true, orderingEnabled: true, ...spec });
    console.log(`  ADD   ${spec.label} (token=${t.qrToken})`);
    return t;
  };
  const dine = [];
  for (let n = 1; n <= 4; n++) dine.push(await ensureTable({ tableNumber: n, label: `Table ${n}`, tableType: 'dine_in', capacity: 4 }));
  const counter = await ensureTable({ tableNumber: 0, label: 'Counter', tableType: 'counter', capacity: 1 });

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  if (APPLY) {
    console.log('✓ DONE');
    console.log(`  Login         : ${restaurant.owner?.email} / ${NEW_PASSWORD}`);
    console.log('  Dashboard     : https://app.restrobomb.com/login');
    console.log(`  Restaurant ID : ${rid}`);
    console.log(`  Ordering link : ${PROD_PWA_BASE}`);
    if (counter) console.log(`  Counter menu  : ${PROD_PWA_BASE}/r/${rid}/counter/${counter.qrToken}`);
    if (dine[0]) console.log(`  Table 1 QR    : ${PROD_PWA_BASE}/r/${rid}/t/${dine[0].qrToken}`);
    console.log('\n  ⚠ STILL TO ADD once the owner confirms the real prices:');
    console.log('      Chikoo Kaju (card says ₹208)');
    console.log('      Chikoo Kaju With Ice-Cream (card says ₹160)');
  } else {
    console.log('NOTES:');
    console.log('  • 100% veg — all items isVeg=true, all course 5 (Beverages).');
    console.log('  • All 68 thickshakes prefixed "American " per the owner; 6 sub-categories.');
    console.log('  • Typos fixed: Rosted→Roasted Almond Anjeer, Alomd→Almond, Browine→Brownie.');
    console.log('  • HELD OUT: Chikoo Kaju ₹208 + Chikoo Kaju With Ice-Cream ₹160 (inverted).');
    console.log('  • Plan: isActive + all 55 features. BILLING CYCLE NOT TOUCHED.');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
