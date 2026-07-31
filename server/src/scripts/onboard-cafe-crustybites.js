/**
 * The Crusty Bites Pizza (slug `cbp`) — activate + full suite + menu + password.
 *
 *   1. Trim the trailing space in the name, activate, enterprise tier, every plan
 *      feature ON (built from PLAN_FEATURES.starter so newer keys are picked up),
 *      unlimited tables/orders, never-expire, all 6 feature flags.
 *   2. Menu from the two printed cards (21-03 01 + 02): 11 pizzas + 3 garlic breads.
 *      Pizzas carry 7 inch (1 person) / 10 inch (2 people) serving variants.
 *   3. Owner password → crustybites@2026
 *
 * JAIN is a CHOICE, not a second category: the printed Jain card repeats the same ten
 * pizzas at IDENTICAL prices (190/270 … 280/390), so it is an optional +₹0 modifier
 * rather than duplicate items. The Jain build swaps onion for zucchini — the kitchen
 * reads the JAIN tag on the KOT. Barbeque Paneer is deliberately excluded: it is the
 * one pizza with no Jain version on the card.
 *
 * Idempotent: menu matched on (restaurantId, name, category); re-running updates price
 * and description rather than duplicating.
 *
 *   node src/scripts/onboard-cafe-crustybites.js            # DRY RUN
 *   node src/scripts/onboard-cafe-crustybites.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import { PLAN_FEATURES } from '../config/plans.js';
import { hashPassword } from '../services/auth.service.js';

const APPLY = process.argv.includes('--apply');

const RID = '6a6c2d0deb43a7ccbd194c76';
const NEW_PASSWORD = 'crustybites@2026';
const PROD_PWA_BASE = 'https://cbp.restrobomb.com';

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

// ── Modifier groups ──
/** Optional JAIN toggle. Absence = regular, so the common order stays one tap. +₹0:
 *  the printed Jain card charges exactly the same as the regular card. */
const gJain = () => ({
  id: 'jain-type', name: 'Type', required: false, min: 0, max: 1,
  options: [{ id: 'jain', label: 'JAIN', priceAdjust: 0 }],
});
/** "Extra Topping ₹40/-" is printed on both cards. */
const gExtraTopping = () => ({
  id: 'extra-topping', name: 'Extra Topping', required: false, min: 0, max: 1,
  options: [{ id: 'extra-topping-1', label: 'Extra Topping', priceAdjust: 40 }],
});

const sizes = (small, large) => ([
  { key: '7in', label: '7 inch (1 person)', price: small },
  { key: '10in', label: '10 inch (2 people)', price: large },
]);

const PIZZA = 'Pizza';
const BREAD = 'Garlic Bread';

