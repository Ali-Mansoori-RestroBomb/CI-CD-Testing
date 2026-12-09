/**
 * Provision the 9 Teas chain: clone the live Bhayander menu into 3 new branches
 * (Vasai, Nalasopara, Virar — byte-for-byte menu + price), then create a
 * RestaurantGroup with a master-admin owner and attach all 4 branches.
 *
 * SAFE BY DEFAULT:
 *   - Reads SOURCE (prod) read-only, buffers into memory, disconnects.
 *   - Writes to TARGET only with --apply. Dry-run prints the plan.
 *   - TARGET = restrobomb_test when USE_DEV_DB=1, else prod (MONGODB_URI).
 *   - Applying to PROD additionally requires --prod-confirm.
 *   - Idempotent: a branch whose owner email already exists is reused, not
 *     re-cloned; the group is upserted by owner email.
 *   - Does NOT punch/settle any orders. Bhayander is untouched except its
 *     groupId link.
 *
 *   # Dry-run, read prod → would-write dev:
 *   USE_DEV_DB=1 node src/scripts/chain/provision-9teas-chain.js
 *   # Apply to dev (dry-run rehearsal):
 *   USE_DEV_DB=1 node src/scripts/chain/provision-9teas-chain.js --apply
 *   # Apply to PROD (the real thing):
 *   node src/scripts/chain/provision-9teas-chain.js --apply --prod-confirm
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../../models/Restaurant.js';
import MenuItem from '../../models/MenuItem.js';
import Recipe from '../../models/Recipe.js';
import Ingredient from '../../models/Ingredient.js';
import IngredientCategory from '../../models/IngredientCategory.js';
import Preparation from '../../models/Preparation.js';
import Supplier from '../../models/Supplier.js';
import Offer from '../../models/Offer.js';
import Table from '../../models/Table.js';
import ComboTemplate from '../../models/ComboTemplate.js';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import GroupMember from '../../models/GroupMember.js';
import { createOwnerRow } from '../../services/groupOwner.service.js';
import { hashPassword } from '../../services/auth.service.js';
import { generateTableToken, getQrUrlForToken } from '../../services/qr.service.js';

const { Types } = mongoose;
const APPLY = process.argv.includes('--apply');
const PROD_CONFIRM = process.argv.includes('--prod-confirm');
const USE_DEV = process.env.USE_DEV_DB === '1';
const SOURCE_URI = process.env.MONGODB_URI;             // always prod = the live menu
const TARGET_URI = USE_DEV ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;

const SOURCE_SLUG = '9teas';

// ---- Branch specs ---------------------------------------------------------
// tables: array of { n, type:'counter'|'dine_in', ac:bool, label?, cap? }
function nonAc(from, to) { const a = []; for (let n = from; n <= to; n++) a.push({ n, type: 'dine_in', ac: false }); return a; }
function ac(from, to) { const a = []; for (let n = from; n <= to; n++) a.push({ n, type: 'dine_in', ac: true }); return a; }
const COUNTER = { n: 0, type: 'counter', ac: false, label: 'Counter Pickup' };

const BRANCHES = [
  {
    key: 'vasai',
    name: '9 Teas Vasai (Evershine)',
    slug: '9teas-vasai',
    ownerName: 'Amit',
    email: '9teasvasai@restrobomb.com',
    password: 'nineteasvasai@2026',
    phone: '9987377028',
    address: 'Shop E/19, Sai Ashish Tower, opp. SBI Bank, Evershine City',
    addressLine2: 'Vasai East',
    city: 'Vasai', state: 'Maharashtra', pincode: '401208',
    tables: [COUNTER, ...nonAc(1, 5)],                   // 0 counter, 1-5 non-AC (6)
  },
  {
    key: 'nalasopara',
    name: '9 Teas Nalasopara',
    slug: '9teas-nalasopara',
    ownerName: 'Amit',
    email: '9teasnalasopara@restrobomb.com',
    password: 'nineteasnalasopara@2026',
    phone: '9768014546',
    address: 'Shop 16, Akansha Commercial CHS Ltd, Achole Rd',
    addressLine2: 'Nalasopara East',
    city: 'Nalasopara', state: 'Maharashtra', pincode: '401209',
    tables: [COUNTER, ...nonAc(1, 4), ...ac(5, 14)],     // 0 counter, 1-4 non-AC, 5-14 AC (15)
  },
  {
    key: 'virar',
    name: '9 Teas Virar',
    slug: '9teas-virar',
    ownerName: 'Amit',
    email: '9teasvirar@restrobomb.com',
    password: 'nineteasvirar@2026',
    phone: '7887546727',
    address: 'Shop 5, Paradise Park Bldg 5, behind New Viva College',
    addressLine2: 'Virar West',
    city: 'Virar', state: 'Maharashtra', pincode: '401303',
    tables: [COUNTER, ...nonAc(1, 14)],                  // 0 counter, 1-14 non-AC (15)
  },
];

const GROUP = {
  name: '9 Teas',
  ownerName: 'Amit',
  ownerEmail: 'superuser@restrobomb.com',
  ownerPhone: '9987377028',
  password: 'nineteasmaster@2026',
};

// Restaurant fields to COPY from source (whitelist — never copy tokens/secrets).
const COPY_REST_FIELDS = ['segment', 'stateCode', 'plan', 'settings', 'flags', 'moodPresets', 'banners', 'onboarding', 'paymentStatus'];

const strip = (d) => { const o = { ...d }; delete o._id; delete o.__v; delete o.createdAt; delete o.updatedAt; return o; };
const map = (m, id) => (id == null ? id : (m.get(String(id)) || null));

// ---- Load source (read-only) ---------------------------------------------
async function loadSource() {
  console.log(`\n[SOURCE] connecting to prod (read-only)…`);
  await mongoose.connect(SOURCE_URI);
  console.log(`[SOURCE] db=${mongoose.connection.name}`);
  const src = await Restaurant.findOne({ slug: SOURCE_SLUG }).lean();
  if (!src) throw new Error(`Source restaurant slug=${SOURCE_SLUG} not found`);
  const rid = src._id;
  const [suppliers, ingCats, ingredients, preparations, menuItems, recipes, offers, combos] = await Promise.all([
    Supplier.find({ restaurantId: rid }).lean(),
    IngredientCategory.find({ restaurantId: rid }).lean(),
    Ingredient.find({ restaurantId: rid }).lean(),
    Preparation.find({ restaurantId: rid }).lean(),
    MenuItem.find({ restaurantId: rid }).lean(),
    Recipe.find({ restaurantId: rid }).lean(),
    Offer.find({ restaurantId: rid }).lean(),
    ComboTemplate.find({ restaurantId: rid }).lean(),
  ]);
  const data = { src, rid, suppliers, ingCats, ingredients, preparations, menuItems, recipes, offers, combos };
  console.log(`[SOURCE] "${src.name}" (${rid}) — items=${menuItems.length} recipes=${recipes.length} ingredients=${ingredients.length} preps=${preparations.length} suppliers=${suppliers.length} ingCats=${ingCats.length} offers=${offers.length} combos=${combos.length}`);
  await mongoose.disconnect();
  return data;
}

// ---- Build remapped docs for one branch ----------------------------------
function buildBranchDocs(data, newRid, spec, passwordHash) {
  const { src } = data;
  // Pre-generate id maps so forward + backward references all resolve.
  const supMap = new Map(data.suppliers.map((d) => [String(d._id), new Types.ObjectId()]));
  const catMap = new Map(data.ingCats.map((d) => [String(d._id), new Types.ObjectId()]));
  const ingMap = new Map(data.ingredients.map((d) => [String(d._id), new Types.ObjectId()]));
  const prepMap = new Map(data.preparations.map((d) => [String(d._id), new Types.ObjectId()]));
  const itemMap = new Map(data.menuItems.map((d) => [String(d._id), new Types.ObjectId()]));

  const restaurant = { _id: newRid, name: spec.name, slug: spec.slug,
    owner: { name: spec.ownerName, email: spec.email, phone: spec.phone, passwordHash },
    address: spec.address, addressLine2: spec.addressLine2, city: spec.city, state: spec.state, pincode: spec.pincode,
    gstin: '', groupId: null, isTestStore: false, isSuspended: false, lastInvoiceNumber: 0 };
  for (const f of COPY_REST_FIELDS) if (src[f] !== undefined) restaurant[f] = src[f];

  const suppliers = data.suppliers.map((d) => ({ ...strip(d), _id: supMap.get(String(d._id)), restaurantId: newRid }));
  const ingCats = data.ingCats.map((d) => ({ ...strip(d), _id: catMap.get(String(d._id)), restaurantId: newRid }));
  const ingredients = data.ingredients.map((d) => {
    const o = { ...strip(d), _id: ingMap.get(String(d._id)), restaurantId: newRid, currentStock: 0 };
    if (o.categoryId) o.categoryId = map(catMap, o.categoryId);
    if (o.supplierId) o.supplierId = map(supMap, o.supplierId);
    // remap any nested ingredientId self-references (packaging/conversions)
    remapNestedIngredientIds(o, ingMap);
    return o;
  });
  const preparations = data.preparations.map((d) => {
    const o = { ...strip(d), _id: prepMap.get(String(d._id)), restaurantId: newRid };
    o.ingredients = (o.ingredients || []).map((ri) => ({ ...ri, ingredientId: map(ingMap, ri.ingredientId) }));
    return o;
  });
  const menuItems = data.menuItems.map((d) => {
    const o = { ...strip(d), _id: itemMap.get(String(d._id)), restaurantId: newRid, manualToggledBy: null };
    delete o.importId; // do not carry cross-branch ConnectImport reference
    if (o.ingredientLink?.ingredientId) o.ingredientLink.ingredientId = map(ingMap, o.ingredientLink.ingredientId);
    if (o.stockLink?.ingredientId) o.stockLink.ingredientId = map(ingMap, o.stockLink.ingredientId);
    if (o.preparationId) o.preparationId = map(prepMap, o.preparationId);
    return o;
  });
  const recipes = data.recipes.map((d) => {
    const o = { ...strip(d), _id: new Types.ObjectId(), restaurantId: newRid, menuItemId: map(itemMap, d.menuItemId) };
    o.ingredients = (o.ingredients || []).map((ri) => ({ ...ri, ingredientId: map(ingMap, ri.ingredientId) }));
    return o;
  });
  const offers = data.offers.map((d) => {
    const o = { ...strip(d), _id: new Types.ObjectId(), restaurantId: newRid };
    if (Array.isArray(o.itemIds)) o.itemIds = o.itemIds.map((id) => map(itemMap, id)).filter(Boolean);
    if (Array.isArray(o.comboItems)) o.comboItems = o.comboItems.map((c) => ({ ...c, itemId: map(itemMap, c.itemId) }));
    if (Array.isArray(o.priceOverrides)) o.priceOverrides = o.priceOverrides.map((p) => ({ ...p, itemId: map(itemMap, p.itemId) }));
    return o;
  });
  const combos = data.combos.map((d) => ({ ...strip(d), _id: new Types.ObjectId(), restaurantId: newRid }));

  // Note: qrUrl is intentionally NOT stored. Every read path (table list,
  // QR-PDF, print) recomputes it from qrToken with the SERVER's env, so baking
  // it here would just cache the runner's local base (e.g. localhost). Store the
  // token only; the prod server renders the correct https://<slug>.<domain>/… URL.
  const tables = spec.tables.map((t) => ({
    restaurantId: newRid, tableNumber: t.n, label: t.label || undefined, isAc: !!t.ac,
    tableType: t.type, capacity: t.cap || 4, orderingEnabled: true, isActive: true,
    qrToken: generateTableToken(),
  }));

  return { restaurant, suppliers, ingCats, ingredients, preparations, menuItems, recipes, offers, combos, tables,
    maps: { supMap, catMap, ingMap, prepMap, itemMap } };
}

function remapNestedIngredientIds(obj, ingMap) {
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (k === 'ingredientId' && v) { obj[k] = map(ingMap, v) || v; }
    else if (Array.isArray(v)) v.forEach((e) => e && typeof e === 'object' && remapNestedIngredientIds(e, ingMap));
    else if (v && typeof v === 'object' && !(v instanceof Types.ObjectId)) remapNestedIngredientIds(v, ingMap);
  }
}

// integrity check on built docs (before any write)
function verifyDocs(b, data) {
  const errs = [];
  const newItemIds = new Set(b.menuItems.map((m) => String(m._id)));
  const newIngIds = new Set(b.ingredients.map((m) => String(m._id)));
  for (const r of b.recipes) {
    if (!r.menuItemId || !newItemIds.has(String(r.menuItemId))) errs.push(`recipe -> menuItemId unresolved`);
    for (const ri of r.ingredients) if (!ri.ingredientId || !newIngIds.has(String(ri.ingredientId))) errs.push(`recipe ingredient unresolved`);
  }
  for (const p of b.preparations) for (const ri of p.ingredients) if (ri.ingredientId && !newIngIds.has(String(ri.ingredientId))) errs.push(`prep ingredient unresolved`);
  if (b.menuItems.length !== data.menuItems.length) errs.push(`item count ${b.menuItems.length} != ${data.menuItems.length}`);
  if (b.recipes.length !== data.recipes.length) errs.push(`recipe count ${b.recipes.length} != ${data.recipes.length}`);
  if (b.ingredients.length !== data.ingredients.length) errs.push(`ingredient count ${b.ingredients.length} != ${data.ingredients.length}`);
  return errs;
}

async function main() {
  const targetIsProd = TARGET_URI === process.env.MONGODB_URI;
  console.log('='.repeat(70));
  console.log(`9 TEAS CHAIN PROVISION  |  mode=${APPLY ? 'APPLY' : 'DRY-RUN'}  |  target=${targetIsProd ? '*** PROD (restrobomb) ***' : 'DEV (restrobomb_test)'}`);
  console.log('='.repeat(70));
  if (APPLY && targetIsProd && !PROD_CONFIRM) {
    console.error('\nRefusing to APPLY to PROD without --prod-confirm. Aborting.');
    process.exit(1);
  }

  const data = await loadSource();
  const bhayanderRid = data.rid;

  console.log(`\n[TARGET] connecting to ${targetIsProd ? 'PROD' : 'DEV'}…`);
  await mongoose.connect(TARGET_URI);
  console.log(`[TARGET] db=${mongoose.connection.name}`);

  const branchRids = [];
  for (const spec of BRANCHES) {
    const existing = await Restaurant.findOne({ 'owner.email': spec.email }).select('_id name').lean();
    if (existing) {
      console.log(`\n• ${spec.name}: already exists (${existing._id}) — reusing, not re-cloning.`);
      branchRids.push(existing._id);
      continue;
    }
    const newRid = new Types.ObjectId();
    const passwordHash = await hashPassword(spec.password);
    const b = buildBranchDocs(data, newRid, spec, passwordHash);
    const errs = verifyDocs(b, data);
    console.log(`\n• ${spec.name}  (slug=${spec.slug})`);
    console.log(`    new _id: ${newRid}`);
    console.log(`    tables: ${b.tables.length} (${b.tables.filter((t) => t.tableType === 'counter').length} counter, ${b.tables.filter((t) => !t.isAc && t.tableType !== 'counter').length} non-AC, ${b.tables.filter((t) => t.isAc).length} AC)`);
    console.log(`    clone: items=${b.menuItems.length} recipes=${b.recipes.length} ingredients=${b.ingredients.length} preps=${b.preparations.length} suppliers=${b.suppliers.length} ingCats=${b.ingCats.length} offers=${b.offers.length} combos=${b.combos.length}`);
    console.log(`    integrity: ${errs.length ? 'FAIL — ' + errs.slice(0, 5).join('; ') : 'OK'}`);
    if (errs.length) { console.error('    Aborting: integrity errors.'); process.exit(1); }
    if (APPLY) {
      await Restaurant.create(b.restaurant);
      if (b.suppliers.length) await Supplier.insertMany(b.suppliers);
      if (b.ingCats.length) await IngredientCategory.insertMany(b.ingCats);
      if (b.ingredients.length) await Ingredient.insertMany(b.ingredients);
      if (b.preparations.length) await Preparation.insertMany(b.preparations);
      if (b.menuItems.length) await MenuItem.insertMany(b.menuItems);
      if (b.recipes.length) await Recipe.insertMany(b.recipes);
      if (b.offers.length) await Offer.insertMany(b.offers);
      if (b.combos.length) await ComboTemplate.insertMany(b.combos);
      if (b.tables.length) await Table.insertMany(b.tables);
      console.log('    → written.');
    }
    branchRids.push(newRid);
  }

  // ---- Group ----
  const allBranchIds = [bhayanderRid, ...branchRids];
  console.log(`\n• Group "${GROUP.name}"  owner=${GROUP.ownerEmail}`);
  console.log(`    branches (${allBranchIds.length}): Bhayander + ${BRANCHES.map((b) => b.key).join(', ')}`);
  if (APPLY) {
    const ownerRow = await GroupMember.findOne({ email: GROUP.ownerEmail, isOwner: true });
    let group = ownerRow ? await RestaurantGroup.findById(ownerRow.groupId) : null;
    if (!group) {
      group = await RestaurantGroup.create({
        name: GROUP.name, slug: '9teas-group',
        branches: allBranchIds.map((id) => ({ restaurantId: id, access: 'full' })),
      });
      await createOwnerRow({ groupId: group._id, name: GROUP.ownerName, email: GROUP.ownerEmail, phone: GROUP.ownerPhone, passwordHash: await hashPassword(GROUP.password) });
      console.log(`    → group created (${group._id}).`);
    } else {
      const have = new Set(group.branches.map((b) => String(b.restaurantId)));
      for (const id of allBranchIds) if (!have.has(String(id))) group.branches.push({ restaurantId: id, access: 'full' });
      await group.save();
      console.log(`    → group existed (${group._id}); branches synced to ${group.branches.length}.`);
    }
    await Restaurant.updateMany({ _id: { $in: allBranchIds } }, { $set: { groupId: group._id } });
    console.log(`    → groupId set on ${allBranchIds.length} branches.`);
  }

  await mongoose.disconnect();
  console.log(`\n${APPLY ? 'APPLIED.' : 'DRY-RUN complete (no writes).'}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
