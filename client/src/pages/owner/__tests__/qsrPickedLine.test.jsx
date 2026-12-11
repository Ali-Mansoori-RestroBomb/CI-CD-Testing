// Fast POS cart identity for add-on lines (#11).
//
// Merging two differently-flavoured cups is the dangerous failure: the kitchen
// makes one flavour twice, the other is never made, and stock comes off the
// wrong packet. Nothing on screen looks wrong.

import { describe, it, expect } from 'vitest';
import { pickedLineKey } from '../QsrPosPage.jsx';

const line = (variantKey, optionIds) => ({
  menuItemId: 'cup1',
  variantKey,
  selectedModifiers: optionIds.map((id) => ({ modifierGroupId: 'g-flavour', optionId: id })),
});

describe('pickedLineKey', () => {
  it('keeps two flavours of the same size APART', () => {
    expect(pickedLineKey(line('large', ['mango']))).not.toBe(pickedLineKey(line('large', ['choco'])));
  });

  it('keeps two sizes of the same flavour APART', () => {
    expect(pickedLineKey(line('large', ['mango']))).not.toBe(pickedLineKey(line('small', ['mango'])));
  });

  it('MERGES an identical repeat, so tapping twice makes qty 2', () => {
    expect(pickedLineKey(line('large', ['mango']))).toBe(pickedLineKey(line('large', ['mango'])));
  });

  it('merges the same pair of add-ons picked in a different order', () => {
    // Sorted signature — otherwise the same cup lands on two lines.
    expect(pickedLineKey(line('large', ['mango', 'nuts'])))
      .toBe(pickedLineKey(line('large', ['nuts', 'mango'])));
  });

  it('separates a plain line from one with add-ons', () => {
    expect(pickedLineKey(line('large', []))).not.toBe(pickedLineKey(line('large', ['mango'])));
  });

  it('distinguishes the same option id in different groups', () => {
    const a = { menuItemId: 'x', selectedModifiers: [{ modifierGroupId: 'g1', optionId: 'o' }] };
    const b = { menuItemId: 'x', selectedModifiers: [{ modifierGroupId: 'g2', optionId: 'o' }] };
    expect(pickedLineKey(a)).not.toBe(pickedLineKey(b));
  });

  it('handles a line with no size and no add-ons', () => {
    expect(pickedLineKey({ menuItemId: 'x' })).toBe('x__');
  });

  it('tolerates a missing line rather than throwing mid-punch', () => {
    expect(typeof pickedLineKey(undefined)).toBe('string');
  });
});
