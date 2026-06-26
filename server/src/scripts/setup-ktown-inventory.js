/**
 * K-Town complete inventory setup (idempotent) — from the owner's recipe sheet.
 *
 * Adds pack-sizes to existing ingredients, creates the missing bought ingredients +
 * packaging consumables, creates the per-dish recipes (Hot Dog + Corn Dog, faithful to
 * the sheet's grams → converted to each ingredient's stored unit), wires packaging rules,
 * and enables the Direction-D inventory home flag.
 *
 * SAFE + idempotent: upserts by { restaurantId, name } / { restaurantId, menuItemId }.
 * Existing ingredient COSTS are preserved (only pack-size/kind/category are $set; cost is $setOnInsert).
 *
 * Run:  cd server && node src/scripts/setup-ktown-inventory.js          (live)
 *       cd server && node src/scripts/setup-ktown-inventory.js --dry    (log only)
 *
 * ASSUMPTIONS (verify/adjust in the UI — flagged because the sheet didn't specify):
 *  - Veg Sausage "1 piece" ≈ 0.04 kg (40g).
 *  - "35g onion+corn" split 50/50 (17.5g each).
 *  - In-house sauce per-plate ≈ 20g; it's modelled as a BOUGHT item (2kg packet per the sheet),
 *    not Made — its internal recipe isn't in the sheet (convert to Made + add a batch recipe later).
 *  - New-ingredient + packaging COSTS are rough estimates.
 *  - Momo/Dim Sum fillings are NOT in the sheet → only the specified "3g butter per momo plate" +
 *    the per-plate packaging rule are set; add the fillings in the UI.
 *  - Tray/fork/tissue modelled as a per-ORDER (bill) rule; stick per corn-dog; plate per momo/dimsum.
 */
import dns from 'node:dns';
dns.setServers(['1.1.1.1', '8.8.8.8']);
import dotenv from 'dotenv';
dotenv.config({ path: new URL('../../.env', import.meta.url).pathname });
import mongoose from 'mongoose';

const DRY = process.argv.includes('--dry');
const RID = '6a3101325da7ee4544d738d7'; // K-Town

const g = (grams) => Math.round((grams / 1000) * 1e6) / 1e6;  // grams → kg
const ml = (millis) => Math.round((millis / 1000) * 1e6) / 1e6; // ml → litre

