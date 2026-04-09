/**
 * Seed synthetic demo data for a restaurant.
 *
 * Usage:
 *   RESTAURANT_ID=69a9a9afd8c7faa0e4f76bf3 node src/scripts/seedDemoData.js
 *
 * What it does:
 *   1. Enables ALL plan features (sets tier to 'pro', featureOverrides all true)
 *   2. Seeds staff (manager, kitchen, cashier, supervisor, captain)
 *   3. Seeds customers (30 with varied order history)
 *   4. Seeds orders (150 across last 60 days — dine_in, counter, delivery)
 *   5. Seeds reviews (40 with dish ratings)
 *   6. Seeds complaints (8 across categories)
 *   7. Seeds ingredients (20 café ingredients)
 *   8. Seeds riders (3 delivery riders)
 *   9. Seeds shift reports (30 daily reports)
 */

import mongoose from 'mongoose';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';

dotenv.config();

const RESTAURANT_ID = process.env.RESTAURANT_ID;
if (!RESTAURANT_ID) {
  console.error('Set RESTAURANT_ID env var');
  process.exit(1);
}

await mongoose.connect(process.env.MONGODB_URI);
const db = mongoose.connection.db;
const rid = new mongoose.Types.ObjectId(RESTAURANT_ID);

console.log('Seeding demo data for restaurant:', RESTAURANT_ID);

// ── 1. Enable ALL features ──
console.log('\n1. Enabling all features...');
const allFeatures = {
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
  frequentItems: true, brainAsk: true, deadHourOffers: true,
};

await db.collection('restaurants').updateOne(
  { _id: rid },
  {
    $set: {
      'plan.tier': 'pro',
      'plan.isActive': true,
      'plan.featureOverrides': allFeatures,
      'plan.currentPeriodEndsAt': new Date('2027-12-31'),
      'settings.deliveryEnabled': true,
      'settings.roomServiceEnabled': true,
      'settings.takeawayEnabled': true,
      'settings.upsell': {
        enabled: true,
        aggressiveness: 'active',
        maxSuggestionsPerOrder: 3,
      },
      segment: 'cafe',
      isTestStore: true,
      printAgentToken: crypto.randomUUID(),
    },
  }
);
console.log('   All features enabled, plan set to pro');

// ── Helpers ──
function rand(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function randInt(min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; }
function daysAgo(n) { const d = new Date(); d.setDate(d.getDate() - n); d.setHours(randInt(9, 22), randInt(0, 59)); return d; }

// ── Get menu items ──
const menuItems = await db.collection('menuitems').find({ restaurantId: rid }).toArray();
if (menuItems.length === 0) {
  console.error('No menu items found! Run seedCafeMenu.js first.');
  process.exit(1);
}
console.log(`   Found ${menuItems.length} menu items`);

// ── Get tables ──
const tables = await db.collection('tables').find({ restaurantId: rid }).toArray();
const dineTables = tables.filter(t => t.tableType === 'dine_in' || (!t.tableType && t.label !== 'Counter Pickup'));
const counterTable = tables.find(t => t.tableType === 'counter') || tables[0];
console.log(`   Found ${tables.length} tables (${dineTables.length} dine-in)`);

// ── 2. Seed Staff ──
console.log('\n2. Seeding staff...');
const hash = bcrypt.hashSync('demo123', 10);
const staffData = [
  { name: 'Priya Sharma', email: 'priya@demo.com', role: 'manager' },
  { name: 'Rajesh Kumar', email: 'rajesh@demo.com', role: 'kitchen' },
  { name: 'Anita Patel', email: 'anita@demo.com', role: 'cashier' },
  { name: 'Vikram Singh', email: 'vikram@demo.com', role: 'supervisor' },
  { name: 'Meena Nair', email: 'meena@demo.com', role: 'captain' },
];

for (const s of staffData) {
  await db.collection('staffs').updateOne(
    { restaurantId: rid, email: s.email },
    { $setOnInsert: { ...s, restaurantId: rid, passwordHash: hash, isActive: true, createdAt: new Date(), updatedAt: new Date() } },
    { upsert: true }
  );
}
console.log(`   ${staffData.length} staff created/confirmed`);

// ── 3. Seed Customers ──
console.log('\n3. Seeding customers...');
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
  if (i % 4 === 0) tags.push('coffee-lover');
  if (i % 7 === 0) tags.push('weekend-regular');

  const result = await db.collection('customers').findOneAndUpdate(
    { restaurantId: rid, phone },
    {
      $setOnInsert: {
        restaurantId: rid,
        phone,
        name: customerNames[i],
        firstSeenAt: daysAgo(randInt(30, 180)),
        createdAt: new Date(),
        updatedAt: new Date(),
        __v: 0,
      },
      $set: {
        lastSeenAt: daysAgo(lastSeenDays),
        orderCount,
        totalSpend,
        tags,
        notes: i < 3 ? [{ body: 'Prefers window seat', addedByName: 'Priya Sharma', timestamp: daysAgo(10) }] : [],
      },
    },
    { upsert: true, returnDocument: 'after' }
  );
  customerIds.push(result._id);
}
console.log(`   ${customerNames.length} customers seeded`);

