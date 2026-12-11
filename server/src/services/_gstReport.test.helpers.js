/**
 * Test helpers for gstReport.service tests.
 * Seeds Restaurant + Orders + TableSessions deterministically into the
 * mongodb-memory-server instance the caller has connected mongoose to.
 *
 * Convention: filenames starting with `_` are co-located test utilities (not
 * exercised by the test runner directly). Mirrors `_pdfTestUtil.js`.
 */
import mongoose from 'mongoose';

let counter = 0;
function uniqueSuffix() {
  counter += 1;
  return `${Date.now().toString(36)}-${counter}`;
}

/**
 * Build a fully-formed Order doc skeleton. Caller overrides per-test fields.
 * Keeps subtotal === total (no offers/discounts) unless overridden.
 *
 * @param {mongoose.Types.ObjectId} restaurantId
 * @param {object} overrides
 * @param {Date}   [defaultCreatedAt] - fallback createdAt if `overrides.createdAt` is unset
 */
function buildOrder(restaurantId, overrides = {}, defaultCreatedAt = new Date('2026-04-15T10:00:00.000Z')) {
  const subtotal = overrides.subtotal != null ? overrides.subtotal : 100;
  const base = {
    restaurantId,
    orderType: 'counter',
    source: 'direct',
    status: 'served',
    customerName: 'Walk-in',
    items: [{ name: 'Item A', price: subtotal, quantity: 1 }],
    subtotal,
    total: subtotal,
    paymentMethod: 'cash',
    payment: { method: 'cash', status: 'paid' },
    // createdAt forced inside April 2026 by default so tests match the period
    createdAt: defaultCreatedAt,
  };
  return { ...base, ...overrides };
}

/**
 * Seed a Restaurant + a configurable mix of Orders/TableSessions.
 *
 * @param {object} opts
 * @param {number} [opts.counterOrders=0]    - non-aggregator B2C counter orders
 * @param {number} [opts.b2bCounterOrders=0] - non-aggregator B2B counter orders
 * @param {number} [opts.swiggyOrders=0]
 * @param {number} [opts.zomatoOrders=0]
 * @param {number} [opts.cancelledOrders=0]  - cancelled counter orders
 * @param {number} [opts.sessionsWithMultipleOrders=0] - dine-in sessions, each with 3 orders
 * @param {number} [opts.orderSubtotal=100]
 * @param {number} [opts.gstRatePercent=5]
 * @param {Date}   [opts.createdAt=new Date('2026-04-15T10:00:00.000Z')] - createdAt for every
 *   seeded order (and the corresponding session window for dine-in sessions). Defaults to
 *   mid-April-2026 so tests using the default `2026-04-01..2026-04-30` period continue to
 *   match without change. Tests that need to verify date-range edge cases pass an explicit
 *   `createdAt` to seed orders at boundary timestamps.
 */
