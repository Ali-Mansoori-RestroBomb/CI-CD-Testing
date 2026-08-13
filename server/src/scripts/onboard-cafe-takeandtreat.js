/**
 * TAKE & TREAT (Bhayandar) setup — restaurant already created via superadmin
 * (owner takeandtreatbhayandar@gmail.com). 100% veg cafe — pizza / pasta /
 * chaap & tikka / momos / shakes. Slug: takeandtreat.
 *
 * Does (idempotent — safe to re-run; existing items are UPDATED in place):
 *   1. Set owner password → take&treat@2026
 *   2. Activate the store + grant ALL 55 plan features (same set the other
 *      live stores run) + the 5 standard flags + 5% GST + cafe/takeaway mode.
 *      *** BILLING CYCLE IS NOT TOUCHED *** — tier, customLabel,
 *      customMonthlyPrice, billingInterval, trialEndsAt and
 *      currentPeriodEndsAt are all left exactly as they are.
 *   3. Import the menu from onboard-cafe-takeandtreat.menu.json
 *      (126 items / 17 categories), all veg.
 *   4. Attach add-on groups: Jain preparation on [J] items, Extra Cheese on
 *      Pasta, Extra Dip on Fries & Wedges, size-priced Cheese Burst on Pizza.
 *   5. Create 4 dine-in tables + 1 counter
 *
 *   node src/scripts/onboard-cafe-takeandtreat.js            # DRY RUN
 *   node src/scripts/onboard-cafe-takeandtreat.js --apply    # write to (production) DB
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

const RID = '6a7d64c3be2a9c8b5e8c8af3';
const NEW_PASSWORD = 'take&treat@2026';
const PROD_PWA_BASE = 'https://takeandtreat.restrobomb.com';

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

// ── Add-on groups (fresh objects each call so no two items share a subdoc) ──
const gJain = () => ({
  id: 'preparation', name: 'Preparation', required: false, min: 0, max: 1,
  options: [
    { id: 'prep-regular', label: 'Regular', priceAdjust: 0 },
    { id: 'prep-jain', label: 'Jain', priceAdjust: 0 },
  ],
});
const gExtraCheese = () => ({
  id: 'extra-cheese', name: 'Extra Cheese', required: false, min: 0, max: 1,
  options: [{ id: 'extra-cheese-30', label: 'Extra Cheese', priceAdjust: 30 }],
});
const gExtraDip = () => ({
  id: 'extra-dip', name: 'Extra Dip', required: false, min: 0, max: 1,
  options: [{ id: 'extra-dip-30', label: 'Extra Dip', priceAdjust: 30 }],
});
/** Cheese burst is size-priced: ₹50 on the 7", ₹80 on the 10" (variantKeys). */
const gCheeseBurst = () => ({
  id: 'cheese-burst', name: 'Add Cheese Burst', required: false, min: 0, max: 1,
  options: [
    { id: 'cheese-burst-7', label: 'Cheese Burst', priceAdjust: 50, variantKeys: ['7in'] },
    { id: 'cheese-burst-10', label: 'Cheese Burst', priceAdjust: 80, variantKeys: ['10in'] },
  ],
});
const ADDONS = {
  extraCheese: gExtraCheese,
  extraDip: gExtraDip,
  cheeseBurst: gCheeseBurst,
};

async function run() {
  const MENU = JSON.parse(readFileSync(join(__dirname, 'onboard-cafe-takeandtreat.menu.json'), 'utf8'));
  await mongoose.connect(process.env.MONGODB_URI);
  const restaurant = await Restaurant.findById(RID);
  if (!restaurant) { console.error(`Restaurant ${RID} not found.`); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\n🍕 TAKE & TREAT setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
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
  console.log(`  ${verb} featureOverrides ${before} → ${Object.keys(FULL_ACCESS_OVERRIDES).length} (adds ${added.length}: ${added.join(', ')})`);
  console.log(`  ${verb} flags → ${Object.entries(FLAGS).map(([k]) => k).join(', ')}`);
  console.log(`  ${verb} 5% GST + takeaway`);
  console.log('  ⚠ BILLING UNTOUCHED — tier / customLabel / customMonthlyPrice /');
  console.log(`    billingInterval / trialEndsAt (${restaurant.plan?.trialEndsAt?.toISOString?.().slice(0, 10) ?? 'unset'}) / currentPeriodEndsAt all left as-is.`);

  // 3 + 4. Menu (upsert by name + category) with variants and add-on groups
  console.log('\n━━ 3-4. Menu items + variants + add-ons ━━');
  let created = 0, updated = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const it = MENU[i];
    const c = (byCat[it.category] ||= { n: 0, variants: 0, jain: 0, addons: new Set() });
    c.n++;
    if (it.variants) c.variants++;
    if (it.jain) c.jain++;
    (it.addons || []).forEach((a) => c.addons.add(a));

    const modifierGroups = [
      ...(it.jain ? [gJain()] : []),
      ...(it.addons || []).map((a) => ADDONS[a]()),
    ];
    const doc = {
      restaurantId: rid, category: it.category, name: it.name, price: it.price,
      ...(it.description ? { description: it.description } : {}),
      ...(it.variants ? { priceVariants: it.variants, variantType: it.variantType } : {}),
      ...(modifierGroups.length ? { modifierGroups } : {}),
      isVeg: true, isAvailable: true, sortOrder: i, courseOrder: it.course,
    };
    const exists = await MenuItem.findOne({ restaurantId: rid, name: it.name, category: it.category });
    if (exists) {
      if (APPLY) {
        const set = { price: it.price, isVeg: true, sortOrder: i, courseOrder: it.course };
        const unset = {};
        if (it.description) set.description = it.description;
        if (it.variants) { set.priceVariants = it.variants; set.variantType = it.variantType; }
        else { unset.priceVariants = 1; unset.variantType = 1; }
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
    const tags = [
      v.variants ? `${v.variants} w/variants` : '',
      v.jain ? `${v.jain} jain` : '',
      v.addons.size ? `+${[...v.addons].join(',')}` : '',
    ].filter(Boolean).join(' · ');
    console.log(`  ${cat.padEnd(20)} ${String(v.n).padStart(3)} items   ${tags}`);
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
  } else {
    console.log('NOTES:');
    console.log('  • 100% veg cafe — all items isVeg=true. [J] items get a Jain preparation add-on.');
    console.log('  • Variants: Pasta Half/Full · Pizza 7"/10" · Fries/Wedges · Momo 5 styles ·');
    console.log('    Grill+Sandwich+Maggi Regular/Cheese · Fresh Lime Water/Soda.');
    console.log('  • Cheese Burst is size-priced via variantKeys: ₹50 on 7", ₹80 on 10".');
    console.log('  • Plan: isActive + all 55 features. BILLING CYCLE NOT TOUCHED.');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