// ── 4. Seed Orders ──
console.log('\n4. Seeding orders...');
const existingOrderCount = await db.collection('orders').countDocuments({ restaurantId: rid });
const ORDER_COUNT = 150;
const statuses = ['served', 'served', 'served', 'served', 'served', 'delivered', 'cancelled', 'ready', 'preparing'];
const payMethods = ['cash', 'cash', 'cash', 'razorpay', 'manual'];
const moods = ['happy', 'hungry', 'chill', 'adventurous', 'comfort', null, null, null];
const orderTypes = ['dine_in', 'dine_in', 'dine_in', 'dine_in', 'counter', 'counter', 'delivery'];

const orders = [];
for (let i = 0; i < ORDER_COUNT; i++) {
  const orderNum = existingOrderCount + i + 1;
  const dayOffset = Math.floor((i / ORDER_COUNT) * 60); // spread over 60 days
  const createdAt = daysAgo(60 - dayOffset);
  const orderType = rand(orderTypes);
  const itemCount = randInt(1, 5);
  const selectedItems = [];
  const usedIds = new Set();

  for (let j = 0; j < itemCount; j++) {
    let item;
    do { item = rand(menuItems); } while (usedIds.has(item._id.toString()));
    usedIds.add(item._id.toString());
    const qty = randInt(1, 3);
    selectedItems.push({
      menuItemId: item._id,
      name: item.name,
      price: item.price,
      quantity: qty,
      source: j === 0 ? 'manual' : rand(['manual', 'manual', 'upsell', 'reorder']),
      preparedQty: qty,
      courseOrder: item.courseOrder || 1,
    });
  }

  const subtotal = selectedItems.reduce((s, it) => s + it.price * it.quantity, 0);
  const deliveryCharge = orderType === 'delivery' ? 40 : 0;
  const status = rand(statuses);
  const customer = rand(customerIds.slice(0, 20));
  const custDoc = await db.collection('customers').findOne({ _id: customer });
  const table = orderType === 'dine_in' ? rand(dineTables) : orderType === 'counter' ? counterTable : null;

  const order = {
    restaurantId: rid,
    orderNumber: `ORD-${String(orderNum).padStart(4, '0')}`,
    orderType,
    tableId: table?._id || null,
    tableNumber: table?.tableNumber || 0,
    customerId: customer,
    customerName: custDoc?.name || 'Walk-in',
    customerPhone: custDoc?.phone || '',
    items: selectedItems,
    subtotal,
    deliveryCharge,
    total: subtotal + deliveryCharge,
    status,
    tableType: orderType === 'dine_in' ? 'dine_in' : orderType === 'counter' ? 'counter' : 'dine_in',
    isTakeaway: orderType === 'counter',
    payment: {
      method: rand(payMethods),
      status: status === 'cancelled' ? 'pending' : 'paid',
      amount: (subtotal + deliveryCharge) * 100,
      currency: 'INR',
      attempts: 1,
      paidAt: status !== 'cancelled' ? createdAt : undefined,
    },
    estimatedTime: randInt(8, 25),
    moodSelected: rand(moods),
    appliedOffer: { discountAmount: 0 },
    isReviewed: false,
    source: 'direct',
    createdAt,
    updatedAt: new Date(createdAt.getTime() + randInt(10, 40) * 60000),
    __v: 0,
  };

  if (orderType === 'delivery') {
    order.delivery = {
      address: rand(['123 MG Road, Pune', '45 FC Road, Pune', '78 Koregaon Park, Pune', '22 Baner Road, Pune']),
      phone: custDoc?.phone || '9820000000',
      distanceKm: randInt(1, 8),
      estimatedDeliveryMinutes: randInt(25, 50),
    };
  }

  if (status === 'preparing' || status === 'ready' || status === 'served' || status === 'delivered') {
    order.preparingAt = new Date(createdAt.getTime() + 3 * 60000);
  }
  if (status === 'ready' || status === 'served' || status === 'delivered') {
    order.readyAt = new Date(createdAt.getTime() + randInt(8, 20) * 60000);
  }

  orders.push(order);
}

