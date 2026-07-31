/**
 * Full onboarding for SUTO Coffee — a pure-veg cafe.
 * Shop No. 7, ICON Heights, Boraspada Rd (next to Maxus Cakes), Panchsheel Garden,
 * Mahavir Nagar, Kandivali (W), Mumbai 400067. Owner: Nirav (+91 98210 40688).
 *
 * Creates (idempotent — safe to re-run):
 *   1. Restaurant + owner login (segment=cafe, cafe_starter plan, active)
 *   2. Menu items with Regular/Jain price variants + add-on / topping modifier groups
 *   3. A counter table + QR token
 *
 *   node src/scripts/onboard-cafe-suto.js            # DRY RUN
 *   node src/scripts/onboard-cafe-suto.js --apply    # write to (production) DB
 *
 * Transcribed from the SUTO Coffee food menu card (one image). The card is a menu
 * list, not per-dish photos — category stock images are added by a separate script.
 * The coffee/beverages side of the menu was not in the image (food card only).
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

const OWNER = { name: 'Nirav', email: 'suto.kandivali@restrobomb.com', phone: '+919821040688' };
const RESTAURANT = {
  name: 'SUTO Coffee', segment: 'cafe', planTemplateKey: 'cafe_starter', city: 'Mumbai',
  address: 'Shop No. 7, ICON Heights, Boraspada Rd, next to Maxus Cakes, Panchsheel Garden, Mahavir Nagar, Kandivali West, 400067',
};

// ── Modifier groups (add-ons / dips / toppings) ──
const mod = (name, opts, { required = false, min = 0, max = 1 } = {}) => ({
  id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
  name, required, min, max,
  options: opts.map((o) => ({ id: o.label.toLowerCase().replace(/[^a-z0-9]+/g, '-'), label: o.label, priceAdjust: o.p })),
});
const ADDON_CHEESE = mod('Add On', [{ label: 'Cheese Slice', p: 30 }]);
const ADDON_SANDWICH = mod('Add On', [{ label: 'Cheese Slice', p: 30 }, { label: 'Chilli Chutney Dip', p: 30 }], { max: 2 });
const ADDON_DIPS = mod('Add On', [{ label: 'Cheese Dip', p: 30 }, { label: 'Cheesy Jalapeno Dip', p: 30 }], { max: 2 });
const TOPPINGS_PASTA = mod('Extra Toppings', [
  { label: 'Zucchini', p: 10 }, { label: 'Baby Corn', p: 10 }, { label: 'Broccoli', p: 10 },
  { label: 'Red & Yellow Bell Pepper', p: 10 }, { label: 'Mushroom', p: 10 }], { max: 5 });
const TOPPINGS_PIZZA = mod('Extra Toppings', [
  { label: 'Baby Corn', p: 10 }, { label: 'Broccoli', p: 10 },
  { label: 'Red & Yellow Bell Pepper', p: 10 }, { label: 'Mushroom', p: 10 }], { max: 4 });

// ── Menu ── rj = [regular, jain] (null = NA). single number = one price.
const NA = null;
const MENU = [
  // BURGER
  ['Burger', 'Tikki Burger', [100, NA], ADDON_CHEESE],
  ['Burger', 'Veggie Delight Burger', [120, 130], ADDON_CHEESE],
  ['Burger', 'Veggie Cheese Burger', [150, 160], ADDON_CHEESE],
  ['Burger', 'Mexicana Burger', [150, 160], ADDON_CHEESE],
  ['Burger', 'Cheesy Burger', [NA, 165], ADDON_CHEESE],
  ['Burger', 'Suto Special Burger', [170, 190], ADDON_CHEESE],
  // BAO
  ['Bao', 'Crispy Veg Patty Bao', [120, 130]],
  ['Bao', 'Schezwan Paneer Bao', [150, NA]],
  ['Bao', 'Paneer Chilly Bao', [160, 160]],
  // SANDWICH
  ['Sandwich', 'Masala Toast Sandwich', [110, 120], ADDON_SANDWICH],
  ['Sandwich', 'Cheese Corn Sandwich', [120, 120], ADDON_SANDWICH],
  ['Sandwich', 'Mexican Sandwich', [120, 125], ADDON_SANDWICH],
  ['Sandwich', 'Veg Grilled Sandwich', [130, 135], ADDON_SANDWICH],
  ['Sandwich', 'Veg Cheese Grilled Sandwich', [155, 160], ADDON_SANDWICH],
  ['Sandwich', 'Paneer Tikka Sandwich', [160, 165], ADDON_SANDWICH],
  // MAGGI
  ['Maggi', 'Double Masala Maggi', [85, 95]],
  ['Maggi', 'Schezwan Maggi', [95, 105]],
  ['Maggi', 'Cheese Butter Maggi', [115, 115]],
  ['Maggi', 'Veg Maggi', [115, 120]],
  ['Maggi', 'Tandoori Maggi', [135, NA]],
  ['Maggi', 'Italian Maggi', [140, NA]],
  ['Maggi', 'Cheese and Corn Maggi', [145, 145]],
  ['Maggi', 'Paneer Tandoori Maggi', [155, NA]],
  // FRIES
  ['Fries', 'Salted French Fries', [115, 130], ADDON_DIPS],
  ['Fries', 'Peri Peri French Fries', [130, 140], ADDON_DIPS],
  ['Fries', 'Tandoori French Fries', [140, NA], ADDON_DIPS],
  ['Fries', 'Mexican Cheese Fries', [155, 165], ADDON_DIPS],
  ['Fries', 'Honey Chilli Fries', [180, 190], ADDON_DIPS],
  // SAUCEY FRIES
  ['Saucey Fries', 'Jalapeno Creme Fries', [225, 250]],
  ['Saucey Fries', 'Mad Mexico Fries', [225, 250]],
  ['Saucey Fries', 'Milky Melt Fries', [225, 250]],
  ['Saucey Fries', 'Dragon Drip Fries', [225, NA]],
  ['Saucey Fries', 'Honey Must Fries', [230, 250]],
  ['Saucey Fries', 'Chipotahh Fries', [240, NA]],
  // NACHOS
  ['Nachos', 'Mexican Nachos', [180, 180], ADDON_DIPS],
  ['Nachos', 'Cheese Nachos', [180, 180], ADDON_DIPS],
  // WRAP & ROLLS
  ['Wrap & Rolls', 'Cheese Tikki Wrap', [150, 170]],
  ['Wrap & Rolls', 'Mexican Wrap', [160, 170]],
  ['Wrap & Rolls', 'Paneer Wrap', [175, 180]],
  ['Wrap & Rolls', 'Chilly Paneer Wrap', [190, 195]],
  ['Wrap & Rolls', 'Suto Special Wrap', [200, 210]],
  // GARLIC BREAD
  ['Garlic Bread', 'Garlic Bread', 90],
  ['Garlic Bread', 'Cheese Garlic Bread', 120],
  ['Garlic Bread', 'Loaded Garlic Bread', 140],
  ['Garlic Bread', 'Chilli Cheese Garlic Bread', 150],
  // JAIN CHEESE BREAD (whole section is Jain)
  ['Jain Cheese Bread', 'Cheese Bread', 120, null, true],
  ['Jain Cheese Bread', 'Loaded Bread', 140, null, true],
  ['Jain Cheese Bread', 'Chilli Cheese Bread', 150, null, true],
  // PASTA (Reg/Jain same price)
  ['Pasta', 'Red Sauce Pasta', 180, TOPPINGS_PASTA],
  ['Pasta', 'White Sauce Pasta', 200, TOPPINGS_PASTA],
  ['Pasta', 'Pink Sauce Pasta', 210, TOPPINGS_PASTA],
  ['Pasta', 'Peri Peri Pasta', 210, TOPPINGS_PASTA],
  ['Pasta', 'Cheese Red Sauce Pasta', 200, TOPPINGS_PASTA],
  ['Pasta', 'Cheese White Sauce Pasta', 225, TOPPINGS_PASTA],
  ['Pasta', 'Cheese Pink Sauce Pasta', 235, TOPPINGS_PASTA],
  ['Pasta', 'Cheese Peri Peri Pasta', 235, TOPPINGS_PASTA],
  // PIZZA
  ['Pizza', 'Pizza Margherita', [150, 150], TOPPINGS_PIZZA],
  ['Pizza', 'Cheese Corn Pizza', [175, 175], TOPPINGS_PIZZA],
  ['Pizza', 'Simply Veg Pizza', [200, 200], TOPPINGS_PIZZA],
  ['Pizza', 'Mexican Pizza', [215, 215], TOPPINGS_PIZZA],
  ['Pizza', 'Paneer Pizza', [225, 225], TOPPINGS_PIZZA],
  ['Pizza', 'Tandoori Paneer Pizza', [225, NA], TOPPINGS_PIZZA],
  ['Pizza', 'Exotic Pizza', [250, 250], TOPPINGS_PIZZA],
  // BROWNIE
  ['Brownie', 'Brownie', 120],
  ['Brownie', 'Brownie with Ice Cream', 160],
];

function spiceFor(name) {
  if (/chipotahh|dragon|mad mexico/i.test(name)) return 'hot';
  if (/peri peri|schezwan|chilli|chilly|tandoori|mexican|jalapeno|honey chilli/i.test(name)) return 'medium';
  return 'none';
}

function buildVariants(rj) {
  // rj is [reg, jain] or a single number
  if (typeof rj === 'number') return { price: rj, variants: null };
  const [reg, jain] = rj;
  const v = [];
  if (reg != null) v.push({ key: 'regular', label: 'Regular', price: reg });
  if (jain != null) v.push({ key: 'jain', label: 'Jain', price: jain });
  const base = reg != null ? reg : jain;
  // only one option available → no variant needed
  if (v.length <= 1) return { price: base, variants: null };
  return { price: base, variants: v };
}

async function run() {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(uri);

  console.log(`\n☕ SUTO Coffee onboarding  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}\n`);

  // 1. Restaurant + owner
  console.log('━━ 1. Restaurant + owner ━━');
  let restaurant = await Restaurant.findOne({ 'owner.email': OWNER.email });
  let plainPassword = null;
  if (restaurant) {
    console.log(`  SKIP  exists: ${restaurant.name} (${restaurant._id})`);
  } else {
    const template = applySegmentTemplate(RESTAURANT.planTemplateKey);
    plainPassword = generateSecurePassword();
    const slug = await ensureUniqueSlug(slugify(RESTAURANT.name) || 'restaurant');
    const plan = { tier: template.tier, billingInterval: 'monthly', isActive: true,
      featureOverrides: template.featureOverrides || {}, customLabel: 'Cafe Starter (demo)',
      trialEndsAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000) };
    if (APPLY) {
      const passwordHash = await hashPassword(plainPassword);
      restaurant = await Restaurant.create({
        name: RESTAURANT.name, slug,
        owner: { name: OWNER.name, email: OWNER.email, phone: OWNER.phone, passwordHash },
        city: RESTAURANT.city, address: RESTAURANT.address, segment: RESTAURANT.segment,
        settings: { takeawayEnabled: true, cafeMode: true, deliveryEnabled: true }, plan });
      console.log(`  ADD   ${restaurant.name} (${restaurant._id}) slug=${slug}`);
    } else {
      console.log(`  ADD   SUTO Coffee  slug=${slug}  owner ${OWNER.name} <${OWNER.email}> ${OWNER.phone}`);
    }
  }
  const rid = restaurant?._id;

  // 2. Menu
  console.log('\n━━ 2. Menu items ━━');
  let added = 0, skipped = 0;
  const byCat = {};
  for (let i = 0; i < MENU.length; i++) {
    const [category, name, rj, modifier, isJain] = MENU[i];
    byCat[category] = (byCat[category] || 0) + 1;
    const exists = rid ? await MenuItem.findOne({ restaurantId: rid, name }).lean() : null;
    if (exists) { skipped++; continue; }
    const { price, variants } = buildVariants(rj);
    const payload = {
      restaurantId: rid, category, name, price, isVeg: true, isJain: !!isJain,
      spiceLevel: spiceFor(name), isAvailable: true, sortOrder: i, courseOrder: 5,
      ...(variants ? { priceVariants: variants, variantType: 'custom' } : {}),
      ...(modifier ? { modifierGroups: [modifier] } : {}),
    };
    if (APPLY) await MenuItem.create(payload);
    added++;
  }
  for (const [cat, n] of Object.entries(byCat)) console.log(`  ${cat.padEnd(20)} ${n} items`);
  console.log(`  → ${added} ${APPLY ? 'created' : 'to add'} / ${skipped} existing / ${MENU.length} total`);

  // 3. Counter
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
    const menuUrl = counter ? `${PROD_PWA_BASE}/r/${rid}/counter/${counter.qrToken}` : '(no counter)';
    console.log('✓ DONE');
    console.log(`  Owner email   : ${OWNER.email}`);
    console.log(`  Owner password: ${plainPassword || '(unchanged — existed)'}`);
    console.log(`  Restaurant ID : ${rid}`);
    console.log(`  Customer menu : ${menuUrl}`);
  } else {
    console.log('FLAGS:');
    console.log('  • Reg/Jain columns → Regular/Jain price variants; NA columns dropped.');
    console.log('  • Coffee/beverage menu not in the image (food card only) — not added.');
    console.log('  • No owner email given → provisioned suto.kandivali@restrobomb.com.');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
