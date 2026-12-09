/**
 * Full onboarding for Tea Heaven — restaurant ID 6a0e929f35155700d62aefe9
 * Source: physical menu photo (red gold Tea Heaven menu card, Pure Veg, Zomato available)
 *
 * Usage from server/:
 *   node --env-file=.env src/scripts/onboard-tea-heaven.js
 *
 * Seeds (safe to re-run, skips anything that already exists):
 *   1. Updates Restaurant address + activates plan
 *   2. Creates single counter table with QR token (one barcode, per-customer sessions)
 *   3. IngredientCategory docs (Beverage Base, Dairy, Produce, Dry Goods, Spices, Sauces, Bakery, Packaging)
 *   4. Ingredients with reasonable opening stock + cost/unit (INR) for a ~1 week buffer
 *   5. MenuItems across 10 categories (~43 items, with Full/Half priceVariants where applicable)
 *   6. Recipes (BOM) linking each menu item to its ingredients
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import Restaurant from '../models/Restaurant.js';
import MenuItem from '../models/MenuItem.js';
import Ingredient from '../models/Ingredient.js';
import IngredientCategory from '../models/IngredientCategory.js';
import Recipe from '../models/Recipe.js';
import Table from '../models/Table.js';
import { generateTableToken, getQrUrlForToken } from '../services/qr.service.js';

const RESTAURANT_ID = '6a0e929f35155700d62aefe9';

// ────────────────────────────────────────────────────────
// 1. INGREDIENT CATEGORIES (UI grouping in inventory)
// ────────────────────────────────────────────────────────
const INGREDIENT_CATEGORIES = [
  { name: 'Beverage Base', sortOrder: 0 },
  { name: 'Dairy', sortOrder: 1 },
  { name: 'Produce', sortOrder: 2 },
  { name: 'Dry Goods', sortOrder: 3 },
  { name: 'Spices', sortOrder: 4 },
  { name: 'Sauces & Syrups', sortOrder: 5 },
  { name: 'Bakery', sortOrder: 6 },
  { name: 'Packaging', sortOrder: 7 },
];

// ────────────────────────────────────────────────────────
// 2. INGREDIENTS
//    Costs are reasonable retail INR for north-Indian QSR (Jind, Haryana, 2026).
//    minimumStock = ~2 day par. currentStock = ~1 week opening stock.
//    category = enum on Ingredient model. catName = the IngredientCategory.name.
// ────────────────────────────────────────────────────────
const INGREDIENTS = [
  // Beverage Base
  { name: 'Tea Leaves (CTC)', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 350, category: 'Beverages', catName: 'Beverage Base' },
  { name: 'Coffee Powder', unit: 'kg', currentStock: 1, minimumStock: 0.25, costPerUnit: 800, category: 'Beverages', catName: 'Beverage Base' },
  { name: 'Drinking Water', unit: 'litre', currentStock: 50, minimumStock: 20, costPerUnit: 2, category: 'Beverages', catName: 'Beverage Base' },

  // Dairy
  { name: 'Milk', unit: 'litre', currentStock: 30, minimumStock: 10, costPerUnit: 65, category: 'Dairy', catName: 'Dairy' },
  { name: 'Butter (Amul)', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 550, category: 'Dairy', catName: 'Dairy' },
  { name: 'Paneer', unit: 'kg', currentStock: 3, minimumStock: 1, costPerUnit: 320, category: 'Dairy', catName: 'Dairy' },
  { name: 'Cheese Slice', unit: 'piece', currentStock: 50, minimumStock: 20, costPerUnit: 12, category: 'Dairy', catName: 'Dairy' },

  // Produce
  { name: 'Ginger (Adrak)', unit: 'kg', currentStock: 1, minimumStock: 0.25, costPerUnit: 80, category: 'Produce', catName: 'Produce' },
  { name: 'Onion', unit: 'kg', currentStock: 5, minimumStock: 2, costPerUnit: 30, category: 'Produce', catName: 'Produce' },
  { name: 'Capsicum', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 60, category: 'Produce', catName: 'Produce' },
  { name: 'Tomato', unit: 'kg', currentStock: 3, minimumStock: 1, costPerUnit: 40, category: 'Produce', catName: 'Produce' },
  { name: 'Cabbage', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 35, category: 'Produce', catName: 'Produce' },
  { name: 'Coriander Leaves', unit: 'bunch', currentStock: 20, minimumStock: 5, costPerUnit: 10, category: 'Produce', catName: 'Produce' },
  { name: 'Green Chilli', unit: 'kg', currentStock: 0.5, minimumStock: 0.2, costPerUnit: 80, category: 'Produce', catName: 'Produce' },
  { name: 'Garlic', unit: 'kg', currentStock: 1, minimumStock: 0.3, costPerUnit: 200, category: 'Produce', catName: 'Produce' },
  { name: 'Potato', unit: 'kg', currentStock: 10, minimumStock: 3, costPerUnit: 30, category: 'Produce', catName: 'Produce' },
  { name: 'Lettuce', unit: 'kg', currentStock: 1, minimumStock: 0.3, costPerUnit: 80, category: 'Produce', catName: 'Produce' },

  // Dry Goods
  { name: 'Sugar', unit: 'kg', currentStock: 10, minimumStock: 3, costPerUnit: 45, category: 'Dry Goods', catName: 'Dry Goods' },
  { name: 'Jaggery (Gud)', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 75, category: 'Dry Goods', catName: 'Dry Goods' },
  { name: 'Maida (Refined Flour)', unit: 'kg', currentStock: 5, minimumStock: 2, costPerUnit: 40, category: 'Dry Goods', catName: 'Dry Goods' },
  { name: 'Cornflour', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 70, category: 'Dry Goods', catName: 'Dry Goods' },
  { name: 'Maggi Noodles', unit: 'pack', currentStock: 50, minimumStock: 15, costPerUnit: 14, category: 'Dry Goods', catName: 'Dry Goods' },
  { name: 'Maggi Tastemaker', unit: 'piece', currentStock: 50, minimumStock: 15, costPerUnit: 2, category: 'Dry Goods', catName: 'Dry Goods' },

  // Spices
  { name: 'Salt', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 20, category: 'Spices', catName: 'Spices' },
  { name: 'Cardamom (Elaichi)', unit: 'g', currentStock: 100, minimumStock: 30, costPerUnit: 4, category: 'Spices', catName: 'Spices' },
  { name: 'Black Pepper', unit: 'g', currentStock: 100, minimumStock: 30, costPerUnit: 1.2, category: 'Spices', catName: 'Spices' },
  { name: 'Chaat Masala', unit: 'kg', currentStock: 0.5, minimumStock: 0.1, costPerUnit: 250, category: 'Spices', catName: 'Spices' },
  { name: 'Red Chilli Powder', unit: 'kg', currentStock: 0.5, minimumStock: 0.1, costPerUnit: 250, category: 'Spices', catName: 'Spices' },
  { name: 'Garam Masala', unit: 'kg', currentStock: 0.3, minimumStock: 0.1, costPerUnit: 350, category: 'Spices', catName: 'Spices' },

  // Sauces & Syrups
  { name: 'Rose Syrup', unit: 'ml', currentStock: 500, minimumStock: 200, costPerUnit: 0.5, category: 'Beverages', catName: 'Sauces & Syrups' },
  { name: 'Vanilla Syrup', unit: 'ml', currentStock: 500, minimumStock: 200, costPerUnit: 0.5, category: 'Beverages', catName: 'Sauces & Syrups' },
  { name: 'Chocolate Syrup', unit: 'ml', currentStock: 1000, minimumStock: 300, costPerUnit: 0.4, category: 'Beverages', catName: 'Sauces & Syrups' },
  { name: 'Schezwan Sauce', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 180, category: 'Other', catName: 'Sauces & Syrups' },
  { name: 'Soy Sauce', unit: 'litre', currentStock: 2, minimumStock: 0.5, costPerUnit: 120, category: 'Other', catName: 'Sauces & Syrups' },
  { name: 'Vinegar', unit: 'litre', currentStock: 1, minimumStock: 0.3, costPerUnit: 60, category: 'Other', catName: 'Sauces & Syrups' },
  { name: 'Tomato Ketchup', unit: 'kg', currentStock: 3, minimumStock: 1, costPerUnit: 90, category: 'Other', catName: 'Sauces & Syrups' },
  { name: 'Mayonnaise', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 180, category: 'Other', catName: 'Sauces & Syrups' },
  { name: 'Cooking Oil', unit: 'litre', currentStock: 10, minimumStock: 3, costPerUnit: 140, category: 'Oils', catName: 'Sauces & Syrups' },

  // Bakery
  { name: 'Pav (Bun)', unit: 'piece', currentStock: 100, minimumStock: 30, costPerUnit: 5, category: 'Bakery', catName: 'Bakery' },
  { name: 'Burger Bun', unit: 'piece', currentStock: 50, minimumStock: 20, costPerUnit: 10, category: 'Bakery', catName: 'Bakery' },
  { name: 'Spring Roll Sheet', unit: 'piece', currentStock: 100, minimumStock: 30, costPerUnit: 4, category: 'Bakery', catName: 'Bakery' },
  { name: 'Roll Wrap (Paratha)', unit: 'piece', currentStock: 100, minimumStock: 30, costPerUnit: 8, category: 'Bakery', catName: 'Bakery' },
  { name: 'Momo Wrapper', unit: 'piece', currentStock: 500, minimumStock: 150, costPerUnit: 1, category: 'Bakery', catName: 'Bakery' },
  { name: 'Aloo Tikki Patty', unit: 'piece', currentStock: 50, minimumStock: 20, costPerUnit: 12, category: 'Bakery', catName: 'Bakery' },

  // Packaging (cost included in price; tracked for stock-out alerts)
  { name: 'Disposable Cup (180ml)', unit: 'piece', currentStock: 500, minimumStock: 150, costPerUnit: 1.5, category: 'Other', catName: 'Packaging' },
  { name: 'Kulhad', unit: 'piece', currentStock: 200, minimumStock: 50, costPerUnit: 4, category: 'Other', catName: 'Packaging' },
  { name: 'Disposable Plate', unit: 'piece', currentStock: 300, minimumStock: 100, costPerUnit: 2, category: 'Other', catName: 'Packaging' },
  { name: 'Tissue Paper', unit: 'piece', currentStock: 1000, minimumStock: 300, costPerUnit: 0.2, category: 'Other', catName: 'Packaging' },
];

// ────────────────────────────────────────────────────────
// 3. MENU ITEMS
//    Items with Full/Half use priceVariants[] + variantType: 'portion'.
//    `price` on the doc = the Full/default variant for legacy code paths.
//    All items are Veg (Pure Veg restaurant). station tags help KDS routing.
// ────────────────────────────────────────────────────────
const IMG = {
  tea: [
    'https://images.unsplash.com/photo-1636920272028-c27f1ae474c3?w=800&q=80',
    'https://images.unsplash.com/photo-1625033405953-f20401c7d848?w=800&q=80',
    'https://images.unsplash.com/photo-1619581073186-5b4ae1b0caad?w=800&q=80',
  ],
  coffee: [
    'https://images.unsplash.com/photo-1533776992670-a72f4c28235e?w=800&q=80',
    'https://images.unsplash.com/photo-1497515114629-f71d768fd07c?w=800&q=80',
  ],
  bunMaska: [
    'https://images.unsplash.com/photo-1691862471778-513a818a3463?w=800&q=80',
    'https://images.unsplash.com/photo-1691862469672-bbdc5b75191d?w=800&q=80',
    'https://images.unsplash.com/photo-1691862329594-4eb279f01bc1?w=800&q=80',
  ],
  maggie: 'https://images.unsplash.com/photo-1684707878393-02606f779d7f?w=800&q=80',
  fries: 'https://plus.unsplash.com/premium_photo-1672774750509-bc9ff226f3e8?w=800&q=80',
  roll: 'https://plus.unsplash.com/premium_photo-1695756121533-3f60bee7ba7b?w=800&q=80',
  burger: [
    'https://images.unsplash.com/photo-1571091718767-18b5b1457add?w=800&q=80',
    'https://images.unsplash.com/photo-1520072959219-c595dc870360?w=800&q=80',
    'https://images.unsplash.com/photo-1546441471-c81f0586d0a9?w=800&q=80',
    'https://images.unsplash.com/photo-1626414375186-12406f7e95f1?w=800&q=80',
  ],
  momo: 'https://plus.unsplash.com/premium_photo-1673769107446-08c50c6b9b11?w=800&q=80',
  manchurian: [
    'https://images.unsplash.com/photo-1682622110433-65513a55d7da?w=800&q=80',
    'https://images.unsplash.com/photo-1648739690224-55731cd2c131?w=800&q=80',
  ],
  paneer: [
    'https://plus.unsplash.com/premium_photo-1700750447788-9b54d4ba6734?w=800&q=80',
    'https://images.unsplash.com/photo-1628610688436-e635552020fc?w=800&q=80',
  ],
};

const fullHalf = (full, half) => ({
  variantType: 'portion',
  price: full,
  priceVariants: [
    { key: 'full', label: 'Full', price: full },
    { key: 'half', label: 'Half', price: half },
  ],
});

const MENU = [
  // ─── Tea (station: Tea Counter) ───
  { name: 'Plain Chai',                category: 'Tea',        price: 20, imageUrl: IMG.tea[0], stationName: 'Tea Counter', prepTime: 5, sortOrder: 1 },
  { name: 'Adrak Chai',                category: 'Tea',        price: 25, imageUrl: IMG.tea[1], stationName: 'Tea Counter', prepTime: 5, sortOrder: 2 },
  { name: 'Ilaichi Chai',              category: 'Tea',        price: 25, imageUrl: IMG.tea[2], stationName: 'Tea Counter', prepTime: 5, sortOrder: 3 },
  { name: 'Rose Chai',                 category: 'Tea',        price: 25, imageUrl: IMG.tea[0], stationName: 'Tea Counter', prepTime: 5, sortOrder: 4 },
  { name: 'Gudd Chai',                 category: 'Tea',        price: 25, imageUrl: IMG.tea[1], stationName: 'Tea Counter', prepTime: 6, sortOrder: 5 },
  { name: 'Kulhad Chai',               category: 'Tea',        price: 25, imageUrl: IMG.tea[2], stationName: 'Tea Counter', prepTime: 6, sortOrder: 6 },
  { name: 'Tea Heaven Special Chai',   category: 'Tea',        price: 30, imageUrl: IMG.tea[0], stationName: 'Tea Counter', prepTime: 7, sortOrder: 7, isChefSpecial: true },

  // ─── Coffee (station: Tea Counter) ───
  { name: 'Plain Coffee',              category: 'Coffee',     price: 30,  imageUrl: IMG.coffee[0], stationName: 'Tea Counter', prepTime: 5, sortOrder: 1 },
  { name: 'Chocolate Hot Coffee',      category: 'Coffee',     price: 50,  imageUrl: IMG.coffee[0], stationName: 'Tea Counter', prepTime: 6, sortOrder: 2 },
  { name: 'Kulhad Coffee',             category: 'Coffee',     price: 35,  imageUrl: IMG.coffee[0], stationName: 'Tea Counter', prepTime: 5, sortOrder: 3 },
  { name: 'Cold Coffee',               category: 'Coffee',     price: 80,  imageUrl: IMG.coffee[1], stationName: 'Tea Counter', prepTime: 5, sortOrder: 4 },
  { name: 'Chocolate Cold Coffee',     category: 'Coffee',     price: 100, imageUrl: IMG.coffee[1], stationName: 'Tea Counter', prepTime: 6, sortOrder: 5 },

  // ─── Bun Maska (station: Tea Counter) ───
  { name: 'Bun Maska',                 category: 'Bun Maska',  price: 25, imageUrl: IMG.bunMaska[0], stationName: 'Tea Counter', prepTime: 3, sortOrder: 1 },
  { name: 'Vanilla Bun Maska',         category: 'Bun Maska',  price: 30, imageUrl: IMG.bunMaska[1], stationName: 'Tea Counter', prepTime: 3, sortOrder: 2 },
  { name: 'Chocolate Bun Maska',       category: 'Bun Maska',  price: 30, imageUrl: IMG.bunMaska[2], stationName: 'Tea Counter', prepTime: 3, sortOrder: 3 },
  { name: 'Chai + Bun Maska Combo',    category: 'Bun Maska',  price: 40, imageUrl: IMG.bunMaska[0], stationName: 'Tea Counter', prepTime: 6, sortOrder: 4, isManualBestseller: true,
    description: 'Best Combo — One Plain Chai + One Bun Maska' },

  // ─── Maggie (station: Kitchen) ───
  { name: 'Plain Maggie',              category: 'Maggie',     price: 50,  imageUrl: IMG.maggie, stationName: 'Kitchen', prepTime: 8, sortOrder: 1 },
  { name: 'Veg Masala Maggie',         category: 'Maggie',     price: 80,  imageUrl: IMG.maggie, stationName: 'Kitchen', prepTime: 10, sortOrder: 2 },
  { name: 'Veg Paneer Maggie',         category: 'Maggie',     price: 90,  imageUrl: IMG.maggie, stationName: 'Kitchen', prepTime: 10, sortOrder: 3 },
  { name: 'Veg Cheese Maggie',         category: 'Maggie',     price: 110, imageUrl: IMG.maggie, stationName: 'Kitchen', prepTime: 10, sortOrder: 4 },

  // ─── Fries (station: Kitchen) ───
  { name: 'French Fries',              category: 'Fries',      price: 60,  imageUrl: IMG.fries, stationName: 'Kitchen', prepTime: 8, sortOrder: 1 },
  { name: 'Chilli Potato',             category: 'Fries',      price: 100, imageUrl: IMG.fries, stationName: 'Kitchen', prepTime: 10, sortOrder: 2 },

  // ─── Roll (station: Kitchen) ───
  { name: 'Spring Roll',               category: 'Roll', ...fullHalf(70, 40),  imageUrl: IMG.roll, stationName: 'Kitchen', prepTime: 10, sortOrder: 1 },
  { name: 'KFC Style Roll',            category: 'Roll', ...fullHalf(90, 50),  imageUrl: IMG.roll, stationName: 'Kitchen', prepTime: 12, sortOrder: 2 },
  { name: 'Tadka Spring Roll',         category: 'Roll',       price: 120, imageUrl: IMG.roll, stationName: 'Kitchen', prepTime: 12, sortOrder: 3, spiceLevel: 'medium' },

  // ─── Momo (station: Kitchen) ───
  { name: 'Veg Steam Momo',            category: 'Momo', ...fullHalf(60, 40),   imageUrl: IMG.momo, stationName: 'Kitchen', prepTime: 12, sortOrder: 1 },
  { name: 'Veg Fried Momo',            category: 'Momo', ...fullHalf(70, 50),   imageUrl: IMG.momo, stationName: 'Kitchen', prepTime: 12, sortOrder: 2 },
  { name: 'Veg Kurkure Momo',          category: 'Momo', ...fullHalf(100, 60),  imageUrl: IMG.momo, stationName: 'Kitchen', prepTime: 14, sortOrder: 3 },
  { name: 'Veg Chilli Momo',           category: 'Momo',       price: 120, imageUrl: IMG.momo, stationName: 'Kitchen', prepTime: 14, sortOrder: 4, spiceLevel: 'hot' },
  { name: 'Veg Chilli Fried Momo',     category: 'Momo',       price: 120, imageUrl: IMG.momo, stationName: 'Kitchen', prepTime: 14, sortOrder: 5, spiceLevel: 'hot' },
  { name: 'Paneer Steam Momo',         category: 'Momo', ...fullHalf(80, 60),   imageUrl: IMG.momo, stationName: 'Kitchen', prepTime: 12, sortOrder: 6 },
  { name: 'Paneer Fried Momo',         category: 'Momo', ...fullHalf(90, 70),   imageUrl: IMG.momo, stationName: 'Kitchen', prepTime: 12, sortOrder: 7 },
  { name: 'Paneer Kurkure Momo',       category: 'Momo', ...fullHalf(120, 70),  imageUrl: IMG.momo, stationName: 'Kitchen', prepTime: 14, sortOrder: 8 },
  { name: 'Chilli Paneer Momo',        category: 'Momo', ...fullHalf(150, 80),  imageUrl: IMG.momo, stationName: 'Kitchen', prepTime: 14, sortOrder: 9, spiceLevel: 'hot' },
  { name: 'Chilli Paneer Fried Momo',  category: 'Momo', ...fullHalf(150, 80),  imageUrl: IMG.momo, stationName: 'Kitchen', prepTime: 14, sortOrder: 10, spiceLevel: 'hot' },

  // ─── Manchurian (station: Kitchen) ───
  { name: 'Dry Manchurian',            category: 'Manchurian', ...fullHalf(120, 60),  imageUrl: IMG.manchurian[0], stationName: 'Kitchen', prepTime: 12, sortOrder: 1, spiceLevel: 'medium' },
  { name: 'Gravy Manchurian',          category: 'Manchurian', ...fullHalf(140, 70),  imageUrl: IMG.manchurian[1], stationName: 'Kitchen', prepTime: 14, sortOrder: 2, spiceLevel: 'medium' },

  // ─── Paneer (station: Kitchen) ───
  { name: 'Paneer Cheese Lolipop',     category: 'Paneer', ...fullHalf(120, 70), imageUrl: IMG.paneer[0], stationName: 'Kitchen', prepTime: 12, sortOrder: 1 },
  { name: 'Paneer Chilli',             category: 'Paneer',     price: 150, imageUrl: IMG.paneer[1], stationName: 'Kitchen', prepTime: 14, sortOrder: 2, spiceLevel: 'hot' },

  // ─── Burger (station: Kitchen) ───
  { name: 'Tikki Burger',              category: 'Burger',     price: 40, imageUrl: IMG.burger[0], stationName: 'Kitchen', prepTime: 8, sortOrder: 1 },
  { name: 'Dubble Deck Burger',        category: 'Burger',     price: 60, imageUrl: IMG.burger[1], stationName: 'Kitchen', prepTime: 10, sortOrder: 2 },
  { name: 'KFC Style Paneer Burger',   category: 'Burger',     price: 80, imageUrl: IMG.burger[2], stationName: 'Kitchen', prepTime: 10, sortOrder: 3 },
  { name: 'Paneer Tikki Burger',       category: 'Burger',     price: 60, imageUrl: IMG.burger[3], stationName: 'Kitchen', prepTime: 10, sortOrder: 4 },
];

// ────────────────────────────────────────────────────────
// 4. RECIPES (BOM)
//    Indexed by MenuItem.name. For Full/Half items, recipe is per "Full" portion
//    (Half consumes ~half on the inventory side — system multiplies by line qty).
// ────────────────────────────────────────────────────────
const RECIPES = {
  'Plain Chai': [
    { ing: 'Tea Leaves (CTC)', qty: 5, unit: 'g' },
    { ing: 'Sugar', qty: 15, unit: 'g' },
    { ing: 'Milk', qty: 0.08, unit: 'litre' },
    { ing: 'Drinking Water', qty: 0.08, unit: 'litre' },
    { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' },
  ],
  'Adrak Chai': [
    { ing: 'Tea Leaves (CTC)', qty: 5, unit: 'g' },
    { ing: 'Sugar', qty: 15, unit: 'g' },
    { ing: 'Milk', qty: 0.08, unit: 'litre' },
    { ing: 'Drinking Water', qty: 0.08, unit: 'litre' },
    { ing: 'Ginger (Adrak)', qty: 0.005, unit: 'kg' },
    { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' },
  ],
  'Ilaichi Chai': [
    { ing: 'Tea Leaves (CTC)', qty: 5, unit: 'g' },
    { ing: 'Sugar', qty: 15, unit: 'g' },
    { ing: 'Milk', qty: 0.08, unit: 'litre' },
    { ing: 'Drinking Water', qty: 0.08, unit: 'litre' },
    { ing: 'Cardamom (Elaichi)', qty: 0.5, unit: 'g' },
    { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' },
  ],
  'Rose Chai': [
    { ing: 'Tea Leaves (CTC)', qty: 5, unit: 'g' },
    { ing: 'Sugar', qty: 12, unit: 'g' },
    { ing: 'Milk', qty: 0.08, unit: 'litre' },
    { ing: 'Drinking Water', qty: 0.08, unit: 'litre' },
    { ing: 'Rose Syrup', qty: 10, unit: 'ml' },
    { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' },
  ],
  'Gudd Chai': [
    { ing: 'Tea Leaves (CTC)', qty: 5, unit: 'g' },
    { ing: 'Jaggery (Gud)', qty: 0.02, unit: 'kg' },
    { ing: 'Milk', qty: 0.08, unit: 'litre' },
    { ing: 'Drinking Water', qty: 0.08, unit: 'litre' },
    { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' },
  ],
  'Kulhad Chai': [
    { ing: 'Tea Leaves (CTC)', qty: 5, unit: 'g' },
    { ing: 'Sugar', qty: 15, unit: 'g' },
    { ing: 'Milk', qty: 0.08, unit: 'litre' },
    { ing: 'Drinking Water', qty: 0.08, unit: 'litre' },
    { ing: 'Kulhad', qty: 1, unit: 'piece' },
  ],
  'Tea Heaven Special Chai': [
    { ing: 'Tea Leaves (CTC)', qty: 6, unit: 'g' },
    { ing: 'Sugar', qty: 15, unit: 'g' },
    { ing: 'Milk', qty: 0.1, unit: 'litre' },
    { ing: 'Drinking Water', qty: 0.07, unit: 'litre' },
    { ing: 'Cardamom (Elaichi)', qty: 0.5, unit: 'g' },
    { ing: 'Ginger (Adrak)', qty: 0.003, unit: 'kg' },
    { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' },
  ],

  'Plain Coffee': [
    { ing: 'Coffee Powder', qty: 0.005, unit: 'kg' },
    { ing: 'Sugar', qty: 15, unit: 'g' },
    { ing: 'Milk', qty: 0.1, unit: 'litre' },
    { ing: 'Drinking Water', qty: 0.05, unit: 'litre' },
    { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' },
  ],
  'Chocolate Hot Coffee': [
    { ing: 'Coffee Powder', qty: 0.005, unit: 'kg' },
    { ing: 'Sugar', qty: 12, unit: 'g' },
    { ing: 'Milk', qty: 0.12, unit: 'litre' },
    { ing: 'Chocolate Syrup', qty: 15, unit: 'ml' },
    { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' },
  ],
  'Kulhad Coffee': [
    { ing: 'Coffee Powder', qty: 0.005, unit: 'kg' },
    { ing: 'Sugar', qty: 15, unit: 'g' },
    { ing: 'Milk', qty: 0.1, unit: 'litre' },
    { ing: 'Drinking Water', qty: 0.05, unit: 'litre' },
    { ing: 'Kulhad', qty: 1, unit: 'piece' },
  ],
  'Cold Coffee': [
    { ing: 'Coffee Powder', qty: 0.006, unit: 'kg' },
    { ing: 'Sugar', qty: 20, unit: 'g' },
    { ing: 'Milk', qty: 0.2, unit: 'litre' },
    { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' },
  ],
  'Chocolate Cold Coffee': [
    { ing: 'Coffee Powder', qty: 0.006, unit: 'kg' },
    { ing: 'Sugar', qty: 18, unit: 'g' },
    { ing: 'Milk', qty: 0.2, unit: 'litre' },
    { ing: 'Chocolate Syrup', qty: 20, unit: 'ml' },
    { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' },
  ],

  'Bun Maska': [
    { ing: 'Pav (Bun)', qty: 2, unit: 'piece' },
    { ing: 'Butter (Amul)', qty: 0.03, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
    { ing: 'Tissue Paper', qty: 1, unit: 'piece' },
  ],
  'Vanilla Bun Maska': [
    { ing: 'Pav (Bun)', qty: 2, unit: 'piece' },
    { ing: 'Butter (Amul)', qty: 0.025, unit: 'kg' },
    { ing: 'Vanilla Syrup', qty: 5, unit: 'ml' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Chocolate Bun Maska': [
    { ing: 'Pav (Bun)', qty: 2, unit: 'piece' },
    { ing: 'Butter (Amul)', qty: 0.025, unit: 'kg' },
    { ing: 'Chocolate Syrup', qty: 10, unit: 'ml' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Chai + Bun Maska Combo': [
    { ing: 'Tea Leaves (CTC)', qty: 5, unit: 'g' },
    { ing: 'Sugar', qty: 15, unit: 'g' },
    { ing: 'Milk', qty: 0.08, unit: 'litre' },
    { ing: 'Drinking Water', qty: 0.08, unit: 'litre' },
    { ing: 'Pav (Bun)', qty: 2, unit: 'piece' },
    { ing: 'Butter (Amul)', qty: 0.03, unit: 'kg' },
    { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],

  'Plain Maggie': [
    { ing: 'Maggi Noodles', qty: 1, unit: 'pack' },
    { ing: 'Maggi Tastemaker', qty: 1, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Veg Masala Maggie': [
    { ing: 'Maggi Noodles', qty: 1, unit: 'pack' },
    { ing: 'Maggi Tastemaker', qty: 1, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
    { ing: 'Onion', qty: 0.03, unit: 'kg' },
    { ing: 'Tomato', qty: 0.03, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.02, unit: 'kg' },
    { ing: 'Chaat Masala', qty: 0.002, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Veg Paneer Maggie': [
    { ing: 'Maggi Noodles', qty: 1, unit: 'pack' },
    { ing: 'Maggi Tastemaker', qty: 1, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
    { ing: 'Paneer', qty: 0.05, unit: 'kg' },
    { ing: 'Onion', qty: 0.02, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.02, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Veg Cheese Maggie': [
    { ing: 'Maggi Noodles', qty: 1, unit: 'pack' },
    { ing: 'Maggi Tastemaker', qty: 1, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
    { ing: 'Cheese Slice', qty: 2, unit: 'piece' },
    { ing: 'Onion', qty: 0.02, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.02, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],

  'French Fries': [
    { ing: 'Potato', qty: 0.2, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.03, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    { ing: 'Chaat Masala', qty: 0.001, unit: 'kg' },
    { ing: 'Tomato Ketchup', qty: 0.02, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Chilli Potato': [
    { ing: 'Potato', qty: 0.2, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.04, unit: 'litre' },
    { ing: 'Cornflour', qty: 0.02, unit: 'kg' },
    { ing: 'Schezwan Sauce', qty: 0.025, unit: 'kg' },
    { ing: 'Onion', qty: 0.03, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.02, unit: 'kg' },
    { ing: 'Green Chilli', qty: 0.005, unit: 'kg' },
    { ing: 'Garlic', qty: 0.005, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],

  'Spring Roll': [
    { ing: 'Spring Roll Sheet', qty: 3, unit: 'piece' },
    { ing: 'Cabbage', qty: 0.05, unit: 'kg' },
    { ing: 'Onion', qty: 0.02, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.02, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.025, unit: 'litre' },
    { ing: 'Soy Sauce', qty: 0.005, unit: 'litre' },
    { ing: 'Tomato Ketchup', qty: 0.02, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'KFC Style Roll': [
    { ing: 'Roll Wrap (Paratha)', qty: 1, unit: 'piece' },
    { ing: 'Aloo Tikki Patty', qty: 1, unit: 'piece' },
    { ing: 'Lettuce', qty: 0.01, unit: 'kg' },
    { ing: 'Mayonnaise', qty: 0.015, unit: 'kg' },
    { ing: 'Onion', qty: 0.015, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.01, unit: 'litre' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Tadka Spring Roll': [
    { ing: 'Spring Roll Sheet', qty: 4, unit: 'piece' },
    { ing: 'Cabbage', qty: 0.06, unit: 'kg' },
    { ing: 'Onion', qty: 0.025, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.025, unit: 'kg' },
    { ing: 'Schezwan Sauce', qty: 0.02, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.03, unit: 'litre' },
    { ing: 'Green Chilli', qty: 0.003, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],

  'Veg Steam Momo': [
    { ing: 'Momo Wrapper', qty: 8, unit: 'piece' },
    { ing: 'Cabbage', qty: 0.04, unit: 'kg' },
    { ing: 'Onion', qty: 0.02, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.015, unit: 'kg' },
    { ing: 'Schezwan Sauce', qty: 0.015, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Veg Fried Momo': [
    { ing: 'Momo Wrapper', qty: 8, unit: 'piece' },
    { ing: 'Cabbage', qty: 0.04, unit: 'kg' },
    { ing: 'Onion', qty: 0.02, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.015, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.03, unit: 'litre' },
    { ing: 'Schezwan Sauce', qty: 0.015, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Veg Kurkure Momo': [
    { ing: 'Momo Wrapper', qty: 8, unit: 'piece' },
    { ing: 'Cabbage', qty: 0.04, unit: 'kg' },
    { ing: 'Onion', qty: 0.02, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.015, unit: 'kg' },
    { ing: 'Cornflour', qty: 0.02, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.05, unit: 'litre' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Veg Chilli Momo': [
    { ing: 'Momo Wrapper', qty: 8, unit: 'piece' },
    { ing: 'Cabbage', qty: 0.04, unit: 'kg' },
    { ing: 'Onion', qty: 0.03, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.04, unit: 'litre' },
    { ing: 'Schezwan Sauce', qty: 0.03, unit: 'kg' },
    { ing: 'Soy Sauce', qty: 0.005, unit: 'litre' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Veg Chilli Fried Momo': [
    { ing: 'Momo Wrapper', qty: 8, unit: 'piece' },
    { ing: 'Cabbage', qty: 0.04, unit: 'kg' },
    { ing: 'Onion', qty: 0.03, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.05, unit: 'litre' },
    { ing: 'Schezwan Sauce', qty: 0.03, unit: 'kg' },
    { ing: 'Soy Sauce', qty: 0.005, unit: 'litre' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Paneer Steam Momo': [
    { ing: 'Momo Wrapper', qty: 8, unit: 'piece' },
    { ing: 'Paneer', qty: 0.06, unit: 'kg' },
    { ing: 'Onion', qty: 0.015, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.01, unit: 'kg' },
    { ing: 'Schezwan Sauce', qty: 0.015, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Paneer Fried Momo': [
    { ing: 'Momo Wrapper', qty: 8, unit: 'piece' },
    { ing: 'Paneer', qty: 0.06, unit: 'kg' },
    { ing: 'Onion', qty: 0.015, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.01, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.03, unit: 'litre' },
    { ing: 'Schezwan Sauce', qty: 0.015, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Paneer Kurkure Momo': [
    { ing: 'Momo Wrapper', qty: 8, unit: 'piece' },
    { ing: 'Paneer', qty: 0.06, unit: 'kg' },
    { ing: 'Cornflour', qty: 0.02, unit: 'kg' },
    { ing: 'Onion', qty: 0.015, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.05, unit: 'litre' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Chilli Paneer Momo': [
    { ing: 'Momo Wrapper', qty: 8, unit: 'piece' },
    { ing: 'Paneer', qty: 0.08, unit: 'kg' },
    { ing: 'Onion', qty: 0.03, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.04, unit: 'litre' },
    { ing: 'Schezwan Sauce', qty: 0.03, unit: 'kg' },
    { ing: 'Soy Sauce', qty: 0.005, unit: 'litre' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Chilli Paneer Fried Momo': [
    { ing: 'Momo Wrapper', qty: 8, unit: 'piece' },
    { ing: 'Paneer', qty: 0.08, unit: 'kg' },
    { ing: 'Onion', qty: 0.03, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.05, unit: 'litre' },
    { ing: 'Schezwan Sauce', qty: 0.03, unit: 'kg' },
    { ing: 'Soy Sauce', qty: 0.005, unit: 'litre' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],

  'Dry Manchurian': [
    { ing: 'Cabbage', qty: 0.08, unit: 'kg' },
    { ing: 'Onion', qty: 0.04, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Cornflour', qty: 0.025, unit: 'kg' },
    { ing: 'Maida (Refined Flour)', qty: 0.02, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.04, unit: 'litre' },
    { ing: 'Schezwan Sauce', qty: 0.025, unit: 'kg' },
    { ing: 'Soy Sauce', qty: 0.005, unit: 'litre' },
    { ing: 'Garlic', qty: 0.005, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Gravy Manchurian': [
    { ing: 'Cabbage', qty: 0.08, unit: 'kg' },
    { ing: 'Onion', qty: 0.04, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Cornflour', qty: 0.03, unit: 'kg' },
    { ing: 'Maida (Refined Flour)', qty: 0.02, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.04, unit: 'litre' },
    { ing: 'Schezwan Sauce', qty: 0.025, unit: 'kg' },
    { ing: 'Soy Sauce', qty: 0.01, unit: 'litre' },
    { ing: 'Garlic', qty: 0.005, unit: 'kg' },
    { ing: 'Tomato', qty: 0.04, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],

  'Paneer Cheese Lolipop': [
    { ing: 'Paneer', qty: 0.08, unit: 'kg' },
    { ing: 'Cheese Slice', qty: 1, unit: 'piece' },
    { ing: 'Cornflour', qty: 0.02, unit: 'kg' },
    { ing: 'Maida (Refined Flour)', qty: 0.015, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.04, unit: 'litre' },
    { ing: 'Chaat Masala', qty: 0.002, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.002, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Paneer Chilli': [
    { ing: 'Paneer', qty: 0.1, unit: 'kg' },
    { ing: 'Onion', qty: 0.04, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.04, unit: 'kg' },
    { ing: 'Cornflour', qty: 0.02, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.04, unit: 'litre' },
    { ing: 'Schezwan Sauce', qty: 0.03, unit: 'kg' },
    { ing: 'Soy Sauce', qty: 0.005, unit: 'litre' },
    { ing: 'Garlic', qty: 0.005, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],

  'Tikki Burger': [
    { ing: 'Burger Bun', qty: 1, unit: 'piece' },
    { ing: 'Aloo Tikki Patty', qty: 1, unit: 'piece' },
    { ing: 'Onion', qty: 0.01, unit: 'kg' },
    { ing: 'Lettuce', qty: 0.005, unit: 'kg' },
    { ing: 'Mayonnaise', qty: 0.01, unit: 'kg' },
    { ing: 'Tomato Ketchup', qty: 0.01, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Dubble Deck Burger': [
    { ing: 'Burger Bun', qty: 2, unit: 'piece' },
    { ing: 'Aloo Tikki Patty', qty: 2, unit: 'piece' },
    { ing: 'Cheese Slice', qty: 1, unit: 'piece' },
    { ing: 'Onion', qty: 0.015, unit: 'kg' },
    { ing: 'Lettuce', qty: 0.01, unit: 'kg' },
    { ing: 'Mayonnaise', qty: 0.015, unit: 'kg' },
    { ing: 'Tomato Ketchup', qty: 0.015, unit: 'kg' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'KFC Style Paneer Burger': [
    { ing: 'Burger Bun', qty: 1, unit: 'piece' },
    { ing: 'Paneer', qty: 0.05, unit: 'kg' },
    { ing: 'Cornflour', qty: 0.01, unit: 'kg' },
    { ing: 'Maida (Refined Flour)', qty: 0.01, unit: 'kg' },
    { ing: 'Lettuce', qty: 0.01, unit: 'kg' },
    { ing: 'Mayonnaise', qty: 0.015, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.02, unit: 'litre' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
  'Paneer Tikki Burger': [
    { ing: 'Burger Bun', qty: 1, unit: 'piece' },
    { ing: 'Paneer', qty: 0.05, unit: 'kg' },
    { ing: 'Onion', qty: 0.01, unit: 'kg' },
    { ing: 'Lettuce', qty: 0.005, unit: 'kg' },
    { ing: 'Mayonnaise', qty: 0.01, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.01, unit: 'litre' },
    { ing: 'Disposable Plate', qty: 1, unit: 'piece' },
  ],
};

// ────────────────────────────────────────────────────────
// MAIN
// ────────────────────────────────────────────────────────
async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to MongoDB\n');

  const rid = new mongoose.Types.ObjectId(RESTAURANT_ID);

  // ── 1. Restaurant doc updates ──
  console.log('━━ 1. Restaurant doc ━━');
  const restaurant = await Restaurant.findById(rid);
  if (!restaurant) {
    console.error(`Restaurant ${RESTAURANT_ID} not found.`);
    process.exit(1);
  }
  let restaurantDirty = false;
  if (restaurant.address !== 'Opp. Indian Flag, Nehru Park, Rani Talab') {
    restaurant.address = 'Opp. Indian Flag, Nehru Park, Rani Talab';
    restaurantDirty = true;
  }
  if (restaurant.city !== 'Jind') { restaurant.city = 'Jind'; restaurantDirty = true; }
  if (restaurant.state !== 'Haryana') { restaurant.state = 'Haryana'; restaurantDirty = true; }
  if (!restaurant.plan.isActive) {
    restaurant.plan.isActive = true;
    restaurant.plan.activatedAt = new Date();
    restaurant.plan.activatedBy = 'onboard-tea-heaven-script';
    restaurantDirty = true;
  }
  if (restaurantDirty) {
    await restaurant.save();
    console.log('  UPDATE  address + plan activated');
  } else {
    console.log('  SKIP    already up-to-date');
  }

  // ── 2. Counter table + QR ──
  console.log('\n━━ 2. Counter Table (single QR, per-customer sessions) ━━');
  let counter = await Table.findOne({ restaurantId: rid, tableType: 'counter' });
  if (!counter) {
    const token = generateTableToken();
    const qrUrl = getQrUrlForToken(RESTAURANT_ID, token, restaurant.slug, 'counter');
    counter = await Table.create({
      restaurantId: rid,
      tableType: 'counter',
      tableNumber: 0,
      label: 'Counter Pickup',
      qrToken: token,
      qrUrl,
      isActive: true,
      orderingEnabled: true,
      capacity: 1,
    });
    console.log(`  ADD     token=${token}`);
    console.log(`          url=${qrUrl}`);
  } else {
    console.log(`  SKIP    counter exists (qrToken=${counter.qrToken})`);
    console.log(`          url=${counter.qrUrl}`);
  }

  // ── 3. Ingredient categories ──
  console.log('\n━━ 3. Ingredient Categories ━━');
  const catMap = {};
  for (const c of INGREDIENT_CATEGORIES) {
    let doc = await IngredientCategory.findOne({ restaurantId: rid, name: c.name });
    if (!doc) {
      doc = await IngredientCategory.create({ restaurantId: rid, name: c.name, sortOrder: c.sortOrder });
      console.log(`  ADD     ${c.name}`);
    } else {
      console.log(`  SKIP    ${c.name}`);
    }
    catMap[c.name] = doc._id;
  }

  // ── 4. Ingredients ──
  console.log('\n━━ 4. Ingredients ━━');
  const ingMap = {};
  let ingAdded = 0;
  for (const ing of INGREDIENTS) {
    let doc = await Ingredient.findOne({ restaurantId: rid, name: ing.name });
    if (!doc) {
      doc = await Ingredient.create({
        restaurantId: rid,
        name: ing.name,
        unit: ing.unit,
        currentStock: ing.currentStock,
        minimumStock: ing.minimumStock,
        costPerUnit: ing.costPerUnit,
        category: ing.category,
        categoryId: catMap[ing.catName] || null,
        isActive: true,
      });
      console.log(`  ADD     ${ing.name.padEnd(28)} ${ing.currentStock} ${ing.unit} @ ₹${ing.costPerUnit}/${ing.unit}`);
      ingAdded++;
    } else {
      console.log(`  SKIP    ${ing.name}`);
    }
    ingMap[ing.name] = doc._id;
  }

  // ── 5. Menu items ──
  console.log('\n━━ 5. Menu Items ━━');
  const menuItemMap = {};
  let menuAdded = 0;
  for (const item of MENU) {
    let doc = await MenuItem.findOne({ restaurantId: rid, category: item.category, name: item.name });
    if (!doc) {
      const payload = {
        restaurantId: rid,
        category: item.category,
        name: item.name,
        description: item.description,
        price: item.price,
        imageUrl: item.imageUrl,
        isVeg: true,
        isAvailable: true,
        availabilityMode: 'auto',
        prepTime: item.prepTime || 10,
        stationName: item.stationName,
        sortOrder: item.sortOrder || 0,
        spiceLevel: item.spiceLevel || 'none',
        isChefSpecial: item.isChefSpecial || false,
        isManualBestseller: item.isManualBestseller || false,
        courseOrder: 3,
      };
      if (item.priceVariants) {
        payload.priceVariants = item.priceVariants;
        payload.variantType = item.variantType;
      }
      doc = await MenuItem.create(payload);
      const variants = item.priceVariants ? ` (${item.priceVariants.map(v => `${v.label}:₹${v.price}`).join(', ')})` : '';
      console.log(`  ADD     ${item.category.padEnd(10)} ${item.name.padEnd(28)} ₹${item.price}${variants}`);
      menuAdded++;
    } else {
      console.log(`  SKIP    ${item.name}`);
    }
    menuItemMap[item.name] = doc._id;
  }

  // ── 6. Recipes ──
  console.log('\n━━ 6. Recipes ━━');
  let recipeAdded = 0;
  let recipeWarnings = 0;
  for (const [menuName, recipeIngredients] of Object.entries(RECIPES)) {
    const menuItemId = menuItemMap[menuName];
    if (!menuItemId) {
      console.log(`  WARN    no menu item "${menuName}"`);
      recipeWarnings++;
      continue;
    }
    const exists = await Recipe.findOne({ restaurantId: rid, menuItemId }).lean();
    if (exists) {
      console.log(`  SKIP    ${menuName}`);
      continue;
    }
    const ingredients = [];
    for (const r of recipeIngredients) {
      const ingId = ingMap[r.ing];
      if (!ingId) {
        console.log(`  WARN    "${menuName}": ingredient "${r.ing}" not found`);
        recipeWarnings++;
        continue;
      }
      ingredients.push({ ingredientId: ingId, quantity: r.qty, unit: r.unit });
    }
    if (ingredients.length === 0) {
      console.log(`  WARN    "${menuName}": no ingredients matched, skipping`);
      recipeWarnings++;
      continue;
    }
    await Recipe.create({ restaurantId: rid, menuItemId, ingredients, yield: 1 });
    console.log(`  ADD     ${menuName} (${ingredients.length} ingredients)`);
    recipeAdded++;
  }

  // ── Summary ──
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('Tea Heaven onboarding complete');
  console.log(`  Categories:    ${INGREDIENT_CATEGORIES.length}`);
  console.log(`  Ingredients:   ${ingAdded} new / ${INGREDIENTS.length} total`);
  console.log(`  Menu items:    ${menuAdded} new / ${MENU.length} total`);
  console.log(`  Recipes:       ${recipeAdded} new / ${Object.keys(RECIPES).length} total`);
  if (recipeWarnings) console.log(`  Recipe warns:  ${recipeWarnings}`);
  console.log(`  Counter QR:    ${counter.qrUrl}`);
  console.log(`  Plan active:   ${restaurant.plan.isActive}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