await db.collection('orders').insertMany(orders);
console.log(`   ${ORDER_COUNT} orders seeded (ORD-${String(existingOrderCount + 1).padStart(4, '0')} to ORD-${String(existingOrderCount + ORDER_COUNT).padStart(4, '0')})`);

// ── 5. Seed Reviews ──
console.log('\n5. Seeding reviews...');
const servedOrders = orders.filter(o => o.status === 'served' || o.status === 'delivered');
const reviewOrders = servedOrders.slice(0, 40);
const reviewDocs = reviewOrders.map(o => {
  // need the inserted order _id — we'll query by orderNumber
  const stars = rand([3, 4, 4, 4, 5, 5, 5, 5, 2, 1]);
  return {
    orderNumber: o.orderNumber,
    restaurantId: rid,
    customerName: o.customerName || 'Anonymous',
    customerPhone: o.customerPhone,
    dishRatings: o.items.slice(0, 2).map(it => ({
      menuItemId: it.menuItemId,
      menuItemName: it.name,
      stars: Math.min(5, Math.max(1, stars + randInt(-1, 1))),
      comment: rand([
        'Great taste!', 'Could be better', 'Loved it', 'Perfect', 'A bit cold',
        'Amazing flavors', 'Will order again', 'Too spicy', 'Fresh and delicious', '',
      ]),
    })),
    status: rand(['approved', 'approved', 'approved', 'pending']),
    ownerReply: stars >= 4 ? rand(['Thank you! Glad you enjoyed it.', 'We appreciate your feedback!', null]) : null,
    ownerRepliedAt: stars >= 4 ? new Date() : null,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    __v: 0,
  };
});

// Get inserted order IDs by orderNumber
for (const r of reviewDocs) {
  const order = await db.collection('orders').findOne({ restaurantId: rid, orderNumber: r.orderNumber });
  if (order) {
    r.orderId = order._id;
    r.sessionId = order.sessionId?.toString() || order._id.toString();
    r.customerId = order.customerId;
    delete r.orderNumber;
  }
}

const validReviews = reviewDocs.filter(r => r.orderId);
if (validReviews.length > 0) {
  // Avoid duplicate key on orderId
  for (const r of validReviews) {
    await db.collection('reviews').updateOne(
      { orderId: r.orderId },
      { $setOnInsert: r },
      { upsert: true }
    );
  }
}
console.log(`   ${validReviews.length} reviews seeded`);

// ── 6. Seed Complaints ──
console.log('\n6. Seeding complaints...');
const complaintCategories = ['cold_food', 'wrong_order', 'late_delivery', 'quality', 'rude_staff', 'overcharged', 'hygiene', 'missing_items'];
const complaintOrders = servedOrders.slice(40, 48);
const complaintDocs = [];

