import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sizesFromDishes, NOT_SIZE_KEYS } from './sizeOptions.js';

const dish = (id, category, keys, options = []) => ({
  _id: id, category,
  priceVariants: keys.map((k) => ({ key: k, label: k[0].toUpperCase() + k.slice(1) })),
  modifierGroups: options.length ? [{ id: 'g', name: 'Add-ons', options }] : [],
});

describe('sizesFromDishes', () => {
  it('item: the dish\'s own sizes, in menu order', () => {
    const d = dish('d1', 'Coffee', ['small', 'large']);
    assert.deepEqual(sizesFromDishes([d], 'item', 'd1'), [
      { key: 'small', label: 'Small', dishCount: 1 },
      { key: 'large', label: 'Large', dishCount: 1 },
    ]);
  });

  it('category: unions sizes across the category, counting dishes', () => {
    const out = sizesFromDishes([
      dish('a', 'Coffee', ['small', 'large']),
      dish('b', 'Coffee', ['small', 'large']),
      dish('c', 'Coffee', ['regular']),
      dish('d', 'Tea', ['large']),
    ], 'category', 'Coffee');
    assert.deepEqual(out, [
      { key: 'small', label: 'Small', dishCount: 2 },
      { key: 'large', label: 'Large', dishCount: 2 },
      { key: 'regular', label: 'Regular', dishCount: 1 },
    ]);
  });

  it('option: sizes of every dish carrying that add-on label, narrowed by the option\'s variantKeys', () => {
    const out = sizesFromDishes([
      dish('a', 'Shakes', ['small', 'large'], [{ id: 'o', label: 'Extra scoop', variantKeys: ['large'] }]),
      dish('b', 'Shakes', ['small', 'medium'], [{ id: 'o', label: 'Extra scoop' }]),
      dish('c', 'Shakes', ['jumbo'], [{ id: 'o', label: 'Whipped cream' }]),
    ], 'option', 'Extra scoop');
    assert.deepEqual(out.map((s) => [s.key, s.dishCount]), [['large', 1], ['small', 1], ['medium', 1]]);
  });

  it('offers channel and zone keys by default — real order lines carry them, and when.variantKey matches them', () => {
    const d = dish('a', 'Mains', ['dinein', 'takeaway', 'ac', 'non_ac', 'half']);
    d.priceVariants[3].label = 'Non-AC';
    const out = sizesFromDishes([d], 'category', 'Mains');
    assert.deepEqual(out.map((s) => s.key), ['dinein', 'takeaway', 'ac', 'non_ac', 'half']);
    // the menu's own label rides along, so the editor and preview can show it verbatim
    assert.equal(out.find((s) => s.key === 'non_ac').label, 'Non-AC');
  });

  it('sizesOnly: filters channel, zone and placeholder keys (is this dish "sized"?)', () => {
    const out = sizesFromDishes(
      [dish('a', 'Mains', ['dinein', 'takeaway', 'ac', 'non_ac', 'default', 'half'])],
      'category', 'Mains', { sizesOnly: true },
    );
    assert.deepEqual(out.map((s) => s.key), ['half']);
    assert.ok(NOT_SIZE_KEYS.includes('non_ac'));
  });

  it('bill / order_type / unknown scope: no sizes', () => {
    const d = dish('d1', 'Coffee', ['small']);
    assert.deepEqual(sizesFromDishes([d], 'bill', ''), []);
    assert.deepEqual(sizesFromDishes([d], 'order_type', 'delivery'), []);
  });
});