// name → { unit, category, cost?, purchase?, isPackaging? }. cost only applied on INSERT.
const INGREDIENTS = [
  // pack-sizes onto existing items (cost preserved)
  { name: 'Cheddar Cheese', unit: 'kg', category: 'Dairy', purchase: { unit: 'packet', stockPerUnit: 0.2, packLabel: '200g packet' } },
  { name: 'Mozzarella', unit: 'kg', category: 'Dairy', purchase: { unit: 'box', stockPerUnit: 0.2, packLabel: '200g box (60pc)' } },
  { name: 'Ramen Noodles', unit: 'kg', category: 'Dry Goods', purchase: { unit: 'box', stockPerUnit: 6, packLabel: '120 × 50g' } },
  { name: 'Cornmeal (Corn Dog Batter)', unit: 'kg', category: 'Dry Goods', purchase: { unit: 'packet', stockPerUnit: 1, packLabel: '1kg packet' } },
  { name: 'Peri Peri Seasoning', unit: 'kg', category: 'Spices', purchase: { unit: 'packet', stockPerUnit: 1, packLabel: '1kg packet' } },
  { name: 'Garlic Chilli Sauce', unit: 'litre', category: 'Sauces', purchase: { unit: 'box', stockPerUnit: 12, packLabel: '12 × 1kg' } },
  { name: 'Schezwan Sauce', unit: 'litre', category: 'Sauces', purchase: { unit: 'box', stockPerUnit: 12, packLabel: '12 × 1kg' } },
  { name: 'Butter', unit: 'kg', category: 'Dairy', purchase: { unit: 'packet', stockPerUnit: 0.5, packLabel: '500g Amul packet' } },
  // missing bought ingredients (cost = estimate)
  { name: 'Lettuce', unit: 'kg', category: 'Produce', cost: 40 },
  { name: 'Onion', unit: 'kg', category: 'Produce', cost: 30 },
  { name: 'Chaat Masala', unit: 'kg', category: 'Spices', cost: 400, purchase: { unit: 'packet', stockPerUnit: 0.1, packLabel: '100g packet' } },
  { name: 'BBQ Sauce', unit: 'litre', category: 'Sauces', cost: 240, purchase: { unit: 'box', stockPerUnit: 12, packLabel: '12 × 1kg' } },
  { name: 'Mayo', unit: 'litre', category: 'Sauces', cost: 200, purchase: { unit: 'box', stockPerUnit: 15, packLabel: '15 × 1kg' } },
  { name: 'Fries', unit: 'kg', category: 'Frozen', cost: 120, purchase: { unit: 'packet', stockPerUnit: 2.5, packLabel: '2.5kg packet' } },
  { name: 'Flamin Hot Cheetos', unit: 'kg', category: 'Dry Goods', cost: 500, purchase: { unit: 'box', stockPerUnit: 2.28, packLabel: '10 × 228g' } },
  { name: 'Breadcrumbs', unit: 'kg', category: 'Dry Goods', cost: 80, purchase: { unit: 'box', stockPerUnit: 10, packLabel: '10 × 1kg' } },
  { name: 'Cooking Oil', unit: 'litre', category: 'Oils', cost: 140, purchase: { unit: 'box', stockPerUnit: 9.6, packLabel: '12 × 800g' } },
  { name: 'In-House Sauce', unit: 'kg', category: 'Sauces', cost: 200, purchase: { unit: 'packet', stockPerUnit: 2, packLabel: '2kg packet' } },
  // packaging / consumables
  { name: 'Tray', unit: 'piece', category: 'Packaging', cost: 3, isPackaging: true },
  { name: 'Stick', unit: 'piece', category: 'Packaging', cost: 1, isPackaging: true, purchase: { unit: 'packet', stockPerUnit: 50, packLabel: '50/packet' } },
  { name: 'Tissue', unit: 'piece', category: 'Packaging', cost: 0.5, isPackaging: true },
  { name: 'Fork', unit: 'piece', category: 'Packaging', cost: 1, isPackaging: true, purchase: { unit: 'packet', stockPerUnit: 100, packLabel: '100/packet' } },
  { name: 'Plate', unit: 'piece', category: 'Packaging', cost: 2, isPackaging: true, purchase: { unit: 'packet', stockPerUnit: 50, packLabel: '50/packet' } },
  { name: 'Small Container', unit: 'piece', category: 'Packaging', cost: 4, isPackaging: true, purchase: { unit: 'packet', stockPerUnit: 100, packLabel: '100/packet' } },
  { name: 'Big Container', unit: 'piece', category: 'Packaging', cost: 6, isPackaging: true },
];