for (let i = 0; i < Math.min(8, complaintOrders.length); i++) {
  const o = complaintOrders[i];
  const order = await db.collection('orders').findOne({ restaurantId: rid, orderNumber: o.orderNumber });
  if (!order) continue;

  complaintDocs.push({
    orderId: order._id,
    restaurantId: rid,
    category: complaintCategories[i],
    description: rand([
      'Food arrived cold and unappetizing',
      'Received wrong items in the order',
      'Waited over an hour for delivery',
      'Quality was below expectations',
      'Staff was rude during billing',
      'Charged more than menu price',
      'Found hair in the food',
      'Two items were missing from the order',
    ]),
    status: rand(['open', 'investigating', 'resolved', 'resolved', 'resolved']),
    ownerResponse: i < 4 ? 'We apologize and will ensure this doesn\'t happen again.' : null,
    priority: i < 2 ? 'urgent' : 'normal',
    resolvedAt: i < 5 ? daysAgo(randInt(0, 5)) : null,
    resolutionType: i < 5 ? rand(['apology', 'refund', 'no_action']) : null,
    createdAt: o.createdAt,
    updatedAt: new Date(),
    __v: 0,
  });
}

if (complaintDocs.length > 0) {
  for (const c of complaintDocs) {
    await db.collection('complaints').updateOne(
      { orderId: c.orderId },
      { $setOnInsert: c },
      { upsert: true }
    );
  }
}
console.log(`   ${complaintDocs.length} complaints seeded`);

// ── 7. Seed Ingredients ──
console.log('\n7. Seeding ingredients...');
// Mix of healthy, low-stock, and expiring items to trigger inventory alerts
const soon = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return d; };
const ingredientData = [
  // LOW STOCK items (currentStock < minimumStock)
  { name: 'Whole Milk', unit: 'litre', currentStock: 3, minimumStock: 10, costPerUnit: 56, expiryDate: soon(4), category: 'Dairy' },
  { name: 'Mozzarella', unit: 'kg', currentStock: 0.5, minimumStock: 2, costPerUnit: 580, expiryDate: soon(3), category: 'Dairy' },
  { name: 'Chicken Breast', unit: 'kg', currentStock: 1, minimumStock: 3, costPerUnit: 320, expiryDate: soon(1), category: 'Meat' },
  { name: 'Avocado', unit: 'piece', currentStock: 2, minimumStock: 5, costPerUnit: 120, expiryDate: soon(2), category: 'Produce' },
  { name: 'Eggs', unit: 'dozen', currentStock: 1, minimumStock: 4, costPerUnit: 80, expiryDate: soon(5), category: 'Produce' },
  { name: 'Whipping Cream', unit: 'litre', currentStock: 0.2, minimumStock: 1, costPerUnit: 320, expiryDate: soon(2), category: 'Dairy' },
  // EXPIRING SOON (within 2 days)
  { name: 'Oat Milk', unit: 'litre', currentStock: 6, minimumStock: 4, costPerUnit: 180, expiryDate: soon(1), category: 'Dairy' },
  { name: 'Tomato Sauce', unit: 'litre', currentStock: 4, minimumStock: 2, costPerUnit: 95, expiryDate: soon(2), category: 'Produce' },
  { name: 'Bread Loaf', unit: 'piece', currentStock: 5, minimumStock: 3, costPerUnit: 45, expiryDate: soon(1), category: 'Bakery' },
  // HEALTHY STOCK
  { name: 'Coffee Beans (Arabica)', unit: 'kg', currentStock: 12, minimumStock: 3, costPerUnit: 800, category: 'Beverages' },
  { name: 'All-Purpose Flour', unit: 'kg', currentStock: 15, minimumStock: 5, costPerUnit: 45, category: 'Dry Goods' },
  { name: 'Sugar', unit: 'kg', currentStock: 20, minimumStock: 5, costPerUnit: 42, category: 'Dry Goods' },
  { name: 'Butter', unit: 'kg', currentStock: 5, minimumStock: 2, costPerUnit: 520, expiryDate: soon(10), category: 'Dairy' },
  { name: 'Cheese (Cheddar)', unit: 'kg', currentStock: 3, minimumStock: 1, costPerUnit: 650, expiryDate: soon(7), category: 'Dairy' },
  { name: 'Olive Oil', unit: 'litre', currentStock: 3, minimumStock: 1, costPerUnit: 750, category: 'Oils' },
  { name: 'Pasta (Penne)', unit: 'kg', currentStock: 8, minimumStock: 3, costPerUnit: 120, category: 'Dry Goods' },
  { name: 'Chocolate Syrup', unit: 'litre', currentStock: 4, minimumStock: 2, costPerUnit: 280, category: 'Beverages' },
  { name: 'Orange', unit: 'kg', currentStock: 10, minimumStock: 4, costPerUnit: 80, expiryDate: soon(5), category: 'Produce' },
  { name: 'Ice Cream (Vanilla)', unit: 'litre', currentStock: 5, minimumStock: 2, costPerUnit: 250, expiryDate: soon(6), category: 'Dairy' },
  { name: 'Garlic', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 200, category: 'Spices' },
];

