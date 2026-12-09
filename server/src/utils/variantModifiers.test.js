import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  optionAllowedForVariant,
  optionsForVariant,
  modifierGroupsForVariant,
  resolveOptionStockLink,
} from './variantModifiers.js';

/** Crunchiz: one cup, three sizes, each with its own flavour packets. */
const FLAVOURS = {
  id: 'g-flavour',
  name: 'Flavour',
  required: true,
  min: 1,
  max: 1,
  options: [
    { id: 'mango', label: 'Mango', variantKeys: ['small', 'medium', 'large'] },
    { id: 'choco', label: 'Chocolate', variantKeys: ['small'] },
    { id: 'blue', label: 'Blueberry', variantKeys: ['large'] },
    { id: 'plain', label: 'Plain' },                       // no keys — every size
  ],
};

describe('optionAllowedForVariant', () => {
  test('offers an option only in the sizes it lists', () => {
    assert.equal(optionAllowedForVariant(FLAVOURS.options[1], 'small'), true);
    assert.equal(optionAllowedForVariant(FLAVOURS.options[1], 'large'), false);
  });

  test('an option with NO variantKeys fits every size', () => {
    // Extra Cheese does not care what size the pizza is.
    assert.equal(optionAllowedForVariant({ id: 'x' }, 'large'), true);
    assert.equal(optionAllowedForVariant({ id: 'x', variantKeys: [] }, 'large'), true);
  });

  test('hides nothing when the line has no size', () => {
    // Never withhold a flavour from the counter because of missing data.
    assert.equal(optionAllowedForVariant(FLAVOURS.options[2], undefined), true);
    assert.equal(optionAllowedForVariant(FLAVOURS.options[2], ''), true);
  });

  test('compares as strings — keys may arrive from a form as numbers', () => {
    assert.equal(optionAllowedForVariant({ variantKeys: [1, 2] }, '1'), true);
    assert.equal(optionAllowedForVariant({ variantKeys: ['1'] }, 1), true);
    assert.equal(optionAllowedForVariant({ variantKeys: [1] }, '3'), false);
  });

  test('tolerates a missing option', () => {
    assert.equal(optionAllowedForVariant(undefined, 'large'), true);
  });
});

describe('optionsForVariant', () => {
  test('a Large cup shows only Large flavours', () => {
    // The acceptance criterion from the sheet.
    assert.deepEqual(optionsForVariant(FLAVOURS, 'large').map((o) => o.id), ['mango', 'blue', 'plain']);
  });

  test('a Small cup shows a different set', () => {
    assert.deepEqual(optionsForVariant(FLAVOURS, 'small').map((o) => o.id), ['mango', 'choco', 'plain']);
  });

  test('an unknown size falls back to the size-agnostic options only', () => {
    assert.deepEqual(optionsForVariant(FLAVOURS, 'family').map((o) => o.id), ['plain']);
  });

  test('with no size selected, everything is offered', () => {
    assert.equal(optionsForVariant(FLAVOURS, null).length, 4);
  });

  test('tolerates a group with no options', () => {
    assert.deepEqual(optionsForVariant({ id: 'g' }, 'large'), []);
    assert.deepEqual(optionsForVariant(undefined, 'large'), []);
  });
});

describe('modifierGroupsForVariant', () => {
  const item = {
    modifierGroups: [
      FLAVOURS,
      { id: 'g-dip', name: 'Dip', options: [{ id: 'ketchup', label: 'Ketchup' }] },
      { id: 'g-xl', name: 'XL only', required: true, options: [{ id: 'a', variantKeys: ['xl'] }] },
    ],
  };

  test('narrows each group to the chosen size', () => {
    const out = modifierGroupsForVariant(item, 'large');
    assert.deepEqual(out.map((g) => g.id), ['g-flavour', 'g-dip']);
    assert.deepEqual(out[0].options.map((o) => o.id), ['mango', 'blue', 'plain']);
  });

  test('DROPS a group left with no options', () => {
    // A required group with nothing in it would block the punch entirely.
    assert.equal(modifierGroupsForVariant(item, 'large').some((g) => g.id === 'g-xl'), false);
  });

  test('does not mutate the item', () => {
    modifierGroupsForVariant(item, 'large');
    assert.equal(item.modifierGroups[0].options.length, 4);
  });

  test('tolerates an item with no groups', () => {
    assert.deepEqual(modifierGroupsForVariant({}, 'large'), []);
    assert.deepEqual(modifierGroupsForVariant(undefined, 'large'), []);
  });
});

describe('resolveOptionStockLink', () => {
  const mango = {
    id: 'mango',
    label: 'Mango',
    variantLinks: [
      { variantKey: 'small', ingredientId: 'ing-small-mango', quantity: 1, unit: 'piece' },
      { variantKey: 'large', ingredientId: 'ing-large-mango', quantity: 1, unit: 'piece' },
    ],
  };

  test('a Large cup draws the LARGE packet, not the Small one', () => {
    // The whole point of #11.
    assert.equal(resolveOptionStockLink(mango, 'large').ingredientId, 'ing-large-mango');
    assert.equal(resolveOptionStockLink(mango, 'small').ingredientId, 'ing-small-mango');
  });

  test('carries the quantity and unit of the matched size', () => {
    const scaled = {
      variantLinks: [
        { variantKey: 'small', ingredientId: 'i', quantity: 30, unit: 'g' },
        { variantKey: 'large', ingredientId: 'i', quantity: 90, unit: 'g' },
      ],
    };
    assert.equal(resolveOptionStockLink(scaled, 'large').quantity, 90);
    assert.equal(resolveOptionStockLink(scaled, 'large').unit, 'g');
  });

  test('an option with no per-size links keeps its usual link', () => {
    const cheese = { ingredientLink: { ingredientId: 'ing-cheese', quantity: 30, unit: 'g' } };
    assert.equal(resolveOptionStockLink(cheese, 'large').ingredientId, 'ing-cheese');
    assert.equal(resolveOptionStockLink(cheese, undefined).ingredientId, 'ing-cheese');
  });

  test('an UNMAPPED size deducts NOTHING rather than the generic link', () => {
    // Deducting nothing surfaces at the next stock-take and is recoverable.
    // Deducting the wrong packet corrupts two ingredients and reads as correct.
    const withBoth = { ...mango, ingredientLink: { ingredientId: 'ing-small-mango', quantity: 1 } };
    assert.equal(resolveOptionStockLink(withBoth, 'medium'), null);
  });

  test('falls back to the generic link when the line records no size', () => {
    // Orders punched before sizes were added must keep deducting as they did.
    const withBoth = { ...mango, ingredientLink: { ingredientId: 'ing-legacy', quantity: 1 } };
    assert.equal(resolveOptionStockLink(withBoth, undefined).ingredientId, 'ing-legacy');
  });

  test('ignores a per-size row with no ingredient', () => {
    const half = { variantLinks: [{ variantKey: 'large', quantity: 1 }] };
    assert.equal(resolveOptionStockLink(half, 'large'), null);
  });

  test('returns null for an option that draws no stock at all', () => {
    assert.equal(resolveOptionStockLink({ id: 'x' }, 'large'), null);
    assert.equal(resolveOptionStockLink(undefined, 'large'), null);
  });

  test('matches size keys as strings', () => {
    const numeric = { variantLinks: [{ variantKey: 1, ingredientId: 'i', quantity: 1 }] };
    assert.equal(resolveOptionStockLink(numeric, '1').ingredientId, 'i');
  });
});
