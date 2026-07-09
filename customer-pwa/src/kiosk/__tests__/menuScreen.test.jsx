/**
 * Vitest: MenuScreen — category rail + item grid + running cart bar.
 * - Simple items (no variants/modifiers) call onQuickAdd.
 * - Items with priceVariants or modifierGroups call onCustomize.
 * - Category rail filters the visible grid.
 * - Cart bar is hidden at count 0, shown with live count/total otherwise, and
 *   taps through to onViewCart.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import MenuScreen from '../screens/MenuScreen.jsx';

const cola = { _id: 'cola', name: 'Cola 250ml', category: 'Drinks', price: 40, isVeg: true };
const bigCrunch = {
  _id: 'big-crunch',
  name: 'Big Crunch',
  category: 'Crunch',
  price: 149,
  isVeg: true,
  priceVariants: [
    { key: 'small', label: 'Small', price: 79 },
    { key: 'big', label: 'Big', price: 149 },
  ],
};
const loadedFries = {
  _id: 'loaded-fries',
  name: 'Loaded Fries',
  category: 'Crunch',
  price: 89,
  isVeg: false,
  modifierGroups: [
    { id: 'addons', name: 'Add-ons', options: [{ id: 'mayo', label: 'Extra Mayo', priceAdjust: 10 }] },
  ],
};

const categories = ['Crunch', 'Drinks'];
const itemsByCategory = {
  Crunch: [bigCrunch, loadedFries],
  Drinks: [cola],
};

describe('MenuScreen', () => {
  it('an item with no variants/modifiers calls onQuickAdd on tap', () => {
    const onQuickAdd = vi.fn();
    render(
      <MenuScreen
        categories={['Drinks']}
        itemsByCategory={{ Drinks: [cola] }}
        cart={{ count: 0, total: 0 }}
        onCustomize={vi.fn()}
        onQuickAdd={onQuickAdd}
        onViewCart={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId('kiosk-item-action-cola'));
    expect(onQuickAdd).toHaveBeenCalledWith(cola);
  });

  it('an item with priceVariants calls onCustomize on tap', () => {
    const onCustomize = vi.fn();
    render(
      <MenuScreen
        categories={['Crunch']}
        itemsByCategory={{ Crunch: [bigCrunch] }}
        cart={{ count: 0, total: 0 }}
        onCustomize={onCustomize}
        onQuickAdd={vi.fn()}
        onViewCart={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId('kiosk-item-action-big-crunch'));
    expect(onCustomize).toHaveBeenCalledWith(bigCrunch);
  });

  it('an item with modifierGroups (but no variants) also calls onCustomize', () => {
    const onCustomize = vi.fn();
    render(
      <MenuScreen
        categories={['Crunch']}
        itemsByCategory={{ Crunch: [loadedFries] }}
        cart={{ count: 0, total: 0 }}
        onCustomize={onCustomize}
        onQuickAdd={vi.fn()}
        onViewCart={vi.fn()}
      />
    );

    fireEvent.click(screen.getByTestId('kiosk-item-action-loaded-fries'));
    expect(onCustomize).toHaveBeenCalledWith(loadedFries);
  });

  it('the category rail filters the visible grid', () => {
    render(
      <MenuScreen
        categories={categories}
        itemsByCategory={itemsByCategory}
        cart={{ count: 0, total: 0 }}
        onCustomize={vi.fn()}
        onQuickAdd={vi.fn()}
        onViewCart={vi.fn()}
      />
    );

    expect(screen.getByTestId('kiosk-item-big-crunch')).toBeInTheDocument();
    expect(screen.queryByTestId('kiosk-item-cola')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('kiosk-category-Drinks'));

    expect(screen.getByTestId('kiosk-item-cola')).toBeInTheDocument();
    expect(screen.queryByTestId('kiosk-item-big-crunch')).not.toBeInTheDocument();
  });

  it('hides the cart bar at count 0 and shows live count/total otherwise, calling onViewCart on tap', () => {
    const { rerender } = render(
      <MenuScreen
        categories={categories}
        itemsByCategory={itemsByCategory}
        cart={{ count: 0, total: 0 }}
        onCustomize={vi.fn()}
        onQuickAdd={vi.fn()}
        onViewCart={vi.fn()}
      />
    );
    expect(screen.queryByTestId('kiosk-cart-bar')).not.toBeInTheDocument();

    const onViewCart = vi.fn();
    rerender(
      <MenuScreen
        categories={categories}
        itemsByCategory={itemsByCategory}
        cart={{ count: 2, total: 268 }}
        onCustomize={vi.fn()}
        onQuickAdd={vi.fn()}
        onViewCart={onViewCart}
      />
    );

    const cartBar = screen.getByTestId('kiosk-cart-bar');
    expect(cartBar).toHaveTextContent('2');
    expect(cartBar).toHaveTextContent('268');
    fireEvent.click(cartBar);
    expect(onViewCart).toHaveBeenCalledTimes(1);
  });
});
