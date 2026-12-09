/**
 * THE ASIAN POINT setup — restaurant already created via superadmin
 * (owner theasianpoint68@gmail.com). 100% pure-veg sushi / dimsum / Vietnamese
 * roll counter. Slug: asianpoint. Listed on Swiggy + Zomato.
 *
 * Does (idempotent — safe to re-run; existing items are UPDATED in place):
 *   1. Set owner password -> asianpoint@2026
 *   2. Activate the store + grant ALL 55 plan features (the same set every
 *      other live store runs) + the 5 flags that are standard across them.
 *      *** BILLING CYCLE IS NOT TOUCHED *** — tier, customLabel,
 *      customMonthlyPrice, billingInterval, trialEndsAt and
 *      currentPeriodEndsAt are all left exactly as they are.
 *   3. Import the menu from onboard-cafe-asianpoint.menu.json
 *      (31 items / 6 categories), all veg.
 *   4. Attach add-on groups:
 *        • "Preparation: Regular / Jain" on every dish — the card says
 *          AVAILABLE IN JAIN across both pages.
 *        • Platter/combo CHOICE groups, generated from the menu itself so a
 *          later rename of a sushi keeps the platter options in sync. Each is
 *          required with min = max = the printed count, so the Add button stays
 *          disabled until the staff have named the exact rolls — otherwise an
 *          Rs 850 platter reaches the kitchen saying nothing.
 *   5. Create 4 dine-in tables + 1 counter
 *
 * GST IS DELIBERATELY LEFT ALONE — see the note at the bottom of the dry run.
 *
 *   node src/scripts/onboard-cafe-asianpoint.js            # DRY RUN
 *   node src/scripts/onboard-cafe-asianpoint.js --apply    # write to (production) DB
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

const RID = '6a8ec8f78ffa38108ff23e47';
const NEW_PASSWORD = 'asianpoint@2026';
const PROD_PWA_BASE = 'https://asianpoint.restrobomb.com';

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
const gJain = () => ({
  id: 'preparation', name: 'Preparation', required: false, min: 0, max: 1,
  options: [
    { id: 'prep-regular', label: 'Regular', priceAdjust: 0 },
    { id: 'prep-jain', label: 'Jain', priceAdjust: 0 },
  ],
});

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Build a platter's "pick N of these" group from the live menu rows, so the
 * options can never drift from the dishes they name. Priced at +Rs 0 — the
 * platter price already covers the contents.
 */
function chooseGroup(spec, menu, idx) {
  const pool = spec.what === 'sushi'
    // "except TAP's Specials" is printed on every platter row.
    ? menu.filter((m) => m.category === 'Sushi')
    : menu.filter((m) => m.category === 'Dimsums');
  const noun = spec.what === 'sushi' ? 'sushi' : 'dimsum';
  return {
    id: `choose-${noun}-${idx}`,
    name: `Choose ${spec.n} ${noun}${spec.n > 1 ? (noun === 'sushi' ? '' : 's') : ''}`,
    required: true, min: spec.n, max: spec.n,
    options: pool.map((m) => ({ id: slug(m.name), label: m.name, priceAdjust: 0 })),
  };
}

async function run() {
  const MENU = JSON.parse(readFileSync(join(__dirname, 'onboard-cafe-asianpoint.menu.json'), 'utf8'));
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  const restaurant = await Restaurant.findById(RID);
  if (!restaurant) { console.error(`Restaurant ${RID} not found.`); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\nTHE ASIAN POINT setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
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

  // 3 + 4. Menu (upsert by name + category) with variants and add-on groups
  console.log('\n--- 3-4. Menu items + variants + add-ons ---');
  let created = 0, updated = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const it = MENU[i];
    const c = (byCat[it.category] ||= { n: 0, variants: 0, jain: 0, choices: 0 });
    c.n++;
    if (it.variants) c.variants++;
    if (it.jain) c.jain++;
    if (it.choose) c.choices++;

    const modifierGroups = [
      ...(it.choose || []).map((spec, k) => chooseGroup(spec, MENU, k)),
      ...(it.jain ? [gJain()] : []),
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
      v.variants ? `${v.variants} w/4-8pcs` : '',
      v.choices ? `${v.choices} w/choice groups` : '',
      v.jain ? `${v.jain} jain` : '',
    ].filter(Boolean).join(' · ');
    console.log(`  ${cat.padEnd(18)} ${String(v.n).padStart(3)} items   ${tags}`);
  }
  console.log(`  -> ${created} ${APPLY ? 'created' : 'to create'} / ${updated} ${APPLY ? 'updated' : 'to update'} / ${MENU.length} total`);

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
    console.log('  • 100% pure-veg — every item isVeg=true, every item gets the Jain add-on.');
    console.log('  • Sushi + TAP\'s Specials carry 4 Pcs / 8 Pcs variants; base price is the 4 Pcs.');
    console.log('  • Dimsums are 5 pcs (stated in the description, single price).');
    console.log('  • Platters/combos carry required choice groups generated from the menu.');
    console.log('  • Plan: isActive + all 55 features. BILLING CYCLE NOT TOUCHED.');
    console.log('');
    console.log('  GST — NOT SET BY THIS SCRIPT, ON PURPOSE:');
    console.log('    computeBill ADDS gstRatePercent on top of the stored price, so turning');
    console.log('    on 5% here would bill the Rs 250 roll at Rs 262.50. Live stores split');
    console.log('    both ways (Benne Podi/Luscious/Jalaram add 5%; Open Bao/Misal Mantra/');
    console.log('    Bestie Toastie do not), so it is the owner\'s call, not a default.');
    console.log('    Leaving it unset means the guest pays exactly the card price.');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('==================================');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
