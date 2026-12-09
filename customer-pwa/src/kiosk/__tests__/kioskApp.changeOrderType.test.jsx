/**
 * Back from the menu to fix a wrong Dine-in / Takeaway tap — Benne Podi
 * Ahmedabad, 2026-10-02: customers who tapped the wrong one had no way back.
 * The cart must survive the round trip and the order must go out as the
 * corrected type.
 */
import { StrictMode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const kioskConfig = {
  enabled: true,
  paymentMode: 'counter',
  orderTypes: { dineIn: true, takeaway: true },
  askName: true,
  askPhone: true,
  autoResetSeconds: 15,
  restaurant: { name: 'Crunchiz 101' },
};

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
      options: [{ id: 'cheese', label: 'Extra Cheese', priceAdjust: 20 }],
    },
  ],
};

vi.mock('../useKioskConfig.js', () => ({
  useKioskConfig: vi.fn(() => ({ config: kioskConfig, loading: false, error: null })),
}));

vi.mock('../useKioskMenu.js', () => ({
  useKioskMenu: vi.fn(() => ({
    categories: ['Crunch'],
    itemsByCategory: { Crunch: [bigCrunch] },
    loading: false,
    error: null,
  })),
}));

const placeOrderMock = vi.fn();
const getOrderStatusMock = vi.fn();
const getPaymentConfigMock = vi.fn();
const createPaymentOrderMock = vi.fn();

vi.mock('../../api.js', () => ({
  api: {
    get: vi.fn().mockResolvedValue({ data: { tableToken: 'COUNTER-TOK' } }),
  },
  placeOrder: (...args) => placeOrderMock(...args),
  getOrderStatus: (...args) => getOrderStatusMock(...args),
  getPaymentConfig: (...args) => getPaymentConfigMock(...args),
  createPaymentOrder: (...args) => createPaymentOrderMock(...args),
  getUpsellCheckoutSuggestions: () => Promise.resolve([]),
  trackUpsell: () => {},
  recordMarketingScan: () => Promise.resolve({}),
  attachOrderContact: () => Promise.resolve({}),
}));

import KioskApp from '../KioskApp.jsx';

function renderKioskApp({ strict = false } = {}) {
  const tree = (
    <MemoryRouter initialEntries={['/r/RID/kiosk']}>
      <Routes>
        <Route path="/r/:restaurantId/kiosk" element={<KioskApp />} />
      </Routes>
    </MemoryRouter>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}


async function addBigCrunch() {
  fireEvent.click(await screen.findByTestId('kiosk-item-action-item-1'));
  fireEvent.click(await screen.findByTestId('kiosk-variant-big'));
  fireEvent.click(screen.getByTestId('kiosk-item-sheet-add'));
}

describe('KioskApp — change Dine-in / Takeaway after starting', () => {
  beforeEach(() => vi.clearAllMocks());

  it('menu Back returns to the choice, marks the current one, keeps the cart, and the order goes out as the new type', async () => {
    placeOrderMock.mockResolvedValue({ _id: 'o1', orderNumber: 'ORD-1', tokenNumber: 3, total: 149, status: 'received' });
    renderKioskApp();
    fireEvent.click(await screen.findByTestId('kiosk-attract'));
    fireEvent.click(await screen.findByTestId('order-type-dine-in'));

    // The menu says what was picked, and offers a way back.
    expect((await screen.findByTestId('kiosk-header-order-type')).textContent).toContain('Dine-in');
    await addBigCrunch();
    fireEvent.click(screen.getByTestId('kiosk-header-back'));

    // Back on the choice: Dine-in marked as current.
    expect((await screen.findByTestId('order-type-dine-in')).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('order-type-takeaway'));

    // Cart survived; label now Takeaway.
    expect((await screen.findByTestId('kiosk-header-order-type')).textContent).toContain('Takeaway');
    fireEvent.click(await screen.findByTestId('kiosk-cart-bar'));
    fireEvent.click(await screen.findByTestId('kiosk-cart-checkout'));
    fireEvent.change(await screen.findByTestId('kiosk-details-name-input'), { target: { value: 'Asha' } });
    for (const d of '9876543210') fireEvent.click(screen.getByTestId(`kiosk-keypad-${d}`));
    fireEvent.click(screen.getByTestId('kiosk-details-submit'));

    await waitFor(() => expect(placeOrderMock).toHaveBeenCalledTimes(1));
    expect(placeOrderMock.mock.calls[0][0].isTakeaway).toBe(true);
    expect(placeOrderMock.mock.calls[0][0].items).toHaveLength(1);
  });

  it('Back on the choice screen returns to the menu unchanged', async () => {
    renderKioskApp();
    fireEvent.click(await screen.findByTestId('kiosk-attract'));
    // First visit: nothing picked yet, so no Back.
    await screen.findByTestId('order-type-dine-in');
    expect(screen.queryByTestId('kiosk-header-back')).toBeNull();
    fireEvent.click(screen.getByTestId('order-type-takeaway'));
    fireEvent.click(await screen.findByTestId('kiosk-header-back'));
    await screen.findByTestId('order-type-takeaway');
    fireEvent.click(screen.getByTestId('kiosk-header-back'));
    expect((await screen.findByTestId('kiosk-header-order-type')).textContent).toContain('Takeaway');
  });
});
