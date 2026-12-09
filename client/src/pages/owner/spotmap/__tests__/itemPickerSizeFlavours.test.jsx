// Size-scoped flavours in the POS picker (#11, Crunchiz).
//
// "Customer orders a Large cup — POS shows only the 6 flavours available in
// Large packets (hiding Small/Medium-only flavours)."

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ItemPickerSheet from '../ItemPickerSheet.jsx';

const CUP = {
  _id: 'cup1',
  name: 'Crunchiz Cup',
  price: 100,
  priceVariants: [
    { key: 'small', label: 'Small', price: 100 },
    { key: 'large', label: 'Large', price: 180 },
  ],
  modifierGroups: [
    {
      id: 'g-flavour',
      name: 'Flavour',
      required: true,
      min: 1,
      max: 1,
      options: [
        { id: 'mango', label: 'Mango', priceAdjust: 0, variantKeys: ['small', 'large'] },
        { id: 'choco', label: 'Chocolate', priceAdjust: 0, variantKeys: ['small'] },
        { id: 'blue', label: 'Blueberry', priceAdjust: 0, variantKeys: ['large'] },
        { id: 'plain', label: 'Plain', priceAdjust: 0 },
      ],
    },
  ],
};

const setup = (item = CUP) => {
  const onAdd = vi.fn();
  render(
    <ItemPickerSheet
      item={item}
      effectivePrice={100}
      zoneVariant={null}
      onAdd={onAdd}
      onClose={() => {}}
      spotZone={null}
      globalZoneCfg={null}
    />
  );
  return { onAdd };
};

const pickSize = (label) => fireEvent.click(screen.getByRole('button', { name: new RegExp(label, 'i') }));

describe('size-scoped flavours', () => {
  it('shows only the flavours that exist in the selected size', () => {
    setup();
    pickSize('Large');

    expect(screen.queryByText('Blueberry')).toBeTruthy();
    expect(screen.queryByText('Mango')).toBeTruthy();
    expect(screen.queryByText('Chocolate')).toBeNull();   // Small-only
  });

  it('shows a different set for the other size', () => {
    setup();
    pickSize('Small');

    expect(screen.queryByText('Chocolate')).toBeTruthy();
    expect(screen.queryByText('Blueberry')).toBeNull();   // Large-only
  });

  it('always shows an option with no size restriction', () => {
    setup();
    pickSize('Large');
    expect(screen.queryByText('Plain')).toBeTruthy();
  });

  it('DROPS a flavour already picked when the size changes', () => {
    // Left selected it would be invisible on screen yet still punched — and the
    // server refuses it, so the counter would see a baffling error.
    setup();
    pickSize('Small');
    fireEvent.click(screen.getByText('Chocolate'));
    pickSize('Large');

    // Chocolate is gone from the screen and the required group is unsatisfied
    // again, so the add button must be disabled.
    expect(screen.queryByText('Chocolate')).toBeNull();
    const addBtn = screen.getByRole('button', { name: /add/i });
    expect(addBtn.disabled).toBe(true);
  });

  it('keeps a flavour valid in BOTH sizes across a size change', () => {
    setup();
    pickSize('Small');
    fireEvent.click(screen.getByText('Mango'));
    pickSize('Large');

    const addBtn = screen.getByRole('button', { name: /add/i });
    expect(addBtn.disabled).toBe(false);
  });

  it('sends the chosen size with the line so stock hits the right packet', () => {
    const { onAdd } = setup();
    pickSize('Large');
    fireEvent.click(screen.getByText('Blueberry'));
    fireEvent.click(screen.getByRole('button', { name: /add/i }));

    const line = onAdd.mock.calls[0][0];
    expect(line.variantKey).toBe('large');
    expect(line.selectedModifiers.map((m) => m.optionId)).toEqual(['blue']);
  });

  it('leaves an ordinary add-on menu completely alone', () => {
    // No variantKeys anywhere: every option shows in every size, as before.
    const pizza = {
      _id: 'p1',
      name: 'Margherita',
      price: 200,
      priceVariants: [
        { key: 'r', label: 'Regular', price: 200 },
        { key: 'l', label: 'Large', price: 320 },
      ],
      modifierGroups: [{
        id: 'g', name: 'Extras', min: 0, max: 2,
        options: [
          { id: 'cheese', label: 'Extra Cheese', priceAdjust: 30 },
          { id: 'olives', label: 'Olives', priceAdjust: 20 },
        ],
      }],
    };
    setup(pizza);
    expect(screen.queryByText('Extra Cheese')).toBeTruthy();
    expect(screen.queryByText('Olives')).toBeTruthy();
  });
});
