/**
 * Full onboarding for Misal Mantra — restaurant ID 6a0e8bdc35155700d62aef1a
 * Source: physical menu card (red booklet with MISALS / SNACKS / PAV BHAJI / COMBO / MAGGI / HOT & COLD / MEAL / DAL & RICE)
 *         + ~31 dish photos uploaded from owner-provided Zomato exports to R2 via prod /upload-photo endpoint.
 *
 * Usage from server/:
 *   node --env-file=.env src/scripts/onboard-misal-mantra.js
 *
 * Idempotent — safe to re-run, skips existing docs.
 *
 * Price handling (from menu card markings):
 *   - MISALS items 1-9: block-bracket "+10" override applied
 *   - SNACKS items 19-29: individual handwritten overrides applied
 *   - PAV BHAJI items 30-36: block-bracket "+10" override applied
 *   - PAV BHAJI item 37: individual handwritten 15 override (printed 19)
 *   - COMBO items 38-40: individual +10 overrides; #41 = 24
 *   - MAGGI items 42-47: block "+5" override applied
 *   - HOT & COLD 48-58, 95: printed (no clear corrections); #94 Cold Coffee skipped (struck)
 *   - MEAL 59-75, 97: printed; #96 Veg Kolhapuri skipped (struck)
 *   - DAL & RICE 76-93: printed except #91 Paneer Schezwan Tawa Pulao = 250 (handwritten override)
 *   - Extras 11-18: individual handwritten where present (#11 Extra Pav = 8; #18 Extra Puri = 20)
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

const RESTAURANT_ID = '6a0e8bdc35155700d62aef1a';

// ────────────────────────────────────────────────────────
// R2-hosted dish images (uploaded by /tmp/upload-misal-images.mjs)
// ────────────────────────────────────────────────────────
const R2 = {
  poha:               'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/d0fdace9-19b0-4ced-b7e0-d950c347db2d.webp',
  pohaTarri:          'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/068bf9b5-d0c6-4281-b902-8d17b4b28aaa.webp',
  puneriMisal:        'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/d61530c6-b867-4a87-b35e-732e168722e4.webp',
  puneriMisalAlt:     'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/b2821074-c278-4783-8011-4b4fa9c41324.webp',
  kolhapuriMisal:     'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/059a6ab5-a893-4b7b-aada-818bc3d2a206.webp',
  kolhapuriMisalAlt:  'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/b326a6fc-3907-4dc9-ab66-8d789f408f07.webp',
  misalDahi:          'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/0f4a4b69-c987-4686-9e2b-826fccae5f18.webp',
  misalPlate:         'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/ace24a85-09e3-450f-923b-8be1f711f4b8.webp',
  misalPlateAlt:      'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/3d89cd8b-daed-4068-92ed-ccb9594fcf24.webp',
  misalSteel:         'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/dd651ee1-d806-4c9f-a67d-2237843da923.webp',
  vadaPav:            'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/743784fe-f9a2-48b2-a686-23a9834a662a.webp',
  vadaPavAlt:         'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/2ec604b7-cc6b-44e7-a534-c2231329acaa.webp',
  batataVada:         'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/7a50be7c-b79a-426d-8ead-b96b6a5aad43.webp',
  kandaBhaji:         'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/f96f4319-87bc-42d2-ad88-920e9a13a8a0.webp',
  fingerChips:        'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/35b0a1c1-fc18-48e6-bfd2-9d1cb2ce73ee.webp',
  sabudanaKhichdi:    'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/a97f7804-b45d-4e6a-bf5e-d43e6ff66037.webp',
  sabudanaKhichdiAlt: 'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/fe2af833-9f2f-4d71-ac1c-56f5914bfed2.webp',
  pavBhaji:           'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/3337d58c-2273-4d45-a45c-cdff5c255cc8.webp',
  pavBhajiSquare:     'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/8667863a-5bac-4e49-b5dc-a17090883cad.webp',
  pavBhajiSmall:      'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/2b5e03e2-c9cd-47f9-b359-122de12683bd.webp',
  amulButterPb:       'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/95bf82a5-7c39-427c-a7a9-027183848737.webp',
  paneerButterPb:     'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/0c04a0b7-770c-4cca-8f29-444e2f7e9885.webp',
  puriBhaji:          'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/fe09baf0-0c39-49d4-9bd7-e0fd3dc0d530.webp',
  puriBhajiAlt:       'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/aa99a3f1-4660-4fb0-acf7-a3083f8fdfd7.jpg',
  alooRassa:          'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/3ce6a168-bf70-495f-abab-dd8b6ca71c0b.webp',
  cholePuri:          'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/a36d9e7f-c5f9-4937-b819-0905b9147a8f.webp',
  lassi:              'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/90149160-3e85-41da-a0ab-5a193b0a4b5e.webp',
  dalFry:             'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/5871a3f9-9ae2-4c87-b986-f11ebd622c32.webp',
  rice:               'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/a997fb0d-3d09-4631-bd28-7adc36f0de32.webp',
  combo:              'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/ba1b527c-a55a-40b7-8b4c-409b0750f9ed.webp',
  comboThumb:         'https://pub-6bd225f5416842cab17cdb9c6b14df7d.r2.dev/uploads/f7f65199-0ee0-4de6-8857-66b57a7daf94.webp',
};

// ────────────────────────────────────────────────────────
// Ingredient categories
// ────────────────────────────────────────────────────────
const INGREDIENT_CATEGORIES = [
  { name: 'Beverage Base', sortOrder: 0 },
  { name: 'Dairy', sortOrder: 1 },
  { name: 'Produce', sortOrder: 2 },
  { name: 'Legumes & Sprouts', sortOrder: 3 },
  { name: 'Grains & Dry Goods', sortOrder: 4 },
  { name: 'Spices & Masalas', sortOrder: 5 },
  { name: 'Sauces & Syrups', sortOrder: 6 },
  { name: 'Bakery', sortOrder: 7 },
  { name: 'Beverages (Packaged)', sortOrder: 8 },
  { name: 'Packaging', sortOrder: 9 },
];

// ────────────────────────────────────────────────────────
// Ingredients — Maharashtrian misal/pav-bhaji house staples
// ────────────────────────────────────────────────────────
const INGREDIENTS = [
  // Beverage Base
  { name: 'Tea Leaves (CTC)', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 350, category: 'Beverages', catName: 'Beverage Base' },
  { name: 'Nescafe Coffee Powder', unit: 'kg', currentStock: 1, minimumStock: 0.25, costPerUnit: 1200, category: 'Beverages', catName: 'Beverage Base' },
  { name: 'Drinking Water', unit: 'litre', currentStock: 80, minimumStock: 20, costPerUnit: 2, category: 'Beverages', catName: 'Beverage Base' },

  // Dairy
  { name: 'Milk', unit: 'litre', currentStock: 40, minimumStock: 10, costPerUnit: 65, category: 'Dairy', catName: 'Dairy' },
  { name: 'Curd (Dahi)', unit: 'kg', currentStock: 5, minimumStock: 1, costPerUnit: 90, category: 'Dairy', catName: 'Dairy' },
  { name: 'Butter (Amul)', unit: 'kg', currentStock: 4, minimumStock: 1, costPerUnit: 550, category: 'Dairy', catName: 'Dairy' },
  { name: 'Paneer', unit: 'kg', currentStock: 5, minimumStock: 1, costPerUnit: 320, category: 'Dairy', catName: 'Dairy' },
  { name: 'Cheese Slice (Amul)', unit: 'piece', currentStock: 60, minimumStock: 20, costPerUnit: 12, category: 'Dairy', catName: 'Dairy' },

  // Produce
  { name: 'Onion (Kanda)', unit: 'kg', currentStock: 25, minimumStock: 8, costPerUnit: 30, category: 'Produce', catName: 'Produce' },
  { name: 'Tomato', unit: 'kg', currentStock: 15, minimumStock: 5, costPerUnit: 40, category: 'Produce', catName: 'Produce' },
  { name: 'Potato (Batata)', unit: 'kg', currentStock: 30, minimumStock: 10, costPerUnit: 30, category: 'Produce', catName: 'Produce' },
  { name: 'Capsicum', unit: 'kg', currentStock: 3, minimumStock: 1, costPerUnit: 60, category: 'Produce', catName: 'Produce' },
  { name: 'Green Chilli', unit: 'kg', currentStock: 1, minimumStock: 0.3, costPerUnit: 80, category: 'Produce', catName: 'Produce' },
  { name: 'Ginger (Adrak)', unit: 'kg', currentStock: 1, minimumStock: 0.3, costPerUnit: 80, category: 'Produce', catName: 'Produce' },
  { name: 'Garlic (Lehsun)', unit: 'kg', currentStock: 1, minimumStock: 0.3, costPerUnit: 200, category: 'Produce', catName: 'Produce' },
  { name: 'Coriander Leaves', unit: 'bunch', currentStock: 30, minimumStock: 8, costPerUnit: 10, category: 'Produce', catName: 'Produce' },
  { name: 'Lemon (Nimbu)', unit: 'piece', currentStock: 100, minimumStock: 30, costPerUnit: 4, category: 'Produce', catName: 'Produce' },
  { name: 'Cabbage', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 35, category: 'Produce', catName: 'Produce' },

  // Legumes & Sprouts
  { name: 'Matki (Sprouted Moth Bean)', unit: 'kg', currentStock: 10, minimumStock: 3, costPerUnit: 120, category: 'Other', catName: 'Legumes & Sprouts' },
  { name: 'Green Peas (Matar)', unit: 'kg', currentStock: 5, minimumStock: 1.5, costPerUnit: 70, category: 'Other', catName: 'Legumes & Sprouts' },
  { name: 'Chickpeas (Chole)', unit: 'kg', currentStock: 5, minimumStock: 1.5, costPerUnit: 90, category: 'Other', catName: 'Legumes & Sprouts' },
  { name: 'Toor Dal', unit: 'kg', currentStock: 8, minimumStock: 2, costPerUnit: 130, category: 'Other', catName: 'Legumes & Sprouts' },
  { name: 'Moong Dal', unit: 'kg', currentStock: 3, minimumStock: 1, costPerUnit: 120, category: 'Other', catName: 'Legumes & Sprouts' },

  // Grains & Dry Goods
  { name: 'Basmati Rice', unit: 'kg', currentStock: 20, minimumStock: 5, costPerUnit: 110, category: 'Dry Goods', catName: 'Grains & Dry Goods' },
  { name: 'Wheat Flour (Atta)', unit: 'kg', currentStock: 15, minimumStock: 5, costPerUnit: 45, category: 'Dry Goods', catName: 'Grains & Dry Goods' },
  { name: 'Maida (Refined Flour)', unit: 'kg', currentStock: 8, minimumStock: 2, costPerUnit: 40, category: 'Dry Goods', catName: 'Grains & Dry Goods' },
  { name: 'Besan (Gram Flour)', unit: 'kg', currentStock: 6, minimumStock: 2, costPerUnit: 90, category: 'Dry Goods', catName: 'Grains & Dry Goods' },
  { name: 'Sabudana (Sago)', unit: 'kg', currentStock: 4, minimumStock: 1, costPerUnit: 110, category: 'Dry Goods', catName: 'Grains & Dry Goods' },
  { name: 'Farsan (Mixed)', unit: 'kg', currentStock: 4, minimumStock: 1, costPerUnit: 220, category: 'Dry Goods', catName: 'Grains & Dry Goods' },
  { name: 'Sev', unit: 'kg', currentStock: 3, minimumStock: 0.5, costPerUnit: 240, category: 'Dry Goods', catName: 'Grains & Dry Goods' },
  { name: 'Papad (Plain)', unit: 'piece', currentStock: 100, minimumStock: 30, costPerUnit: 3, category: 'Dry Goods', catName: 'Grains & Dry Goods' },
  { name: 'Cornflour', unit: 'kg', currentStock: 2, minimumStock: 0.5, costPerUnit: 70, category: 'Dry Goods', catName: 'Grains & Dry Goods' },
  { name: 'Maggi Noodles', unit: 'pack', currentStock: 60, minimumStock: 20, costPerUnit: 14, category: 'Dry Goods', catName: 'Grains & Dry Goods' },
  { name: 'Maggi Tastemaker', unit: 'piece', currentStock: 60, minimumStock: 20, costPerUnit: 2, category: 'Dry Goods', catName: 'Grains & Dry Goods' },
  { name: 'Roasted Peanuts', unit: 'kg', currentStock: 3, minimumStock: 1, costPerUnit: 180, category: 'Dry Goods', catName: 'Grains & Dry Goods' },

  // Spices & Masalas
  { name: 'Salt', unit: 'kg', currentStock: 3, minimumStock: 1, costPerUnit: 20, category: 'Spices', catName: 'Spices & Masalas' },
  { name: 'Sugar', unit: 'kg', currentStock: 15, minimumStock: 4, costPerUnit: 45, category: 'Spices', catName: 'Spices & Masalas' },
  { name: 'Turmeric (Haldi)', unit: 'kg', currentStock: 0.5, minimumStock: 0.1, costPerUnit: 300, category: 'Spices', catName: 'Spices & Masalas' },
  { name: 'Red Chilli Powder', unit: 'kg', currentStock: 1, minimumStock: 0.2, costPerUnit: 280, category: 'Spices', catName: 'Spices & Masalas' },
  { name: 'Cumin Seeds (Jeera)', unit: 'kg', currentStock: 0.5, minimumStock: 0.1, costPerUnit: 400, category: 'Spices', catName: 'Spices & Masalas' },
  { name: 'Mustard Seeds (Rai)', unit: 'kg', currentStock: 0.3, minimumStock: 0.1, costPerUnit: 250, category: 'Spices', catName: 'Spices & Masalas' },
  { name: 'Garam Masala', unit: 'kg', currentStock: 0.3, minimumStock: 0.1, costPerUnit: 380, category: 'Spices', catName: 'Spices & Masalas' },
  { name: 'Pav Bhaji Masala', unit: 'kg', currentStock: 1, minimumStock: 0.2, costPerUnit: 400, category: 'Spices', catName: 'Spices & Masalas' },
  { name: 'Misal Masala (Kala Goda)', unit: 'kg', currentStock: 1, minimumStock: 0.2, costPerUnit: 450, category: 'Spices', catName: 'Spices & Masalas' },
  { name: 'Chaat Masala', unit: 'kg', currentStock: 0.5, minimumStock: 0.1, costPerUnit: 250, category: 'Spices', catName: 'Spices & Masalas' },
  { name: 'Cardamom (Elaichi)', unit: 'g', currentStock: 100, minimumStock: 30, costPerUnit: 4, category: 'Spices', catName: 'Spices & Masalas' },
  { name: 'Hing (Asafoetida)', unit: 'g', currentStock: 100, minimumStock: 20, costPerUnit: 6, category: 'Spices', catName: 'Spices & Masalas' },

  // Sauces & Syrups
  { name: 'Tomato Ketchup', unit: 'kg', currentStock: 4, minimumStock: 1, costPerUnit: 90, category: 'Other', catName: 'Sauces & Syrups' },
  { name: 'Schezwan Sauce', unit: 'kg', currentStock: 3, minimumStock: 0.8, costPerUnit: 180, category: 'Other', catName: 'Sauces & Syrups' },
  { name: 'Soy Sauce', unit: 'litre', currentStock: 2, minimumStock: 0.5, costPerUnit: 120, category: 'Other', catName: 'Sauces & Syrups' },
  { name: 'Cooking Oil', unit: 'litre', currentStock: 25, minimumStock: 8, costPerUnit: 140, category: 'Oils', catName: 'Sauces & Syrups' },
  { name: 'Rose Syrup', unit: 'ml', currentStock: 500, minimumStock: 150, costPerUnit: 0.5, category: 'Beverages', catName: 'Sauces & Syrups' },

  // Bakery
  { name: 'Pav (Ladi Pav)', unit: 'piece', currentStock: 300, minimumStock: 100, costPerUnit: 5, category: 'Bakery', catName: 'Bakery' },
  { name: 'Puri (Atta)', unit: 'piece', currentStock: 200, minimumStock: 60, costPerUnit: 4, category: 'Bakery', catName: 'Bakery' },

  // Beverages (Packaged)
  { name: 'Cold Drink Bottle 250ml', unit: 'piece', currentStock: 60, minimumStock: 20, costPerUnit: 18, category: 'Beverages', catName: 'Beverages (Packaged)' },
  { name: 'Cold Drink Bottle 125ml', unit: 'piece', currentStock: 60, minimumStock: 20, costPerUnit: 8, category: 'Beverages', catName: 'Beverages (Packaged)' },
  { name: 'ThumsUp 200ml Bottle', unit: 'piece', currentStock: 50, minimumStock: 15, costPerUnit: 10, category: 'Beverages', catName: 'Beverages (Packaged)' },
  { name: 'Bisleri 500ml', unit: 'piece', currentStock: 50, minimumStock: 15, costPerUnit: 6, category: 'Beverages', catName: 'Beverages (Packaged)' },
  { name: 'Bisleri 1L', unit: 'piece', currentStock: 40, minimumStock: 10, costPerUnit: 12, category: 'Beverages', catName: 'Beverages (Packaged)' },

  // Packaging
  { name: 'Disposable Plate', unit: 'piece', currentStock: 500, minimumStock: 150, costPerUnit: 2, category: 'Other', catName: 'Packaging' },
  { name: 'Disposable Cup (180ml)', unit: 'piece', currentStock: 500, minimumStock: 150, costPerUnit: 1.5, category: 'Other', catName: 'Packaging' },
  { name: 'Disposable Glass (Lassi)', unit: 'piece', currentStock: 200, minimumStock: 60, costPerUnit: 3, category: 'Other', catName: 'Packaging' },
  { name: 'Tissue Paper', unit: 'piece', currentStock: 1500, minimumStock: 400, costPerUnit: 0.2, category: 'Other', catName: 'Packaging' },
];

// ────────────────────────────────────────────────────────
// MENU ITEMS (93 items across 9 categories)
// ────────────────────────────────────────────────────────
const MENU = [
  // ─── MISALS (block +10 to printed prices for items 1-9; #10 stays at 150) ───
  { name: 'Puneri Misal Pav (Less Spicy)',         category: 'Misals', price: 100, imageUrl: R2.puneriMisal, stationName: 'Misal Counter', prepTime: 8, sortOrder: 1, spiceLevel: 'mild' },
  { name: 'Puneri Dahi Misal Pav (Less Spicy)',    category: 'Misals', price: 130, imageUrl: R2.misalDahi,   stationName: 'Misal Counter', prepTime: 8, sortOrder: 2, spiceLevel: 'mild' },
  { name: 'Puneri Cheese Misal Pav (Less Spicy)',  category: 'Misals', price: 140, imageUrl: R2.puneriMisalAlt, stationName: 'Misal Counter', prepTime: 9, sortOrder: 3, spiceLevel: 'mild' },
  { name: 'Puneri Only Misal (Less Spicy)',        category: 'Misals', price: 90,  imageUrl: R2.puneriMisal, stationName: 'Misal Counter', prepTime: 7, sortOrder: 4, spiceLevel: 'mild' },
  { name: 'Kolhapuri Misal Pav (Spicy)',           category: 'Misals', price: 100, imageUrl: R2.kolhapuriMisal, stationName: 'Misal Counter', prepTime: 8, sortOrder: 5, spiceLevel: 'hot', isManualBestseller: true },
  { name: 'Kolhapuri Dahi Misal Pav (Spicy)',      category: 'Misals', price: 130, imageUrl: R2.misalDahi,   stationName: 'Misal Counter', prepTime: 8, sortOrder: 6, spiceLevel: 'hot' },
  { name: 'Kolhapuri Cheese Misal Pav (Spicy)',    category: 'Misals', price: 140, imageUrl: R2.kolhapuriMisalAlt, stationName: 'Misal Counter', prepTime: 9, sortOrder: 7, spiceLevel: 'hot' },
  { name: 'Only Kolhapuri Misal (Spicy)',          category: 'Misals', price: 90,  imageUrl: R2.kolhapuriMisal, stationName: 'Misal Counter', prepTime: 7, sortOrder: 8, spiceLevel: 'hot' },
  { name: 'Fry Kolhapuri Tadka Misal (Spicy)',     category: 'Misals', price: 160, imageUrl: R2.misalSteel, stationName: 'Misal Counter', prepTime: 10, sortOrder: 9, spiceLevel: 'hot', isChefSpecial: true },
  { name: 'Jain Misal Pav (AP Your Choice)',       category: 'Misals', price: 150, imageUrl: R2.misalPlate,  stationName: 'Misal Counter', prepTime: 9, sortOrder: 10, spiceLevel: 'medium', isJain: true,
    description: 'Available per your spice preference (Less Spicy or Spicy)' },

  // ─── EXTRAS (add-ons; sold as standalone items in the dashboard) ───
  { name: 'Extra Pav (1 Pc)',                       category: 'Extras', price: 8,  stationName: 'Misal Counter', prepTime: 1, sortOrder: 1 },
  { name: 'Extra Pav Butter Fry (1 Pc)',            category: 'Extras', price: 10, stationName: 'Misal Counter', prepTime: 2, sortOrder: 2 },
  { name: 'Extra Rassa (1 Katori)',                 category: 'Extras', price: 20, stationName: 'Misal Counter', prepTime: 1, sortOrder: 3 },
  { name: 'Extra Farsan (1 Katori)',                category: 'Extras', price: 30, stationName: 'Misal Counter', prepTime: 1, sortOrder: 4 },
  { name: 'Extra Butter',                           category: 'Extras', price: 15, stationName: 'Misal Counter', prepTime: 1, sortOrder: 5 },
  { name: 'Extra Cheese',                           category: 'Extras', price: 20, stationName: 'Misal Counter', prepTime: 1, sortOrder: 6 },
  { name: 'Extra Dahi (1 Katori)',                  category: 'Extras', price: 30, stationName: 'Misal Counter', prepTime: 1, sortOrder: 7 },
  { name: 'Extra Puri (2 Pcs)',                     category: 'Extras', price: 20, stationName: 'Kitchen', prepTime: 3, sortOrder: 8 },

  // ─── SNACKS (handwritten corrections applied) ───
  { name: 'Poha',                                   category: 'Snacks', price: 45,  imageUrl: R2.poha,         stationName: 'Kitchen', prepTime: 6, sortOrder: 1 },
  { name: 'Poha with Tarri',                        category: 'Snacks', price: 65,  imageUrl: R2.pohaTarri,    stationName: 'Kitchen', prepTime: 7, sortOrder: 2 },
  { name: 'Batata Vada (1 Pc)',                     category: 'Snacks', price: 20,  imageUrl: R2.batataVada,   stationName: 'Kitchen', prepTime: 5, sortOrder: 3 },
  { name: 'Vada Pav (1 Pc)',                        category: 'Snacks', price: 25,  imageUrl: R2.vadaPav,      stationName: 'Kitchen', prepTime: 5, sortOrder: 4 },
  { name: 'Batata Bhaji',                           category: 'Snacks', price: 100, imageUrl: R2.kandaBhaji,   stationName: 'Kitchen', prepTime: 8, sortOrder: 5 },
  { name: 'Kanda Bhaji',                            category: 'Snacks', price: 100, imageUrl: R2.kandaBhaji,   stationName: 'Kitchen', prepTime: 8, sortOrder: 6 },
  { name: 'Finger Chips',                           category: 'Snacks', price: 100, imageUrl: R2.fingerChips,  stationName: 'Kitchen', prepTime: 8, sortOrder: 7 },
  { name: 'Peri Peri Finger Chips',                 category: 'Snacks', price: 120, imageUrl: R2.fingerChips,  stationName: 'Kitchen', prepTime: 9, sortOrder: 8, spiceLevel: 'medium' },
  { name: 'Masala Papad',                           category: 'Snacks', price: 60,  stationName: 'Kitchen', prepTime: 3, sortOrder: 9 },
  { name: 'Fry Papad',                              category: 'Snacks', price: 35,  stationName: 'Kitchen', prepTime: 2, sortOrder: 10 },
  { name: 'Sabudana Khichdi with Dahi',             category: 'Snacks', price: 100, imageUrl: R2.sabudanaKhichdi, stationName: 'Kitchen', prepTime: 10, sortOrder: 11 },

  // ─── PAV BHAJI (block +10 to printed prices for 30-36; #37 individual) ───
  { name: 'Cheese Butter Pav Bhaji',                category: 'Pav Bhaji', price: 180, imageUrl: R2.amulButterPb,   stationName: 'Kitchen', prepTime: 10, sortOrder: 1 },
  { name: 'Amul Butter Pav Bhaji',                  category: 'Pav Bhaji', price: 160, imageUrl: R2.amulButterPb,   stationName: 'Kitchen', prepTime: 10, sortOrder: 2, isManualBestseller: true },
  { name: 'Kolhapuri Pav Bhaji',                    category: 'Pav Bhaji', price: 160, imageUrl: R2.pavBhajiSquare, stationName: 'Kitchen', prepTime: 10, sortOrder: 3, spiceLevel: 'hot' },
  { name: 'Paneer Butter Pav Bhaji',                category: 'Pav Bhaji', price: 160, imageUrl: R2.paneerButterPb, stationName: 'Kitchen', prepTime: 10, sortOrder: 4 },
  { name: 'Pav Bhaji',                              category: 'Pav Bhaji', price: 140, imageUrl: R2.pavBhaji,       stationName: 'Kitchen', prepTime: 9, sortOrder: 5 },
  { name: 'Only Bhaji',                             category: 'Pav Bhaji', price: 120, imageUrl: R2.pavBhajiSmall,  stationName: 'Kitchen', prepTime: 8, sortOrder: 6 },
  { name: 'Jain Amul Butter Pav Bhaji (APO)',       category: 'Pav Bhaji', price: 190, imageUrl: R2.amulButterPb,   stationName: 'Kitchen', prepTime: 11, sortOrder: 7, isJain: true,
    description: 'Available per order — without onion/garlic' },
  { name: 'Pav Amul Butter Fry (1 Pc)',             category: 'Pav Bhaji', price: 15,  stationName: 'Kitchen', prepTime: 2, sortOrder: 8 },

  // ─── COMBO (individual handwritten corrections) ───
  { name: 'Puri Bhaji Combo',                       category: 'Combo', price: 130, imageUrl: R2.puriBhaji,    stationName: 'Kitchen', prepTime: 10, sortOrder: 1,
    description: 'Aloo Jeera + 5 Puri' },
  { name: 'Aloo Rassa Puri Combo',                  category: 'Combo', price: 150, imageUrl: R2.alooRassa,    stationName: 'Kitchen', prepTime: 11, sortOrder: 2,
    description: 'Aloo Rassa + 5 Puri' },
  { name: 'Chole Puri Combo',                       category: 'Combo', price: 160, imageUrl: R2.cholePuri,    stationName: 'Kitchen', prepTime: 11, sortOrder: 3,
    description: 'Chole Masala + 5 Puri' },
  { name: 'Extra Puri (2 Pcs) — Combo',             category: 'Combo', price: 24,  stationName: 'Kitchen', prepTime: 3, sortOrder: 4 },

  // ─── MAGGI (block +5 to printed prices for 42-47) ───
  { name: 'Plain Maggi',                            category: 'Maggi', price: 45, stationName: 'Kitchen', prepTime: 6, sortOrder: 1 },
  { name: 'Masala Maggi',                           category: 'Maggi', price: 65, stationName: 'Kitchen', prepTime: 7, sortOrder: 2 },
  { name: 'Cheese Maggi',                           category: 'Maggi', price: 85, stationName: 'Kitchen', prepTime: 7, sortOrder: 3 },
  { name: 'Cheese Masala Maggi',                    category: 'Maggi', price: 95, stationName: 'Kitchen', prepTime: 8, sortOrder: 4 },
  { name: 'Paneer Maggi',                           category: 'Maggi', price: 85, stationName: 'Kitchen', prepTime: 8, sortOrder: 5 },
  { name: 'Paneer Masala Maggi',                    category: 'Maggi', price: 95, stationName: 'Kitchen', prepTime: 8, sortOrder: 6 },

  // ─── HOT & COLD REFRESHER (printed; #94 Cold Coffee skipped) ───
  { name: 'Sweet Lassi',                            category: 'Hot & Cold Refresher', price: 80, imageUrl: R2.lassi, stationName: 'Bar', prepTime: 3, sortOrder: 1 },
  { name: 'Salted Lassi',                           category: 'Hot & Cold Refresher', price: 80, imageUrl: R2.lassi, stationName: 'Bar', prepTime: 3, sortOrder: 2 },
  { name: 'Butter Milk',                            category: 'Hot & Cold Refresher', price: 35, stationName: 'Bar', prepTime: 2, sortOrder: 3 },
  { name: 'Fresh Lime Water',                       category: 'Hot & Cold Refresher', price: 40, stationName: 'Bar', prepTime: 2, sortOrder: 4 },
  { name: 'Cold Drink 250ml',                       category: 'Hot & Cold Refresher', price: 40, stationName: 'Bar', prepTime: 1, sortOrder: 5 },
  { name: 'Cold Drink 125ml',                       category: 'Hot & Cold Refresher', price: 20, stationName: 'Bar', prepTime: 1, sortOrder: 6 },
  { name: 'Packaged Drinking Water 500ml',          category: 'Hot & Cold Refresher', price: 10, stationName: 'Bar', prepTime: 1, sortOrder: 7 },
  { name: 'Packaged Drinking Water 1 Ltr',          category: 'Hot & Cold Refresher', price: 20, stationName: 'Bar', prepTime: 1, sortOrder: 8 },
  { name: 'Nescafe',                                category: 'Hot & Cold Refresher', price: 40, stationName: 'Bar', prepTime: 3, sortOrder: 9 },
  { name: 'Full Tea',                               category: 'Hot & Cold Refresher', price: 30, stationName: 'Bar', prepTime: 4, sortOrder: 10 },
  { name: 'Cutting Tea',                            category: 'Hot & Cold Refresher', price: 15, stationName: 'Bar', prepTime: 4, sortOrder: 11 },
  { name: 'ThumsUp 200ml',                          category: 'Hot & Cold Refresher', price: 20, stationName: 'Bar', prepTime: 1, sortOrder: 12 },

  // ─── MEAL (printed; #96 Veg Kolhapuri skipped — struck through) ───
  { name: 'Aloo Jeera (Dry)',                       category: 'Meal', price: 160, stationName: 'Kitchen', prepTime: 12, sortOrder: 1 },
  { name: 'Aloo Masala',                            category: 'Meal', price: 160, imageUrl: R2.alooRassa, stationName: 'Kitchen', prepTime: 12, sortOrder: 2 },
  { name: 'Aloo Tamatar Masala',                    category: 'Meal', price: 170, stationName: 'Kitchen', prepTime: 12, sortOrder: 3 },
  { name: 'Aloo Mutter Masala',                     category: 'Meal', price: 170, stationName: 'Kitchen', prepTime: 13, sortOrder: 4 },
  { name: 'Aloo Chole Masala',                      category: 'Meal', price: 180, stationName: 'Kitchen', prepTime: 13, sortOrder: 5 },
  { name: 'Aloo Matki Masala',                      category: 'Meal', price: 160, stationName: 'Kitchen', prepTime: 13, sortOrder: 6 },
  { name: 'Aloo Matki Fry',                         category: 'Meal', price: 170, stationName: 'Kitchen', prepTime: 13, sortOrder: 7 },
  { name: 'Matki Masala',                           category: 'Meal', price: 160, stationName: 'Kitchen', prepTime: 13, sortOrder: 8 },
  { name: 'Matki Fry',                              category: 'Meal', price: 170, stationName: 'Kitchen', prepTime: 13, sortOrder: 9 },
  { name: 'Green Peas Masala',                      category: 'Meal', price: 170, stationName: 'Kitchen', prepTime: 13, sortOrder: 10 },
  { name: 'Green Peas Tamatar',                     category: 'Meal', price: 170, stationName: 'Kitchen', prepTime: 13, sortOrder: 11 },
  { name: 'Chole Masala',                           category: 'Meal', price: 180, stationName: 'Kitchen', prepTime: 14, sortOrder: 12 },
  { name: 'Sev Tamatar',                            category: 'Meal', price: 150, stationName: 'Kitchen', prepTime: 11, sortOrder: 13 },
  { name: 'Paneer Mutter Masala',                   category: 'Meal', price: 180, stationName: 'Kitchen', prepTime: 14, sortOrder: 14 },
  { name: 'Paneer Masala',                          category: 'Meal', price: 190, stationName: 'Kitchen', prepTime: 14, sortOrder: 15 },
  { name: 'Paneer Kolhapuri',                       category: 'Meal', price: 210, stationName: 'Kitchen', prepTime: 14, sortOrder: 16, spiceLevel: 'hot' },
  { name: 'Paneer Bhurji',                          category: 'Meal', price: 180, stationName: 'Kitchen', prepTime: 13, sortOrder: 17 },
  { name: 'Shrikhand Puri',                         category: 'Meal', price: 120, stationName: 'Kitchen', prepTime: 8,  sortOrder: 18 },

  // ─── DAL & RICE (#91 = 250 from handwritten override) ───
  { name: 'Dal Fry',                                category: 'Dal & Rice', price: 120, imageUrl: R2.dalFry, stationName: 'Kitchen', prepTime: 12, sortOrder: 1 },
  { name: 'Butter Dal Fry',                         category: 'Dal & Rice', price: 140, imageUrl: R2.dalFry, stationName: 'Kitchen', prepTime: 12, sortOrder: 2 },
  { name: 'Dal Kolhapuri',                          category: 'Dal & Rice', price: 140, imageUrl: R2.dalFry, stationName: 'Kitchen', prepTime: 13, sortOrder: 3, spiceLevel: 'hot' },
  { name: 'Dal Tadka',                              category: 'Dal & Rice', price: 140, imageUrl: R2.dalFry, stationName: 'Kitchen', prepTime: 13, sortOrder: 4 },
  { name: 'Dal Khichdi',                            category: 'Dal & Rice', price: 140, stationName: 'Kitchen', prepTime: 14, sortOrder: 5 },
  { name: 'Butter Dal Khichdi',                     category: 'Dal & Rice', price: 160, stationName: 'Kitchen', prepTime: 14, sortOrder: 6 },
  { name: 'Dal Khichdi Tadka',                      category: 'Dal & Rice', price: 160, stationName: 'Kitchen', prepTime: 14, sortOrder: 7 },
  { name: 'Plain Rice',                             category: 'Dal & Rice', price: 110, imageUrl: R2.rice, stationName: 'Kitchen', prepTime: 8, sortOrder: 8,
    variantType: 'portion',
    priceVariants: [{ key: 'full', label: 'Full', price: 110 }, { key: 'half', label: 'Half', price: 80 }] },
  { name: 'Jeera Rice',                             category: 'Dal & Rice', price: 130, imageUrl: R2.rice, stationName: 'Kitchen', prepTime: 9, sortOrder: 9,
    variantType: 'portion',
    priceVariants: [{ key: 'full', label: 'Full', price: 130 }, { key: 'half', label: 'Half', price: 100 }] },
  { name: 'Green Peas Pulao',                       category: 'Dal & Rice', price: 160, imageUrl: R2.rice, stationName: 'Kitchen', prepTime: 11, sortOrder: 10 },
  { name: 'Veg Tawa Pulao',                         category: 'Dal & Rice', price: 150, imageUrl: R2.combo, stationName: 'Kitchen', prepTime: 11, sortOrder: 11 },
  { name: 'Veg Schezwan Tawa Pulao',                category: 'Dal & Rice', price: 170, imageUrl: R2.combo, stationName: 'Kitchen', prepTime: 12, sortOrder: 12, spiceLevel: 'medium' },
  { name: 'Paneer Tawa Pulao',                      category: 'Dal & Rice', price: 170, imageUrl: R2.combo, stationName: 'Kitchen', prepTime: 12, sortOrder: 13 },
  { name: 'Paneer Schezwan Tawa Pulao',             category: 'Dal & Rice', price: 250, imageUrl: R2.combo, stationName: 'Kitchen', prepTime: 13, sortOrder: 14, spiceLevel: 'hot' },
  { name: 'Chapati (1 Pc)',                         category: 'Dal & Rice', price: 10,  stationName: 'Kitchen', prepTime: 2, sortOrder: 15 },
  { name: 'Amul Butter Chapati (1 Pc)',             category: 'Dal & Rice', price: 15,  stationName: 'Kitchen', prepTime: 2, sortOrder: 16 },
];

// ────────────────────────────────────────────────────────
// RECIPES (BOM) — keyed by MenuItem.name
// ────────────────────────────────────────────────────────
const MISAL_BASE = [
  { ing: 'Matki (Sprouted Moth Bean)', qty: 0.1, unit: 'kg' },
  { ing: 'Onion (Kanda)', qty: 0.04, unit: 'kg' },
  { ing: 'Tomato', qty: 0.03, unit: 'kg' },
  { ing: 'Misal Masala (Kala Goda)', qty: 0.008, unit: 'kg' },
  { ing: 'Red Chilli Powder', qty: 0.003, unit: 'kg' },
  { ing: 'Turmeric (Haldi)', qty: 0.001, unit: 'kg' },
  { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
  { ing: 'Coriander Leaves', qty: 0.3, unit: 'bunch' },
  { ing: 'Lemon (Nimbu)', qty: 0.25, unit: 'piece' },
  { ing: 'Garlic (Lehsun)', qty: 0.005, unit: 'kg' },
  { ing: 'Ginger (Adrak)', qty: 0.003, unit: 'kg' },
  { ing: 'Salt', qty: 0.003, unit: 'kg' },
];
const MISAL_PAV_TWO = [{ ing: 'Pav (Ladi Pav)', qty: 2, unit: 'piece' }];
const MISAL_FARSAN = [{ ing: 'Farsan (Mixed)', qty: 0.03, unit: 'kg' }, { ing: 'Sev', qty: 0.015, unit: 'kg' }];
const MISAL_DAHI_ADD = [{ ing: 'Curd (Dahi)', qty: 0.05, unit: 'kg' }];
const MISAL_CHEESE_ADD = [{ ing: 'Cheese Slice (Amul)', qty: 1, unit: 'piece' }];
const PLATE = [{ ing: 'Disposable Plate', qty: 1, unit: 'piece' }];
const TISSUE = [{ ing: 'Tissue Paper', qty: 2, unit: 'piece' }];

const RECIPES = {
  // Misals
  'Puneri Misal Pav (Less Spicy)':        [...MISAL_BASE, ...MISAL_PAV_TWO, ...MISAL_FARSAN, ...PLATE, ...TISSUE],
  'Puneri Dahi Misal Pav (Less Spicy)':   [...MISAL_BASE, ...MISAL_PAV_TWO, ...MISAL_FARSAN, ...MISAL_DAHI_ADD, ...PLATE, ...TISSUE],
  'Puneri Cheese Misal Pav (Less Spicy)': [...MISAL_BASE, ...MISAL_PAV_TWO, ...MISAL_FARSAN, ...MISAL_CHEESE_ADD, ...PLATE, ...TISSUE],
  'Puneri Only Misal (Less Spicy)':       [...MISAL_BASE, ...MISAL_FARSAN, ...PLATE, ...TISSUE],
  'Kolhapuri Misal Pav (Spicy)':          [...MISAL_BASE, { ing: 'Red Chilli Powder', qty: 0.004, unit: 'kg' }, ...MISAL_PAV_TWO, ...MISAL_FARSAN, ...PLATE, ...TISSUE],
  'Kolhapuri Dahi Misal Pav (Spicy)':     [...MISAL_BASE, { ing: 'Red Chilli Powder', qty: 0.004, unit: 'kg' }, ...MISAL_PAV_TWO, ...MISAL_FARSAN, ...MISAL_DAHI_ADD, ...PLATE, ...TISSUE],
  'Kolhapuri Cheese Misal Pav (Spicy)':   [...MISAL_BASE, { ing: 'Red Chilli Powder', qty: 0.004, unit: 'kg' }, ...MISAL_PAV_TWO, ...MISAL_FARSAN, ...MISAL_CHEESE_ADD, ...PLATE, ...TISSUE],
  'Only Kolhapuri Misal (Spicy)':         [...MISAL_BASE, { ing: 'Red Chilli Powder', qty: 0.004, unit: 'kg' }, ...MISAL_FARSAN, ...PLATE, ...TISSUE],
  'Fry Kolhapuri Tadka Misal (Spicy)':    [...MISAL_BASE, { ing: 'Red Chilli Powder', qty: 0.005, unit: 'kg' }, { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' }, ...MISAL_PAV_TWO, ...MISAL_FARSAN, ...PLATE, ...TISSUE],
  'Jain Misal Pav (AP Your Choice)':      [
    { ing: 'Matki (Sprouted Moth Bean)', qty: 0.1, unit: 'kg' },
    { ing: 'Tomato', qty: 0.06, unit: 'kg' },
    { ing: 'Misal Masala (Kala Goda)', qty: 0.008, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.003, unit: 'kg' },
    { ing: 'Turmeric (Haldi)', qty: 0.001, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Coriander Leaves', qty: 0.3, unit: 'bunch' },
    { ing: 'Lemon (Nimbu)', qty: 0.25, unit: 'piece' },
    { ing: 'Salt', qty: 0.003, unit: 'kg' },
    ...MISAL_PAV_TWO, ...MISAL_FARSAN, ...PLATE, ...TISSUE,
  ],

  // Extras
  'Extra Pav (1 Pc)':            [{ ing: 'Pav (Ladi Pav)', qty: 1, unit: 'piece' }],
  'Extra Pav Butter Fry (1 Pc)': [{ ing: 'Pav (Ladi Pav)', qty: 1, unit: 'piece' }, { ing: 'Butter (Amul)', qty: 0.015, unit: 'kg' }],
  'Extra Rassa (1 Katori)':      [
    { ing: 'Matki (Sprouted Moth Bean)', qty: 0.05, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.02, unit: 'kg' },
    { ing: 'Misal Masala (Kala Goda)', qty: 0.004, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
  ],
  'Extra Farsan (1 Katori)':     [{ ing: 'Farsan (Mixed)', qty: 0.04, unit: 'kg' }, { ing: 'Sev', qty: 0.02, unit: 'kg' }],
  'Extra Butter':                [{ ing: 'Butter (Amul)', qty: 0.03, unit: 'kg' }],
  'Extra Cheese':                [{ ing: 'Cheese Slice (Amul)', qty: 2, unit: 'piece' }],
  'Extra Dahi (1 Katori)':       [{ ing: 'Curd (Dahi)', qty: 0.1, unit: 'kg' }],
  'Extra Puri (2 Pcs)':          [{ ing: 'Puri (Atta)', qty: 2, unit: 'piece' }],

  // Snacks
  'Poha': [
    { ing: 'Roasted Peanuts', qty: 0.01, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.02, unit: 'kg' },
    { ing: 'Turmeric (Haldi)', qty: 0.001, unit: 'kg' },
    { ing: 'Mustard Seeds (Rai)', qty: 0.001, unit: 'kg' },
    { ing: 'Cumin Seeds (Jeera)', qty: 0.001, unit: 'kg' },
    { ing: 'Green Chilli', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.008, unit: 'litre' },
    { ing: 'Lemon (Nimbu)', qty: 0.25, unit: 'piece' },
    { ing: 'Coriander Leaves', qty: 0.2, unit: 'bunch' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    { ing: 'Sugar', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Poha with Tarri': [
    { ing: 'Roasted Peanuts', qty: 0.01, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.02, unit: 'kg' },
    { ing: 'Turmeric (Haldi)', qty: 0.001, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.008, unit: 'litre' },
    { ing: 'Lemon (Nimbu)', qty: 0.25, unit: 'piece' },
    { ing: 'Misal Masala (Kala Goda)', qty: 0.005, unit: 'kg' },
    { ing: 'Coriander Leaves', qty: 0.2, unit: 'bunch' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Batata Vada (1 Pc)': [
    { ing: 'Potato (Batata)', qty: 0.06, unit: 'kg' },
    { ing: 'Besan (Gram Flour)', qty: 0.015, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.03, unit: 'litre' },
    { ing: 'Green Chilli', qty: 0.002, unit: 'kg' },
    { ing: 'Ginger (Adrak)', qty: 0.002, unit: 'kg' },
    { ing: 'Turmeric (Haldi)', qty: 0.0005, unit: 'kg' },
    { ing: 'Salt', qty: 0.001, unit: 'kg' },
  ],
  'Vada Pav (1 Pc)': [
    { ing: 'Pav (Ladi Pav)', qty: 1, unit: 'piece' },
    { ing: 'Potato (Batata)', qty: 0.06, unit: 'kg' },
    { ing: 'Besan (Gram Flour)', qty: 0.015, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.025, unit: 'litre' },
    { ing: 'Tomato Ketchup', qty: 0.01, unit: 'kg' },
    { ing: 'Green Chilli', qty: 0.002, unit: 'kg' },
    { ing: 'Salt', qty: 0.001, unit: 'kg' },
    { ing: 'Tissue Paper', qty: 1, unit: 'piece' },
  ],
  'Batata Bhaji': [
    { ing: 'Potato (Batata)', qty: 0.2, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.03, unit: 'kg' },
    { ing: 'Mustard Seeds (Rai)', qty: 0.001, unit: 'kg' },
    { ing: 'Turmeric (Haldi)', qty: 0.001, unit: 'kg' },
    { ing: 'Green Chilli', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Coriander Leaves', qty: 0.2, unit: 'bunch' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Kanda Bhaji': [
    { ing: 'Onion (Kanda)', qty: 0.15, unit: 'kg' },
    { ing: 'Besan (Gram Flour)', qty: 0.05, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.04, unit: 'litre' },
    { ing: 'Red Chilli Powder', qty: 0.003, unit: 'kg' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Finger Chips': [
    { ing: 'Potato (Batata)', qty: 0.2, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.035, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    { ing: 'Chaat Masala', qty: 0.001, unit: 'kg' },
    { ing: 'Tomato Ketchup', qty: 0.02, unit: 'kg' },
    ...PLATE,
  ],
  'Peri Peri Finger Chips': [
    { ing: 'Potato (Batata)', qty: 0.2, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.035, unit: 'litre' },
    { ing: 'Red Chilli Powder', qty: 0.002, unit: 'kg' },
    { ing: 'Chaat Masala', qty: 0.002, unit: 'kg' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Masala Papad': [
    { ing: 'Papad (Plain)', qty: 1, unit: 'piece' },
    { ing: 'Onion (Kanda)', qty: 0.02, unit: 'kg' },
    { ing: 'Tomato', qty: 0.02, unit: 'kg' },
    { ing: 'Chaat Masala', qty: 0.001, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
    { ing: 'Coriander Leaves', qty: 0.1, unit: 'bunch' },
    ...PLATE,
  ],
  'Fry Papad':            [{ ing: 'Papad (Plain)', qty: 1, unit: 'piece' }, { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' }, ...PLATE],
  'Sabudana Khichdi with Dahi': [
    { ing: 'Sabudana (Sago)', qty: 0.1, unit: 'kg' },
    { ing: 'Potato (Batata)', qty: 0.04, unit: 'kg' },
    { ing: 'Roasted Peanuts', qty: 0.02, unit: 'kg' },
    { ing: 'Cumin Seeds (Jeera)', qty: 0.001, unit: 'kg' },
    { ing: 'Green Chilli', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.01, unit: 'litre' },
    { ing: 'Curd (Dahi)', qty: 0.05, unit: 'kg' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],

  // Pav Bhaji
  'Pav Bhaji': [
    { ing: 'Potato (Batata)', qty: 0.12, unit: 'kg' },
    { ing: 'Green Peas (Matar)', qty: 0.04, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Tomato', qty: 0.08, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.008, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.002, unit: 'kg' },
    { ing: 'Butter (Amul)', qty: 0.02, unit: 'kg' },
    { ing: 'Pav (Ladi Pav)', qty: 2, unit: 'piece' },
    { ing: 'Lemon (Nimbu)', qty: 0.25, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.01, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE, ...TISSUE,
  ],
  'Only Bhaji': [
    { ing: 'Potato (Batata)', qty: 0.12, unit: 'kg' },
    { ing: 'Green Peas (Matar)', qty: 0.04, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Tomato', qty: 0.08, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.008, unit: 'kg' },
    { ing: 'Butter (Amul)', qty: 0.015, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.01, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Amul Butter Pav Bhaji': [
    { ing: 'Potato (Batata)', qty: 0.12, unit: 'kg' },
    { ing: 'Green Peas (Matar)', qty: 0.04, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Tomato', qty: 0.08, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.008, unit: 'kg' },
    { ing: 'Butter (Amul)', qty: 0.04, unit: 'kg' },
    { ing: 'Pav (Ladi Pav)', qty: 2, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.01, unit: 'litre' },
    { ing: 'Lemon (Nimbu)', qty: 0.25, unit: 'piece' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE, ...TISSUE,
  ],
  'Cheese Butter Pav Bhaji': [
    { ing: 'Potato (Batata)', qty: 0.12, unit: 'kg' },
    { ing: 'Green Peas (Matar)', qty: 0.04, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Tomato', qty: 0.08, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.008, unit: 'kg' },
    { ing: 'Butter (Amul)', qty: 0.04, unit: 'kg' },
    { ing: 'Cheese Slice (Amul)', qty: 2, unit: 'piece' },
    { ing: 'Pav (Ladi Pav)', qty: 2, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.01, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE, ...TISSUE,
  ],
  'Kolhapuri Pav Bhaji': [
    { ing: 'Potato (Batata)', qty: 0.12, unit: 'kg' },
    { ing: 'Green Peas (Matar)', qty: 0.04, unit: 'kg' },
    { ing: 'Tomato', qty: 0.08, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.06, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.005, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.008, unit: 'kg' },
    { ing: 'Butter (Amul)', qty: 0.025, unit: 'kg' },
    { ing: 'Pav (Ladi Pav)', qty: 2, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.012, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Paneer Butter Pav Bhaji': [
    { ing: 'Paneer', qty: 0.07, unit: 'kg' },
    { ing: 'Potato (Batata)', qty: 0.1, unit: 'kg' },
    { ing: 'Green Peas (Matar)', qty: 0.03, unit: 'kg' },
    { ing: 'Tomato', qty: 0.08, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.008, unit: 'kg' },
    { ing: 'Butter (Amul)', qty: 0.035, unit: 'kg' },
    { ing: 'Pav (Ladi Pav)', qty: 2, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.01, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE, ...TISSUE,
  ],
  'Jain Amul Butter Pav Bhaji (APO)': [
    { ing: 'Tomato', qty: 0.1, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.04, unit: 'kg' },
    { ing: 'Green Peas (Matar)', qty: 0.04, unit: 'kg' },
    { ing: 'Cabbage', qty: 0.03, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.008, unit: 'kg' },
    { ing: 'Butter (Amul)', qty: 0.04, unit: 'kg' },
    { ing: 'Pav (Ladi Pav)', qty: 2, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.012, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Pav Amul Butter Fry (1 Pc)': [
    { ing: 'Pav (Ladi Pav)', qty: 1, unit: 'piece' },
    { ing: 'Butter (Amul)', qty: 0.025, unit: 'kg' },
  ],

  // Combo
  'Puri Bhaji Combo': [
    { ing: 'Puri (Atta)', qty: 5, unit: 'piece' },
    { ing: 'Potato (Batata)', qty: 0.18, unit: 'kg' },
    { ing: 'Cumin Seeds (Jeera)', qty: 0.001, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.03, unit: 'kg' },
    { ing: 'Turmeric (Haldi)', qty: 0.001, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.02, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Aloo Rassa Puri Combo': [
    { ing: 'Puri (Atta)', qty: 5, unit: 'piece' },
    { ing: 'Potato (Batata)', qty: 0.18, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Tomato', qty: 0.05, unit: 'kg' },
    { ing: 'Misal Masala (Kala Goda)', qty: 0.005, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.02, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Chole Puri Combo': [
    { ing: 'Puri (Atta)', qty: 5, unit: 'piece' },
    { ing: 'Chickpeas (Chole)', qty: 0.15, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Tomato', qty: 0.06, unit: 'kg' },
    { ing: 'Garam Masala', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.02, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Extra Puri (2 Pcs) — Combo': [{ ing: 'Puri (Atta)', qty: 2, unit: 'piece' }],

  // Maggi
  'Plain Maggi': [
    { ing: 'Maggi Noodles', qty: 1, unit: 'pack' },
    { ing: 'Maggi Tastemaker', qty: 1, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
    ...PLATE,
  ],
  'Masala Maggi': [
    { ing: 'Maggi Noodles', qty: 1, unit: 'pack' },
    { ing: 'Maggi Tastemaker', qty: 1, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
    { ing: 'Onion (Kanda)', qty: 0.025, unit: 'kg' },
    { ing: 'Tomato', qty: 0.025, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.015, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Cheese Maggi': [
    { ing: 'Maggi Noodles', qty: 1, unit: 'pack' },
    { ing: 'Maggi Tastemaker', qty: 1, unit: 'piece' },
    { ing: 'Cheese Slice (Amul)', qty: 2, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
    ...PLATE,
  ],
  'Cheese Masala Maggi': [
    { ing: 'Maggi Noodles', qty: 1, unit: 'pack' },
    { ing: 'Maggi Tastemaker', qty: 1, unit: 'piece' },
    { ing: 'Cheese Slice (Amul)', qty: 2, unit: 'piece' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
    { ing: 'Onion (Kanda)', qty: 0.02, unit: 'kg' },
    { ing: 'Tomato', qty: 0.02, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.015, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Paneer Maggi': [
    { ing: 'Maggi Noodles', qty: 1, unit: 'pack' },
    { ing: 'Maggi Tastemaker', qty: 1, unit: 'piece' },
    { ing: 'Paneer', qty: 0.05, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
    ...PLATE,
  ],
  'Paneer Masala Maggi': [
    { ing: 'Maggi Noodles', qty: 1, unit: 'pack' },
    { ing: 'Maggi Tastemaker', qty: 1, unit: 'piece' },
    { ing: 'Paneer', qty: 0.05, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.005, unit: 'litre' },
    { ing: 'Onion (Kanda)', qty: 0.02, unit: 'kg' },
    { ing: 'Tomato', qty: 0.02, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.015, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],

  // Hot & Cold
  'Sweet Lassi':                    [{ ing: 'Curd (Dahi)', qty: 0.2, unit: 'kg' }, { ing: 'Sugar', qty: 0.02, unit: 'kg' }, { ing: 'Cardamom (Elaichi)', qty: 0.5, unit: 'g' }, { ing: 'Disposable Glass (Lassi)', qty: 1, unit: 'piece' }],
  'Salted Lassi':                   [{ ing: 'Curd (Dahi)', qty: 0.2, unit: 'kg' }, { ing: 'Salt', qty: 0.002, unit: 'kg' }, { ing: 'Cumin Seeds (Jeera)', qty: 0.0005, unit: 'kg' }, { ing: 'Disposable Glass (Lassi)', qty: 1, unit: 'piece' }],
  'Butter Milk':                    [{ ing: 'Curd (Dahi)', qty: 0.08, unit: 'kg' }, { ing: 'Drinking Water', qty: 0.15, unit: 'litre' }, { ing: 'Salt', qty: 0.001, unit: 'kg' }, { ing: 'Cumin Seeds (Jeera)', qty: 0.0005, unit: 'kg' }, { ing: 'Coriander Leaves', qty: 0.1, unit: 'bunch' }, { ing: 'Disposable Glass (Lassi)', qty: 1, unit: 'piece' }],
  'Fresh Lime Water':               [{ ing: 'Lemon (Nimbu)', qty: 1, unit: 'piece' }, { ing: 'Sugar', qty: 0.015, unit: 'kg' }, { ing: 'Drinking Water', qty: 0.25, unit: 'litre' }, { ing: 'Salt', qty: 0.0005, unit: 'kg' }, { ing: 'Disposable Glass (Lassi)', qty: 1, unit: 'piece' }],
  'Cold Drink 250ml':               [{ ing: 'Cold Drink Bottle 250ml', qty: 1, unit: 'piece' }],
  'Cold Drink 125ml':               [{ ing: 'Cold Drink Bottle 125ml', qty: 1, unit: 'piece' }],
  'Packaged Drinking Water 500ml':  [{ ing: 'Bisleri 500ml', qty: 1, unit: 'piece' }],
  'Packaged Drinking Water 1 Ltr':  [{ ing: 'Bisleri 1L', qty: 1, unit: 'piece' }],
  'Nescafe':                        [{ ing: 'Nescafe Coffee Powder', qty: 0.004, unit: 'kg' }, { ing: 'Milk', qty: 0.1, unit: 'litre' }, { ing: 'Sugar', qty: 0.015, unit: 'kg' }, { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' }],
  'Full Tea':                       [{ ing: 'Tea Leaves (CTC)', qty: 0.005, unit: 'kg' }, { ing: 'Milk', qty: 0.1, unit: 'litre' }, { ing: 'Sugar', qty: 0.015, unit: 'kg' }, { ing: 'Drinking Water', qty: 0.05, unit: 'litre' }, { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' }],
  'Cutting Tea':                    [{ ing: 'Tea Leaves (CTC)', qty: 0.003, unit: 'kg' }, { ing: 'Milk', qty: 0.05, unit: 'litre' }, { ing: 'Sugar', qty: 0.008, unit: 'kg' }, { ing: 'Drinking Water', qty: 0.03, unit: 'litre' }, { ing: 'Disposable Cup (180ml)', qty: 1, unit: 'piece' }],
  'ThumsUp 200ml':                  [{ ing: 'ThumsUp 200ml Bottle', qty: 1, unit: 'piece' }],

  // Meal
  'Aloo Jeera (Dry)': [
    { ing: 'Potato (Batata)', qty: 0.25, unit: 'kg' },
    { ing: 'Cumin Seeds (Jeera)', qty: 0.003, unit: 'kg' },
    { ing: 'Green Chilli', qty: 0.003, unit: 'kg' },
    { ing: 'Turmeric (Haldi)', qty: 0.001, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Coriander Leaves', qty: 0.2, unit: 'bunch' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Aloo Masala': [
    { ing: 'Potato (Batata)', qty: 0.2, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Tomato', qty: 0.05, unit: 'kg' },
    { ing: 'Garam Masala', qty: 0.003, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Aloo Tamatar Masala': [
    { ing: 'Potato (Batata)', qty: 0.18, unit: 'kg' },
    { ing: 'Tomato', qty: 0.1, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.04, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.003, unit: 'kg' },
    { ing: 'Garam Masala', qty: 0.002, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Aloo Mutter Masala': [
    { ing: 'Potato (Batata)', qty: 0.15, unit: 'kg' },
    { ing: 'Green Peas (Matar)', qty: 0.08, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Tomato', qty: 0.05, unit: 'kg' },
    { ing: 'Garam Masala', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Aloo Chole Masala': [
    { ing: 'Potato (Batata)', qty: 0.12, unit: 'kg' },
    { ing: 'Chickpeas (Chole)', qty: 0.1, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Tomato', qty: 0.05, unit: 'kg' },
    { ing: 'Garam Masala', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Aloo Matki Masala': [
    { ing: 'Potato (Batata)', qty: 0.12, unit: 'kg' },
    { ing: 'Matki (Sprouted Moth Bean)', qty: 0.08, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Tomato', qty: 0.04, unit: 'kg' },
    { ing: 'Misal Masala (Kala Goda)', qty: 0.005, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Aloo Matki Fry': [
    { ing: 'Potato (Batata)', qty: 0.12, unit: 'kg' },
    { ing: 'Matki (Sprouted Moth Bean)', qty: 0.1, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.06, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.004, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.02, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Matki Masala': [
    { ing: 'Matki (Sprouted Moth Bean)', qty: 0.15, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.06, unit: 'kg' },
    { ing: 'Tomato', qty: 0.05, unit: 'kg' },
    { ing: 'Misal Masala (Kala Goda)', qty: 0.006, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Matki Fry': [
    { ing: 'Matki (Sprouted Moth Bean)', qty: 0.18, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.07, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.004, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.02, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Green Peas Masala': [
    { ing: 'Green Peas (Matar)', qty: 0.18, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Tomato', qty: 0.05, unit: 'kg' },
    { ing: 'Garam Masala', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Green Peas Tamatar': [
    { ing: 'Green Peas (Matar)', qty: 0.15, unit: 'kg' },
    { ing: 'Tomato', qty: 0.12, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.04, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Chole Masala': [
    { ing: 'Chickpeas (Chole)', qty: 0.18, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.06, unit: 'kg' },
    { ing: 'Tomato', qty: 0.06, unit: 'kg' },
    { ing: 'Garam Masala', qty: 0.004, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Sev Tamatar': [
    { ing: 'Sev', qty: 0.05, unit: 'kg' },
    { ing: 'Tomato', qty: 0.15, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.04, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Paneer Mutter Masala': [
    { ing: 'Paneer', qty: 0.1, unit: 'kg' },
    { ing: 'Green Peas (Matar)', qty: 0.05, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.05, unit: 'kg' },
    { ing: 'Tomato', qty: 0.06, unit: 'kg' },
    { ing: 'Garam Masala', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Paneer Masala': [
    { ing: 'Paneer', qty: 0.12, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.06, unit: 'kg' },
    { ing: 'Tomato', qty: 0.07, unit: 'kg' },
    { ing: 'Butter (Amul)', qty: 0.015, unit: 'kg' },
    { ing: 'Garam Masala', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.012, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Paneer Kolhapuri': [
    { ing: 'Paneer', qty: 0.12, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.07, unit: 'kg' },
    { ing: 'Tomato', qty: 0.05, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.005, unit: 'kg' },
    { ing: 'Garam Masala', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Paneer Bhurji': [
    { ing: 'Paneer', qty: 0.13, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.06, unit: 'kg' },
    { ing: 'Tomato', qty: 0.05, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Green Chilli', qty: 0.003, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.012, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Shrikhand Puri': [
    { ing: 'Curd (Dahi)', qty: 0.15, unit: 'kg' },
    { ing: 'Sugar', qty: 0.04, unit: 'kg' },
    { ing: 'Cardamom (Elaichi)', qty: 0.5, unit: 'g' },
    { ing: 'Puri (Atta)', qty: 4, unit: 'piece' },
    ...PLATE,
  ],

  // Dal & Rice
  'Dal Fry': [
    { ing: 'Toor Dal', qty: 0.08, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.03, unit: 'kg' },
    { ing: 'Tomato', qty: 0.03, unit: 'kg' },
    { ing: 'Cumin Seeds (Jeera)', qty: 0.002, unit: 'kg' },
    { ing: 'Turmeric (Haldi)', qty: 0.001, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.01, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Butter Dal Fry': [
    { ing: 'Toor Dal', qty: 0.08, unit: 'kg' },
    { ing: 'Butter (Amul)', qty: 0.02, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.03, unit: 'kg' },
    { ing: 'Tomato', qty: 0.03, unit: 'kg' },
    { ing: 'Cumin Seeds (Jeera)', qty: 0.002, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.008, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Dal Kolhapuri': [
    { ing: 'Toor Dal', qty: 0.08, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.04, unit: 'kg' },
    { ing: 'Tomato', qty: 0.03, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.005, unit: 'kg' },
    { ing: 'Misal Masala (Kala Goda)', qty: 0.004, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.012, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Dal Tadka': [
    { ing: 'Toor Dal', qty: 0.08, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.03, unit: 'kg' },
    { ing: 'Cumin Seeds (Jeera)', qty: 0.002, unit: 'kg' },
    { ing: 'Garlic (Lehsun)', qty: 0.005, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.01, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Dal Khichdi': [
    { ing: 'Basmati Rice', qty: 0.1, unit: 'kg' },
    { ing: 'Moong Dal', qty: 0.04, unit: 'kg' },
    { ing: 'Cumin Seeds (Jeera)', qty: 0.001, unit: 'kg' },
    { ing: 'Turmeric (Haldi)', qty: 0.001, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.008, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Butter Dal Khichdi': [
    { ing: 'Basmati Rice', qty: 0.1, unit: 'kg' },
    { ing: 'Moong Dal', qty: 0.04, unit: 'kg' },
    { ing: 'Butter (Amul)', qty: 0.02, unit: 'kg' },
    { ing: 'Cumin Seeds (Jeera)', qty: 0.001, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.008, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Dal Khichdi Tadka': [
    { ing: 'Basmati Rice', qty: 0.1, unit: 'kg' },
    { ing: 'Moong Dal', qty: 0.04, unit: 'kg' },
    { ing: 'Cumin Seeds (Jeera)', qty: 0.001, unit: 'kg' },
    { ing: 'Garlic (Lehsun)', qty: 0.004, unit: 'kg' },
    { ing: 'Red Chilli Powder', qty: 0.003, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.012, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Plain Rice': [
    { ing: 'Basmati Rice', qty: 0.15, unit: 'kg' },
    { ing: 'Salt', qty: 0.001, unit: 'kg' },
    ...PLATE,
  ],
  'Jeera Rice': [
    { ing: 'Basmati Rice', qty: 0.15, unit: 'kg' },
    { ing: 'Cumin Seeds (Jeera)', qty: 0.002, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.008, unit: 'litre' },
    { ing: 'Salt', qty: 0.001, unit: 'kg' },
    ...PLATE,
  ],
  'Green Peas Pulao': [
    { ing: 'Basmati Rice', qty: 0.13, unit: 'kg' },
    { ing: 'Green Peas (Matar)', qty: 0.05, unit: 'kg' },
    { ing: 'Cumin Seeds (Jeera)', qty: 0.002, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.01, unit: 'litre' },
    { ing: 'Salt', qty: 0.001, unit: 'kg' },
    ...PLATE,
  ],
  'Veg Tawa Pulao': [
    { ing: 'Basmati Rice', qty: 0.12, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.04, unit: 'kg' },
    { ing: 'Tomato', qty: 0.04, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Green Peas (Matar)', qty: 0.03, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.005, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.012, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Veg Schezwan Tawa Pulao': [
    { ing: 'Basmati Rice', qty: 0.12, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.04, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.04, unit: 'kg' },
    { ing: 'Green Peas (Matar)', qty: 0.03, unit: 'kg' },
    { ing: 'Schezwan Sauce', qty: 0.025, unit: 'kg' },
    { ing: 'Soy Sauce', qty: 0.005, unit: 'litre' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.001, unit: 'kg' },
    ...PLATE,
  ],
  'Paneer Tawa Pulao': [
    { ing: 'Basmati Rice', qty: 0.12, unit: 'kg' },
    { ing: 'Paneer', qty: 0.05, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.04, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.03, unit: 'kg' },
    { ing: 'Pav Bhaji Masala', qty: 0.005, unit: 'kg' },
    { ing: 'Cooking Oil', qty: 0.012, unit: 'litre' },
    { ing: 'Salt', qty: 0.002, unit: 'kg' },
    ...PLATE,
  ],
  'Paneer Schezwan Tawa Pulao': [
    { ing: 'Basmati Rice', qty: 0.12, unit: 'kg' },
    { ing: 'Paneer', qty: 0.07, unit: 'kg' },
    { ing: 'Onion (Kanda)', qty: 0.04, unit: 'kg' },
    { ing: 'Capsicum', qty: 0.04, unit: 'kg' },
    { ing: 'Schezwan Sauce', qty: 0.03, unit: 'kg' },
    { ing: 'Soy Sauce', qty: 0.005, unit: 'litre' },
    { ing: 'Cooking Oil', qty: 0.015, unit: 'litre' },
    { ing: 'Salt', qty: 0.001, unit: 'kg' },
    ...PLATE,
  ],
  'Chapati (1 Pc)':            [{ ing: 'Wheat Flour (Atta)', qty: 0.03, unit: 'kg' }, { ing: 'Cooking Oil', qty: 0.001, unit: 'litre' }, { ing: 'Salt', qty: 0.0005, unit: 'kg' }],
  'Amul Butter Chapati (1 Pc)':[{ ing: 'Wheat Flour (Atta)', qty: 0.03, unit: 'kg' }, { ing: 'Butter (Amul)', qty: 0.01, unit: 'kg' }, { ing: 'Salt', qty: 0.0005, unit: 'kg' }],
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
  if (!restaurant) { console.error(`Restaurant ${RESTAURANT_ID} not found.`); process.exit(1); }
  let dirty = false;
  const targetAddress = 'Shop No. 18, The Address Building, Opp. RBK School, Kanakiya Road, Near Maharashtra Bank';
  if (restaurant.address !== targetAddress) { restaurant.address = targetAddress; dirty = true; }
  if (restaurant.city !== 'Mira Road (East)') { restaurant.city = 'Mira Road (East)'; dirty = true; }
  if (restaurant.state !== 'Maharashtra') { restaurant.state = 'Maharashtra'; dirty = true; }
  if (restaurant.pincode !== '401107') { restaurant.pincode = '401107'; dirty = true; }
  if (!restaurant.plan.isActive) {
    restaurant.plan.isActive = true;
    restaurant.plan.activatedAt = new Date();
    restaurant.plan.activatedBy = 'onboard-misal-mantra-script';
    dirty = true;
  }
  if (dirty) { await restaurant.save(); console.log('  UPDATE  address + pincode + plan activated'); }
  else { console.log('  SKIP    already up-to-date'); }

  // ── 2. Counter table + QR ──
  console.log('\n━━ 2. Counter Table (single QR, per-customer sessions) ━━');
  let counter = await Table.findOne({ restaurantId: rid, tableType: 'counter' });
  if (!counter) {
    const token = generateTableToken();
    const qrUrl = getQrUrlForToken(RESTAURANT_ID, token, restaurant.slug, 'counter');
    counter = await Table.create({
      restaurantId: rid, tableType: 'counter', tableNumber: 0, label: 'Counter Pickup',
      qrToken: token, qrUrl, isActive: true, orderingEnabled: true, capacity: 1,
    });
    console.log(`  ADD     token=${token}`);
    console.log(`          url=${qrUrl}`);
  } else {
    console.log(`  SKIP    counter exists (token=${counter.qrToken})`);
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
    } else { console.log(`  SKIP    ${c.name}`); }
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
        restaurantId: rid, name: ing.name, unit: ing.unit,
        currentStock: ing.currentStock, minimumStock: ing.minimumStock,
        costPerUnit: ing.costPerUnit, category: ing.category,
        categoryId: catMap[ing.catName] || null, isActive: true,
      });
      console.log(`  ADD     ${ing.name.padEnd(32)} ${ing.currentStock} ${ing.unit} @ ₹${ing.costPerUnit}/${ing.unit}`);
      ingAdded++;
    } else { console.log(`  SKIP    ${ing.name}`); }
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
        isJain: !!item.isJain,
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
      console.log(`  ADD     ${item.category.padEnd(22)} ${item.name.padEnd(38)} ₹${item.price}${variants}`);
      menuAdded++;
    } else { console.log(`  SKIP    ${item.name}`); }
    menuItemMap[item.name] = doc._id;
  }

  // ── 6. Recipes ──
  console.log('\n━━ 6. Recipes ━━');
  let recipeAdded = 0, recipeWarn = 0;
  for (const [menuName, recipeIngredients] of Object.entries(RECIPES)) {
    const menuItemId = menuItemMap[menuName];
    if (!menuItemId) { console.log(`  WARN    no menu item "${menuName}"`); recipeWarn++; continue; }
    const exists = await Recipe.findOne({ restaurantId: rid, menuItemId }).lean();
    if (exists) { console.log(`  SKIP    ${menuName}`); continue; }
    const ingredients = [];
    for (const r of recipeIngredients) {
      const ingId = ingMap[r.ing];
      if (!ingId) { console.log(`  WARN    "${menuName}": ingredient "${r.ing}" not found`); recipeWarn++; continue; }
      ingredients.push({ ingredientId: ingId, quantity: r.qty, unit: r.unit });
    }
    if (ingredients.length === 0) { console.log(`  WARN    "${menuName}": no ingredients matched`); recipeWarn++; continue; }
    await Recipe.create({ restaurantId: rid, menuItemId, ingredients, yield: 1 });
    console.log(`  ADD     ${menuName} (${ingredients.length} ingredients)`);
    recipeAdded++;
  }

  // ── Summary ──
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('Misal Mantra onboarding complete');
  console.log(`  Ingredient cats:  ${INGREDIENT_CATEGORIES.length}`);
  console.log(`  Ingredients:      ${ingAdded} new / ${INGREDIENTS.length} total`);
  console.log(`  Menu items:       ${menuAdded} new / ${MENU.length} total`);
  console.log(`  Recipes:          ${recipeAdded} new / ${Object.keys(RECIPES).length} total`);
  if (recipeWarn) console.log(`  Recipe warnings:  ${recipeWarn}`);
  console.log(`  Counter QR:       ${counter.qrUrl}`);
  console.log(`  Plan active:      ${restaurant.plan.isActive}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

  await mongoose.disconnect();
  process.exit(0);
}

run().catch((err) => { console.error(err); process.exit(1); });
