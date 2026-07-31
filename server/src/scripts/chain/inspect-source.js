/**
 * READ-ONLY inspector for the 9 Teas source restaurant. Prints the exact
 * footprint (collections + counts + relationships) we must clone into new
 * branches. Never writes.
 *
 *   node src/scripts/chain/inspect-source.js              # PROD (MONGODB_URI)
 *   USE_DEV_DB=1 node src/scripts/chain/inspect-source.js # DEV (restrobomb_test)
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../../models/Restaurant.js';
import MenuItem from '../../models/MenuItem.js';
import Recipe from '../../models/Recipe.js';
import Ingredient from '../../models/Ingredient.js';
import IngredientCategory from '../../models/IngredientCategory.js';
import Offer from '../../models/Offer.js';
import Table from '../../models/Table.js';
import ComboTemplate from '../../models/ComboTemplate.js';
import Menu from '../../models/Menu.js';
import RestaurantGroup from '../../models/RestaurantGroup.js';

const useDev = process.env.USE_DEV_DB === '1';
const uri = useDev ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;

async function main() {
  const conn = await mongoose.connect(uri);
  console.log(`\nDB: name=${conn.connection.name}${useDev ? '  [DEV]' : '  [*** PROD ***]'}\n`);

  // Find 9 Teas: by owner email, slug, or name
  const candidates = await Restaurant.find({
    $or: [
      { 'owner.email': '9teas@restrobomb.com' },
      { slug: '9teas' },
      { name: /9\s*teas/i },
      { name: /bhayander/i },
    ],
  }).select('_id name slug segment city groupId owner.email gstin').lean();

  console.log(`Matched ${candidates.length} restaurant(s):`);
  for (const r of candidates) {
    console.log(`  ${r._id}  "${r.name}"  slug=${r.slug || '-'}  segment=${r.segment}  city=${r.city || '-'}  gstin=${r.gstin || '(none)'}  groupId=${r.groupId || '(none)'}  ${r.owner?.email || ''}`);
  }
  if (!candidates.length) { await mongoose.disconnect(); return; }

  // Pick the primary (slug 9teas or owner email match)
  const src = candidates.find((r) => r.slug === '9teas' || r.owner?.email === '9teas@restrobomb.com') || candidates[0];
  const rid = src._id;
  console.log(`\n=== SOURCE: ${src.name} (${rid}) ===`);

  const full = await Restaurant.findById(rid).lean();
  console.log('Restaurant fields present:', Object.keys(full).sort().join(', '));
  console.log('  segment:', full.segment, '| plan.tier:', full.plan?.tier, '| plan.isActive:', full.plan?.isActive);
  console.log('  gstin:', full.gstin || '(none)', '| fssai:', full.fssai || full.settings?.fssai || '(none)');
  console.log('  settings.serviceModel:', JSON.stringify(full.settings?.serviceModel || null));
  console.log('  settings.zonePricing:', JSON.stringify(full.settings?.zonePricing || null));
  console.log('  settings.printerType:', full.settings?.printerType, '| flags:', JSON.stringify(full.flags || {}));
  console.log('  plan.featureOverrides keys:', Object.keys(full.plan?.featureOverrides || {}).length);

  const [items, recipes, ingredients, ingCats, offers, tables, combos, menus] = await Promise.all([
    MenuItem.countDocuments({ restaurantId: rid }),
    Recipe.countDocuments({ restaurantId: rid }),
    Ingredient.countDocuments({ restaurantId: rid }),
    IngredientCategory.countDocuments({ restaurantId: rid }),
    Offer.countDocuments({ restaurantId: rid }),
    Table.countDocuments({ restaurantId: rid }),
    ComboTemplate.countDocuments({ restaurantId: rid }),
    Menu.countDocuments({ restaurantId: rid }),
  ]);
  console.log('\n=== Related collection counts (by restaurantId) ===');
  console.log(`  MenuItem:            ${items}`);
  console.log(`  Recipe:              ${recipes}`);
  console.log(`  Ingredient:          ${ingredients}`);
  console.log(`  IngredientCategory:  ${ingCats}`);
  console.log(`  Offer:               ${offers}`);
  console.log(`  Table:               ${tables}`);
  console.log(`  ComboTemplate:       ${combos}`);
  console.log(`  Menu:                ${menus}`);

  // Relationship samples
  const sampleItem = await MenuItem.findOne({ restaurantId: rid, recipeId: { $ne: null } }).select('name category recipeId stockLink modifierGroups priceVariants').lean();
  console.log('\n=== Sample MenuItem with recipe link ===');
  console.log('  ', JSON.stringify(sampleItem, null, 2)?.slice(0, 800));

  console.log('\n=== Existing tables (tableType / isAc / number / label) ===');
  const tbls = await Table.find({ restaurantId: rid }).select('tableNumber label isAc tableType orderingEnabled capacity').sort({ tableNumber: 1 }).lean();
  for (const t of tbls) console.log(`  #${t.tableNumber ?? '-'} label=${t.label || '-'} type=${t.tableType} ac=${t.isAc} order=${t.orderingEnabled} cap=${t.capacity}`);

  console.log('\n=== Categories on menu (distinct) ===');
  const cats = await MenuItem.distinct('category', { restaurantId: rid });
  console.log('  ', cats.join(' | '));

  // Any existing group?
  const grp = await RestaurantGroup.findOne({ 'branches.restaurantId': rid }).select('name owner.email branches').lean();
  console.log('\n=== Group membership ===');
  console.log('  ', grp ? `In group "${grp.name}" (${grp.branches.length} branches)` : '(not in any group)');

  await mongoose.disconnect();
  console.log('\nDone (read-only).');
}
main().catch((e) => { console.error(e); process.exit(1); });
