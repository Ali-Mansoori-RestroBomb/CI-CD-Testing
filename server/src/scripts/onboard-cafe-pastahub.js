/**
 * PASTA HUB setup — restaurant already created via superadmin
 * (owner gjitu454@gmail.com). Pure-veg pasta / garlic bread / pizza counter.
 * Slug: pastahub. Listed on Zomato + Swiggy.
 *
 * Does (idempotent — safe to re-run; existing items are UPDATED in place):
 *   1. Set owner password -> pastahub@2026
 *   2. Activate the store + grant ALL 55 plan features (the same set every
 *      other live store runs) + the 5 flags that are standard across them.
 *      *** BILLING CYCLE IS NOT TOUCHED *** — tier, customLabel,
 *      customMonthlyPrice (Rs 1969 here, NOT the 2000 the others run),
 *      billingInterval, trialEndsAt and currentPeriodEndsAt are left as-is.
 *   3. Import the menu from onboard-cafe-pastahub.menu.json
 *      (30 items / 6 categories), all veg.
 *   4. Sauce choice + best sellers:
 *        • A REQUIRED "Sauce" group on the six pastas that actually offer a
 *          choice, with exactly the options that dish prints — White/Red/Pink
 *          on most, but only White/Pink on Cheesy Pasta and Spicy Garlic.
 *          Required because the kitchen cannot cook "White / Red / Pink Pasta"
 *          without being told which one.
 *          Deliberately NOT added to Aglio Olio (the card says "without
 *          sauce") or to Green/Yellow Pasta (white sauce only, no choice).
 *        • isManualBestseller on the nine rows the card highlights in yellow,
 *          which is what "BEST SELLER HIGHLIGHTED" at the foot of the card
 *          means.
 *   5. Create 4 dine-in tables + 1 counter
 *
 * GST IS DELIBERATELY LEFT ALONE — see the note at the bottom of the dry run.
 *
 *   node src/scripts/onboard-cafe-pastahub.js            # DRY RUN
 *   node src/scripts/onboard-cafe-pastahub.js --apply    # write to (production) DB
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

const RID = '6a8ec7e38ffa38108ff21f2e';
const NEW_PASSWORD = 'pastahub@2026';
const PROD_PWA_BASE = 'https://pastahub.restrobomb.com';

/** Every feature key ON; the two numeric limit keys become null = unlimited. */
const FULL_ACCESS_OVERRIDES = Object.fromEntries(
  Object.keys(PLAN_FEATURES.starter).map((k) =>
    (k === 'tableLimit' || k === 'orderLimit') ? [k, null] : [k, true],
  ),
);

/** The flag set the other recently-onboarded stores run. */
const FLAGS = {
  spotMapOrdering: true,
  unifiedInventoryPage: true,
  inventoryHome: true,
  pickupBoard: true,
  dailyReportBankOut: true,
};

/** Fresh object each call so no two items share a subdoc. */
const gSauce = (labels) => ({
  id: 'sauce', name: 'Sauce', required: true, min: 1, max: 1,
  options: labels.map((l) => ({ id: `sauce-${l.toLowerCase()}`, label: `${l} Sauce`, priceAdjust: 0 })),
});

