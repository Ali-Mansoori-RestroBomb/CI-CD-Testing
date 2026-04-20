// server/scripts/validateRecipeUnits.js
//
// Flags recipe ingredients whose unit disagrees with the referenced Ingredient's unit.
// The mutator computes `maxServable = floor(stock / perUnit)` — mixed units (e.g. recipe 'g'
// against ingredient 'kg') silently break availability. This script surfaces those mismatches.
//
// Usage:
//   node scripts/validateRecipeUnits.js                 # all restaurants
//   node scripts/validateRecipeUnits.js <restaurantId>  # single restaurant
//   node scripts/validateRecipeUnits.js --fix           # apply: copy ingredient.unit to recipe entry

import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '..', '.env') });

import mongoose from 'mongoose';
import Recipe from '../src/models/Recipe.js';
import Ingredient from '../src/models/Ingredient.js';
import MenuItem from '../src/models/MenuItem.js';
import Preparation from '../src/models/Preparation.js';

const args = process.argv.slice(2);
const fix = args.includes('--fix');
const restaurantArg = args.find((a) => !a.startsWith('--'));

await mongoose.connect(process.env.MONGODB_URI);

const filter = restaurantArg ? { restaurantId: new mongoose.Types.ObjectId(restaurantArg) } : {};

async function validateCollection(label, Model) {
  const docs = await Model.find(filter).lean();
  let mismatches = 0;
  let missing = 0;
  let unset = 0;
  let fixed = 0;

  for (const doc of docs) {
    const ingIds = (doc.ingredients || []).map((i) => i.ingredientId).filter(Boolean);
    if (!ingIds.length) continue;
    const ings = await Ingredient.find({ _id: { $in: ingIds }, restaurantId: doc.restaurantId })
      .select('_id name unit')
      .lean();
    const ingMap = new Map(ings.map((i) => [String(i._id), i]));

    const ops = [];
    for (const ri of doc.ingredients || []) {
      const ing = ingMap.get(String(ri.ingredientId));
      if (!ing) {
        missing += 1;
        console.log(`[${label}] ${doc._id} → missing ingredient ${ri.ingredientId}`);
        continue;
      }
      if (!ri.unit) {
        unset += 1;
        console.log(`[${label}] ${doc._id} (${ing.name}) → unit unset (ingredient='${ing.unit}')`);
        if (fix) ops.push({ id: doc._id, ingredientId: ri.ingredientId, newUnit: ing.unit });
        continue;
      }
      if (ri.unit !== ing.unit) {
        mismatches += 1;
        console.log(`[${label}] ${doc._id} (${ing.name}) → recipe='${ri.unit}' vs ingredient='${ing.unit}'`);
        if (fix) ops.push({ id: doc._id, ingredientId: ri.ingredientId, newUnit: ing.unit });
      }
    }

    if (fix && ops.length) {
      for (const op of ops) {
        await Model.updateOne(
          { _id: op.id, 'ingredients.ingredientId': op.ingredientId },
          { $set: { 'ingredients.$.unit': op.newUnit } },
        );
        fixed += 1;
      }
    }
  }

  console.log(
    `\n[${label}] scanned ${docs.length} | mismatches=${mismatches} unset=${unset} missing-ingredient=${missing}${
      fix ? ` fixed=${fixed}` : ''
    }\n`,
  );
}

async function validateOrphanRecipes() {
  const recipes = await Recipe.find(filter).select('_id menuItemId restaurantId').lean();
  if (!recipes.length) return;
  const miIds = [...new Set(recipes.map((r) => String(r.menuItemId)))];
  const alive = await MenuItem.find({ _id: { $in: miIds } }).select('_id').lean();
  const aliveSet = new Set(alive.map((m) => String(m._id)));
  const orphans = recipes.filter((r) => !aliveSet.has(String(r.menuItemId)));
  console.log(`[Recipe orphans] ${orphans.length} recipe(s) reference deleted menu items`);
  for (const o of orphans) console.log(`  recipe ${o._id} → missing menuItem ${o.menuItemId}`);
}

await validateCollection('Recipe', Recipe);
await validateCollection('Preparation', Preparation);
await validateOrphanRecipes();

await mongoose.disconnect();
process.exit(0);
