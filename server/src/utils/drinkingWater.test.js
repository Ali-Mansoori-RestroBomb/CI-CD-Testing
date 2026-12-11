/**
 * "Water is never a bestseller." Bottled water is the most-ordered line at many
 * outlets because everyone adds one, so it topped the PWA's Bestseller strip and
 * badge — the slot meant to show customers what the kitchen is good at.
 *
 * The fixture below is EVERY water-like menu item name on prod (2026-11-27,
 * 46 items across 25 stores). A naive `includes('water')` gets this wrong both
 * ways: it would bury Water Chestnut dim sum and every Watermelon drink, and the
 * real water hides behind names like "Water@10", "MIN. WATER" and "Minarl Water".
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { isDrinkingWater } from './drinkingWater.js';

const WATER = [
  'Water', 'Water 500ml', 'Water 1000ml', 'Small Water', 'Water 1l',
  'Packaged Drinking Water 500ml', 'Packaged Drinking Water 1 Ltr',
  'Water Bottle', 'water bottle', 'Mineral Water 1 Ltr', 'Mineral Water 500 ml',
  'Water@10', 'Water@20', 'Minarl Water', 'Water small', 'Water big', 'MIN. WATER',
  'Water 500 ml', 'Water 1lit', 'Bisleri (Water)', 'Mineral Water 1ltr',
  'Water (Aquafina)',
];

const NOT_WATER = [
  // dishes and made drinks that merely contain the letters
  'Watermelon', 'Watermelon Boba', 'Watermelon Cooler', 'Watermelon Mojito',
  'Watermelon Juice', 'Pink Watermelon', 'Watermelon Basil Splash',
  'Feta & Ruby Watermelon Mosaic',
  'Water Nut N Corn', 'Waterchestnut & Corn', 'Water Chestnut & Corn',
  'Fresh Lime Water', 'Fresh Lime water',
  // other things that should never be swept up
  'Coconut Water', 'Rose Water Lassi', 'Soda Water', 'Lemon Water',
  'Masala Chai', 'Cold Coffee', '', null, undefined,
];

describe('isDrinkingWater', () => {
  for (const name of WATER) {
    test(`water: ${JSON.stringify(name)}`, () => assert.equal(isDrinkingWater(name), true));
  }
  for (const name of NOT_WATER) {
    test(`not water: ${JSON.stringify(name)}`, () => assert.equal(isDrinkingWater(name), false));
  }
  test('brand alone counts', () => {
    assert.equal(isDrinkingWater('Bisleri'), true);
    assert.equal(isDrinkingWater('Kinley 1L'), true);
    assert.equal(isDrinkingWater('Aquafina 500 ml'), true);
  });
});
