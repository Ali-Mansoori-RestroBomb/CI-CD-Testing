/**
 * Provision the BINGSU MAN chain: two new Mira Road outlets (Jangid and
 * Cinemax) plus the chain group over them. Both carry the same 30-item card
 * menu read off the owner's five PDFs.
 *
 * NO EMAIL WAS SUPPLIED, so all three logins are generated on our own domain
 * and printed at the end. They are placeholders: hand them over, and swap in
 * the owner's real address when there is one. A RestaurantGroup needs an owner
 * of its own, so the chain gets a third login rather than borrowing an outlet's
 * — the same split used for the Benne Podi chain.
 *
 * PLAN IS COPIED FROM THE MOST RECENT ONBOARD (BRYÖ): custom tier, "Full
 * suite", 56 feature overrides. What is NOT copied is `trialEndsAt`: during an
 * active trial `getTableLimit` returns `trialTableLimit ?? 2` and the dashboard
 * refuses a third table. These outlets get `tableLimitOverride` instead, which
 * wins over both. `currentPeriodEndsAt` is left unset — `isSubscriptionActive`
 * only expires on THAT field, so these stores stay active until someone sets a
 * billing date deliberately. No billing date is invented here.
 *
 * GST IS LEFT UNSET, like BRYÖ and Sigri. computeBill ADDS the rate on top of
 * the stored price, so setting one would silently raise every card price; it is
 * a commercial decision for the owner, not a default.
 *
 *   node src/scripts/provision-bingsuman-chain.js            # DRY RUN
 *   node src/scripts/provision-bingsuman-chain.js --apply    # write to production
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import Restaurant from '../models/Restaurant.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';
import { hashPassword } from '../services/auth.service.js';

const APPLY = process.argv.includes('--apply');
const __dirname = dirname(fileURLToPath(import.meta.url));

const TEMPLATE_SLUG = 'bry';   // BRYÖ — most recent onboard, plan template only
// No phone was supplied and `owner.phone` is required. A plausible-looking
// number would be someone else's: WhatsApp e-bills and OTP would reach a
// stranger. This placeholder cannot dial anywhere — replace it with the
// owner's real number when there is one.
const PHONE = '0000000000';

const OUTLETS = [
  { name: 'Bingsu Man Jangid',  slug: 'bingsuman-jangid',
    ownerName: 'Bingsu Man Jangid',  email: 'bingsuman.jangid@restrobomb.com',
    password: 'bingsuman-jangid@2026',  area: 'Jangid Complex, Mira Road' },
  { name: 'Bingsu Man Cinemax', slug: 'bingsuman-cinemax',
    ownerName: 'Bingsu Man Cinemax', email: 'bingsuman.cinemax@restrobomb.com',
    password: 'bingsuman-cinemax@2026', area: 'Cinemax, Mira Road' },
];
const GROUP = {
  name: 'Bingsu Man', slug: 'bingsuman-group',
  ownerName: 'Bingsu Man Chain Admin', email: 'bingsuman.chain@restrobomb.com',
  password: 'bingsuman-chain@2026',
};
const CITY = 'Mira Road';
const STATE = 'Maharashtra';
const TABLE_LIMIT = 10;

/** The 5 flags every recent onboarding gets. */
const FLAGS = {
  spotMapOrdering: true, unifiedInventoryPage: true, inventoryHome: true,
  pickupBoard: true, dailyReportBankOut: true,
};

