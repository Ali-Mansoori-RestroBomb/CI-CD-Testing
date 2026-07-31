/**
 * 9 Teas Cafe (90's theme) — menu + setup. Account already created via superadmin
 * (owner 9teas@restrobomb.com, slug 9teas).
 *
 * AC and Non-AC have the SAME items, different prices → modelled as zone price
 * variants [{key:'non_ac'},{key:'ac'}] (variantType 'zone'); the PWA auto-prices
 * by the table's isAc zone. Pizzas have 6"/8"/10" sizes AND zone pricing → one
 * item per size, each carrying both zone prices.
 *
 * Does (idempotent):
 *   1. Password → nineteas@2026
 *   2. Activate + all features on
 *   3. Menu items (zone prices; pizza sizes as items; combos)
 *   4. 9 AC + 6 Non-AC tables (isAc flag drives zone pricing)
 *
 * Recipes + ingredients are a SEPARATE next pass (convert spoons→g/ml, per-serving).
 *
 *   node src/scripts/onboard-cafe-9teas.js            # DRY RUN
 *   node src/scripts/onboard-cafe-9teas.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';
import { hashPassword } from '../services/auth.service.js';

const APPLY = process.argv.includes('--apply');
const OWNER_EMAIL = '9teas@restrobomb.com';
const NEW_PASSWORD = 'nineteas@2026';

const ALL_FEATURES = {
  tableLimit: null, orderLimit: null,
  mood: true, analytics: true, digest: true, delivery: true, waitlist: true, groupOrder: true, push: true, invoice: true,
  csvImport: true, onlinePayments: true, roomService: true, cafeMode: true, upsell: true, sizeNudge: true, repeatCustomer: true,
  waveKds: true, customerCourseTracking: true, kitchenNarrator: true, adaptiveEta: true, captainApp: true, whatsappKitchenAlerts: true,
  inventory: true, shiftReports: true, splitBill: true, profitabilityAnalytics: true, menuMatrix: true, purchaseSuggestions: true,
  counterFlow: true, kioskMode: true, decisionTree: true, tokenBoard: true, fixedCombos: true, qsrKds: true, fastPos: true,
  buildYourCombo: true, comboSuggester: true, menuInsights: true, peakHourAlerts: true, dynamicPricingHints: true,
  decisionTreeOptimizer: true, reorderIntelligence: true, comboAnalytics: true, frequentItems: true, brainAsk: true,
  deadHourOffers: true, aggregatorSync: true, brainExpectedStock: true, brainSuggestedPar: true,
};

// [category, name, nonAcPrice, acPrice, description?]
const ITEMS = [
  ["90's Wali Chai", 'Kala Classic', 15, 20],
  ["90's Wali Chai", 'Desi Cutting', 15, 20],
  ["90's Wali Chai", 'Masala Maar Ke', 15, 20],
  ["90's Wali Chai", 'Zing Zing Ginger', 20, 30],
  ["90's Wali Chai", 'Suno Elaichi Ki', 20, 30],
  ["90's Wali Chai", 'Choco Chuski', 20, 30],
  ["90's Wali Chai", 'Vitamin C Sip', 20, 30],
  ["90's Wali Chai", 'Nature Ki Chuski', 20, 30],
  ["90's Wali Chai", "Nostalgia Chai 90's", 50, 60, 'Milk chai with masala, adrak, elaichi, kaju & badam — served with a sweet bun'],

  ['Cafe Wali Feel (Coffee)', 'Midnight Engine', 15, 20],
  ['Cafe Wali Feel (Coffee)', 'Regular Brew', 20, 30],
  ['Cafe Wali Feel (Coffee)', 'ChocoLatte Lag Gayi', 30, 40],

  ['Bachpan Ka Snack', 'Meetha Bun', 25, 35],
  ['Bachpan Ka Snack', 'Jam Wala Love Bite', 30, 40],
  ['Bachpan Ka Snack', 'Nani Ka Toast', 25, 35],
  ['Bachpan Ka Snack', 'Retro Jam Toast', 30, 40],

  ['Non Alcoholic Beer', 'Cranberry Beer', 99, 125],
  ['Non Alcoholic Beer', 'Strawberry Beer', 99, 125],
  ['Non Alcoholic Beer', 'Peach Beer', 99, 125],
  ['Non Alcoholic Beer', 'Mint Beer', 99, 125],
  ['Non Alcoholic Beer', 'Malt Beer', 99, 125],

  ['Cool Classics (Cold Coffee)', 'Classic Cold Coffee', 70, 90],
  ['Cool Classics (Cold Coffee)', 'Cold Cocoa Rush', 90, 99],
  ['Cool Classics (Cold Coffee)', 'Break Banta Hai (KitKat)', 99, 110],
  ['Cool Classics (Cold Coffee)', 'Oreo On The Rocks', 99, 110],
  ['Cool Classics (Cold Coffee)', 'Indian Style Affagato', 99, 110, 'Cold coffee with ice cream'],
  ['Cool Classics (Cold Coffee)', 'Chocolate Vanilla Vibe', 120, 130],

  ["Sip Of 90's Masti (Milkshake)", 'Parle G Shake', 60, 80],
  ["Sip Of 90's Masti (Milkshake)", 'Cadbury Wali Feeling', 80, 99],
  ["Sip Of 90's Masti (Milkshake)", 'Oreo Ka Pitara', 99, 110],
  ["Sip Of 90's Masti (Milkshake)", 'Break Toh Banta Hai (KitKat)', 99, 110],
  ["Sip Of 90's Masti (Milkshake)", 'Gulabi Gulzar', 99, 110],
  ["Sip Of 90's Masti (Milkshake)", 'Berrilicious', 99, 110],
  ["Sip Of 90's Masti (Milkshake)", 'Nostalgia Combo (KitKat Oreo)', 120, 130],
  ["Sip Of 90's Masti (Milkshake)", 'Tropical Throwback', 120, 130],
  ["Sip Of 90's Masti (Milkshake)", 'Brownie Bliss', 130, 140],

  ['Rangila Gilas (Mocktails)', 'Thanda Bole Toh Coca Cola (250 ml)', 35, 40],
  ['Rangila Gilas (Mocktails)', 'Mint Magic Mojito', 90, 99],
  ['Rangila Gilas (Mocktails)', 'Desi Summer Sip (Lemon Ice Tea)', 90, 99],
  ['Rangila Gilas (Mocktails)', 'Melon Masti', 99, 110],
  ['Rangila Gilas (Mocktails)', 'Apple Tapka', 99, 110],
  ['Rangila Gilas (Mocktails)', 'Arabian Andaaz', 99, 110],
  ['Rangila Gilas (Mocktails)', '90s Bijli', 120, 130],

  ['Lehsun Ke Deewane (Garlic Bread)', 'Lehsuniya Toast', 70, 80],
  ['Lehsun Ke Deewane (Garlic Bread)', 'Cheesy Lehsuniya Bread', 120, 130],
  ['Lehsun Ke Deewane (Garlic Bread)', 'Lehsuniya Pitara Bread (Stuffed)', 160, 170],

  ['Nostalgic Corn Chips (Nachos)', 'Bambaiya Masala Nachos', 99, 110],
  ['Nostalgic Corn Chips (Nachos)', 'Cheesy Chatori Nachos', 120, 130],

  ["90's Aloo Stick (Fries)", 'Desi Aloo Stick', 90, 99],
  ["90's Aloo Stick (Fries)", 'Bambaiya Masala Stick (Peri Peri)', 99, 110],
  ["90's Aloo Stick (Fries)", 'Fries With Mayo', 120, 130],
  ["90's Aloo Stick (Fries)", 'Cheese Fries', 130, 140],
  ["90's Aloo Stick (Fries)", 'Peri Peri Fries With Mayo', 130, 140],

  ['Tasty Bites', 'Crispy Onion Ring', 120, 130],
  ['Tasty Bites', 'Hara Bhara Kabab', 120, 130],
  ['Tasty Bites', 'Double Dekkar Paneer', 180, 190],

  ['Bidesi Roti (Wraps)', 'Shakahari Wraps', 70, 80],
  ['Bidesi Roti (Wraps)', 'Wrap Burger', 70, 80],
  ['Bidesi Roti (Wraps)', 'Shakahari Paneer Wraps', 99, 110],

  ['2-Min Ka Jaadu (Maggie)', 'Basic Bachpan Maggie', 45, 50],
  ['2-Min Ka Jaadu (Maggie)', 'Jaadu Tona Maggie', 55, 60],
  ['2-Min Ka Jaadu (Maggie)', 'Sabzi Wali Maggie', 65, 70],
  ['2-Min Ka Jaadu (Maggie)', 'Mirchi Maar Ke Maggie', 80, 90],
  ['2-Min Ka Jaadu (Maggie)', 'Cheesy Maggie', 99, 110],
  ['2-Min Ka Jaadu (Maggie)', 'Masala Cheese Maggie', 120, 130],

  ['Chatpati Potli (Momos)', 'Shakahari Fried Momos', 99, 110],
  ['Chatpati Potli (Momos)', 'Bambaiya Masala Fried Momos', 120, 130],
  ['Chatpati Potli (Momos)', 'Angaara Fried Momos', 120, 130],
  ['Chatpati Potli (Momos)', 'Paneer Fried Momos', 120, 140],
  ['Chatpati Potli (Momos)', 'Kurkure Fried Momos', 135, 145],
  ['Chatpati Potli (Momos)', 'Indian Style Masala Momos', 150, 160],

  ['Burger Ki Duniya', 'Keto Burger', 60, 70],
  ['Burger Ki Duniya', 'Desi Andaaz Burger', 70, 80],
  ['Burger Ki Duniya', 'Oye Hoye Cheese Burger', 90, 99],
  ['Burger Ki Duniya', 'Angaara Burger', 99, 110],
  ['Burger Ki Duniya', 'Bambaiya Masala Burger', 99, 110],
  ['Burger Ki Duniya', 'Mirchi Maar Ke Burger', 99, 110],
  ['Burger Ki Duniya', 'Paneer Patty Burger', 120, 130],
  ['Burger Ki Duniya', 'Double Dekkar Paneer Burger', 150, 160],

  ['Pasta Wale', 'Indian Style Pasta', 70, 80],
  ['Pasta Wale', 'Penne Wala Pyaar', 60, 70],
  ['Pasta Wale', 'Penne Ka Pyaar Cheese', 90, 99],
  ['Pasta Wale', 'Mirchi Maar Ke Pasta', 110, 120],
  ['Pasta Wale', 'Safed Collar Pasta', 180, 199],
  ['Pasta Wale', 'Red Sauce Pasta', 180, 199],
  ['Pasta Wale', 'Mahila Special Pasta', 180, 199],

  ['Bread Ka Kamaal (Sandwich)', 'Creamy Mayo', 60, 70],
  ['Bread Ka Kamaal (Sandwich)', 'Fiery Fusion', 70, 80],
  ['Bread Ka Kamaal (Sandwich)', 'Shakahari Cheese Sandwich', 90, 99],
  ['Bread Ka Kamaal (Sandwich)', 'Bambaiya Cheese', 99, 110],
  ['Bread Ka Kamaal (Sandwich)', 'Chatpata Club Grilled', 140, 150],
  ['Bread Ka Kamaal (Sandwich)', 'Cheesy Grilled', 150, 160],
  ['Bread Ka Kamaal (Sandwich)', 'Pahadi Grilled', 150, 160],
  ['Bread Ka Kamaal (Sandwich)', 'Grilled Paneer Bliss', 160, 170],
  ['Bread Ka Kamaal (Sandwich)', 'Melting Masti Paneer', 160, 170],

  // Combos (zone-priced)
  ['Party & Combos', 'Birthday Blast Combo', 249, 269, 'Chocolate lava cake / brownie + 2 Coke + Margherita Pizza 8"'],
  ['Party & Combos', 'Party Platter', 449, 469, 'Margherita 6" + two Corn Pizza 6" + Tandoori Paneer Pizza 6"'],
  ['Party & Combos', 'Mini Celebration Kit', 2250, 2350, '5-people combo with decorated table: 2 Fries + 5 Cold Coffee + 2 Corn Pizza 8" + Veg Fried Momos'],
  ['Party & Combos', 'Work & Sip Combo', 70, 90, 'Chai / Coffee + Garlic Bread'],
  ['Party & Combos', 'Boss Ki Chai', 90, 110, 'Strong Chai + Spicy Mix Sandwich + Water Bottle 500ml'],
  ['Party & Combos', 'Group Session Offer', 499, 599, '5 Teas + 5 Veg Burger + 2 Water Bottle 1L (reserved table for 1 hour)'],
];

// Pizza: [name, [6nonAc,6ac], [8nonAc,8ac], [10nonAc,10ac], toppings]
const PIZZAS = [
  ['Retro Queen (Margherita)', [99,110], [130,140], [190,199], 'Pizza sauce, mozzarella, black pepper'],
  ['Pyaaz Wali Patakha', [110,120], [140,150], [199,210], 'Pizza sauce, mozzarella, onion'],
  ['Makkai Maar Ke', [110,120], [140,150], [199,210], 'Pizza sauce, mozzarella, sweet corn'],
  ['Teekha Tadka', [110,120], [140,150], [199,210], 'Pizza sauce, mozzarella, onion, green chilli, chilli flakes'],
  ['Jalwa Jalapeno', [120,130], [150,160], [220,230], 'Pizza sauce, mozzarella, onion, jalapenos'],
  ['Sabji Special', [130,140], [160,170], [230,240], 'Pizza sauce, mozzarella, onion, capsicum, tomato, sweet corn, black olives'],
  ['Bambaiya Masala Pizza', [130,140], [170,180], [230,240], 'Peri peri sauce, mozzarella, onion, red paprika, black olives'],
  ['Paneer-e-Pizza', [140,150], [180,190], [240,250], 'Pizza sauce, mozzarella, onion, capsicum, tomato, fresh paneer'],
  ['Paneer Makhan Maar Ke', [150,160], [190,199], [250,260], 'Pizza sauce, mozzarella, onion, fresh paneer, butter, coriander'],
  ['Angaaron Ka Pizza', [150,160], [190,199], [250,260], 'Tandoori sauce, mozzarella, onion, capsicum, jalapenos, coriander'],
  ['Bambaiya Paneer Masala', [160,170], [190,210], [250,270], 'Peri peri sauce, mozzarella, paneer, onion, red paprika, black olives'],
  ['Angara 4 Cheese', [160,170], [190,210], [250,270], 'Tandoori sauce, mozzarella, processed, blend & cheddar cheese'],
  ['4 Cheese Wala Pagalpan', [160,170], [199,210], [260,270], 'Pizza sauce, mozzarella, processed, blend & cheddar cheese'],
  ['Paneer Angara', [160,170], [199,210], [260,270], 'Tandoori sauce, mozzarella, onion, capsicum, jalapenos, fresh paneer'],
];

function spiceFor(n) {
  if (/angaar|angara|tandoori|mirchi/i.test(n)) return 'hot';
  if (/peri peri|schezwan|teekha|jalapeno|jalwa|chilli|chilly|bambaiya/i.test(n)) return 'medium';
  return 'none';
}
const zoneVariants = (nonAc, ac) => [
  { key: 'non_ac', label: 'Non-AC', price: nonAc },
  { key: 'ac', label: 'AC', price: ac },
];

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const restaurant = await Restaurant.findOne({ 'owner.email': OWNER_EMAIL });
  if (!restaurant) { console.error(`Restaurant for ${OWNER_EMAIL} not found.`); process.exit(1); }
  const rid = restaurant._id;

  // Build full item list (regular + pizza sizes)
  const allItems = [];
  for (const [category, name, nonAc, ac, description] of ITEMS) {
    allItems.push({ category, name, nonAc, ac, description });
  }
  for (const [name, s6, s8, s10, toppings] of PIZZAS) {
    allItems.push({ category: "90's Pizza Party", name: `${name} (6")`, nonAc: s6[0], ac: s6[1], description: toppings });
    allItems.push({ category: "90's Pizza Party", name: `${name} (8")`, nonAc: s8[0], ac: s8[1], description: toppings });
    allItems.push({ category: "90's Pizza Party", name: `${name} (10")`, nonAc: s10[0], ac: s10[1], description: toppings });
  }
  allItems.push({ category: "90's Pizza Party", name: "Nostalgia 90's Special Pizza", nonAc: 349, ac: 369, description: 'House special loaded pizza' });

  console.log(`\n🍵 9 Teas Cafe setup  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}`);
  console.log(`   ${restaurant.name} (${rid}) · slug=${restaurant.slug} · plan active=${restaurant.plan?.isActive}`);
  console.log(`   Building ${allItems.length} items (${ITEMS.length} regular + ${PIZZAS.length * 3 + 1} pizza)\n`);

  // 1+2. Password + activate + features
  console.log('━━ 1+2. Password + activate + all features ━━');
  if (APPLY) {
    const passwordHash = await hashPassword(NEW_PASSWORD);
    await Restaurant.updateOne({ _id: rid }, { $set: {
      'owner.passwordHash': passwordHash,
      'plan.tier': 'custom', 'plan.isActive': true, 'plan.featureOverrides': ALL_FEATURES,
      'plan.customLabel': 'Custom — Full Suite', 'plan.currentPeriodEndsAt': new Date('2027-12-31'),
      'settings.takeawayEnabled': true, 'settings.cafeMode': true,
      segment: 'cafe',
    } });
    console.log(`  ✓ password → ${NEW_PASSWORD} · activated · all features on`);
  } else console.log(`  WOULD set password → ${NEW_PASSWORD}, activate, enable all features`);

  // 3. Menu
  console.log('\n━━ 3. Menu items (zone-priced Non-AC/AC) ━━');
  let added = 0, skipped = 0; const byCat = {};
  for (let i = 0; i < allItems.length; i++) {
    const it = allItems[i];
    byCat[it.category] = (byCat[it.category] || 0) + 1;
    const exists = await MenuItem.findOne({ restaurantId: rid, name: it.name }).lean();
    if (exists) { skipped++; continue; }
    if (APPLY) await MenuItem.create({
      restaurantId: rid, category: it.category, name: it.name,
      price: it.nonAc, priceVariants: zoneVariants(it.nonAc, it.ac), variantType: 'zone',
      isVeg: true, spiceLevel: spiceFor(it.name), isAvailable: true, sortOrder: i, courseOrder: 5,
      ...(it.description ? { description: it.description } : {}),
    });
    added++;
  }
  for (const [c, n] of Object.entries(byCat)) console.log(`  ${c.padEnd(32)} ${n}`);
  console.log(`  → ${added} ${APPLY ? 'created' : 'to add'} / ${skipped} existing / ${allItems.length} total`);

  // 4. Tables: 9 AC + 6 Non-AC
  console.log('\n━━ 4. Tables (9 AC + 6 Non-AC) ━━');
  const { generateTableToken } = await import('../services/qr.service.js');
  let tAdded = 0, tSkip = 0;
  const mkTable = async (tableNumber, label, isAc) => {
    const exists = await Table.findOne({ restaurantId: rid, tableNumber });
    if (exists) { tSkip++; return; }
    if (APPLY) await Table.create({ restaurantId: rid, tableNumber, label, isAc, tableType: 'dine_in',
      qrToken: generateTableToken(), isActive: true, orderingEnabled: true, capacity: 4 });
    tAdded++;
  };
  for (let n = 1; n <= 9; n++) await mkTable(n, `AC ${n}`, true);
  for (let n = 1; n <= 6; n++) await mkTable(9 + n, `Non-AC ${n}`, false);
  console.log(`  → ${tAdded} ${APPLY ? 'created' : 'to add'} / ${tSkip} existing (9 AC + 6 Non-AC)`);

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  if (APPLY) {
    console.log('✓ DONE');
    console.log(`  Login        : ${OWNER_EMAIL} / ${NEW_PASSWORD}`);
    console.log(`  Ordering link: https://9teas.restrobomb.com  (AC tables auto-show AC prices)`);
    console.log('  NEXT PASS    : ingredients + recipes (spoons→g/ml, per-serving).');
  } else {
    console.log('FLAGS:');
    console.log('  • AC/Non-AC = same items, different price → zone variants (auto by table).');
    console.log('  • Pizzas: one item per 6"/8"/10" size (zone pricing needs flat variants).');
    console.log('  • Fries section names on the card were messy — used recipe-doc names; confirm.');
    console.log('  • Recipes/ingredients deferred to next pass (per your choice).');
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
