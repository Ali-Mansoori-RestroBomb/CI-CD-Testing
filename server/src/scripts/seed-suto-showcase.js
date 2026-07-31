/**
 * SUTO Coffee brain showcase seeder — full-feature CUSTOM plan + synthetic data
 * so every AI-brain feature has something to show. Tailored to SUTO (PURE VEG,
 * burger/pizza/pasta/fries/maggi): veg-only ingredients matching the menu,
 * Mumbai (Kandivali) addresses, orders from SUTO's real menu.
 *
 *   node src/scripts/seed-suto-showcase.js           # DRY RUN
 *   node src/scripts/seed-suto-showcase.js --apply   # write to (production) DB
 *   node src/scripts/seed-suto-showcase.js --apply --force   # re-seed even if orders exist
 *
 * isTestStore:true → keeps synthetic data out of platform billing/health/alert
 * crons; does NOT affect owner dashboard / brain pages.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const RID = '6a3107d0c8ff0abe020206ee'; // SUTO Coffee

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

const soon = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return d; };
const INGREDIENTS = [
  // LOW STOCK
  { name: 'Burger Buns', unit: 'piece', currentStock: 12, minimumStock: 50, costPerUnit: 14, expiryDate: soon(2), category: 'Bakery' },
  { name: 'Veg Patty (Aloo Tikki)', unit: 'piece', currentStock: 8, minimumStock: 40, costPerUnit: 22, expiryDate: soon(3), category: 'Frozen' },
  { name: 'Paneer', unit: 'kg', currentStock: 1.5, minimumStock: 5, costPerUnit: 360, expiryDate: soon(2), category: 'Dairy' },
  { name: 'Mozzarella', unit: 'kg', currentStock: 0.6, minimumStock: 4, costPerUnit: 580, expiryDate: soon(3), category: 'Dairy' },
  { name: 'Pizza Base', unit: 'piece', currentStock: 9, minimumStock: 30, costPerUnit: 28, expiryDate: soon(4), category: 'Bakery' },
  { name: 'Cheese Slices', unit: 'piece', currentStock: 20, minimumStock: 80, costPerUnit: 8, expiryDate: soon(6), category: 'Dairy' },
  // EXPIRING SOON
  { name: 'Tortilla Wraps', unit: 'piece', currentStock: 25, minimumStock: 20, costPerUnit: 16, expiryDate: soon(1), category: 'Bakery' },
  { name: 'Sweet Corn', unit: 'kg', currentStock: 3, minimumStock: 2, costPerUnit: 90, expiryDate: soon(1), category: 'Produce' },
  { name: 'Button Mushroom', unit: 'kg', currentStock: 2.5, minimumStock: 1, costPerUnit: 220, expiryDate: soon(1), category: 'Produce' },
  { name: 'Garlic Bread Loaf', unit: 'piece', currentStock: 10, minimumStock: 6, costPerUnit: 35, expiryDate: soon(2), category: 'Bakery' },
  // HEALTHY
  { name: 'Potato', unit: 'kg', currentStock: 25, minimumStock: 8, costPerUnit: 28, category: 'Produce' },
  { name: 'Pasta (Penne)', unit: 'kg', currentStock: 12, minimumStock: 4, costPerUnit: 120, category: 'Dry Goods' },
  { name: 'Maggi Noodles', unit: 'piece', currentStock: 120, minimumStock: 40, costPerUnit: 14, category: 'Dry Goods' },
  { name: 'Cheddar Cheese', unit: 'kg', currentStock: 4, minimumStock: 1.5, costPerUnit: 650, expiryDate: soon(9), category: 'Dairy' },
  { name: 'Refined Flour (Maida)', unit: 'kg', currentStock: 15, minimumStock: 5, costPerUnit: 45, category: 'Dry Goods' },
  { name: 'Bell Peppers', unit: 'kg', currentStock: 6, minimumStock: 2, costPerUnit: 90, expiryDate: soon(6), category: 'Produce' },
  { name: 'Broccoli', unit: 'kg', currentStock: 4, minimumStock: 1.5, costPerUnit: 160, expiryDate: soon(5), category: 'Produce' },
  { name: 'Jalapeno', unit: 'kg', currentStock: 3, minimumStock: 1, costPerUnit: 320, expiryDate: soon(8), category: 'Produce' },
  { name: 'Schezwan Sauce', unit: 'litre', currentStock: 5, minimumStock: 2, costPerUnit: 220, category: 'Sauces' },
  { name: 'Peri Peri Seasoning', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 700, category: 'Spices' },
  { name: 'Pizza/Pasta Sauce', unit: 'litre', currentStock: 8, minimumStock: 3, costPerUnit: 110, category: 'Sauces' },
  { name: 'Chocolate (Brownie)', unit: 'kg', currentStock: 4, minimumStock: 1.5, costPerUnit: 480, category: 'Bakery' },
];

const ADDRESSES = [
  'Mahavir Nagar, Kandivali West', 'Panchsheel Garden, Kandivali West', 'Charkop, Kandivali West',
  'Thakur Village, Kandivali East', 'IC Colony, Borivali West', 'Link Road, Malad West', 'Mindspace, Malad West',
];
function rand(a) { return a[Math.floor(Math.random() * a.length)]; }
function randInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
function daysAgo(n) { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(randInt(11, 23), randInt(0, 59)); return d; }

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

  console.log(`\n🧠 SUTO showcase  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}${FORCE ? ' [FORCE]' : ''}`);
  console.log(`   ${restaurant.name} · ${menuItems.length} items · ${existingOrders} existing orders\n`);

  if (!APPLY) {
    console.log('Plan → custom + ALL features  ·  5 staff  ·  30 customers');
    console.log(`Orders/reviews/complaints/shiftreports → ${seedTxnData ? '150 / 40 / 8 / 30' : 'SKIP (orders exist; --force)'}`);
    console.log('Ingredients → 22 veg (low/expiring/healthy → inventory alerts)');
    console.log('\n--- DRY RUN. Re-run with --apply.');
    await mongoose.disconnect(); process.exit(0);
  }

  await db.collection('restaurants').updateOne({ _id: rid }, { $set: {
    'plan.tier': 'custom', 'plan.isActive': true, 'plan.featureOverrides': ALL_FEATURES,
    'plan.customLabel': 'Custom — Full Suite (Showcase)', 'plan.currentPeriodEndsAt': new Date('2027-12-31'),
    'settings.takeawayEnabled': true, 'settings.deliveryEnabled': true, 'settings.cafeMode': true,
    'settings.upsell': { enabled: true, aggressiveness: 'active', maxSuggestionsPerOrder: 3 },
    segment: 'cafe', isTestStore: true,
  } });
  console.log('1. Plan → custom + ALL features (active)');

  const hash = bcrypt.hashSync('demo123', 10);
  const staffData = [
    { name: 'Priya Sharma', email: 'priya@suto-demo.com', role: 'manager' },
    { name: 'Rajesh Kumar', email: 'rajesh@suto-demo.com', role: 'kitchen' },
    { name: 'Anita Patel', email: 'anita@suto-demo.com', role: 'cashier' },
    { name: 'Vikram Singh', email: 'vikram@suto-demo.com', role: 'supervisor' },
    { name: 'Meena Nair', email: 'meena@suto-demo.com', role: 'captain' },
  ];
  for (const s of staffData) await db.collection('staffs').updateOne({ restaurantId: rid, email: s.email },
    { $setOnInsert: { ...s, restaurantId: rid, passwordHash: hash, isActive: true, createdAt: new Date(), updatedAt: new Date() } }, { upsert: true });
  console.log(`2. Staff → ${staffData.length}`);

  const names = ['Amit Verma','Sneha Gupta','Rohit Joshi','Kavita Reddy','Deepak Mehta','Neha Kapoor','Sanjay Iyer','Pooja Bansal','Arjun Nair','Divya Saxena','Manoj Tiwari','Ritu Agarwal','Karan Bhatia','Simran Kaur','Vijay Deshmukh','Anjali Mishra','Suresh Pillai','Lakshmi Rao','Gaurav Khanna','Nandini Prasad','Rahul Sinha','Megha Kulkarni','Aditya Choudhary','Preeti Dutta','Nikhil Aggarwal','Swati Jain','Harish Pandey','Rashmi Hegde','Tushar Malhotra','Isha Bhatt'];
  const customerIds = [];
  for (let i = 0; i < names.length; i++) {
    const phone = `97${String(20000000 + i * 151).padStart(8, '0')}`;
    const orderCount = i < 5 ? randInt(8, 15) : i < 15 ? randInt(2, 6) : randInt(0, 1);
    const tags = []; if (i < 3) tags.push('birthday-month'); if (i % 4 === 0) tags.push('burger-lover'); if (i % 7 === 0) tags.push('weekend-regular');
    const r = await db.collection('customers').findOneAndUpdate({ restaurantId: rid, phone },
      { $setOnInsert: { restaurantId: rid, phone, name: names[i], firstSeenAt: daysAgo(randInt(30, 180)), createdAt: new Date(), updatedAt: new Date(), __v: 0 },
        $set: { lastSeenAt: daysAgo(i < 5 ? randInt(0, 7) : i < 15 ? randInt(3, 30) : randInt(30, 90)), orderCount, totalSpend: orderCount * randInt(200, 800), tags,
          notes: i < 3 ? [{ body: 'Regular — loves the Suto Special Burger', addedByName: 'Priya Sharma', timestamp: daysAgo(10) }] : [] } },
      { upsert: true, returnDocument: 'after' });
    customerIds.push(r._id);
  }
  console.log(`3. Customers → ${names.length}`);

  if (!seedTxnData) {
    console.log('4-9. Orders/reviews/complaints/shiftreports SKIPPED (orders exist; --force). Ingredients only.');
  } else {
    const statuses = ['served','served','served','served','served','delivered','cancelled','ready','preparing'];
    const payMethods = ['cash','cash','upi','upi','card'];
    const moods = ['happy','hungry','chill','adventurous','comfort',null,null,null];
    const orderTypes = ['dine_in','dine_in','counter','counter','counter','delivery','delivery'];
    const weighted = [];
    for (const m of menuItems) {
      const w = /burger|pizza|fries|maggi|special/i.test(m.name) ? 3 : /brownie|nachos|bao/i.test(m.category + m.name) ? 1 : 2;
      for (let k = 0; k < w; k++) weighted.push(m);
    }
    const orders = [];
    for (let i = 0; i < 150; i++) {
      const createdAt = daysAgo(60 - Math.floor((i / 150) * 60));
      const orderType = rand(orderTypes);
      const itemCount = randInt(1, 4); const sel = []; const used = new Set();
      for (let j = 0; j < itemCount; j++) {
        let it; do { it = rand(weighted); } while (used.has(it._id.toString()));
        used.add(it._id.toString()); const qty = randInt(1, 3);
        sel.push({ menuItemId: it._id, name: it.name, price: it.price, quantity: qty, source: j === 0 ? 'manual' : rand(['manual','manual','upsell','reorder']), preparedQty: qty, courseOrder: it.courseOrder || 5 });
      }
      const subtotal = sel.reduce((s, x) => s + x.price * x.quantity, 0);
      const deliveryCharge = orderType === 'delivery' && subtotal < 300 ? 40 : 0;
      const status = rand(statuses);
      const customer = rand(customerIds.slice(0, 20));
      const cust = await db.collection('customers').findOne({ _id: customer });
      const table = orderType === 'dine_in' ? rand(dineTables.length ? dineTables : [counterTable]) : orderType === 'counter' ? counterTable : null;
      const order = { restaurantId: rid, orderNumber: `ORD-${String(i + 1).padStart(4, '0')}`, orderType,
        tableId: table?._id || null, tableNumber: table?.tableNumber || 0, customerId: customer, customerName: cust?.name || 'Walk-in', customerPhone: cust?.phone || '',
        items: sel, subtotal, deliveryCharge, total: subtotal + deliveryCharge, status,
        tableType: orderType === 'dine_in' ? 'dine_in' : orderType === 'counter' ? 'counter' : 'dine_in', isTakeaway: orderType === 'counter',
        payment: { method: rand(payMethods), status: status === 'cancelled' ? 'pending' : 'paid', amount: (subtotal + deliveryCharge) * 100, currency: 'INR', attempts: 1, paidAt: status !== 'cancelled' ? createdAt : undefined },
        estimatedTime: randInt(8, 22), moodSelected: rand(moods), appliedOffer: { discountAmount: 0 }, isReviewed: false, source: 'direct', createdAt, updatedAt: new Date(createdAt.getTime() + randInt(10, 40) * 60000), __v: 0 };
      if (orderType === 'delivery') order.delivery = { address: rand(ADDRESSES), phone: cust?.phone || '9820000000', distanceKm: randInt(1, 6), estimatedDeliveryMinutes: randInt(20, 45) };
      if (['preparing','ready','served','delivered'].includes(status)) order.preparingAt = new Date(createdAt.getTime() + 3 * 60000);
      if (['ready','served','delivered'].includes(status)) order.readyAt = new Date(createdAt.getTime() + randInt(8, 18) * 60000);
      orders.push(order);
    }
    await db.collection('orders').insertMany(orders);
    console.log('4. Orders → 150');

    const served = orders.filter(o => o.status === 'served' || o.status === 'delivered');
    let reviewN = 0;
    for (const o of served.slice(0, 40)) {
      const order = await db.collection('orders').findOne({ restaurantId: rid, orderNumber: o.orderNumber });
      if (!order) continue;
      const stars = rand([3,4,4,4,5,5,5,5,2,1]);
      await db.collection('reviews').updateOne({ orderId: order._id }, { $setOnInsert: {
        orderId: order._id, restaurantId: rid, customerName: o.customerName, customerPhone: o.customerPhone,
        sessionId: order._id.toString(), customerId: order.customerId,
        dishRatings: o.items.slice(0, 2).map(it => ({ menuItemId: it.menuItemId, menuItemName: it.name, stars: Math.min(5, Math.max(1, stars + randInt(-1, 1))),
          comment: rand(['Best burger in Kandivali!','Loved the Suto special','Could be better','Perfect','A bit cold','Amazing flavors','Will order again','Too spicy','Fresh and delicious','']) })),
        status: rand(['approved','approved','approved','pending']), ownerReply: stars >= 4 ? rand(['Thank you! Glad you enjoyed it.','We appreciate your feedback!',null]) : null,
        ownerRepliedAt: stars >= 4 ? new Date() : null, createdAt: o.createdAt, updatedAt: o.updatedAt, __v: 0 } }, { upsert: true });
      reviewN++;
    }
    console.log(`5. Reviews → ${reviewN}`);

    const cats = ['cold_food','wrong_order','late_delivery','quality','rude_staff','overcharged','hygiene','missing_items'];
    const descs = ['Burger arrived cold','Received wrong pizza','Delivery took over an hour','Quality below expectations','Staff was rude at counter','Charged more than menu price','Hygiene concern','Fries were missing'];
    let compN = 0;
    for (let i = 0; i < Math.min(8, served.slice(40, 48).length); i++) {
      const order = await db.collection('orders').findOne({ restaurantId: rid, orderNumber: served.slice(40, 48)[i].orderNumber });
      if (!order) continue;
      await db.collection('complaints').updateOne({ orderId: order._id }, { $setOnInsert: {
        orderId: order._id, restaurantId: rid, category: cats[i], description: descs[i], status: rand(['open','investigating','resolved','resolved','resolved']),
        ownerResponse: i < 4 ? 'We apologize and will ensure this doesn\'t happen again.' : null, priority: i < 2 ? 'urgent' : 'normal',
        resolvedAt: i < 5 ? daysAgo(randInt(0, 5)) : null, resolutionType: i < 5 ? rand(['apology','refund','no_action']) : null, createdAt: order.createdAt, updatedAt: new Date(), __v: 0 } }, { upsert: true });
      compN++;
    }
    console.log(`6. Complaints → ${compN}`);

    for (let d = 0; d < 30; d++) {
      const shiftDate = daysAgo(d); shiftDate.setHours(0, 0, 0, 0);
      const dayOrders = orders.filter(o => new Date(o.createdAt).toDateString() === shiftDate.toDateString());
      const revenue = dayOrders.reduce((s, o) => s + (o.status !== 'cancelled' ? o.total : 0), 0);
      const cash = Math.floor(revenue * 0.5), upi = Math.floor(revenue * 0.4), card = revenue - cash - upi;
      await db.collection('shiftreports').updateOne({ restaurantId: rid, shiftDate }, { $setOnInsert: {
        restaurantId: rid, shiftDate, openedAt: new Date(shiftDate.getTime() + 11 * 3600000), closedAt: new Date(shiftDate.getTime() + 84600000 * 0.27 + 23 * 3600000),
        closedByName: 'Priya Sharma', paymentSummary: { cash: { expected: cash, actual: cash - randInt(-50, 50), variance: randInt(-50, 50) }, card: { total: card }, upi: { total: upi }, online: { total: 0 } },
        totalOrders: dayOrders.length, totalRevenue: revenue, cancelledOrders: dayOrders.filter(o => o.status === 'cancelled').length,
        cancelledAmount: dayOrders.filter(o => o.status === 'cancelled').reduce((s, o) => s + o.total, 0), notes: d === 0 ? 'Busy evening — ran low on buns & mozzarella' : '', createdAt: shiftDate, updatedAt: shiftDate, __v: 0 } }, { upsert: true });
    }
    console.log('8. Shift reports → 30');
  }

  for (const ing of INGREDIENTS) await db.collection('ingredients').updateOne({ restaurantId: rid, name: ing.name }, {
    $set: { currentStock: ing.currentStock, minimumStock: ing.minimumStock, costPerUnit: ing.costPerUnit, expiryDate: ing.expiryDate || null, category: ing.category, unit: ing.unit, isActive: true, updatedAt: new Date() },
    $setOnInsert: { restaurantId: rid, name: ing.name, createdAt: new Date(), __v: 0 } }, { upsert: true });
  console.log(`7. Ingredients → ${INGREDIENTS.length} (veg)`);

  console.log('\n✓ SUTO showcase data ready. Plan: Custom — Full Suite. isTestStore=true.');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
