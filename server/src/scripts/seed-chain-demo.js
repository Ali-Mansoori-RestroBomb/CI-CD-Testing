// Demo seed for the chain/multi-branch feature — DEV DB ONLY.
// Creates a "Chai Junction (Demo)" chain with 3 branches + a group login + today's orders.
// Run:  cd server && USE_DEV_DB=1 node src/scripts/seed-chain-demo.js
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import RestaurantGroup from '../models/RestaurantGroup.js';
import GroupMember from '../models/GroupMember.js';
import { createOwnerRow } from '../services/groupOwner.service.js';
import Order from '../models/Order.js';
import { hashPassword } from '../services/auth.service.js';

const URI = process.env.MONGODB_URI_DEV;
if (!URI || !/restrobomb_test/.test(URI)) {
  console.error('Refusing to run: MONGODB_URI_DEV must point at restrobomb_test (dev). Got:', URI ? URI.replace(/\/\/[^@]*@/, '//***@') : 'unset');
  process.exit(1);
}

const BRANCHES = [
  { name: 'Chai Junction — Bandra',  city: 'Mumbai', email: 'branch.bandra@demo.test',  access: 'full' },
  { name: 'Chai Junction — Andheri', city: 'Mumbai', email: 'branch.andheri@demo.test', access: 'full' },
  { name: 'Chai Junction — Powai',   city: 'Mumbai', email: 'branch.powai@demo.test',   access: 'view' },
];
const MENU = [
  { name: 'Masala Chai', price: 40 }, { name: 'Filter Coffee', price: 60 },
  { name: 'Veg Sandwich', price: 90 }, { name: 'Maggi', price: 70 }, { name: 'Samosa', price: 25 },
];
const PAYMENTS = ['cash', 'upi', 'card'];

async function upsertBranch(b, pwHash) {
  let r = await Restaurant.findOne({ 'owner.email': b.email });
  if (!r) {
    r = await Restaurant.create({
      name: b.name, city: b.city, segment: 'cafe',
      owner: { name: `${b.name} Owner`, email: b.email, phone: '900000000' + Math.floor(Math.random() * 9), passwordHash: pwHash },
      settings: { timezone: 'Asia/Kolkata' },
    });
    console.log('  created branch', b.name, String(r._id));
  } else {
    console.log('  reuse branch  ', b.name, String(r._id));
  }
  return r;
}

async function seedOrders(restaurantId) {
  await Order.deleteMany({ restaurantId }); // demo branches only ever hold demo data
  const n = 4 + Math.floor(Math.random() * 4); // 4-7 orders
  for (let i = 0; i < n; i++) {
    const items = [];
    const picks = 1 + Math.floor(Math.random() * 3);
    for (let j = 0; j < picks; j++) {
      const m = MENU[Math.floor(Math.random() * MENU.length)];
      const qty = 1 + Math.floor(Math.random() * 3);
      items.push({ name: m.name, quantity: qty, price: m.price });
    }
    const total = items.reduce((s, it) => s + it.price * it.quantity, 0);
    const created = new Date(Date.now() - Math.floor(Math.random() * 90 * 60e3)); // within last 90 min (safely "today")
    const status = i === 0 ? 'preparing' : i === 1 ? 'ready' : 'served';
    const o = new Order({
      restaurantId, orderType: 'counter', tableType: 'counter', items, total, status,
      paymentMethod: PAYMENTS[Math.floor(Math.random() * PAYMENTS.length)],
      createdAt: created,
    });
    await o.save();
  }
  return n;
}

async function main() {
  await mongoose.connect(URI);
  console.log('Connected to', mongoose.connection.name);

  const pwHash = await hashPassword('chaidemo123');

  console.log('Branches:');
  const restos = [];
  for (const b of BRANCHES) restos.push({ b, r: await upsertBranch(b, pwHash) });

  // Group
  const ownerRow = await GroupMember.findOne({ email: 'group@demo.test', isOwner: true });
  let group = ownerRow ? await RestaurantGroup.findById(ownerRow.groupId) : null;
  if (!group) {
    group = await RestaurantGroup.create({
      name: 'Chai Junction (Demo)',
      branches: [],
    });
    await createOwnerRow({ groupId: group._id, name: 'Chai Junction HQ', email: 'group@demo.test', phone: '9000000000', passwordHash: pwHash });
    console.log('Created group', String(group._id));
  } else {
    console.log('Reuse group  ', String(group._id));
  }
  group.branches = restos.map(({ b, r }) => ({ restaurantId: r._id, access: b.access }));
  await group.save();
  for (const { r } of restos) await Restaurant.updateOne({ _id: r._id }, { $set: { groupId: group._id } });

  console.log('Orders (today):');
  for (const { b, r } of restos) console.log('  ', b.name, '→', await seedOrders(r._id), 'orders');

  console.log('\n=== DEMO READY ===');
  console.log('Group login (owner tab):  group@demo.test  /  chaidemo123');
  console.log('Branch view-only is:      Chai Junction — Powai');
  console.log('Individual branch logins (also work as normal owners): branch.bandra@demo.test / chaidemo123, etc.');
  await mongoose.disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
