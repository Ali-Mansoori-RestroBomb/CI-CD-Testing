/**
 * 9 Teas — pizza recipes with PER-SIZE quantities (6"/8"/10").
 *
 * The menu was restructured to single pizza items with size variants (keys 6in/8in/10in).
 * Recipe.ingredients[].variantQuantities holds the per-size amount for each ingredient;
 * ingredient.quantity is the base/default (set to the 8" value).
 *
 * Topping COMPOSITION comes from the recipe doc; AMOUNTS are the owner-approved standard
 * set (doc gave no quantities), scaled 6"→8"→10". Combo pizzas are 6"-only (no variants).
 *
 *   node src/scripts/seed-9teas-pizza-recipes.js            # DRY RUN
 *   node src/scripts/seed-9teas-pizza-recipes.js --apply
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import MenuItem from '../models/MenuItem.js';
import Ingredient from '../models/Ingredient.js';
import Recipe from '../models/Recipe.js';

const APPLY = process.argv.includes('--apply');
const RID = '6a360bc9b16d99b89b3bd95d';

// per-size standard amounts [6", 8", 10"]
const AMT = {
  base: [1, 1, 1], sauce: [30, 50, 80], mozz: [60, 100, 150], veg: [20, 30, 45],
  paneer: [30, 50, 75], accent: [10, 15, 25], xcheese: [20, 30, 45], butter: [5, 8, 12],
};
const UNIT = { base: 'piece', sauce: 'ml', mozz: 'g', veg: 'g', paneer: 'g', accent: 'g', xcheese: 'g', butter: 'g', garnish: 'g' };
const SIZE_IDX = { '6in': 0, '8in': 1, '10in': 2 };

// pizza name → { sauce, toppings:[[ingredientName, type, fixedGarnishQty?]] }
const PIZZAS = {
  'Retro Queen (Margherita)': { sauce: 'Pizza Sauce', t: [['Black Pepper', 'garnish', 1]] },
  'Pyaaz Wali Patakha': { sauce: 'Pizza Sauce', t: [['Onion', 'veg']] },
  'Makkai Maar Ke': { sauce: 'Pizza Sauce', t: [['Sweet Corn', 'veg']] },
  'Teekha Tadka': { sauce: 'Pizza Sauce', t: [['Onion', 'veg'], ['Green Chilli', 'garnish', 3], ['Chilly Flakes', 'garnish', 1]] },
  'Jalwa Jalapeno': { sauce: 'Pizza Sauce', t: [['Onion', 'veg'], ['Jalapeno', 'accent']] },
  'Sabji Special': { sauce: 'Pizza Sauce', t: [['Onion', 'veg'], ['Capsicum', 'veg'], ['Tomato', 'veg'], ['Sweet Corn', 'veg'], ['Black Olives', 'accent']] },
  'Bambaiya Masala Pizza': { sauce: 'Peri Peri Sauce', t: [['Onion', 'veg'], ['Red Paprika', 'accent'], ['Black Olives', 'accent']] },
  'Paneer-e-Pizza': { sauce: 'Pizza Sauce', t: [['Onion', 'veg'], ['Capsicum', 'veg'], ['Tomato', 'veg'], ['Paneer', 'paneer']] },
  'Paneer Makhan Maar Ke': { sauce: 'Pizza Sauce', t: [['Onion', 'veg'], ['Paneer', 'paneer'], ['Butter', 'butter'], ['Coriander', 'garnish', 2]] },
  'Angaaron Ka Pizza': { sauce: 'Tandoori Sauce', t: [['Onion', 'veg'], ['Capsicum', 'veg'], ['Jalapeno', 'accent'], ['Coriander', 'garnish', 2]] },
  'Bambaiya Paneer Masala': { sauce: 'Peri Peri Sauce', t: [['Paneer', 'paneer'], ['Onion', 'veg'], ['Red Paprika', 'accent'], ['Black Olives', 'accent']] },
  'Angara 4 Cheese': { sauce: 'Tandoori Sauce', t: [['Process Cheese', 'xcheese'], ['Blend Cheese', 'xcheese'], ['Cheddar Cheese', 'xcheese']] },
  '4 Cheese Wala Pagalpan': { sauce: 'Pizza Sauce', t: [['Process Cheese', 'xcheese'], ['Blend Cheese', 'xcheese'], ['Cheddar Cheese', 'xcheese']] },
  'Paneer Angara': { sauce: 'Tandoori Sauce', t: [['Onion', 'veg'], ['Capsicum', 'veg'], ['Jalapeno', 'accent'], ['Paneer', 'paneer']] },
  "Nostalgia 90's Special Pizza": { sauce: 'Pizza Sauce', t: [['Onion', 'veg'], ['Capsicum', 'veg'], ['Paneer', 'paneer'], ['Sweet Corn', 'veg'], ['Black Olives', 'accent'], ['Jalapeno', 'accent']] },
  'Capsicum Pizza': { sauce: 'Pizza Sauce', t: [['Capsicum', 'veg']] },
  'Tomato Pizza': { sauce: 'Pizza Sauce', t: [['Tomato', 'veg']] },
  // combo pizzas (6"-only)
  'Tomato Pizza (6")': { sauce: 'Pizza Sauce', t: [['Tomato', 'veg']] },
  'Corn Pizza (6")': { sauce: 'Pizza Sauce', t: [['Sweet Corn', 'veg']] },
  'Capsicum Pizza (6")': { sauce: 'Pizza Sauce', t: [['Capsicum', 'veg']] },
  'Onion Pizza (6")': { sauce: 'Pizza Sauce', t: [['Onion', 'veg']] },
};

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const rid = new mongoose.Types.ObjectId(RID);
  const ings = await Ingredient.find({ restaurantId: rid }).select('name').lean();
  const ingId = Object.fromEntries(ings.map((x) => [x.name, x._id]));
  const ALIAS = { 'Pizza Sauce': 'Pizza Pasta Sauce' }; // ingredient renamed in dashboard
  const resolve = (n) => ingId[ALIAS[n] || n];

  console.log(`\n🍕 9 Teas pizza recipes (per-size)  ${APPLY ? '\x1b[31m[APPLY]\x1b[0m' : '\x1b[33m[DRY RUN]\x1b[0m'}\n`);
  let written = 0; const missingIng = new Set(); const missingItem = [];

  for (const [name, def] of Object.entries(PIZZAS)) {
    const item = await MenuItem.findOne({ restaurantId: rid, name }).lean();
    if (!item) { missingItem.push(name); continue; }
    const variants = Array.isArray(item.priceVariants) ? item.priceVariants : [];
    const hasVariants = variants.length > 0;

    // ingredient lines: base + sauce + mozzarella + toppings
    const lines = [
      ['Pizza Base', 'base'],
      [def.sauce, 'sauce'],
      ['Mozzarella', 'mozz'],
      ...def.t,
    ];
    const ingredients = [];
    for (const [ingName, type, fixedQty] of lines) {
      const id = resolve(ingName);
      if (!id) { missingIng.add(ingName); continue; }
      const unit = UNIT[type];
      if (type === 'garnish') {
        ingredients.push({ ingredientId: id, quantity: fixedQty, unit }); // fixed across sizes
        continue;
      }
      const amt = AMT[type];
      if (hasVariants) {
        const vq = variants.map((v) => ({ variantKey: v.key, variantLabel: v.label, quantity: amt[SIZE_IDX[v.key] ?? 1] }));
        const base = variants.find((v) => v.key === '8in') ? amt[1] : amt[SIZE_IDX[variants[0].key] ?? 1];
        ingredients.push({ ingredientId: id, quantity: base, unit, variantQuantities: vq });
      } else {
        ingredients.push({ ingredientId: id, quantity: amt[0], unit }); // combo = 6" only
      }
    }

    if (APPLY) {
      const existing = await Recipe.findOne({ restaurantId: rid, menuItemId: item._id });
      if (existing) await Recipe.updateOne({ _id: existing._id }, { $set: { ingredients, yield: 1 } });
      else await Recipe.create({ restaurantId: rid, menuItemId: item._id, ingredients, yield: 1 });
    }
    const sizes = hasVariants ? variants.map((v) => v.label).join('/') : '6" only';
    console.log(`  ${name.padEnd(30)} ${ingredients.length} ings · ${sizes}`);
    written++;
  }

  console.log(`\n→ ${written} pizza recipes ${APPLY ? 'written' : 'to write'} / ${Object.keys(PIZZAS).length} defined`);
  if (missingItem.length) console.log(`  ⚠ menu items not found: ${missingItem.join(', ')}`);
  if (missingIng.size) console.log(`  ⚠ ingredients not found: ${[...missingIng].join(', ')}`);
  console.log('  Note: amounts are the approved standard set; garnish (pepper/coriander/green chilli/flakes) fixed across sizes.');
  if (!APPLY) console.log('\n--- DRY RUN. Re-run with --apply.');
  await mongoose.disconnect();
  process.exit(0);
}
run().catch((e) => { console.error(e); process.exit(1); });
