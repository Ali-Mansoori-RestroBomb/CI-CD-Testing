/**
 * Full onboarding for HIRA SANDWICH — a pure-veg sandwich & toast counter.
 * Owner: Sagar (+91 91376 31049).  (Address not on the menu card.)
 *
 *   node src/scripts/onboard-cafe-hira.js            # DRY RUN
 *   node src/scripts/onboard-cafe-hira.js --apply    # write to (production) DB
 *
 * Transcribed from the HIRA SANDWICH menu card (one image). Menu list, not
 * per-dish photos — category stock images added by a separate script.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';
import { slugify, ensureUniqueSlug } from '../utils/slug.js';
import { hashPassword, generateSecurePassword } from '../services/auth.service.js';
import { applySegmentTemplate } from '../config/plans.js';

const APPLY = process.argv.includes('--apply');
const PROD_PWA_BASE = 'https://app.restrobomb.com';

const OWNER = { name: 'Sagar', email: 'hira.sandwich@restrobomb.com', phone: '+919137631049' };
const RESTAURANT = { name: 'Hira Sandwich', segment: 'cafe', planTemplateKey: 'cafe_starter', city: 'Mumbai' };

// [category, name, price]
const MENU = [
  ['Sandwich', 'Veg Sandwich', 50],
  ['Sandwich', 'Cheese Sandwich', 60],
  ['Sandwich', 'Mayonnaise Sandwich', 60],
  ['Sandwich', 'Cheese Mayonnaise Sandwich', 80],

  ['Masala Toast', 'Masala Toast', 50],
  ['Masala Toast', 'Cheese Masala', 80],
  ['Masala Toast', 'Mayonnaise Masala Toast', 70],
  ['Masala Toast', 'Cheese Mayonnaise Masala', 90],
  ['Masala Toast', 'Schezwan Masala', 60],
  ['Masala Toast', 'Schezwan Cheese Masala', 90],
  ['Masala Toast', 'Paneer Masala', 80],
  ['Masala Toast', 'Paneer Cheese Masala', 100],
  ['Masala Toast', 'Cheese Chilli', 80],
  ['Masala Toast', 'Paneer Cheese Chilli', 100],
  ['Masala Toast', 'Mayonnaise Paneer Masala', 90],
  ['Masala Toast', 'Vegetable Toast', 50],
  ['Masala Toast', 'Vegetable Cheese Toast', 80],
  ['Masala Toast', 'Mayonnaise Vegetable Toast', 70],

  ['Butter Toast', 'Bread Butter Toast', 40],
  ['Butter Toast', 'Cheese Butter Toast', 60],
  ['Butter Toast', 'Aloo Butter Toast', 40],
  ['Butter Toast', 'Cheese Aloo Butter Toast', 60],
  ['Butter Toast', 'Jam Butter Toast', 60],
  ['Butter Toast', 'Cheese Jam Butter Toast', 70],

  ['Grilled Sandwich', 'Without Cheese Grill', 130],
  ['Grilled Sandwich', 'Cheese Grill', 150],
  ['Grilled Sandwich', 'Masala Cheese Grill', 170],
  ['Grilled Sandwich', 'Mayonnaise Cheese Grill', 180],
  ['Grilled Sandwich', 'Schezwan Cheese Grill', 170],
  ['Grilled Sandwich', 'Paneer Cheese Grill', 200],
  ['Grilled Sandwich', 'Cheese Chilli Grill', 170],
  ['Grilled Sandwich', 'Paneer Cheese Chilli Grill', 200],
  ['Grilled Sandwich', 'Pasta Cheese Grill', 200],

  ['Slice', 'Butter Bread', 30],
  ['Slice', 'Cheese Butter Slice', 50],
  ['Slice', 'Jam Butter Slice', 40],
  ['Slice', 'Jam Cheese Bread Butter', 60],
  ['Slice', 'Aloo Butter Slice', 40],
  ['Slice', 'Cheese Aloo Slice', 60],
];

const spiceFor = (n) => /schezwan|chilli/i.test(n) ? 'medium' : 'none';

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\n🥪 Hira Sandwich onboarding  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}\n`);

  console.log('━━ 1. Restaurant + owner ━━');
  let restaurant = await Restaurant.findOne({ 'owner.email': OWNER.email });
  let plainPassword = null;
  if (restaurant) { console.log(`  SKIP  exists: ${restaurant.name} (${restaurant._id})`); }
  else {
    const template = applySegmentTemplate(RESTAURANT.planTemplateKey);
    plainPassword = generateSecurePassword();
    const slug = await ensureUniqueSlug(slugify(RESTAURANT.name) || 'restaurant');
    const plan = { tier: template.tier, billingInterval: 'monthly', isActive: true,
      featureOverrides: template.featureOverrides || {}, customLabel: 'Cafe Starter (demo)',
      trialEndsAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000) };
    if (APPLY) {
      const passwordHash = await hashPassword(plainPassword);
      restaurant = await Restaurant.create({ name: RESTAURANT.name, slug,
        owner: { name: OWNER.name, email: OWNER.email, phone: OWNER.phone, passwordHash },
        city: RESTAURANT.city, segment: RESTAURANT.segment,
        settings: { takeawayEnabled: true, cafeMode: true }, plan });
      console.log(`  ADD   ${restaurant.name} (${restaurant._id}) slug=${slug}`);
    } else console.log(`  ADD   Hira Sandwich  slug=${slug}  owner ${OWNER.name} <${OWNER.email}> ${OWNER.phone}`);
  }
  const rid = restaurant?._id;

  console.log('\n━━ 2. Menu items ━━');
  let added = 0, skipped = 0; const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const [category, name, price] = MENU[i];
    byCat[category] = (byCat[category] || 0) + 1;
    const exists = rid ? await MenuItem.findOne({ restaurantId: rid, name }).lean() : null;
    if (exists) { skipped++; continue; }
    if (APPLY) await MenuItem.create({ restaurantId: rid, category, name, price, isVeg: true,
      spiceLevel: spiceFor(name), isAvailable: true, sortOrder: i, courseOrder: 5 });
    added++;
  }
  for (const [c, n] of Object.entries(byCat)) console.log(`  ${c.padEnd(18)} ${n} items`);
  console.log(`  → ${added} ${APPLY ? 'created' : 'to add'} / ${skipped} existing / ${MENU.length} total`);

  console.log('\n━━ 3. Counter table ━━');
  let counter = rid ? await Table.findOne({ restaurantId: rid, tableType: 'counter' }) : null;
  if (counter) console.log(`  SKIP  exists (token=${counter.qrToken})`);
  else if (APPLY) {
    const { generateTableToken } = await import('../services/qr.service.js');
    counter = await Table.create({ restaurantId: rid, tableNumber: 0, label: 'Counter', tableType: 'counter',
      qrToken: generateTableToken(), isActive: true, orderingEnabled: true, capacity: 1 });
    console.log(`  ADD   Counter (token=${counter.qrToken})`);
  } else console.log('  ADD   Counter Pickup table (+ QR token)');

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  if (APPLY) {
    console.log('✓ DONE');
    console.log(`  Owner email   : ${OWNER.email}`);
    console.log(`  Owner password: ${plainPassword || '(unchanged — existed)'}`);
    console.log(`  Restaurant ID : ${rid}`);
    console.log(`  Customer menu : ${counter ? `${PROD_PWA_BASE}/r/${rid}/counter/${counter.qrToken}` : '(no counter)'}`);
  } else {
    console.log('FLAGS:');
    console.log('  • "Cheese Sandwich" price was smudged on the card — used ₹60 (confirm).');
    console.log('  • No address on the card; no owner email given → provisioned hira.sandwich@restrobomb.com.');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
