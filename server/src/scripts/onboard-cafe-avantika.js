/**
 * AVANTIKA CHENNAI CAFE setup — restaurant already created via superadmin
 * (owner avantikachennaicafe5@gmail.com). Pure-veg South Indian cafe — benne
 * dosa, idli, uttappa, rawa dosa, pav bhaji. Slug: avantikachennaicafe.
 *
 * Does (idempotent — safe to re-run; existing items are UPDATED in place):
 *   1. Set owner password -> avantika@2026
 *   2. Activate the store + grant ALL 55 plan features (the same set every
 *      other live store runs) + the 5 flags that are standard across them.
 *      *** BILLING CYCLE IS NOT TOUCHED *** — tier, customLabel,
 *      customMonthlyPrice, billingInterval, trialEndsAt and
 *      currentPeriodEndsAt are all left exactly as they are.
 *   3. Import the menu from onboard-cafe-avantika.menu.json
 *      (57 items / 11 categories), all veg.
 *   4. Attach a Ghee / Butter add-on to the five pav bhaji dishes — the card
 *      heads that section "Pav Bhaji (Ghee/Butter)". Left OPTIONAL, not
 *      required: the card is ambiguous about whether that is a guest choice or
 *      just a description of how it is cooked, and an optional group cannot
 *      block a punch if it turns out to be the latter.
 *
 *      NO blanket Jain add-on here — unlike The Asian Point, this card carries
 *      no "available in Jain" line and instead prices Jain Pav Bhaji as its own
 *      row, so Jain is already a menu item rather than a modifier.
 *   5. Create 4 dine-in tables + 1 counter
 *
 * GST IS DELIBERATELY LEFT ALONE — see the note at the bottom of the dry run.
 *
 *   node src/scripts/onboard-cafe-avantika.js            # DRY RUN
 *   node src/scripts/onboard-cafe-avantika.js --apply    # write to (production) DB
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

const RID = '6a8ec88e8ffa38108ff232d0';
const NEW_PASSWORD = 'avantika@2026';
const PROD_PWA_BASE = 'https://avantikachennaicafe.restrobomb.com';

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
const gGheeButter = () => ({
  id: 'ghee-butter', name: 'Ghee / Butter', required: false, min: 0, max: 1,
  options: [
    { id: 'gb-ghee', label: 'Ghee', priceAdjust: 0 },
    { id: 'gb-butter', label: 'Butter', priceAdjust: 0 },
  ],
});

async function run() {
  const MENU = JSON.parse(readFileSync(join(__dirname, 'onboard-cafe-avantika.menu.json'), 'utf8'));
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  const restaurant = await Restaurant.findById(RID);
  if (!restaurant) { console.error(`Restaurant ${RID} not found.`); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\nAVANTIKA CHENNAI CAFE setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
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
  console.log('\n--- 3-4. Menu items + add-ons ---');
  let created = 0, updated = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const it = MENU[i];
    const c = (byCat[it.category] ||= { n: 0, gb: 0 });
    c.n++;
    if (it.gheeButter) c.gb++;

    const modifierGroups = it.gheeButter ? [gGheeButter()] : [];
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
    console.log(`  ${cat.padEnd(22)} ${String(v.n).padStart(3)} items   ${v.gb ? `${v.gb} w/ghee-butter` : ''}`);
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
    console.log('  • Pure veg — every item isVeg=true. No Jain modifier: this card prices');
    console.log('    Jain Pav Bhaji as its own row instead.');
    console.log('  • "Idli (Morning Only)" is kept as the CATEGORY NAME — there is no');
    console.log('    time-of-day availability field, so the restriction lives where staff');
    console.log('    and guests can actually see it.');
    console.log('  • "Mickey Mouse Dosa" Rs 99 sits in an unlabelled box on the card;');
    console.log('    filed under "Kids". Move it if the owner means something else.');
    console.log('  • Names are VERBATIM from the card, typos included: "Benna Podi Masala');
    console.log('    Dosa" (Benne) and "Avantika Special Uttapa" (Uttappa).');
    console.log('  • Plan: isActive + all 55 features. BILLING CYCLE NOT TOUCHED.');
    console.log('');
    console.log('  GST — NOT SET BY THIS SCRIPT, ON PURPOSE:');
    console.log('    computeBill ADDS gstRatePercent on top of the stored price, so turning');
    console.log('    on 5% here would bill the Rs 199 Jini Dosa at Rs 208.95. Live stores');
    console.log('    split both ways, so it is the owner\'s call, not a default. Leaving it');
    console.log('    unset means the guest pays exactly the card price.');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('==================================');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
