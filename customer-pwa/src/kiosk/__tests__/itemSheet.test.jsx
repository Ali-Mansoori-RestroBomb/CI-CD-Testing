/**
 * Vitest: ItemSheet — item customization slide-up sheet.
 * - Size = required single-select, pre-selects the first variant.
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

  it('a max:1 group is single-select: picking a second option deselects the first', () => {
    const item = {
      _id: 'item-3',
      name: 'Iced Tea',
      price: 60,
      modifierGroups: [
        {
          id: 'sweetness',
          name: 'Sweetness',
          required: false,
          max: 1,
          options: [
            { id: 'less-sweet', label: 'Less sweet', priceAdjust: 0 },
            { id: 'regular-sweet', label: 'Regular sweet', priceAdjust: 0 },
          ],
        },
      ],
    };
    const onAdd = vi.fn();
    render(<ItemSheet item={item} onAdd={onAdd} onClose={vi.fn()} />);

    fireEvent.click(screen.getByTestId('kiosk-addon-less-sweet'));
    expect(screen.getByTestId('kiosk-addon-less-sweet')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('kiosk-addon-regular-sweet'));
    expect(screen.getByTestId('kiosk-addon-regular-sweet')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('kiosk-addon-less-sweet')).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByTestId('kiosk-item-sheet-add'));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        addOns: [{ id: 'regular-sweet', label: 'Regular sweet', priceAdjust: 0 }],
      })
    );
  });

  it('a required group blocks Add until an option is chosen, then enables it', () => {
    const item = {
      _id: 'item-4',
      name: 'Bubble Tea',
      price: 120,
      modifierGroups: [
        {
          id: 'base',
          name: 'Base',
          required: true,
          min: 1,
          max: 1,
          options: [
            { id: 'milk', label: 'Milk', priceAdjust: 0 },
            { id: 'fruit', label: 'Fruit', priceAdjust: 0 },
          ],
        },
      ],
    };
    const onAdd = vi.fn();
    render(<ItemSheet item={item} onAdd={onAdd} onClose={vi.fn()} />);

    const addButton = screen.getByTestId('kiosk-item-sheet-add');
    expect(addButton).toBeDisabled();

    fireEvent.click(screen.getByTestId('kiosk-addon-milk'));
    expect(addButton).toBeEnabled();

    fireEvent.click(addButton);
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ addOns: [{ id: 'milk', label: 'Milk', priceAdjust: 0 }] })
    );
  });

  it('a max:2 group allows up to two selections without deselecting the first', () => {
    const item = {
      _id: 'item-5',
      name: 'Loaded Nachos',
      price: 150,
      modifierGroups: [
        {
          id: 'toppings',
          name: 'Toppings',
          required: false,
          max: 2,
          options: [
            { id: 'salsa', label: 'Salsa', priceAdjust: 10 },
            { id: 'guac', label: 'Guac', priceAdjust: 20 },
            { id: 'sour-cream', label: 'Sour cream', priceAdjust: 15 },
          ],
        },
      ],
    };
    const onAdd = vi.fn();
    render(<ItemSheet item={item} onAdd={onAdd} onClose={vi.fn()} />);

    fireEvent.click(screen.getByTestId('kiosk-addon-salsa'));
    fireEvent.click(screen.getByTestId('kiosk-addon-guac'));
    expect(screen.getByTestId('kiosk-addon-salsa')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('kiosk-addon-guac')).toHaveAttribute('aria-pressed', 'true');

    // Third pick beyond max:2 is a no-op — salsa/guac stay selected.
    fireEvent.click(screen.getByTestId('kiosk-addon-sour-cream'));
    expect(screen.getByTestId('kiosk-addon-sour-cream')).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByTestId('kiosk-item-sheet-add'));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        addOns: [
          { id: 'salsa', label: 'Salsa', priceAdjust: 10 },
          { id: 'guac', label: 'Guac', priceAdjust: 20 },
        ],
      })
    );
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
