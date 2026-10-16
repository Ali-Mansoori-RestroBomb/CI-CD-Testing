import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import SuperFlashHome from '../SuperFlashHome.jsx';

const menu = [
  { _id: 'm1', name: 'Cold Coffee', price: 120, category: 'Beverages', isVeg: true, isAvailable: true },
  { _id: 'm2', name: 'Masala Chai', price: 60, category: 'Beverages', isVeg: true, isAvailable: true },
  { _id: 'm3', name: 'Fries', price: 99, category: 'Snacks', isVeg: true, isAvailable: true },
  { _id: 'm4', name: 'Nachos', price: 180, category: 'Snacks', isVeg: true, isAvailable: true },
];

const props = (over = {}) => ({
  restaurantId: 'r1',
  restaurant: { _id: 'r1', settings: {}, flags: {} },
  menu,
  categoryColors: {},
  cart: [],
  onCartChange: vi.fn(),
  ...over,
});

const withFlag = (frequentItemIds, flag = true) => props({
  restaurant: { _id: 'r1', settings: { frequentItemIds }, flags: { pinnedBestsellers: flag } },
});

/** Headings in the order they appear on the single scroll. */
const headings = () => screen.getAllByRole('heading').map((h) => h.textContent);

describe('Super Flash — pinned best sellers', () => {
  it('pins a "Best sellers" block above the first category', () => {
    render(<SuperFlashHome {...withFlag(['m3', 'm1', 'm4'])} />);
    expect(headings()[0]).toBe('Best sellers');
    expect(headings()).toContain('Beverages');
  });

  it('puts the cron\'s most-sold dish first inside the block', () => {
    render(<SuperFlashHome {...withFlag(['m3', 'm1', 'm4'])} />);
    const block = screen.getByRole('heading', { name: 'Best sellers' }).parentElement;
    const names = within(block).getAllByRole('button').map((b) => b.getAttribute('aria-label'));
    expect(names[0]).toMatch(/Fries/);
  });

  it('leaves each pinned dish in its own category too, so a cashier who knows the menu still finds it', () => {
    render(<SuperFlashHome {...withFlag(['m3', 'm1', 'm4'])} />);
    // Fries is pinned AND under Snacks — two cards, not one moved card.
    expect(screen.getAllByRole('button', { name: /Fries/ })).toHaveLength(2);
  });

  it('adds to the cart from the pinned card exactly as from the category card', () => {
    const onCartChange = vi.fn();
    render(<SuperFlashHome {...withFlag(['m3', 'm1', 'm4'])} onCartChange={onCartChange} />);
    const block = screen.getByRole('heading', { name: 'Best sellers' }).parentElement;
    fireEvent.click(within(block).getAllByRole('button')[0]);
    expect(onCartChange).toHaveBeenCalledWith([
      expect.objectContaining({ menuItemId: 'm3', name: 'Fries', price: 99, quantity: 1 }),
    ]);
  });

  it('renders no block at a store without the flag', () => {
    render(<SuperFlashHome {...withFlag(['m3', 'm1', 'm4'], false)} />);
    expect(screen.queryByRole('heading', { name: 'Best sellers' })).not.toBeInTheDocument();
  });

  it('renders no block before the cron has a list — and does NOT pin the whole menu', () => {
    render(<SuperFlashHome {...withFlag([])} />);
    expect(screen.queryByRole('heading', { name: 'Best sellers' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Cold Coffee/ })).toHaveLength(1);
  });

  it('hides the block while searching, where the query is the navigation', () => {
    render(<SuperFlashHome {...withFlag(['m3', 'm1', 'm4'])} />);
    expect(screen.getByRole('heading', { name: 'Best sellers' })).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/Search menu items/), { target: { value: 'fries' } });
    expect(screen.queryByRole('heading', { name: 'Best sellers' })).not.toBeInTheDocument();
  });

  it('yields to a real category called "Best sellers" rather than shadowing it', () => {
    const own = [...menu, { _id: 'm5', name: 'House Special', price: 200, category: 'Best sellers', isAvailable: true }];
    render(<SuperFlashHome {...props({
      menu: own,
      restaurant: { _id: 'r1', settings: { frequentItemIds: ['m3', 'm1', 'm4'] }, flags: { pinnedBestsellers: true } },
    })} />);
    expect(screen.getAllByRole('heading', { name: 'Best sellers' })).toHaveLength(1);
    expect(screen.getByText('House Special')).toBeInTheDocument();
  });
});
