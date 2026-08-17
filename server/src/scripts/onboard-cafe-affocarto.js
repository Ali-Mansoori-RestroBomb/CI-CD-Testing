/**
 * AFFOCARTO setup — restaurant already created via superadmin
 * (owner affocarto@restrobomb.com). "The Art of Italian Indulgence" — affogato
 * desserts served in eco-friendly coconut shells, each with a choice of
 * espresso shot or hot chocolate pour. Slug: affocarto.
 *
 * Does (idempotent — existing items UPDATED in place on re-run):
 *   1. Set owner password → affocarto@2026
 *   2. FULL SUITE access: enterprise + all feature overrides (never expires) +
 *      all 6 feature flags + takeaway / cafe mode + activate
 *   3. Menu from the printed card (5 affogatos). Each has a required "Choose
 *      your pour" modifier: Espresso Shot / Hot Chocolate Pour.
 *
 *   node src/scripts/onboard-cafe-affocarto.js            # DRY RUN
 *   node src/scripts/onboard-cafe-affocarto.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import { PLAN_FEATURES } from '../config/plans.js';
import { hashPassword } from '../services/auth.service.js';

const APPLY = process.argv.includes('--apply');

const FULL_ACCESS_OVERRIDES = Object.fromEntries(
  Object.keys(PLAN_FEATURES.starter).map((k) =>
    (k === 'tableLimit' || k === 'orderLimit') ? [k, null] : [k, true],
  ),
);
const ALL_FLAGS = {
  'flags.unifiedInventory': true, 'flags.unifiedInventoryPage': true,
  'flags.spotMapOrdering': true, 'flags.inventoryHome': true,
  'flags.pickupBoard': true, 'flags.dailyReportBankOut': true,
};
const FAR_FUTURE = new Date('2099-12-31T00:00:00.000Z');
const PROD_PWA_BASE = 'https://affocarto.restrobomb.com';
const RID = '6a68710949b858308011d7ce';
const NEW_PASSWORD = 'affocarto@2026';

// Required "Choose your pour" — espresso shot OR hot chocolate pour, no upcharge.
const gPour = () => ({ id: 'choose-pour', name: 'Choose Your Pour', required: true, min: 1, max: 1, options: [
  { id: 'pour-espresso', label: 'Espresso Shot', priceAdjust: 0 },
  { id: 'pour-hot-choc', label: 'Hot Chocolate Pour', priceAdjust: 0 },
]});

// { c: category, n: name, p: price, desc }
const MENU = [
  { c: 'Affogato', n: 'Coconut Affogato', p: 149, desc: 'Tender Coconut Gelato, served in an eco-friendly coconut shell with your choice of pour' },
  { c: 'Affogato', n: 'Classic Affogato', p: 159, desc: 'Madagascar Vanilla Gelato, served in an eco-friendly coconut shell with your choice of pour' },
  { c: 'Affogato', n: 'Belgium Affogato', p: 179, desc: 'Belgian Chocolate Gelato, served in an eco-friendly coconut shell with your choice of pour' },
  { c: 'Affogato', n: 'Tiramisu Affogato', p: 189, desc: 'Creamy Tiramisu Gelato, served in an eco-friendly coconut shell with your choice of pour' },
  { c: 'Affogato', n: 'Pistachio Affogato', p: 199, desc: 'Premium Sicilian Pistachio Gelato (Best Seller), served in an eco-friendly coconut shell with your choice of pour' },
];

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const restaurant = await Restaurant.findById(RID);
  if (!restaurant) { console.error(`Restaurant ${RID} not found.`); process.exit(1); }
  const rid = restaurant._id;

  console.log(`\n☕ AFFOCARTO setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
  console.log(`   ${restaurant.name.trim()} (${rid}) · slug=${restaurant.slug} · email=${restaurant.owner?.email} · plan=${restaurant.plan?.tier} · active=${restaurant.plan?.isActive}\n`);

  // 1 + 2. Password + full suite + activate
  console.log('━━ 1-2. Password + FULL SUITE + Activate ━━');
  if (APPLY) {
    const passwordHash = await hashPassword(NEW_PASSWORD);
    await Restaurant.updateOne({ _id: rid }, { $set: {
      'owner.passwordHash': passwordHash,
      'plan.tier': 'enterprise',
      'plan.customLabel': 'Full Access (comp)',
      'plan.isActive': true,
      'plan.featureOverrides': FULL_ACCESS_OVERRIDES,
      'plan.tableLimitOverride': null,
      'plan.currentPeriodEndsAt': FAR_FUTURE,
      'settings.takeawayEnabled': true,
      'settings.cafeMode': true,
      ...ALL_FLAGS,
    } });
    console.log(`  ✓ password → ${NEW_PASSWORD}`);
    console.log('  ✓ plan → enterprise "Full Access (comp)", isActive = true, never expires');
    console.log(`  ✓ featureOverrides = ALL ${Object.keys(FULL_ACCESS_OVERRIDES).length} features ON, unlimited`);
    console.log('  ✓ all 6 feature flags ON + takeaway + cafe mode');
  } else {
    console.log(`  WOULD set password → ${NEW_PASSWORD}`);
    console.log('  WOULD set plan enterprise "Full Access (comp)", never-expire + activate');
    console.log(`  WOULD enable ALL ${Object.keys(FULL_ACCESS_OVERRIDES).length} features + all 6 flags + takeaway/cafe`);
  }

  // 3. Menu (upsert by name + category)
  console.log('\n━━ 3. Menu items ━━');
  let created = 0, updated = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const it = MENU[i];
    byCat[it.c] = (byCat[it.c] || 0) + 1;
    const doc = {
      restaurantId: rid, category: it.c, name: it.n, price: it.p,
      modifierGroups: [gPour()],
      description: it.desc,
      isVeg: true, isAvailable: true, sortOrder: i, courseOrder: 5,
    };
    const exists = await MenuItem.findOne({ restaurantId: rid, name: it.n, category: it.c });
    if (exists) {
      if (APPLY) {
        await MenuItem.updateOne({ _id: exists._id }, { $set: {
          price: it.p, isVeg: true, sortOrder: i, courseOrder: 5,
          modifierGroups: [gPour()], description: it.desc,
        } });
      }
      updated++;
    } else {
      if (APPLY) await MenuItem.create(doc);
      created++;
    }
  }
  for (const [c, n] of Object.entries(byCat)) console.log(`  ${c.padEnd(28)} ${String(n).padStart(2)} items`);
  console.log(`  → ${created} ${APPLY ? 'created' : 'to create'} / ${updated} ${APPLY ? 'updated' : 'to update'} / ${MENU.length} total`);

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  if (APPLY) {
    console.log('✓ DONE');
    console.log(`  Login         : ${restaurant.owner?.email} / ${NEW_PASSWORD}`);
    console.log(`  Dashboard     : https://app.restrobomb.com/login`);
    console.log(`  Ordering link : ${PROD_PWA_BASE}`);
  } else {
    console.log('NOTES:');
    console.log('  • All affogatos veg (isVeg=true), each with required Espresso Shot / Hot Chocolate Pour choice.');
    console.log('  • FULL SUITE: enterprise + all features + all 6 flags, never expires.');
    console.log('  • No tables added (menu-only per request; add spots later if needed).');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
