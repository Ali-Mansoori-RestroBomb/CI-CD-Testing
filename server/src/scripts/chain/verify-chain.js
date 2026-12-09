/**
 * READ-ONLY verification of the cloned 9 Teas branches on TARGET.
 * Compares each new branch against the live source: exact price parity across
 * all items, in-DB referential integrity (recipes/ingredients resolve), table
 * layout, and group wiring.
 *
 *   USE_DEV_DB=1 node src/scripts/chain/verify-chain.js   # verify dev clone
 *   node src/scripts/chain/verify-chain.js                # verify prod
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../../models/Restaurant.js';
import MenuItem from '../../models/MenuItem.js';
import Recipe from '../../models/Recipe.js';
import Ingredient from '../../models/Ingredient.js';
import Preparation from '../../models/Preparation.js';
import Table from '../../models/Table.js';
import RestaurantGroup from '../../models/RestaurantGroup.js';
import GroupMember from '../../models/GroupMember.js';
import { listOwners } from '../../services/groupOwner.service.js';

const USE_DEV = process.env.USE_DEV_DB === '1';
const TARGET_URI = USE_DEV ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
const SLUGS = ['9teas-vasai', '9teas-nalasopara', '9teas-virar'];

const priceKey = (it) => JSON.stringify({
  price: it.price ?? null,
  variants: (it.priceVariants || []).map((v) => ({ k: v.key, p: v.price, z: v.zonePrices })),
  zonePrices: it.zonePrices || null,
  mods: (it.modifierGroups || []).map((g) => ({ n: g.name, o: (g.options || []).map((x) => ({ n: x.name, p: x.price })) })),
});

async function main() {
  // 1) load source prices from prod
  await mongoose.connect(process.env.MONGODB_URI);
  const src = await Restaurant.findOne({ slug: '9teas' }).select('_id').lean();
  const srcItems = await MenuItem.find({ restaurantId: src._id }).lean();
  const srcByName = new Map(srcItems.map((i) => [`${i.category}|||${i.name}`, i]));
  await mongoose.disconnect();

  // 2) verify target branches
  await mongoose.connect(TARGET_URI);
  console.log(`\nVerifying on db=${mongoose.connection.name}  (source: ${srcItems.length} items)\n`);
  let allOk = true;

  for (const slug of SLUGS) {
    const r = await Restaurant.findOne({ slug }).lean();
    if (!r) { console.log(`✗ ${slug}: NOT FOUND`); allOk = false; continue; }
    const rid = r._id;
    const items = await MenuItem.find({ restaurantId: rid }).lean();
    const recipes = await Recipe.find({ restaurantId: rid }).lean();
    const ings = await Ingredient.find({ restaurantId: rid }).lean();
    const preps = await Preparation.find({ restaurantId: rid }).lean();
    const tables = await Table.find({ restaurantId: rid }).sort({ tableNumber: 1 }).lean();

    // price parity — compare the full multiset of price signatures (robust to
    // duplicate item names, e.g. the 4 "Pacakging|Extra" charge rows).
    let missing = 0;
    for (const it of items) if (!srcByName.get(`${it.category}|||${it.name}`)) missing++;
    const srcSig = srcItems.map(priceKey).sort();
    const cloneSig = items.map(priceKey).sort();
    let priceMismatch = srcSig.length === cloneSig.length ? srcSig.filter((v, i) => v !== cloneSig[i]).length : Math.abs(srcSig.length - cloneSig.length);
    // referential integrity in DB
    const itemIds = new Set(items.map((i) => String(i._id)));
    const ingIds = new Set(ings.map((i) => String(i._id)));
    let badRecipe = 0, badRecIng = 0, badPrepIng = 0, badStockLink = 0;
    for (const rc of recipes) {
      if (!itemIds.has(String(rc.menuItemId))) badRecipe++;
      for (const ri of rc.ingredients) if (!ingIds.has(String(ri.ingredientId))) badRecIng++;
    }
    for (const p of preps) for (const ri of p.ingredients) if (ri.ingredientId && !ingIds.has(String(ri.ingredientId))) badPrepIng++;
    for (const it of items) if (it.stockLink?.ingredientId && !ingIds.has(String(it.stockLink.ingredientId))) badStockLink++;

    const counter = tables.filter((t) => t.tableType === 'counter').length;
    const nonac = tables.filter((t) => t.tableType !== 'counter' && !t.isAc).length;
    const acN = tables.filter((t) => t.isAc).length;
    const uniqTokens = new Set(tables.map((t) => t.qrToken)).size === tables.length;

    const ok = missing === 0 && priceMismatch === 0 && badRecipe === 0 && badRecIng === 0 && badPrepIng === 0 && badStockLink === 0 && uniqTokens;
    allOk = allOk && ok;
    console.log(`${ok ? '✓' : '✗'} ${r.name}  (${rid})  groupId=${r.groupId || 'NONE'}  gstin='${r.gstin ?? ''}'`);
    console.log(`    items=${items.length} priceMismatch=${priceMismatch} missingFromSource=${missing}`);
    console.log(`    recipes=${recipes.length} badRecipeLink=${badRecipe} badRecipeIng=${badRecIng} | ings=${ings.length} badStockLink=${badStockLink} | preps=${preps.length} badPrepIng=${badPrepIng}`);
    console.log(`    tables=${tables.length} (counter=${counter}, non-AC=${nonac}, AC=${acN}) uniqueQrTokens=${uniqTokens}`);
    console.log(`    currentStock reset: ${ings.every((i) => (i.currentStock ?? 0) === 0) ? 'all 0 ✓' : 'SOME NONZERO ✗'}`);
  }

  // group
  const ownerRow = await GroupMember.findOne({ email: 'superuser@restrobomb.com', isOwner: true }).lean();
  const grp = ownerRow ? await RestaurantGroup.findById(ownerRow.groupId).lean() : null;
  const owners = grp ? await listOwners(grp._id) : [];
  console.log(`\nGroup: ${grp ? `"${grp.name}" owners=${owners.map((o) => o.email || o.phone).join(',')} branches=${grp.branches.length} access=${[...new Set(grp.branches.map((b) => b.access))].join(',')}` : 'NOT FOUND'}`);

  await mongoose.disconnect();
  console.log(`\n${allOk ? 'ALL CHECKS PASSED ✓' : 'CHECKS FAILED ✗'}`);
  process.exit(allOk ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
