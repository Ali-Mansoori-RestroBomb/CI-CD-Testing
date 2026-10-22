// 9 Teas #14 (2026-10-23): with flags.pwaOrderConfirm (menu.settings.pwaOrderConfirm)
// "Place order" opens a confirmation sheet — table, items, sizes, total — and the
// order is only sent on "Confirm order". Off = today's one-tap ordering.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import * as ctxModule from '../../../context/CustomerSessionContext.jsx';

vi.mock('axios', () => ({
  default: {
    create: () => ({
      get: vi.fn().mockResolvedValue({ data: {} }),
      post: vi.fn().mockResolvedValue({ data: {} }),
      interceptors: {
        request: { use: vi.fn() },
        response: { use: vi.fn() },
      },
    }),
    interceptors: {
      request: { use: vi.fn() },
      response: { use: vi.fn() },
    },
  },
}));
vi.mock('../../../context/CustomerSessionContext.jsx', () => {
  let _ctx = null;
  return {
    useCustomerSession: () => {
      if (!_ctx) throw new Error('ctx not set');
      return _ctx;
    },
    __setCtx: (c) => { _ctx = c; },
  };
});

vi.mock('../../../api.js', () => ({
  getUpsellCheckoutSuggestions: vi.fn().mockResolvedValue({ data: { suggestions: [] } }),
  trackUpsell: vi.fn().mockResolvedValue({}),
  getComboProgress: vi.fn().mockResolvedValue({ data: { progress: [] } }),
}));
vi.mock('../../../components/menu/ComboProgressBanner.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/UpsellCard.jsx', () => ({
  default: () => null,
  getItemBadge: () => null,
}));
vi.mock('../../../components/cart/ServingArrangement.jsx', () => ({ default: () => null }));


function buildCartCtx(overrides = {}) {
  return {
    cart: [{ menuItemId: 'item1', name: 'Burger', quantity: 1, price: 100 }],
    tableInfo: { restaurantId: 'RID', tableNumber: '5', restaurantName: 'Test Resto' },
    sessionBasePath: '/r/RID/t/TOK',
    customerName: 'Test User',
    setCustomerName: vi.fn(),
    customerPhone: '',
    setCustomerPhone: vi.fn(),
    orderType: 'dine_in',
    deliveryAddress: '',
    deliveryLandmark: '',
    setDeliveryAddress: vi.fn(),
    setDeliveryLandmark: vi.fn(),
    deliveryPhone: '',
    setDeliveryPhone: vi.fn(),
    deliveryPinCode: '',
    setDeliveryPinCode: vi.fn(),
    deliveryCoords: null,
    setDeliveryCoords: vi.fn(),
    deliveryFeeInfo: null,
    minOrderValue: 0,
    deliveryCharge: 0,
    subtotal: 100,
    total: 100,
    canPlaceDelivery: true,
    canPlaceOrder: true,
    placing: false,
    handlePlaceOrder: vi.fn(),
    error: '',
    setError: vi.fn(),
    addToCart: vi.fn(),
    activeOffers: [],
    offerCode: '',
    setOfferCode: vi.fn(),
    offerId: null,
    setOfferId: vi.fn(),
    instructions: {},
    setCartInstruction: vi.fn(),
    customerNote: '',
    setCustomerNote: vi.fn(),
    courseOverrides: {},
    setCourseOverrides: vi.fn(),
    menu: { items: [], segment: 'restro', isOpen: true, opensAt: null },
    isCounter: false,
    takeawayEnabled: false,
    isTakeaway: false,
    setIsTakeaway: vi.fn(),
    upsellConfig: null,
    setLastCheckoutSuggestions: vi.fn(),
    ...overrides,
  };
}


import CartPage from '../CartPage.jsx';

const LINES = [
  { menuItemId: 'rq', name: 'Retro Queen (Margherita)', variantKey: '8in', variantLabel: '8"', quantity: 2, price: 140 },
  { menuItemId: 'ch', name: 'Masala Chai', quantity: 1, price: 30 },
];

function renderCart(overrides = {}) {
  const ctx = buildCartCtx({
    cart: LINES,
    subtotal: 310,
    total: 310,
    tableInfo: { restaurantId: 'RID', tableNumber: 8, isAc: true, restaurantName: '9 Teas' },
    instructions: { ch: 'less sugar' },
    ...overrides,
  });
  ctxModule.__setCtx(ctx);
  render(<MemoryRouter><CartPage /></MemoryRouter>);
  return ctx;
}
const menuWith = (pwaOrderConfirm) => ({ items: [], segment: 'cafe', isOpen: true, opensAt: null, settings: { pwaOrderConfirm } });
const placeButton = () => screen.getByRole('button', { name: /^place order/i });

describe('CartPage — order confirmation sheet', () => {
  it('places straight away at a store without the switch (unchanged)', () => {
    const ctx = renderCart({ menu: menuWith(false) });
    fireEvent.click(placeButton());
    expect(ctx.handlePlaceOrder).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: /confirm your order/i })).toBeNull();
  });

  it('opens the sheet instead of placing when the switch is on', () => {
    const ctx = renderCart({ menu: menuWith(true) });
    fireEvent.click(placeButton());
    expect(ctx.handlePlaceOrder).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: /confirm your order/i })).toBeInTheDocument();
  });

  it('shows the table, every item with its size, quantity, note and price, and the total', () => {
    renderCart({ menu: menuWith(true) });
    fireEvent.click(placeButton());
    const sheet = within(screen.getByRole('dialog', { name: /confirm your order/i }));
    expect(sheet.getByText('Table 8 · AC')).toBeInTheDocument();
    expect(sheet.getByText('Retro Queen (Margherita) (8")')).toBeInTheDocument();
    expect(sheet.getByText('2 × ₹140')).toBeInTheDocument();
    expect(sheet.getByText('₹280')).toBeInTheDocument();
    expect(sheet.getByText('Masala Chai')).toBeInTheDocument();
    expect(sheet.getByText('less sugar')).toBeInTheDocument();
    expect(sheet.getByText('₹310')).toBeInTheDocument();
  });

  it('sends the order exactly once on "Confirm order"', () => {
    const ctx = renderCart({ menu: menuWith(true) });
    fireEvent.click(placeButton());
    const confirm = screen.getByRole('button', { name: /^confirm order/i });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(ctx.handlePlaceOrder).toHaveBeenCalledTimes(1);
  });

  it('"Go back" closes the sheet without placing anything', () => {
    const ctx = renderCart({ menu: menuWith(true) });
    fireEvent.click(placeButton());
    fireEvent.click(screen.getByRole('button', { name: /go back/i }));
    expect(screen.queryByRole('dialog', { name: /confirm your order/i })).toBeNull();
    expect(ctx.handlePlaceOrder).not.toHaveBeenCalled();
  });

  it('names a non-AC table correctly', () => {
    renderCart({ menu: menuWith(true), tableInfo: { restaurantId: 'RID', tableNumber: 3, isAc: false } });
    fireEvent.click(placeButton());
    expect(screen.getByText('Table 3 · Non-AC')).toBeInTheDocument();
  });
});
