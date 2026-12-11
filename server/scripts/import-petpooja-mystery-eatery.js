/**
 * One-time PetPooja import script for Mystery Eatery (restaurant ID: 69ba56b23281e9fe12e289a3)
 *
 * Imports:
 *   1. Menu items (94 items) with addons → MenuItem with modifierGroups
 *   2. Tables (16 tables) → Table with zones (H/T/G/R)
 *   3. Raw materials (137) → Ingredient
 *   4. Recipes (83) → Recipe (linked to MenuItem + Ingredient)
 *
 * Usage:
 *   cd server
 *   node scripts/import-petpooja-mystery-eatery.js [--dry-run]
 *
 * Flags:
 *   --dry-run   Preview what would be imported without writing to DB
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
// No external CSV dependency — using built-in parser

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DRY_RUN = process.argv.includes('--dry-run');
const RESTAURANT_ID = '69ba56b23281e9fe12e289a3';

// ─── File paths ───────────────────────────────────────────────
const MENU_CSV = '/tmp/petpooja_import/menu/items_135457_2026_03_17_04_09_36.csv';
const ADDONS_CSV = '/tmp/petpooja_import/menu/addons_2026_03_17_04_09_36.csv';
const TABLE_CSV = '/Users/dashdub/Downloads/Restaurant_Table_Report_2026_03_17_04_10_19.csv';
const RECIPE_CSV = '/Users/dashdub/Downloads/Recipe_For_Branch_135457.csv';
const RAW_MATERIAL_XLSX = '/Users/dashdub/Downloads/RawMaterial_Report_2026_03_17_04_12_42.xlsx';

// ─── Models ───────────────────────────────────────────────────
import crypto from 'crypto';
import MenuItem from '../src/models/MenuItem.js';
import Table from '../src/models/Table.js';
import Ingredient from '../src/models/Ingredient.js';
import Recipe from '../src/models/Recipe.js';

// ─── Helpers ──────────────────────────────────────────────────

function parseCsvFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.trim().split('\n');
  if (lines.length < 2) return [];

  const headers = parseCSVLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const values = parseCSVLine(line);
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      obj[headers[j]] = (values[j] || '').trim();
    }
    rows.push(obj);
  }
  return rows;
}

function parseRecipeCsv(filePath) {
  // Recipe CSV has repeating RawMaterial,Qty,Unit column groups
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.trim().split('\n');
  const recipes = [];

  for (let i = 1; i < lines.length; i++) {
    const parts = parseCSVLine(lines[i]);
    if (parts.length < 4) continue;

    const itemId = parts[0];
    const itemName = parts[1];
    const itemType = parts[2];
    const ingredients = [];

    // Triplets of (RawMaterial, Qty, Unit) starting at index 3
    for (let j = 3; j < parts.length; j += 3) {
      const rawMaterial = (parts[j] || '').trim();
      const qty = parseFloat(parts[j + 1]) || 0;
      const unit = (parts[j + 2] || '').trim();
      if (rawMaterial && qty > 0) {
        ingredients.push({ rawMaterial, qty, unit });
      }
    }

    if (ingredients.length > 0) {
      recipes.push({ itemId, itemName, itemType, ingredients });
    }
  }
  return recipes;
}

function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

// Map PetPooja table prefix to zone/floorOrWing
function inferTableZone(tableNo) {
  const prefix = tableNo.replace(/\d+/g, '');
  const num = parseInt(tableNo.replace(/\D+/g, ''), 10) || 0;
  const zones = {
    H: { label: `Hall ${num}`, floorOrWing: 'Hall', isAc: true },
    T: { label: `Table ${num}`, floorOrWing: 'Main', isAc: false },
    G: { label: `Garden ${num}`, floorOrWing: 'Garden', isAc: false },
    R: { label: `Rooftop ${num}`, floorOrWing: 'Rooftop', isAc: false },
  };
  return zones[prefix] || { label: tableNo, floorOrWing: 'Main', isAc: false };
}

// Map PetPooja units to Ingredient model units
function mapUnit(ppUnit) {
  const u = (ppUnit || '').toLowerCase().trim();
  const mapping = {
    'kg': 'kg', 'kgs': 'kg',
    'gm': 'g', 'gms': 'g', 'gram': 'g', 'grams': 'g', 'g': 'g',
    'ltr.': 'litre', 'ltr': 'litre', 'litre': 'litre', 'litres': 'litre', 'l': 'litre',
    'ml': 'ml',
    'piece': 'piece', 'pcs': 'piece', 'pieces': 'piece', 'nos': 'piece', 'no': 'piece',
    'dozen': 'dozen',
    'bunch': 'bunch',
    'pack': 'pack', 'packet': 'pack', 'box': 'pack',
  };
  return mapping[u] || 'piece';
}

// Map PetPooja raw material category to Ingredient model category
function mapIngredientCategory(ppCategory) {
  const c = (ppCategory || '').toLowerCase().trim();
  const mapping = {
    'syrup': 'Beverages',
    'sauce': 'Spices',
    'sauces': 'Spices',
    'bakery': 'Bakery',
    'dairy': 'Dairy',
    'cheese': 'Dairy',
    'vegetables': 'Produce',
    'vegetable': 'Produce',
    'fruits': 'Produce',
    'spices': 'Spices',
    'dry goods': 'Dry Goods',
    'oil': 'Oils',
    'oils': 'Oils',
    'beverage': 'Beverages',
    'beverages': 'Beverages',
    'meat': 'Meat',
  };
  return mapping[c] || 'Other';
}

// ─── Import functions ─────────────────────────────────────────

async function importMenuItems() {
  console.log('\n═══ IMPORTING MENU ITEMS ═══');

  const items = parseCsvFile(MENU_CSV);
  // Addons CSV has a junk first line (",") — skip it
  const addonsRaw = fs.readFileSync(ADDONS_CSV, 'utf-8');
  const addonsClean = addonsRaw.split('\n').filter((l) => l.trim() && l.trim() !== ',').join('\n');
  fs.writeFileSync('/tmp/petpooja_import/menu/addons_clean.csv', addonsClean);
  const addons = parseCsvFile('/tmp/petpooja_import/menu/addons_clean.csv');

  // Group addons by group name
  const addonGroups = {};
  for (const row of addons) {
    const groupName = row.Addon_Group_Name;
    if (!groupName) continue;
    if (!addonGroups[groupName]) {
      addonGroups[groupName] = {
        name: groupName,
        min: parseInt(row.Addon_Min) || 0,
        max: parseInt(row.Addon_Max) || 1,
        required: (parseInt(row.Addon_Min) || 0) > 0,
        options: [],
      };
    }
    addonGroups[groupName].options.push({
      label: row.Addon_Item_Name,
      priceAdjust: parseFloat(row.Addon_Item_Price) || 0,
    });
  }

  console.log(`  Addon groups parsed: ${Object.keys(addonGroups).length}`);

  // Build modifier groups for items that reference addons
  // PetPooja links addons to items via the Addon_Group_Name column in items CSV
  // For Mystery Eatery, the items CSV doesn't have per-item addon mapping,
  // so we'll create global modifier groups and attach relevant ones based on category

  // Category → likely addons mapping (based on cafe menu analysis)
  const categoryAddonMap = {
    Munchies: ['Add Ons', 'Extra Cheese'],
    Fries: ['Add Ons', 'Extra Cheese'],
    Burger: ['Add Ons', 'Extra Cheese'],
    Sandwiches: ['Add Ons', 'Extra Cheese'],
    Wraps: ['Add Ons', 'Extra Cheese'],
    Pizzeria: ['Extra Cheese'],
    Pasta: ['Extra Cheese'],
    'Garlic Breads': ['Extra Cheese'],
    'Milk Shakes': ['Extra Ice Cream'],
    'Sweet Corn': ['Extra Cheese'],
    Momos: ['Extra Cheese'],
    Maggi: ['Extra Cheese'],
  };

  let created = 0;
  let updated = 0;
  const errors = [];

  for (const row of items) {
    const name = row.Name;
    const category = row.Category;
    const price = parseFloat(row.Price);

    if (!name || !category || isNaN(price)) {
      errors.push(`Skipped: missing name/category/price — ${JSON.stringify(row)}`);
      continue;
    }

    const isJain = name.toLowerCase().includes('jain');
    const description = row.Description || undefined;

    // Build modifier groups for this item
    const itemAddonNames = categoryAddonMap[category] || [];
    const modifierGroups = itemAddonNames
      .filter((n) => addonGroups[n])
      .map((n, idx) => {
        const ag = addonGroups[n];
        return {
          id: `mg_${idx}`,
          name: ag.name,
          required: ag.required,
          min: ag.min,
          max: ag.max,
          options: ag.options.map((opt, oi) => ({
            id: `opt_${idx}_${oi}`,
            label: opt.label,
            priceAdjust: opt.priceAdjust,
          })),
        };
      });

    const doc = {
      restaurantId: RESTAURANT_ID,
      name,
      category,
      price,
      description,
      isVeg: true, // entire menu is veg
      isJain,
      isAvailable: true,
      sortOrder: parseInt(row.Rank) || 1,
      modifierGroups: modifierGroups.length > 0 ? modifierGroups : undefined,
    };

    if (DRY_RUN) {
      console.log(`  [DRY] Would upsert: ${name} (${category}) ₹${price}${modifierGroups.length ? ` [${modifierGroups.length} addon groups]` : ''}`);
      created++;
      continue;
    }

    const result = await MenuItem.findOneAndUpdate(
      { restaurantId: RESTAURANT_ID, name, category },
      { $set: doc },
      { upsert: true, new: true }
    );
    if (result.createdAt && result.updatedAt && result.createdAt.getTime() === result.updatedAt.getTime()) {
      created++;
    } else {
      updated++;
    }
  }

  console.log(`  ✓ Created: ${created}, Updated: ${updated}, Errors: ${errors.length}`);
  if (errors.length) console.log(`  Errors:`, errors.slice(0, 5));
  return { created, updated, errors };
}

async function importTables() {
  console.log('\n═══ IMPORTING TABLES ═══');

  const tables = parseCsvFile(TABLE_CSV);
  let created = 0;
  let updated = 0;

  for (const row of tables) {
    const tableNo = row['Table No'];
    if (!tableNo) continue;

    const capacity = parseInt(row['No. of Persons']) || 4;
    const zone = inferTableZone(tableNo);
    const num = parseInt(tableNo.replace(/\D+/g, ''), 10) || 0;

    const qrToken = crypto.randomUUID();

    const doc = {
      restaurantId: RESTAURANT_ID,
      tableNumber: num,
      label: zone.label,
      qrToken,
      isAc: zone.isAc,
      capacity,
      isActive: true,
      floorOrWing: zone.floorOrWing,
      tableType: 'dine_in',
      orderingEnabled: true,
    };

    if (DRY_RUN) {
      console.log(`  [DRY] Would upsert: ${zone.label} (${zone.floorOrWing}, cap: ${capacity}, AC: ${zone.isAc})`);
      created++;
      continue;
    }

    // Check if table already exists (don't overwrite qrToken if it does)
    const existing = await Table.findOne({ restaurantId: RESTAURANT_ID, label: zone.label });
    if (existing) {
      await Table.updateOne({ _id: existing._id }, { $set: { isAc: zone.isAc, capacity, floorOrWing: zone.floorOrWing, isActive: true } });
      updated++;
      continue;
    }

    const result = await Table.create(doc);
    created++;
  }

  console.log(`  ✓ Created: ${created}, Updated: ${updated}`);
  return { created, updated };
}

async function importIngredients() {
  console.log('\n═══ IMPORTING RAW MATERIALS (INGREDIENTS) ═══');

  // Parse the raw material report XLSX using a simple approach
  // We'll use the recipe CSV to extract unique raw materials since XLSX needs openpyxl
  // But we also have the full report — let's parse it via a child process

  const { execSync } = await import('child_process');
  const rawJson = execSync(`python3 -c "
import openpyxl, json
wb = openpyxl.load_workbook('${RAW_MATERIAL_XLSX}')
ws = wb.active
rows = list(ws.iter_rows(values_only=True))
# Find header row (row with 'Name' in first column)
header_idx = next(i for i, r in enumerate(rows) if r[0] == 'Name')
headers = [str(h) if h else '' for h in rows[header_idx]]
data = []
for row in rows[header_idx+1:]:
    if row[0] is None: continue
    obj = {}
    for j, h in enumerate(headers):
        if h and j < len(row):
            obj[h] = row[j]
    data.append(obj)
print(json.dumps(data))
"`, { encoding: 'utf-8' });

  const materials = JSON.parse(rawJson);
  let created = 0;
  let updated = 0;

  for (const mat of materials) {
    const name = mat.Name;
    if (!name) continue;

    const consumptionUnit = mapUnit(mat['Consumption Unit'] || mat['Purchase Unit']);
    const costPerUnit = parseFloat(mat['Purchase Price']) || 0;
    const category = mapIngredientCategory(mat.Category);
    const minimumStock = parseFloat(mat['Minimum Stock Level']) || 0;

    const doc = {
      restaurantId: RESTAURANT_ID,
      name,
      unit: consumptionUnit,
      costPerUnit,
      category,
      minimumStock,
      currentStock: 0,
      isActive: mat.Active === 'Yes',
    };

    if (DRY_RUN) {
      console.log(`  [DRY] Would upsert: ${name} (${category}, ${consumptionUnit}, ₹${costPerUnit})`);
      created++;
      continue;
    }

    const result = await Ingredient.findOneAndUpdate(
      { restaurantId: RESTAURANT_ID, name },
      { $set: doc },
      { upsert: true, new: true }
    );
    if (result.createdAt && result.updatedAt && result.createdAt.getTime() === result.updatedAt.getTime()) {
      created++;
    } else {
      updated++;
    }
  }

  console.log(`  ✓ Created: ${created}, Updated: ${updated}`);
  return { created, updated };
}

async function importRecipes() {
  console.log('\n═══ IMPORTING RECIPES ═══');

  const recipes = parseRecipeCsv(RECIPE_CSV);

  // We need to resolve menuItemId and ingredientId from names
  const menuItems = await MenuItem.find({ restaurantId: RESTAURANT_ID }).lean();
  const ingredients = await Ingredient.find({ restaurantId: RESTAURANT_ID }).lean();

  const menuItemMap = {};
  for (const mi of menuItems) {
    menuItemMap[mi.name.toLowerCase()] = mi._id;
  }

  const ingredientMap = {};
  for (const ing of ingredients) {
    ingredientMap[ing.name.toLowerCase()] = ing._id;
  }

  let created = 0;
  let skipped = 0;
  const errors = [];

  for (const recipe of recipes) {
    const menuItemId = menuItemMap[recipe.itemName.toLowerCase()];
    if (!menuItemId) {
      errors.push(`Menu item not found: "${recipe.itemName}"`);
      skipped++;
      continue;
    }

    const recipeIngredients = [];
    for (const ing of recipe.ingredients) {
      const ingredientId = ingredientMap[ing.rawMaterial.toLowerCase()];
      if (!ingredientId) {
        errors.push(`Ingredient not found for recipe "${recipe.itemName}": "${ing.rawMaterial}"`);
        continue;
      }
      recipeIngredients.push({
        ingredientId,
        quantity: ing.qty,
        unit: mapUnit(ing.unit),
      });
    }

    if (recipeIngredients.length === 0) {
      skipped++;
      continue;
    }

    const doc = {
      restaurantId: RESTAURANT_ID,
      menuItemId,
      ingredients: recipeIngredients,
    };

    if (DRY_RUN) {
      console.log(`  [DRY] Would upsert recipe: ${recipe.itemName} (${recipeIngredients.length} ingredients)`);
      created++;
      continue;
    }

    await Recipe.findOneAndUpdate(
      { restaurantId: RESTAURANT_ID, menuItemId },
      { $set: doc },
      { upsert: true, new: true }
    );
    created++;
  }

  console.log(`  ✓ Created: ${created}, Skipped: ${skipped}, Errors: ${errors.length}`);
  if (errors.length) {
    console.log(`  First 10 errors:`);
    errors.slice(0, 10).forEach((e) => console.log(`    - ${e}`));
  }
  return { created, skipped, errors };
}

// ─── Main ─────────────────────────────────────────────────────

async function main() {
  console.log(`\n╔══════════════════════════════════════════════════╗`);
  console.log(`║  PetPooja → RestroBomb Import: Mystery Eatery   ║`);
  console.log(`║  Restaurant ID: ${RESTAURANT_ID}  ║`);
  console.log(`║  Mode: ${DRY_RUN ? 'DRY RUN (no writes)' : 'LIVE IMPORT'}                        ║`);
  console.log(`╚══════════════════════════════════════════════════╝`);

  if (!DRY_RUN) {
    await mongoose.connect(process.env.MONGODB_URI);
    console.log('\n  Connected to MongoDB');
  }

  try {
    const menuResult = await importMenuItems();
    const tableResult = await importTables();

    // Ingredients must be imported before recipes (recipes reference ingredientIds)
    const ingredientResult = await importIngredients();
    const recipeResult = DRY_RUN ? { created: 0, skipped: 0 } : await importRecipes();

    console.log('\n═══ SUMMARY ═══');
    console.log(`  Menu items:   ${menuResult.created} created, ${menuResult.updated} updated`);
    console.log(`  Tables:       ${tableResult.created} created, ${tableResult.updated} updated`);
    console.log(`  Ingredients:  ${ingredientResult.created} created, ${ingredientResult.updated} updated`);
    console.log(`  Recipes:      ${recipeResult.created} created, ${recipeResult.skipped || 0} skipped`);
    console.log(`\n  Done!`);
  } finally {
    if (!DRY_RUN) {
      await mongoose.disconnect();
    }
  }
}

main().catch((err) => {
  console.error('\nFATAL ERROR:', err);
  process.exit(1);
});