async function run() {
  const MENU = JSON.parse(readFileSync(join(__dirname, 'onboard-bingsuman.menu.json'), 'utf8'));
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\ndb: ${mongoose.connection.db.databaseName}`);
  console.log(APPLY ? '\x1b[31m*** APPLY ***\x1b[0m' : '\x1b[33mdry run — nothing will be written\x1b[0m');

  const tpl = await Restaurant.findOne({ slug: TEMPLATE_SLUG }).lean();
  if (!tpl) throw new Error(`plan template slug=${TEMPLATE_SLUG} not found`);
  const plan = { ...tpl.plan };
  delete plan.trialEndsAt;              // see header — trial caps tables at 2
  delete plan.currentPeriodEndsAt;      // no billing date invented here
  plan.isActive = true;
  plan.tableLimitOverride = TABLE_LIMIT;
  console.log(`\nplan template: ${tpl.name} · ${plan.tier} "${plan.customLabel}" · `
    + `${Object.keys(plan.featureOverrides || {}).length} features `
    + `(${Object.values(plan.featureOverrides || {}).filter(Boolean).length} on) · tableLimitOverride=${TABLE_LIMIT}`);
  console.log('  trialEndsAt / currentPeriodEndsAt deliberately NOT set — no billing date invented');

  // ---- guards: never clobber an existing tenant or group -------------------
  const checks = [[`group slug "${GROUP.slug}"`, await RestaurantGroup.countDocuments({ slug: GROUP.slug })],
                  [`group owner ${GROUP.email}`, await RestaurantGroup.countDocuments({ 'owner.email': GROUP.email })]];
  for (const o of OUTLETS) {
    checks.push([`restaurant slug "${o.slug}"`, await Restaurant.countDocuments({ slug: o.slug })]);
    checks.push([`restaurant owner ${o.email}`, await Restaurant.countDocuments({ 'owner.email': o.email })]);
  }
  for (const [what, n] of checks) {
    if (n) throw new Error(`${what} already exists — refusing to create a duplicate. Creation is not idempotent.`);
  }

  const { generateTableToken } = await import('../services/qr.service.js');
  const created = [];

  for (const o of OUTLETS) {
    console.log(`\n--- ${o.name} ---`);
    const doc = {
      name: o.name, slug: o.slug, segment: tpl.segment, plan,
      owner: { name: o.ownerName, email: o.email, phone: PHONE,
               passwordHash: APPLY ? await hashPassword(o.password) : 'dry-run' },
      address: o.area, city: CITY, state: STATE, gstin: '',
      isTestStore: false, isSuspended: false, lastInvoiceNumber: 0,
      flags: FLAGS,
      settings: {
        takeawayEnabled: true,
        printerType: 'none',              // no agent paired yet
        serviceModel: tpl.settings?.serviceModel,
        kot: { enabled: true },
      },
    };
    console.log(`  slug=${o.slug} · segment=${doc.segment} · ${o.area}`);
    console.log(`  login: ${o.email} / ${o.password}   (GENERATED — none was supplied)`);
    console.log(`  gst=unset · printerType=none · flags=${Object.keys(FLAGS).join(', ')}`);
    console.log(`  ordering link: https://${o.slug}.restrobomb.com`);

    let rid = null;
    if (APPLY) { const r = await Restaurant.create(doc); rid = r._id; console.log(`  \x1b[32mCREATED\x1b[0m ${rid}`); }

    // menu — identical catalogue at both outlets
    if (APPLY) {
      await MenuItem.insertMany(MENU.map((it) => ({
        restaurantId: rid, category: it.category, name: it.name, price: it.price,
        description: it.description, isVeg: true, isAvailable: true,
        sortOrder: it.sortOrder, courseOrder: it.course,
      })));
      console.log(`  \x1b[32mCREATED\x1b[0m ${MENU.length} menu items`);
    } else {
      console.log(`  WOULD create ${MENU.length} menu items`);
    }

    // tables — counter-first brand: one counter + 4 small tables
    const tables = [];
    for (const spec of [
      { tableNumber: 0, label: 'Counter', tableType: 'counter', capacity: 1, isAc: false },
      ...[1, 2, 3, 4].map((n) => ({ tableNumber: n, label: `Table ${n}`, tableType: 'dine_in', capacity: 4, isAc: false })),
    ]) {
      if (!APPLY) continue;
      tables.push(await Table.create({ restaurantId: rid, qrToken: generateTableToken(), isActive: true, orderingEnabled: true, ...spec }));
    }
    console.log(`  ${APPLY ? 'CREATED' : 'WOULD create'} 5 tables (Counter + Table 1-4)`);
    created.push({ ...o, rid, counter: tables.find((t) => t.tableType === 'counter') });
  }

  // ---- the chain ----------------------------------------------------------
  console.log('\n--- Chain group ---');
  console.log(`  "${GROUP.name}" slug=${GROUP.slug}`);
  console.log(`  chain login: ${GROUP.email} / ${GROUP.password}   (GENERATED)`);
  console.log(`  branches: ${OUTLETS.map((o) => o.name).join(' + ')}`);
  if (APPLY) {
    const ids = created.map((c) => c.rid);
    const group = await RestaurantGroup.create({
      name: GROUP.name, slug: GROUP.slug,
      owner: { name: GROUP.ownerName, email: GROUP.email, phone: PHONE, passwordHash: await hashPassword(GROUP.password) },
      branches: ids.map((id) => ({ restaurantId: id, access: 'full' })),
    });
    await Restaurant.updateMany({ _id: { $in: ids } }, { $set: { groupId: group._id } });
    console.log(`  \x1b[32mCREATED\x1b[0m group ${group._id}, groupId set on both outlets`);
  }

  console.log('\n==================================');
  if (APPLY) {
    console.log('DONE  — dashboard: https://app.restrobomb.com/login');
    for (const c of created) {
      console.log(`  ${c.name}`);
      console.log(`    login   : ${c.email} / ${c.password}`);
      console.log(`    rid     : ${c.rid}`);
      console.log(`    ordering: https://${c.slug}.restrobomb.com`);
      if (c.counter) console.log(`    counter : https://${c.slug}.restrobomb.com/r/${c.rid}/counter/${c.counter.qrToken}`);
    }
    console.log(`  Chain login: ${GROUP.email} / ${GROUP.password}`);
    console.log('\n  NEXT: node src/scripts/add-bingsuman-images.js --apply');
  } else {
    console.log('NOTES:');
    console.log('  • All three logins are GENERATED placeholders — no email was supplied.');
    console.log("  • owner.phone is the placeholder 0000000000 — none was supplied, and the");
    console.log('    field is required. Replace it before any WhatsApp e-bill goes out.');
    console.log('  • GST unset: card prices bill as-is. Setting a rate later ADDS on top.');
    console.log('  • Both outlets get the identical 30-item catalogue.');
    console.log('  • Photos are a separate step (add-bingsuman-images.js).');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('==================================');
  await mongoose.disconnect();
}
run().catch((e) => { console.error(`\n\x1b[31m${e.message}\x1b[0m`); process.exit(1); });
