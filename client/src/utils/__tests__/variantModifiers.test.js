// Mirror of server/src/utils/variantModifiers.test.js — the POS filter and the
// stock deduction must stay in lockstep, so both copies run the same cases.
import { describe, it as test, expect } from 'vitest';

import {
  optionAllowedForVariant,
  optionsForVariant,
  modifierGroupsForVariant,
  resolveOptionStockLink,
} from '../variantModifiers.js';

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
    expect(optionAllowedForVariant(FLAVOURS.options[1], 'small')).toBe(true);
    expect(optionAllowedForVariant(FLAVOURS.options[1], 'large')).toBe(false);
  });

  test('an option with NO variantKeys fits every size', () => {
    // Extra Cheese does not care what size the pizza is.
    expect(optionAllowedForVariant({ id: 'x' }, 'large')).toBe(true);
    expect(optionAllowedForVariant({ id: 'x', variantKeys: [] }, 'large')).toBe(true);
  });

  test('hides nothing when the line has no size', () => {
    // Never withhold a flavour from the counter because of missing data.
    expect(optionAllowedForVariant(FLAVOURS.options[2], undefined)).toBe(true);
    expect(optionAllowedForVariant(FLAVOURS.options[2], '')).toBe(true);
  });

  test('compares as strings — keys may arrive from a form as numbers', () => {
    expect(optionAllowedForVariant({ variantKeys: [1, 2] }, '1')).toBe(true);
    expect(optionAllowedForVariant({ variantKeys: ['1'] }, 1)).toBe(true);
    expect(optionAllowedForVariant({ variantKeys: [1] }, '3')).toBe(false);
  });

  test('tolerates a missing option', () => {
    expect(optionAllowedForVariant(undefined, 'large')).toBe(true);
  });
});

describe('optionsForVariant', () => {
  test('a Large cup shows only Large flavours', () => {
    // The acceptance criterion from the sheet.
    expect(optionsForVariant(FLAVOURS, 'large').map((o) => o.id)).toEqual(['mango', 'blue', 'plain']);
  });

  test('a Small cup shows a different set', () => {
    expect(optionsForVariant(FLAVOURS, 'small').map((o) => o.id)).toEqual(['mango', 'choco', 'plain']);
  });

  test('an unknown size falls back to the size-agnostic options only', () => {
    expect(optionsForVariant(FLAVOURS, 'family').map((o) => o.id)).toEqual(['plain']);
  });

  test('with no size selected, everything is offered', () => {
    expect(optionsForVariant(FLAVOURS, null).length).toBe(4);
  });

  test('tolerates a group with no options', () => {
    expect(optionsForVariant({ id: 'g' }, 'large')).toEqual([]);
    expect(optionsForVariant(undefined, 'large')).toEqual([]);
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
    expect(out.map((g) => g.id)).toEqual(['g-flavour', 'g-dip']);
    expect(out[0].options.map((o) => o.id)).toEqual(['mango', 'blue', 'plain']);
  });

  test('DROPS a group left with no options', () => {
    // A required group with nothing in it would block the punch entirely.
    expect(modifierGroupsForVariant(item, 'large').some((g) => g.id === 'g-xl')).toBe(false);
  });

  test('does not mutate the item', () => {
    modifierGroupsForVariant(item, 'large');
    expect(item.modifierGroups[0].options.length).toBe(4);
  });

  test('tolerates an item with no groups', () => {
    expect(modifierGroupsForVariant({}, 'large')).toEqual([]);
    expect(modifierGroupsForVariant(undefined, 'large')).toEqual([]);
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
    expect(resolveOptionStockLink(mango, 'large').ingredientId).toBe('ing-large-mango');
    expect(resolveOptionStockLink(mango, 'small').ingredientId).toBe('ing-small-mango');
  });

  test('carries the quantity and unit of the matched size', () => {
    const scaled = {
      variantLinks: [
        { variantKey: 'small', ingredientId: 'i', quantity: 30, unit: 'g' },
        { variantKey: 'large', ingredientId: 'i', quantity: 90, unit: 'g' },
      ],
    };
    expect(resolveOptionStockLink(scaled, 'large').quantity).toBe(90);
    expect(resolveOptionStockLink(scaled, 'large').unit).toBe('g');
  });

  test('an option with no per-size links keeps its usual link', () => {
    const cheese = { ingredientLink: { ingredientId: 'ing-cheese', quantity: 30, unit: 'g' } };
    expect(resolveOptionStockLink(cheese, 'large').ingredientId).toBe('ing-cheese');
    expect(resolveOptionStockLink(cheese, undefined).ingredientId).toBe('ing-cheese');
  });

  test('an UNMAPPED size deducts NOTHING rather than the generic link', () => {
    // Deducting nothing surfaces at the next stock-take and is recoverable.
    // Deducting the wrong packet corrupts two ingredients and reads as correct.
    const withBoth = { ...mango, ingredientLink: { ingredientId: 'ing-small-mango', quantity: 1 } };
    expect(resolveOptionStockLink(withBoth, 'medium')).toBe(null);
  });

  test('falls back to the generic link when the line records no size', () => {
    // Orders punched before sizes were added must keep deducting as they did.
    const withBoth = { ...mango, ingredientLink: { ingredientId: 'ing-legacy', quantity: 1 } };
    expect(resolveOptionStockLink(withBoth, undefined).ingredientId).toBe('ing-legacy');
  });

  test('ignores a per-size row with no ingredient', () => {
    const half = { variantLinks: [{ variantKey: 'large', quantity: 1 }] };
    expect(resolveOptionStockLink(half, 'large')).toBe(null);
  });

  test('returns null for an option that draws no stock at all', () => {
    expect(resolveOptionStockLink({ id: 'x' }, 'large')).toBe(null);
    expect(resolveOptionStockLink(undefined, 'large')).toBe(null);
  });

  test('matches size keys as strings', () => {
    const numeric = { variantLinks: [{ variantKey: 1, ingredientId: 'i', quantity: 1 }] };
    expect(resolveOptionStockLink(numeric, '1').ingredientId).toBe('i');
  });
});
