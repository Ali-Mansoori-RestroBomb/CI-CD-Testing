// client/src/pages/owner/spotmap/__tests__/OrderScreenKeys.test.jsx
// TDD suite for E4 fast-key handler on OrderScreen
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Stub matchMedia — jsdom/happy-dom don't implement it.
// pointer: coarse = false → handler should be ACTIVE in tests
if (!window.matchMedia) {
  window.matchMedia = () => ({ matches: false });
}

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1', tokenNumber: 1 } })) },
}));

import axios from '../../../../api/axiosInstance.js';
import OrderScreen from '../OrderScreen.jsx';

const RESTAURANT_ID = 'r1';
const menu = [
  { _id: 'm1', name: 'Cappuccino', price: 180, category: 'Coffee', isVeg: true },
  { _id: 'm2', name: 'Burger', price: 250, category: 'Food', isVeg: false },
  { _id: 'm3', name: 'Latte', price: 160, category: 'Coffee', isVeg: true },
];
const favorites = menu; // all three in faves so keys 1-3 map to them
const categoryColors = { Coffee: '#ef4444', Food: '#3b82f6' };
const target = { label: 'Counter' }; // counter — no tableId

function renderOS(overrides = {}) {
  return render(
    <OrderScreen
      restaurantId={RESTAURANT_ID}
      menu={menu}
      favorites={favorites}
      categoryColors={categoryColors}
      fastOrderMode="both"
      presetCharges={[]}
      offers={[]}
      target={target}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...overrides}
    />
  );
}

function keyDown(key) {
  fireEvent.keyDown(document, { key });
}

describe('OrderScreen fast-keys (E4)', () => {
  beforeEach(() => {
    axios.post.mockClear();
  });

  it('digit "1" adds the first visible item (Cappuccino) to the cart', () => {
    renderOS();
    // The shortcut hint bar confirms keys are wired
    keyDown('1');
    // After pressing 1, the quantity badge "1" should appear on Cappuccino
    // The cart shows the item name too
    expect(screen.getAllByText('Cappuccino').length).toBeGreaterThan(0);
    // A qty badge > 0 should now appear — the item is in the cart
    // We verify by checking that the cart total area shows the item
    // (punch button relies on cart.length > 0)
    const punchBtn = screen.getByRole('button', { name: /punch/i });
    expect(punchBtn).not.toBeDisabled();
  });

  it('pressing "1" twice adds qty 2 of the first item', () => {
    renderOS();
    keyDown('1');
    keyDown('1');
    // Qty badge "2" should now be rendered somewhere in the doc
    expect(document.body.textContent).toMatch(/2/);
    // The total should be 360 (180 * 2)
    expect(document.body.textContent).toContain('360');
  });

  it('"/" focuses the search input', () => {
    renderOS();
    const searchInput = screen.getByPlaceholderText(/search/i);
    keyDown('/');
    expect(document.activeElement).toBe(searchInput);
  });

  it('"Enter" triggers a punch POST when cart is non-empty', async () => {
    const onPunched = vi.fn();
    renderOS({ onPunched });
    keyDown('1'); // add item
    keyDown('Enter');
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
  });

  it('"Esc" calls onBack', () => {
    const onBack = vi.fn();
    renderOS({ onBack });
    keyDown('Escape');
    expect(onBack).toHaveBeenCalled();
  });

  it('"H" calls onHold', () => {
    const onHold = vi.fn();
    renderOS({ onHold });
    keyDown('1');
    keyDown('h');
    expect(onHold).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ menuItemId: 'm1' })])
    );
  });

  it('"T" toggles takeaway when fastOrderMode is "both"', () => {
    renderOS({ fastOrderMode: 'both' });
    // starts as dine-in (isTakeaway=false)
    const takeawayBtn = screen.getByRole('button', { name: /takeaway/i });
    // aria-pressed should start false
    expect(takeawayBtn.getAttribute('aria-pressed')).toBe('false');
    keyDown('t');
    expect(takeawayBtn.getAttribute('aria-pressed')).toBe('true');
    keyDown('t');
    expect(takeawayBtn.getAttribute('aria-pressed')).toBe('false');
  });

  it('"T" does nothing when fastOrderMode is "dine_in"', () => {
    renderOS({ fastOrderMode: 'dine_in' });
    // No toggle rendered — just ensure no error thrown
    keyDown('t');
    expect(screen.queryByRole('button', { name: /takeaway/i })).toBeNull();
  });

  it('keys are IGNORED when an input is focused', () => {
    renderOS();
    const customerNameInput = screen.getByPlaceholderText(/customer name/i);
    customerNameInput.focus();
    keyDown('1');
    // Cart should remain empty — punch button should be disabled
    const punchBtn = screen.getByRole('button', { name: /punch/i });
    expect(punchBtn).toBeDisabled();
  });

  it('keys are IGNORED when the search input is focused', () => {
    renderOS();
    const searchInput = screen.getByPlaceholderText(/search/i);
    searchInput.focus();
    keyDown('2');
    // Cart still empty
    const punchBtn = screen.getByRole('button', { name: /punch/i });
    expect(punchBtn).toBeDisabled();
  });

  it('fastKeys map overrides numeric shortcut for a pinned item', () => {
    // fastKeys: { 'm2': '1' } — pressing '1' should add Burger (m2), not Cappuccino (m1)
    const fastKeys = { m2: '1' };
    renderOS({ fastKeys });
    keyDown('1');
    // Burger should appear in cart, not Cappuccino
    // Check that 'Burger' appears in cart column (more than just in the grid)
    const punchBtn = screen.getByRole('button', { name: /punch/i });
    expect(punchBtn).not.toBeDisabled();
    // Total should be 250 (Burger price), not 180
    expect(document.body.textContent).toContain('250');
  });

  it('"2" adds the second visible item (Burger)', () => {
    renderOS();
    keyDown('2');
    const punchBtn = screen.getByRole('button', { name: /punch/i });
    expect(punchBtn).not.toBeDisabled();
    expect(document.body.textContent).toContain('250');
  });
});
