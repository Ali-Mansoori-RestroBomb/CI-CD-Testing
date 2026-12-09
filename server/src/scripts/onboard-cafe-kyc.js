/**
 * Kill Your Cravings (slug `kyc`) — activate + full suite + menu + counter spot + password.
 *
 *   1. Activate, enterprise tier, every plan feature ON, unlimited tables/orders,
 *      never-expire, all 6 feature flags.
 *   2. businessDayStart 05:00 — they trade 7 pm to 4 am. At the default 00:00 a single
 *      night's trade splits across two business days and every daily report, cash drawer
 *      and shift close is wrong. This is the important one.
 *   3. Menu from "New Take away menu - A5.pdf" (40 items / 6 categories).
 *   4. One counter spot (#0).
 *   5. Owner password → kyc@2026
 *
 * DINE-IN vs TAKEAWAY: the file carries two price lists — pages 1-2 are dine-in, page 3
 * is takeaway (confirmed by the owner; takeaway is the cheaper one and the only page
 * listing sizzlers). The platform has no native takeaway pricing — zone pricing keys off
 * a spot's isAc flag and a takeaway order has no spot — so both are carried as per-item
 * variants: `Dine-in` (base) and `Takeaway`. Every item gets both, even where the two
 * prices are equal, so the choice is consistent at the counter.
 *
 * Pure Veg throughout; "Jain Available" is an optional +₹0 tag (absence = regular).
 *
 * Idempotent: matched on (restaurantId, name, category).
 *
 *   node src/scripts/onboard-cafe-kyc.js            # DRY RUN
 *   node src/scripts/onboard-cafe-kyc.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import Table from '../models/Table.js';
import { PLAN_FEATURES } from '../config/plans.js';
import { hashPassword } from '../services/auth.service.js';
import { generateTableToken } from '../services/qr.service.js';

const APPLY = process.argv.includes('--apply');

const RID = '6a6c3180eb43a7ccbd196604';
const NEW_PASSWORD = 'kyc@2026';
const PROD_PWA_BASE = 'https://kyc.restrobomb.com';

const FULL_ACCESS_OVERRIDES = Object.fromEntries(
  Object.keys(PLAN_FEATURES.starter).map((k) =>
    (k === 'tableLimit' || k === 'orderLimit') ? [k, null] : [k, true]),
);
const ALL_FLAGS = {
  'flags.unifiedInventory': true, 'flags.unifiedInventoryPage': true,
  'flags.spotMapOrdering': true, 'flags.inventoryHome': true,
  'flags.pickupBoard': true, 'flags.dailyReportBankOut': true,
};
const FAR_FUTURE = new Date('2099-12-31T00:00:00.000Z');

/** "Jain Available" is printed store-wide; +₹0, absence = regular. */
const gJain = () => ({
  id: 'jain-type', name: 'Type', required: false, min: 0, max: 1,
  options: [{ id: 'jain', label: 'JAIN', priceAdjust: 0 }],
});

/** Dine-in is the base price; takeaway is the page-3 list. */
const px = (dinein, takeaway) => ([
  { key: 'dinein', label: 'Dine-in', price: dinein },
  { key: 'takeaway', label: 'Takeaway', price: takeaway },
]);

const KULCHE = 'Amritsari Chole Kulche';
const PAVBHAJI = 'Pav Bhaji';
const CHAAP = 'Chaap and Starters';
const RICE = 'Rice';
const SIZZLER = 'Sizzlers';
const DRINKS = 'Desi Beverages';

// [category, name, dine-in, takeaway]. Typos on the card corrected: "Corriander" → Coriander,
// "Mix Veg Kulch" → Kulcha (these are the names on the bill and the KOT).
const MENU = [
  [KULCHE, 'Aloo Pyaaz Kulche', 210, 210],
  [KULCHE, 'Amritsari Kulche', 240, 240],
  [KULCHE, 'Pyaaz Cheese Kulche', 270, 270],
  [KULCHE, 'KYC Special Kulcha', 370, 370],
  [KULCHE, 'Cheese Paneer Garlic Kulche', 340, 340],
  [KULCHE, 'Cheese Paneer Masala Kulche', 300, 300],
  [KULCHE, 'Mix Veg Kulcha', 210, 210],
  [KULCHE, 'Chur Chur Naan', 200, 200],
  [KULCHE, 'Butter Naan', 90, 90],
  [KULCHE, 'Dal Makhani', 280, 250],
  [KULCHE, 'Missi Roti', 90, 90],
  [KULCHE, 'Extra Chole', 70, 70],

  [PAVBHAJI, 'Classic Red Pav Bhaji', 230, 210],
  [PAVBHAJI, 'Black Pav Bhaji', 250, 230],
  [PAVBHAJI, 'Special Cheese Pav Bhaji', 330, 300],
  [PAVBHAJI, 'Khada Pav Bhaji', 240, 220],
  [PAVBHAJI, 'Masala Pav', 180, 160],
  [PAVBHAJI, 'Cheese Masala Pav', 250, 220],
  [PAVBHAJI, 'Butter Pav', 20, 20],
  [PAVBHAJI, 'Roasted Papad', 20, 15],
  [PAVBHAJI, 'Cheese Coriander Pav', 130, 120],

  [CHAAP, 'Tandoori Chaap', 320, 320],
  [CHAAP, 'Afghani Chaap', 320, 320],
  [CHAAP, 'Malai Chaap', 320, 320],
  [CHAAP, 'Achari Chaap', 320, 320],
  [CHAAP, 'Tandoori Aloo', 320, 320],
  [CHAAP, 'Paneer Tikka', 320, 320],
  [CHAAP, 'Paneer Multani', 370, 370],
  [CHAAP, 'Paneer Pahadi', 370, 370],
  [CHAAP, 'Paneer Peshawari', 370, 370],

  [RICE, 'Tawa Pulao', 250, 220],
  [RICE, 'Paneer Cheese Pulao', 310, 280],
  [RICE, 'Exotic Pulao', 280, 260],
  [RICE, 'Jeera Rice + Chole', 280, 260],
  [RICE, 'KYC Special Rice', 350, 320],

  // Sizzlers appear ONLY on the takeaway page — no dine-in price is printed, so the same
  // price is used for both rather than inventing a dine-in premium.
  [SIZZLER, 'KYC Special Sizzler', 580, 580],
  [SIZZLER, 'Tandoori Sizzler', 550, 550],
  [SIZZLER, 'Pav Bhaji Sizzler', 350, 350],

  [DRINKS, 'Chaas', 60, 60],
  [DRINKS, 'Lassi', 90, 90],
];

