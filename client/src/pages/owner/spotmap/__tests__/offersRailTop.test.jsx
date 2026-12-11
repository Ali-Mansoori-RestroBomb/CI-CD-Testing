// client/src/pages/owner/spotmap/__tests__/offersRailTop.test.jsx
// TDD: Task 2 — Offers pinned at the top of the left rail → deal cards in the work area
//
// Verifies:
//  1. With 0 live offers: Offers rail entry is hidden
//  2. With live combo offers: "Offers" entry is the FIRST item in the left rail (above Faves/All)
//  3. Offers entry carries a count badge showing the number of live (non-price_override) offers
//  4. Selecting the Offers entry renders deal cards in the work area instead of the item grid
//  5. Each deal card shows: label, included item chips (combo), price (comboPrice), saving, + Add button
//  6. Tapping + Add on a combo card adds the combo items to the cart and selects the offer
//  7. After tapping + Add the cart sidebar shows the offer selected and the items added
//  8. The old top horizontal offers strip (data-testid="offers-row") is COMPLETELY gone
//  9. Selecting a category from the rail clears the Offers view and shows the item grid
// 10. Search overrides the Offers view and shows search results (not deal cards)
// 11. price_override offers do not appear as deal cards
//
// Narrow-mobile chip (data-testid="chip-offers", the category-bar equivalent of the
// rail entry — the rail itself is `hidden md:flex`, invisible below md, and originally
// had no mobile counterpart at all, which is what the admin dashboard reported as
// "can't see offers on mobile"):
// 12. With 0 live offers: chip is hidden
// 13. With live offers: chip renders in the category bar, with a count badge
// 14. Tapping the chip renders deal cards, same as the rail entry

import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../../api/axiosInstance.js', () => ({
  default: { post: vi.fn(() => Promise.resolve({ data: { _id: 'ord1', tokenNumber: 5 } })) },
}));
vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }) => <svg data-testid="upi-qr" data-value={value} />,
}));

import axios from '../../../../api/axiosInstance.js';
import OrderScreen from '../OrderScreen.jsx';

const RESTAURANT_ID = 'r1';
const menu = [
  { _id: 'm1', name: 'Espresso', price: 120, category: 'Coffee', isVeg: true, isAvailable: true },
  { _id: 'm2', name: 'Sandwich', price: 200, category: 'Food', isVeg: true, isAvailable: true },
];
const favorites = [menu[0]];
const target = { tableId: 't1', label: 'Spot 5' };

const past = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const future = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

const comboOffer = {
  _id: 'oc',
  label: 'Combo Deal',
  type: 'combo',
  comboItems: [
    { itemId: 'm1', qty: 1, name: 'Espresso' },
    { itemId: 'm2', qty: 1, name: 'Sandwich' },
  ],
  comboPrice: 280,
  isActive: true,
  startAt: past,
  endAt: future,
};

const pctOffer = {
  _id: 'of1',
  label: '15% Off',
  type: 'percentage',
  value: 15,
  isActive: true,
  startAt: past,
  endAt: future,
};

const priceOverrideOffer = {
  _id: 'po1',
  label: 'Happy Hour Espresso',
  type: 'price_override',
  value: 49,
  isActive: true,
  startAt: past,
  endAt: future,
};

function renderOS(overrides = {}) {
  return render(
    <OrderScreen
      restaurantId={RESTAURANT_ID}
      menu={menu}
      favorites={favorites}
      categoryColors={{}}
      fastOrderMode="both"
      presetCharges={[]}
      discounts={[]}
      offers={[]}
      target={target}
      onPunched={vi.fn()}
      onBack={vi.fn()}
      onHold={vi.fn()}
      {...overrides}
    />
  );
}

