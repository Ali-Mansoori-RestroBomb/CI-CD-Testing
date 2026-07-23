// client/src/pages/owner/spotmap/__tests__/orderScreenOffers.test.jsx
// TDD: Offers prominent row pills + cart hint + payload offerId
//
// Task 2 replaced the horizontal amber offers-row strip with:
//   • Offers entry pinned at the top of the left rail (above Faves/All)
//   • A deal-cards work area when that entry is selected
//
// Tests that relied on `[data-testid="offers-row"]` (the old pill strip) have
// been adapted to the new deal-card flow or removed where covered by
// offersRailTop.test.jsx. Core punch-with-offerId + cart-hint-clear coverage
// is kept here as a focused integration test.

import { render, screen, fireEvent, waitFor } from '@testing-library/react';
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

const pastDate = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

const singleOffer = [
  {
    _id: 'of1',
    label: '15% off',
    type: 'percentage',
    value: 15,
    isActive: true,
    startAt: pastDate,
    endAt: futureDate,
  },
];

const comboOfferArr = [
  {
    _id: 'oc',
    label: 'Combo deal',
    type: 'combo',
    comboItems: [{ itemId: 'm1', qty: 1, name: 'Espresso' }],
    comboPrice: 100,
    isActive: true,
    startAt: pastDate,
    endAt: futureDate,
  },
];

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

/** Select an offer via the new deal-card flow:
 *  click the Offers rail entry → click the card's Add/Select button */
function selectOfferViaRail(container, offerLabel) {
  const rail = container.querySelector('[data-testid="category-rail"]');
  const railEntry = rail.querySelector('[data-testid="offers-rail-entry"]');
  if (!railEntry) throw new Error('offers-rail-entry not found — no live offers?');
  fireEvent.click(railEntry);
  const addBtn = container.querySelector(`button[aria-label="Add ${offerLabel}"],button[aria-label="Select ${offerLabel}"]`);
  if (!addBtn) {
    // Fallback: find button inside deal-cards whose label matches
    const dealCards = container.querySelector('[data-testid="deal-cards"]');
    const btn = Array.from(dealCards.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') && b.getAttribute('aria-label').includes(offerLabel)
    );
    if (btn) fireEvent.click(btn);
    return;
  }
  fireEvent.click(addBtn);
}

describe('OrderScreen — Offers', () => {
  beforeEach(() => {
    axios.post.mockClear();
  });

  // ── Old strip is gone ─────────────────────────────────────────────────────
  it('does NOT render an Offers row (old horizontal strip) when offers is empty', () => {
    renderOS({ offers: [] });
    expect(document.querySelector('[data-testid="offers-row"]')).toBeNull();
  });

  it('does NOT render an Offers row (old horizontal strip) when offers has entries', () => {
    renderOS({ offers: singleOffer });
    expect(document.querySelector('[data-testid="offers-row"]')).toBeNull();
  });

  // ── New rail entry + deal card selection ──────────────────────────────────
  it('selecting a percentage offer via the rail deal card shows cart hint in sidebar', () => {
    const { container } = renderOS({ offers: singleOffer });
    selectOfferViaRail(container, '15% off');
    const sidebar = container.querySelector('[data-testid="cart-sidebar"]');
    expect(sidebar.textContent).toContain('15% off');
  });

  it('after selecting offer via deal card, Punch → payload includes offerId', async () => {
    const onPunched = vi.fn();
    const { container } = renderOS({ offers: singleOffer, onPunched });

    // Select via deal card (no items needed for percentage offer selection)
    selectOfferViaRail(container, '15% off');

    // Add an item so there's something to punch
    fireEvent.click(screen.getByText('Espresso'));

    // Punch from sidebar
    fireEvent.click(screen.getByRole('button', { name: /punch order/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());

    const payload = axios.post.mock.calls[0][1];
    expect(payload.offerId).toBe('of1');
    expect(payload.manualDiscount).toBeUndefined();
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
  });

  it('clear × button in cart hint removes the offer selection', () => {
    const { container } = renderOS({ offers: singleOffer });
    selectOfferViaRail(container, '15% off');

    const sidebar = container.querySelector('[data-testid="cart-sidebar"]');
    expect(sidebar.textContent).toContain('15% off');

    const clearBtn = sidebar.querySelector('[aria-label="Clear offer"]');
    expect(clearBtn).toBeTruthy();
    fireEvent.click(clearBtn);

    expect(sidebar.textContent).not.toContain('15% off');
  });

  it('tapping + Add on a combo deal card adds items and auto-applies the combo (no offerId)', async () => {
    const onPunched = vi.fn();
    const { container } = renderOS({ offers: comboOfferArr, onPunched });

    // Go to Offers view and click Add on the combo card
    const rail = container.querySelector('[data-testid="category-rail"]');
    fireEvent.click(rail.querySelector('[data-testid="offers-rail-entry"]'));
    fireEvent.click(container.querySelector('button[aria-label="Add Combo deal"]'));

    // Combo shows as an auto-applied preview line (Espresso ₹120 → combo ₹100 = −₹20)
    const sidebar = container.querySelector('[data-testid="cart-sidebar"]');
    expect(sidebar.textContent).toContain('Combo deal');
    expect(sidebar.textContent).toContain('−₹20');

    // Punch
    fireEvent.click(screen.getByRole('button', { name: /punch order/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());

    const payload = axios.post.mock.calls[0][1];
    // Combos are auto-applied server-side — they no longer occupy the manual offer slot.
    expect(payload.offerId).toBeUndefined();
    expect(payload.items.find((i) => i.menuItemId === 'm1')).toBeTruthy();
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
  });

  it('two combos both auto-apply and stack as separate preview lines', () => {
    const twoCombos = [
      { _id: 'oc1', label: 'Espresso Combo', type: 'combo', comboItems: [{ itemId: 'm1', qty: 1, name: 'Espresso' }], comboPrice: 100, isActive: true, startAt: pastDate, endAt: futureDate },
      { _id: 'oc2', label: 'Sandwich Combo', type: 'combo', comboItems: [{ itemId: 'm2', qty: 1, name: 'Sandwich' }], comboPrice: 150, isActive: true, startAt: pastDate, endAt: futureDate },
    ];
    const { container } = renderOS({ offers: twoCombos });
    const rail = container.querySelector('[data-testid="category-rail"]');
    fireEvent.click(rail.querySelector('[data-testid="offers-rail-entry"]'));
    fireEvent.click(container.querySelector('button[aria-label="Add Espresso Combo"]'));
    fireEvent.click(rail.querySelector('[data-testid="offers-rail-entry"]'));
    fireEvent.click(container.querySelector('button[aria-label="Add Sandwich Combo"]'));

    const sidebar = container.querySelector('[data-testid="cart-sidebar"]');
    // Both combos discounted (Espresso −₹20, Sandwich −₹50); neither selected as manual offer.
    expect(sidebar.textContent).toContain('Espresso Combo');
    expect(sidebar.textContent).toContain('−₹20');
    expect(sidebar.textContent).toContain('Sandwich Combo');
    expect(sidebar.textContent).toContain('−₹50');
    expect(sidebar.querySelector('[aria-label="Clear offer"]')).toBeNull();
  });

  it('no Offers chip in the narrow category bar', () => {
    renderOS({ offers: singleOffer });
    const categoryBar = screen.getByRole('list', { name: /categories/i });
    expect(categoryBar.textContent).not.toMatch(/^Offers$/);
  });
});
