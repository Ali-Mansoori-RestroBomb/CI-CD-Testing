/**
 * Seed rich, realistic demo data for Sip & Kush (the designated demo store)
 * so every Brain feature — Pulse, Menu Doctor, Forecast, Pricing, Churn,
 * Staff Insights, Kitchen, Complaint Patterns, Inventory/Par — has fresh data.
 *
 * Idempotent: every run first deletes previously-seeded docs (tagged via
 * offline.deviceId = MARKER) and their linked reviews/complaints, then reseeds.
 *
 * Writes ONLY to Sip & Kush. Orders are session-less (no spot-map pollution)
 * and NOT internal (so Pulse counts them).
 *
 *   node seed-sipkush-brain-demo.mjs
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from './src/models/Restaurant.js';
import Order from './src/models/Order.js';
import Review from './src/models/Review.js';
import Complaint from './src/models/Complaint.js';
import MenuItem from './src/models/MenuItem.js';
import Ingredient from './src/models/Ingredient.js';

const MARKER = 'demo-seed-brain';
const IST = 5.5 * 3600 * 1000;
const DAYS = 14; // today .. -13

// ---- deterministic-ish RNG so re-runs look similar but not identical ----
let _s = 20260721;
function rnd() { _s = (_s * 1103515245 + 12345) & 0x7fffffff; return _s / 0x7fffffff; }
function pick(arr) { return arr[Math.floor(rnd() * arr.length)]; }
function ri(min, max) { return Math.floor(rnd() * (max - min + 1)) + min; }
function chance(p) { return rnd() < p; }

function istMidnightUTC(daysAgo) {
  const n = new Date(Date.now() + IST);
  const m = Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()) - IST;
  return m - daysAgo * 86400000;
}
// IST wall-clock (dayOffset, hour, min) -> UTC Date
function istToUTC(daysAgo, hour, min) {
  return new Date(istMidnightUTC(daysAgo) + hour * 3600000 + min * 60000);
}
function nowIstHour() { return new Date(Date.now() + IST).getUTCHours(); }
function dayOfWeek(daysAgo) { return new Date(istMidnightUTC(daysAgo)).getUTCDay(); } // 0=Sun

// hourly order weights for a cafe (8..21 IST)
const HOUR_WEIGHTS = {
  8: 3, 9: 6, 10: 7, 11: 6, 12: 8, 13: 9, 14: 6, 15: 4,
  16: 6, 17: 8, 18: 9, 19: 8, 20: 7, 21: 4,
};
function weightedHour(maxHour) {
  const entries = Object.entries(HOUR_WEIGHTS).filter(([h]) => Number(h) <= maxHour);
  const total = entries.reduce((s, [, w]) => s + w, 0);
  let r = rnd() * total;
  for (const [h, w] of entries) { r -= w; if (r <= 0) return Number(h); }
  return Number(entries[entries.length - 1][0]);
}

// category preference by daypart
function categoryWeightsForHour(h) {
  if (h <= 11) return { 'Hot Coffee': 5, 'Cold Coffee': 3, 'Tea': 3, 'Breakfast': 5, 'Pastries': 4, 'Cold Drinks': 1 };
  if (h <= 15) return { 'Pasta': 4, 'Pizza': 4, 'Continental': 3, 'Sizzlers': 3, 'Cold Coffee': 3, 'Hot Coffee': 3, 'Cold Drinks': 3, 'Sundaes & Desserts': 2, 'Tea': 1 };
  if (h <= 18) return { 'Hot Coffee': 4, 'Cold Coffee': 4, 'Tea': 3, 'Pastries': 4, 'Cold Drinks': 3, 'Sundaes & Desserts': 4, 'Pizza': 2 };
  return { 'Pizza': 4, 'Pasta': 4, 'Sizzlers': 4, 'Continental': 3, 'Sundaes & Desserts': 4, 'Cold Coffee': 3, 'Hot Coffee': 2, 'Cold Drinks': 2 };
}

const REGULARS = [
  ['Aarav Mehta', '9820011234'], ['Diya Kapoor', '9820022345'], ['Kabir Shah', '9820033456'],
  ['Ananya Rao', '9820044567'], ['Vivaan Joshi', '9820055678'], ['Ishaan Nair', '9820066789'],
  ['Saanvi Desai', '9820077890'], ['Reyansh Iyer', '9820088901'], ['Myra Pillai', '9820099012'],
  ['Arjun Verma', '9820100123'], ['Aadhya Menon', '9820111234'], ['Kiara Sethi', '9820122345'],
  ['Rohan Gupta', '9820133456'], ['Neha Bhat', '9820144567'], ['Karan Malhotra', '9820155678'],
];
const ONEOFF_NAMES = ['Priyanka', 'Sameer', 'Tanvi', 'Rahul', 'Sneha', 'Amit', 'Pooja', 'Nikhil', 'Ritika', 'Gaurav', 'Farah', 'Zoya', 'Dev', 'Ira', 'Yash'];

const REVIEW_COMMENTS_GOOD = [
  'Absolutely loved it, will come again!', 'Perfect brew, great vibe.', 'Best in the area honestly.',
  'So fresh and tasty.', 'Cozy spot, friendly staff.', 'Portion was generous.', 'Nailed the flavour.',
  'My go-to weekend place.', 'Coffee was spot on.', 'Dessert was heavenly.',
];
const REVIEW_COMMENTS_MID = ['Good but a bit slow today.', 'Nice, though slightly pricey.', 'Decent, could be warmer.', 'Okay-ish, expected more.'];
const REVIEW_COMMENTS_BAD = ['Was served cold.', 'Too long a wait.', 'Not as good as last time.'];

const COMPLAINTS = [
  ['cold_food', 'Food was served cold and had to be reheated.', 'escalated', 'urgent'],
  ['slow_service', 'Waited over 25 minutes for two coffees.', 'open', 'normal'],
  ['wrong_order', 'Got a Latte instead of the Cappuccino I ordered.', 'resolved', 'normal'],
  ['quality', 'Pasta was undercooked today.', 'investigating', 'normal'],
  ['billing', 'Was charged for an item I did not order.', 'resolved', 'urgent'],
  ['hygiene', 'Table was not cleaned when we sat down.', 'open', 'normal'],
  ['portion', 'Sizzler portion looked smaller than usual.', 'resolved', 'normal'],
];

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('connected to', mongoose.connection.name);

  const r = await Restaurant.findOne({ name: /sip\s*&?\s*kush/i }).select('_id name').lean();
  if (!r || !/sip\s*&?\s*kush/i.test(r.name)) throw new Error('Refusing to run: Sip & Kush not matched');
  const rid = r._id;
  console.log('target:', r.name, rid.toString());

  // ---------- RESET previous seed ----------
  const prior = await Order.find({ restaurantId: rid, 'offline.deviceId': MARKER }).select('_id').lean();
  const priorIds = prior.map((o) => o._id);
  if (priorIds.length) {
    const dr = await Review.deleteMany({ orderId: { $in: priorIds } });
    const dc = await Complaint.deleteMany({ orderId: { $in: priorIds } });
    const doo = await Order.deleteMany({ _id: { $in: priorIds } });
    console.log(`reset: removed ${doo.deletedCount} orders, ${dr.deletedCount} reviews, ${dc.deletedCount} complaints`);
  } else {
    console.log('reset: no prior seed found');
  }

  // ---------- menu pool ----------
  const menu = await MenuItem.find({ restaurantId: rid })
    .select('_id name price category priceVariants').lean();
  const byCat = {};
  for (const m of menu) {
    const price = m.price ?? m.priceVariants?.[0]?.price ?? 0;
    if (!price) continue;
    (byCat[m.category] ||= []).push({ id: m._id, name: m.name, price });
  }
  const catKeys = Object.keys(byCat);
  console.log('menu categories:', catKeys.join(', '));

  function pickItemForHour(h) {
    const weights = categoryWeightsForHour(h);
    const avail = Object.entries(weights).filter(([c]) => byCat[c]?.length);
    const total = avail.reduce((s, [, w]) => s + w, 0);
    let x = rnd() * total;
    let cat = avail[0][0];
    for (const [c, w] of avail) { x -= w; if (x <= 0) { cat = c; break; } }
    return pick(byCat[cat]);
  }

  // ---------- build orders ----------
  const orders = [];
  for (let d = DAYS - 1; d >= 0; d--) {
    const dow = dayOfWeek(d);
    const weekend = dow === 0 || dow === 6;
    let count = weekend ? ri(24, 32) : ri(16, 24);
    const maxHour = d === 0 ? Math.min(nowIstHour(), 21) : 21;
    if (d === 0 && maxHour < 9) count = Math.max(3, Math.floor(count / 3)); // early morning demo day
    if (maxHour < 8) continue;

    for (let i = 0; i < count; i++) {
      const h = weightedHour(maxHour);
      const min = ri(0, 59);
      const createdAt = istToUTC(d, h, min);
      if (createdAt.getTime() > Date.now()) continue;

      // basket
      const nItems = chance(0.45) ? 1 : chance(0.7) ? 2 : chance(0.85) ? 3 : 4;
      const lineMap = new Map();
      for (let k = 0; k < nItems; k++) {
        const it = pickItemForHour(h);
        const qty = chance(0.8) ? 1 : 2;
        const prev = lineMap.get(it.id.toString());
        if (prev) prev.quantity += qty;
        else lineMap.set(it.id.toString(), { menuItemId: it.id, name: it.name, price: it.price, quantity: qty });
      }
      const items = [...lineMap.values()].map((li, idx) => ({
        ...li, courseOrder: idx + 1, source: 'manual', preparedQty: li.quantity,
        served: true, isCombo: false, servedAt: new Date(createdAt.getTime() + 12 * 60000),
        billAdjustment: { voided: false },
      }));
      const subtotal = items.reduce((s, li) => s + li.price * li.quantity, 0);

      // channel: mostly counter, some dine-in (session-less), some delivery
      const chRoll = rnd();
      const orderType = chRoll < 0.55 ? 'counter' : chRoll < 0.8 ? 'dine_in' : 'delivery';
      const tableType = orderType === 'dine_in' ? 'dine_in' : 'counter';
      const isDelivery = orderType === 'delivery';

      // customer (regulars recur; some anonymous counter walk-ins)
      let customerName, customerPhone;
      if (isDelivery || chance(0.6)) {
        if (chance(0.7)) { const reg = pick(REGULARS); customerName = reg[0]; customerPhone = reg[1]; }
        else { customerName = pick(ONEOFF_NAMES); customerPhone = '98' + ri(10000000, 99999999); }
      }

      const payMethod = pick(['cash', 'cash', 'upi', 'upi', 'upi', 'card', 'online']);
      const status = isDelivery ? 'delivered' : 'served';
      const servedAt = new Date(createdAt.getTime() + ri(11, 22) * 60000);

      const doc = {
        restaurantId: rid,
        roundSeq: 1,
        orderType,
        tableType,
        ...(orderType === 'dine_in' ? { tableNumber: ri(1, 19) } : {}),
        source: isDelivery ? 'direct' : 'direct',
        items,
        subtotal,
        deliveryCharge: isDelivery ? 30 : 0,
        charges: [],
        roundOff: 0,
        discountAmount: 0,
        total: subtotal + (isDelivery ? 30 : 0),
        status,
        ...(customerName ? { customerName } : {}),
        ...(customerPhone ? { customerPhone } : {}),
        ...(isDelivery ? {
          delivery: { address: pick(['A-101 Palm Residency', 'B-204 Green Acres', 'C-12 Sunview', '304 Lake Towers']),
            phone: customerPhone, deliveredAt: new Date(createdAt.getTime() + ri(32, 50) * 60000),
            actualDeliveryMinutes: ri(32, 50) },
        } : {}),
        paymentMethod: payMethod,
        payment: { method: payMethod, status: 'paid', amount: subtotal + (isDelivery ? 30 : 0), currency: 'INR', paidAt: servedAt },
        isTakeaway: orderType === 'counter',
        isReviewed: false,
        estimatedTime: ri(10, 20),
        preparingAt: new Date(createdAt.getTime() + 2 * 60000),
        readyAt: new Date(createdAt.getTime() + 10 * 60000),
        servedAt,
        internal: { isInternal: false, staffId: null, staffName: '', costValue: 0, menuValue: 0 },
        offline: { deviceId: MARKER },
        dataOrigin: undefined,
        createdAt,
        updatedAt: servedAt,
      };
      orders.push(doc);
    }
  }

  // sort chronological, assign orderNumber (MAX+1 seq) + tokenNumber (per-day)
  orders.sort((a, b) => a.createdAt - b.createdAt);
  const maxAgg = await Order.aggregate([
    { $match: { restaurantId: rid, orderNumber: { $regex: /^ORD-\d+$/ } } },
    { $project: { num: { $toLong: { $arrayElemAt: [{ $split: ['$orderNumber', '-'] }, 1] } } } },
    { $group: { _id: null, max: { $max: '$num' } } },
  ]);
  let nextNum = (maxAgg[0]?.max ?? 0) + 1;
  const dayTokens = {};
  for (const o of orders) {
    o.orderNumber = `ORD-${String(nextNum++).padStart(4, '0')}`;
    const dayKey = new Date(o.createdAt.getTime() + IST).toISOString().slice(0, 10);
    dayTokens[dayKey] = (dayTokens[dayKey] || 0) + 1;
    o.tokenNumber = dayTokens[dayKey];
  }

  const inserted = await Order.insertMany(orders, { ordered: false });
  console.log(`inserted ${inserted.length} orders (ORD-${String((maxAgg[0]?.max ?? 0) + 1).padStart(4,'0')} .. ${inserted[inserted.length-1].orderNumber})`);

  // ---------- reviews (approved, ~1 per 6 orders, recent-weighted) ----------
  const reviews = [];
  for (const o of inserted) {
    if (!chance(0.16)) continue;
    const roll = rnd();
    const baseStars = roll < 0.62 ? 5 : roll < 0.82 ? 4 : roll < 0.92 ? 3 : 2;
    const commentPool = baseStars >= 4 ? REVIEW_COMMENTS_GOOD : baseStars === 3 ? REVIEW_COMMENTS_MID : REVIEW_COMMENTS_BAD;
    const dishRatings = o.items.slice(0, 2).map((li) => ({
      menuItemId: li.menuItemId, menuItemName: li.name,
      stars: Math.max(1, Math.min(5, baseStars + (chance(0.3) ? ri(-1, 1) : 0))),
      ...(chance(0.6) ? { comment: pick(commentPool).slice(0, 150) } : {}),
    }));
    reviews.push({
      orderId: o._id, restaurantId: rid,
      customerName: o.customerName || 'Anonymous',
      customerPhone: o.customerPhone,
      dishRatings, status: 'approved',
      createdAt: o.servedAt, updatedAt: o.servedAt,
    });
  }
  if (reviews.length) {
    await Review.insertMany(reviews, { ordered: false });
    await Order.updateMany({ _id: { $in: reviews.map((r) => r.orderId) } }, { $set: { isReviewed: true } });
  }
  console.log(`inserted ${reviews.length} approved reviews`);

  // ---------- complaints (recent, varied) ----------
  const recent = inserted.filter((o) => o.createdAt.getTime() > istMidnightUTC(9)); // last 10 days
  const complaints = [];
  const usedOrders = new Set();
  for (let i = 0; i < Math.min(9, COMPLAINTS.length + 2); i++) {
    const o = pick(recent);
    if (usedOrders.has(o._id.toString())) continue;
    usedOrders.add(o._id.toString());
    const [category, description, cstatus, priority] = COMPLAINTS[i % COMPLAINTS.length];
    complaints.push({
      orderId: o._id, restaurantId: rid, category, description, status: cstatus, priority,
      ...(cstatus === 'escalated' ? { escalatedAt: new Date(o.createdAt.getTime() + 40 * 60000) } : {}),
      ...(cstatus === 'resolved' ? { resolvedAt: new Date(o.createdAt.getTime() + 90 * 60000), resolutionType: pick(['refund', 'apology', 'no_action']) } : {}),
      createdAt: new Date(o.createdAt.getTime() + 30 * 60000),
      updatedAt: new Date(o.createdAt.getTime() + 30 * 60000),
    });
  }
  if (complaints.length) await Complaint.insertMany(complaints, { ordered: false });
  console.log(`inserted ${complaints.length} complaints`);

  // ---------- par suggestions (par-suggester demo) ----------
  const ings = await Ingredient.find({ restaurantId: rid }).select('_id name currentStock minimumStock suggestedMinimumStock').lean();
  let parUpdated = 0;
  for (const ing of ings) {
    if (ing.suggestedMinimumStock != null) continue;
    // simple heuristic: suggest slightly above current min, rounded
    const base = Math.max(ing.minimumStock || 1, 1);
    const suggested = Math.round(base * 1.4 * 10) / 10;
    await Ingredient.updateOne({ _id: ing._id }, {
      $set: {
        suggestedMinimumStock: suggested,
        suggestedMinimumStockAt: new Date(),
        suggestedMinimumStockBasis: 'avg_daily_usage x lead_time x 1.2 safety (demo seed)',
      },
    });
    parUpdated++;
  }
  console.log(`par suggestions written on ${parUpdated} ingredients`);

  // ---------- verify today ----------
  const [ts, te] = [new Date(istMidnightUTC(0)), new Date(istMidnightUTC(-1))];
  const todaySD = await Order.countDocuments({ restaurantId: rid, status: { $in: ['served', 'delivered'] }, createdAt: { $gte: ts, $lt: te }, 'internal.isInternal': { $ne: true } });
  const todayRev = await Order.aggregate([
    { $match: { restaurantId: rid, status: { $in: ['served', 'delivered'] }, createdAt: { $gte: ts, $lt: te } } },
    { $group: { _id: null, rev: { $sum: '$total' }, n: { $sum: 1 } } },
  ]);
  console.log(`\nTODAY now has ${todaySD} served/delivered orders, ₹${todayRev[0]?.rev ?? 0} revenue → Pulse will populate.`);

  await mongoose.disconnect();
  console.log('done');
}

main().catch((e) => { console.error('FAILED:', e); process.exit(1); });
