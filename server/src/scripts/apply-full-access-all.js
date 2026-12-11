/**
 * Apply the COMPLETE feature set + activate for the pitch cafes:
 *   Zaatar, The Vindhya, 9 Teas, KEBABJI, K-Town.
 *
 * Builds the override from every key in PLAN_FEATURES.starter (the canonical set
 * getPlanFeatures honours) → all features ON, tables/orders unlimited. This picks up
 * newer keys (pnl, loyaltyProgram, whatsapp, offlineMode) that older per-store
 * hardcoded maps missed. Activates + never-expire. Leaves menu/slots/isTestStore alone.
 *
 *   node src/scripts/apply-full-access-all.js            # DRY RUN
 *   node src/scripts/apply-full-access-all.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import { PLAN_FEATURES, getPlanFeatures } from '../config/plans.js';

const APPLY = process.argv.includes('--apply');
const EMAILS = [
  'zaatar@restrobomb.com',
  'vindhya@restrobomb.com',
  '9teas@restrobomb.com',
  'kebabji@restrobomb.com',
  'ktown.kandivali@restrobomb.com',
];

const FULL = Object.fromEntries(
  Object.keys(PLAN_FEATURES.starter).map((k) =>
    (k === 'tableLimit' || k === 'orderLimit') ? [k, null] : [k, true]),
);
const FAR_FUTURE = new Date('2099-12-31T00:00:00.000Z');

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\n⚡ Apply full access + activate  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
  console.log(`   Full feature set = ${Object.keys(FULL).length} keys\n`);

  for (const email of EMAILS) {
    const r = await Restaurant.findOne({ 'owner.email': email });
    if (!r) { console.log(`  ✗ NOT FOUND: ${email}`); continue; }
    const before = getPlanFeatures(r.toObject());
    const offBefore = Object.entries(before).filter(([k, v]) => v === false).map(([k]) => k);
    if (APPLY) {
      await Restaurant.updateOne({ _id: r._id }, { $set: {
        'plan.tier': 'enterprise', 'plan.customLabel': 'Full Access (comp)', 'plan.isActive': true,
        'plan.featureOverrides': FULL, 'plan.currentPeriodEndsAt': FAR_FUTURE,
      } });
    }
    const wasActive = r.plan?.isActive;
    console.log(`  ${r.name.padEnd(14)} active ${wasActive ? 'yes' : 'NO→yes'} · off-before: ${offBefore.length ? offBefore.join(', ') : '(none)'}`);
  }

  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  else {
    console.log('\n✓ Applied. Verifying all → 0 features off:');
    for (const email of EMAILS) {
      const r = await Restaurant.findOne({ 'owner.email': email }).lean();
      if (!r) continue;
      const f = getPlanFeatures(r);
      const off = Object.entries(f).filter(([k, v]) => v === false).map(([k]) => k);
      console.log(`  ${r.name.padEnd(14)} active=${r.plan.isActive} · features off: ${off.length ? off.join(', ') : '(none — all on)'}`);
    }
  }
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
