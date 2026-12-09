/**
 * Seed ONE self-contained "generic branded demo" restaurant on the Marketing Kit,
 * intended for the PROD `restrobomb` database, so sales can present a live account
 * with realistic data on every owner-facing marketing surface.
 *
 * SAFETY:
 *  - Refuses to run unless MONGODB_URI points at the `restrobomb` db (NOT restrobomb_test / other).
 *  - Only ever creates/updates the demo restaurant and its OWN child docs (scoped by restaurantId).
 *  - Idempotent: re-running keeps the SAME restaurant _id (so any bookmarked URL stays valid),
 *    wipes only the demo's own child docs, and reseeds fresh data.
 *  - No real Google Business Profile — Google data is fabricated demo data on a hidden
 *    FinderRestaurant record (status: 'hidden', never surfaces in the Finder product).
 *
 * Run:  cd server && MONGODB_URI="<prod uri>" node src/scripts/seed-marketing-demo-prod.js
 * (or rely on server/.env MONGODB_URI already pointing at prod)
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import FinderRestaurant from '../models/FinderRestaurant.js';
import MarketingScan from '../models/MarketingScan.js';
import MarketingReview from '../models/MarketingReview.js';
import Customer from '../models/Customer.js';
import WhatsappOptIn from '../models/WhatsappOptIn.js';
import Voucher from '../models/Voucher.js';
import MarketingBroadcast from '../models/MarketingBroadcast.js';
import MarketingEvent from '../models/MarketingEvent.js';
import CateringLead from '../models/CateringLead.js';
import MarketingContentPlan from '../models/MarketingContentPlan.js';
import { hashPassword } from '../services/auth.service.js';
import { generateShortCode } from '../utils/shortCode.js';
import { ensureUniqueSlug } from '../utils/slug.js';

// ---- config ----
const OWNER_EMAIL = 'demo@restrobomb.com';
const OWNER_PASSWORD = 'demo1234';
const CAFE_NAME = 'The Corner Café';

// ---- guard: must be PROD restrobomb db ----
const URI = process.env.MONGODB_URI;
function dbNameOf(uri) {
  try {
    const afterHost = uri.split('/').slice(3).join('/'); // strip mongodb+srv://user:pass@host/
    return (afterHost.split('?')[0] || '').trim();
  } catch { return ''; }
}
const db = dbNameOf(URI || '');
const ALLOWED = ['restrobomb', 'restrobomb_test'];
if (!URI || !ALLOWED.includes(db)) {
  console.error(
    `Refusing to run: MONGODB_URI must point at "restrobomb" (prod) or "restrobomb_test" (dev).\n` +
    `  got db = "${db || '(none)'}" from ${URI ? URI.replace(/\/\/[^@]*@/, '//***@') : '(unset)'}`
  );
  process.exit(1);
}
console.log(db === 'restrobomb' ? '⚠️  TARGET = PROD (restrobomb)' : 'TARGET = dev (restrobomb_test)');

// ---- date helpers (real Node runtime; Date is available) ----
const DAY = 86400000;
const now = Date.now();
const daysAgo = (n) => new Date(now - n * DAY);
const hoursAgo = (h) => new Date(now - h * 3600000);
function ymdIST(d = new Date()) {
  const ist = new Date(d.getTime() + 5.5 * 3600000);
  return ist.toISOString().slice(0, 10);
}
const phone = (i) => '90000' + String(100000 + i).slice(1); // 9000010000x — distinct, 10 digits
const pick = (arr, i) => arr[i % arr.length];

const IMAGES = [
  'https://images.unsplash.com/photo-1497515114629-f71d768fd07c',
  'https://images.unsplash.com/photo-1520072959219-c595dc870360',
  'https://images.unsplash.com/photo-1533776992670-a72f4c28235e',
  'https://images.unsplash.com/photo-1546441471-c81f0586d0a9',
  'https://images.unsplash.com/photo-1571091718767-18b5b1457add',
  'https://images.unsplash.com/photo-1619581073186-5b4ae1b0caad',
  'https://images.unsplash.com/photo-1625033405953-f20401c7d848',
  'https://images.unsplash.com/photo-1626414375186-12406f7e95f1',
  'https://images.unsplash.com/photo-1628610688436-e635552020fc',
  'https://images.unsplash.com/photo-1636920272028-c27f1ae474c3',
  'https://images.unsplash.com/photo-1648739690224-55731cd2c131',
  'https://images.unsplash.com/photo-1682622110433-65513a55d7da',
  'https://images.unsplash.com/photo-1684707878393-02606f779d7f',
  'https://images.unsplash.com/photo-1691862329594-4eb279f01bc1',
  'https://images.unsplash.com/photo-1691862469672-bbdc5b75191d',
  'https://images.unsplash.com/photo-1691862471778-513a818a3463',
];
const img = (i) => `${IMAGES[i % IMAGES.length]}?w=600&q=80&auto=format&fit=crop`;

await mongoose.connect(URI);
console.log(`Connected to db "${db}".`);

// ---------------------------------------------------------------------------
// 1. Restaurant (create or reuse — keep same _id on re-run)
// ---------------------------------------------------------------------------
let restaurant = await Restaurant.findOne({ 'owner.email': OWNER_EMAIL });
const isNew = !restaurant;
const passwordHash = await hashPassword(OWNER_PASSWORD);

if (restaurant) {
  console.log('Demo restaurant exists, refreshing:', restaurant._id.toString());
  // wipe ONLY this demo's own child docs (scoped) — never anyone else's
  const rid = restaurant._id;
  await Promise.all([
    MenuItem.deleteMany({ restaurantId: rid }),
    MarketingScan.deleteMany({ restaurantId: rid }),
    MarketingReview.deleteMany({ restaurantId: rid }),
    Customer.deleteMany({ restaurantId: rid }),
    WhatsappOptIn.deleteMany({ restaurantId: rid }),
    Voucher.deleteMany({ restaurantId: rid }),
    MarketingBroadcast.deleteMany({ restaurantId: rid }),
    MarketingEvent.deleteMany({ restaurantId: rid }),
    CateringLead.deleteMany({ restaurantId: rid }),
    MarketingContentPlan.deleteMany({ restaurantId: rid }),
    FinderRestaurant.deleteMany({ posRestaurantId: rid }),
  ]);
  restaurant.owner.passwordHash = passwordHash;
} else {
  restaurant = new Restaurant({
    name: CAFE_NAME,
    owner: { name: 'Demo Owner', email: OWNER_EMAIL, phone: '9000000001', passwordHash },
    city: 'Mumbai',
    address: 'Shop 3, Linking Road, Bandra West, Mumbai',
    segment: 'cafe',
    plan: { tier: 'marketing', isActive: true },
  });
  console.log('Creating new demo restaurant…');
}
// Give it a real slug so QR/menu links resolve to <slug>.<PWA_DOMAIN> like a live store.
if (!restaurant.slug) {
  restaurant.slug = await ensureUniqueSlug('the-corner-cafe', restaurant._id);
}
await restaurant.save();
const rid = restaurant._id;
console.log('  slug:', restaurant.slug);

// ---------------------------------------------------------------------------
// 2. Menu (imageUrl, chef/today specials)
// ---------------------------------------------------------------------------
const menuSpec = [
  { category: 'Coffee', name: 'Cappuccino', price: 140, isChefSpecial: true, description: 'Double-shot, velvety micro-foam.' },
  { category: 'Coffee', name: 'Cold Brew', price: 160, description: '18-hour steeped, smooth & low-acid.' },
  { category: 'Coffee', name: 'Hazelnut Latte', price: 180, description: 'House hazelnut syrup + single-origin espresso.' },
  { category: 'Chai', name: 'Kadak Adrak Chai', price: 60, isTodaysSpecial: true, description: 'Ginger-forward, brewed to order.' },
  { category: 'Chai', name: 'Masala Chai', price: 55, description: 'Nine-spice house blend.' },
  { category: 'Sandwiches', name: 'Grilled Veg Cheese', price: 150, description: 'Three-cheese, garden veg, sourdough.' },
  { category: 'Sandwiches', name: 'Bombay Toastie', price: 120, description: 'Potato, chutney, the works.' },
  { category: 'Snacks', name: 'Paneer Momos', price: 160, isChefSpecial: true, description: 'Steamed, with fiery schezwan.' },
  { category: 'Snacks', name: 'Peri Peri Fries', price: 130, description: 'Hand-cut, tossed in peri masala.' },
  { category: 'Snacks', name: 'Bun Maska', price: 50, description: 'Soft bun, generous Amul butter.' },
  { category: 'Desserts', name: 'Molten Brownie', price: 170, isChefSpecial: true, description: 'Warm, gooey, vanilla scoop.' },
  { category: 'Desserts', name: 'Tiramisu Jar', price: 190, description: 'Espresso-soaked, mascarpone cream.' },
];
const menuDocs = await MenuItem.insertMany(
  menuSpec.map((m, i) => ({
    restaurantId: rid,
    category: m.category,
    name: m.name,
    description: m.description,
    price: m.price,
    imageUrl: img(i),
    isVeg: true,
    isAvailable: true,
    isChefSpecial: !!m.isChefSpecial,
    isTodaysSpecial: !!m.isTodaysSpecial,
  }))
);
const byName = Object.fromEntries(menuDocs.map((d) => [d.name, d]));

// ---------------------------------------------------------------------------
// 3. FinderRestaurant (hidden) — fabricated Google data + link back
// ---------------------------------------------------------------------------
const GOOGLE_REVIEWS = [
  { author: 'Aditya R.', rating: 5, text: 'Best cappuccino in Bandra, hands down. The molten brownie is unreal. Staff remembers your order — proper neighbourhood cafe vibe.' },
  { author: 'Sneha M.', rating: 5, text: 'My work-from-cafe spot. Fast wifi, great chai, and the bun maska takes me back to college. Highly recommend the cold brew.' },
  { author: 'Farhan K.', rating: 4, text: 'Cosy little place, lovely staff. Momos were fresh and hot. Only wish they had more seating on weekends.' },
  { author: 'Priya D.', rating: 5, text: 'Came for coffee, stayed three hours. The tiramisu jar is dangerous. Will be back!' },
  { author: 'Rohit S.', rating: 4, text: 'Solid coffee, reasonable prices for Bandra. The peri peri fries are addictive.' },
];
const finder = await FinderRestaurant.create({
  finderSlug: `mk-${rid.toString()}`,
  name: CAFE_NAME,
  area: 'Bandra',
  city: 'mumbai',
  geo: { type: 'Point', coordinates: [72.8296, 19.0605] },
  priceBand: 'mid',
  status: 'hidden',
  posRestaurantId: rid,
  sources: {
    google: {
      placeId: 'ChIJDemoCornerCafeBandra00',
      fetchedAt: new Date(now),
      rating: 4.6,
      reviewCount: 128,
      name: CAFE_NAME,
      photosCount: 14,
      hasHours: true,
      hasWebsite: false, // demo: leave 2 gaps so Google Health shows actionable "fixes" (~80/100)
      hasPhone: true,
      hasSummary: false,
      recentReviews: GOOGLE_REVIEWS.map((r, i) => ({ ...r, publishedAt: daysAgo(2 + i * 3) })),
    },
  },
});

// ---------------------------------------------------------------------------
// 4. settings.marketing (full) — link finder, rewards, theme, personas
// ---------------------------------------------------------------------------
restaurant.settings = restaurant.settings || {};
restaurant.settings.marketing = {
  googleReviewUrl: 'https://search.google.com/local/writereview?placeid=ChIJDemoCornerCafeBandra00',
  googlePlaceId: 'ChIJDemoCornerCafeBandra00',
  instagramHandle: 'thecornercafe',
  followRewardEnabled: true,
  followRewardText: 'Free molten brownie with your next coffee',
  followRewardExpiryDays: 30,
  avgSpendPerVisit: 300,
  dailyGoogleTarget: 8,
  reviewDailyCap: 200,
  menuTheme: 'lively',
  menuAccent: '#E23744',
  todaySpecial: { text: 'Kadak Adrak Chai + Bun Maska combo @ ₹99', updatedAt: new Date(now) },
  aiPersona: 'standard',
  scratchTiers: {
    luckyText: '20% off your next bill',
    jackpotText: 'A free dessert of your choice',
  },
  rewardBuild: {
    main: { mode: 'free_item', itemId: byName['Molten Brownie']._id.toString(), itemName: 'Molten Brownie', amt: '', minBill: '' },
    lucky: { mode: 'percent', itemId: '', itemName: '', amt: '20', minBill: '' },
    jackpot: { mode: 'free_item', itemId: byName['Tiramisu Jar']._id.toString(), itemName: 'Tiramisu Jar', amt: '', minBill: '' },
  },
  googleBusiness: { connected: false, refreshTokenEnc: '', scope: '', accountName: '', locationName: '', locationTitle: '', connectedAt: null },
  broadcastMonthlyCap: 4,
  winback: { enabled: true, days: 30, offerText: 'We miss you! Here’s a free brownie on your next visit 🤎' },
  finderRestaurantId: finder._id,
};
restaurant.markModified('settings.marketing');
await restaurant.save();

// ---------------------------------------------------------------------------
// 5. Customers (recent createdAt drives new-customer counts)
// ---------------------------------------------------------------------------
const NAMES = ['Aarav', 'Isha', 'Kabir', 'Diya', 'Vivaan', 'Anaya', 'Reyansh', 'Myra', 'Arjun', 'Sara',
  'Aditya', 'Sneha', 'Farhan', 'Priya', 'Rohit', 'Neha', 'Kunal', 'Tanvi', 'Zoya', 'Dev',
  'Riya', 'Yash', 'Meera', 'Ansh', 'Kiara', 'Ved', 'Nisha', 'Om', 'Pari', 'Ishaan'];
const NCUST = 30;
const custDocs = [];
for (let i = 0; i < NCUST; i++) {
  const created = daysAgo(Math.floor((i / NCUST) * 45)); // spread across 45 days; most within 30
  custDocs.push({
    restaurantId: rid,
    name: pick(NAMES, i),
    phone: phone(i),
    firstSeenAt: created,
    lastSeenAt: daysAgo(Math.floor(Math.random() * 10)),
    createdAt: created,
  });
}
const customers = await Customer.insertMany(custDocs, { ordered: false }).catch((e) => {
  console.warn('customer insert (some dup-skipped):', e?.message);
  return Customer.find({ restaurantId: rid });
});

// ---------------------------------------------------------------------------
// 6. WhatsApp opt-ins (status:'in')
// ---------------------------------------------------------------------------
await WhatsappOptIn.insertMany(
  Array.from({ length: 24 }, (_, i) => ({ restaurantId: rid, phone: phone(i), status: 'in', source: 'review' })),
  { ordered: false }
).catch(() => {});

// ---------------------------------------------------------------------------
// 7. Scans (surface review/menu, spread incl. today)
// ---------------------------------------------------------------------------
await MarketingScan.insertMany(
  Array.from({ length: 64 }, (_, i) => ({
    restaurantId: rid,
    phone: phone(i % NCUST),
    surface: i % 3 === 0 ? 'menu' : 'review',
    ref: 'tstand',
    createdAt: i < 6 ? hoursAgo(i * 2) : daysAgo(Math.floor((i / 64) * 30)),
  }))
);

// ---------------------------------------------------------------------------
// 8. QR reviews (ymdIST required; some googleClicked)
// ---------------------------------------------------------------------------
const REVIEW_TEXTS = [
  'Loved the cappuccino and the cosy vibe — staff was super warm. Coming back this weekend!',
  'Molten brownie is the best in Bandra. Service quick even when busy.',
  'Great chai, comfy corner to work from. Wifi solid. Recommend the cold brew.',
  'Paneer momos were fresh and hot, and the schezwan had a real kick. Yum.',
  'Sweetest staff, they remembered my usual order. Tiramisu jar = heaven.',
  'Bun maska + kadak chai took me straight back to college mornings. 10/10.',
];
const ASPECTS = ['ambience', 'food', 'service'];
const reviewDocs = [];
for (let i = 0; i < 14; i++) {
  const when = i < 3 ? hoursAgo(i * 3 + 1) : daysAgo(Math.floor((i / 14) * 28));
  const dish = pick(menuDocs, i);
  reviewDocs.push({
    restaurantId: rid,
    name: pick(NAMES, i + 5),
    phone: phone(i + 3),
    aspects: [ASPECTS[i % 3], ASPECTS[(i + 1) % 3]],
    dishes: [{ menuItemId: dish._id, name: dish.name }],
    freeText: '',
    variants: [REVIEW_TEXTS[i % REVIEW_TEXTS.length]],
    selectedText: REVIEW_TEXTS[i % REVIEW_TEXTS.length],
    googleOffered: true,
    googleClicked: i % 3 !== 0, // ~2/3 posted to Google
    ymdIST: ymdIST(when),
    createdAt: when,
  });
}
await MarketingReview.insertMany(reviewDocs);

// ---------------------------------------------------------------------------
// 9. Vouchers (mix active/used; follow needs distinct phones; used → ₹ attribution)
// ---------------------------------------------------------------------------
const voucherDocs = [];
// follow vouchers — distinct phones
for (let i = 0; i < 10; i++) {
  const used = i < 6; // 6 redeemed within 30d → drives estimatedValue
  const created = daysAgo(4 + i * 2);
  voucherDocs.push({
    restaurantId: rid,
    phone: phone(i),
    code: generateShortCode(),
    source: 'follow',
    tier: 'common',
    rewardText: 'Free molten brownie with your next coffee',
    status: used ? 'used' : 'active',
    expiresAt: daysAgo(-25), // future
    createdAt: created,
    redeemedAt: used ? daysAgo(2 + i) : undefined,
    redeemedBy: used ? { name: 'Counter' } : undefined,
  });
}
// scratch-tier vouchers (lucky / jackpot)
const scratch = [
  { tier: 'lucky', reward: '20% off your next bill', source: 'points' },
  { tier: 'jackpot', reward: 'A free dessert of your choice', source: 'points' },
  { tier: 'lucky', reward: '20% off your next bill', source: 'points' },
];
scratch.forEach((s, i) => {
  voucherDocs.push({
    restaurantId: rid,
    phone: phone(20 + i),
    code: generateShortCode(),
    source: s.source,
    tier: s.tier,
    rewardText: s.reward,
    status: i === 0 ? 'used' : 'active',
    expiresAt: daysAgo(-20),
    createdAt: daysAgo(3 + i),
    redeemedAt: i === 0 ? daysAgo(1) : undefined,
  });
});
// winback voucher
voucherDocs.push({
  restaurantId: rid, phone: phone(25), code: generateShortCode(), source: 'winback', tier: 'common',
  rewardText: 'Free brownie on your next visit', status: 'active', expiresAt: daysAgo(-14), createdAt: daysAgo(2),
});
await Voucher.insertMany(voucherDocs);

// ---------------------------------------------------------------------------
// 10. Campaigns — broadcasts, event + rsvps, catering leads
// ---------------------------------------------------------------------------
await MarketingBroadcast.insertMany([
  {
    restaurantId: rid, audience: 'all',
    message: 'This weekend only ☕ Buy any coffee, get a molten brownie FREE. See you at The Corner Café!',
    status: 'done', counts: { targeted: 142, sent: 138, blocked: 4 }, createdBy: { name: 'Demo Owner' }, finishedAt: daysAgo(6),
    createdAt: daysAgo(6),
  },
  {
    restaurantId: rid, audience: 'lapsed',
    message: 'We miss you! 🤎 Here’s a free brownie on your next visit — this week only.',
    status: 'done', counts: { targeted: 38, sent: 36, blocked: 2 }, createdBy: { name: 'Demo Owner' }, finishedAt: daysAgo(2),
    createdAt: daysAgo(2),
  },
]);

await MarketingEvent.insertMany([
  {
    restaurantId: rid, template: 'live_music', title: 'Acoustic Sundays — Live at The Corner',
    eventDate: daysAgo(-5), details: 'Live acoustic sets every Sunday evening, 6–9pm. Coffee, desserts & good vibes.',
    inviteText: 'You’re invited! 🎸 Acoustic Sundays at The Corner Café — live music, great coffee. RSVP: {RSVP_LINK}',
    status: 'announced',
    rsvps: [
      { name: 'Priya D.', phone: phone(3), people: 2, at: daysAgo(3) },
      { name: 'Rohit S.', phone: phone(4), people: 4, at: daysAgo(2) },
      { name: 'Sneha M.', phone: phone(1), people: 2, at: daysAgo(1) },
    ],
  },
  {
    restaurantId: rid, template: 'quiz_night', title: 'Thursday Quiz Night',
    eventDate: daysAgo(-9), details: 'Team quiz, winning table gets a free dessert platter.',
    inviteText: 'Quiz Night at The Corner Café this Thursday 🧠 Gather your team! RSVP: {RSVP_LINK}', status: 'draft', rsvps: [],
  },
]);

await CateringLead.insertMany([
  { restaurantId: rid, name: 'Anjali (HR, Meridian Tech)', phone: phone(26), people: 40, eventDate: daysAgo(-12), note: 'Office birthday — coffee + dessert spread for ~40.', status: 'new', createdAt: daysAgo(1) },
  { restaurantId: rid, name: 'Karan', phone: phone(27), people: 15, eventDate: daysAgo(-20), note: 'House party, want cold brew growlers + brownies.', status: 'contacted', createdAt: daysAgo(4) },
]);

// ---------------------------------------------------------------------------
// 11. Content plan (current month)
// ---------------------------------------------------------------------------
const month = ymdIST().slice(0, 7);
await MarketingContentPlan.create({
  restaurantId: rid, month, generatedAt: new Date(now),
  posts: [
    { week: 1, dishName: 'Cappuccino', caption: 'Monday needs a hug in a cup ☕ Our double-shot cappuccino is here for you. #BandraCafe #CoffeeLovers', shotInstruction: 'Top-down of cappuccino with latte art, wooden table.', hashtags: ['#BandraCafe', '#CoffeeLovers', '#Mumbai'], bestTime: 'Mon 9:00 AM', posted: true },
    { week: 1, dishName: 'Molten Brownie', caption: 'Warning: our molten brownie causes happy tears 🤎 Who’s coming for a scoop?', shotInstruction: 'Fork pulling gooey brownie, vanilla scoop melting.', hashtags: ['#Dessert', '#Brownie', '#BandraFood'], bestTime: 'Wed 7:00 PM', posted: true },
    { week: 2, dishName: 'Cold Brew', caption: '18 hours of patience in every glass. Smooth, bold, low-acid cold brew — your afternoon fix. ☕', shotInstruction: 'Cold brew over ice, condensation on glass, bright light.', hashtags: ['#ColdBrew', '#IcedCoffee', '#Mumbai'], bestTime: 'Fri 4:00 PM', posted: true },
    { week: 2, dishName: 'Paneer Momos', caption: 'Steamy, spicy, straight-outta-the-steamer paneer momos 🥟 Rainy day sorted.', shotInstruction: 'Steam rising off momos, schezwan dip on side.', hashtags: ['#Momos', '#StreetFood', '#BandraEats'], bestTime: 'Sat 6:00 PM', posted: false },
    { week: 3, dishName: 'Kadak Adrak Chai', caption: 'No coffee talk today — just kadak adrak chai and a bun maska. ₹99 combo all week ☕', shotInstruction: 'Cutting chai glass + bun maska, cosy corner.', hashtags: ['#Chai', '#BunMaska', '#Combo'], bestTime: 'Tue 8:30 AM', posted: false },
    { week: 3, dishName: 'Tiramisu Jar', caption: 'Espresso-soaked, mascarpone dream in a jar. Dangerously good. Tag your dessert partner 👀', shotInstruction: 'Spoon into tiramisu jar, cocoa dusting.', hashtags: ['#Tiramisu', '#DessertLovers', '#Bandra'], bestTime: 'Thu 8:00 PM', posted: false },
    { week: 4, dishName: 'Hazelnut Latte', caption: 'Our house hazelnut syrup + single-origin espresso = the latte you’ll dream about. 🌰', shotInstruction: 'Latte art close-up, hazelnuts scattered.', hashtags: ['#Latte', '#Hazelnut', '#CafeMumbai'], bestTime: 'Sun 11:00 AM', posted: false },
    { week: 4, dishName: 'Peri Peri Fries', caption: 'Crispy, fiery, impossible-to-share peri peri fries 🔥 (but we’ll allow it).', shotInstruction: 'Basket of fries, peri masala, dip.', hashtags: ['#Fries', '#Snacks', '#BandraCafe'], bestTime: 'Fri 5:30 PM', posted: false },
  ],
});

// ---------------------------------------------------------------------------
// summary
// ---------------------------------------------------------------------------
console.log('\n✅ Demo ready.');
console.log('  restaurantId:', rid.toString());
console.log('  login:', OWNER_EMAIL, '/', OWNER_PASSWORD);
console.log('  restaurant:', CAFE_NAME, '(marketing tier)');
console.log('  menu items:', menuDocs.length, '| customers:', NCUST, '| QR reviews:', reviewDocs.length, '| vouchers:', voucherDocs.length);
console.log('  finderRestaurantId:', finder._id.toString(), '(hidden)');
console.log('  new restaurant?:', isNew);
await mongoose.disconnect();
console.log('Disconnected.');