const COURSE = { [CHAAP]: 1, [DRINKS]: 2, [KULCHE]: 3, [PAVBHAJI]: 3, [RICE]: 3, [SIZZLER]: 3 };

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\n🍛 Kill Your Cravings  ${APPLY ? '[APPLY]' : '[DRY RUN]'}`);

  const rid = new mongoose.Types.ObjectId(RID);
  const r = await Restaurant.findById(rid);
  if (!r) throw new Error('restaurant not found');
  console.log(`   ${r.name} · slug ${r.slug} · ${r.owner?.email}`);
  console.log(`   active before: ${r.plan?.isActive ? 'yes' : 'NO'} · businessDayStart ${r.settings?.businessDayStart || '00:00'}\n`);

  if (APPLY) {
    await Restaurant.updateOne({ _id: rid }, {
      $set: {
        'plan.tier': 'enterprise', 'plan.customLabel': 'Full Access (comp)', 'plan.isActive': true,
        'plan.featureOverrides': FULL_ACCESS_OVERRIDES, 'plan.currentPeriodEndsAt': FAR_FUTURE,
        'settings.businessDayStart': '05:00',
        ...ALL_FLAGS,
      },
    });
  }
  console.log(`1. Activate + full suite: enterprise · ${Object.keys(FULL_ACCESS_OVERRIDES).length} features · 6 flags`);
  console.log('2. businessDayStart → 05:00 (they close at 4 am — keeps one night on one business day)');

  let added = 0, updated = 0;
  const byCat = {};
  for (const [i, [c, n, dinein, takeaway]] of MENU.entries()) {
    byCat[c] = (byCat[c] || 0) + 1;
    const doc = {
      restaurantId: rid, category: c, name: n,
      price: dinein,
      priceVariants: px(dinein, takeaway),
      variantType: 'custom',
      modifierGroups: [gJain()],
      isVeg: true,
      isAvailable: true,
      availabilityMode: 'auto',
      sortOrder: i,
      courseOrder: COURSE[c] ?? 3,
    };
    const exists = await MenuItem.findOne({ restaurantId: rid, name: n, category: c });
    if (exists) { if (APPLY) await MenuItem.updateOne({ _id: exists._id }, { $set: doc }); updated++; continue; }
    if (APPLY) await MenuItem.create(doc);
    added++;
  }
  console.log(`3. Menu: ${added} to add / ${updated} existing (${MENU.length} total)`);
  for (const [c, n] of Object.entries(byCat)) console.log(`      ${c.padEnd(26)} ${n}`);
  const diff = MENU.filter(([, , d, t]) => d !== t);
  console.log(`      ${diff.length} items priced differently for takeaway: ${diff.map(([, n, d, t]) => `${n} ${d}/${t}`).join(', ')}`);

  const counter = await Table.findOne({ restaurantId: rid, $or: [{ tableType: 'counter' }, { tableNumber: 0 }] });
  if (counter) console.log(`4. Counter spot: exists (#${counter.tableNumber})`);
  else if (!APPLY) console.log('4. Counter spot: would create #0 "Counter"');
  else {
    const t = await Table.create({
      restaurantId: rid, tableNumber: 0, label: 'Counter', tableType: 'counter',
      isAc: false, capacity: 4, qrToken: generateTableToken(), isActive: true, orderingEnabled: true,
    });
    console.log(`4. Counter spot: created #0 "Counter" (token=${t.qrToken})`);
  }

  if (APPLY) await Restaurant.updateOne({ _id: rid }, { $set: { 'owner.passwordHash': await hashPassword(NEW_PASSWORD) } });
  console.log(`5. Password → ${NEW_PASSWORD}`);

  if (APPLY) {
    const after = await Restaurant.findById(rid).lean();
    const items = await MenuItem.countDocuments({ restaurantId: rid });
    const ctr = await Table.findOne({ restaurantId: rid, tableType: 'counter' }).lean();
    console.log('\n✓ DONE');
    console.log(`   active    : ${after.plan?.isActive} · ${after.plan?.tier}`);
    console.log(`   day start : ${after.settings?.businessDayStart}`);
    console.log(`   menu      : ${items} items`);
    console.log(`   login     : ${after.owner?.email} / ${NEW_PASSWORD}`);
    console.log(`   ordering  : ${PROD_PWA_BASE}`);
    if (ctr) console.log(`   counter   : ${PROD_PWA_BASE}/r/${RID}/counter/${ctr.qrToken}`);
  } else {
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }

  await mongoose.disconnect();
}

main().catch(async (e) => { console.error('ERR', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