// menuItem name → { ingredients: [{name, quantity}], sauceBlendNote }
const RECIPES = {
  'Cheese Blast': {
    note: 'Sauce blend: In-house 4:1 · Chilli 2:1 · Barbeque 1:1',
    items: [['Cheddar Cheese', g(22)], ['Veg Sausage', g(40)], ['Lettuce', g(27)], ['Onion', g(17.5)], ['Sweet Corn', g(17.5)], ['Jalapeno', g(5)], ['Hot Dog Buns', 1], ['Chaat Masala', g(1)], ['In-House Sauce', g(20)]],
  },
  'Boom Blast': {
    note: 'Sauce blend: 4:3 garlic-chilli : 2 chilli-garlic : 1 bbq',
    items: [['Garlic Chilli Sauce', ml(15)], ['Peri Peri Seasoning', g(1)], ['Veg Sausage', g(40)], ['Lettuce', g(27)], ['Onion', g(17.5)], ['Sweet Corn', g(17.5)], ['Jalapeno', g(5)], ['Hot Dog Buns', 1], ['In-House Sauce', g(20)]],
  },
  'Cheese Boom Blast': {
    note: 'Boom Blast + 22g cheese · blend 4:3:2:1',
    items: [['Cheddar Cheese', g(22)], ['Garlic Chilli Sauce', ml(15)], ['Peri Peri Seasoning', g(1)], ['Veg Sausage', g(40)], ['Lettuce', g(27)], ['Onion', g(17.5)], ['Sweet Corn', g(17.5)], ['Jalapeno', g(5)], ['Hot Dog Buns', 1], ['In-House Sauce', g(20)]],
  },
  'Hatke-Jatke': {
    note: 'Sauce blend: 3:2 chilli-garlic : 1 bbq',
    items: [['Mozzarella', g(50)], ['Cornmeal (Corn Dog Batter)', g(120)], ['Breadcrumbs', g(15)], ['Peri Peri Seasoning', g(1)], ['Chaat Masala', g(1)], ['In-House Sauce', g(20)]],
  },
  'Hot Ramen Dog': {
    note: 'Sauce blend: 3:2 chilli-garlic : 1 bbq',
    items: [['Mozzarella', g(50)], ['Cheddar Cheese', g(22)], ['Ramen Noodles', g(50)], ['Cornmeal (Corn Dog Batter)', g(120)], ['In-House Sauce', g(20)]],
  },
  'Potato Pull-Dog': {
    note: 'Sauce blend: 3:2 chilli-garlic : 1 bbq · per-plate dips schezwan 20g + mayo 20g',
    items: [['Potato', g(58)], ['Fries', g(110)], ['Mozzarella', g(50)], ['Cheddar Cheese', g(22)], ['Cornmeal (Corn Dog Batter)', g(120)], ['In-House Sauce', g(20)], ['Schezwan Sauce', ml(20)], ['Mayo', ml(20)]],
  },
  "Flamin' Hot-Cheetos Dog": {
    note: 'Sauce blend: 2 chilli : 1 chilli-garlic',
    items: [['Flamin Hot Cheetos', g(60)], ['Cornmeal (Corn Dog Batter)', g(120)], ['Mozzarella', g(50)]],
  },
};

// Momo / Premium Momo each get the specified 3g butter per plate (fillings TBD in UI).
const MOMO_ITEMS = ['Veggie Momo', 'Veggie Peri Peri', 'Veggie Cheese', 'Paneer Momo', 'Paneer Tikka', 'Corn N Cheese', 'All In One Plate', 'Tokyo Yasai', 'Mushroom Premium Momo'];

