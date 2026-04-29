/**
 * Highway Kitchen — Authentic Punjabi Restaurant seeder
 * Restaurant ID: 69e73ba1c1b70c7e9beb2051
 *
 * Usage (from repo root or server/):
 *   node server/scripts/seedHighwayKitchen.js
 *
 * Seeds:
 *   1. Ingredient categories
 *   2. Ingredient catalog (~80) with Goa-market approximate costs
 *   3. Menu items (~300) across 26 categories with Unsplash image URLs
 *   4. Recipes linking each menu item to its ingredient BOM
 *   5. 20 tables — G1..G10 on Ground Floor + F1..F10 on First Floor (capacity 6)
 *
 * Safe to re-run: skips anything already present by (restaurantId, name) / (restaurantId, menuItemId).
 * Does NOT mutate currentStock — leaves the stockMutator to be the only write path.
 */

import 'dotenv/config';
import mongoose from 'mongoose';
import MenuItem from '../src/models/MenuItem.js';
import Ingredient from '../src/models/Ingredient.js';
import IngredientCategory from '../src/models/IngredientCategory.js';
import Recipe from '../src/models/Recipe.js';
import Table from '../src/models/Table.js';
import Restaurant from '../src/models/Restaurant.js';
import { generateTableToken, getQrUrlForToken } from '../src/services/qr.service.js';

const RESTAURANT_ID = '69e73ba1c1b70c7e9beb2051';

const slugify = (s) =>
  String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const image = (name, category) =>
  `https://source.unsplash.com/featured/400x400/?${encodeURIComponent(
    slugify(`${name} ${category} indian food`)
  )}`;

// ────────────────────────────────────────────────────────
// 1. INGREDIENT CATEGORIES
// ────────────────────────────────────────────────────────
const INGREDIENT_CATEGORIES = [
  { name: 'Dairy', sortOrder: 0 },
  { name: 'Produce', sortOrder: 1 },
  { name: 'Meat & Eggs', sortOrder: 2 },
  { name: 'Dry Goods', sortOrder: 3 },
  { name: 'Spices', sortOrder: 4 },
  { name: 'Oils & Sauces', sortOrder: 5 },
  { name: 'Beverages & Syrups', sortOrder: 6 },
  { name: 'Bakery & Packaging', sortOrder: 7 },
];

