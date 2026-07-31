/**
 * Full onboarding for K-Town — a pure-veg cafe in Mahavir Nagar, Kandivali West.
 * Owner: Ankit (+91 9321362216)
 *
 * Creates (idempotent — safe to re-run):
 *   1. Restaurant + owner login (segment=cafe, cafe_starter plan, active)
 *   2. Menu items (Momo / Premium Momo / Dim Sum / Hot Dog / Corn Dog)
 *   3. A counter table + QR token (cafe is counter-service)
 *
 * Usage from server/:
 *   node src/scripts/onboard-cafe-ktown.js            # DRY RUN — prints plan, writes nothing
 *   node src/scripts/onboard-cafe-ktown.js --apply    # writes to the (production) DB
 *
 * Transcribed from two physical menu cards (these are menu lists, not per-dish
 * photos — so no per-item images are attached). Struck-through card items
 * (Veggie Bhutani, Cheese Chilli) and the price-less "All In One Plate" dim-sum
 * are intentionally excluded; see FLAGS at the bottom of the dry-run output.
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

// ── Account details ──────────────────────────────────────
const OWNER = {
  name: 'Ankit',
  email: 'ktown.kandivali@restrobomb.com',
  phone: '+919321362216',
  // password auto-generated if not set here
};
const RESTAURANT = {
  name: 'K-Town',
  segment: 'cafe',
  planTemplateKey: 'cafe_starter',
  city: 'Mumbai',
  address: 'Mahavir Nagar, Kandivali West',
};

// ── Menu ─────────────────────────────────────────────────
// Momo prep styles = 4 price variants. Dim sum = 2 (Steam / Fried).
const MOMO_KEYS = [
  { key: 'steam', label: 'Steam' },
  { key: 'fried', label: 'Fried' },
  { key: 'kurkure', label: 'Kurkure' },
  { key: 'pan_fried', label: 'Pan Fried' },
];
const DIMSUM_KEYS = [
  { key: 'steam', label: 'Steam' },
  { key: 'fried', label: 'Fried' },
];

function variants(keys, prices) {
  return keys.map((k, i) => ({ key: k.key, label: k.label, price: prices[i] }));
}

const MENU = [
  // ── Momo (4 prep variants: Steam / Fried / Kurkure / Pan Fried) ──
  { category: 'Momo', name: 'Veggie Momo', spiceLevel: 'none', p: [120, 140, 160, 180] },
  { category: 'Momo', name: 'Veggie Peri Peri', spiceLevel: 'medium', p: [140, 160, 180, 200] },
  { category: 'Momo', name: 'Veggie Cheese', spiceLevel: 'none', p: [140, 160, 180, 200] },
  { category: 'Momo', name: 'Paneer Momo', spiceLevel: 'none', p: [130, 150, 170, 190] },
  { category: 'Momo', name: 'Paneer Tikka', spiceLevel: 'mild', p: [140, 160, 180, 200] },
  { category: 'Momo', name: 'Corn N Cheese', spiceLevel: 'none', p: [150, 170, 190, 210] },
  { category: 'Momo', name: 'All In One Plate', spiceLevel: 'none', p: [200, 220, 240, 260] },

  // ── Premium Momo (same 4 prep variants) ──
  { category: 'Premium Momo', name: 'Tokyo Yasai', spiceLevel: 'none', p: [160, 180, 200, 220] },
  { category: 'Premium Momo', name: 'Mushroom Premium Momo', spiceLevel: 'none', p: [180, 200, 220, 240] },

  // ── Dim Sum (2 variants: Steam / Fried) ──
  { category: 'Dim Sum', name: 'Gratin Broccoli', spiceLevel: 'none', p: [210, 280], dimsum: true,
    description: 'A creamy medley of cheese, corn and broccoli — crafted for a smooth bite.' },
  { category: 'Dim Sum', name: 'Wild Mushroom', spiceLevel: 'medium', p: [200, 270], dimsum: true,
    description: 'Wild mushrooms in butter, chilli paste and herbs — a fiery, umami-rich filling.' },
  { category: 'Dim Sum', name: 'Water Nut N Corn', spiceLevel: 'none', p: [190, 260], dimsum: true,
    description: 'Medley of basil, golden corn and water chestnut in a refined dim sum.' },
  { category: 'Dim Sum', name: 'Truffle Edamame', spiceLevel: 'none', p: [300, 400], dimsum: true,
    description: 'Edamame and truffle in a delicate, aromatic dim sum.' },
  { category: 'Dim Sum', name: 'Tuscan Green', spiceLevel: 'none', p: [210, 280], dimsum: true,
    description: 'Cheese meets smoky garlic and verdant spinach in a masterfully crafted dim sum.' },
  { category: 'Dim Sum', name: 'Spicy Thai', spiceLevel: 'medium', p: [200, 270], dimsum: true,
    description: 'Zucchini, celery, baby corn and bell peppers poised with Thai curry paste.' },
  { category: 'Dim Sum', name: 'Crystal Veggie', spiceLevel: 'none', p: [190, 260], dimsum: true,
    description: 'Medley of zucchini, baby corn and carrot with hints of celery.' },

  // ── Hot Dog (single price, available in Jain) ──
  { category: 'Hot Dog', name: 'Cheese Blast', price: 140, isJain: true, spiceLevel: 'none',
    description: 'Cheddar cheese, sausage, lettuce, onion, corn, jalapeno, in-house sauces.' },
  { category: 'Hot Dog', name: 'Boom Blast', price: 140, isJain: true, spiceLevel: 'medium',
    description: 'Garlic chilli sauce, peri peri, sausage, lettuce, onion, corn, jalapeno, in-house sauces.' },
  { category: 'Hot Dog', name: 'Cheese Boom Blast', price: 170, isJain: true, spiceLevel: 'medium',
    description: 'Cheddar cheese, garlic chilli sauce, peri peri, sausage, lettuce, onion, corn, jalapeno, in-house sauces.' },

  // ── Corn Dog (single price, available in Jain) ──
  { category: 'Corn Dog', name: 'Hatke-Jatke', price: 200, isJain: true, spiceLevel: 'mild',
    description: 'Mozzarella, cheddar cheese, mild spicy sauce, peri peri, in-house sauces.' },
  { category: 'Corn Dog', name: 'Hot Ramen Dog', price: 220, isJain: true, spiceLevel: 'medium',
    description: 'Mozzarella, cheddar cheese, ramen wrapped on a corn dog, in-house sauce.' },
  { category: 'Corn Dog', name: 'Potato Pull-Dog', price: 230, isJain: true, spiceLevel: 'none',
    description: 'Chopped potato wrapped on a corn dog, mozzarella, cheddar cheese, in-house sauces.' },
  { category: 'Corn Dog', name: "Flamin' Hot-Cheetos Dog", price: 240, isJain: true, spiceLevel: 'hot',
    description: "Flamin' hot puff wrapped on a corn dog, in-house sauce." },
];

const FLAGS = [
  'Excluded "Veggie Bhutani" (150/170/190/210) — appears struck through on the card.',
  'Excluded "Cheese Chilli" (160/180/200/220) — appears struck through on the card.',
  'Excluded the Dim Sum "All In One Plate" — no price legible on the card ("Truffle Edamame not included").',
  'One Premium Momo name was partly hidden by the mascot graphic — saved as "Mushroom Premium Momo"; confirm exact name.',
  'No owner email was provided — provisioned ktown.kandivali@restrobomb.com as the login. Change if needed.',
];

// ── Runner ───────────────────────────────────────────────
async function run() {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required in server/.env'); process.exit(1); }
  await mongoose.connect(uri);

  console.log(`\n🏪 K-Town onboarding  ${APPLY ? '\x1b[31m[APPLY — WRITING TO DB]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}\n`);

  // ── 1. Restaurant + owner ──
  console.log('━━ 1. Restaurant + owner ━━');
  let restaurant = await Restaurant.findOne({ 'owner.email': OWNER.email });
  let plainPassword = null;
  if (restaurant) {
    console.log(`  SKIP  Restaurant exists: ${restaurant.name} (${restaurant._id}) — reusing it`);
  } else {
    const template = applySegmentTemplate(RESTAURANT.planTemplateKey);
    if (!template) { console.error('  Unknown plan template'); process.exit(1); }
    plainPassword = OWNER.password && OWNER.password.trim() ? OWNER.password.trim() : generateSecurePassword();
    const slug = await ensureUniqueSlug(slugify(RESTAURANT.name) || 'restaurant');
    const plan = {
      tier: template.tier,
      billingInterval: 'monthly',
      isActive: true,
      featureOverrides: template.featureOverrides || {},
      customLabel: 'Cafe Starter (demo)',
      trialEndsAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    };
    if (APPLY) {
      const passwordHash = await hashPassword(plainPassword);
      restaurant = await Restaurant.create({
        name: RESTAURANT.name,
        slug,
        owner: { name: OWNER.name, email: OWNER.email, phone: OWNER.phone, passwordHash },
        city: RESTAURANT.city,
        address: RESTAURANT.address,
        segment: RESTAURANT.segment,
        settings: { takeawayEnabled: true, cafeMode: true },
        plan,
      });
      console.log(`  ADD   ${restaurant.name} (${restaurant._id})  slug=${slug}  tier=${plan.tier}`);
    } else {
      console.log(`  ADD   K-Town  slug=${slug}  tier=${template.tier}  features=cafe_starter (active)`);
      console.log(`        owner: ${OWNER.name} <${OWNER.email}> ${OWNER.phone}`);
    }
  }

  const rid = restaurant?._id;
  const slug = restaurant?.slug;

  // ── 2. Menu items ──
  console.log('\n━━ 2. Menu items ━━');
  let added = 0, skipped = 0;
  for (let i = 0; i < MENU.length; i++) {
    const item = MENU[i];
    const exists = rid ? await MenuItem.findOne({ restaurantId: rid, name: item.name }).lean() : null;
    if (exists) { console.log(`  SKIP  ${item.name}`); skipped++; continue; }

    const hasVariants = Array.isArray(item.p);
    const pv = hasVariants ? variants(item.dimsum ? DIMSUM_KEYS : MOMO_KEYS, item.p) : null;
    const basePrice = hasVariants ? item.p[0] : item.price;

    const payload = {
      restaurantId: rid,
      category: item.category,
      name: item.name,
      price: basePrice,
      isVeg: true,
      isJain: !!item.isJain,
      spiceLevel: item.spiceLevel || 'none',
      isAvailable: true,
      sortOrder: i,
      courseOrder: 5,
      ...(item.description ? { description: item.description } : {}),
      ...(pv ? { priceVariants: pv, variantType: 'custom' } : {}),
    };
    if (APPLY) await MenuItem.create(payload);
    const priceStr = hasVariants ? `${item.p.join('/')}` : `₹${item.price}`;
    console.log(`  ADD   [${item.category}] ${item.name} — ${priceStr}${item.isJain ? ' (Jain)' : ''}`);
    added++;
  }

  // ── 3. Counter table ──
  console.log('\n━━ 3. Counter table ━━');
  let counter = rid ? await Table.findOne({ restaurantId: rid, tableType: 'counter' }) : null;
  if (counter) {
    console.log(`  SKIP  Counter exists (token=${counter.qrToken})`);
  } else if (APPLY) {
    const { generateTableToken } = await import('../services/qr.service.js');
    counter = await Table.create({
      restaurantId: rid,
      tableNumber: 0,
      label: 'Counter',
      tableType: 'counter',
      qrToken: generateTableToken(),
      isActive: true,
      orderingEnabled: true,
      capacity: 1,
    });
    console.log(`  ADD   Counter (token=${counter.qrToken})`);
  } else {
    console.log('  ADD   Counter Pickup table (+ QR token)');
  }

  // ── Summary ──
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`Menu: ${added} to add / ${skipped} already present / ${MENU.length} total in script`);
  if (APPLY) {
    const menuUrl = counter
      ? `${PROD_PWA_BASE}/r/${rid}/counter/${counter.qrToken}`
      : '(counter table not created)';
    console.log('\n✓ DONE — pitch assets:');
    console.log(`  Dashboard login : ${PROD_PWA_BASE.replace('app.', 'app.')}/login  (use CLIENT_URL/login on prod)`);
    console.log(`  Owner email     : ${OWNER.email}`);
    console.log(`  Owner password  : ${plainPassword || '(unchanged — restaurant already existed)'}`);
    console.log(`  Restaurant ID   : ${rid}`);
    console.log(`  Slug            : ${slug}`);
    console.log(`  Customer menu   : ${menuUrl}`);
  } else {
    console.log('\nFLAGS (review before --apply):');
    FLAGS.forEach((f) => console.log(`  • ${f}`));
    console.log('\n--- DRY RUN. Nothing written. Re-run with --apply to commit.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
