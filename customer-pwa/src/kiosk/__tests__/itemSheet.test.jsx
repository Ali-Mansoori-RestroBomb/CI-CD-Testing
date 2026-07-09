/**
 * Vitest: ItemSheet — item customization slide-up sheet.
 * - Size = required single-select, pre-selects the first/most-popular variant.
 * - Add-ons = optional toggles from modifierGroups[].options, each +priceAdjust.
 * - Add button label shows the live line total (variant/base + add-ons) x qty.
 * - onAdd receives { variantKey, variantLabel, addOns, qty }; onClose fires on close tap.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ItemSheet from '../screens/ItemSheet.jsx';

const bigCrunch = {
  _id: 'item-1',
  name: 'Big Crunch',
  category: 'Crunch',
  price: 99,
  isVeg: true,
  priceVariants: [
    { key: 'small', label: 'Small', price: 79 },
    { key: 'big', label: 'Big', price: 149 },
  ],
  modifierGroups: [
    {
      id: 'addons',
      name: 'Add-ons',
      required: false,
      options: [
        { id: 'cheese', label: 'Extra Cheese', priceAdjust: 20 },
        { id: 'paneer', label: 'Extra Paneer', priceAdjust: 30 },
      ],
    },
  ],
};

describe('ItemSheet', () => {
  it('pre-selects the first variant and shows the base line total', () => {
    render(<ItemSheet item={bigCrunch} onAdd={vi.fn()} onClose={vi.fn()} />);
    expect(screen.getByTestId('kiosk-variant-small')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('kiosk-item-sheet-add')).toHaveTextContent('₹79');
  });

  it('selecting Big + toggling Extra Cheese shows the live total and calls onAdd with the right payload', () => {
    const onAdd = vi.fn();
    render(<ItemSheet item={bigCrunch} onAdd={onAdd} onClose={vi.fn()} />);

    fireEvent.click(screen.getByTestId('kiosk-variant-big'));
    fireEvent.click(screen.getByTestId('kiosk-addon-cheese'));

    const addButton = screen.getByTestId('kiosk-item-sheet-add');
    expect(addButton).toHaveTextContent('₹169');

    fireEvent.click(addButton);
    expect(onAdd).toHaveBeenCalledWith({
      variantKey: 'big',
      variantLabel: 'Big',
      addOns: [{ id: 'cheese', label: 'Extra Cheese', priceAdjust: 20 }],
      qty: 1,
    });
  });

  it('quantity stepper scales the live total and the onAdd payload', () => {
    const onAdd = vi.fn();
    render(<ItemSheet item={bigCrunch} onAdd={onAdd} onClose={vi.fn()} />);

    fireEvent.click(screen.getByTestId('kiosk-variant-big'));
    fireEvent.click(screen.getByTestId('kiosk-qty-inc'));
    fireEvent.click(screen.getByTestId('kiosk-qty-inc'));

    expect(screen.getByTestId('kiosk-qty-value')).toHaveTextContent('3');
    expect(screen.getByTestId('kiosk-item-sheet-add')).toHaveTextContent('₹447');

    fireEvent.click(screen.getByTestId('kiosk-item-sheet-add'));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ variantKey: 'big', qty: 3 })
    );
  });

  it('the quantity stepper never goes below 1', () => {
    render(<ItemSheet item={bigCrunch} onAdd={vi.fn()} onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId('kiosk-qty-dec'));
    expect(screen.getByTestId('kiosk-qty-value')).toHaveTextContent('1');
  });

  it('calls onClose when the close button is tapped', () => {
    const onClose = vi.fn();
    render(<ItemSheet item={bigCrunch} onAdd={vi.fn()} onClose={onClose} />);
    fireEvent.click(screen.getByTestId('kiosk-item-sheet-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('handles an item with no variants (base price + optional add-ons only)', () => {
    const simpleWithAddOns = {
      _id: 'item-2',
      name: 'Loaded Fries',
      price: 89,
      isVeg: false,
      modifierGroups: [
        {
          id: 'addons',
          name: 'Add-ons',
          options: [{ id: 'mayo', label: 'Extra Mayo', priceAdjust: 10 }],
        },
      ],
    };
    const onAdd = vi.fn();
    render(<ItemSheet item={simpleWithAddOns} onAdd={onAdd} onClose={vi.fn()} />);

    expect(screen.getByTestId('kiosk-item-sheet-add')).toHaveTextContent('₹89');
    fireEvent.click(screen.getByTestId('kiosk-addon-mayo'));
    expect(screen.getByTestId('kiosk-item-sheet-add')).toHaveTextContent('₹99');

    fireEvent.click(screen.getByTestId('kiosk-item-sheet-add'));
    expect(onAdd).toHaveBeenCalledWith({
      variantKey: null,
      variantLabel: null,
      addOns: [{ id: 'mayo', label: 'Extra Mayo', priceAdjust: 10 }],
      qty: 1,
    });
  });
});
