/**
 * Create the "Jalaram Sweet Shop" outlet — a second, independent tenant.
 *
 * Mirrors exactly what superadmin.controller.js:createRestaurant would build, so
 * the store is indistinguishable from one made through the dashboard:
 *   segment        cafe
 *   serviceModel   deriveServiceModel('cafe') → table_service (cafe is NOT
 *                  counter_token; only qsr and cloud_kitchen are)
 *   flags          spotMapOrdering: true — the controller sets this for cafe/qsr,
 *                  so Fast POS renders the spot map rather than the legacy grid
 *   plan           custom "Demo Plan", active, with the SAME 10 featureOverrides
 *                  Jalaram Kathiyawadi carries. No trial, no billing dates —
 *                  a trialEndsAt would silently cap the store at 2 tables
 *                  (getTableLimit checks the trial before the tier).
 *
 * NOT a branch of Jalaram Kathiyawadi. That outlet has no groupId, so there is no
 * chain to join; this is a separate store with its own owner login, menu and
 * billing. Say so if it should instead become a branch — that is a different job.
 *
 * The password is GENERATED at run time by the platform's own
 * generateSecurePassword and printed once. Nothing is hardcoded here: a password
 * in source is a password in git forever, which is what the JK captain series
 * taught us.
 *
 * Refuses to run twice — a duplicate slug or owner email would throw on the
 * unique index halfway through and leave a half-made tenant.
 *
 *   node src/scripts/create-jalaram-sweet-shop.js            # DRY RUN
 *   node src/scripts/create-jalaram-sweet-shop.js --apply    # create on production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import { hashPassword, generateSecurePassword } from '../services/auth.service.js';
import { deriveServiceModel } from '../utils/serviceModel.js';

const APPLY = process.argv.includes('--apply');

const NAME = 'Jalaram Sweet Shop';
/** Customer-facing: this becomes <slug>.restrobomb.com in every table QR. */
const SLUG = 'jalaram-sweet';
const OWNER_EMAIL = 'jssdemo@restrobomb.com';
const OWNER_NAME = 'Jalaram Sweet Shop';
const OWNER_PHONE = '1234567890';
const SEGMENT = 'cafe';
const CITY = 'Chikhli';

/** The sibling whose plan this copies — read live so the two cannot drift. */
const SIBLING_RID = '6a01ac8535155700d6263123';

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m\n' : '\x1b[33mdry run — nothing will be written\x1b[0m\n');

  // Both are unique indexes; colliding mid-create leaves a broken tenant.
  const bySlug = await Restaurant.findOne({ slug: SLUG }, { name: 1 }).lean();
  const byEmail = await Restaurant.findOne({ 'owner.email': OWNER_EMAIL }, { name: 1 }).lean();
  if (bySlug) throw new Error(`slug "${SLUG}" already belongs to "${bySlug.name?.trim()}" — refusing.`);
  if (byEmail) throw new Error(`owner email ${OWNER_EMAIL} already belongs to "${byEmail.name?.trim()}" — refusing.`);

  const sibling = await Restaurant.findById(SIBLING_RID).lean();
  if (!sibling) throw new Error(`sibling ${SIBLING_RID} not found — cannot copy its plan.`);
  const overrides = Object.fromEntries(
    Object.entries(sibling.plan?.featureOverrides || {}).filter(([, v]) => v === true),
  );
  if (!Object.keys(overrides).length) throw new Error('sibling has no featureOverrides to copy — refusing.');

  const plan = {
    tier: 'custom',
    billingInterval: 'monthly',
    isActive: true,
    customLabel: 'Demo Plan',
    featureOverrides: overrides,
    // Deliberately no trialEndsAt: getTableLimit() consults the trial BEFORE the
    // tier, so setting one would pin this store to 2 tables.
  };

  console.log(`copying plan from: ${sibling.name.trim()}`);
  console.log(`  tier   : ${plan.tier} "${plan.customLabel}" · active=${plan.isActive}`);
  console.log(`  features (${Object.keys(overrides).length}): ${Object.keys(overrides).join(', ')}\n`);

  const serviceModel = deriveServiceModel(SEGMENT);
  const password = generateSecurePassword(14);

  console.log('━━ new outlet ━━');
  console.log(`  name        : ${NAME}`);
  console.log(`  slug        : ${SLUG}      → https://${SLUG}.restrobomb.com`);
  console.log(`  segment     : ${SEGMENT}`);
  console.log(`  city        : ${CITY}`);
  console.log(`  serviceModel: ${JSON.stringify(serviceModel)}`);
  console.log(`  flags       : { spotMapOrdering: true }`);
  console.log(`  owner email : ${OWNER_EMAIL}`);

  if (!APPLY) {
    console.log('\n--- DRY RUN. Nothing created, and no password generated for real.');
    console.log('    Re-run with --apply; the password prints once, then only its hash is stored.');
    await mongoose.disconnect();
    return;
  }

  const created = await Restaurant.create({
    name: NAME,
    slug: SLUG,
    owner: { name: OWNER_NAME, email: OWNER_EMAIL, phone: OWNER_PHONE, passwordHash: await hashPassword(password) },
    city: CITY,
    segment: SEGMENT,
    settings: { serviceModel },
    // Same rule the controller applies for cafe/qsr — Fast POS becomes the spot map.
    flags: { spotMapOrdering: true },
    plan,
  });

  console.log(`\n  created: ${created._id}`);
  console.log('\n\x1b[32m━━ LOGIN — shown ONCE, not recoverable ━━\x1b[0m');
  console.log(`  url      : https://app.restrobomb.com/login`);
  console.log(`  email    : ${OWNER_EMAIL}`);
  console.log(`  password : ${password}`);
  console.log('\n  Change it after first sign-in. Only the hash is stored, so this');
  console.log('  cannot be read back — a lost password means a reset, not a lookup.');
  console.log('\n  Next: add the menu, then spots. Table cap is 15 on the custom tier —');
  console.log('  raise it with set-table-limit.js if the shop needs more.');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
