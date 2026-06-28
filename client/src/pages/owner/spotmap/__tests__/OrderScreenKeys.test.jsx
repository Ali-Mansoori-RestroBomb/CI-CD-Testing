// client/src/pages/owner/spotmap/__tests__/OrderScreenKeys.test.jsx
// TDD suite for E4 fast-key handler on OrderScreen
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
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
    const punchBtn = screen.getByRole('button', { name: /punch \(pay later\)/i });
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
    const punchBtn = screen.getByRole('button', { name: /punch \(pay later\)/i });
    expect(punchBtn).toBeDisabled();
  });

  it('keys are IGNORED when the search input is focused', () => {
    renderOS();
    const searchInput = screen.getByPlaceholderText(/search/i);
    searchInput.focus();
    keyDown('2');
    // Cart still empty
    const punchBtn = screen.getByRole('button', { name: /punch \(pay later\)/i });
    expect(punchBtn).toBeDisabled();
  });

  it('fastKeys map overrides numeric shortcut for a pinned item', () => {
    // fastKeys: { 'm2': '1' } — pressing '1' should add Burger (m2), not Cappuccino (m1)
    const fastKeys = { m2: '1' };
    renderOS({ fastKeys });
    keyDown('1');
    // Burger should appear in cart, not Cappuccino
    // Check that 'Burger' appears in cart column (more than just in the grid)
    const punchBtn = screen.getByRole('button', { name: /punch \(pay later\)/i });
    expect(punchBtn).not.toBeDisabled();
    // Total should be 250 (Burger price), not 180
    expect(document.body.textContent).toContain('250');
  });

  it('"2" adds the second visible item (Burger)', () => {
    renderOS();
    keyDown('2');
    const punchBtn = screen.getByRole('button', { name: /punch \(pay later\)/i });
    expect(punchBtn).not.toBeDisabled();
    expect(document.body.textContent).toContain('250');
  });

  it('digit key is a no-op when the offers deal-cards view is showing', () => {
    // Provide a combo offer so liveOfferCount > 0 and the Offers rail entry renders.
    const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const comboOffer = {
      _id: 'oc1',
      label: 'Combo',
      type: 'combo',
      comboItems: [{ itemId: 'm1', qty: 1, name: 'Cappuccino' }],
      comboPrice: 150,
      isActive: true,
      startAt: past,
      endAt: future,
    };
    renderOS({ offers: [comboOffer] });

    // Switch to offers view (offers rail entry is in the DOM even when CSS-hidden).
    const offersEntry = document.querySelector('[data-testid="offers-rail-entry"]');
    expect(offersEntry).toBeTruthy();
    fireEvent.click(offersEntry);

    // Pressing "1" in offers view must NOT add an item to the cart.
    keyDown('1');

    const punchBtn = screen.getByRole('button', { name: /punch \(pay later\)/i });
    expect(punchBtn).toBeDisabled();
  });

  it('item card shows a single plain price — no strikethrough, no OFFER badge', () => {
    // MenuItem has no offerPrice field; card must render one plain price only.
    renderOS();
    // No <s> (strikethrough) element should exist in the item grid area
    const strikethroughs = document.querySelectorAll('s');
    expect(strikethroughs).toHaveLength(0);
    // No element with text "OFFER" (the dead amber badge)
    expect(screen.queryByText('OFFER')).toBeNull();
    // The plain price "180" (Cappuccino) is present in the grid
    expect(document.body.textContent).toContain('180');
  });

  it('freshness: Enter punch uses latest cart and customerName after click-add + type (stale-closure regression)', async () => {
    // This test catches the pre-fix bug where the keydown handler closed over a
    // stale `punch` function that saw an empty cart / blank customerName because
    // clicking an item card or typing into the name field did not re-register
    // the effect (those state vars were not in the effect deps).
    const onPunched = vi.fn();
    renderOS({ onPunched });

    // 1. Add Cappuccino by CLICKING its card (not a keypress)
    const cappucinoCard = screen.getByRole('button', { name: /cappuccino/i });
    await act(async () => {
      fireEvent.click(cappucinoCard);
    });

    // 2. Type a customer name into the name input
    const nameInput = screen.getByPlaceholderText(/customer name/i);
    await act(async () => {
      fireEvent.change(nameInput, { target: { value: 'Riya' } });
    });

    // 3. Blur the input so the focus-guard doesn't block Enter
    await act(async () => {
      fireEvent.blur(nameInput);
    });

    // 4. Fire Enter on document
    await act(async () => {
      keyDown('Enter');
    });

    // 5. The POST must have been called (cart was non-empty at keypress time)
    await waitFor(() => expect(axios.post).toHaveBeenCalled());

    // 6. Payload must include Cappuccino in items AND the typed customerName
    const postPayload = axios.post.mock.calls[0][1];
    expect(postPayload.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ menuItemId: 'm1' }),
      ])
    );
    expect(postPayload.customerName).toBe('Riya');

    // 7. onPunched callback fired
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
  });
});