export async function seedRestaurantForGstTest(opts = {}) {
  const Restaurant = mongoose.model('Restaurant');
  const Order = mongoose.model('Order');
  const TableSession = mongoose.model('TableSession');

  const {
    counterOrders = 0,
    b2bCounterOrders = 0,
    swiggyOrders = 0,
    zomatoOrders = 0,
    cancelledOrders = 0,
    sessionsWithMultipleOrders = 0,
    orderSubtotal = 100,
    gstRatePercent = 5,
    createdAt = new Date('2026-04-15T10:00:00.000Z'),
  } = opts;

  const suf = uniqueSuffix();
  const restaurant = await Restaurant.create({
    name: `GST Test Cafe ${suf}`,
    slug: `gst-cafe-${suf}`,
    legalName: `GST Test Cafe ${suf} Pvt Ltd`,
    gstin: '24AAAAA0000A1Z5',
    address: '1 Test Lane',
    city: 'Ahmedabad',
    state: 'Gujarat',
    stateCode: 'GJ',
    pincode: '380001',
    owner: {
      name: 'Owner',
      email: `owner-${suf}@test.local`,
      phone: '+919999999999',
      passwordHash: 'x',
    },
    settings: {
      timezone: 'Asia/Kolkata',
      gstRatePercent,
    },
  });

  const restaurantId = restaurant._id;
  const sessions = [];
  const orders = [];

  // Session window derived from `createdAt`: bracket ±1h so the order timestamps
  // sit comfortably inside [startedAt, endedAt]. Preserves prior 09:00→11:00 IST
  // window for the default 10:00 IST createdAt.
  const sessionStartedAt = new Date(createdAt.getTime() - 60 * 60 * 1000);
  const sessionEndedAt = new Date(createdAt.getTime() + 60 * 60 * 1000);

  // 1. Counter B2C orders
  for (let i = 0; i < counterOrders; i++) {
    const o = await Order.create(
      buildOrder(restaurantId, {
        orderType: 'counter',
        subtotal: orderSubtotal,
        total: orderSubtotal,
        items: [{ name: 'Item', price: orderSubtotal, quantity: 1 }],
        billing: { isB2B: false, gstin: null, legalName: null },
      }, createdAt)
    );
    orders.push(o);
  }

  // 2. Counter B2B orders
  for (let i = 0; i < b2bCounterOrders; i++) {
    const o = await Order.create(
      buildOrder(restaurantId, {
        orderType: 'counter',
        subtotal: orderSubtotal,
        total: orderSubtotal,
        items: [{ name: 'Item', price: orderSubtotal, quantity: 1 }],
        billing: { isB2B: true, gstin: '27AAAPL1234C1Z9', legalName: 'B2B Buyer Pvt Ltd' },
      }, createdAt)
    );
    orders.push(o);
  }

  // 3. Aggregator orders (swiggy / zomato)
  // externalVendor is a sparse compound-unique index — only set on real aggregator orders.
  for (let i = 0; i < swiggyOrders; i++) {
    const ext = `SW-${suf}-${i}`;
    const o = await Order.create(
      buildOrder(restaurantId, {
        orderType: 'delivery',
        source: 'swiggy',
        externalVendor: 'swiggy',
        externalOrderId: ext,
        subtotal: orderSubtotal,
        total: orderSubtotal,
        items: [{ name: 'Swiggy Item', price: orderSubtotal, quantity: 1 }],
        billing: { isB2B: false, gstin: null, legalName: null },
      }, createdAt)
    );
    orders.push(o);
  }
  for (let i = 0; i < zomatoOrders; i++) {
    const ext = `ZO-${suf}-${i}`;
    const o = await Order.create(
      buildOrder(restaurantId, {
        orderType: 'delivery',
        source: 'zomato',
        externalVendor: 'zomato',
        externalOrderId: ext,
        subtotal: orderSubtotal,
        total: orderSubtotal,
        items: [{ name: 'Zomato Item', price: orderSubtotal, quantity: 1 }],
        billing: { isB2B: false, gstin: null, legalName: null },
      }, createdAt)
    );
    orders.push(o);
  }

  // 4. Cancelled counter orders — counted in cancelledVoided block, NOT direct sales
  for (let i = 0; i < cancelledOrders; i++) {
    const o = await Order.create(
      buildOrder(restaurantId, {
        orderType: 'counter',
        status: 'cancelled',
        subtotal: orderSubtotal,
        total: orderSubtotal,
        items: [{ name: 'Cancelled Item', price: orderSubtotal, quantity: 1 }],
        billing: { isB2B: false, gstin: null, legalName: null },
      }, createdAt)
    );
    orders.push(o);
  }

  // 5. Dine-in sessions with multiple orders — should group into ONE bill per session
  for (let i = 0; i < sessionsWithMultipleOrders; i++) {
    // Need a tableId placeholder — use a random ObjectId; we don't reference a real Table.
    const tableId = new mongoose.Types.ObjectId();
    const session = await TableSession.create({
      restaurantId,
      tableId,
      startedAt: sessionStartedAt,
      endedAt: sessionEndedAt,
      customerName: `Diner ${i}`,
      payment: { status: 'paid', method: 'upi' },
    });
    sessions.push(session);
    for (let j = 0; j < 3; j++) {
      const o = await Order.create(
        buildOrder(restaurantId, {
          orderType: 'dine_in',
          sessionId: session._id,
          subtotal: orderSubtotal,
          total: orderSubtotal,
          items: [{ name: `S${i} O${j}`, price: orderSubtotal, quantity: 1 }],
          billing: { isB2B: false, gstin: null, legalName: null },
        }, createdAt)
      );
      orders.push(o);
    }
  }

  // Pre-compute expected tax math for one-counter-order sanity test.
  // Subtotal = orderSubtotal; no offers/discount → taxable = orderSubtotal;
  // CGST = SGST = (taxable * gstRatePercent / 2) / 100
  const expectedTaxableValue = orderSubtotal;
  const expectedCgst = (expectedTaxableValue * (gstRatePercent / 2)) / 100;
  const expectedSgst = (expectedTaxableValue * (gstRatePercent / 2)) / 100;

  return {
    restaurant,
    sessions,
    orders,
    expectedTaxableValue,
    expectedCgst,
    expectedSgst,
  };
}
