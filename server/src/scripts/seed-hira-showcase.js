/**
 * Hira Sandwich brain showcase seeder — full-feature CUSTOM plan + synthetic data.
 * Tailored to Hira (PURE VEG sandwich/toast counter): veg ingredients matching the
 * menu, Mumbai addresses, orders from Hira's real menu.
 *
 *   node src/scripts/seed-hira-showcase.js --apply
 *   node src/scripts/seed-hira-showcase.js --apply --force
 *
 * isTestStore:true → keeps synthetic data out of platform billing/health/alert crons.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const RID = '6a310cba598b5cea2cb93860'; // Hira Sandwich

const ALL_FEATURES = {
  tableLimit: null, orderLimit: null,
  mood: true, analytics: true, digest: true, delivery: true, waitlist: true,
  groupOrder: true, push: true, invoice: true, csvImport: true, onlinePayments: true,
  roomService: true, cafeMode: true, upsell: true, sizeNudge: true, repeatCustomer: true,
  waveKds: true, customerCourseTracking: true, kitchenNarrator: true, adaptiveEta: true,
  captainApp: true, whatsappKitchenAlerts: true, inventory: true, shiftReports: true,
  splitBill: true, profitabilityAnalytics: true, menuMatrix: true, purchaseSuggestions: true,
  counterFlow: true, kioskMode: true, decisionTree: true, tokenBoard: true,
  fixedCombos: true, qsrKds: true, fastPos: true, buildYourCombo: true,
  comboSuggester: true, menuInsights: true, peakHourAlerts: true, dynamicPricingHints: true,
  decisionTreeOptimizer: true, reorderIntelligence: true, comboAnalytics: true,
  frequentItems: true, brainAsk: true, deadHourOffers: true, aggregatorSync: true,
  brainExpectedStock: true, brainSuggestedPar: true,
};

const soon = (d) => { const x = new Date(); x.setDate(x.getDate() + d); return x; };
const INGREDIENTS = [
  // LOW STOCK
  { name: 'Bread Loaf', unit: 'piece', currentStock: 8, minimumStock: 40, costPerUnit: 45, expiryDate: soon(2), category: 'Bakery' },
  { name: 'Butter', unit: 'kg', currentStock: 1, minimumStock: 4, costPerUnit: 520, expiryDate: soon(6), category: 'Dairy' },
  { name: 'Cheese Slices', unit: 'piece', currentStock: 25, minimumStock: 100, costPerUnit: 8, expiryDate: soon(5), category: 'Dairy' },
  { name: 'Paneer', unit: 'kg', currentStock: 1, minimumStock: 4, costPerUnit: 360, expiryDate: soon(2), category: 'Dairy' },
  { name: 'Mayonnaise', unit: 'kg', currentStock: 0.8, minimumStock: 3, costPerUnit: 180, category: 'Sauces' },
  // EXPIRING SOON
  { name: 'Boiled Potato (Aloo)', unit: 'kg', currentStock: 5, minimumStock: 3, costPerUnit: 30, expiryDate: soon(1), category: 'Produce' },
  { name: 'Green Chutney', unit: 'kg', currentStock: 2, minimumStock: 1, costPerUnit: 120, expiryDate: soon(1), category: 'Sauces' },
  { name: 'Tomato', unit: 'kg', currentStock: 6, minimumStock: 3, costPerUnit: 40, expiryDate: soon(2), category: 'Produce' },
  { name: 'Cucumber', unit: 'kg', currentStock: 4, minimumStock: 2, costPerUnit: 35, expiryDate: soon(2), category: 'Produce' },
  { name: 'Coriander', unit: 'kg', currentStock: 1, minimumStock: 0.5, costPerUnit: 60, expiryDate: soon(1), category: 'Produce' },
  // HEALTHY
  { name: 'Cheddar Cheese', unit: 'kg', currentStock: 4, minimumStock: 1.5, costPerUnit: 650, expiryDate: soon(9), category: 'Dairy' },
  { name: 'Onion', unit: 'kg', currentStock: 12, minimumStock: 4, costPerUnit: 35, category: 'Produce' },
  { name: 'Capsicum', unit: 'kg', currentStock: 6, minimumStock: 2, costPerUnit: 70, expiryDate: soon(6), category: 'Produce' },
  { name: 'Beetroot', unit: 'kg', currentStock: 5, minimumStock: 2, costPerUnit: 40, category: 'Produce' },
  { name: 'Sweet Corn', unit: 'kg', currentStock: 4, minimumStock: 2, costPerUnit: 90, expiryDate: soon(7), category: 'Produce' },
  { name: 'Pasta (Penne)', unit: 'kg', currentStock: 6, minimumStock: 2, costPerUnit: 120, category: 'Dry Goods' },
  { name: 'Schezwan Sauce', unit: 'litre', currentStock: 4, minimumStock: 2, costPerUnit: 220, category: 'Sauces' },
  { name: 'Chilli Sauce', unit: 'litre', currentStock: 5, minimumStock: 2, costPerUnit: 160, category: 'Sauces' },
  { name: 'Mixed Fruit Jam', unit: 'kg', currentStock: 3, minimumStock: 1, costPerUnit: 200, category: 'Spreads' },
  { name: 'Chaat Masala', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 280, category: 'Spices' },
];

const ADDRESSES = ['Mahavir Nagar, Kandivali West', 'Charkop, Kandivali West', 'Thakur Village, Kandivali East', 'IC Colony, Borivali West', 'Link Road, Malad West', 'SV Road, Kandivali West', 'Poisar, Kandivali East'];
const rand = (a) => a[Math.floor(Math.random() * a.length)];
const randInt = (mn, mx) => Math.floor(Math.random() * (mx - mn + 1)) + mn;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(randInt(8, 22), randInt(0, 59)); return d; };

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  const rid = new mongoose.Types.ObjectId(RID);
  const restaurant = await db.collection('restaurants').findOne({ _id: rid }, { projection: { name: 1 } });
  if (!restaurant) { console.error(`Restaurant ${RID} not found.`); process.exit(1); }

  const menuItems = await db.collection('menuitems').find({ restaurantId: rid }).toArray();
  const tables = await db.collection('tables').find({ restaurantId: rid }).toArray();
  const counterTable = tables.find(t => t.tableType === 'counter') || tables[0];
  const dineTables = tables.filter(t => t.tableType === 'dine_in');
  const existingOrders = await db.collection('orders').countDocuments({ restaurantId: rid });
  const seedTxnData = existingOrders === 0 || FORCE;

  console.log(`\n🧠 Hira showcase  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}${FORCE ? ' [FORCE]' : ''}`);
  console.log(`   ${restaurant.name} · ${menuItems.length} items · ${existingOrders} existing orders\n`);

  if (!APPLY) {
    console.log('Plan → custom + ALL features  ·  5 staff  ·  30 customers');
    console.log(`Orders/reviews/complaints/shiftreports → ${seedTxnData ? '150 / 40 / 8 / 30' : 'SKIP (--force to reseed)'}`);
    console.log('Ingredients → 20 veg (low/expiring/healthy)');
    console.log('\n--- DRY RUN. Re-run with --apply.');
    await mongoose.disconnect(); process.exit(0);
  }

  await db.collection('restaurants').updateOne({ _id: rid }, { $set: {
    'plan.tier': 'custom', 'plan.isActive': true, 'plan.featureOverrides': ALL_FEATURES,
    'plan.customLabel': 'Custom — Full Suite (Showcase)', 'plan.currentPeriodEndsAt': new Date('2027-12-31'),
    'settings.takeawayEnabled': true, 'settings.cafeMode': true,
    'settings.upsell': { enabled: true, aggressiveness: 'active', maxSuggestionsPerOrder: 3 },
    segment: 'cafe', isTestStore: true,
  } });
  console.log('1. Plan → custom + ALL features (active)');

  const hash = bcrypt.hashSync('demo123', 10);
  const staffData = [
    { name: 'Priya Sharma', email: 'priya@hira-demo.com', role: 'manager' },
    { name: 'Rajesh Kumar', email: 'rajesh@hira-demo.com', role: 'kitchen' },
    { name: 'Anita Patel', email: 'anita@hira-demo.com', role: 'cashier' },
    { name: 'Vikram Singh', email: 'vikram@hira-demo.com', role: 'supervisor' },
    { name: 'Meena Nair', email: 'meena@hira-demo.com', role: 'captain' },
  ];
  for (const s of staffData) await db.collection('staffs').updateOne({ restaurantId: rid, email: s.email },
    { $setOnInsert: { ...s, restaurantId: rid, passwordHash: hash, isActive: true, createdAt: new Date(), updatedAt: new Date() } }, { upsert: true });
  console.log(`2. Staff → ${staffData.length}`);

  const names = ['Amit Verma','Sneha Gupta','Rohit Joshi','Kavita Reddy','Deepak Mehta','Neha Kapoor','Sanjay Iyer','Pooja Bansal','Arjun Nair','Divya Saxena','Manoj Tiwari','Ritu Agarwal','Karan Bhatia','Simran Kaur','Vijay Deshmukh','Anjali Mishra','Suresh Pillai','Lakshmi Rao','Gaurav Khanna','Nandini Prasad','Rahul Sinha','Megha Kulkarni','Aditya Choudhary','Preeti Dutta','Nikhil Aggarwal','Swati Jain','Harish Pandey','Rashmi Hegde','Tushar Malhotra','Isha Bhatt'];
  const customerIds = [];
  for (let i = 0; i < names.length; i++) {
    const phone = `96${String(20000000 + i * 167).padStart(8, '0')}`;
    const orderCount = i < 5 ? randInt(8, 15) : i < 15 ? randInt(2, 6) : randInt(0, 1);
    const tags = []; if (i < 3) tags.push('birthday-month'); if (i % 4 === 0) tags.push('toast-lover'); if (i % 7 === 0) tags.push('weekend-regular');
    const r = await db.collection('customers').findOneAndUpdate({ restaurantId: rid, phone },
      { $setOnInsert: { restaurantId: rid, phone, name: names[i], firstSeenAt: daysAgo(randInt(30, 180)), createdAt: new Date(), updatedAt: new Date(), __v: 0 },
        $set: { lastSeenAt: daysAgo(i < 5 ? randInt(0, 7) : i < 15 ? randInt(3, 30) : randInt(30, 90)), orderCount, totalSpend: orderCount * randInt(80, 350), tags,
          notes: i < 3 ? [{ body: 'Regular — loves the Cheese Grill', addedByName: 'Priya Sharma', timestamp: daysAgo(10) }] : [] } },
      { upsert: true, returnDocument: 'after' });
    customerIds.push(r._id);
  }
  console.log(`3. Customers → ${names.length}`);

  if (!seedTxnData) {
    console.log('4-9. Orders/reviews/complaints/shiftreports SKIPPED (--force to reseed). Ingredients only.');
  } else {
    const statuses = ['served','served','served','served','served','delivered','cancelled','ready','preparing'];
    const payMethods = ['cash','cash','cash','upi','upi'];
    const moods = ['happy','hungry','chill','comfort',null,null,null];
    const orderTypes = ['counter','counter','counter','counter','dine_in','delivery'];
    const weighted = [];
    for (const m of menuItems) { const w = /cheese grill|masala toast|paneer|cheese sandwich|butter toast/i.test(m.name) ? 3 : /slice|jam/i.test(m.name) ? 1 : 2; for (let k = 0; k < w; k++) weighted.push(m); }
    const orders = [];
    for (let i = 0; i < 150; i++) {
      const createdAt = daysAgo(60 - Math.floor((i / 150) * 60));
      const orderType = rand(orderTypes);
      const itemCount = randInt(1, 3); const sel = []; const used = new Set();
      for (let j = 0; j < itemCount; j++) { let it; do { it = rand(weighted); } while (used.has(it._id.toString())); used.add(it._id.toString()); const qty = randInt(1, 3);
        sel.push({ menuItemId: it._id, name: it.name, price: it.price, quantity: qty, source: j === 0 ? 'manual' : rand(['manual','manual','upsell','reorder']), preparedQty: qty, courseOrder: it.courseOrder || 5 }); }
      const subtotal = sel.reduce((s, x) => s + x.price * x.quantity, 0);
      const deliveryCharge = orderType === 'delivery' ? 25 : 0;
      const status = rand(statuses); const customer = rand(customerIds.slice(0, 20)); const cust = await db.collection('customers').findOne({ _id: customer });
      const table = orderType === 'dine_in' ? rand(dineTables.length ? dineTables : [counterTable]) : orderType === 'counter' ? counterTable : null;
      const order = { restaurantId: rid, orderNumber: `ORD-${String(i + 1).padStart(4, '0')}`, orderType,
        tableId: table?._id || null, tableNumber: table?.tableNumber || 0, customerId: customer, customerName: cust?.name || 'Walk-in', customerPhone: cust?.phone || '',
        items: sel, subtotal, deliveryCharge, total: subtotal + deliveryCharge, status,
        tableType: orderType === 'dine_in' ? 'dine_in' : orderType === 'counter' ? 'counter' : 'dine_in', isTakeaway: orderType === 'counter',
        payment: { method: rand(payMethods), status: status === 'cancelled' ? 'pending' : 'paid', amount: (subtotal + deliveryCharge) * 100, currency: 'INR', attempts: 1, paidAt: status !== 'cancelled' ? createdAt : undefined },
        estimatedTime: randInt(5, 15), moodSelected: rand(moods), appliedOffer: { discountAmount: 0 }, isReviewed: false, source: 'direct', createdAt, updatedAt: new Date(createdAt.getTime() + randInt(8, 30) * 60000), __v: 0 };
      if (orderType === 'delivery') order.delivery = { address: rand(ADDRESSES), phone: cust?.phone || '9820000000', distanceKm: randInt(1, 5), estimatedDeliveryMinutes: randInt(15, 35) };
      if (['preparing','ready','served','delivered'].includes(status)) order.preparingAt = new Date(createdAt.getTime() + 2 * 60000);
      if (['ready','served','delivered'].includes(status)) order.readyAt = new Date(createdAt.getTime() + randInt(5, 12) * 60000);
      orders.push(order);
    }
    await db.collection('orders').insertMany(orders);
    console.log('4. Orders → 150');

    const served = orders.filter(o => o.status === 'served' || o.status === 'delivered'); let reviewN = 0;
    for (const o of served.slice(0, 40)) {
      const order = await db.collection('orders').findOne({ restaurantId: rid, orderNumber: o.orderNumber }); if (!order) continue;
      const stars = rand([3,4,4,4,5,5,5,5,2,1]);
      await db.collection('reviews').updateOne({ orderId: order._id }, { $setOnInsert: {
        orderId: order._id, restaurantId: rid, customerName: o.customerName, customerPhone: o.customerPhone, sessionId: order._id.toString(), customerId: order.customerId,
        dishRatings: o.items.slice(0, 2).map(it => ({ menuItemId: it.menuItemId, menuItemName: it.name, stars: Math.min(5, Math.max(1, stars + randInt(-1, 1))),
          comment: rand(['Best sandwich in Kandivali!','Loved the cheese grill','Could be better','Perfect','A bit cold','Fresh and tasty','Will order again','Too spicy','Quick and yummy','']) })),
        status: rand(['approved','approved','approved','pending']), ownerReply: stars >= 4 ? rand(['Thank you!','We appreciate your feedback!',null]) : null,
        ownerRepliedAt: stars >= 4 ? new Date() : null, createdAt: o.createdAt, updatedAt: o.updatedAt, __v: 0 } }, { upsert: true });
      reviewN++;
    }
    console.log(`5. Reviews → ${reviewN}`);

    const cats = ['cold_food','wrong_order','late_delivery','quality','rude_staff','overcharged','hygiene','missing_items'];
    const descs = ['Sandwich arrived cold','Got wrong toast','Delivery was slow','Quality below expectations','Staff was rude','Charged more than menu price','Hygiene concern','Slice was missing']; let compN = 0;
    for (let i = 0; i < Math.min(8, served.slice(40, 48).length); i++) {
      const order = await db.collection('orders').findOne({ restaurantId: rid, orderNumber: served.slice(40, 48)[i].orderNumber }); if (!order) continue;
      await db.collection('complaints').updateOne({ orderId: order._id }, { $setOnInsert: {
        orderId: order._id, restaurantId: rid, category: cats[i], description: descs[i], status: rand(['open','investigating','resolved','resolved','resolved']),
        ownerResponse: i < 4 ? 'We apologize and will do better.' : null, priority: i < 2 ? 'urgent' : 'normal',
        resolvedAt: i < 5 ? daysAgo(randInt(0, 5)) : null, resolutionType: i < 5 ? rand(['apology','refund','no_action']) : null, createdAt: order.createdAt, updatedAt: new Date(), __v: 0 } }, { upsert: true });
      compN++;
    }
    console.log(`6. Complaints → ${compN}`);

    for (let d = 0; d < 30; d++) {
      const shiftDate = daysAgo(d); shiftDate.setHours(0, 0, 0, 0);
      const dayOrders = orders.filter(o => new Date(o.createdAt).toDateString() === shiftDate.toDateString());
      const revenue = dayOrders.reduce((s, o) => s + (o.status !== 'cancelled' ? o.total : 0), 0);
      const cash = Math.floor(revenue * 0.6), upi = Math.floor(revenue * 0.35), card = revenue - cash - upi;
      await db.collection('shiftreports').updateOne({ restaurantId: rid, shiftDate }, { $setOnInsert: {
        restaurantId: rid, shiftDate, openedAt: new Date(shiftDate.getTime() + 8 * 3600000), closedAt: new Date(shiftDate.getTime() + 22 * 3600000),
        closedByName: 'Priya Sharma', paymentSummary: { cash: { expected: cash, actual: cash - randInt(-40, 40), variance: randInt(-40, 40) }, card: { total: card }, upi: { total: upi }, online: { total: 0 } },
        totalOrders: dayOrders.length, totalRevenue: revenue, cancelledOrders: dayOrders.filter(o => o.status === 'cancelled').length,
        cancelledAmount: dayOrders.filter(o => o.status === 'cancelled').reduce((s, o) => s + o.total, 0), notes: d === 0 ? 'Busy morning — ran low on bread & butter' : '', createdAt: shiftDate, updatedAt: shiftDate, __v: 0 } }, { upsert: true });
    }
    console.log('8. Shift reports → 30');
  }

  for (const ing of INGREDIENTS) await db.collection('ingredients').updateOne({ restaurantId: rid, name: ing.name }, {
    $set: { currentStock: ing.currentStock, minimumStock: ing.minimumStock, costPerUnit: ing.costPerUnit, expiryDate: ing.expiryDate || null, category: ing.category, unit: ing.unit, isActive: true, updatedAt: new Date() },
    $setOnInsert: { restaurantId: rid, name: ing.name, createdAt: new Date(), __v: 0 } }, { upsert: true });
  console.log(`7. Ingredients → ${INGREDIENTS.length} (veg)`);

  console.log('\n✓ Hira showcase data ready. Plan: Custom — Full Suite. isTestStore=true.');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
