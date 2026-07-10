import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { repriceOrderLinesForZone } from './zoneReprice.service.js';

const restaurant = { settings: { zonePricing: { ac: { type: 'percent', value: 20 } } } };

// Legacy zone item: priceVariants keyed ac/non_ac, no zonePricingMode.
const legacy = { _id: 'm1', name: 'Americano', zonePricingMode: null,
  priceVariants: [{ key: 'non_ac', label: 'Non-AC', price: 120 }, { key: 'ac', label: 'AC', price: 140 }] };
// Modern markup item (inherit): base price 100, +20% in AC via global zonePricing.
const modern = { _id: 'm2', name: 'Latte', price: 100, zonePricingMode: 'inherit', priceVariants: [] };
// Flat item: no zone data.
const flat = { _id: 'm3', name: 'Water', price: 20, zonePricingMode: null, priceVariants: [] };
const menuMap = new Map([['m1', legacy], ['m2', modern], ['m3', flat]]);

describe('repriceOrderLinesForZone', () => {
  test('legacy non_ac → ac switches variant + price', () => {
    const order = { items: [{ menuItemId: 'm1', name: 'Americano', price: 120, quantity: 1, variantKey: 'non_ac', variantLabel: 'Non-AC' }] };
    const r = repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(r.changed, true);
    assert.equal(order.items[0].price, 140);
    assert.equal(order.items[0].variantKey, 'ac');
    assert.equal(order.items[0].variantLabel, 'AC');
    assert.deepEqual(r.changedLines, [{ name: 'Americano', from: 120, to: 140 }]);
  });

  test('legacy ac → non_ac reverses', () => {
    const order = { items: [{ menuItemId: 'm1', name: 'Americano', price: 140, quantity: 1, variantKey: 'ac', variantLabel: 'AC' }] };
    const r = repriceOrderLinesForZone(order, null, menuMap, restaurant);
    assert.equal(order.items[0].price, 120);
    assert.equal(order.items[0].variantKey, 'non_ac');
    assert.equal(r.changed, true);
  });

  test('legacy preserves modifier total on top of the zone base', () => {
    // price 130 = non_ac base 120 + 10 modifier; AC base 140 + 10 = 150
    const order = { items: [{ menuItemId: 'm1', name: 'Americano', price: 130, quantity: 1, variantKey: 'non_ac',
      selectedModifiers: [{ priceAdjust: 10 }] }] };
    repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(order.items[0].price, 150);
  });

  test('modern markup recomputes for AC', () => {
    const order = { items: [{ menuItemId: 'm2', name: 'Latte', price: 100, quantity: 1 }] };
    const r = repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(order.items[0].price, 120); // 100 * 1.20
    assert.equal(r.changed, true);
  });

  test('modern AC → base removes markup', () => {
    const order = { items: [{ menuItemId: 'm2', name: 'Latte', price: 120, quantity: 1 }] };
    repriceOrderLinesForZone(order, null, menuMap, restaurant);
    assert.equal(order.items[0].price, 100);
  });

  test('flat item unchanged', () => {
    const order = { items: [{ menuItemId: 'm3', name: 'Water', price: 20, quantity: 1 }] };
    const r = repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(r.changed, false);
    assert.equal(order.items[0].price, 20);
    assert.deepEqual(r.changedLines, []);
  });

  test('voided line is skipped', () => {
    const order = { items: [{ menuItemId: 'm1', name: 'Americano', price: 120, quantity: 1, variantKey: 'non_ac',
      billAdjustment: { voided: true } }] };
    const r = repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(r.changed, false);
    assert.equal(order.items[0].price, 120);
  });

  test('unresolvable menuItem left unchanged (no crash)', () => {
    const order = { items: [{ menuItemId: 'gone', name: 'Ghost', price: 99, quantity: 1, variantKey: 'non_ac' }] };
    const r = repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(r.changed, false);
    assert.equal(order.items[0].price, 99);
  });

  test('legacy line without a zone variantKey is skipped (size-only / combined)', () => {
    const order = { items: [{ menuItemId: 'm1', name: 'Americano', price: 120, quantity: 1, variantKey: 'large' }] };
    const r = repriceOrderLinesForZone(order, 'ac', menuMap, restaurant);
    assert.equal(r.changed, false);
    assert.equal(order.items[0].price, 120);
  });
});
