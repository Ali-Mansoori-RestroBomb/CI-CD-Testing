/**
 * One-off idempotent setup of 9 Teas Cafe's "Special Offers" poster as real offers.
 *
 *   Single item @ ₹49  → price_override (the item shows ₹49 — matches the poster).
 *   Multi-item bundle   → combo offer (2-6 items + comboPrice).
 *   "4 Pizza Combo @299 (any 4)" → NOT created here (build-your-combo can only pick from
 *      a whole category, not size-restricted to 6"); handled/flagged separately.
 *
 * Idempotent: skips an offer whose label already exists for the restaurant.
 * Usage (scoped run via the inline wrapper): import { runSetup } and call it.
 */
import mongoose from 'mongoose';
import Offer from '../models/Offer.js';
import MenuItem from '../models/MenuItem.js';
import Restaurant from '../models/Restaurant.js';

const SLUG = '9teas';
const START = new Date('2026-06-27T00:00:00.000Z');
const END = new Date('2027-12-31T00:00:00.000Z');

// Exact menu-item names (verified against the live 9 Teas menu).
const SINGLE_49 = [
  { label: 'Indian Style Pasta @ ₹49', item: 'Indian Style Pasta', price: 49 },
  { label: 'Classic Cold Coffee @ ₹49', item: 'Classic Cold Coffee', price: 49 },
  { label: 'Creamy Sandwich @ ₹49', item: 'Creamy Mayo', price: 49 },
];

const COMBOS = [
  { label: 'Lehsuniya Toast + Chai @ ₹49', price: 49, items: ['Lehsuniya Toast', 'Masala Maar Ke'] },
  { label: 'Onion + Corn Pizza @ ₹149', price: 149, items: ['Pyaaz Wali Patakha (6")', 'Makkai Maar Ke (6")'] },
  { label: 'Cold Coffee + Fried Momos @ ₹149', price: 149, items: ['Classic Cold Coffee', 'Shakahari Fried Momos'] },
  { label: 'Burger + Fries + Coke @ ₹149', price: 149, items: ['Desi Andaaz Burger', 'Desi Aloo Stick', 'Thanda Bole Toh Coca Cola (250 ml)'] },
];

export async function runSetup() {
  const r = await Restaurant.findOne({ slug: SLUG }).select('_id name').lean();
  if (!r) throw new Error(`Restaurant ${SLUG} not found`);
  const items = await MenuItem.find({ restaurantId: r._id }).select('name price').lean();
  const byName = new Map(items.map((m) => [m.name, m]));

  const resolve = (name) => {
    const m = byName.get(name);
    if (!m) throw new Error(`Menu item not found: "${name}"`);
    return m;
  };

  const created = [];
  const skipped = [];

  // price_override singles
  for (const s of SINGLE_49) {
    if (await Offer.findOne({ restaurantId: r._id, label: s.label })) { skipped.push(s.label); continue; }
    const m = resolve(s.item);
    await Offer.create({
      restaurantId: r._id, label: s.label, type: 'price_override',
      priceOverrides: [{ itemId: m._id, newPrice: s.price }],
      startAt: START, endAt: END, isActive: true,
    });
    created.push(`${s.label}  (${s.item} ₹${m.price}→₹${s.price})`);
  }

  // combo offers
  for (const c of COMBOS) {
    if (await Offer.findOne({ restaurantId: r._id, label: c.label })) { skipped.push(c.label); continue; }
    const resolved = c.items.map(resolve);
    const sum = resolved.reduce((s, m) => s + m.price, 0);
    if (c.price >= sum) throw new Error(`${c.label}: comboPrice ${c.price} not < sum ${sum}`);
    await Offer.create({
      restaurantId: r._id, label: c.label, type: 'combo',
      comboItems: resolved.map((m) => ({ itemId: m._id, qty: 1, name: m.name })),
      comboPrice: c.price,
      startAt: START, endAt: END, isActive: true,
    });
    created.push(`${c.label}  (${c.items.join(' + ')} = ₹${sum}→₹${c.price})`);
  }

  return { restaurant: r.name, created, skipped };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required'); process.exit(1); }
  await mongoose.connect(uri);
  const res = await runSetup();
  console.log(JSON.stringify(res, null, 2));
  await mongoose.disconnect();
}