// ────────────────────────────────────────────────────────
// 2. INGREDIENTS — Goa-market approximate costs (₹), April 2026
// minimumStock is a conservative daily par (owner refines later).
// ────────────────────────────────────────────────────────
const INGREDIENTS = [
  // Dairy
  { name: 'Milk', unit: 'litre', min: 20, cost: 65, cat: 'Dairy', mcat: 'Dairy' },
  { name: 'Curd', unit: 'kg', min: 5, cost: 80, cat: 'Dairy', mcat: 'Dairy' },
  { name: 'Paneer', unit: 'kg', min: 5, cost: 380, cat: 'Dairy', mcat: 'Dairy' },
  { name: 'Butter', unit: 'kg', min: 2, cost: 550, cat: 'Dairy', mcat: 'Dairy' },
  { name: 'Cream', unit: 'litre', min: 3, cost: 250, cat: 'Dairy', mcat: 'Dairy' },
  { name: 'Cheese', unit: 'kg', min: 2, cost: 500, cat: 'Dairy', mcat: 'Dairy' },
  { name: 'Mozzarella', unit: 'kg', min: 2, cost: 450, cat: 'Dairy', mcat: 'Dairy' },
  { name: 'Ghee', unit: 'litre', min: 2, cost: 600, cat: 'Dairy', mcat: 'Dairy' },

  // Produce
  { name: 'Onion', unit: 'kg', min: 10, cost: 40, cat: 'Produce', mcat: 'Produce' },
  { name: 'Tomato', unit: 'kg', min: 10, cost: 50, cat: 'Produce', mcat: 'Produce' },
  { name: 'Potato', unit: 'kg', min: 10, cost: 35, cat: 'Produce', mcat: 'Produce' },
  { name: 'Ginger', unit: 'kg', min: 2, cost: 250, cat: 'Produce', mcat: 'Produce' },
  { name: 'Garlic', unit: 'kg', min: 2, cost: 300, cat: 'Produce', mcat: 'Produce' },
  { name: 'Green Chilli', unit: 'kg', min: 1, cost: 120, cat: 'Produce', mcat: 'Produce' },
  { name: 'Coriander Leaves', unit: 'bunch', min: 20, cost: 20, cat: 'Produce', mcat: 'Produce' },
  { name: 'Mint Leaves', unit: 'bunch', min: 10, cost: 20, cat: 'Produce', mcat: 'Produce' },
  { name: 'Curry Leaves', unit: 'bunch', min: 5, cost: 15, cat: 'Produce', mcat: 'Produce' },
  { name: 'Lemon', unit: 'piece', min: 30, cost: 5, cat: 'Produce', mcat: 'Produce' },
  { name: 'Capsicum', unit: 'kg', min: 3, cost: 80, cat: 'Produce', mcat: 'Produce' },
  { name: 'Cabbage', unit: 'kg', min: 3, cost: 40, cat: 'Produce', mcat: 'Produce' },
  { name: 'Carrot', unit: 'kg', min: 3, cost: 60, cat: 'Produce', mcat: 'Produce' },
  { name: 'Green Peas', unit: 'kg', min: 3, cost: 150, cat: 'Produce', mcat: 'Produce' },
  { name: 'Palak', unit: 'bunch', min: 10, cost: 30, cat: 'Produce', mcat: 'Produce' },
  { name: 'Methi Leaves', unit: 'bunch', min: 5, cost: 25, cat: 'Produce', mcat: 'Produce' },
  { name: 'Cucumber', unit: 'kg', min: 3, cost: 40, cat: 'Produce', mcat: 'Produce' },
  { name: 'Mushroom', unit: 'kg', min: 3, cost: 200, cat: 'Produce', mcat: 'Produce' },
  { name: 'Cauliflower', unit: 'kg', min: 3, cost: 50, cat: 'Produce', mcat: 'Produce' },
  { name: 'Bhindi', unit: 'kg', min: 2, cost: 80, cat: 'Produce', mcat: 'Produce' },
  { name: 'Baby Corn', unit: 'kg', min: 2, cost: 180, cat: 'Produce', mcat: 'Produce' },
  { name: 'Pineapple', unit: 'piece', min: 5, cost: 80, cat: 'Produce', mcat: 'Produce' },
  { name: 'Strawberry', unit: 'kg', min: 1, cost: 300, cat: 'Produce', mcat: 'Produce' },
  { name: 'Soya Chaap', unit: 'kg', min: 3, cost: 180, cat: 'Produce', mcat: 'Produce' },
  { name: 'Eggplant', unit: 'kg', min: 2, cost: 50, cat: 'Produce', mcat: 'Produce' },
  { name: 'Pumpkin', unit: 'kg', min: 2, cost: 40, cat: 'Produce', mcat: 'Produce' },
  { name: 'French Beans', unit: 'kg', min: 2, cost: 70, cat: 'Produce', mcat: 'Produce' },

  // Meat & Eggs
  { name: 'Chicken Boneless', unit: 'kg', min: 10, cost: 350, cat: 'Meat', mcat: 'Meat & Eggs' },
  { name: 'Chicken With Bone', unit: 'kg', min: 10, cost: 280, cat: 'Meat', mcat: 'Meat & Eggs' },
  { name: 'Chicken Wings', unit: 'kg', min: 3, cost: 260, cat: 'Meat', mcat: 'Meat & Eggs' },
  { name: 'Chicken Drumstick', unit: 'kg', min: 3, cost: 290, cat: 'Meat', mcat: 'Meat & Eggs' },
  { name: 'Mutton', unit: 'kg', min: 5, cost: 750, cat: 'Meat', mcat: 'Meat & Eggs' },
  { name: 'Mutton Keema', unit: 'kg', min: 2, cost: 700, cat: 'Meat', mcat: 'Meat & Eggs' },
  { name: 'Egg', unit: 'piece', min: 60, cost: 7, cat: 'Meat', mcat: 'Meat & Eggs' },

  // Dry Goods
  { name: 'Maida', unit: 'kg', min: 10, cost: 40, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Atta', unit: 'kg', min: 15, cost: 45, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Suji', unit: 'kg', min: 3, cost: 45, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Besan', unit: 'kg', min: 3, cost: 80, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Basmati Rice', unit: 'kg', min: 10, cost: 120, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Regular Rice', unit: 'kg', min: 5, cost: 60, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Chole', unit: 'kg', min: 5, cost: 100, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Rajma', unit: 'kg', min: 3, cost: 120, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Urad Dal', unit: 'kg', min: 3, cost: 130, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Toor Dal', unit: 'kg', min: 3, cost: 110, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Moong Dal', unit: 'kg', min: 3, cost: 110, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Chana Dal', unit: 'kg', min: 2, cost: 90, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Sugar', unit: 'kg', min: 5, cost: 45, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Jaggery', unit: 'kg', min: 2, cost: 60, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Cornflour', unit: 'kg', min: 2, cost: 80, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Hakka Noodles', unit: 'kg', min: 5, cost: 120, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Pasta', unit: 'kg', min: 3, cost: 150, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Momo Wrapper', unit: 'piece', min: 200, cost: 1.5, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Cashew', unit: 'kg', min: 2, cost: 900, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Peanut', unit: 'kg', min: 2, cost: 160, cat: 'Dry Goods', mcat: 'Dry Goods' },
  { name: 'Raisin', unit: 'kg', min: 1, cost: 400, cat: 'Dry Goods', mcat: 'Dry Goods' },

  // Spices
  { name: 'Salt', unit: 'kg', min: 3, cost: 20, cat: 'Spices', mcat: 'Spices' },
  { name: 'Red Chilli Powder', unit: 'kg', min: 2, cost: 350, cat: 'Spices', mcat: 'Spices' },
  { name: 'Turmeric Powder', unit: 'kg', min: 1, cost: 280, cat: 'Spices', mcat: 'Spices' },
  { name: 'Cumin Powder', unit: 'kg', min: 1, cost: 400, cat: 'Spices', mcat: 'Spices' },
  { name: 'Coriander Powder', unit: 'kg', min: 1, cost: 300, cat: 'Spices', mcat: 'Spices' },
  { name: 'Garam Masala', unit: 'kg', min: 1, cost: 600, cat: 'Spices', mcat: 'Spices' },
  { name: 'Chaat Masala', unit: 'kg', min: 1, cost: 450, cat: 'Spices', mcat: 'Spices' },
  { name: 'Kasuri Methi', unit: 'kg', min: 1, cost: 700, cat: 'Spices', mcat: 'Spices' },
  { name: 'Black Pepper', unit: 'kg', min: 1, cost: 900, cat: 'Spices', mcat: 'Spices' },
  { name: 'Whole Garam Masala', unit: 'kg', min: 1, cost: 800, cat: 'Spices', mcat: 'Spices' },
  { name: 'Mustard Seeds', unit: 'kg', min: 1, cost: 200, cat: 'Spices', mcat: 'Spices' },
  { name: 'Tandoori Masala', unit: 'kg', min: 1, cost: 500, cat: 'Spices', mcat: 'Spices' },

  // Oils & Sauces
  { name: 'Refined Oil', unit: 'litre', min: 15, cost: 140, cat: 'Oils', mcat: 'Oils & Sauces' },
  { name: 'Mustard Oil', unit: 'litre', min: 3, cost: 160, cat: 'Oils', mcat: 'Oils & Sauces' },
  { name: 'Soy Sauce', unit: 'litre', min: 3, cost: 200, cat: 'Oils', mcat: 'Oils & Sauces' },
  { name: 'Schezwan Sauce', unit: 'litre', min: 3, cost: 300, cat: 'Oils', mcat: 'Oils & Sauces' },
  { name: 'Vinegar', unit: 'litre', min: 2, cost: 80, cat: 'Oils', mcat: 'Oils & Sauces' },
  { name: 'Chilli Sauce', unit: 'litre', min: 2, cost: 150, cat: 'Oils', mcat: 'Oils & Sauces' },
  { name: 'Tomato Ketchup', unit: 'kg', min: 3, cost: 150, cat: 'Oils', mcat: 'Oils & Sauces' },
  { name: 'Mayonnaise', unit: 'kg', min: 2, cost: 250, cat: 'Oils', mcat: 'Oils & Sauces' },
  { name: 'Tamarind', unit: 'kg', min: 1, cost: 180, cat: 'Oils', mcat: 'Oils & Sauces' },
  { name: 'Black Bean Sauce', unit: 'litre', min: 2, cost: 350, cat: 'Oils', mcat: 'Oils & Sauces' },

  // Beverages & Syrups
  { name: 'Tea Leaves', unit: 'kg', min: 2, cost: 450, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Coffee Beans', unit: 'kg', min: 2, cost: 900, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Instant Coffee', unit: 'kg', min: 1, cost: 1200, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Chocolate Syrup', unit: 'litre', min: 2, cost: 400, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Vanilla Syrup', unit: 'litre', min: 2, cost: 300, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Hazelnut Syrup', unit: 'litre', min: 2, cost: 350, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Irish Cream Syrup', unit: 'litre', min: 2, cost: 350, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Strawberry Syrup', unit: 'litre', min: 2, cost: 250, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Butterscotch Syrup', unit: 'litre', min: 2, cost: 300, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Rooh Afza', unit: 'litre', min: 2, cost: 250, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Khus Syrup', unit: 'litre', min: 2, cost: 200, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Blue Curacao Syrup', unit: 'litre', min: 1, cost: 350, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Caramel Syrup', unit: 'litre', min: 2, cost: 300, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Rose Syrup', unit: 'litre', min: 2, cost: 220, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Soda Water', unit: 'litre', min: 5, cost: 40, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Vanilla Ice Cream', unit: 'litre', min: 3, cost: 200, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Strawberry Ice Cream', unit: 'litre', min: 2, cost: 220, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Chocolate Ice Cream', unit: 'litre', min: 2, cost: 220, cat: 'Beverages', mcat: 'Beverages & Syrups' },
  { name: 'Paan Gulkand', unit: 'kg', min: 1, cost: 350, cat: 'Beverages', mcat: 'Beverages & Syrups' },

  // Bakery & Packaging
  { name: 'Bread Slices', unit: 'pack', min: 20, cost: 45, cat: 'Bakery', mcat: 'Bakery & Packaging' },
  { name: 'Burger Bun', unit: 'piece', min: 40, cost: 15, cat: 'Bakery', mcat: 'Bakery & Packaging' },
  { name: 'Tortilla Wrap', unit: 'piece', min: 30, cost: 20, cat: 'Bakery', mcat: 'Bakery & Packaging' },
  { name: 'Gol Gappa Puri', unit: 'piece', min: 300, cost: 1, cat: 'Bakery', mcat: 'Bakery & Packaging' },
  { name: 'Samosa Shell', unit: 'piece', min: 50, cost: 8, cat: 'Bakery', mcat: 'Bakery & Packaging' },
  { name: 'Papad', unit: 'piece', min: 50, cost: 5, cat: 'Bakery', mcat: 'Bakery & Packaging' },
  { name: 'Bhatura', unit: 'piece', min: 40, cost: 10, cat: 'Bakery', mcat: 'Bakery & Packaging' },
  { name: 'Paan Leaf', unit: 'piece', min: 30, cost: 5, cat: 'Bakery', mcat: 'Bakery & Packaging' },
  { name: 'Chocolate', unit: 'kg', min: 2, cost: 600, cat: 'Bakery', mcat: 'Bakery & Packaging' },
  { name: 'Waffle Mix', unit: 'kg', min: 1, cost: 250, cat: 'Bakery', mcat: 'Bakery & Packaging' },
  { name: 'Maggi Noodles', unit: 'pack', min: 20, cost: 14, cat: 'Bakery', mcat: 'Bakery & Packaging' },
  { name: 'Nutella', unit: 'kg', min: 1, cost: 800, cat: 'Bakery', mcat: 'Bakery & Packaging' },
];

// ────────────────────────────────────────────────────────
// 3. MENU — full menu with priceVariants where the PDF shows X/Y.
// ────────────────────────────────────────────────────────
// helpers
const pv = (k1, l1, p1, k2, l2, p2, variantType = 'portion') => ({
  variantType,
  priceVariants: [
    { key: k1, label: l1, price: p1 },
    { key: k2, label: l2, price: p2 },
  ],
});
const vegNonveg = (vegP, nvP) => pv('veg', 'Veg', vegP, 'nonveg', 'Non-Veg', nvP, 'custom');
const hotCold = (hP, cP) => pv('hot', 'Hot', hP, 'cold', 'Cold', cP, 'custom');
const halfFull = (hP, fP) => pv('half', 'Half', hP, 'full', 'Full', fP, 'portion');
const sizeRegLarge = (rP, lP) => pv('regular', 'Regular', rP, 'large', 'Large', lP, 'portion');

const MENU = [
  // 1. Moctails — Bar
  { cat: 'Mocktails', name: 'Virgin Mojito', price: 160, isVeg: true, prep: 3, station: 'Bar', course: 5 },
  { cat: 'Mocktails', name: 'Blue Lagoon', price: 160, isVeg: true, prep: 3, station: 'Bar', course: 5 },
  { cat: 'Mocktails', name: 'Strawberry Crush', price: 160, isVeg: true, prep: 3, station: 'Bar', course: 5 },
  { cat: 'Mocktails', name: 'Nimboo Pani', price: 50, isVeg: true, prep: 2, station: 'Bar', course: 5 },
  { cat: 'Mocktails', name: 'Nimboo Soda', price: 80, isVeg: true, prep: 2, station: 'Bar', course: 5 },
  { cat: 'Mocktails', name: 'Paan Panna', price: 160, isVeg: true, prep: 3, station: 'Bar', course: 5 },
  { cat: 'Mocktails', name: 'Paan Mojito', price: 170, isVeg: true, prep: 3, station: 'Bar', course: 5 },
  { cat: 'Mocktails', name: 'Khus Sharbat', price: 90, isVeg: true, prep: 2, station: 'Bar', course: 5 },
  { cat: 'Mocktails', name: 'Roohafza Sharbat', price: 90, isVeg: true, prep: 2, station: 'Bar', course: 5 },

  // 2. Lassi
  { cat: 'Lassi', name: 'Masala Chaach', price: 100, isVeg: true, prep: 2, station: 'Bar', course: 5 },
  { cat: 'Lassi', name: 'Meethi Punjabi Lassi', price: 100, isVeg: true, prep: 3, station: 'Bar', course: 5 },
  { cat: 'Lassi', name: 'Mathura Ki Lassi', price: 130, isVeg: true, prep: 3, station: 'Bar', course: 5 },
  { cat: 'Lassi', name: 'Chocolate Lassi', price: 130, isVeg: true, prep: 3, station: 'Bar', course: 5 },
  { cat: 'Lassi', name: 'Pineapple & Mint Lassi', price: 130, isVeg: true, prep: 3, station: 'Bar', course: 5 },
  { cat: 'Lassi', name: 'Caramel Lassi', price: 130, isVeg: true, prep: 3, station: 'Bar', course: 5 },

  // 3. Coffee (Hot/Cold variants at 80/120)
  { cat: 'Coffee', name: 'Belgian Chocolate Coffee', price: 80, isVeg: true, prep: 4, station: 'Bar', course: 5, ...hotCold(80, 120) },
  { cat: 'Coffee', name: 'Classic Coffee', price: 80, isVeg: true, prep: 3, station: 'Bar', course: 5, ...hotCold(80, 120) },
  { cat: 'Coffee', name: 'Irish Cream Coffee', price: 80, isVeg: true, prep: 4, station: 'Bar', course: 5, ...hotCold(80, 120) },
  { cat: 'Coffee', name: 'Creamy Vanilla Coffee', price: 80, isVeg: true, prep: 4, station: 'Bar', course: 5, ...hotCold(80, 120) },
  { cat: 'Coffee', name: 'Hazelnut Coffee', price: 80, isVeg: true, prep: 4, station: 'Bar', course: 5, ...hotCold(80, 120) },
  { cat: 'Coffee', name: 'Tea / Coffee', price: 80, isVeg: true, prep: 3, station: 'Bar', course: 5 },

  // 4. Milkshake
  { cat: 'Milkshake', name: 'Choco Hazelnut Shake', price: 120, isVeg: true, prep: 4, station: 'Bar', course: 5 },
  { cat: 'Milkshake', name: 'Strawberry Shake', price: 120, isVeg: true, prep: 4, station: 'Bar', course: 5 },
  { cat: 'Milkshake', name: 'Vanilla Cream Shake', price: 120, isVeg: true, prep: 4, station: 'Bar', course: 5 },
  { cat: 'Milkshake', name: 'Butter Scotch Shake', price: 120, isVeg: true, prep: 4, station: 'Bar', course: 5 },
  { cat: 'Milkshake', name: 'Milkshake With Icecream', price: 150, isVeg: true, prep: 5, station: 'Bar', course: 5 },

  // 5. Chaat
  { cat: 'Chaat', name: 'Gol Gappe (atta/suji)', price: 120, isVeg: true, prep: 5, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Unlimited Gol Gappe', price: 150, isVeg: true, prep: 6, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Sev Puri', price: 100, isVeg: true, prep: 4, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Dahi Puri', price: 100, isVeg: true, prep: 4, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Dahi Papdi', price: 100, isVeg: true, prep: 4, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Dahi Bhalle', price: 120, isVeg: true, prep: 5, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Dahi Bhalle Papdi', price: 130, isVeg: true, prep: 5, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Pav Bhaji', price: 150, isVeg: true, prep: 10, station: 'Chaat Counter', course: 3 },
  { cat: 'Chaat', name: 'Raj Kachori', price: 150, isVeg: true, prep: 6, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Masala Papad', price: 120, isVeg: true, prep: 3, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Masala Peanuts', price: 160, isVeg: true, prep: 4, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Mix Pakora', price: 190, isVeg: true, prep: 8, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Samosa', price: 80, isVeg: true, prep: 5, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Samosa Chaat Chole', price: 100, isVeg: true, prep: 6, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Dahi Samosa Chaat', price: 100, isVeg: true, prep: 6, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Papri Papad Chaat', price: 100, isVeg: true, prep: 4, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Palak Chaat', price: 100, isVeg: true, prep: 6, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Crispy Chana Chaat', price: 100, isVeg: true, prep: 5, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Ram Laddoo', price: 80, isVeg: true, prep: 5, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Aloo Tikki', price: 100, isVeg: true, prep: 6, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Laccha Aloo Tikki Chaat', price: 120, isVeg: true, prep: 7, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Dahi Kachori Chaat', price: 120, isVeg: true, prep: 6, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Baby Corn Chaat', price: 120, isVeg: true, prep: 6, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Kachori Chaat Chole', price: 140, isVeg: true, prep: 7, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Chinese Bhel Puri', price: 100, isVeg: true, prep: 5, station: 'Chaat Counter', course: 1 },
  { cat: 'Chaat', name: 'Puri Chole (4pcs)', price: 190, isVeg: true, prep: 10, station: 'Chaat Counter', course: 3 },
  { cat: 'Chaat', name: 'Chole Bhature (2pcs)', price: 190, isVeg: true, prep: 10, station: 'Chaat Counter', course: 3 },
  { cat: 'Chaat', name: 'Chole Bhature HK Special', price: 220, isVeg: true, prep: 12, station: 'Chaat Counter', course: 3, chef: true },
  { cat: 'Chaat', name: 'Chaat Platter', price: 700, isVeg: true, prep: 15, station: 'Chaat Counter', course: 1 },

  // 6. Burger
  { cat: 'Burger', name: 'Classic Burger', price: 200, isVeg: true, prep: 8, station: 'Grill', course: 3 },
  { cat: 'Burger', name: 'Aloo Tikki Burger', price: 220, isVeg: true, prep: 8, station: 'Grill', course: 3 },
  { cat: 'Burger', name: 'Spicy Paneer Burger', price: 230, isVeg: true, prep: 8, station: 'Grill', course: 3, spice: 'medium' },
  { cat: 'Burger', name: 'Crispy Chicken Burger', price: 280, isVeg: false, prep: 10, station: 'Grill', course: 3 },
  { cat: 'Burger', name: 'Grilled Chicken Burger', price: 280, isVeg: false, prep: 10, station: 'Grill', course: 3 },

  // 7. Sandwich
  { cat: 'Sandwich', name: 'Coleslaw Sandwich', price: 200, isVeg: true, prep: 7, station: 'Grill', course: 3 },
  { cat: 'Sandwich', name: 'Paneer Tikka Sandwich', price: 220, isVeg: true, prep: 8, station: 'Grill', course: 3 },
  { cat: 'Sandwich', name: 'Spinach Corn Sandwich', price: 220, isVeg: true, prep: 8, station: 'Grill', course: 3 },
  { cat: 'Sandwich', name: 'Chicken Tikka Sandwich', price: 280, isVeg: false, prep: 9, station: 'Grill', course: 3 },
  { cat: 'Sandwich', name: 'Cheesy Chicken Sandwich', price: 290, isVeg: false, prep: 9, station: 'Grill', course: 3 },
  { cat: 'Sandwich', name: 'Chicken Grilled Sandwich', price: 290, isVeg: false, prep: 9, station: 'Grill', course: 3 },

  // 8. Wrap
  { cat: 'Wrap', name: 'Classic Veg Wrap', price: 220, isVeg: true, prep: 8, station: 'Grill', course: 3 },
  { cat: 'Wrap', name: 'Mushroom Paneer Wrap', price: 230, isVeg: true, prep: 9, station: 'Grill', course: 3 },
  { cat: 'Wrap', name: 'Paneer Tikka Wrap', price: 250, isVeg: true, prep: 9, station: 'Grill', course: 3 },
  { cat: 'Wrap', name: 'Egg Wrap', price: 250, isVeg: false, prep: 8, station: 'Grill', course: 3 },
  { cat: 'Wrap', name: 'Classic Chicken Wrap', price: 280, isVeg: false, prep: 10, station: 'Grill', course: 3 },
  { cat: 'Wrap', name: 'Chicken Tikka Wrap', price: 290, isVeg: false, prep: 10, station: 'Grill', course: 3 },

  // 9. Pasta (Regular/Large at X/Y)
  { cat: 'Pasta', name: 'Alfredo Pasta', price: 270, isVeg: true, prep: 12, station: 'Grill', course: 3, ...sizeRegLarge(270, 290) },
  { cat: 'Pasta', name: 'Say Cheesy Pasta', price: 280, isVeg: true, prep: 12, station: 'Grill', course: 3, ...sizeRegLarge(280, 310) },
  { cat: 'Pasta', name: 'Arrabbiata Pasta', price: 270, isVeg: true, prep: 12, station: 'Grill', course: 3, spice: 'medium', ...sizeRegLarge(270, 290) },
  { cat: 'Pasta', name: 'Pink Sauce Pasta', price: 290, isVeg: true, prep: 12, station: 'Grill', course: 3, ...sizeRegLarge(290, 320) },
  { cat: 'Pasta', name: 'Crispy Fried Chicken Wings', price: 350, isVeg: false, prep: 15, station: 'Grill', course: 1 },
  { cat: 'Pasta', name: 'Crispy Fried Chicken Fingers', price: 350, isVeg: false, prep: 12, station: 'Grill', course: 1 },
  { cat: 'Pasta', name: 'Conti Platter', price: 650, isVeg: false, prep: 18, station: 'Grill', course: 3, ...sizeRegLarge(650, 750) },

  // 10. Pan Asian (Veg/Non-Veg variants)
  { cat: 'Pan Asian', name: 'Thupka', price: 250, isVeg: false, prep: 12, station: 'Chinese', course: 3, ...vegNonveg(250, 300) },
  { cat: 'Pan Asian', name: 'Jhol Momo', price: 250, isVeg: false, prep: 12, station: 'Chinese', course: 1, ...vegNonveg(250, 300) },
  { cat: 'Pan Asian', name: 'Chinese Chop Suey', price: 350, isVeg: false, prep: 14, station: 'Chinese', course: 3, ...vegNonveg(350, 480) },
  { cat: 'Pan Asian', name: 'Oriental Fried Rice', price: 300, isVeg: false, prep: 12, station: 'Chinese', course: 3, ...vegNonveg(300, 380) },
  { cat: 'Pan Asian', name: 'Chicken White Rice', price: 400, isVeg: false, prep: 12, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Toban', price: 300, isVeg: false, prep: 12, station: 'Chinese', course: 3, ...vegNonveg(300, 380) },
  { cat: 'Pan Asian', name: 'Cheung Fun', price: 300, isVeg: false, prep: 14, station: 'Chinese', course: 3, ...vegNonveg(300, 400) },
  { cat: 'Pan Asian', name: 'Kungpao Mushroom', price: 450, isVeg: true, prep: 14, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Kungpao Chicken', price: 500, isVeg: false, prep: 14, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Chinese Curry', price: 400, isVeg: false, prep: 14, station: 'Chinese', course: 3, ...vegNonveg(400, 480) },
  { cat: 'Pan Asian', name: 'Pumpkin Curry', price: 400, isVeg: true, prep: 14, station: 'Chinese', course: 3, ...vegNonveg(400, 450) },
  { cat: 'Pan Asian', name: 'Chinese Mushroom Curry', price: 400, isVeg: true, prep: 14, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Mushroom Pumpkin Curry', price: 400, isVeg: true, prep: 14, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Veg Singapore Noodle', price: 350, isVeg: true, prep: 12, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Chicken Singapore Noodle', price: 450, isVeg: false, prep: 12, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Keema Singapore Noodle', price: 450, isVeg: false, prep: 12, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Kam Heong Mushroom', price: 450, isVeg: true, prep: 14, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Kam Heong Paneer', price: 400, isVeg: true, prep: 14, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Kam Heong Chicken', price: 500, isVeg: false, prep: 14, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Spicy Egg Plant Stir Fry', price: 350, isVeg: true, prep: 12, station: 'Chinese', course: 3, spice: 'hot' },
  { cat: 'Pan Asian', name: 'Chinese Stir Fry Beans', price: 350, isVeg: true, prep: 10, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Chinese Stir Fry Paneer', price: 400, isVeg: true, prep: 12, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Chinese Stir Fry Chicken', price: 450, isVeg: false, prep: 12, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Mushroom In Black Sauce', price: 400, isVeg: true, prep: 12, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Paneer In Black Sauce', price: 450, isVeg: true, prep: 12, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Chicken In Black Sauce', price: 450, isVeg: false, prep: 12, station: 'Chinese', course: 3 },
  { cat: 'Pan Asian', name: 'Chinese Chilly Garlic Mushroom', price: 400, isVeg: true, prep: 12, station: 'Chinese', course: 3, spice: 'medium' },
  { cat: 'Pan Asian', name: 'Toy', price: 800, isVeg: false, prep: 20, station: 'Chinese', course: 3, ...vegNonveg(800, 1000) },

  // 11. Chinese (Veg/Non-Veg at X/Y where shown)
  { cat: 'Chinese', name: 'Honey Chilly Potato', price: 190, isVeg: true, prep: 10, station: 'Chinese', course: 1 },
  { cat: 'Chinese', name: 'Gobi Manchurian', price: 230, isVeg: true, prep: 12, station: 'Chinese', course: 1 },
  { cat: 'Chinese', name: 'Veg Manchurian', price: 230, isVeg: true, prep: 12, station: 'Chinese', course: 1 },
  { cat: 'Chinese', name: 'Chicken Manchurian', price: 250, isVeg: false, prep: 12, station: 'Chinese', course: 1 },
  { cat: 'Chinese', name: 'Mutton Manchurian', price: 420, isVeg: false, prep: 15, station: 'Chinese', course: 1 },
  { cat: 'Chinese', name: 'Veg 65', price: 210, isVeg: true, prep: 10, station: 'Chinese', course: 1, spice: 'medium' },
  { cat: 'Chinese', name: 'Chicken 65', price: 250, isVeg: false, prep: 12, station: 'Chinese', course: 1, spice: 'medium' },
  { cat: 'Chinese', name: 'Paneer Chilly Fry', price: 250, isVeg: true, prep: 10, station: 'Chinese', course: 1, spice: 'medium' },
  { cat: 'Chinese', name: 'Mushroom Chilly Fry', price: 230, isVeg: true, prep: 10, station: 'Chinese', course: 1, spice: 'medium' },
  { cat: 'Chinese', name: 'Fried Rice', price: 200, isVeg: false, prep: 10, station: 'Chinese', course: 3, ...vegNonveg(200, 220) },
  { cat: 'Chinese', name: 'Egg Fried Rice', price: 220, isVeg: false, prep: 10, station: 'Chinese', course: 3 },
  { cat: 'Chinese', name: 'Schezwan Fried Rice', price: 210, isVeg: false, prep: 11, station: 'Chinese', course: 3, spice: 'hot', ...vegNonveg(210, 230) },
  { cat: 'Chinese', name: 'Triple Chicken Schezwan Fried Rice', price: 290, isVeg: false, prep: 13, station: 'Chinese', course: 3, spice: 'hot' },
  { cat: 'Chinese', name: 'Hakka Noodles', price: 200, isVeg: false, prep: 10, station: 'Chinese', course: 3, ...vegNonveg(200, 220) },
  { cat: 'Chinese', name: 'Delhi Wali Chowmein', price: 230, isVeg: false, prep: 11, station: 'Chinese', course: 3, ...vegNonveg(230, 250) },
  { cat: 'Chinese', name: 'Schezwan Noodles', price: 200, isVeg: false, prep: 11, station: 'Chinese', course: 3, spice: 'hot', ...vegNonveg(200, 220) },
  { cat: 'Chinese', name: 'Egg Noodles', price: 230, isVeg: false, prep: 10, station: 'Chinese', course: 3 },
  { cat: 'Chinese', name: 'Chilly Garlic Noodle', price: 200, isVeg: false, prep: 11, station: 'Chinese', course: 3, ...vegNonveg(200, 220) },
  { cat: 'Chinese', name: 'Spring Roll', price: 200, isVeg: false, prep: 12, station: 'Chinese', course: 1, ...vegNonveg(200, 220) },
  { cat: 'Chinese', name: 'Crispy Chicken', price: 250, isVeg: false, prep: 12, station: 'Chinese', course: 1 },
  { cat: 'Chinese', name: 'Chilly Chicken', price: 250, isVeg: false, prep: 12, station: 'Chinese', course: 1, spice: 'medium' },
  { cat: 'Chinese', name: 'Chicken Lollypop', price: 250, isVeg: false, prep: 14, station: 'Chinese', course: 1 },
  { cat: 'Chinese', name: 'Chicken Wings', price: 290, isVeg: false, prep: 14, station: 'Chinese', course: 1 },
  { cat: 'Chinese', name: 'BBQ Chicken Wings', price: 310, isVeg: false, prep: 15, station: 'Chinese', course: 1, chef: true },
  { cat: 'Chinese', name: 'Pepper Chicken', price: 290, isVeg: false, prep: 13, station: 'Chinese', course: 1 },
  { cat: 'Chinese', name: 'Mutton In Chilly Plum Sauce', price: 450, isVeg: false, prep: 18, station: 'Chinese', course: 1, chef: true },
  { cat: 'Chinese', name: 'Chilly Garlic Mutton', price: 450, isVeg: false, prep: 18, station: 'Chinese', course: 1, chef: true },
  { cat: 'Chinese', name: 'Chinese Platter', price: 550, isVeg: false, prep: 20, station: 'Chinese', course: 1, ...vegNonveg(550, 750) },
  { cat: 'Chinese', name: 'Sizzler', price: 450, isVeg: false, prep: 18, station: 'Chinese', course: 3, ...vegNonveg(450, 550) },

  // 12. Kids Special
  { cat: 'Kids Special', name: 'French Fries', price: 160, isVeg: true, prep: 7, station: 'Grill', course: 1 },
  { cat: 'Kids Special', name: 'Dal Khichdi', price: 210, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Kids Special', name: 'Curd Rice', price: 200, isVeg: true, prep: 8, station: 'Main Kitchen', course: 3 },
  { cat: 'Kids Special', name: 'Plain Maggi', price: 100, isVeg: true, prep: 6, station: 'Chinese', course: 3 },
  { cat: 'Kids Special', name: 'Cheese Maggi', price: 120, isVeg: true, prep: 7, station: 'Chinese', course: 3 },
  { cat: 'Kids Special', name: 'Special Kids Lollypop', price: 250, isVeg: false, prep: 12, station: 'Chinese', course: 1 },
  { cat: 'Kids Special', name: 'Chicken Popcorn', price: 250, isVeg: false, prep: 10, station: 'Grill', course: 1 },
  { cat: 'Kids Special', name: 'Cheesy Nachos With Salsa', price: 200, isVeg: true, prep: 6, station: 'Grill', course: 1 },
  { cat: 'Kids Special', name: 'Vanilla Chocolate Waffle', price: 300, isVeg: true, prep: 10, station: 'Dessert', course: 5 },
  { cat: 'Kids Special', name: 'Nutella Chocolate Waffle', price: 350, isVeg: true, prep: 10, station: 'Dessert', course: 5 },

  // 13. Soup (Veg/Chicken at X/Y)
  { cat: 'Soup', name: 'Clear Soup', price: 160, isVeg: false, prep: 8, station: 'Chinese', course: 2, ...vegNonveg(160, 180) },
  { cat: 'Soup', name: 'Hot & Sour Soup', price: 160, isVeg: false, prep: 9, station: 'Chinese', course: 2, spice: 'medium', ...vegNonveg(160, 180) },
  { cat: 'Soup', name: 'Manchow Soup', price: 170, isVeg: false, prep: 10, station: 'Chinese', course: 2, ...vegNonveg(170, 180) },
  { cat: 'Soup', name: 'Cream Of Tomato Soup', price: 180, isVeg: false, prep: 10, station: 'Chinese', course: 2, ...vegNonveg(180, 200) },
  { cat: 'Soup', name: 'Lemon Coriander Soup', price: 170, isVeg: false, prep: 9, station: 'Chinese', course: 2, ...vegNonveg(170, 190) },
  { cat: 'Soup', name: 'Noodle Soup', price: 170, isVeg: false, prep: 10, station: 'Chinese', course: 2, ...vegNonveg(170, 190) },
  { cat: 'Soup', name: 'Sweet Corn Soup', price: 180, isVeg: false, prep: 9, station: 'Chinese', course: 2, ...vegNonveg(180, 200) },

  // 14. Chaap (Pure Veg)
  { cat: 'Chaap', name: 'Tandoori Chaap', price: 300, isVeg: true, prep: 15, station: 'Tandoor', course: 1 },
  { cat: 'Chaap', name: 'Hariyali Chaap', price: 300, isVeg: true, prep: 15, station: 'Tandoor', course: 1 },
  { cat: 'Chaap', name: 'Lehsuni Chaap', price: 300, isVeg: true, prep: 15, station: 'Tandoor', course: 1 },
  { cat: 'Chaap', name: 'Afghani Chaap', price: 310, isVeg: true, prep: 16, station: 'Tandoor', course: 1 },
  { cat: 'Chaap', name: 'Chaap Platter', price: 860, isVeg: true, prep: 22, station: 'Tandoor', course: 1 },
  { cat: 'Chaap', name: 'Masala Chaap Gravy', price: 360, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Chaap', name: 'Shahi Chaap Gravy', price: 380, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Chaap', name: 'Kadai Chaap Gravy', price: 360, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3, spice: 'medium' },
  { cat: 'Chaap', name: 'Keema Muttor Chaap', price: 390, isVeg: true, prep: 20, station: 'Main Kitchen', course: 3 },

  // 15. Momos (Veg/Non-Veg at X/Y)
  { cat: 'Momos', name: 'Steam Momos', price: 150, isVeg: false, prep: 12, station: 'Chinese', course: 1, ...vegNonveg(150, 170) },
  { cat: 'Momos', name: 'Fried Momos', price: 170, isVeg: false, prep: 12, station: 'Chinese', course: 1, ...vegNonveg(170, 190) },
  { cat: 'Momos', name: 'Schezwan Momos', price: 170, isVeg: false, prep: 12, station: 'Chinese', course: 1, spice: 'hot', ...vegNonveg(170, 190) },
  { cat: 'Momos', name: 'Tandoori Momos', price: 170, isVeg: false, prep: 14, station: 'Tandoor', course: 1, ...vegNonveg(170, 190) },
  { cat: 'Momos', name: 'Afghani Momos', price: 190, isVeg: false, prep: 14, station: 'Tandoor', course: 1, ...vegNonveg(190, 210) },
  { cat: 'Momos', name: 'Momos Platter', price: 600, isVeg: false, prep: 20, station: 'Chinese', course: 1, ...vegNonveg(600, 700) },

  // 16. Veg Starters (Tandoor)
  { cat: 'Veg Starters', name: 'Tandoori Aaloo', price: 230, isVeg: true, prep: 14, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Dahi Ke Kabab', price: 270, isVeg: true, prep: 14, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Hara Bhara Kabab', price: 240, isVeg: true, prep: 12, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Veg Seekh Kabab', price: 270, isVeg: true, prep: 14, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Veg Seesmi Seekh Kabab', price: 650, isVeg: true, prep: 18, station: 'Tandoor', course: 1, chef: true },
  { cat: 'Veg Starters', name: 'Tandoori Mushroom', price: 270, isVeg: true, prep: 14, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Pahari Mushroom', price: 270, isVeg: true, prep: 14, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Tandoori Gobi', price: 230, isVeg: true, prep: 14, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Paneer Achari Tikka', price: 330, isVeg: true, prep: 14, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Paneer Afghani Tikka', price: 330, isVeg: true, prep: 14, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Paneer Tandoori Tikka', price: 330, isVeg: true, prep: 14, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Paneer Reshmi Tikka', price: 350, isVeg: true, prep: 14, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Paneer Lajawaab', price: 350, isVeg: true, prep: 15, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Paneer Jafrani Tikka', price: 560, isVeg: true, prep: 16, station: 'Tandoor', course: 1, chef: true },
  { cat: 'Veg Starters', name: 'Tandoori Pineapple', price: 360, isVeg: true, prep: 12, station: 'Tandoor', course: 1 },
  { cat: 'Veg Starters', name: 'Veg Tandoori Platter', price: 700, isVeg: true, prep: 20, station: 'Tandoor', course: 1 },

  // 17. Non Veg Starters (Tandoor)
  { cat: 'Non Veg Starters', name: 'Tangdi Kabab', price: 450, isVeg: false, prep: 18, station: 'Tandoor', course: 1 },
  { cat: 'Non Veg Starters', name: 'Anda Chaat', price: 200, isVeg: false, prep: 8, station: 'Chaat Counter', course: 1 },
  { cat: 'Non Veg Starters', name: 'Tandoori Chicken', price: 360, isVeg: false, prep: 18, station: 'Tandoor', course: 1, ...halfFull(360, 560) },
  { cat: 'Non Veg Starters', name: 'Afghani Chicken', price: 360, isVeg: false, prep: 18, station: 'Tandoor', course: 1, ...halfFull(360, 560) },
  { cat: 'Non Veg Starters', name: 'Chicken Seekh Kabab', price: 360, isVeg: false, prep: 16, station: 'Tandoor', course: 1 },
  { cat: 'Non Veg Starters', name: 'Chicken Galafi', price: 360, isVeg: false, prep: 16, station: 'Tandoor', course: 1 },
  { cat: 'Non Veg Starters', name: 'Chicken Tikka', price: 360, isVeg: false, prep: 16, station: 'Tandoor', course: 1 },
  { cat: 'Non Veg Starters', name: 'Hariyali Chicken Tikka', price: 360, isVeg: false, prep: 16, station: 'Tandoor', course: 1 },
  { cat: 'Non Veg Starters', name: 'Achari Chicken Tikka', price: 360, isVeg: false, prep: 16, station: 'Tandoor', course: 1 },
  { cat: 'Non Veg Starters', name: 'Lehsuni Chicken Tikka', price: 360, isVeg: false, prep: 16, station: 'Tandoor', course: 1 },
  { cat: 'Non Veg Starters', name: 'Reshmi Tikka', price: 390, isVeg: false, prep: 16, station: 'Tandoor', course: 1 },
  { cat: 'Non Veg Starters', name: 'Tandoori Lollipop', price: 390, isVeg: false, prep: 18, station: 'Tandoor', course: 1 },
  { cat: 'Non Veg Starters', name: 'Chicken Malai Tikka', price: 390, isVeg: false, prep: 16, station: 'Tandoor', course: 1 },
  { cat: 'Non Veg Starters', name: 'Cheesy Chicken Tikka', price: 550, isVeg: false, prep: 18, station: 'Tandoor', course: 1, chef: true },
  { cat: 'Non Veg Starters', name: 'Mutton Sukka', price: 590, isVeg: false, prep: 22, station: 'Tandoor', course: 1, chef: true },
  { cat: 'Non Veg Starters', name: 'Chicken Seesmi Seekh Kabab', price: 750, isVeg: false, prep: 20, station: 'Tandoor', course: 1, chef: true },
  { cat: 'Non Veg Starters', name: 'Tandoori Non Veg Platter', price: 800, isVeg: false, prep: 25, station: 'Tandoor', course: 1 },

  // 18. Veg Main Course
  { cat: 'Veg Main Course', name: 'Dal Fry', price: 230, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3, ...sizeRegLarge(230, 250) },
  { cat: 'Veg Main Course', name: 'Dal Tadka', price: 230, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Dal Makhni', price: 290, isVeg: true, prep: 25, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Pindi Chole', price: 270, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Rajma', price: 270, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Kadi Pakora', price: 240, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Paneer Bhurji', price: 270, isVeg: true, prep: 14, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Muttor Paneer', price: 270, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Shahi Paneer', price: 310, isVeg: true, prep: 16, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Kadai Paneer', price: 310, isVeg: true, prep: 16, station: 'Main Kitchen', course: 3, spice: 'medium' },
  { cat: 'Veg Main Course', name: 'Paneer Butter Masala', price: 310, isVeg: true, prep: 16, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Paneer Tikka Masala', price: 310, isVeg: true, prep: 16, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Paneer Lababdaar', price: 310, isVeg: true, prep: 16, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Paneer Khurchan', price: 310, isVeg: true, prep: 16, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Palak Paneer', price: 310, isVeg: true, prep: 16, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Paneer Methi Malai', price: 330, isVeg: true, prep: 16, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Paneer Kali Mirch', price: 330, isVeg: true, prep: 16, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Paneer Hyderabadi', price: 350, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3, spice: 'medium' },
  { cat: 'Veg Main Course', name: 'Paneer Jafrani', price: 650, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3, chef: true },
  { cat: 'Veg Main Course', name: 'Paneer Lahori', price: 650, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3, chef: true },
  { cat: 'Veg Main Course', name: 'Kadai Mushroom', price: 270, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Muttor Mushroom', price: 250, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Mushroom Masala', price: 250, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Navratna Korma', price: 310, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Mix Veg', price: 220, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Veg Kofta', price: 270, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Malai Kofta', price: 310, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Aloo Jeera', price: 200, isVeg: true, prep: 12, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Aloo Muttor', price: 240, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Bhindi Masala', price: 230, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Gobi Aloo', price: 240, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Veg Kohlapuri', price: 270, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3, spice: 'medium' },
  { cat: 'Veg Main Course', name: 'Dum Aloo Punjabi', price: 340, isVeg: true, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Muttor Methi Malai', price: 310, isVeg: true, prep: 16, station: 'Main Kitchen', course: 3 },
  { cat: 'Veg Main Course', name: 'Lehsuni Palak', price: 340, isVeg: true, prep: 16, station: 'Main Kitchen', course: 3, chef: true },

  // 19. Non Veg Main Course
  { cat: 'Non Veg Main Course', name: 'Egg Bhurji', price: 230, isVeg: false, prep: 10, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Egg Curry', price: 270, isVeg: false, prep: 14, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Chicken Tikka Masala', price: 340, isVeg: false, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Chicken Tawa Masala', price: 340, isVeg: false, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Kadai Chicken', price: 340, isVeg: false, prep: 18, station: 'Main Kitchen', course: 3, spice: 'medium' },
  { cat: 'Non Veg Main Course', name: 'Chicken Masala', price: 340, isVeg: false, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Chicken Korma', price: 340, isVeg: false, prep: 20, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Butter Chicken', price: 470, isVeg: false, prep: 20, station: 'Main Kitchen', course: 3, ...halfFull(470, 620) },
  { cat: 'Non Veg Main Course', name: 'Chicken Kali Mirch', price: 340, isVeg: false, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Chicken Chatpata', price: 320, isVeg: false, prep: 18, station: 'Main Kitchen', course: 3, spice: 'medium' },
  { cat: 'Non Veg Main Course', name: 'Chicken Rara', price: 420, isVeg: false, prep: 22, station: 'Main Kitchen', course: 3, chef: true },
  { cat: 'Non Veg Main Course', name: 'Chicken Angara', price: 699, isVeg: false, prep: 22, station: 'Main Kitchen', course: 3, chef: true, spice: 'hot' },
  { cat: 'Non Veg Main Course', name: 'Shredded Chicken Masala', price: 370, isVeg: false, prep: 18, station: 'Main Kitchen', course: 3, chef: true },
  { cat: 'Non Veg Main Course', name: 'Desi Style Chicken', price: 700, isVeg: false, prep: 22, station: 'Main Kitchen', course: 3, chef: true },
  { cat: 'Non Veg Main Course', name: 'Reshmi Murg Lazeez', price: 360, isVeg: false, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Pahari Chicken', price: 380, isVeg: false, prep: 20, station: 'Main Kitchen', course: 3, chef: true },
  { cat: 'Non Veg Main Course', name: 'Chicken Do Pyaza', price: 340, isVeg: false, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Chicken Patiala', price: 380, isVeg: false, prep: 20, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Chicken Changezi', price: 350, isVeg: false, prep: 20, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Chicken Sukha', price: 370, isVeg: false, prep: 20, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Chicken Kohlapuri', price: 340, isVeg: false, prep: 18, station: 'Main Kitchen', course: 3, spice: 'hot' },
  { cat: 'Non Veg Main Course', name: 'Tangdi Masala', price: 700, isVeg: false, prep: 22, station: 'Main Kitchen', course: 3, chef: true },
  { cat: 'Non Veg Main Course', name: 'Matka Chicken Masala', price: 700, isVeg: false, prep: 25, station: 'Main Kitchen', course: 3, chef: true },
  { cat: 'Non Veg Main Course', name: 'Mutton Keema Muttor', price: 600, isVeg: false, prep: 25, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Mutton Masala', price: 520, isVeg: false, prep: 25, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Mutton Rogan Josh', price: 540, isVeg: false, prep: 28, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Mutton Korma', price: 570, isVeg: false, prep: 28, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Mutton Sukha Main', price: 550, isVeg: false, prep: 25, station: 'Main Kitchen', course: 3 },
  { cat: 'Non Veg Main Course', name: 'Mutton Do Pyaza', price: 950, isVeg: false, prep: 28, station: 'Main Kitchen', course: 3, chef: true },
  { cat: 'Non Veg Main Course', name: 'Mutton Angara', price: 899, isVeg: false, prep: 28, station: 'Main Kitchen', course: 3, chef: true, spice: 'hot' },
  { cat: 'Non Veg Main Course', name: 'Mutton Rara', price: 1250, isVeg: false, prep: 30, station: 'Main Kitchen', course: 3, chef: true },

  // 20. Biryani
  { cat: 'Biryani', name: 'Veg Biryani', price: 230, isVeg: true, prep: 20, station: 'Main Kitchen', course: 3 },
  { cat: 'Biryani', name: 'Egg Biryani', price: 210, isVeg: false, prep: 18, station: 'Main Kitchen', course: 3 },
  { cat: 'Biryani', name: 'Chicken Biryani', price: 280, isVeg: false, prep: 22, station: 'Main Kitchen', course: 3 },
  { cat: 'Biryani', name: 'Mutton Biryani', price: 350, isVeg: false, prep: 30, station: 'Main Kitchen', course: 3 },
  { cat: 'Biryani', name: 'Paneer Tikka Biryani', price: 250, isVeg: true, prep: 22, station: 'Main Kitchen', course: 3 },
  { cat: 'Biryani', name: 'Chaap Biryani', price: 250, isVeg: true, prep: 22, station: 'Main Kitchen', course: 3 },
  { cat: 'Biryani', name: 'Mushroom Biryani', price: 250, isVeg: true, prep: 22, station: 'Main Kitchen', course: 3 },
  { cat: 'Biryani', name: 'Chicken Tikka Biryani', price: 310, isVeg: false, prep: 25, station: 'Main Kitchen', course: 3 },
  { cat: 'Biryani', name: 'Chicken Biryani-e-dilli', price: 280, isVeg: false, prep: 25, station: 'Main Kitchen', course: 3 },
  { cat: 'Biryani', name: 'Butter Chicken Biryani', price: 350, isVeg: false, prep: 25, station: 'Main Kitchen', course: 3 },

  // 21. Thali
  { cat: 'Thali', name: 'Veg Thali', price: 320, isVeg: true, prep: 20, station: 'Main Kitchen', course: 3 },
  { cat: 'Thali', name: 'Non Veg Thali', price: 370, isVeg: false, prep: 22, station: 'Main Kitchen', course: 3 },
  { cat: 'Thali', name: 'Veg Bahubali', price: 1599, isVeg: true, prep: 30, station: 'Main Kitchen', course: 3 },
  { cat: 'Thali', name: 'Non Veg Bahubali', price: 1999, isVeg: false, prep: 35, station: 'Main Kitchen', course: 3 },
  { cat: 'Thali', name: 'Wooden Thali Veg', price: 1999, isVeg: true, prep: 35, station: 'Main Kitchen', course: 3 },
  { cat: 'Thali', name: 'Wooden Thali Non Veg', price: 2499, isVeg: false, prep: 40, station: 'Main Kitchen', course: 3 },

  // 22. Combo
  { cat: 'Combo', name: 'Kadi Chawal', price: 250, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Combo', name: 'Dal Chawal', price: 250, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Combo', name: 'Chole Chawal', price: 250, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },
  { cat: 'Combo', name: 'Rajma Chawal', price: 250, isVeg: true, prep: 15, station: 'Main Kitchen', course: 3 },

  // 23. Roti And Rice (Plain/Butter variants where shown)
  { cat: 'Roti And Rice', name: 'Tandoori Roti', price: 30, isVeg: true, prep: 4, station: 'Tandoor', course: 4, ...pv('plain', 'Plain', 30, 'butter', 'Butter', 40, 'custom') },
  { cat: 'Roti And Rice', name: 'Tawa Roti', price: 30, isVeg: true, prep: 4, station: 'Tandoor', course: 4, ...pv('plain', 'Plain', 30, 'butter', 'Butter', 40, 'custom') },
  { cat: 'Roti And Rice', name: 'Plain Naan', price: 45, isVeg: true, prep: 5, station: 'Tandoor', course: 4, ...pv('plain', 'Plain', 45, 'butter', 'Butter', 55, 'custom') },
  { cat: 'Roti And Rice', name: 'Roomali Roti', price: 70, isVeg: true, prep: 6, station: 'Tandoor', course: 4 },
  { cat: 'Roti And Rice', name: 'Cheese Naan', price: 90, isVeg: true, prep: 6, station: 'Tandoor', course: 4, ...pv('plain', 'Cheese', 90, 'stuff', 'Stuffed', 125, 'custom') },
  { cat: 'Roti And Rice', name: 'Butter Naan', price: 55, isVeg: true, prep: 5, station: 'Tandoor', course: 4 },
  { cat: 'Roti And Rice', name: 'Garlic Naan', price: 75, isVeg: true, prep: 6, station: 'Tandoor', course: 4, ...pv('plain', 'Plain', 75, 'butter', 'Butter', 85, 'custom') },
  { cat: 'Roti And Rice', name: 'Cheese Garlic Butter Naan', price: 150, isVeg: true, prep: 7, station: 'Tandoor', course: 4 },
  { cat: 'Roti And Rice', name: 'Missi Roti', price: 80, isVeg: true, prep: 6, station: 'Tandoor', course: 4 },
  { cat: 'Roti And Rice', name: 'Makke Ki Roti', price: 80, isVeg: true, prep: 7, station: 'Tandoor', course: 4 },
  { cat: 'Roti And Rice', name: 'Parantha', price: 120, isVeg: true, prep: 8, station: 'Tandoor', course: 4 },
  { cat: 'Roti And Rice', name: 'Laccha Parantha', price: 120, isVeg: true, prep: 8, station: 'Tandoor', course: 4 },
  { cat: 'Roti And Rice', name: 'Steam Rice', price: 170, isVeg: true, prep: 12, station: 'Main Kitchen', course: 4 },
  { cat: 'Roti And Rice', name: 'Jeera Rice', price: 190, isVeg: true, prep: 12, station: 'Main Kitchen', course: 4 },
  { cat: 'Roti And Rice', name: 'Peas Pulav', price: 200, isVeg: true, prep: 14, station: 'Main Kitchen', course: 4 },

  // 24. Raita & Salad
  { cat: 'Raita & Salad', name: 'Plain Dahi', price: 90, isVeg: true, prep: 2, station: 'Main Kitchen', course: 4 },
  { cat: 'Raita & Salad', name: 'Mix Raita', price: 100, isVeg: true, prep: 4, station: 'Main Kitchen', course: 4 },
  { cat: 'Raita & Salad', name: 'Boondi Raita', price: 100, isVeg: true, prep: 4, station: 'Main Kitchen', course: 4 },
  { cat: 'Raita & Salad', name: 'Cucumber Raita', price: 100, isVeg: true, prep: 4, station: 'Main Kitchen', course: 4 },
  { cat: 'Raita & Salad', name: 'Pineapple Raita', price: 130, isVeg: true, prep: 5, station: 'Main Kitchen', course: 4 },
  { cat: 'Raita & Salad', name: 'Green Salad', price: 100, isVeg: true, prep: 4, station: 'Main Kitchen', course: 4 },

  // 25. Dessert
  { cat: 'Dessert', name: 'Ice Cream', price: 120, isVeg: true, prep: 2, station: 'Dessert', course: 5 },
  { cat: 'Dessert', name: 'Gulab Jamun', price: 120, isVeg: true, prep: 3, station: 'Dessert', course: 5 },
  { cat: 'Dessert', name: 'Gulab Jamun & Ice Cream', price: 150, isVeg: true, prep: 4, station: 'Dessert', course: 5 },
  { cat: 'Dessert', name: 'Gadbad Ice Cream', price: 150, isVeg: true, prep: 4, station: 'Dessert', course: 5 },
  { cat: 'Dessert', name: 'Jalebi (250 grm)', price: 200, isVeg: true, prep: 6, station: 'Dessert', course: 5 },
  { cat: 'Dessert', name: 'Jalebi (500 grm)', price: 375, isVeg: true, prep: 8, station: 'Dessert', course: 5 },
  { cat: 'Dessert', name: 'Jalebi (1kg)', price: 650, isVeg: true, prep: 10, station: 'Dessert', course: 5 },
  { cat: 'Dessert', name: 'Gajar Ka Halwa', price: 150, isVeg: true, prep: 5, station: 'Dessert', course: 5 },
  { cat: 'Dessert', name: 'Malpua', price: 150, isVeg: true, prep: 6, station: 'Dessert', course: 5 },

  // 26. Paan
  { cat: 'Paan', name: 'Kalkatta Sada Paan', price: 55, isVeg: true, prep: 2, station: 'Bar', course: 5 },
  { cat: 'Paan', name: 'Kalkatta Meetha Paan', price: 60, isVeg: true, prep: 2, station: 'Bar', course: 5 },
  { cat: 'Paan', name: 'Banarasi Sada Paan', price: 45, isVeg: true, prep: 2, station: 'Bar', course: 5 },
  { cat: 'Paan', name: 'Banarasi Meetha Paan', price: 50, isVeg: true, prep: 2, station: 'Bar', course: 5 },
  { cat: 'Paan', name: 'Bombaiyaa Meetha Paan', price: 65, isVeg: true, prep: 2, station: 'Bar', course: 5 },
  { cat: 'Paan', name: 'Herbal Paan', price: 70, isVeg: true, prep: 2, station: 'Bar', course: 5 },
  { cat: 'Paan', name: 'Ice Paan', price: 80, isVeg: true, prep: 2, station: 'Bar', course: 5 },
  { cat: 'Paan', name: 'Chocolate Paan', price: 90, isVeg: true, prep: 2, station: 'Bar', course: 5 },
  { cat: 'Paan', name: 'Ice Cream Paan', price: 100, isVeg: true, prep: 3, station: 'Bar', course: 5 },
  { cat: 'Paan', name: 'Smokey Paan', price: 100, isVeg: true, prep: 3, station: 'Bar', course: 5 },
  { cat: 'Paan', name: 'Ferrero Rochero Paan', price: 150, isVeg: true, prep: 3, station: 'Bar', course: 5 },
  { cat: 'Paan', name: 'Highway Kitchen Special Paan', price: 150, isVeg: true, prep: 3, station: 'Bar', course: 5, chef: true },
  { cat: 'Paan', name: 'Make Your Own Paan', price: 150, isVeg: true, prep: 4, station: 'Bar', course: 5 },
];

// ────────────────────────────────────────────────────────
// 4. RECIPES — keyed by menu item name, 3-6 ingredients each.
// Values: [[ingredientName, qty, unit], ...]
// ────────────────────────────────────────────────────────
// Compact recipe shorthand
const r = (...items) => items.map(([n, q, u]) => ({ ing: n, qty: q, unit: u }));

const RECIPES = {
  // Mocktails — base: sugar, water/soda, lemon, flavor
  'Virgin Mojito': r(['Lemon', 1, 'piece'], ['Mint Leaves', 0.3, 'bunch'], ['Sugar', 15, 'g'], ['Soda Water', 0.2, 'litre']),
  'Blue Lagoon': r(['Blue Curacao Syrup', 30, 'ml'], ['Lemon', 0.5, 'piece'], ['Sugar', 10, 'g'], ['Soda Water', 0.2, 'litre']),
  'Strawberry Crush': r(['Strawberry Syrup', 40, 'ml'], ['Strawberry', 30, 'g'], ['Sugar', 10, 'g'], ['Soda Water', 0.2, 'litre']),
  'Nimboo Pani': r(['Lemon', 1, 'piece'], ['Sugar', 15, 'g'], ['Salt', 2, 'g']),
  'Nimboo Soda': r(['Lemon', 1, 'piece'], ['Sugar', 15, 'g'], ['Salt', 2, 'g'], ['Soda Water', 0.25, 'litre']),
  'Paan Panna': r(['Paan Leaf', 1, 'piece'], ['Sugar', 15, 'g'], ['Mint Leaves', 0.2, 'bunch'], ['Paan Gulkand', 10, 'g']),
  'Paan Mojito': r(['Paan Leaf', 1, 'piece'], ['Lemon', 0.5, 'piece'], ['Mint Leaves', 0.3, 'bunch'], ['Soda Water', 0.2, 'litre'], ['Sugar', 10, 'g']),
  'Khus Sharbat': r(['Khus Syrup', 30, 'ml'], ['Sugar', 5, 'g']),
  'Roohafza Sharbat': r(['Rooh Afza', 30, 'ml'], ['Milk', 0.1, 'litre']),

  // Lassi
  'Masala Chaach': r(['Curd', 200, 'g'], ['Salt', 2, 'g'], ['Cumin Powder', 1, 'g'], ['Mint Leaves', 0.1, 'bunch']),
  'Meethi Punjabi Lassi': r(['Curd', 200, 'g'], ['Sugar', 20, 'g'], ['Milk', 0.05, 'litre']),
  'Mathura Ki Lassi': r(['Curd', 200, 'g'], ['Sugar', 25, 'g'], ['Cream', 20, 'ml'], ['Cashew', 5, 'g']),
  'Chocolate Lassi': r(['Curd', 200, 'g'], ['Chocolate Syrup', 20, 'ml'], ['Sugar', 10, 'g'], ['Chocolate', 5, 'g']),
  'Pineapple & Mint Lassi': r(['Curd', 200, 'g'], ['Pineapple', 0.1, 'piece'], ['Mint Leaves', 0.2, 'bunch'], ['Sugar', 15, 'g']),
  'Caramel Lassi': r(['Curd', 200, 'g'], ['Caramel Syrup', 20, 'ml'], ['Sugar', 10, 'g']),

  // Coffee
  'Belgian Chocolate Coffee': r(['Instant Coffee', 5, 'g'], ['Milk', 0.2, 'litre'], ['Chocolate Syrup', 15, 'ml'], ['Sugar', 10, 'g']),
  'Classic Coffee': r(['Instant Coffee', 5, 'g'], ['Milk', 0.15, 'litre'], ['Sugar', 10, 'g']),
  'Irish Cream Coffee': r(['Instant Coffee', 5, 'g'], ['Milk', 0.2, 'litre'], ['Irish Cream Syrup', 15, 'ml'], ['Sugar', 10, 'g']),
  'Creamy Vanilla Coffee': r(['Instant Coffee', 5, 'g'], ['Milk', 0.2, 'litre'], ['Vanilla Syrup', 15, 'ml'], ['Cream', 10, 'ml'], ['Sugar', 10, 'g']),
  'Hazelnut Coffee': r(['Instant Coffee', 5, 'g'], ['Milk', 0.2, 'litre'], ['Hazelnut Syrup', 15, 'ml'], ['Sugar', 10, 'g']),
  'Tea / Coffee': r(['Tea Leaves', 5, 'g'], ['Milk', 0.1, 'litre'], ['Sugar', 10, 'g']),

  // Milkshake
  'Choco Hazelnut Shake': r(['Milk', 0.25, 'litre'], ['Vanilla Ice Cream', 0.1, 'litre'], ['Chocolate Syrup', 20, 'ml'], ['Hazelnut Syrup', 15, 'ml']),
  'Strawberry Shake': r(['Milk', 0.25, 'litre'], ['Strawberry Ice Cream', 0.1, 'litre'], ['Strawberry Syrup', 20, 'ml'], ['Strawberry', 30, 'g']),
  'Vanilla Cream Shake': r(['Milk', 0.25, 'litre'], ['Vanilla Ice Cream', 0.1, 'litre'], ['Vanilla Syrup', 15, 'ml'], ['Cream', 15, 'ml']),
  'Butter Scotch Shake': r(['Milk', 0.25, 'litre'], ['Vanilla Ice Cream', 0.1, 'litre'], ['Butterscotch Syrup', 20, 'ml']),
  'Milkshake With Icecream': r(['Milk', 0.25, 'litre'], ['Vanilla Ice Cream', 0.15, 'litre'], ['Chocolate Syrup', 15, 'ml'], ['Sugar', 10, 'g']),

  // Chaat (average 5 ingredients)
  'Gol Gappe (atta/suji)': r(['Gol Gappa Puri', 8, 'piece'], ['Potato', 50, 'g'], ['Chole', 30, 'g'], ['Tamarind', 20, 'g'], ['Chaat Masala', 2, 'g']),
  'Unlimited Gol Gappe': r(['Gol Gappa Puri', 12, 'piece'], ['Potato', 80, 'g'], ['Chole', 50, 'g'], ['Tamarind', 30, 'g'], ['Chaat Masala', 3, 'g']),
  'Sev Puri': r(['Gol Gappa Puri', 6, 'piece'], ['Potato', 50, 'g'], ['Onion', 30, 'g'], ['Tamarind', 15, 'g'], ['Chaat Masala', 2, 'g']),
  'Dahi Puri': r(['Gol Gappa Puri', 6, 'piece'], ['Curd', 80, 'g'], ['Potato', 40, 'g'], ['Tamarind', 15, 'g'], ['Chaat Masala', 2, 'g']),
  'Dahi Papdi': r(['Papad', 4, 'piece'], ['Curd', 80, 'g'], ['Potato', 40, 'g'], ['Tamarind', 15, 'g'], ['Chaat Masala', 2, 'g']),
  'Dahi Bhalle': r(['Urad Dal', 50, 'g'], ['Curd', 150, 'g'], ['Tamarind', 20, 'g'], ['Chaat Masala', 2, 'g'], ['Coriander Leaves', 0.1, 'bunch']),
  'Dahi Bhalle Papdi': r(['Urad Dal', 50, 'g'], ['Curd', 150, 'g'], ['Papad', 3, 'piece'], ['Tamarind', 20, 'g'], ['Chaat Masala', 2, 'g']),
  'Pav Bhaji': r(['Burger Bun', 2, 'piece'], ['Potato', 150, 'g'], ['Tomato', 100, 'g'], ['Onion', 50, 'g'], ['Butter', 20, 'g'], ['Garam Masala', 3, 'g']),
  'Raj Kachori': r(['Maida', 80, 'g'], ['Curd', 100, 'g'], ['Chole', 40, 'g'], ['Tamarind', 20, 'g'], ['Chaat Masala', 3, 'g']),
  'Masala Papad': r(['Papad', 2, 'piece'], ['Onion', 30, 'g'], ['Tomato', 30, 'g'], ['Chaat Masala', 2, 'g']),
  'Masala Peanuts': r(['Peanut', 100, 'g'], ['Onion', 30, 'g'], ['Lemon', 0.5, 'piece'], ['Chaat Masala', 2, 'g']),
  'Mix Pakora': r(['Besan', 100, 'g'], ['Onion', 80, 'g'], ['Potato', 80, 'g'], ['Refined Oil', 50, 'ml'], ['Red Chilli Powder', 2, 'g']),
  'Samosa': r(['Samosa Shell', 2, 'piece'], ['Potato', 120, 'g'], ['Green Peas', 20, 'g'], ['Garam Masala', 1, 'g']),
  'Samosa Chaat Chole': r(['Samosa Shell', 2, 'piece'], ['Chole', 80, 'g'], ['Onion', 30, 'g'], ['Tamarind', 15, 'g'], ['Chaat Masala', 2, 'g']),
  'Dahi Samosa Chaat': r(['Samosa Shell', 2, 'piece'], ['Curd', 100, 'g'], ['Tamarind', 15, 'g'], ['Chaat Masala', 2, 'g']),
  'Papri Papad Chaat': r(['Papad', 4, 'piece'], ['Curd', 80, 'g'], ['Tamarind', 15, 'g'], ['Chaat Masala', 2, 'g']),
  'Palak Chaat': r(['Palak', 1, 'bunch'], ['Besan', 40, 'g'], ['Curd', 60, 'g'], ['Tamarind', 10, 'g'], ['Chaat Masala', 2, 'g']),
  'Crispy Chana Chaat': r(['Chole', 100, 'g'], ['Onion', 30, 'g'], ['Tomato', 30, 'g'], ['Lemon', 0.5, 'piece'], ['Chaat Masala', 2, 'g']),
  'Ram Laddoo': r(['Moong Dal', 80, 'g'], ['Refined Oil', 30, 'ml'], ['Chaat Masala', 2, 'g']),
  'Aloo Tikki': r(['Potato', 200, 'g'], ['Green Peas', 20, 'g'], ['Refined Oil', 20, 'ml'], ['Chaat Masala', 2, 'g']),
  'Laccha Aloo Tikki Chaat': r(['Potato', 200, 'g'], ['Curd', 80, 'g'], ['Tamarind', 15, 'g'], ['Chaat Masala', 3, 'g']),
  'Dahi Kachori Chaat': r(['Maida', 60, 'g'], ['Curd', 100, 'g'], ['Chole', 40, 'g'], ['Tamarind', 15, 'g']),
  'Baby Corn Chaat': r(['Baby Corn', 150, 'g'], ['Onion', 30, 'g'], ['Capsicum', 30, 'g'], ['Chaat Masala', 2, 'g']),
  'Kachori Chaat Chole': r(['Maida', 80, 'g'], ['Chole', 100, 'g'], ['Onion', 30, 'g'], ['Tamarind', 15, 'g']),
  'Chinese Bhel Puri': r(['Hakka Noodles', 80, 'g'], ['Onion', 30, 'g'], ['Capsicum', 30, 'g'], ['Schezwan Sauce', 15, 'ml']),
  'Puri Chole (4pcs)': r(['Maida', 200, 'g'], ['Chole', 150, 'g'], ['Onion', 50, 'g'], ['Refined Oil', 50, 'ml']),
  'Chole Bhature (2pcs)': r(['Bhatura', 2, 'piece'], ['Chole', 180, 'g'], ['Onion', 40, 'g'], ['Garam Masala', 2, 'g']),
  'Chole Bhature HK Special': r(['Bhatura', 2, 'piece'], ['Chole', 200, 'g'], ['Paneer', 40, 'g'], ['Onion', 50, 'g'], ['Butter', 15, 'g']),
  'Chaat Platter': r(['Samosa Shell', 2, 'piece'], ['Gol Gappa Puri', 6, 'piece'], ['Papad', 3, 'piece'], ['Curd', 150, 'g'], ['Chole', 80, 'g'], ['Tamarind', 30, 'g']),

  // Burger
  'Classic Burger': r(['Burger Bun', 1, 'piece'], ['Potato', 80, 'g'], ['Onion', 20, 'g'], ['Tomato', 20, 'g'], ['Mayonnaise', 15, 'g']),
  'Aloo Tikki Burger': r(['Burger Bun', 1, 'piece'], ['Potato', 120, 'g'], ['Onion', 20, 'g'], ['Mayonnaise', 15, 'g'], ['Tomato Ketchup', 10, 'g']),
  'Spicy Paneer Burger': r(['Burger Bun', 1, 'piece'], ['Paneer', 80, 'g'], ['Onion', 20, 'g'], ['Mayonnaise', 15, 'g'], ['Red Chilli Powder', 1, 'g']),
  'Crispy Chicken Burger': r(['Burger Bun', 1, 'piece'], ['Chicken Boneless', 120, 'g'], ['Mayonnaise', 15, 'g'], ['Maida', 30, 'g'], ['Refined Oil', 30, 'ml']),
  'Grilled Chicken Burger': r(['Burger Bun', 1, 'piece'], ['Chicken Boneless', 120, 'g'], ['Mayonnaise', 15, 'g'], ['Onion', 20, 'g'], ['Black Pepper', 1, 'g']),

  // Sandwich
  'Coleslaw Sandwich': r(['Bread Slices', 2, 'piece'], ['Cabbage', 40, 'g'], ['Carrot', 30, 'g'], ['Mayonnaise', 20, 'g'], ['Butter', 10, 'g']),
  'Paneer Tikka Sandwich': r(['Bread Slices', 2, 'piece'], ['Paneer', 80, 'g'], ['Onion', 20, 'g'], ['Tandoori Masala', 2, 'g'], ['Butter', 10, 'g']),
  'Spinach Corn Sandwich': r(['Bread Slices', 2, 'piece'], ['Palak', 0.5, 'bunch'], ['Baby Corn', 40, 'g'], ['Cheese', 20, 'g'], ['Butter', 10, 'g']),
  'Chicken Tikka Sandwich': r(['Bread Slices', 2, 'piece'], ['Chicken Boneless', 100, 'g'], ['Onion', 20, 'g'], ['Tandoori Masala', 2, 'g'], ['Butter', 10, 'g']),
  'Cheesy Chicken Sandwich': r(['Bread Slices', 2, 'piece'], ['Chicken Boneless', 100, 'g'], ['Cheese', 30, 'g'], ['Mayonnaise', 15, 'g'], ['Butter', 10, 'g']),
  'Chicken Grilled Sandwich': r(['Bread Slices', 2, 'piece'], ['Chicken Boneless', 100, 'g'], ['Onion', 20, 'g'], ['Black Pepper', 1, 'g'], ['Butter', 10, 'g']),

  // Wrap
  'Classic Veg Wrap': r(['Tortilla Wrap', 1, 'piece'], ['Onion', 30, 'g'], ['Capsicum', 30, 'g'], ['Cabbage', 30, 'g'], ['Mayonnaise', 15, 'g']),
  'Mushroom Paneer Wrap': r(['Tortilla Wrap', 1, 'piece'], ['Mushroom', 50, 'g'], ['Paneer', 60, 'g'], ['Onion', 20, 'g'], ['Mayonnaise', 15, 'g']),
  'Paneer Tikka Wrap': r(['Tortilla Wrap', 1, 'piece'], ['Paneer', 80, 'g'], ['Onion', 30, 'g'], ['Tandoori Masala', 2, 'g'], ['Mayonnaise', 15, 'g']),
  'Egg Wrap': r(['Tortilla Wrap', 1, 'piece'], ['Egg', 2, 'piece'], ['Onion', 30, 'g'], ['Capsicum', 20, 'g'], ['Mayonnaise', 10, 'g']),
  'Classic Chicken Wrap': r(['Tortilla Wrap', 1, 'piece'], ['Chicken Boneless', 100, 'g'], ['Onion', 30, 'g'], ['Cabbage', 30, 'g'], ['Mayonnaise', 15, 'g']),
  'Chicken Tikka Wrap': r(['Tortilla Wrap', 1, 'piece'], ['Chicken Boneless', 100, 'g'], ['Tandoori Masala', 2, 'g'], ['Onion', 30, 'g'], ['Mayonnaise', 15, 'g']),

  // Pasta
  'Alfredo Pasta': r(['Pasta', 120, 'g'], ['Cream', 50, 'ml'], ['Cheese', 30, 'g'], ['Butter', 15, 'g'], ['Black Pepper', 1, 'g']),
  'Say Cheesy Pasta': r(['Pasta', 120, 'g'], ['Cheese', 50, 'g'], ['Mozzarella', 30, 'g'], ['Cream', 40, 'ml'], ['Butter', 15, 'g']),
  'Arrabbiata Pasta': r(['Pasta', 120, 'g'], ['Tomato', 100, 'g'], ['Garlic', 10, 'g'], ['Red Chilli Powder', 2, 'g'], ['Refined Oil', 15, 'ml']),
  'Pink Sauce Pasta': r(['Pasta', 120, 'g'], ['Cream', 50, 'ml'], ['Tomato', 80, 'g'], ['Cheese', 20, 'g'], ['Butter', 15, 'g']),
  'Crispy Fried Chicken Wings': r(['Chicken Wings', 250, 'g'], ['Maida', 50, 'g'], ['Refined Oil', 80, 'ml'], ['Red Chilli Powder', 3, 'g']),
  'Crispy Fried Chicken Fingers': r(['Chicken Boneless', 150, 'g'], ['Maida', 60, 'g'], ['Refined Oil', 80, 'ml'], ['Black Pepper', 2, 'g']),
  'Conti Platter': r(['Pasta', 100, 'g'], ['Chicken Boneless', 100, 'g'], ['Cheese', 30, 'g'], ['Butter', 15, 'g'], ['Refined Oil', 20, 'ml']),

  // Pan Asian
  'Thupka': r(['Hakka Noodles', 100, 'g'], ['Chicken Boneless', 80, 'g'], ['Cabbage', 30, 'g'], ['Soy Sauce', 10, 'ml'], ['Garlic', 5, 'g']),
  'Jhol Momo': r(['Momo Wrapper', 8, 'piece'], ['Chicken Boneless', 80, 'g'], ['Onion', 20, 'g'], ['Tomato', 30, 'g'], ['Red Chilli Powder', 2, 'g']),
  'Chinese Chop Suey': r(['Hakka Noodles', 100, 'g'], ['Chicken Boneless', 80, 'g'], ['Capsicum', 30, 'g'], ['Soy Sauce', 15, 'ml'], ['Cornflour', 10, 'g']),
  'Oriental Fried Rice': r(['Basmati Rice', 150, 'g'], ['Chicken Boneless', 80, 'g'], ['Carrot', 30, 'g'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 15, 'ml']),
  'Chicken White Rice': r(['Basmati Rice', 150, 'g'], ['Chicken Boneless', 100, 'g'], ['Ginger', 5, 'g'], ['Garlic', 5, 'g'], ['Soy Sauce', 10, 'ml']),
  'Toban': r(['Hakka Noodles', 100, 'g'], ['Chicken Boneless', 80, 'g'], ['Red Chilli Powder', 2, 'g'], ['Soy Sauce', 10, 'ml'], ['Garlic', 5, 'g']),
  'Cheung Fun': r(['Hakka Noodles', 120, 'g'], ['Chicken Boneless', 80, 'g'], ['Soy Sauce', 15, 'ml'], ['Refined Oil', 15, 'ml']),
  'Kungpao Mushroom': r(['Mushroom', 150, 'g'], ['Peanut', 20, 'g'], ['Capsicum', 40, 'g'], ['Soy Sauce', 15, 'ml'], ['Refined Oil', 15, 'ml']),
  'Kungpao Chicken': r(['Chicken Boneless', 150, 'g'], ['Peanut', 20, 'g'], ['Capsicum', 40, 'g'], ['Soy Sauce', 15, 'ml'], ['Refined Oil', 15, 'ml']),
  'Chinese Curry': r(['Chicken Boneless', 120, 'g'], ['Onion', 50, 'g'], ['Tomato', 50, 'g'], ['Soy Sauce', 10, 'ml'], ['Cornflour', 10, 'g']),
  'Pumpkin Curry': r(['Pumpkin', 200, 'g'], ['Onion', 50, 'g'], ['Ginger', 5, 'g'], ['Garlic', 5, 'g'], ['Refined Oil', 15, 'ml']),
  'Chinese Mushroom Curry': r(['Mushroom', 180, 'g'], ['Onion', 50, 'g'], ['Cornflour', 10, 'g'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 15, 'ml']),
  'Mushroom Pumpkin Curry': r(['Mushroom', 100, 'g'], ['Pumpkin', 100, 'g'], ['Onion', 50, 'g'], ['Refined Oil', 15, 'ml']),
  'Veg Singapore Noodle': r(['Hakka Noodles', 120, 'g'], ['Cabbage', 40, 'g'], ['Capsicum', 30, 'g'], ['Soy Sauce', 15, 'ml'], ['Refined Oil', 15, 'ml']),
  'Chicken Singapore Noodle': r(['Hakka Noodles', 120, 'g'], ['Chicken Boneless', 80, 'g'], ['Capsicum', 30, 'g'], ['Soy Sauce', 15, 'ml'], ['Refined Oil', 15, 'ml']),
  'Keema Singapore Noodle': r(['Hakka Noodles', 120, 'g'], ['Mutton Keema', 80, 'g'], ['Capsicum', 30, 'g'], ['Soy Sauce', 15, 'ml'], ['Refined Oil', 15, 'ml']),
  'Kam Heong Mushroom': r(['Mushroom', 180, 'g'], ['Onion', 40, 'g'], ['Chilli Sauce', 10, 'ml'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 15, 'ml']),
  'Kam Heong Paneer': r(['Paneer', 150, 'g'], ['Onion', 40, 'g'], ['Chilli Sauce', 10, 'ml'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 15, 'ml']),
  'Kam Heong Chicken': r(['Chicken Boneless', 180, 'g'], ['Onion', 40, 'g'], ['Chilli Sauce', 10, 'ml'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 15, 'ml']),
  'Spicy Egg Plant Stir Fry': r(['Eggplant', 200, 'g'], ['Garlic', 10, 'g'], ['Red Chilli Powder', 3, 'g'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 15, 'ml']),
  'Chinese Stir Fry Beans': r(['French Beans', 180, 'g'], ['Garlic', 8, 'g'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 15, 'ml']),
  'Chinese Stir Fry Paneer': r(['Paneer', 150, 'g'], ['Capsicum', 40, 'g'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 15, 'ml']),
  'Chinese Stir Fry Chicken': r(['Chicken Boneless', 180, 'g'], ['Capsicum', 40, 'g'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 15, 'ml']),
  'Mushroom In Black Sauce': r(['Mushroom', 180, 'g'], ['Black Bean Sauce', 15, 'ml'], ['Onion', 40, 'g'], ['Refined Oil', 15, 'ml']),
  'Paneer In Black Sauce': r(['Paneer', 150, 'g'], ['Black Bean Sauce', 15, 'ml'], ['Onion', 40, 'g'], ['Refined Oil', 15, 'ml']),
  'Chicken In Black Sauce': r(['Chicken Boneless', 180, 'g'], ['Black Bean Sauce', 15, 'ml'], ['Onion', 40, 'g'], ['Refined Oil', 15, 'ml']),
  'Chinese Chilly Garlic Mushroom': r(['Mushroom', 180, 'g'], ['Garlic', 15, 'g'], ['Chilli Sauce', 15, 'ml'], ['Soy Sauce', 10, 'ml']),
  'Toy': r(['Chicken Boneless', 200, 'g'], ['Hakka Noodles', 150, 'g'], ['Capsicum', 40, 'g'], ['Soy Sauce', 20, 'ml'], ['Refined Oil', 20, 'ml']),

  // Chinese section
  'Honey Chilly Potato': r(['Potato', 200, 'g'], ['Garlic', 8, 'g'], ['Chilli Sauce', 15, 'ml'], ['Cornflour', 15, 'g'], ['Refined Oil', 30, 'ml']),
  'Gobi Manchurian': r(['Cauliflower', 200, 'g'], ['Cornflour', 20, 'g'], ['Soy Sauce', 15, 'ml'], ['Chilli Sauce', 10, 'ml'], ['Refined Oil', 30, 'ml']),
  'Veg Manchurian': r(['Cabbage', 100, 'g'], ['Carrot', 50, 'g'], ['Cornflour', 20, 'g'], ['Soy Sauce', 15, 'ml'], ['Refined Oil', 30, 'ml']),
  'Chicken Manchurian': r(['Chicken Boneless', 180, 'g'], ['Cornflour', 20, 'g'], ['Soy Sauce', 15, 'ml'], ['Chilli Sauce', 10, 'ml'], ['Refined Oil', 30, 'ml']),
  'Mutton Manchurian': r(['Mutton', 180, 'g'], ['Cornflour', 20, 'g'], ['Soy Sauce', 15, 'ml'], ['Chilli Sauce', 10, 'ml'], ['Refined Oil', 30, 'ml']),
  'Veg 65': r(['Cauliflower', 150, 'g'], ['Maida', 30, 'g'], ['Red Chilli Powder', 3, 'g'], ['Curry Leaves', 0.1, 'bunch'], ['Refined Oil', 40, 'ml']),
  'Chicken 65': r(['Chicken Boneless', 180, 'g'], ['Maida', 30, 'g'], ['Red Chilli Powder', 3, 'g'], ['Curry Leaves', 0.1, 'bunch'], ['Refined Oil', 40, 'ml']),
  'Paneer Chilly Fry': r(['Paneer', 180, 'g'], ['Capsicum', 40, 'g'], ['Onion', 40, 'g'], ['Chilli Sauce', 15, 'ml'], ['Soy Sauce', 10, 'ml']),
  'Mushroom Chilly Fry': r(['Mushroom', 180, 'g'], ['Capsicum', 40, 'g'], ['Onion', 40, 'g'], ['Chilli Sauce', 15, 'ml'], ['Soy Sauce', 10, 'ml']),
  'Fried Rice': r(['Basmati Rice', 150, 'g'], ['Cabbage', 30, 'g'], ['Carrot', 30, 'g'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 15, 'ml']),
  'Egg Fried Rice': r(['Basmati Rice', 150, 'g'], ['Egg', 2, 'piece'], ['Cabbage', 30, 'g'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 15, 'ml']),
  'Schezwan Fried Rice': r(['Basmati Rice', 150, 'g'], ['Schezwan Sauce', 20, 'ml'], ['Capsicum', 30, 'g'], ['Carrot', 20, 'g'], ['Refined Oil', 15, 'ml']),
  'Triple Chicken Schezwan Fried Rice': r(['Basmati Rice', 150, 'g'], ['Chicken Boneless', 150, 'g'], ['Schezwan Sauce', 25, 'ml'], ['Egg', 1, 'piece'], ['Refined Oil', 20, 'ml']),
  'Hakka Noodles': r(['Hakka Noodles', 150, 'g'], ['Cabbage', 40, 'g'], ['Carrot', 30, 'g'], ['Soy Sauce', 15, 'ml'], ['Refined Oil', 15, 'ml']),
  'Delhi Wali Chowmein': r(['Hakka Noodles', 150, 'g'], ['Chicken Boneless', 80, 'g'], ['Onion', 30, 'g'], ['Tomato Ketchup', 15, 'g'], ['Refined Oil', 15, 'ml']),
  'Schezwan Noodles': r(['Hakka Noodles', 150, 'g'], ['Schezwan Sauce', 20, 'ml'], ['Capsicum', 30, 'g'], ['Refined Oil', 15, 'ml']),
  'Egg Noodles': r(['Hakka Noodles', 150, 'g'], ['Egg', 2, 'piece'], ['Cabbage', 30, 'g'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 15, 'ml']),
  'Chilly Garlic Noodle': r(['Hakka Noodles', 150, 'g'], ['Garlic', 15, 'g'], ['Chilli Sauce', 15, 'ml'], ['Refined Oil', 15, 'ml']),
  'Spring Roll': r(['Maida', 80, 'g'], ['Cabbage', 60, 'g'], ['Carrot', 40, 'g'], ['Soy Sauce', 10, 'ml'], ['Refined Oil', 40, 'ml']),
  'Crispy Chicken': r(['Chicken Boneless', 180, 'g'], ['Maida', 40, 'g'], ['Cornflour', 20, 'g'], ['Refined Oil', 50, 'ml']),
  'Chilly Chicken': r(['Chicken Boneless', 180, 'g'], ['Capsicum', 40, 'g'], ['Onion', 40, 'g'], ['Chilli Sauce', 15, 'ml'], ['Soy Sauce', 10, 'ml']),
  'Chicken Lollypop': r(['Chicken Drumstick', 250, 'g'], ['Maida', 30, 'g'], ['Red Chilli Powder', 3, 'g'], ['Refined Oil', 50, 'ml']),
  'Chicken Wings': r(['Chicken Wings', 250, 'g'], ['Red Chilli Powder', 3, 'g'], ['Soy Sauce', 15, 'ml'], ['Refined Oil', 30, 'ml']),
  'BBQ Chicken Wings': r(['Chicken Wings', 250, 'g'], ['Tomato Ketchup', 30, 'g'], ['Chilli Sauce', 15, 'ml'], ['Soy Sauce', 10, 'ml']),
  'Pepper Chicken': r(['Chicken Boneless', 200, 'g'], ['Black Pepper', 5, 'g'], ['Capsicum', 40, 'g'], ['Refined Oil', 20, 'ml']),
  'Mutton In Chilly Plum Sauce': r(['Mutton', 200, 'g'], ['Chilli Sauce', 20, 'ml'], ['Tomato Ketchup', 20, 'g'], ['Refined Oil', 20, 'ml']),
  'Chilly Garlic Mutton': r(['Mutton', 200, 'g'], ['Garlic', 20, 'g'], ['Chilli Sauce', 20, 'ml'], ['Refined Oil', 20, 'ml']),
  'Chinese Platter': r(['Chicken Boneless', 150, 'g'], ['Hakka Noodles', 100, 'g'], ['Cauliflower', 80, 'g'], ['Soy Sauce', 20, 'ml'], ['Refined Oil', 30, 'ml']),
  'Sizzler': r(['Chicken Boneless', 150, 'g'], ['Basmati Rice', 100, 'g'], ['Capsicum', 40, 'g'], ['Refined Oil', 25, 'ml'], ['Butter', 15, 'g']),

  // Kids Special
  'French Fries': r(['Potato', 200, 'g'], ['Refined Oil', 50, 'ml'], ['Salt', 2, 'g']),
  'Dal Khichdi': r(['Basmati Rice', 100, 'g'], ['Moong Dal', 50, 'g'], ['Ghee', 15, 'ml'], ['Turmeric Powder', 1, 'g'], ['Salt', 2, 'g']),
  'Curd Rice': r(['Basmati Rice', 150, 'g'], ['Curd', 150, 'g'], ['Mustard Seeds', 1, 'g'], ['Curry Leaves', 0.1, 'bunch']),
  'Plain Maggi': r(['Maggi Noodles', 1, 'pack'], ['Refined Oil', 5, 'ml']),
  'Cheese Maggi': r(['Maggi Noodles', 1, 'pack'], ['Cheese', 30, 'g'], ['Butter', 10, 'g']),
  'Special Kids Lollypop': r(['Chicken Drumstick', 200, 'g'], ['Maida', 25, 'g'], ['Tomato Ketchup', 15, 'g'], ['Refined Oil', 40, 'ml']),
  'Chicken Popcorn': r(['Chicken Boneless', 150, 'g'], ['Maida', 40, 'g'], ['Refined Oil', 60, 'ml'], ['Salt', 2, 'g']),
  'Cheesy Nachos With Salsa': r(['Maida', 80, 'g'], ['Cheese', 40, 'g'], ['Tomato', 50, 'g'], ['Onion', 20, 'g']),
  'Vanilla Chocolate Waffle': r(['Waffle Mix', 100, 'g'], ['Milk', 0.1, 'litre'], ['Chocolate Syrup', 15, 'ml'], ['Vanilla Ice Cream', 0.05, 'litre']),
  'Nutella Chocolate Waffle': r(['Waffle Mix', 100, 'g'], ['Milk', 0.1, 'litre'], ['Nutella', 30, 'g'], ['Vanilla Ice Cream', 0.05, 'litre']),

  // Soups
  'Clear Soup': r(['Cabbage', 50, 'g'], ['Carrot', 30, 'g'], ['Black Pepper', 1, 'g'], ['Salt', 2, 'g']),
  'Hot & Sour Soup': r(['Cabbage', 50, 'g'], ['Vinegar', 10, 'ml'], ['Red Chilli Powder', 2, 'g'], ['Cornflour', 10, 'g']),
  'Manchow Soup': r(['Cabbage', 40, 'g'], ['Hakka Noodles', 30, 'g'], ['Soy Sauce', 10, 'ml'], ['Cornflour', 10, 'g']),
  'Cream Of Tomato Soup': r(['Tomato', 200, 'g'], ['Cream', 30, 'ml'], ['Butter', 10, 'g'], ['Salt', 2, 'g']),
  'Lemon Coriander Soup': r(['Lemon', 1, 'piece'], ['Coriander Leaves', 0.3, 'bunch'], ['Cornflour', 10, 'g'], ['Salt', 2, 'g']),
  'Noodle Soup': r(['Hakka Noodles', 50, 'g'], ['Cabbage', 30, 'g'], ['Soy Sauce', 10, 'ml'], ['Salt', 2, 'g']),
  'Sweet Corn Soup': r(['Baby Corn', 80, 'g'], ['Cornflour', 10, 'g'], ['Butter', 10, 'g'], ['Black Pepper', 1, 'g']),

  // Chaap
  'Tandoori Chaap': r(['Soya Chaap', 200, 'g'], ['Curd', 30, 'g'], ['Tandoori Masala', 3, 'g'], ['Refined Oil', 10, 'ml']),
  'Hariyali Chaap': r(['Soya Chaap', 200, 'g'], ['Coriander Leaves', 0.5, 'bunch'], ['Mint Leaves', 0.3, 'bunch'], ['Curd', 30, 'g']),
  'Lehsuni Chaap': r(['Soya Chaap', 200, 'g'], ['Garlic', 20, 'g'], ['Curd', 30, 'g'], ['Refined Oil', 10, 'ml']),
  'Afghani Chaap': r(['Soya Chaap', 200, 'g'], ['Cashew', 20, 'g'], ['Cream', 20, 'ml'], ['Black Pepper', 1, 'g']),
  'Chaap Platter': r(['Soya Chaap', 500, 'g'], ['Curd', 60, 'g'], ['Tandoori Masala', 5, 'g'], ['Refined Oil', 20, 'ml']),
  'Masala Chaap Gravy': r(['Soya Chaap', 200, 'g'], ['Onion', 80, 'g'], ['Tomato', 80, 'g'], ['Garam Masala', 2, 'g'], ['Refined Oil', 20, 'ml']),
  'Shahi Chaap Gravy': r(['Soya Chaap', 200, 'g'], ['Cashew', 20, 'g'], ['Cream', 30, 'ml'], ['Onion', 60, 'g'], ['Garam Masala', 2, 'g']),
  'Kadai Chaap Gravy': r(['Soya Chaap', 200, 'g'], ['Capsicum', 40, 'g'], ['Onion', 60, 'g'], ['Tomato', 60, 'g'], ['Garam Masala', 2, 'g']),
  'Keema Muttor Chaap': r(['Soya Chaap', 180, 'g'], ['Green Peas', 60, 'g'], ['Onion', 60, 'g'], ['Garam Masala', 2, 'g'], ['Refined Oil', 20, 'ml']),

  // Momos
  'Steam Momos': r(['Momo Wrapper', 8, 'piece'], ['Chicken Boneless', 80, 'g'], ['Cabbage', 30, 'g'], ['Onion', 20, 'g'], ['Ginger', 3, 'g']),
  'Fried Momos': r(['Momo Wrapper', 8, 'piece'], ['Chicken Boneless', 80, 'g'], ['Cabbage', 30, 'g'], ['Refined Oil', 30, 'ml']),
  'Schezwan Momos': r(['Momo Wrapper', 8, 'piece'], ['Chicken Boneless', 80, 'g'], ['Schezwan Sauce', 15, 'ml'], ['Cabbage', 30, 'g']),
  'Tandoori Momos': r(['Momo Wrapper', 8, 'piece'], ['Chicken Boneless', 80, 'g'], ['Curd', 20, 'g'], ['Tandoori Masala', 2, 'g']),
  'Afghani Momos': r(['Momo Wrapper', 8, 'piece'], ['Chicken Boneless', 80, 'g'], ['Cream', 20, 'ml'], ['Cashew', 10, 'g']),
  'Momos Platter': r(['Momo Wrapper', 20, 'piece'], ['Chicken Boneless', 200, 'g'], ['Cabbage', 60, 'g'], ['Onion', 40, 'g']),

  // Veg Starters (Tandoor)
  'Tandoori Aaloo': r(['Potato', 200, 'g'], ['Curd', 30, 'g'], ['Tandoori Masala', 3, 'g'], ['Refined Oil', 10, 'ml']),
  'Dahi Ke Kabab': r(['Curd', 150, 'g'], ['Besan', 30, 'g'], ['Cashew', 10, 'g'], ['Refined Oil', 15, 'ml']),
  'Hara Bhara Kabab': r(['Palak', 0.5, 'bunch'], ['Green Peas', 60, 'g'], ['Potato', 80, 'g'], ['Besan', 20, 'g'], ['Refined Oil', 15, 'ml']),
  'Veg Seekh Kabab': r(['Potato', 100, 'g'], ['Paneer', 60, 'g'], ['Green Peas', 30, 'g'], ['Besan', 15, 'g'], ['Garam Masala', 2, 'g']),
  'Veg Seesmi Seekh Kabab': r(['Paneer', 120, 'g'], ['Potato', 80, 'g'], ['Cashew', 20, 'g'], ['Cream', 20, 'ml'], ['Garam Masala', 2, 'g']),
  'Tandoori Mushroom': r(['Mushroom', 200, 'g'], ['Curd', 30, 'g'], ['Tandoori Masala', 3, 'g'], ['Refined Oil', 10, 'ml']),
  'Pahari Mushroom': r(['Mushroom', 200, 'g'], ['Coriander Leaves', 0.3, 'bunch'], ['Mint Leaves', 0.2, 'bunch'], ['Curd', 30, 'g']),
  'Tandoori Gobi': r(['Cauliflower', 200, 'g'], ['Curd', 30, 'g'], ['Tandoori Masala', 3, 'g'], ['Refined Oil', 10, 'ml']),
  'Paneer Achari Tikka': r(['Paneer', 200, 'g'], ['Curd', 30, 'g'], ['Mustard Seeds', 2, 'g'], ['Tandoori Masala', 2, 'g']),
  'Paneer Afghani Tikka': r(['Paneer', 200, 'g'], ['Cream', 20, 'ml'], ['Cashew', 15, 'g'], ['Black Pepper', 1, 'g']),
  'Paneer Tandoori Tikka': r(['Paneer', 200, 'g'], ['Curd', 30, 'g'], ['Tandoori Masala', 3, 'g'], ['Refined Oil', 10, 'ml']),
  'Paneer Reshmi Tikka': r(['Paneer', 200, 'g'], ['Cream', 25, 'ml'], ['Cashew', 15, 'g'], ['Curd', 20, 'g']),
  'Paneer Lajawaab': r(['Paneer', 200, 'g'], ['Cream', 25, 'ml'], ['Cashew', 15, 'g'], ['Garam Masala', 2, 'g']),
  'Paneer Jafrani Tikka': r(['Paneer', 250, 'g'], ['Cream', 30, 'ml'], ['Cashew', 20, 'g'], ['Curd', 20, 'g']),
  'Tandoori Pineapple': r(['Pineapple', 0.5, 'piece'], ['Curd', 20, 'g'], ['Tandoori Masala', 2, 'g'], ['Refined Oil', 5, 'ml']),
  'Veg Tandoori Platter': r(['Paneer', 150, 'g'], ['Mushroom', 100, 'g'], ['Cauliflower', 100, 'g'], ['Curd', 50, 'g'], ['Tandoori Masala', 5, 'g']),

  // Non Veg Starters
  'Tangdi Kabab': r(['Chicken Drumstick', 300, 'g'], ['Curd', 40, 'g'], ['Tandoori Masala', 3, 'g'], ['Refined Oil', 10, 'ml']),
  'Anda Chaat': r(['Egg', 3, 'piece'], ['Onion', 40, 'g'], ['Tomato', 40, 'g'], ['Chaat Masala', 2, 'g']),
  'Tandoori Chicken': r(['Chicken With Bone', 400, 'g'], ['Curd', 50, 'g'], ['Tandoori Masala', 5, 'g'], ['Refined Oil', 15, 'ml']),
  'Afghani Chicken': r(['Chicken With Bone', 400, 'g'], ['Cream', 30, 'ml'], ['Cashew', 20, 'g'], ['Black Pepper', 2, 'g']),
  'Chicken Seekh Kabab': r(['Mutton Keema', 150, 'g'], ['Onion', 40, 'g'], ['Coriander Leaves', 0.2, 'bunch'], ['Garam Masala', 2, 'g']),
  'Chicken Galafi': r(['Chicken Boneless', 200, 'g'], ['Curd', 30, 'g'], ['Cashew', 15, 'g'], ['Tandoori Masala', 2, 'g']),
  'Chicken Tikka': r(['Chicken Boneless', 250, 'g'], ['Curd', 40, 'g'], ['Tandoori Masala', 4, 'g'], ['Refined Oil', 10, 'ml']),
  'Hariyali Chicken Tikka': r(['Chicken Boneless', 250, 'g'], ['Coriander Leaves', 0.5, 'bunch'], ['Mint Leaves', 0.3, 'bunch'], ['Curd', 30, 'g']),
  'Achari Chicken Tikka': r(['Chicken Boneless', 250, 'g'], ['Mustard Seeds', 3, 'g'], ['Curd', 30, 'g'], ['Mustard Oil', 10, 'ml']),
  'Lehsuni Chicken Tikka': r(['Chicken Boneless', 250, 'g'], ['Garlic', 20, 'g'], ['Curd', 30, 'g'], ['Tandoori Masala', 3, 'g']),
  'Reshmi Tikka': r(['Chicken Boneless', 250, 'g'], ['Cream', 30, 'ml'], ['Cashew', 15, 'g'], ['Curd', 20, 'g']),
  'Tandoori Lollipop': r(['Chicken Drumstick', 250, 'g'], ['Curd', 30, 'g'], ['Tandoori Masala', 3, 'g'], ['Refined Oil', 10, 'ml']),
  'Chicken Malai Tikka': r(['Chicken Boneless', 250, 'g'], ['Cream', 30, 'ml'], ['Cheese', 15, 'g'], ['Black Pepper', 1, 'g']),
  'Cheesy Chicken Tikka': r(['Chicken Boneless', 250, 'g'], ['Cheese', 40, 'g'], ['Cream', 25, 'ml'], ['Tandoori Masala', 2, 'g']),
  'Mutton Sukka': r(['Mutton', 300, 'g'], ['Onion', 80, 'g'], ['Coriander Powder', 3, 'g'], ['Garam Masala', 3, 'g'], ['Refined Oil', 20, 'ml']),
  'Chicken Seesmi Seekh Kabab': r(['Chicken Boneless', 300, 'g'], ['Cashew', 20, 'g'], ['Cream', 30, 'ml'], ['Onion', 40, 'g'], ['Garam Masala', 2, 'g']),
  'Tandoori Non Veg Platter': r(['Chicken With Bone', 300, 'g'], ['Mutton', 150, 'g'], ['Curd', 50, 'g'], ['Tandoori Masala', 6, 'g']),

  // Veg Main Course
  'Dal Fry': r(['Toor Dal', 120, 'g'], ['Onion', 30, 'g'], ['Tomato', 30, 'g'], ['Refined Oil', 15, 'ml'], ['Cumin Powder', 2, 'g']),
  'Dal Tadka': r(['Toor Dal', 120, 'g'], ['Garlic', 8, 'g'], ['Ghee', 10, 'ml'], ['Red Chilli Powder', 2, 'g']),
  'Dal Makhni': r(['Urad Dal', 100, 'g'], ['Rajma', 20, 'g'], ['Butter', 20, 'g'], ['Cream', 25, 'ml'], ['Tomato', 50, 'g']),
  'Pindi Chole': r(['Chole', 200, 'g'], ['Onion', 60, 'g'], ['Tomato', 60, 'g'], ['Garam Masala', 3, 'g'], ['Refined Oil', 20, 'ml']),
  'Rajma': r(['Rajma', 180, 'g'], ['Onion', 60, 'g'], ['Tomato', 60, 'g'], ['Ginger', 5, 'g'], ['Garlic', 5, 'g']),
  'Kadi Pakora': r(['Besan', 80, 'g'], ['Curd', 150, 'g'], ['Onion', 40, 'g'], ['Turmeric Powder', 1, 'g'], ['Refined Oil', 20, 'ml']),
  'Paneer Bhurji': r(['Paneer', 200, 'g'], ['Onion', 50, 'g'], ['Tomato', 50, 'g'], ['Capsicum', 30, 'g'], ['Garam Masala', 2, 'g']),
  'Muttor Paneer': r(['Paneer', 150, 'g'], ['Green Peas', 80, 'g'], ['Onion', 50, 'g'], ['Tomato', 50, 'g'], ['Garam Masala', 2, 'g']),
  'Shahi Paneer': r(['Paneer', 180, 'g'], ['Cashew', 20, 'g'], ['Cream', 30, 'ml'], ['Onion', 50, 'g'], ['Garam Masala', 2, 'g']),
  'Kadai Paneer': r(['Paneer', 180, 'g'], ['Capsicum', 50, 'g'], ['Onion', 60, 'g'], ['Tomato', 60, 'g'], ['Coriander Powder', 2, 'g']),
  'Paneer Butter Masala': r(['Paneer', 180, 'g'], ['Butter', 20, 'g'], ['Cream', 30, 'ml'], ['Tomato', 80, 'g'], ['Kasuri Methi', 1, 'g']),
  'Paneer Tikka Masala': r(['Paneer', 180, 'g'], ['Curd', 20, 'g'], ['Onion', 50, 'g'], ['Tomato', 60, 'g'], ['Tandoori Masala', 2, 'g']),
  'Paneer Lababdaar': r(['Paneer', 180, 'g'], ['Cream', 30, 'ml'], ['Tomato', 80, 'g'], ['Butter', 15, 'g'], ['Kasuri Methi', 1, 'g']),
  'Paneer Khurchan': r(['Paneer', 180, 'g'], ['Capsicum', 40, 'g'], ['Onion', 50, 'g'], ['Tomato', 50, 'g'], ['Garam Masala', 2, 'g']),
  'Palak Paneer': r(['Paneer', 150, 'g'], ['Palak', 1.5, 'bunch'], ['Onion', 30, 'g'], ['Garlic', 5, 'g'], ['Cream', 15, 'ml']),
  'Paneer Methi Malai': r(['Paneer', 180, 'g'], ['Methi Leaves', 0.5, 'bunch'], ['Cream', 30, 'ml'], ['Cashew', 15, 'g']),
  'Paneer Kali Mirch': r(['Paneer', 180, 'g'], ['Black Pepper', 3, 'g'], ['Cream', 30, 'ml'], ['Cashew', 15, 'g']),
  'Paneer Hyderabadi': r(['Paneer', 180, 'g'], ['Onion', 60, 'g'], ['Coriander Leaves', 0.3, 'bunch'], ['Red Chilli Powder', 3, 'g']),
  'Paneer Jafrani': r(['Paneer', 220, 'g'], ['Cashew', 25, 'g'], ['Cream', 40, 'ml'], ['Onion', 40, 'g']),
  'Paneer Lahori': r(['Paneer', 220, 'g'], ['Cream', 40, 'ml'], ['Cashew', 25, 'g'], ['Onion', 40, 'g'], ['Garam Masala', 2, 'g']),
  'Kadai Mushroom': r(['Mushroom', 200, 'g'], ['Capsicum', 50, 'g'], ['Onion', 60, 'g'], ['Tomato', 60, 'g']),
  'Muttor Mushroom': r(['Mushroom', 150, 'g'], ['Green Peas', 80, 'g'], ['Onion', 50, 'g'], ['Tomato', 50, 'g']),
  'Mushroom Masala': r(['Mushroom', 200, 'g'], ['Onion', 50, 'g'], ['Tomato', 50, 'g'], ['Garam Masala', 2, 'g']),
  'Navratna Korma': r(['Paneer', 60, 'g'], ['Mushroom', 50, 'g'], ['Carrot', 40, 'g'], ['Green Peas', 40, 'g'], ['Cream', 30, 'ml'], ['Cashew', 15, 'g']),
  'Mix Veg': r(['Cauliflower', 60, 'g'], ['Carrot', 50, 'g'], ['Green Peas', 40, 'g'], ['Potato', 60, 'g'], ['Refined Oil', 15, 'ml']),
  'Veg Kofta': r(['Potato', 120, 'g'], ['Paneer', 60, 'g'], ['Onion', 50, 'g'], ['Tomato', 60, 'g'], ['Cream', 15, 'ml']),
  'Malai Kofta': r(['Paneer', 100, 'g'], ['Potato', 80, 'g'], ['Cream', 30, 'ml'], ['Cashew', 15, 'g'], ['Tomato', 50, 'g']),
  'Aloo Jeera': r(['Potato', 250, 'g'], ['Cumin Powder', 3, 'g'], ['Refined Oil', 15, 'ml'], ['Salt', 2, 'g']),
  'Aloo Muttor': r(['Potato', 150, 'g'], ['Green Peas', 100, 'g'], ['Onion', 40, 'g'], ['Tomato', 40, 'g']),
  'Bhindi Masala': r(['Bhindi', 250, 'g'], ['Onion', 50, 'g'], ['Tomato', 40, 'g'], ['Refined Oil', 20, 'ml']),
  'Gobi Aloo': r(['Cauliflower', 150, 'g'], ['Potato', 100, 'g'], ['Onion', 40, 'g'], ['Turmeric Powder', 1, 'g']),
  'Veg Kohlapuri': r(['Cauliflower', 60, 'g'], ['Carrot', 50, 'g'], ['Green Peas', 40, 'g'], ['Red Chilli Powder', 3, 'g'], ['Coriander Powder', 2, 'g']),
  'Dum Aloo Punjabi': r(['Potato', 250, 'g'], ['Curd', 40, 'g'], ['Onion', 50, 'g'], ['Tomato', 50, 'g'], ['Cream', 15, 'ml']),
  'Muttor Methi Malai': r(['Green Peas', 150, 'g'], ['Methi Leaves', 0.5, 'bunch'], ['Cream', 25, 'ml'], ['Cashew', 10, 'g']),
  'Lehsuni Palak': r(['Palak', 2, 'bunch'], ['Garlic', 20, 'g'], ['Cream', 20, 'ml'], ['Refined Oil', 15, 'ml']),

  // Non Veg Main Course
  'Egg Bhurji': r(['Egg', 3, 'piece'], ['Onion', 60, 'g'], ['Tomato', 50, 'g'], ['Garam Masala', 2, 'g']),
  'Egg Curry': r(['Egg', 3, 'piece'], ['Onion', 60, 'g'], ['Tomato', 70, 'g'], ['Garam Masala', 2, 'g'], ['Refined Oil', 15, 'ml']),
  'Chicken Tikka Masala': r(['Chicken Boneless', 220, 'g'], ['Onion', 60, 'g'], ['Tomato', 70, 'g'], ['Curd', 20, 'g'], ['Tandoori Masala', 2, 'g']),
  'Chicken Tawa Masala': r(['Chicken Boneless', 220, 'g'], ['Capsicum', 50, 'g'], ['Onion', 60, 'g'], ['Tomato', 50, 'g'], ['Garam Masala', 2, 'g']),
  'Kadai Chicken': r(['Chicken With Bone', 250, 'g'], ['Capsicum', 50, 'g'], ['Onion', 60, 'g'], ['Tomato', 60, 'g'], ['Coriander Powder', 3, 'g']),
  'Chicken Masala': r(['Chicken With Bone', 250, 'g'], ['Onion', 80, 'g'], ['Tomato', 80, 'g'], ['Garam Masala', 3, 'g']),
  'Chicken Korma': r(['Chicken Boneless', 220, 'g'], ['Cashew', 20, 'g'], ['Cream', 30, 'ml'], ['Onion', 60, 'g']),
  'Butter Chicken': r(['Chicken Boneless', 250, 'g'], ['Butter', 25, 'g'], ['Cream', 40, 'ml'], ['Tomato', 100, 'g'], ['Kasuri Methi', 1, 'g']),
  'Chicken Kali Mirch': r(['Chicken Boneless', 220, 'g'], ['Black Pepper', 3, 'g'], ['Cream', 30, 'ml'], ['Onion', 50, 'g']),
  'Chicken Chatpata': r(['Chicken Boneless', 220, 'g'], ['Onion', 80, 'g'], ['Red Chilli Powder', 3, 'g'], ['Chaat Masala', 2, 'g']),
  'Chicken Rara': r(['Chicken With Bone', 200, 'g'], ['Mutton Keema', 100, 'g'], ['Onion', 80, 'g'], ['Tomato', 80, 'g'], ['Garam Masala', 3, 'g']),
  'Chicken Angara': r(['Chicken With Bone', 300, 'g'], ['Onion', 80, 'g'], ['Red Chilli Powder', 5, 'g'], ['Tomato', 80, 'g']),
  'Shredded Chicken Masala': r(['Chicken Boneless', 220, 'g'], ['Onion', 80, 'g'], ['Capsicum', 50, 'g'], ['Garam Masala', 3, 'g']),
  'Desi Style Chicken': r(['Chicken With Bone', 350, 'g'], ['Onion', 100, 'g'], ['Tomato', 80, 'g'], ['Mustard Oil', 20, 'ml'], ['Garam Masala', 3, 'g']),
  'Reshmi Murg Lazeez': r(['Chicken Boneless', 220, 'g'], ['Cream', 30, 'ml'], ['Cashew', 15, 'g'], ['Onion', 50, 'g']),
  'Pahari Chicken': r(['Chicken With Bone', 250, 'g'], ['Coriander Leaves', 0.5, 'bunch'], ['Mint Leaves', 0.3, 'bunch'], ['Curd', 40, 'g']),
  'Chicken Do Pyaza': r(['Chicken With Bone', 250, 'g'], ['Onion', 150, 'g'], ['Tomato', 50, 'g'], ['Garam Masala', 2, 'g']),
  'Chicken Patiala': r(['Chicken With Bone', 250, 'g'], ['Egg', 1, 'piece'], ['Onion', 80, 'g'], ['Tomato', 60, 'g'], ['Garam Masala', 3, 'g']),
  'Chicken Changezi': r(['Chicken With Bone', 250, 'g'], ['Cashew', 20, 'g'], ['Onion', 80, 'g'], ['Cream', 25, 'ml']),
  'Chicken Sukha': r(['Chicken With Bone', 250, 'g'], ['Onion', 80, 'g'], ['Coriander Powder', 3, 'g'], ['Red Chilli Powder', 3, 'g']),
  'Chicken Kohlapuri': r(['Chicken With Bone', 250, 'g'], ['Red Chilli Powder', 5, 'g'], ['Onion', 80, 'g'], ['Coriander Powder', 3, 'g']),
  'Tangdi Masala': r(['Chicken Drumstick', 400, 'g'], ['Onion', 80, 'g'], ['Tomato', 80, 'g'], ['Garam Masala', 3, 'g']),
  'Matka Chicken Masala': r(['Chicken With Bone', 400, 'g'], ['Onion', 100, 'g'], ['Tomato', 80, 'g'], ['Garam Masala', 4, 'g'], ['Ghee', 15, 'ml']),
  'Mutton Keema Muttor': r(['Mutton Keema', 250, 'g'], ['Green Peas', 100, 'g'], ['Onion', 80, 'g'], ['Garam Masala', 3, 'g']),
  'Mutton Masala': r(['Mutton', 250, 'g'], ['Onion', 100, 'g'], ['Tomato', 80, 'g'], ['Garam Masala', 3, 'g']),
  'Mutton Rogan Josh': r(['Mutton', 250, 'g'], ['Curd', 40, 'g'], ['Onion', 100, 'g'], ['Red Chilli Powder', 4, 'g'], ['Whole Garam Masala', 3, 'g']),
  'Mutton Korma': r(['Mutton', 250, 'g'], ['Cashew', 20, 'g'], ['Cream', 30, 'ml'], ['Onion', 80, 'g']),
  'Mutton Sukha Main': r(['Mutton', 250, 'g'], ['Onion', 80, 'g'], ['Coriander Powder', 3, 'g'], ['Red Chilli Powder', 3, 'g']),
  'Mutton Do Pyaza': r(['Mutton', 300, 'g'], ['Onion', 200, 'g'], ['Tomato', 60, 'g'], ['Garam Masala', 3, 'g']),
  'Mutton Angara': r(['Mutton', 300, 'g'], ['Onion', 100, 'g'], ['Red Chilli Powder', 6, 'g'], ['Tomato', 80, 'g']),
  'Mutton Rara': r(['Mutton', 300, 'g'], ['Mutton Keema', 100, 'g'], ['Onion', 80, 'g'], ['Tomato', 80, 'g'], ['Garam Masala', 4, 'g']),

  // Biryani
  'Veg Biryani': r(['Basmati Rice', 200, 'g'], ['Cauliflower', 50, 'g'], ['Carrot', 50, 'g'], ['Onion', 80, 'g'], ['Curd', 40, 'g'], ['Whole Garam Masala', 3, 'g']),
  'Egg Biryani': r(['Basmati Rice', 200, 'g'], ['Egg', 2, 'piece'], ['Onion', 80, 'g'], ['Curd', 30, 'g'], ['Whole Garam Masala', 3, 'g']),
  'Chicken Biryani': r(['Basmati Rice', 200, 'g'], ['Chicken With Bone', 200, 'g'], ['Onion', 80, 'g'], ['Curd', 40, 'g'], ['Whole Garam Masala', 3, 'g']),
  'Mutton Biryani': r(['Basmati Rice', 200, 'g'], ['Mutton', 200, 'g'], ['Onion', 80, 'g'], ['Curd', 40, 'g'], ['Whole Garam Masala', 4, 'g']),
  'Paneer Tikka Biryani': r(['Basmati Rice', 200, 'g'], ['Paneer', 150, 'g'], ['Onion', 60, 'g'], ['Curd', 30, 'g'], ['Tandoori Masala', 2, 'g']),
  'Chaap Biryani': r(['Basmati Rice', 200, 'g'], ['Soya Chaap', 150, 'g'], ['Onion', 60, 'g'], ['Curd', 30, 'g'], ['Whole Garam Masala', 3, 'g']),
  'Mushroom Biryani': r(['Basmati Rice', 200, 'g'], ['Mushroom', 150, 'g'], ['Onion', 60, 'g'], ['Whole Garam Masala', 3, 'g']),
  'Chicken Tikka Biryani': r(['Basmati Rice', 200, 'g'], ['Chicken Boneless', 200, 'g'], ['Curd', 40, 'g'], ['Tandoori Masala', 3, 'g']),
  'Chicken Biryani-e-dilli': r(['Basmati Rice', 200, 'g'], ['Chicken With Bone', 200, 'g'], ['Onion', 100, 'g'], ['Curd', 40, 'g']),
  'Butter Chicken Biryani': r(['Basmati Rice', 200, 'g'], ['Chicken Boneless', 180, 'g'], ['Butter', 20, 'g'], ['Cream', 30, 'ml'], ['Tomato', 50, 'g']),

  // Thali (composed)
  'Veg Thali': r(['Atta', 80, 'g'], ['Basmati Rice', 120, 'g'], ['Paneer', 80, 'g'], ['Toor Dal', 60, 'g'], ['Curd', 50, 'g']),
  'Non Veg Thali': r(['Atta', 80, 'g'], ['Basmati Rice', 120, 'g'], ['Chicken With Bone', 150, 'g'], ['Toor Dal', 60, 'g'], ['Curd', 50, 'g']),
  'Veg Bahubali': r(['Atta', 150, 'g'], ['Basmati Rice', 200, 'g'], ['Paneer', 200, 'g'], ['Toor Dal', 100, 'g'], ['Urad Dal', 50, 'g'], ['Curd', 100, 'g']),
  'Non Veg Bahubali': r(['Atta', 150, 'g'], ['Basmati Rice', 200, 'g'], ['Chicken With Bone', 250, 'g'], ['Mutton', 100, 'g'], ['Toor Dal', 100, 'g']),
  'Wooden Thali Veg': r(['Atta', 200, 'g'], ['Basmati Rice', 250, 'g'], ['Paneer', 250, 'g'], ['Toor Dal', 100, 'g'], ['Curd', 120, 'g'], ['Ghee', 20, 'ml']),
  'Wooden Thali Non Veg': r(['Atta', 200, 'g'], ['Basmati Rice', 250, 'g'], ['Chicken With Bone', 300, 'g'], ['Mutton', 150, 'g'], ['Toor Dal', 100, 'g'], ['Ghee', 20, 'ml']),

  // Combo
  'Kadi Chawal': r(['Basmati Rice', 200, 'g'], ['Besan', 60, 'g'], ['Curd', 120, 'g'], ['Turmeric Powder', 1, 'g']),
  'Dal Chawal': r(['Basmati Rice', 200, 'g'], ['Toor Dal', 100, 'g'], ['Ghee', 10, 'ml'], ['Salt', 2, 'g']),
  'Chole Chawal': r(['Basmati Rice', 200, 'g'], ['Chole', 150, 'g'], ['Onion', 40, 'g'], ['Garam Masala', 2, 'g']),
  'Rajma Chawal': r(['Basmati Rice', 200, 'g'], ['Rajma', 150, 'g'], ['Onion', 50, 'g'], ['Tomato', 40, 'g']),

  // Roti And Rice
  'Tandoori Roti': r(['Atta', 70, 'g'], ['Salt', 1, 'g']),
  'Tawa Roti': r(['Atta', 70, 'g'], ['Refined Oil', 3, 'ml'], ['Salt', 1, 'g']),
  'Plain Naan': r(['Maida', 80, 'g'], ['Curd', 10, 'g'], ['Salt', 1, 'g']),
  'Roomali Roti': r(['Maida', 60, 'g'], ['Atta', 20, 'g'], ['Salt', 1, 'g']),
  'Cheese Naan': r(['Maida', 80, 'g'], ['Cheese', 30, 'g'], ['Butter', 5, 'g']),
  'Butter Naan': r(['Maida', 80, 'g'], ['Butter', 10, 'g'], ['Curd', 10, 'g']),
  'Garlic Naan': r(['Maida', 80, 'g'], ['Garlic', 5, 'g'], ['Coriander Leaves', 0.1, 'bunch']),
  'Cheese Garlic Butter Naan': r(['Maida', 80, 'g'], ['Cheese', 30, 'g'], ['Garlic', 5, 'g'], ['Butter', 10, 'g']),
  'Missi Roti': r(['Atta', 50, 'g'], ['Besan', 30, 'g'], ['Onion', 20, 'g'], ['Coriander Leaves', 0.1, 'bunch']),
  'Makke Ki Roti': r(['Atta', 80, 'g'], ['Salt', 1, 'g'], ['Refined Oil', 3, 'ml']),
  'Parantha': r(['Atta', 100, 'g'], ['Potato', 80, 'g'], ['Onion', 20, 'g'], ['Refined Oil', 10, 'ml']),
  'Laccha Parantha': r(['Maida', 80, 'g'], ['Atta', 20, 'g'], ['Ghee', 10, 'ml']),
  'Steam Rice': r(['Basmati Rice', 200, 'g'], ['Salt', 2, 'g']),
  'Jeera Rice': r(['Basmati Rice', 200, 'g'], ['Cumin Powder', 2, 'g'], ['Ghee', 10, 'ml']),
  'Peas Pulav': r(['Basmati Rice', 200, 'g'], ['Green Peas', 50, 'g'], ['Ghee', 10, 'ml'], ['Whole Garam Masala', 2, 'g']),

  // Raita & Salad
  'Plain Dahi': r(['Curd', 200, 'g']),
  'Mix Raita': r(['Curd', 200, 'g'], ['Onion', 20, 'g'], ['Tomato', 20, 'g'], ['Cumin Powder', 1, 'g']),
  'Boondi Raita': r(['Curd', 200, 'g'], ['Besan', 15, 'g'], ['Salt', 1, 'g'], ['Chaat Masala', 1, 'g']),
  'Cucumber Raita': r(['Curd', 200, 'g'], ['Cucumber', 80, 'g'], ['Salt', 1, 'g'], ['Cumin Powder', 1, 'g']),
  'Pineapple Raita': r(['Curd', 200, 'g'], ['Pineapple', 0.15, 'piece'], ['Sugar', 5, 'g']),
  'Green Salad': r(['Cucumber', 80, 'g'], ['Tomato', 60, 'g'], ['Onion', 40, 'g'], ['Lemon', 0.5, 'piece']),

  // Dessert
  'Ice Cream': r(['Vanilla Ice Cream', 0.15, 'litre']),
  'Gulab Jamun': r(['Milk', 0.1, 'litre'], ['Maida', 30, 'g'], ['Sugar', 50, 'g']),
  'Gulab Jamun & Ice Cream': r(['Milk', 0.1, 'litre'], ['Maida', 30, 'g'], ['Sugar', 50, 'g'], ['Vanilla Ice Cream', 0.1, 'litre']),
  'Gadbad Ice Cream': r(['Vanilla Ice Cream', 0.1, 'litre'], ['Strawberry Ice Cream', 0.05, 'litre'], ['Chocolate Ice Cream', 0.05, 'litre'], ['Cashew', 10, 'g']),
  'Jalebi (250 grm)': r(['Maida', 120, 'g'], ['Sugar', 150, 'g'], ['Refined Oil', 60, 'ml']),
  'Jalebi (500 grm)': r(['Maida', 240, 'g'], ['Sugar', 300, 'g'], ['Refined Oil', 120, 'ml']),
  'Jalebi (1kg)': r(['Maida', 480, 'g'], ['Sugar', 600, 'g'], ['Refined Oil', 240, 'ml']),
  'Gajar Ka Halwa': r(['Carrot', 200, 'g'], ['Milk', 0.15, 'litre'], ['Sugar', 40, 'g'], ['Ghee', 15, 'ml']),
  'Malpua': r(['Maida', 60, 'g'], ['Milk', 0.1, 'litre'], ['Sugar', 40, 'g'], ['Ghee', 10, 'ml']),

  // Paan
  'Kalkatta Sada Paan': r(['Paan Leaf', 1, 'piece']),
  'Kalkatta Meetha Paan': r(['Paan Leaf', 1, 'piece'], ['Paan Gulkand', 10, 'g'], ['Sugar', 5, 'g']),
  'Banarasi Sada Paan': r(['Paan Leaf', 1, 'piece']),
  'Banarasi Meetha Paan': r(['Paan Leaf', 1, 'piece'], ['Paan Gulkand', 10, 'g']),
  'Bombaiyaa Meetha Paan': r(['Paan Leaf', 1, 'piece'], ['Paan Gulkand', 15, 'g'], ['Sugar', 5, 'g']),
  'Herbal Paan': r(['Paan Leaf', 1, 'piece'], ['Mint Leaves', 0.1, 'bunch']),
  'Ice Paan': r(['Paan Leaf', 1, 'piece'], ['Paan Gulkand', 10, 'g']),
  'Chocolate Paan': r(['Paan Leaf', 1, 'piece'], ['Chocolate', 10, 'g'], ['Paan Gulkand', 10, 'g']),
  'Ice Cream Paan': r(['Paan Leaf', 1, 'piece'], ['Vanilla Ice Cream', 0.03, 'litre'], ['Paan Gulkand', 10, 'g']),
  'Smokey Paan': r(['Paan Leaf', 1, 'piece'], ['Paan Gulkand', 10, 'g']),
  'Ferrero Rochero Paan': r(['Paan Leaf', 1, 'piece'], ['Chocolate', 15, 'g'], ['Paan Gulkand', 10, 'g']),
  'Highway Kitchen Special Paan': r(['Paan Leaf', 1, 'piece'], ['Paan Gulkand', 15, 'g'], ['Chocolate', 10, 'g']),
  'Make Your Own Paan': r(['Paan Leaf', 1, 'piece'], ['Paan Gulkand', 15, 'g']),
};

// ────────────────────────────────────────────────────────
// 5. TABLES — G1..G10 (ground) + F1..F10 (first), capacity 6
// ────────────────────────────────────────────────────────
const TABLES = [];
for (let i = 1; i <= 10; i++) {
  TABLES.push({ number: i, label: `G${i}`, floor: 'Ground Floor' });
}
for (let i = 1; i <= 10; i++) {
  TABLES.push({ number: 10 + i, label: `F${i}`, floor: 'First Floor' });
}

// ────────────────────────────────────────────────────────
// EXECUTION
// ────────────────────────────────────────────────────────
async function run() {
  if (!process.env.MONGODB_URI) {
    console.error('✗ MONGODB_URI not set. Load server/.env');
    process.exit(1);
  }

  console.log(`→ Connecting to MongoDB...`);
  await mongoose.connect(process.env.MONGODB_URI);

  const rid = new mongoose.Types.ObjectId(RESTAURANT_ID);
  const restaurant = await Restaurant.findById(rid).lean();
  if (!restaurant) {
    console.error(`✗ Restaurant ${RESTAURANT_ID} not found.`);
    await mongoose.disconnect();
    process.exit(1);
  }
  console.log(`✓ Seeding for "${restaurant.name}" (${restaurant.segment || '—'})`);

  // 1. Ingredient categories
  console.log('\n━━ 1. Ingredient categories ━━');
  const catMap = {};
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

  // 2. Ingredients
  console.log(`\n━━ 2. Ingredients (${INGREDIENTS.length}) ━━`);
  const ingMap = {};
  let ingAdded = 0;
  for (const ing of INGREDIENTS) {
    let doc = await Ingredient.findOne({ restaurantId: rid, name: ing.name }).lean();
    if (!doc) {
      doc = await Ingredient.create({
        restaurantId: rid,
        name: ing.name,
        unit: ing.unit,
        currentStock: 0,
        minimumStock: ing.min,
        costPerUnit: ing.cost,
        category: ing.cat,
        categoryId: catMap[ing.mcat] || null,
        isActive: true,
      });
      ingAdded++;
    }
    ingMap[ing.name] = doc._id;
  }
  console.log(`  ${ingAdded} new / ${INGREDIENTS.length} total`);

  // 3. Menu items
  console.log(`\n━━ 3. Menu items (${MENU.length}) ━━`);
  const itemMap = {};
  let itemAdded = 0;
  for (let i = 0; i < MENU.length; i++) {
    const m = MENU[i];
    let doc = await MenuItem.findOne({ restaurantId: rid, name: m.name }).lean();
    if (!doc) {
      const payload = {
        restaurantId: rid,
        category: m.cat,
        name: m.name,
        price: m.price,
        isVeg: m.isVeg,
        spiceLevel: m.spice || 'none',
        prepTime: m.prep || 10,
        courseOrder: m.course || 3,
        stationName: m.station || undefined,
        isChefSpecial: !!m.chef,
        imageUrl: image(m.name, m.cat),
        sortOrder: i,
        isAvailable: true,
      };
      if (m.priceVariants) {
        payload.priceVariants = m.priceVariants;
        payload.variantType = m.variantType;
      }
      doc = await MenuItem.create(payload);
      itemAdded++;
    }
    itemMap[m.name] = doc._id;
  }
  console.log(`  ${itemAdded} new / ${MENU.length} total`);

  // 4. Recipes
  console.log(`\n━━ 4. Recipes (${Object.keys(RECIPES).length}) ━━`);
  let recipeAdded = 0;
  let warnNoItem = 0;
  let warnNoIng = 0;
  for (const [name, lines] of Object.entries(RECIPES)) {
    const menuItemId = itemMap[name];
    if (!menuItemId) { warnNoItem++; continue; }
    const exists = await Recipe.findOne({ restaurantId: rid, menuItemId }).lean();
    if (exists) continue;
    const ingredients = lines
      .filter((l) => ingMap[l.ing])
      .map((l) => ({ ingredientId: ingMap[l.ing], quantity: l.qty, unit: l.unit }));
    if (ingredients.length === 0) { warnNoIng++; continue; }
    await Recipe.create({ restaurantId: rid, menuItemId, ingredients, yield: 1 });
    recipeAdded++;
  }
  console.log(`  ${recipeAdded} new / ${Object.keys(RECIPES).length} total${warnNoItem ? `, ${warnNoItem} menu-item misses` : ''}${warnNoIng ? `, ${warnNoIng} ingredient misses` : ''}`);

  // 5. Tables
  console.log(`\n━━ 5. Tables (${TABLES.length}) ━━`);
  let tableAdded = 0;
  for (const t of TABLES) {
    const exists = await Table.findOne({ restaurantId: rid, tableNumber: t.number }).lean();
    if (exists) continue;
    const table = await Table.create({
      restaurantId: rid,
      tableNumber: t.number,
      label: t.label,
      floorOrWing: t.floor,
      capacity: 6,
      tableType: 'dine_in',
      isActive: true,
      orderingEnabled: true,
    });
    table.qrToken = generateTableToken();
    table.qrUrl = getQrUrlForToken(rid.toString(), table.qrToken, restaurant.slug);
    await table.save();
    tableAdded++;
  }
  console.log(`  ${tableAdded} new / ${TABLES.length} total`);

  // Summary
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('✓ Seed complete.');
  console.log('\nNext steps for owner:');
  console.log('  • Set actual currentStock on ingredients via Daily Stock / Unified Inventory');
  console.log('  • Refine recipes if yields don\'t match actual kitchen portions');
  console.log('  • Replace Unsplash image URLs with real photos via Menu Manager');
  console.log('  • Generate/print QR codes from Table Management');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  await mongoose.disconnect();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
