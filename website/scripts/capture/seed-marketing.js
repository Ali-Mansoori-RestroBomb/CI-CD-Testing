/**
 * Gives the capture tenant a Marketing Kit history to photograph.
 *
 * Run with:
 *   mongosh "mongodb://127.0.0.1:27017/restrobomb_capture" --quiet --file scripts/capture/seed-marketing.js
 *
 * seedDemoData.js seeds orders, customers and reviews but nothing on the
 * marketing side, so every Marketing Kit surface renders zeros — audiences of
 * 0 customers, 0 scans, 0 reviews. Those screens are real but they photograph
 * as an unused feature.
 *
 * The audience counts are not a simple customer count: `marketingCampaign
 * .service.js` builds them from MarketingScan and MarketingReview rows joined
 * to WhatsappOptIn by phone, so opting customers in alone leaves the segments
 * empty. This seeds all three.
 *
 * Everything written here is synthetic and derived from the already-synthetic
 * seeded customers — no real phone number or name can enter a frame.
 */
const rest = db.restaurants.findOne({});
if (!rest) {
  print('no restaurant in this database — seed the tenant first (see README.md)');
  quit(1);
}
const rid = rest._id;
const customers = db.customers.find({ restaurantId: rid }).toArray();
if (customers.length === 0) {
  print('no customers — run seedDemoData.js first');
  quit(1);
}

const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();

/** IST calendar day for a timestamp — the field the daily Google target counts on. */
function ymdIST(ms) {
  return new Date(ms + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

db.marketingscans.deleteMany({ restaurantId: rid });
db.marketingreviews.deleteMany({ restaurantId: rid });

// Spread deterministically rather than randomly: a capture that changes shape
// on every run is a capture you cannot re-take.
const SCAN_SPREAD = [0, 0, 1, 2, 3, 5, 8, 11, 16, 22, 29, 37];
const scans = [];
customers.forEach((c, i) => {
  const optedIn = db.whatsappoptins.countDocuments({ restaurantId: rid, phone: c.phone, status: 'in' }) > 0;
  if (!optedIn) return;
  const count = 2 + (i % 5);
  for (let n = 0; n < count; n++) {
    const at = new Date(now - SCAN_SPREAD[(i + n * 3) % SCAN_SPREAD.length] * DAY - n * 40 * 60 * 1000);
    scans.push({
      restaurantId: rid,
      customerId: c._id,
      phone: c.phone,
      surface: (i + n) % 3 === 0 ? 'menu' : 'review',
      ref: '',
      createdAt: at,
      updatedAt: at,
    });
  }
});
if (scans.length) db.marketingscans.insertMany(scans);

const ASPECTS = [['food', 'service'], ['ambience', 'food'], ['food'], ['service', 'ambience', 'food']];
// Enough distinct lines that a screenful of the review list does not visibly
// repeat itself — the frame shows about eight rows at a time.
const LINES = [
  'Pancakes here are the real deal and the coffee is consistently good. Staff remembered our table from last week.',
  'Quiet corner, quick service, and the Eggs Benedict came out perfect. Easy weekday breakfast spot.',
  'Came for the cold brew, stayed for the tiramisu. Prices are fair for the portion sizes.',
  'Service was quick even though it was full. The sizzler is worth the wait.',
  'Took a call here for two hours and nobody rushed me. Good wifi, better flat white.',
  'The pasta portion is generous and they actually got the spice level right.',
  'Best breakfast in the area, and they open early enough to matter.',
  'Brought the family on Sunday. Kids liked the pancakes, we liked that it stayed quiet.',
  'Ordered delivery twice this week. Packed properly, still hot, no missing items.',
  'Staff suggested the pesto pasta when I could not decide. Good call.',
  'Clean, calm and the music is not too loud. Rare combination around here.',
  'The tiramisu is the reason I keep coming back, if I am honest.',
  'Wait was short even at 9pm on a Saturday. They clearly know what they are doing.',
  'Fair prices for what you get, and the coffee has never been off.',
];
const reviews = [];
customers.slice(0, 14).forEach((c, i) => {
  const at = new Date(now - SCAN_SPREAD[i % SCAN_SPREAD.length] * DAY - i * 90 * 60 * 1000);
  reviews.push({
    restaurantId: rid,
    customerId: c._id,
    name: c.name || '',
    phone: c.phone,
    aspects: ASPECTS[i % ASPECTS.length],
    dishes: [],
    freeText: '',
    variants: [],
    selectedText: LINES[i % LINES.length],
    googleOffered: true,
    googleClicked: i % 3 !== 2,
    ymdIST: ymdIST(at.getTime()),
    createdAt: at,
    updatedAt: at,
  });
});
if (reviews.length) db.marketingreviews.insertMany(reviews);

print(`scans: ${db.marketingscans.countDocuments({ restaurantId: rid })}`);
print(`reviews: ${db.marketingreviews.countDocuments({ restaurantId: rid })}`);
print(`opt-ins: ${db.whatsappoptins.countDocuments({ restaurantId: rid, status: 'in' })}`);