async function main() {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 20000 });
  const db = mongoose.connection.db;
  const rid = new mongoose.Types.ObjectId(RID);
  const ingCol = db.collection('ingredients');
  const recCol = db.collection('recipes');
  const ruleCol = db.collection('packagingrules');
  const miCol = db.collection('menuitems');
  const log = (...a) => console.log(...a);
  let nIng = 0, nRec = 0, nRule = 0;

  // 1. Ingredients (upsert; preserve existing cost via $setOnInsert)
  for (const it of INGREDIENTS) {
    const set = { unit: it.unit, category: it.category, kind: 'bought', isActive: true };
    if (it.purchase) set.purchase = it.purchase;
    if (it.isPackaging) set.isPackaging = true;
    const setOnInsert = { restaurantId: rid, name: it.name, currentStock: 0, minimumStock: 0, costPerUnit: it.cost ?? 0 };
    if (DRY) { log('[ing]', it.name, JSON.stringify({ ...set })); nIng++; continue; }
    await ingCol.updateOne({ restaurantId: rid, name: it.name }, { $set: set, $setOnInsert: setOnInsert }, { upsert: true });
    nIng++;
  }

  // ingredient name → _id map
  const allIng = await ingCol.find({ restaurantId: rid }, { projection: { name: 1 } }).toArray();
  const ingId = {}; for (const i of allIng) ingId[i.name] = i._id;
  const need = (name) => { if (!ingId[name]) { if (DRY) return new mongoose.Types.ObjectId(); throw new Error('missing ingredient: ' + name); } return ingId[name]; };

  // 2. Recipes (upsert by menuItemId)
  const items = await miCol.find({ restaurantId: rid }, { projection: { name: 1 } }).toArray();
  const miId = {}; for (const m of items) miId[m.name] = m._id;
  for (const [mi, def] of Object.entries(RECIPES)) {
    if (!miId[mi]) { log('  ! no menu item:', mi); continue; }
    const ingredients = def.items.map(([n, q]) => ({ ingredientId: need(n), quantity: q }));
    const doc = { ingredients, yield: 1, sauceBlendNote: def.note };
    if (DRY) { log('[recipe]', mi, ingredients.length + ' lines'); nRec++; continue; }
    await recCol.updateOne({ restaurantId: rid, menuItemId: miId[mi] }, { $set: doc, $setOnInsert: { restaurantId: rid, menuItemId: miId[mi] } }, { upsert: true });
    nRec++;
  }
  // Momo plates → 3g butter each
  for (const mi of MOMO_ITEMS) {
    if (!miId[mi]) continue;
    const doc = { ingredients: [{ ingredientId: need('Butter'), quantity: g(3) }], yield: 1, sauceBlendNote: 'Per-plate butter 3g · fillings to be added' };
    if (DRY) { log('[recipe]', mi, 'butter 3g (fillings TBD)'); nRec++; continue; }
    await recCol.updateOne({ restaurantId: rid, menuItemId: miId[mi] }, { $set: doc, $setOnInsert: { restaurantId: rid, menuItemId: miId[mi] } }, { upsert: true });
    nRec++;
  }

  // 3. Packaging rules
  const rules = [];
  rules.push({ name: 'Every order — tray + fork + tissues', scope: 'bill', match: null, items: [{ ingredientId: need('Tray'), quantity: 1 }, { ingredientId: need('Fork'), quantity: 1 }, { ingredientId: need('Tissue'), quantity: 5 }], active: true });
  for (const cd of ['Hatke-Jatke', 'Hot Ramen Dog', 'Potato Pull-Dog', "Flamin' Hot-Cheetos Dog"]) {
    if (miId[cd]) rules.push({ name: cd + ' — stick', scope: 'dish', match: String(miId[cd]), items: [{ ingredientId: need('Stick'), quantity: 1 }], active: true });
  }
  for (const mm of [...MOMO_ITEMS, 'Mushroom', 'Gratin Broccoli', 'Wild Mushroom', 'Water Nut N Corn', 'Truffle Edamame', 'Tuscan Green', 'Spicy Thai', 'Crystal Veggie']) {
    if (miId[mm]) rules.push({ name: mm + ' — plate', scope: 'dish', match: String(miId[mm]), items: [{ ingredientId: need('Plate'), quantity: 1 }], active: true });
  }
  for (const r of rules) {
    if (DRY) { log('[rule]', r.scope, r.name); nRule++; continue; }
    await ruleCol.updateOne({ restaurantId: rid, name: r.name }, { $set: { ...r, restaurantId: rid }, $setOnInsert: { createdAt: new Date() } }, { upsert: true });
    nRule++;
  }

  // 4. Enable the Direction-D inventory home for K-Town
  if (!DRY) await db.collection('restaurants').updateOne({ _id: rid }, { $set: { 'flags.inventoryHome': true } });

  log(`\n${DRY ? '[DRY] ' : ''}K-Town setup: ${nIng} ingredients · ${nRec} recipes · ${nRule} packaging rules · inventoryHome=${DRY ? '(skip)' : 'true'}`);
  await mongoose.disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
