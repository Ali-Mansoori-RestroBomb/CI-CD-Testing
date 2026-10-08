import { describe, it, expect } from 'vitest';
import { needsPicker, hasOptions, isZoneMenuItem } from '../menuItemPicker.js';

const notChannelItem = () => false;

describe('menuItemPicker', () => {
  it('a plain item needs no picker and has no options', () => {
    const item = { priceVariants: [], modifierGroups: [] };
    expect(needsPicker(item, notChannelItem)).toBe(false);
    expect(hasOptions(item)).toBe(false);
  });

  it('an item with modifier groups needs the picker and has options', () => {
    const item = { modifierGroups: [{ name: 'Add-ons' }] };
    expect(needsPicker(item, notChannelItem)).toBe(true);
    expect(hasOptions(item)).toBe(true);
  });

  it('an item with 2+ non-zone price variants needs the picker and has options', () => {
    const item = { priceVariants: [{ key: 'half' }, { key: 'full' }] };
    expect(needsPicker(item, notChannelItem)).toBe(true);
    expect(hasOptions(item)).toBe(true);
  });

  it('a zone (AC/non-AC) item is auto-picked — no picker, no options badge', () => {
    const item = { priceVariants: [{ key: 'ac' }, { key: 'non_ac' }] };
    expect(isZoneMenuItem(item)).toBe(true);
    expect(needsPicker(item, notChannelItem)).toBe(false);
    expect(hasOptions(item)).toBe(false);
  });

  it('an item with only upsells needs the picker but has no options badge', () => {
    const item = { upsellItemIds: ['m1'] };
    expect(needsPicker(item, notChannelItem)).toBe(true);
    expect(hasOptions(item)).toBe(false);
  });
});

describe('needsPicker — upsell switched off for this POS', () => {
  it('a dish whose only option is "Goes well with" adds straight to the cart', () => {
    const item = { _id: 'x', upsellItemIds: ['y'] };
    expect(needsPicker(item, () => false)).toBe(true);
    expect(needsPicker(item, () => false, { upsell: false })).toBe(false);
  });
  it('a dish with add-ons still opens the picker', () => {
    const item = { _id: 'x', upsellItemIds: ['y'], modifierGroups: [{ name: 'Milk' }] };
    expect(needsPicker(item, () => false, { upsell: false })).toBe(true);
  });
});

