/**
 * K-Town brain showcase seeder — upgrades the plan to a full-feature CUSTOM plan
 * and seeds realistic synthetic data so every AI-brain feature has something to show.
 *
 * Tailored to K-Town (PURE VEG, Mahavir Nagar Kandivali W): veg-only ingredients
 * that match the momo / dim-sum / hot-dog menu, Mumbai delivery addresses, and
 * orders built from K-Town's real menu items.
 *
 *   node src/scripts/seed-ktown-showcase.js           # DRY RUN — current state + plan
 *   node src/scripts/seed-ktown-showcase.js --apply   # write to (production) DB
 *
 * Seeds (orders/reviews/complaints/shiftreports only when none exist yet, unless --force):
 *   plan → custom + ALL features  ·  5 staff  ·  30 customers  ·  150 orders/60d
 *   40 reviews  ·  8 complaints  ·  22 veg ingredients (low/expiring/healthy)  ·  30 shift reports
 *
 * Marks isTestStore:true (keeps synthetic data out of platform billing/health/alerts;
 * does NOT affect the owner's dashboard or brain pages).
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

const APPLY = process.argv.includes('--apply');
const FORCE = process.argv.includes('--force');
const RID = '6a3101325da7ee4544d738d7'; // K-Town

// Full feature set — every plan-feature key true, unlimited tables/orders.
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

// Veg ingredients that fit K-Town (momos / dim sum / hot dogs / corn dogs).
const soon = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return d; };
const INGREDIENTS = [
  // LOW STOCK (currentStock < minimumStock) → drives reorder/inventory alerts
  { name: 'Refined Flour (Maida)', unit: 'kg', currentStock: 4, minimumStock: 12, costPerUnit: 45, category: 'Dry Goods' },
  { name: 'Paneer', unit: 'kg', currentStock: 1.5, minimumStock: 5, costPerUnit: 360, expiryDate: soon(2), category: 'Dairy' },
  { name: 'Mozzarella', unit: 'kg', currentStock: 0.5, minimumStock: 3, costPerUnit: 580, expiryDate: soon(3), category: 'Dairy' },
  { name: 'Sweet Corn', unit: 'kg', currentStock: 1, minimumStock: 4, costPerUnit: 90, expiryDate: soon(4), category: 'Produce' },
  { name: 'Veg Sausage', unit: 'kg', currentStock: 1.2, minimumStock: 4, costPerUnit: 240, expiryDate: soon(5), category: 'Frozen' },
  { name: 'Hot Dog Buns', unit: 'piece', currentStock: 14, minimumStock: 40, costPerUnit: 12, expiryDate: soon(2), category: 'Bakery' },
  // EXPIRING SOON
  { name: 'Cabbage', unit: 'kg', currentStock: 6, minimumStock: 3, costPerUnit: 30, expiryDate: soon(1), category: 'Produce' },
  { name: 'Button Mushroom', unit: 'kg', currentStock: 3, minimumStock: 2, costPerUnit: 220, expiryDate: soon(1), category: 'Produce' },
  { name: 'Spinach', unit: 'kg', currentStock: 2, minimumStock: 1, costPerUnit: 60, expiryDate: soon(1), category: 'Produce' },
  { name: 'Edamame', unit: 'kg', currentStock: 2.5, minimumStock: 1, costPerUnit: 420, expiryDate: soon(2), category: 'Frozen' },
  // HEALTHY STOCK
  { name: 'Cheddar Cheese', unit: 'kg', currentStock: 4, minimumStock: 1.5, costPerUnit: 650, expiryDate: soon(9), category: 'Dairy' },
  { name: 'Cornmeal (Corn Dog Batter)', unit: 'kg', currentStock: 10, minimumStock: 3, costPerUnit: 70, category: 'Dry Goods' },
  { name: 'Ramen Noodles', unit: 'kg', currentStock: 8, minimumStock: 2, costPerUnit: 150, category: 'Dry Goods' },
  { name: 'Potato', unit: 'kg', currentStock: 18, minimumStock: 5, costPerUnit: 28, category: 'Produce' },
  { name: 'Broccoli', unit: 'kg', currentStock: 5, minimumStock: 2, costPerUnit: 160, expiryDate: soon(5), category: 'Produce' },
  { name: 'Water Chestnut', unit: 'kg', currentStock: 3, minimumStock: 1, costPerUnit: 180, category: 'Produce' },
  { name: 'Bell Peppers', unit: 'kg', currentStock: 6, minimumStock: 2, costPerUnit: 90, expiryDate: soon(6), category: 'Produce' },
  { name: 'Peri Peri Seasoning', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 700, category: 'Spices' },
  { name: 'Schezwan Sauce', unit: 'litre', currentStock: 5, minimumStock: 2, costPerUnit: 220, category: 'Sauces' },
  { name: 'Garlic Chilli Sauce', unit: 'litre', currentStock: 4, minimumStock: 2, costPerUnit: 240, category: 'Sauces' },
  { name: 'Jalapeno', unit: 'kg', currentStock: 3, minimumStock: 1, costPerUnit: 320, expiryDate: soon(8), category: 'Produce' },
  { name: 'Butter', unit: 'kg', currentStock: 6, minimumStock: 2, costPerUnit: 520, expiryDate: soon(12), category: 'Dairy' },
];

const ADDRESSES = [
  'Mahavir Nagar, Kandivali West', 'Thakur Village, Kandivali East', 'Charkop, Kandivali West',
  'IC Colony, Borivali West', 'Shimpoli, Borivali West', 'Mindspace, Malad West', 'Link Road, Malad West',
];

function rand(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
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

  console.log(`\n🧠 K-Town showcase  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}${FORCE ? ' [FORCE]' : ''}`);
  console.log(`   ${restaurant.name} · ${menuItems.length} menu items · ${tables.length} tables · ${existingOrders} existing orders\n`);

  const seedTxnData = existingOrders === 0 || FORCE;

  if (!APPLY) {
    console.log('Plan      → tier=custom, isActive=true, ALL features on, label "Custom — Full Suite (Showcase)"');
    console.log('Staff     → 5 (manager/kitchen/cashier/supervisor/captain, pw demo123)');
    console.log('Customers → 30 (varied recency/spend → repeat + churn signals)');
    console.log(`Orders    → ${seedTxnData ? '150 over 60 days (from K-Town menu, dine-in/counter/delivery)' : 'SKIP (orders already exist; use --force)'}`);
    console.log(`Reviews   → ${seedTxnData ? '40 with dish ratings + owner replies' : 'SKIP'}`);
    console.log(`Complaints→ ${seedTxnData ? '8 across categories' : 'SKIP'}`);
    console.log('Inventory → 22 veg ingredients (low-stock + expiring + healthy → alerts)');
    console.log(`Shift rpts→ ${seedTxnData ? '30 daily reports' : 'SKIP'}`);
    console.log('\n--- DRY RUN. Nothing written. Re-run with --apply.');
    await mongoose.disconnect(); process.exit(0);
  }

  // ── 1. Plan + settings ──
  await db.collection('restaurants').updateOne({ _id: rid }, {
    $set: {
      'plan.tier': 'custom',
      'plan.isActive': true,
      'plan.featureOverrides': ALL_FEATURES,
      'plan.customLabel': 'Custom — Full Suite (Showcase)',
      'plan.currentPeriodEndsAt': new Date('2027-12-31'),
      'settings.takeawayEnabled': true,
      'settings.deliveryEnabled': true,
      'settings.cafeMode': true,
      'settings.upsell': { enabled: true, aggressiveness: 'active', maxSuggestionsPerOrder: 3 },
      segment: 'cafe',
      isTestStore: true,
    },
  });
  console.log('1. Plan → custom + ALL features (active)');

  // ── 2. Staff ──
  const hash = bcrypt.hashSync('demo123', 10);
  const staffData = [
    { name: 'Priya Sharma', email: 'priya@ktown-demo.com', role: 'manager' },
    { name: 'Rajesh Kumar', email: 'rajesh@ktown-demo.com', role: 'kitchen' },
    { name: 'Anita Patel', email: 'anita@ktown-demo.com', role: 'cashier' },
    { name: 'Vikram Singh', email: 'vikram@ktown-demo.com', role: 'supervisor' },
    { name: 'Meena Nair', email: 'meena@ktown-demo.com', role: 'captain' },
  ];
  for (const s of staffData) {
    await db.collection('staffs').updateOne({ restaurantId: rid, email: s.email },
      { $setOnInsert: { ...s, restaurantId: rid, passwordHash: hash, isActive: true, createdAt: new Date(), updatedAt: new Date() } },
      { upsert: true });
  }
  console.log(`2. Staff → ${staffData.length}`);

  // ── 3. Customers ──
  const customerNames = [
    'Amit Verma', 'Sneha Gupta', 'Rohit Joshi', 'Kavita Reddy', 'Deepak Mehta',
    'Neha Kapoor', 'Sanjay Iyer', 'Pooja Bansal', 'Arjun Nair', 'Divya Saxena',
    'Manoj Tiwari', 'Ritu Agarwal', 'Karan Bhatia', 'Simran Kaur', 'Vijay Deshmukh',
    'Anjali Mishra', 'Suresh Pillai', 'Lakshmi Rao', 'Gaurav Khanna', 'Nandini Prasad',
    'Rahul Sinha', 'Megha Kulkarni', 'Aditya Choudhary', 'Preeti Dutta', 'Nikhil Aggarwal',
    'Swati Jain', 'Harish Pandey', 'Rashmi Hegde', 'Tushar Malhotra', 'Isha Bhatt',
  ];
  const customerIds = [];
  for (let i = 0; i < customerNames.length; i++) {
    const phone = `98${String(20000000 + i * 137).padStart(8, '0')}`;
    const orderCount = i < 5 ? randInt(8, 15) : i < 15 ? randInt(2, 6) : randInt(0, 1);
    const totalSpend = orderCount * randInt(200, 800);
    const lastSeenDays = i < 5 ? randInt(0, 7) : i < 15 ? randInt(3, 30) : randInt(30, 90);
    const tags = [];
    if (i < 3) tags.push('birthday-month');
    if (i % 4 === 0) tags.push('momo-lover');
    if (i % 7 === 0) tags.push('weekend-regular');
    const result = await db.collection('customers').findOneAndUpdate({ restaurantId: rid, phone },
      { $setOnInsert: { restaurantId: rid, phone, name: customerNames[i], firstSeenAt: daysAgo(randInt(30, 180)), createdAt: new Date(), updatedAt: new Date(), __v: 0 },
        $set: { lastSeenAt: daysAgo(lastSeenDays), orderCount, totalSpend, tags, notes: i < 3 ? [{ body: 'Regular — loves the cheese momos', addedByName: 'Priya Sharma', timestamp: daysAgo(10) }] : [] } },
      { upsert: true, returnDocument: 'after' });
    customerIds.push(result._id);
  }
  console.log(`3. Customers → ${customerNames.length}`);

  // ── 4. Orders ──
  if (!seedTxnData) {
    console.log('4-9. Orders/reviews/complaints/shiftreports SKIPPED (orders exist; use --force). Seeding ingredients only.');
  } else {
    const ORDER_COUNT = 150;
    const statuses = ['served', 'served', 'served', 'served', 'served', 'delivered', 'cancelled', 'ready', 'preparing'];
    const payMethods = ['cash', 'cash', 'upi', 'upi', 'card'];
    const moods = ['happy', 'hungry', 'chill', 'adventurous', 'comfort', null, null, null];
    const orderTypes = ['dine_in', 'dine_in', 'dine_in', 'counter', 'counter', 'counter', 'delivery'];
    // Weight popular items (momos / bestsellers) higher
    const weighted = [];
    for (const m of menuItems) {
      const w = /momo|cheese|hatke|ramen|boom/i.test(m.name) ? 3 : /dim sum|broccoli|mushroom|thai/i.test(m.category + m.name) ? 1 : 2;
      for (let k = 0; k < w; k++) weighted.push(m);
    }

    const orders = [];
    for (let i = 0; i < ORDER_COUNT; i++) {
      const orderNum = existingOrders + i + 1;
      const dayOffset = Math.floor((i / ORDER_COUNT) * 60);
      const createdAt = daysAgo(60 - dayOffset);
      const orderType = rand(orderTypes);
      const itemCount = randInt(1, 4);
      const selectedItems = []; const usedIds = new Set();
      for (let j = 0; j < itemCount; j++) {
        let item; do { item = rand(weighted); } while (usedIds.has(item._id.toString()));
        usedIds.add(item._id.toString());
        const qty = randInt(1, 3);
        selectedItems.push({ menuItemId: item._id, name: item.name, price: item.price, quantity: qty,
          source: j === 0 ? 'manual' : rand(['manual', 'manual', 'upsell', 'reorder']), preparedQty: qty, courseOrder: item.courseOrder || 5 });
      }
      const subtotal = selectedItems.reduce((s, it) => s + it.price * it.quantity, 0);
      const deliveryCharge = orderType === 'delivery' ? 40 : 0;
      const status = rand(statuses);
      const customer = rand(customerIds.slice(0, 20));
      const custDoc = await db.collection('customers').findOne({ _id: customer });
      const table = orderType === 'dine_in' ? rand(dineTables.length ? dineTables : [counterTable]) : orderType === 'counter' ? counterTable : null;
      const order = {
        restaurantId: rid, orderNumber: `ORD-${String(orderNum).padStart(4, '0')}`, orderType,
        tableId: table?._id || null, tableNumber: table?.tableNumber || 0,
        customerId: customer, customerName: custDoc?.name || 'Walk-in', customerPhone: custDoc?.phone || '',
        items: selectedItems, subtotal, deliveryCharge, total: subtotal + deliveryCharge, status,
        tableType: orderType === 'dine_in' ? 'dine_in' : orderType === 'counter' ? 'counter' : 'dine_in',
        isTakeaway: orderType === 'counter',
        payment: { method: rand(payMethods), status: status === 'cancelled' ? 'pending' : 'paid', amount: (subtotal + deliveryCharge) * 100, currency: 'INR', attempts: 1, paidAt: status !== 'cancelled' ? createdAt : undefined },
        estimatedTime: randInt(8, 22), moodSelected: rand(moods), appliedOffer: { discountAmount: 0 },
        isReviewed: false, source: 'direct', createdAt, updatedAt: new Date(createdAt.getTime() + randInt(10, 40) * 60000), __v: 0,
      };
      if (orderType === 'delivery') order.delivery = { address: rand(ADDRESSES), phone: custDoc?.phone || '9820000000', distanceKm: randInt(1, 6), estimatedDeliveryMinutes: randInt(20, 45) };
      if (['preparing', 'ready', 'served', 'delivered'].includes(status)) order.preparingAt = new Date(createdAt.getTime() + 3 * 60000);
      if (['ready', 'served', 'delivered'].includes(status)) order.readyAt = new Date(createdAt.getTime() + randInt(8, 18) * 60000);
      orders.push(order);
    }
    await db.collection('orders').insertMany(orders);
    console.log(`4. Orders → ${ORDER_COUNT}`);

    // ── 5. Reviews ──
    const served = orders.filter(o => o.status === 'served' || o.status === 'delivered');
    const reviewOrders = served.slice(0, 40);
    let reviewN = 0;
    for (const o of reviewOrders) {
      const order = await db.collection('orders').findOne({ restaurantId: rid, orderNumber: o.orderNumber });
      if (!order) continue;
      const stars = rand([3, 4, 4, 4, 5, 5, 5, 5, 2, 1]);
      const doc = {
        orderId: order._id, restaurantId: rid, customerName: o.customerName || 'Anonymous', customerPhone: o.customerPhone,
        sessionId: order.sessionId?.toString() || order._id.toString(), customerId: order.customerId,
        dishRatings: o.items.slice(0, 2).map(it => ({ menuItemId: it.menuItemId, menuItemName: it.name,
          stars: Math.min(5, Math.max(1, stars + randInt(-1, 1))),
          comment: rand(['Best momos in Kandivali!', 'Loved the cheese boom blast', 'Could be better', 'Perfect', 'A bit cold', 'Amazing flavors', 'Will order again', 'Too spicy', 'Fresh and delicious', '']) })),
        status: rand(['approved', 'approved', 'approved', 'pending']),
        ownerReply: stars >= 4 ? rand(['Thank you! Glad you enjoyed it.', 'We appreciate your feedback!', null]) : null,
        ownerRepliedAt: stars >= 4 ? new Date() : null, createdAt: o.createdAt, updatedAt: o.updatedAt, __v: 0,
      };
      await db.collection('reviews').updateOne({ orderId: doc.orderId }, { $setOnInsert: doc }, { upsert: true });
      reviewN++;
    }
    console.log(`5. Reviews → ${reviewN}`);

    // ── 6. Complaints ──
    const cats = ['cold_food', 'wrong_order', 'late_delivery', 'quality', 'rude_staff', 'overcharged', 'hygiene', 'missing_items'];
    const descs = ['Momos arrived cold', 'Received wrong dim sum', 'Delivery took over an hour', 'Quality below expectations', 'Staff was rude at counter', 'Charged more than menu price', 'Hygiene concern at counter', 'One corn dog was missing'];
    const compOrders = served.slice(40, 48); let compN = 0;
    for (let i = 0; i < Math.min(8, compOrders.length); i++) {
      const order = await db.collection('orders').findOne({ restaurantId: rid, orderNumber: compOrders[i].orderNumber });
      if (!order) continue;
      const doc = { orderId: order._id, restaurantId: rid, category: cats[i], description: descs[i],
        status: rand(['open', 'investigating', 'resolved', 'resolved', 'resolved']),
        ownerResponse: i < 4 ? 'We apologize and will ensure this doesn\'t happen again.' : null,
        priority: i < 2 ? 'urgent' : 'normal', resolvedAt: i < 5 ? daysAgo(randInt(0, 5)) : null,
        resolutionType: i < 5 ? rand(['apology', 'refund', 'no_action']) : null, createdAt: compOrders[i].createdAt, updatedAt: new Date(), __v: 0 };
      await db.collection('complaints').updateOne({ orderId: doc.orderId }, { $setOnInsert: doc }, { upsert: true });
      compN++;
    }
    console.log(`6. Complaints → ${compN}`);

    // ── 8. Shift reports ──
    for (let d = 0; d < 30; d++) {
      const shiftDate = daysAgo(d); shiftDate.setHours(0, 0, 0, 0);
      const dayOrders = orders.filter(o => new Date(o.createdAt).toDateString() === shiftDate.toDateString());
      const revenue = dayOrders.reduce((s, o) => s + (o.status !== 'cancelled' ? o.total : 0), 0);
      const cancelled = dayOrders.filter(o => o.status === 'cancelled').length;
      const cashRevenue = Math.floor(revenue * 0.5), upiRevenue = Math.floor(revenue * 0.4), cardRevenue = revenue - cashRevenue - upiRevenue;
      await db.collection('shiftreports').updateOne({ restaurantId: rid, shiftDate }, {
        $setOnInsert: { restaurantId: rid, shiftDate, openedAt: new Date(shiftDate.getTime() + 11 * 3600000), closedAt: new Date(shiftDate.getTime() + 23.5 * 3600000),
          closedByName: 'Priya Sharma',
          paymentSummary: { cash: { expected: cashRevenue, actual: cashRevenue - randInt(-50, 50), variance: randInt(-50, 50) }, card: { total: cardRevenue }, upi: { total: upiRevenue }, online: { total: 0 } },
          totalOrders: dayOrders.length, totalRevenue: revenue, cancelledOrders: cancelled,
          cancelledAmount: dayOrders.filter(o => o.status === 'cancelled').reduce((s, o) => s + o.total, 0),
          notes: d === 0 ? 'Busy evening — ran low on paneer & mozzarella' : '', createdAt: shiftDate, updatedAt: shiftDate, __v: 0 },
      }, { upsert: true });
    }
    console.log('8. Shift reports → 30');
  }

  // ── 7. Ingredients (always) ──
  for (const ing of INGREDIENTS) {
    await db.collection('ingredients').updateOne({ restaurantId: rid, name: ing.name }, {
      $set: { currentStock: ing.currentStock, minimumStock: ing.minimumStock, costPerUnit: ing.costPerUnit, expiryDate: ing.expiryDate || null, category: ing.category, unit: ing.unit, isActive: true, updatedAt: new Date() },
      $setOnInsert: { restaurantId: rid, name: ing.name, createdAt: new Date(), __v: 0 },
    }, { upsert: true });
  }
  console.log(`7. Ingredients → ${INGREDIENTS.length} (veg, low/expiring/healthy mix)`);

  console.log('\n✓ Showcase data ready. Plan: Custom — Full Suite. isTestStore=true.');
  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
