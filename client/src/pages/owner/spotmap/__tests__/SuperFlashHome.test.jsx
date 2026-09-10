import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import SuperFlashHome from '../SuperFlashHome.jsx';

const menu = [
  { _id: 'm1', name: 'Cold Coffee', price: 120, category: 'Beverages', isVeg: true, isAvailable: true },
  { _id: 'm2', name: 'Cappuccino', price: 150, category: 'Beverages', isVeg: true, isAvailable: true,
    priceVariants: [{ key: 'reg', label: 'Regular', price: 150 }, { key: 'lg', label: 'Large', price: 180 }] },
  { _id: 'm3', name: 'Fries', price: 99, category: 'Snacks', isVeg: true, isAvailable: true },
];

const props = (over = {}) => ({
  restaurantId: 'r1',
  restaurant: { _id: 'r1', settings: {} },
  menu,
  categoryColors: {},
  cart: [],
  onCartChange: vi.fn(),
  ...over,
});

describe('SuperFlashHome', () => {
  it('renders every item across every category on one scroll, no category tabs', () => {
    render(<SuperFlashHome {...props()} />);
    expect(screen.getByText('Cold Coffee')).toBeInTheDocument();
    expect(screen.getByText('Cappuccino')).toBeInTheDocument();
    expect(screen.getByText('Fries')).toBeInTheDocument();
    expect(screen.getByText('Beverages')).toBeInTheDocument();
    expect(screen.getByText('Snacks')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });

  it('tapping a plain item adds it directly, no picker', () => {
    const onCartChange = vi.fn();
    render(<SuperFlashHome {...props({ onCartChange })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    expect(onCartChange).toHaveBeenCalledWith([
      expect.objectContaining({ menuItemId: 'm1', name: 'Cold Coffee', price: 120, quantity: 1 }),
    ]);
  });

  it('tapping the same plain item again increments its quantity in place', () => {
    const onCartChange = vi.fn();
    const cart = [{ menuItemId: 'm1', name: 'Cold Coffee', price: 120, quantity: 1 }];
    render(<SuperFlashHome {...props({ cart, onCartChange })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cold Coffee/ }));
    expect(onCartChange).toHaveBeenCalledWith([
      expect.objectContaining({ menuItemId: 'm1', quantity: 2 }),
    ]);
  });

  it('shows the qty badge on a plain item already in the cart', () => {
    const cart = [{ menuItemId: 'm1', name: 'Cold Coffee', price: 120, quantity: 2 }];
    render(<SuperFlashHome {...props({ cart })} />);
    // Scoped to the Cold Coffee card itself: a fast-key keycap on another card
    // (position-based, 1-9) can coincidentally show the same digit as this
    // item's quantity, so an unscoped getByText('2') is ambiguous. Within the
    // card, the quantity legitimately renders twice by design (a desktop-only
    // top badge plus the mobile-visible inline stepper), so assert presence
    // via getAllByText rather than the exact-one-match getByText.
    const card = screen.getByRole('button', { name: /Cold Coffee/ });
    expect(within(card).getAllByText('2').length).toBeGreaterThan(0);
  });

  it('tapping an item with variants opens the picker instead of adding directly', () => {
    const onCartChange = vi.fn();
    render(<SuperFlashHome {...props({ onCartChange })} />);
    fireEvent.click(screen.getByRole('button', { name: /Cappuccino/ }));
    expect(onCartChange).not.toHaveBeenCalled();
    expect(screen.getByText('Regular')).toBeInTheDocument(); // ItemPickerSheet rendered
  });

  it('search filters the grid across all categories', () => {
    render(<SuperFlashHome {...props()} />);
    fireEvent.change(screen.getByPlaceholderText(/search menu items/i), { target: { value: 'fries' } });
    expect(screen.getByText('Fries')).toBeInTheDocument();
    expect(screen.queryByText('Cold Coffee')).not.toBeInTheDocument();
  });

  // Important #6 (final-review-findings.md): on a single continuous scroll,
  // category order IS the navigation model — settings.categoryOrder must be
  // honored here the same way OrderScreen's left rail honors it
  // (OrderScreen.jsx:482-486, orderCategories from categoryOrder.js).
  it('orders category headers by settings.categoryOrder, not raw menu-array insertion order', () => {
    // Menu-array order is Beverages, then Snacks (Cold Coffee/Cappuccino are
    // Beverages, Fries is Snacks) — the owner has arranged Snacks first.
    render(<SuperFlashHome {...props({
      restaurant: { _id: 'r1', settings: { categoryOrder: ['Snacks', 'Beverages'] } },
    })} />);
    const headers = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headers).toEqual(['Snacks', 'Beverages']);
  });

  it('falls back to alphabetical for categories the owner never arranged', () => {
    render(<SuperFlashHome {...props()} />); // no categoryOrder in settings
    const headers = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headers).toEqual(['Beverages', 'Snacks']); // alphabetical, unchanged default
  });
});