describe('OrderScreen — Offers rail entry + deal cards (Task 2)', () => {
  beforeEach(() => {
    axios.post.mockClear();
  });

  // ── (1) 0 offers → Offers rail entry hidden ─────────────────────────────
  it('hides the Offers rail entry when there are no live offers', () => {
    const { container } = renderOS({ offers: [] });
    const rail = container.querySelector('[data-testid="category-rail"]');
    expect(rail.querySelector('[data-testid="offers-rail-entry"]')).toBeNull();
  });

  // ── (2) Live offers → Offers entry in the rail ──────────────────────────
  it('renders Offers rail entry when there are live non-price_override offers', () => {
    const { container } = renderOS({ offers: [comboOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');
    const offersBtn = rail.querySelector('[data-testid="offers-rail-entry"]');
    expect(offersBtn).toBeTruthy();
    expect(offersBtn.textContent).toContain('Offers');
  });

  // ── (3) Offers entry is FIRST in the rail (above Faves/All) ─────────────
  it('Offers entry is the first button in the rail, above Faves/All', () => {
    const { container } = renderOS({ offers: [comboOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');
    const buttons = Array.from(rail.querySelectorAll('button'));
    const offersIdx = buttons.findIndex((b) => b.dataset.testid === 'offers-rail-entry');
    const favesIdx = buttons.findIndex((b) => b.textContent.includes('Faves'));
    expect(offersIdx).toBeGreaterThanOrEqual(0);
    expect(favesIdx).toBeGreaterThan(offersIdx);
  });

  // ── (4) Offers entry shows a count badge ────────────────────────────────
  it('Offers entry shows a count badge with the number of live offers', () => {
    const { container } = renderOS({ offers: [comboOffer, pctOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');
    const offersBtn = rail.querySelector('[data-testid="offers-rail-entry"]');
    expect(offersBtn).toBeTruthy();
    // 2 live offers → badge shows 2
    expect(offersBtn.textContent).toContain('2');
  });

  // ── (5) Selecting Offers entry → deal cards in work area ────────────────
  it('selecting Offers entry renders deal cards (data-testid="deal-cards") instead of item grid', () => {
    const { container } = renderOS({ offers: [comboOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');
    const offersBtn = rail.querySelector('[data-testid="offers-rail-entry"]');
    fireEvent.click(offersBtn);

    const dealCards = container.querySelector('[data-testid="deal-cards"]');
    expect(dealCards).toBeTruthy();
    expect(dealCards.textContent).toContain('Combo Deal');
  });

  // ── (6) Deal card shows offer label ─────────────────────────────────────
  it('deal card shows offer label', () => {
    const { container } = renderOS({ offers: [comboOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');
    fireEvent.click(rail.querySelector('[data-testid="offers-rail-entry"]'));

    const dealCards = container.querySelector('[data-testid="deal-cards"]');
    expect(dealCards.textContent).toContain('Combo Deal');
  });

  // ── (7) Deal card shows included item chips ──────────────────────────────
  it('combo deal card shows included item names as chips', () => {
    const { container } = renderOS({ offers: [comboOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');
    fireEvent.click(rail.querySelector('[data-testid="offers-rail-entry"]'));

    const dealCards = container.querySelector('[data-testid="deal-cards"]');
    expect(dealCards.textContent).toContain('Espresso');
    expect(dealCards.textContent).toContain('Sandwich');
  });

  // ── (8) Deal card shows price (comboPrice) ───────────────────────────────
  it('combo deal card shows the comboPrice', () => {
    const { container } = renderOS({ offers: [comboOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');
    fireEvent.click(rail.querySelector('[data-testid="offers-rail-entry"]'));

    const dealCards = container.querySelector('[data-testid="deal-cards"]');
    expect(dealCards.textContent).toContain('280');
  });

  // ── (9) Deal card has an + Add button ───────────────────────────────────
  it('combo deal card has an Add button', () => {
    const { container } = renderOS({ offers: [comboOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');
    fireEvent.click(rail.querySelector('[data-testid="offers-rail-entry"]'));

    const dealCards = container.querySelector('[data-testid="deal-cards"]');
    const addBtn = dealCards.querySelector('button[aria-label="Add Combo Deal"]');
    expect(addBtn).toBeTruthy();
  });

  // ── (10) Tapping + Add adds combo items to cart and selects offer ────────
  it('tapping Add on a combo card adds items to cart and shows offer in cart hint', () => {
    const { container } = renderOS({ offers: [comboOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');
    fireEvent.click(rail.querySelector('[data-testid="offers-rail-entry"]'));

    const addBtn = container.querySelector('button[aria-label="Add Combo Deal"]');
    fireEvent.click(addBtn);

    // Items should appear in the cart sidebar
    const sidebar = container.querySelector('[data-testid="cart-sidebar"]');
    expect(sidebar.textContent).toContain('Espresso');
    expect(sidebar.textContent).toContain('Sandwich');
    // Offer selected → cart hint shows offer label
    expect(sidebar.textContent).toContain('Combo Deal');
  });

  // ── (11) combo Add puts items in the cart; the combo auto-applies server-side ──
  //   (combos no longer occupy the manual offer slot → no offerId on the payload)
  it('after tapping Add the combo items are punched without an offerId', async () => {
    const onPunched = vi.fn();
    const { container } = renderOS({ offers: [comboOffer], onPunched });
    const rail = container.querySelector('[data-testid="category-rail"]');
    fireEvent.click(rail.querySelector('[data-testid="offers-rail-entry"]'));

    fireEvent.click(container.querySelector('button[aria-label="Add Combo Deal"]'));

    // Punch the order
    fireEvent.click(screen.getByRole('button', { name: /punch order/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[0][1];
    expect(payload.offerId).toBeUndefined();
    expect(payload.items.find((i) => i.menuItemId === 'm1')).toBeTruthy();
    expect(payload.items.find((i) => i.menuItemId === 'm2')).toBeTruthy();
  });

  // ── (12) Old top horizontal offers strip is GONE ────────────────────────
  it('does NOT render the old horizontal offers strip (data-testid="offers-row") at all', () => {
    const { container } = renderOS({ offers: [comboOffer] });
    expect(container.querySelector('[data-testid="offers-row"]')).toBeNull();
  });

  // ── (13) Selecting a category clears the Offers view ────────────────────
  it('clicking a category in the rail replaces deal cards with the item grid', () => {
    const { container } = renderOS({ offers: [comboOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');

    // Enter offers view
    fireEvent.click(rail.querySelector('[data-testid="offers-rail-entry"]'));
    expect(container.querySelector('[data-testid="deal-cards"]')).toBeTruthy();

    // Click the Coffee category
    const coffeeBtn = Array.from(rail.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Coffee')
    );
    fireEvent.click(coffeeBtn);

    // Deal cards gone, Espresso (Coffee category) visible
    expect(container.querySelector('[data-testid="deal-cards"]')).toBeNull();
    expect(screen.getByText('Espresso')).toBeTruthy();
  });

  // ── (14) Search overrides Offers view ───────────────────────────────────
  it('typing in search while in Offers view shows search results instead of deal cards', () => {
    const { container } = renderOS({ offers: [comboOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');

    // Enter offers view
    fireEvent.click(rail.querySelector('[data-testid="offers-rail-entry"]'));
    expect(container.querySelector('[data-testid="deal-cards"]')).toBeTruthy();

    // Type in search
    const searchInput = screen.getByRole('textbox', { name: /search items/i });
    fireEvent.change(searchInput, { target: { value: 'Sandwich' } });

    // Deal cards replaced by search results
    expect(container.querySelector('[data-testid="deal-cards"]')).toBeNull();
    expect(screen.getByText('Sandwich')).toBeTruthy();
  });

  // ── (15) price_override offers are excluded from deal cards ─────────────
  it('price_override offers do NOT appear as deal cards', () => {
    // Only price_override offer → no deal cards entry
    const { container } = renderOS({ offers: [priceOverrideOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');
    // Offers rail entry should be hidden (no non-price_override active offers)
    expect(rail.querySelector('[data-testid="offers-rail-entry"]')).toBeNull();
  });

  // ── (16) price_override only → combo with price_override excluded from deal cards
  it('when combo + price_override present, only combo appears in deal cards', () => {
    const { container } = renderOS({ offers: [comboOffer, priceOverrideOffer] });
    const rail = container.querySelector('[data-testid="category-rail"]');
    const offersBtn = rail.querySelector('[data-testid="offers-rail-entry"]');
    // Only 1 visible in badge (combo)
    expect(offersBtn.textContent).toContain('1');
    fireEvent.click(offersBtn);
    const dealCards = container.querySelector('[data-testid="deal-cards"]');
    expect(dealCards.textContent).toContain('Combo Deal');
    expect(dealCards.textContent).not.toContain('Happy Hour Espresso');
  });

  // ── Narrow-mobile "Offers" chip — the category bar's equivalent of the rail entry ──

  // ── (12) 0 offers → chip hidden ──────────────────────────────────────────
  it('hides the mobile Offers chip when there are no live offers', () => {
    renderOS({ offers: [] });
    const categoryBar = screen.getByRole('list', { name: /categories/i });
    expect(within(categoryBar).queryByTestId('chip-offers')).toBeNull();
  });

  // ── (13) live offers → chip renders with a count badge ──────────────────
  it('renders the mobile Offers chip with a count badge when there are live offers', () => {
    renderOS({ offers: [comboOffer, pctOffer] });
    const categoryBar = screen.getByRole('list', { name: /categories/i });
    const chip = within(categoryBar).getByTestId('chip-offers');
    expect(chip.textContent).toContain('Offers');
    expect(chip.textContent).toContain('2');
  });

  // ── (14) Tapping the chip renders deal cards, same as the rail entry ────
  it('tapping the mobile Offers chip renders deal cards', () => {
    const { container } = renderOS({ offers: [comboOffer] });
    const categoryBar = screen.getByRole('list', { name: /categories/i });
    fireEvent.click(within(categoryBar).getByTestId('chip-offers'));

    const dealCards = container.querySelector('[data-testid="deal-cards"]');
    expect(dealCards).toBeTruthy();
    expect(dealCards.textContent).toContain('Combo Deal');
  });
});
