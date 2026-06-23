// client/src/pages/owner/spotmap/__tests__/orderScreenOffers.test.jsx
// TDD: Offers category chip + offer cards + cart hint + payload offerId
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

describe('OrderScreen — Offers', () => {
  beforeEach(() => {
    axios.post.mockClear();
  });

  it('does NOT render an Offers chip when offers is empty array', () => {
    renderOS({ offers: [] });
    expect(screen.queryByText(/offers/i)).toBeNull();
  });

  it('renders an Offers chip in the category bar when offers has entries', () => {
    renderOS({ offers: singleOffer });
    expect(screen.getByRole('listitem', { name: /offers/i }) ||
      screen.getByText('Offers')).toBeTruthy();
  });

  it('clicking Offers chip shows the offer card with the label', () => {
    renderOS({ offers: singleOffer });
    fireEvent.click(screen.getByText('Offers'));
    expect(screen.getByText('15% off')).toBeTruthy();
  });

  it('clicking eligible offer card sets selection and shows cart hint in sidebar', () => {
    renderOS({ offers: singleOffer });
    // Add item first so there is a subtotal
    fireEvent.click(screen.getByText('Espresso'));
    // Switch to Offers tab
    fireEvent.click(screen.getByText('Offers'));
    // Click the offer card
    const card = screen.getByText('15% off').closest('button');
    expect(card).toBeTruthy();
    fireEvent.click(card);
    // Cart hint should appear — "15% off" is now selected
    const sidebar = document.querySelector('[data-testid="cart-sidebar"]');
    expect(sidebar.textContent).toContain('15% off');
  });

  it('after selecting offer, Punch → axios.post payload includes offerId and NOT manualDiscount', async () => {
    const onPunched = vi.fn();
    renderOS({ offers: singleOffer, onPunched });

    // Add item to cart
    fireEvent.click(screen.getByText('Espresso'));

    // Go to Offers tab, click the offer
    fireEvent.click(screen.getByText('Offers'));
    const card = screen.getByText('15% off').closest('button');
    fireEvent.click(card);

    // Switch back to see item grid (or just punch from sidebar)
    // Punch button should be visible in sidebar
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
    // Select offer
    fireEvent.click(screen.getByText('Offers'));
    fireEvent.click(screen.getByText('15% off').closest('button'));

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

  it('re-tapping a selected combo card de-selects WITHOUT re-adding its items', async () => {
    const comboOffer = [
      {
        _id: 'oc', label: 'Combo deal', type: 'combo',
        comboItems: [{ itemId: 'm1', qty: 1, name: 'Espresso' }],
        comboPrice: 100, isActive: true, startAt: pastDate, endAt: futureDate,
      },
    ];
    renderOS({ offers: comboOffer });
    fireEvent.click(screen.getByText('Offers'));
    const card = () => screen.getByText('Combo deal').closest('button');
    fireEvent.click(card()); // select → adds Espresso ×1
    fireEvent.click(card()); // de-select → must NOT add Espresso a second time
    fireEvent.click(screen.getByRole('button', { name: /punch order/i }));
    await waitFor(() => expect(axios.post).toHaveBeenCalled());
    const payload = axios.post.mock.calls[axios.post.mock.calls.length - 1][1];
    const line = payload.items.find((i) => i.menuItemId === 'm1');
    expect(line.quantity).toBe(1); // would be 2 if de-select re-added the combo items
  });

  it('ineligible offer card is dimmed and shows reason', () => {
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
    fireEvent.click(screen.getByText('Offers'));
    expect(screen.getByText('Expired deal')).toBeTruthy();
    // reason should appear
    expect(screen.getByText(/not active/i)).toBeTruthy();
  });
});