const MENU = [
  // ── Pizzas — base price is the 7 inch ──
  { c: PIZZA, n: 'Classic Margarita',        p: 190, v: sizes(190, 270), jain: true,  d: 'Signature San Marzano sauce, mozzarella, cherry tomato, basil leaves.' },
  { c: PIZZA, n: 'Cheese Lovers Margarita',  p: 220, v: sizes(220, 290), jain: true,  d: 'Signature San Marzano sauce, double mozzarella, cherry tomato, basil leaves.' },
  { c: PIZZA, n: 'Cheese & Corn',            p: 230, v: sizes(230, 300), jain: true,  d: 'Signature San Marzano sauce, corn, basil leaves.' },
  { c: PIZZA, n: 'Spicy Jalapeno Fiesta',    p: 230, v: sizes(230, 300), jain: true,  d: 'Signature San Marzano sauce, jalapeno, onion, capsicum. Jain: zucchini instead of onion.', spice: 'hot' },
  { c: PIZZA, n: 'Garden Fresh',             p: 230, v: sizes(230, 300), jain: true,  d: 'Signature San Marzano sauce, onion, capsicum, corn. Jain: zucchini instead of onion.' },
  { c: PIZZA, n: 'Veg Exotica',              p: 250, v: sizes(250, 330), jain: true,  d: 'Signature San Marzano sauce, jalapeno, zucchini, baby corn, cherry tomato.' },
  { c: PIZZA, n: 'Overloaded Farm House',    p: 270, v: sizes(270, 370), jain: true,  d: 'Signature San Marzano sauce, jalapeno, zucchini, baby corn, onion, capsicum, cherry tomato, olives.', best: true },
  { c: PIZZA, n: 'Veg Tandoori Delight',     p: 260, v: sizes(260, 350), jain: true,  d: 'Signature San Marzano sauce, onion, capsicum, jalapeno. Jain: zucchini instead of onion.' },
  { c: PIZZA, n: 'Tandoori Paneer Tikka',    p: 280, v: sizes(280, 390), jain: true,  d: 'Signature San Marzano sauce, onion, capsicum, jalapeno. Jain: zucchini instead of onion.', best: true },
  { c: PIZZA, n: 'Mexican Paneer Peri Peri', p: 280, v: sizes(280, 390), jain: true,  d: 'Signature San Marzano sauce, onion, capsicum, cherry tomato, olives.', best: true, spice: 'hot' },
  // the one pizza with no Jain version on the card
  { c: PIZZA, n: 'Barbeque Paneer',          p: 280, v: sizes(280, 390), jain: false, d: 'Signature San Marzano sauce, onion, capsicum, olives, cherry tomato.' },

  // ── Garlic bread — hand tossed, single size ──
  { c: BREAD, n: 'Classic Garlic Bread', p: 120, d: 'Hand tossed.' },
  { c: BREAD, n: 'Cheese Garlic Bread',  p: 150, d: 'Hand tossed.' },
  { c: BREAD, n: 'Veggie Garlic Bread',  p: 180, d: 'Hand tossed. Mozzarella cheese, onion, zucchini, capsicum.' },
];

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log(`\n🍕 The Crusty Bites Pizza  ${APPLY ? '[APPLY]' : '[DRY RUN]'}`);

  const rid = new mongoose.Types.ObjectId(RID);
  const r = await Restaurant.findById(rid);
  if (!r) throw new Error('restaurant not found');
  console.log(`   ${JSON.stringify(r.name)} · slug ${r.slug} · ${r.owner?.email}`);
  console.log(`   active before: ${r.plan?.isActive ? 'yes' : 'NO'} · tier ${r.plan?.tier}\n`);

  // ── 1. Activate + full suite ──
  if (APPLY) {
    await Restaurant.updateOne({ _id: rid }, {
      $set: {
        name: String(r.name).trim(),          // stored with a trailing space
        'plan.tier': 'enterprise',
        'plan.customLabel': 'Full Access (comp)',
        'plan.isActive': true,
        'plan.featureOverrides': FULL_ACCESS_OVERRIDES,
        'plan.currentPeriodEndsAt': FAR_FUTURE,
        ...ALL_FLAGS,
      },
    });
  }
  console.log(`1. Activate + full suite: enterprise · ${Object.keys(FULL_ACCESS_OVERRIDES).length} features ON · 6 flags ON · name trimmed`);

  // ── 2. Menu ──
  let added = 0, updated = 0;
  for (const [i, it] of MENU.entries()) {
    const modifierGroups = it.c === PIZZA
      ? [...(it.jain ? [gJain()] : []), gExtraTopping()]
      : undefined;
    const doc = {
      restaurantId: rid, category: it.c, name: it.n, price: it.p,
      description: it.d,
      ...(it.v ? { priceVariants: it.v, variantType: 'serving' } : {}),
      ...(modifierGroups ? { modifierGroups } : {}),
      isVeg: true,
      spiceLevel: it.spice || 'none',
      prepTime: it.c === PIZZA ? 15 : 8,
      isAvailable: true,
      availabilityMode: 'auto',
      isManualBestseller: !!it.best,
      sortOrder: i,
      courseOrder: it.c === PIZZA ? 3 : 1,
    };
    const exists = await MenuItem.findOne({ restaurantId: rid, name: it.n, category: it.c });
    if (exists) {
      if (APPLY) await MenuItem.updateOne({ _id: exists._id }, { $set: doc });
      updated++;
      continue;
    }
    if (APPLY) await MenuItem.create(doc);
    added++;
    const tags = [it.v ? `${it.v[0].price}/${it.v[1].price}` : `₹${it.p}`, it.jain ? 'JAIN' : '', it.best ? 'BEST' : ''].filter(Boolean).join(' · ');
    console.log(`   ${added.toString().padStart(2)}. ${it.n.padEnd(26)} ${tags}`);
  }
  console.log(`2. Menu: ${added} to add / ${updated} existing (${MENU.length} on the cards)`);

  // ── 3. Password ──
  if (APPLY) {
    await Restaurant.updateOne({ _id: rid }, { $set: { 'owner.passwordHash': await hashPassword(NEW_PASSWORD) } });
  }
  console.log(`3. Password → ${NEW_PASSWORD}`);

  if (APPLY) {
    const after = await Restaurant.findById(rid).lean();
    const items = await MenuItem.countDocuments({ restaurantId: rid });
    console.log('\n✓ DONE');
    console.log(`   name        : ${JSON.stringify(after.name)}`);
    console.log(`   active      : ${after.plan?.isActive} · ${after.plan?.tier} (${after.plan?.customLabel})`);
    console.log(`   menu        : ${items} items`);
    console.log(`   login       : ${after.owner?.email} / ${NEW_PASSWORD}`);
    console.log(`   dashboard   : https://app.restrobomb.com/login`);
    console.log(`   ordering    : ${PROD_PWA_BASE}`);
    console.log(`   spots       : ${'0 — none created (not requested); dine-in ordering needs at least one'}`);
  } else {
    console.log('\n--- DRY RUN. Re-run with --apply.');
  }

  await mongoose.disconnect();
}

main().catch(async (e) => { console.error('ERR', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
