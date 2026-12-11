/**
 * Full onboarding for café — restaurant ID 69dc82a354f9cac3d13cfdf4
 * Source: Café Menu and Operations Manual PDF
 *
 * Usage from server/:
 *   node src/scripts/onboard-cafe-69dc82a3.js
 *
 * Seeds:
 *   1. Ingredient categories (6)
 *   2. Ingredients with min stock & reorder thresholds (12)
 *   3. Preparations — base preps (espresso shot, milk base, tea base, sweetening) (4)
 *   4. Menu items across 3 categories (24)
 *   5. Recipes — linking each menu item to its ingredients with exact quantities (24)
 *   6. Counter table (1) — café is counter-service
 *
 * Safe to re-run — skips anything that already exists.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Ingredient from '../models/Ingredient.js';
import IngredientCategory from '../models/IngredientCategory.js';
import Recipe from '../models/Recipe.js';
import Preparation from '../models/Preparation.js';
import Table from '../models/Table.js';

const RESTAURANT_ID = '69dc82a354f9cac3d13cfdf4';

// ────────────────────────────────────────────────────────
// 1. INGREDIENT CATEGORIES
// ────────────────────────────────────────────────────────
const INGREDIENT_CATEGORIES = [
  { name: 'Beverage Base', sortOrder: 0 },
  { name: 'Dairy', sortOrder: 1 },
  { name: 'Produce', sortOrder: 2 },
  { name: 'Sweeteners', sortOrder: 3 },
  { name: 'Syrups & Sauces', sortOrder: 4 },
  { name: 'Packaging', sortOrder: 5 },
];

// ────────────────────────────────────────────────────────
// 2. INGREDIENTS — from Section 5 (Inventory Plan) + Section 8 (Stock Control)
//    minimumStock = daily estimate from the PDF (reorder point)
//    currentStock = 0 (owner sets actual on first use)
// ────────────────────────────────────────────────────────
const INGREDIENTS = [
  // Beverage Base
  { name: 'Coffee Beans', unit: 'g', minimumStock: 720, costPerUnit: 0, category: 'Beverages', catName: 'Beverage Base',
    notes: '40 drinks × 18g = 720g/day. Reorder at 3 days left.' },
  { name: 'Tea Leaves', unit: 'g', minimumStock: 90, costPerUnit: 0, category: 'Beverages', catName: 'Beverage Base',
    notes: '30 drinks × 2-3g = 60-90g/day. Reorder weekly.' },
  { name: 'Ice', unit: 'kg', minimumStock: 8, costPerUnit: 0, category: 'Other', catName: 'Beverage Base',
    notes: '8-10 kg/day for iced drinks and cold beverages.' },

  // Dairy
  { name: 'Milk', unit: 'litre', minimumStock: 10, costPerUnit: 0, category: 'Dairy', catName: 'Dairy',
    notes: '10-12 litres/day. Reorder daily.' },
  { name: 'Condensed Milk', unit: 'ml', minimumStock: 400, costPerUnit: 0, category: 'Dairy', catName: 'Dairy',
    notes: '400-600 ml/day. Used in Spanish Latte and Vietnamese.' },

  // Produce
  { name: 'Ginger', unit: 'g', minimumStock: 200, costPerUnit: 0, category: 'Produce', catName: 'Produce',
    notes: '200-300g/day. Used in ginger and honey ginger drinks.' },
  { name: 'Lemons', unit: 'piece', minimumStock: 15, costPerUnit: 0, category: 'Produce', catName: 'Produce',
    notes: '15-20 lemons/day. Used in lemon tea and garnish.' },

  // Sweeteners
  { name: 'Honey', unit: 'ml', minimumStock: 300, costPerUnit: 0, category: 'Other', catName: 'Sweeteners',
    notes: '300-400 ml/day. Used in honey ginger tea.' },
  { name: 'Sugar', unit: 'g', minimumStock: 500, costPerUnit: 0, category: 'Dry Goods', catName: 'Sweeteners',
    notes: 'Optional sweetener for teas.' },

  // Syrups & Sauces
  { name: 'Flavoured Syrups', unit: 'ml', minimumStock: 500, costPerUnit: 0, category: 'Beverages', catName: 'Syrups & Sauces',
    notes: 'Green apple, passion fruit, peach, caramel, hazelnut, cinnamon. Keep at least 1 bottle each.' },
  { name: 'Chocolate Sauce', unit: 'g', minimumStock: 400, costPerUnit: 0, category: 'Beverages', catName: 'Syrups & Sauces',
    notes: '400-600g/day. Used in mocha and hot chocolate.' },

  // Packaging
  { name: 'Cups & Lids', unit: 'piece', minimumStock: 120, costPerUnit: 0, category: 'Other', catName: 'Packaging',
    notes: 'Keep one full day of stock plus backup. Straws, stirrers, napkins.' },
];

// ────────────────────────────────────────────────────────
// 3. PREPARATIONS — base preps from Section 3 (Core Recipe Rules)
// ────────────────────────────────────────────────────────
const PREPARATIONS = [
  { name: 'Espresso Shot', category: 'Coffee Base',
    ingredientRefs: [{ name: 'Coffee Beans', quantity: 18, unit: 'g' }],
    notes: '18g beans, 30-36ml output, 25-30 seconds extraction' },
  { name: 'Milk Base (Hot)', category: 'Dairy Base',
    ingredientRefs: [{ name: 'Milk', quantity: 180, unit: 'ml' }],
    notes: '150-200ml for hot milk drinks, steamed' },
  { name: 'Milk Base (Iced)', category: 'Dairy Base',
    ingredientRefs: [{ name: 'Milk', quantity: 150, unit: 'ml' }, { name: 'Ice', quantity: 100, unit: 'g' }],
    notes: '120-180ml milk for iced drinks, depending on ice' },
  { name: 'Tea Base', category: 'Tea Base',
    ingredientRefs: [{ name: 'Tea Leaves', quantity: 3, unit: 'g' }],
    notes: '2-3g tea leaves, 180-200ml water' },
];

// ────────────────────────────────────────────────────────
// 4. MENU ITEMS — 24 items from Sections 1 & 2
// ────────────────────────────────────────────────────────
const MENU = [
  // Tea
  { category: 'Tea', name: 'Red Tea', price: 60, prepTime: 4, stationName: 'Tea Station', ingredients: 'Tea leaves, water, optional sugar' },
  { category: 'Tea', name: 'Ginger Tea', price: 70, prepTime: 5, stationName: 'Tea Station', ingredients: 'Tea leaves, water, fresh ginger' },
  { category: 'Tea', name: 'Herbal Ginger Tea', price: 100, prepTime: 5, stationName: 'Tea Station', ingredients: 'Herbal tea mix, water, ginger, optional honey' },
  { category: 'Tea', name: 'Honey Ginger Tea', price: 100, prepTime: 5, stationName: 'Tea Station', ingredients: 'Tea leaves, water, ginger, honey' },
  { category: 'Tea', name: 'Lemon Tea', price: 70, prepTime: 4, stationName: 'Tea Station', ingredients: 'Tea leaves, water, lemon juice, optional sugar' },

  // Drinks
  { category: 'Drinks', name: 'Green Apple', price: 150, prepTime: 3, stationName: 'Cold Drinks', ingredients: 'Green apple syrup, ice, water or soda' },
  { category: 'Drinks', name: 'Passion Fruit', price: 150, prepTime: 3, stationName: 'Cold Drinks', ingredients: 'Passion fruit syrup, ice, water or soda' },
  { category: 'Drinks', name: 'Peach Iced Tea', price: 150, prepTime: 4, stationName: 'Cold Drinks', ingredients: 'Tea base, peach syrup, ice' },
  { category: 'Drinks', name: 'Iced Americano', price: 140, prepTime: 3, stationName: 'Cold Drinks', ingredients: 'Espresso, cold water, ice' },
  { category: 'Drinks', name: 'Iced Latte', price: 150, prepTime: 3, stationName: 'Cold Drinks', ingredients: 'Espresso, milk, ice' },
  { category: 'Drinks', name: 'Iced Mocha', price: 170, prepTime: 4, stationName: 'Cold Drinks', ingredients: 'Espresso, milk, chocolate sauce, ice' },

  // Coffee
  {
    category: 'Coffee', name: 'Espresso', price: 70, prepTime: 2, stationName: 'Coffee Station',
    ingredients: '18g coffee beans',
    variantType: 'portion',
    priceVariants: [
      { key: 'single', label: 'Single', price: 70 },
      { key: 'double', label: 'Double', price: 90 },
    ],
  },
  { category: 'Coffee', name: 'Cappuccino', price: 120, prepTime: 4, stationName: 'Coffee Station', ingredients: 'Espresso, steamed milk, foam' },
  { category: 'Coffee', name: 'Latte', price: 120, prepTime: 4, stationName: 'Coffee Station', ingredients: 'Espresso, steamed milk, light foam' },
  { category: 'Coffee', name: 'Americano', price: 100, prepTime: 3, stationName: 'Coffee Station', ingredients: 'Espresso, hot water' },
  { category: 'Coffee', name: 'Cinnamon Latte', price: 140, prepTime: 4, stationName: 'Coffee Station', ingredients: 'Espresso, milk, cinnamon powder or syrup' },
  { category: 'Coffee', name: 'Hazelnut Latte', price: 160, prepTime: 4, stationName: 'Coffee Station', ingredients: 'Espresso, milk, hazelnut syrup' },
  { category: 'Coffee', name: 'Caramel Latte', price: 160, prepTime: 4, stationName: 'Coffee Station', ingredients: 'Espresso, milk, caramel syrup' },
  { category: 'Coffee', name: 'Mocha', price: 150, prepTime: 4, stationName: 'Coffee Station', ingredients: 'Espresso, milk, chocolate sauce' },
  { category: 'Coffee', name: 'Spanish Latte', price: 150, prepTime: 4, stationName: 'Coffee Station', ingredients: 'Espresso, milk, condensed milk' },
  { category: 'Coffee', name: 'Vietnamese', price: 150, prepTime: 4, stationName: 'Coffee Station', ingredients: 'Strong coffee, condensed milk, optional ice' },
  { category: 'Coffee', name: 'Irish', price: 150, prepTime: 4, stationName: 'Coffee Station', ingredients: 'Espresso, milk or cream, optional vanilla syrup' },
  { category: 'Coffee', name: 'Hot Chocolate', price: 160, prepTime: 4, stationName: 'Coffee Station', ingredients: 'Milk, chocolate powder or sauce, optional whipped cream' },
];

// ────────────────────────────────────────────────────────
// 5. RECIPES — from Section 4 (Detailed Recipes)
//    Each maps a menu item → list of { ingredientName, quantity, unit }
// ────────────────────────────────────────────────────────
const RECIPES = {
  // Tea
  'Red Tea':            [{ ing: 'Tea Leaves', qty: 3, unit: 'g' }, { ing: 'Sugar', qty: 5, unit: 'g' }],
  'Ginger Tea':         [{ ing: 'Tea Leaves', qty: 3, unit: 'g' }, { ing: 'Ginger', qty: 10, unit: 'g' }],
  'Herbal Ginger Tea':  [{ ing: 'Tea Leaves', qty: 3, unit: 'g' }, { ing: 'Ginger', qty: 15, unit: 'g' }, { ing: 'Honey', qty: 10, unit: 'ml' }],
  'Honey Ginger Tea':   [{ ing: 'Tea Leaves', qty: 3, unit: 'g' }, { ing: 'Ginger', qty: 10, unit: 'g' }, { ing: 'Honey', qty: 15, unit: 'ml' }],
  'Lemon Tea':          [{ ing: 'Tea Leaves', qty: 3, unit: 'g' }, { ing: 'Lemons', qty: 1, unit: 'piece' }, { ing: 'Sugar', qty: 5, unit: 'g' }],

  // Drinks
  'Green Apple':        [{ ing: 'Flavoured Syrups', qty: 30, unit: 'ml' }, { ing: 'Ice', qty: 150, unit: 'g' }],
  'Passion Fruit':      [{ ing: 'Flavoured Syrups', qty: 30, unit: 'ml' }, { ing: 'Ice', qty: 150, unit: 'g' }],
  'Peach Iced Tea':     [{ ing: 'Tea Leaves', qty: 3, unit: 'g' }, { ing: 'Flavoured Syrups', qty: 25, unit: 'ml' }, { ing: 'Ice', qty: 150, unit: 'g' }],
  'Iced Americano':     [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }, { ing: 'Ice', qty: 150, unit: 'g' }],
  'Iced Latte':         [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }, { ing: 'Milk', qty: 150, unit: 'ml' }, { ing: 'Ice', qty: 100, unit: 'g' }],
  'Iced Mocha':         [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }, { ing: 'Milk', qty: 150, unit: 'ml' }, { ing: 'Chocolate Sauce', qty: 20, unit: 'g' }, { ing: 'Ice', qty: 100, unit: 'g' }],

  // Coffee
  'Espresso':           [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }],
  'Cappuccino':         [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }, { ing: 'Milk', qty: 180, unit: 'ml' }],
  'Latte':              [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }, { ing: 'Milk', qty: 200, unit: 'ml' }],
  'Americano':          [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }],
  'Cinnamon Latte':     [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }, { ing: 'Milk', qty: 180, unit: 'ml' }, { ing: 'Flavoured Syrups', qty: 15, unit: 'ml' }],
  'Hazelnut Latte':     [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }, { ing: 'Milk', qty: 180, unit: 'ml' }, { ing: 'Flavoured Syrups', qty: 15, unit: 'ml' }],
  'Caramel Latte':      [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }, { ing: 'Milk', qty: 180, unit: 'ml' }, { ing: 'Flavoured Syrups', qty: 15, unit: 'ml' }],
  'Mocha':              [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }, { ing: 'Milk', qty: 180, unit: 'ml' }, { ing: 'Chocolate Sauce', qty: 20, unit: 'g' }],
  'Spanish Latte':      [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }, { ing: 'Milk', qty: 150, unit: 'ml' }, { ing: 'Condensed Milk', qty: 30, unit: 'ml' }],
  'Vietnamese':         [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }, { ing: 'Condensed Milk', qty: 30, unit: 'ml' }, { ing: 'Ice', qty: 100, unit: 'g' }],
  'Irish':              [{ ing: 'Coffee Beans', qty: 18, unit: 'g' }, { ing: 'Milk', qty: 180, unit: 'ml' }, { ing: 'Flavoured Syrups', qty: 10, unit: 'ml' }],
  'Hot Chocolate':      [{ ing: 'Milk', qty: 250, unit: 'ml' }, { ing: 'Chocolate Sauce', qty: 25, unit: 'g' }],
};

// ────────────────────────────────────────────────────────
// RUNNER
// ────────────────────────────────────────────────────────
async function run() {
  const uri = process.env.MONGODB_URI;
  if (!uri) { console.error('MONGODB_URI required in server/.env'); process.exit(1); }

  await mongoose.connect(uri);
  const rid = new mongoose.Types.ObjectId(RESTAURANT_ID);

  const restaurant = await mongoose.connection.db
    .collection('restaurants')
    .findOne({ _id: rid }, { projection: { name: 1 } });
  if (!restaurant) { console.error(`Restaurant ${RESTAURANT_ID} not found.`); await mongoose.disconnect(); process.exit(1); }

  console.log(`\n🏪 Onboarding "${restaurant.name}" (${RESTAURANT_ID})\n`);

  // ── 1. Ingredient Categories ──
  console.log('━━ 1. Ingredient Categories ━━');
  const catMap = {}; // name → _id
  for (const cat of INGREDIENT_CATEGORIES) {
    let doc = await IngredientCategory.findOne({ restaurantId: rid, name: cat.name }).lean();
    if (!doc) {
      doc = await IngredientCategory.create({ restaurantId: rid, ...cat });
      console.log(`  ADD   ${cat.name}`);
    } else {
      console.log(`  SKIP  ${cat.name}`);
    }
    catMap[cat.name] = doc._id;
  }

  // ── 2. Ingredients ──
  console.log('\n━━ 2. Ingredients (12 items from inventory plan) ━━');
  const ingMap = {}; // name → _id
  for (const ing of INGREDIENTS) {
    let doc = await Ingredient.findOne({ restaurantId: rid, name: ing.name }).lean();
    if (!doc) {
      doc = await Ingredient.create({
        restaurantId: rid,
        name: ing.name,
        unit: ing.unit,
        currentStock: 0,
        minimumStock: ing.minimumStock,
        costPerUnit: ing.costPerUnit,
        category: ing.category,
        categoryId: catMap[ing.catName] || null,
        isActive: true,
      });
      console.log(`  ADD   ${ing.name} (${ing.minimumStock} ${ing.unit} min) — ${ing.notes}`);
    } else {
      console.log(`  SKIP  ${ing.name}`);
    }
    ingMap[ing.name] = doc._id;
  }

  // ── 3. Preparations (base preps) ──
  console.log('\n━━ 3. Preparations (core recipe bases) ━━');
  for (const prep of PREPARATIONS) {
    const exists = await Preparation.findOne({ restaurantId: rid, name: prep.name }).lean();
    if (exists) {
      console.log(`  SKIP  ${prep.name}`);
      continue;
    }
    const prepIngredients = prep.ingredientRefs
      .filter((r) => ingMap[r.name])
      .map((r) => ({ ingredientId: ingMap[r.name], quantity: r.quantity, unit: r.unit }));

    await Preparation.create({
      restaurantId: rid,
      name: prep.name,
      category: prep.category,
      ingredients: prepIngredients,
      yield: 1,
      isActive: true,
    });
    console.log(`  ADD   ${prep.name} — ${prep.notes}`);
  }

  // ── 4. Menu Items ──
  console.log('\n━━ 4. Menu Items (24 beverages) ━━');
  const menuItemMap = {}; // name → _id
  let menuInserted = 0;
  for (let i = 0; i < MENU.length; i++) {
    const item = MENU[i];
    let doc = await MenuItem.findOne({ restaurantId: rid, name: item.name }).lean();
    if (!doc) {
      const payload = {
        restaurantId: rid,
        category: item.category,
        name: item.name,
        price: item.price,
        isVeg: true,
        spiceLevel: 'none',
        prepTime: item.prepTime,
        isAvailable: true,
        sortOrder: i,
        ingredients: item.ingredients,
        courseOrder: 5,
        stationName: item.stationName,
      };
      if (item.priceVariants) {
        payload.priceVariants = item.priceVariants;
        payload.variantType = item.variantType;
      }
      doc = await MenuItem.create(payload);
      console.log(`  ADD   ${item.name} — ₹${item.price} [${item.category} / ${item.stationName}]`);
      menuInserted++;
    } else {
      console.log(`  SKIP  ${item.name}`);
    }
    menuItemMap[item.name] = doc._id;
  }

  // ── 5. Recipes ──
  console.log('\n━━ 5. Recipes (linking menu items → ingredients) ━━');
  let recipeInserted = 0;
  for (const [menuName, recipeIngredients] of Object.entries(RECIPES)) {
    const menuItemId = menuItemMap[menuName];
    if (!menuItemId) { console.log(`  WARN  No menu item found for "${menuName}"`); continue; }

    const exists = await Recipe.findOne({ restaurantId: rid, menuItemId }).lean();
    if (exists) {
      console.log(`  SKIP  ${menuName}`);
      continue;
    }

    const ingredients = recipeIngredients
      .filter((r) => ingMap[r.ing])
      .map((r) => ({ ingredientId: ingMap[r.ing], quantity: r.qty, unit: r.unit }));

    if (ingredients.length === 0) {
      console.log(`  WARN  No matching ingredients for "${menuName}" — skipping recipe`);
      continue;
    }

    await Recipe.create({
      restaurantId: rid,
      menuItemId,
      ingredients,
      yield: 1,
    });
    console.log(`  ADD   ${menuName} (${ingredients.length} ingredients)`);
    recipeInserted++;
  }

  // ── 6. Counter Table (café is counter-service) ──
  console.log('\n━━ 6. Counter Table ━━');
  const counterExists = await Table.findOne({ restaurantId: rid, tableType: 'counter' }).lean();
  if (!counterExists) {
    await Table.create({
      restaurantId: rid,
      tableNumber: 0,
      label: 'Counter Pickup',
      tableType: 'counter',
      qrToken: `counter-${RESTAURANT_ID}-${Date.now()}`,
      isActive: true,
      orderingEnabled: true,
      capacity: 1,
    });
    console.log('  ADD   Counter Pickup table');
  } else {
    console.log('  SKIP  Counter table already exists');
  }

  // ── Summary ──
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('✓ Onboarding complete!');
  console.log(`  Categories:    ${INGREDIENT_CATEGORIES.length}`);
  console.log(`  Ingredients:   ${INGREDIENTS.length}`);
  console.log(`  Preparations:  ${PREPARATIONS.length}`);
  console.log(`  Menu items:    ${menuInserted} new / ${MENU.length} total`);
  console.log(`  Recipes:       ${recipeInserted} new / ${Object.keys(RECIPES).length} total`);
  console.log(`  Stations:      Tea Station, Cold Drinks, Coffee Station`);
  console.log(`  Counter table: ✓`);
  console.log('\nNext steps for owner:');
  console.log('  • Set actual currentStock for each ingredient');
  console.log('  • Set costPerUnit for each ingredient (for recipe costing)');
  console.log('  • Add menu item images from dashboard');
  console.log('  • Generate QR code for counter from Table Management');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
