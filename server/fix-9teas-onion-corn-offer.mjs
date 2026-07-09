// Hotfix: 9 Teas "Onion + Corn Pizza @ ₹149" offer points at two stale itemIds that
// no longer exist in the menu, so adding the offer added no items + showed no savings.
// Re-point them to the real 6" onion/corn pizzas (same items the 4-Pizza combo uses).
// Scoped to that one offer. Dry-run by default; pass --apply to write.
// Usage:  node fix-9teas-onion-corn-offer.mjs [--apply]
import 'dotenv/config';
import mongoose from 'mongoose';

const APPLY = process.argv.includes('--apply');
// Map by NAME (robust to id typos). Onion first, Corn second (matches the offer order).
const ONION_NAME = 'Onion Pizza (6")';
const CORN_NAME = 'Corn Pizza (6")';

const conn = await mongoose.createConnection(process.env.MONGODB_URI).asPromise();
const db = conn.db;
const r = await db.collection('restaurants').findOne({ slug: '9teas' });
const rid = r._id;

const offer = await db.collection('offers').findOne({ restaurantId: rid, label: /onion \+ corn pizza/i, type: 'combo' });
if (!offer) { console.error('Onion + Corn Pizza combo offer not found'); process.exit(1); }
if ((offer.comboItems || []).length !== 2) { console.error(`Expected 2 comboItems, got ${offer.comboItems?.length}`); process.exit(1); }

const onion = await db.collection('menuitems').findOne({ restaurantId: rid, name: ONION_NAME });
const corn = await db.collection('menuitems').findOne({ restaurantId: rid, name: CORN_NAME });
if (!onion || !corn) { console.error(`Target pizza items not found: ${!onion ? ONION_NAME : ''} ${!corn ? CORN_NAME : ''}`); process.exit(1); }

const newItems = [
  { itemId: onion._id, name: onion.name, qty: offer.comboItems[0].qty || 1 },
  { itemId: corn._id, name: corn.name, qty: offer.comboItems[1].qty || 1 },
];
console.log(`Offer "${offer.label}" (comboPrice ₹${offer.comboPrice})`);
console.log('BEFORE:', offer.comboItems.map((c) => `${c.name} [${String(c.itemId).slice(-8)}]`).join(' + '));
console.log('AFTER: ', newItems.map((c) => `${c.name} [${String(c.itemId).slice(-8)}]`).join(' + '));
console.log(`Savings will be: ${onion.price} + ${corn.price} - ${offer.comboPrice} = ₹${onion.price + corn.price - offer.comboPrice}`);

if (!APPLY) { console.log('\n(dry-run — pass --apply to write)'); await conn.close(); process.exit(0); }
await db.collection('offers').updateOne({ _id: offer._id }, { $set: { comboItems: newItems } });
console.log('\nApplied.');
await conn.close();