async function run() {
  const MENU = JSON.parse(readFileSync(join(__dirname, 'onboard-cafe-pastahub.menu.json'), 'utf8'));
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  const restaurant = await Restaurant.findById(RID);
  if (!restaurant) { console.error(`Restaurant ${RID} not found.`); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\nPASTA HUB setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
  console.log(`   ${restaurant.name.trim()} (${rid}) · slug=${restaurant.slug} · email=${restaurant.owner?.email}`);
  console.log(`   plan=${restaurant.plan?.tier} "${restaurant.plan?.customLabel}" Rs ${restaurant.plan?.customMonthlyPrice}/${restaurant.plan?.billingInterval} · active=${restaurant.plan?.isActive}\n`);

  // 1 + 2. Password + activate + all features. Billing cycle deliberately untouched.
  console.log('--- 1-2. Password + Activate (ALL FEATURES) ---');
  const before = Object.keys(restaurant.plan?.featureOverrides || {}).length;
  const added = Object.keys(FULL_ACCESS_OVERRIDES).filter(
    (k) => !(k in (restaurant.plan?.featureOverrides || {})),
  );
  const flagsBefore = restaurant.flags?.toObject?.() ?? restaurant.flags ?? {};
  const newFlags = Object.keys(FLAGS).filter((k) => flagsBefore[k] !== true);
  const $set = {
    'plan.isActive': true,
    'plan.featureOverrides': FULL_ACCESS_OVERRIDES,
    'plan.tableLimitOverride': null,
    flags: { ...flagsBefore, ...FLAGS },
    'settings.takeawayEnabled': true,
  };
  if (APPLY) {
    $set['owner.passwordHash'] = await hashPassword(NEW_PASSWORD);
    await Restaurant.updateOne({ _id: rid }, { $set });
  }
  const verb = APPLY ? 'OK  ' : 'WOULD';
  console.log(`  ${verb} password -> ${NEW_PASSWORD}`);
  console.log(`  ${verb} plan.isActive -> true`);
  console.log(`  ${verb} featureOverrides ${before} -> ${Object.keys(FULL_ACCESS_OVERRIDES).length} (adds ${added.length}: ${added.join(', ')})`);
  console.log(`  ${verb} tableLimitOverride -> null (unlimited)`);
  console.log(`  ${verb} flags -> ${newFlags.length ? newFlags.join(', ') : '(all 5 already on)'}`);
  console.log(`  ${verb} takeawayEnabled -> true`);
  console.log('  !! BILLING UNTOUCHED — tier / customLabel / customMonthlyPrice /');
  console.log(`     billingInterval / trialEndsAt (${restaurant.plan?.trialEndsAt?.toISOString?.().slice(0, 10) ?? 'unset'}) / currentPeriodEndsAt all left as-is.`);
  console.log(`  -- GST left as-is (currently ${restaurant.settings?.gstRatePercent ?? 'unset'}) — see the note below.`);

  // 3 + 4. Menu (upsert by name + category)
  console.log('\n--- 3-4. Menu items + sauce choice + best sellers ---');
  let created = 0, updated = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const it = MENU[i];
    const c = (byCat[it.category] ||= { n: 0, sauce: 0, star: 0 });
    c.n++;
    if (it.sauces) c.sauce++;
    if (it.bestseller) c.star++;

    const modifierGroups = it.sauces ? [gSauce(it.sauces)] : [];
    const doc = {
      restaurantId: rid, category: it.category, name: it.name, price: it.price,
      ...(it.description ? { description: it.description } : {}),
      ...(modifierGroups.length ? { modifierGroups } : {}),
      isVeg: true, isAvailable: true, isManualBestseller: !!it.bestseller,
      sortOrder: i, courseOrder: it.course,
    };
    const exists = await MenuItem.findOne({ restaurantId: rid, name: it.name, category: it.category });
    if (exists) {
      if (APPLY) {
        const set = {
          price: it.price, isVeg: true, isManualBestseller: !!it.bestseller,
          sortOrder: i, courseOrder: it.course,
        };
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
    const tags = [v.sauce ? `${v.sauce} w/sauce choice` : '', v.star ? `${v.star} best seller` : ''].filter(Boolean).join(' · ');
    console.log(`  ${cat.padEnd(16)} ${String(v.n).padStart(3)} items   ${tags}`);
  }
  console.log(`  -> ${created} ${APPLY ? 'created' : 'to create'} / ${updated} ${APPLY ? 'updated' : 'to update'} / ${MENU.length} total`);
  for (const it of MENU.filter((m) => m.sauces)) console.log(`     sauce: ${it.name.padEnd(26)} ${it.sauces.join(' / ')}`);

  // 5. Tables: 4 dine-in + 1 counter
  console.log('\n--- 5. Tables (4 dine-in + counter) ---');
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

  console.log('\n==================================');
  if (APPLY) {
    console.log('DONE');
    console.log(`  Login         : ${restaurant.owner?.email} / ${NEW_PASSWORD}`);
    console.log('  Dashboard     : https://app.restrobomb.com/login');
    console.log(`  Restaurant ID : ${rid}`);
    console.log(`  Ordering link : ${PROD_PWA_BASE}`);
    if (counter) console.log(`  Counter menu  : ${PROD_PWA_BASE}/r/${rid}/counter/${counter.qrToken}`);
    if (dine[0]) console.log(`  Table 1 QR    : ${PROD_PWA_BASE}/r/${rid}/t/${dine[0].qrToken}`);
  } else {
    console.log('NOTES:');
    console.log('  • Pure veg — every item isVeg=true.');
    console.log('  • Sauce is REQUIRED on the six pastas that offer a choice, and carries');
    console.log('    only the options that dish prints. Aglio Olio (no sauce) and');
    console.log('    Green/Yellow Pasta (white only) correctly get no group.');
    console.log('  • 9 rows highlighted yellow on the card -> isManualBestseller.');
    console.log('  • Garlic bread is 4 pieces and fries come with unlimited 5 sauces;');
    console.log('    both are stated in the description since neither is a price tier.');
    console.log('  • Plan: isActive + all 55 features. BILLING CYCLE NOT TOUCHED —');
    console.log('    note this store is Rs 1969/month, not the Rs 2000 the others run.');
    console.log('');
    console.log('  GST — NOT SET BY THIS SCRIPT, ON PURPOSE:');
    console.log('    computeBill ADDS gstRatePercent on top of the stored price, so turning');
    console.log('    on 5% here would bill the Rs 499 Maharaja Pasta at Rs 523.95. Live');
    console.log('    stores split both ways, so it is the owner\'s call, not a default.');
    console.log('    Leaving it unset means the guest pays exactly the card price.');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('==================================');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
