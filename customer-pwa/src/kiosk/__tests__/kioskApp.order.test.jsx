/**
 * Vitest: KioskApp — order placement in COUNTER payment mode.
 * Drives the full stage machine (attract -> orderType -> menu -> cart ->
 * details -> payment -> token) against mocked config/menu/api and asserts:
 * - the existing public order helper (`placeOrder` from `../../api.js`,
 *   POST /api/v1/orders) is called with the counter-mode payload: items
 *   carrying `variantKey`/`variantLabel` + `selectedModifiers` (add-ons),
 *   `customerName`/`customerPhone`, `orderType: 'counter'`, the resolved
 *   `tableToken`, and `isTakeaway`.
 * - on success the app advances to the token stage showing the returned
 *   token number, unpaid (pay-at-counter).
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

async function driveToCheckout({ strict = false } = {}) {
  renderKioskApp({ strict });

  fireEvent.click(await screen.findByTestId('kiosk-attract'));
  fireEvent.click(await screen.findByTestId('order-type-dine-in'));

  fireEvent.click(await screen.findByTestId('kiosk-item-action-item-1'));
  fireEvent.click(await screen.findByTestId('kiosk-variant-big'));
  fireEvent.click(screen.getByTestId('kiosk-addon-cheese'));
  fireEvent.click(screen.getByTestId('kiosk-item-sheet-add'));

  fireEvent.click(await screen.findByTestId('kiosk-cart-bar'));
  fireEvent.click(await screen.findByTestId('kiosk-cart-checkout'));

  fireEvent.change(await screen.findByTestId('kiosk-details-name-input'), {
    target: { value: 'Priya' },
  });
  for (const d of '9876543210') {
    fireEvent.click(screen.getByTestId(`kiosk-keypad-${d}`));
  }
  fireEvent.click(screen.getByTestId('kiosk-details-submit'));
}

describe('KioskApp — order placement (counter mode)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('places the order via the existing public order helper with the right payload, then shows the token', async () => {
    placeOrderMock.mockResolvedValue({
      _id: 'order-1',
      orderNumber: 'ORD-0007',
      tokenNumber: 12,
      total: 169,
      status: 'received',
    });

    await driveToCheckout();

    await waitFor(() => expect(placeOrderMock).toHaveBeenCalledTimes(1));
    expect(placeOrderMock).toHaveBeenCalledWith(
      expect.objectContaining({
        restaurantId: 'RID',
        orderType: 'counter',
        tableToken: 'COUNTER-TOK',
        isTakeaway: false,
        customerName: 'Priya',
        customerPhone: '9876543210',
        items: [
          expect.objectContaining({
            menuItemId: 'item-1',
            variantKey: 'big',
            variantLabel: 'Big',
            quantity: 1,
            selectedModifiers: [
              expect.objectContaining({ modifierGroupId: 'addons', optionId: 'cheese' }),
            ],
          }),
        ],
      })
    );

    expect(await screen.findByTestId('kiosk-token-screen')).toBeInTheDocument();
    expect(screen.getByTestId('kiosk-token-number')).toHaveTextContent('12');
    expect(screen.getByTestId('kiosk-token-unpaid')).toHaveTextContent('Pay ₹169 at counter');

    // Cart is cleared once the order is placed.
    expect(getOrderStatusMock).not.toHaveBeenCalled();
    expect(getPaymentConfigMock).not.toHaveBeenCalled();
    expect(createPaymentOrderMock).not.toHaveBeenCalled();
  });

  it('places the order exactly once under React StrictMode (paymentFiredRef guards the double effect-mount)', async () => {
    placeOrderMock.mockResolvedValue({
      _id: 'order-2',
      orderNumber: 'ORD-0008',
      tokenNumber: 13,
      total: 169,
      status: 'received',
    });

    // StrictMode double-invokes effects (mount → unmount → mount) in dev, so
    // PaymentScreen's auto-invoke onCounter effect fires twice. Without the
    // once-guard this would place the order twice.
    await driveToCheckout({ strict: true });

    await waitFor(() => expect(placeOrderMock).toHaveBeenCalled());
    // Let any duplicate effect-fire settle before asserting the count.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(placeOrderMock).toHaveBeenCalledTimes(1);

    expect(await screen.findByTestId('kiosk-token-screen')).toBeInTheDocument();
    expect(screen.getByTestId('kiosk-token-number')).toHaveTextContent('13');
  });
});
