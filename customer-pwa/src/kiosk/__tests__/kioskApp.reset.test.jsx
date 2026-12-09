/**
 * Vitest: KioskApp — idle timeout performs the REAL privacy wipe.
 *
 * Renders the real KioskApp (mocked config/menu/api, same approach as
 * kioskApp.order.test.jsx), drives it into a mid-flow NON-attract stage with
 * a cart item added and customer name/phone entered, then lets the idle timer
 * elapse (IDLE_RESET_MS, fake timers) and asserts the brief's 3rd clause end
 * to end:
 *  (a) the app returns to the `attract` stage,
 *  (b) the cart is empty (the running cart bar is gone on re-entry) and no
 *      order leaked to the kitchen (placeOrder was never called), and
 *  (c) the customer identity is cleared — the next order carries the NEW
 *      customer's details, never the abandoned customer's.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const kioskConfig = {
  enabled: true,
  // `both` so PaymentScreen shows a chooser and does NOT auto-place the order —
  // this keeps us parked mid-flow (cart full, customer set, nothing ordered)
  // exactly where the idle wipe matters.
  paymentMode: 'both',
  orderTypes: { dineIn: true, takeaway: true },
  askName: true,
  askPhone: true,
  autoResetSeconds: 0,
  restaurant: { name: 'Crunchiz 101' },
};

const bigCrunch = {
  _id: 'item-1',
  name: 'Big Crunch',
  category: 'Crunch',
  price: 99,
  isVeg: true,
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

const IDLE_RESET_MS = 60000;

function renderKioskApp() {
  return render(
    <MemoryRouter initialEntries={['/r/RID/kiosk']}>
      <Routes>
        <Route path="/r/:restaurantId/kiosk" element={<KioskApp />} />
      </Routes>
    </MemoryRouter>
  );
}

function typePhone(digits) {
  for (const d of digits) {
    fireEvent.click(screen.getByTestId(`kiosk-keypad-${d}`));
  }
}

async function addOneItemToCart() {
  fireEvent.click(await screen.findByTestId('order-type-dine-in'));
  fireEvent.click(await screen.findByTestId('kiosk-item-action-item-1')); // quick-add (no variants)
}

describe('KioskApp — idle timeout privacy wipe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('idle on a mid-flow stage returns to attract, empties the cart, and clears the customer', async () => {
    renderKioskApp();

    // Drive attract -> orderType -> menu -> add item -> cart -> details.
    fireEvent.click(await screen.findByTestId('kiosk-attract'));
    await addOneItemToCart();

    fireEvent.click(await screen.findByTestId('kiosk-cart-bar'));
    fireEvent.click(await screen.findByTestId('kiosk-cart-checkout'));

    fireEvent.change(await screen.findByTestId('kiosk-details-name-input'), {
      target: { value: 'Priya' },
    });
    typePhone('9876543210');
    fireEvent.click(screen.getByTestId('kiosk-details-submit'));

    // Parked on the payment chooser (both mode) — cart full, customer set,
    // nothing placed yet. This is the privacy-sensitive mid-flow state.
    expect(await screen.findByTestId('kiosk-payment-screen')).toBeInTheDocument();
    expect(placeOrderMock).not.toHaveBeenCalled();

    // Idle: no activity for the full timeout -> resetToAttract fires.
    act(() => {
      vi.advanceTimersByTime(IDLE_RESET_MS);
    });

    // (a) back on the attract screen
    expect(await screen.findByTestId('kiosk-attract')).toBeInTheDocument();

    // (b) cart emptied + nothing leaked to the kitchen: re-enter the flow and
    // the running cart bar is gone (cart.count === 0).
    fireEvent.click(screen.getByTestId('kiosk-attract'));
    fireEvent.click(await screen.findByTestId('order-type-dine-in'));
    expect(await screen.findByTestId('kiosk-menu-screen')).toBeInTheDocument();
    expect(screen.queryByTestId('kiosk-cart-bar')).toBeNull();
    expect(placeOrderMock).not.toHaveBeenCalled();

    // (c) customer cleared: place a fresh order as a NEW customer and confirm
    // the payload carries only the new identity — the abandoned 'Priya'/phone
    // never persists into the next customer's order.
    placeOrderMock.mockResolvedValue({
      _id: 'order-9',
      orderNumber: 'ORD-0009',
      tokenNumber: 42,
      total: 99,
      status: 'received',
    });

    fireEvent.click(await screen.findByTestId('kiosk-item-action-item-1'));
    fireEvent.click(await screen.findByTestId('kiosk-cart-bar'));
    fireEvent.click(await screen.findByTestId('kiosk-cart-checkout'));

    fireEvent.change(await screen.findByTestId('kiosk-details-name-input'), {
      target: { value: 'Ravi' },
    });
    typePhone('1112223334');
    fireEvent.click(screen.getByTestId('kiosk-details-submit'));

    // both mode -> choose pay-at-counter
    fireEvent.click(await screen.findByTestId('kiosk-payment-counter'));

    await waitFor(() => expect(placeOrderMock).toHaveBeenCalledTimes(1));
    expect(placeOrderMock).toHaveBeenCalledWith(
      expect.objectContaining({ customerName: 'Ravi', customerPhone: '1112223334' })
    );
    const payload = placeOrderMock.mock.calls[0][0];
    expect(payload.customerName).not.toBe('Priya');
    expect(payload.customerPhone).not.toBe('9876543210');
  });
});
