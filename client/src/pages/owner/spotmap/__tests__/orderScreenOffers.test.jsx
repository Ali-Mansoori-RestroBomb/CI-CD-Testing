// client/src/pages/owner/spotmap/__tests__/orderScreenOffers.test.jsx
// TDD: Offers prominent row pills + cart hint + payload offerId
//
// Updated for Task 8: the old "Offers" category chip + card view has been
// replaced by a prominent horizontally-scrollable offers-row above the
// category bar. Tests now use the pill interaction from offers-row.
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
// Spot target (dine-in)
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

/** Helper: find the pill button for the given offer label inside offers-row */
function getOfferPill(label) {
  const row = document.querySelector('[data-testid="offers-row"]');
  if (!row) return null;
  return Array.from(row.querySelectorAll('button')).find((b) =>
    b.textContent.includes(label)
  );
}

describe('OrderScreen — Offers', () => {
  beforeEach(() => {
    axios.post.mockClear();
  });

  it('does NOT render an Offers row when offers is empty array', () => {
    renderOS({ offers: [] });
    expect(document.querySelector('[data-testid="offers-row"]')).toBeNull();
  });

  it('renders an offers-row (NOT a category chip) when offers has entries', () => {
    renderOS({ offers: singleOffer });
    // Prominent offers-row should exist
    expect(document.querySelector('[data-testid="offers-row"]')).toBeTruthy();
    // No 'Offers' chip in the category list
    const categoryBar = screen.getByRole('list', { name: /categories/i });
    expect(categoryBar.textContent).not.toMatch(/^Offers$/);
  });

  it('the offers-row shows a pill with the offer label', () => {
    renderOS({ offers: singleOffer });
    const row = document.querySelector('[data-testid="offers-row"]');
    expect(row.textContent).toContain('15% off');
  });

  it('clicking eligible offer pill sets selection and shows cart hint in sidebar', () => {
    renderOS({ offers: singleOffer });
    // Add item first so there is a subtotal
    fireEvent.click(screen.getByText('Espresso'));
    // Click the offer pill
    const pill = getOfferPill('15% off');
    expect(pill).toBeTruthy();
    fireEvent.click(pill);
    // Cart hint should appear
    const sidebar = document.querySelector('[data-testid="cart-sidebar"]');
    expect(sidebar.textContent).toContain('15% off');
  });

  it('after selecting offer, Punch → axios.post payload includes offerId and NOT manualDiscount', async () => {
    const onPunched = vi.fn();
    renderOS({ offers: singleOffer, onPunched });

    // Add item to cart
    fireEvent.click(screen.getByText('Espresso'));

    // Click the offer pill
    const pill = getOfferPill('15% off');
    fireEvent.click(pill);

    // Punch from sidebar
    fireEvent.click(screen.getByRole('button', { name: /punch order/i }));

    await waitFor(() =>
      expect(axios.post).toHaveBeenCalledWith(
        `/restaurants/${RESTAURANT_ID}/orders/manual`,
        expect.objectContaining({ offerId: 'of1' })
      )
    );
    // manualDiscount should NOT be present
    const payload = axios.post.mock.calls[0][1];
    expect(payload.manualDiscount).toBeUndefined();
    await waitFor(() => expect(onPunched).toHaveBeenCalled());
  });

  it('clear (x) button removes offer hint from cart', () => {
    renderOS({ offers: singleOffer });
    // Add item
    fireEvent.click(screen.getByText('Espresso'));
    // Select offer via pill
    const pill = getOfferPill('15% off');
    fireEvent.click(pill);

    // Hint visible
    const sidebar = document.querySelector('[data-testid="cart-sidebar"]');
    expect(sidebar.textContent).toContain('15% off');

    // Click the clear × in the hint
    const clearBtn = sidebar.querySelector('[aria-label="Clear offer"]');
    expect(clearBtn).toBeTruthy();
    fireEvent.click(clearBtn);

    // Hint gone
    expect(sidebar.textContent).not.toContain('15% off');
  });

  it('re-tapping a selected combo pill de-selects WITHOUT re-adding its items', async () => {
    const comboOffer = [
      {
        _id: 'oc', label: 'Combo deal', type: 'combo',
        comboItems: [{ itemId: 'm1', qty: 1, name: 'Espresso' }],
        comboPrice: 100, isActive: true, startAt: pastDate, endAt: futureDate,
      },
    ];
    renderOS({ offers: comboOffer });
    const pill = () => getOfferPill('Combo deal');
    fireEvent.click(pill()); // select → adds Espresso ×1
    fireEvent.click(pill()); // de-select → must NOT add Espresso a second time
    fireEvent.click(screen.getByRole('button', { name: /punch order/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const line = payload.items.find((i) => i.menuItemId === 'm1');
    expect(line.quantity).toBe(1); // would be 2 if de-select re-added the combo items
  });

  it('ineligible (inactive) offer pill is rendered and disabled', () => {
    const expiredOffer = [
      {
        _id: 'of2',
        label: 'Expired deal',
        type: 'fixed',
        value: 50,
        isActive: false,
        startAt: pastDate,
        endAt: futureDate,
      },
    ];
    renderOS({ offers: expiredOffer });
    // offers-row still renders (we show all offers, just inactive ones disabled)
    const row = document.querySelector('[data-testid="offers-row"]');
    expect(row).toBeTruthy();
    expect(row.textContent).toContain('Expired deal');
    // The pill should be disabled
    const pill = getOfferPill('Expired deal');
    expect(pill).toBeTruthy();
    expect(pill.disabled).toBe(true);
  });
});