for (const ing of ingredientData) {
  await db.collection('ingredients').updateOne(
    { restaurantId: rid, name: ing.name },
    {
      $set: {
        currentStock: ing.currentStock,
        minimumStock: ing.minimumStock,
        costPerUnit: ing.costPerUnit,
        expiryDate: ing.expiryDate || null,
        category: ing.category,
        unit: ing.unit,
        isActive: true,
        updatedAt: new Date(),
      },
      $setOnInsert: {
        restaurantId: rid,
        name: ing.name,
        createdAt: new Date(),
        __v: 0,
      },
    },
    { upsert: true }
  );
}
console.log(`   ${ingredientData.length} ingredients seeded`);

// ── 8. Seed Riders ──
console.log('\n8. Seeding riders...');
const riderData = [
  { name: 'Sunil Yadav', phone: '9876543210', totalDeliveries: 87, avgRating: 4.3 },
  { name: 'Ravi Patil', phone: '9876543211', totalDeliveries: 124, avgRating: 4.7 },
  { name: 'Akash Jadhav', phone: '9876543212', totalDeliveries: 45, avgRating: 3.9 },
];

for (const r of riderData) {
  await db.collection('riders').updateOne(
    { restaurantId: rid, phone: r.phone },
    {
      $setOnInsert: {
        ...r,
        restaurantId: rid,
        passwordHash: hash,
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
        __v: 0,
      },
    },
    { upsert: true }
  );
}
console.log(`   ${riderData.length} riders seeded`);

// ── 9. Seed Shift Reports ──
console.log('\n9. Seeding shift reports...');
for (let d = 0; d < 30; d++) {
  const shiftDate = daysAgo(d);
  shiftDate.setHours(0, 0, 0, 0);
  const dayOrders = orders.filter(o => {
    const od = new Date(o.createdAt);
    return od.toDateString() === shiftDate.toDateString();
  });
  const revenue = dayOrders.reduce((s, o) => s + (o.status !== 'cancelled' ? o.total : 0), 0);
  const cancelled = dayOrders.filter(o => o.status === 'cancelled').length;
  const cashRevenue = Math.floor(revenue * 0.6);
  const upiRevenue = Math.floor(revenue * 0.3);
  const cardRevenue = revenue - cashRevenue - upiRevenue;

  await db.collection('shiftreports').updateOne(
    { restaurantId: rid, shiftDate },
    {
      $setOnInsert: {
        restaurantId: rid,
        shiftDate,
        openedAt: new Date(shiftDate.getTime() + 9 * 3600000),
        closedAt: new Date(shiftDate.getTime() + 23 * 3600000),
        closedByName: 'Priya Sharma',
        paymentSummary: {
          cash: { expected: cashRevenue, actual: cashRevenue - randInt(-50, 50), variance: randInt(-50, 50) },
          card: { total: cardRevenue },
          upi: { total: upiRevenue },
          online: { total: 0 },
        },
        totalOrders: dayOrders.length,
        totalRevenue: revenue,
        cancelledOrders: cancelled,
        cancelledAmount: dayOrders.filter(o => o.status === 'cancelled').reduce((s, o) => s + o.total, 0),
        notes: d === 0 ? 'Busy evening — ran low on milk' : '',
        createdAt: shiftDate,
        updatedAt: shiftDate,
        __v: 0,
      },
    },
    { upsert: true }
  );
}
console.log('   30 shift reports seeded');

// ── Done ──
console.log('\n✓ Demo data seeding complete!');
console.log('  - All plan features enabled (pro tier)');
console.log('  - 5 staff, 30 customers, 150 orders, 40 reviews, 8 complaints');
console.log('  - 20 ingredients, 3 riders, 30 shift reports');

await mongoose.disconnect();
