// When a customer taps Place order with their name or number missing (or a
// number that is not 10 digits), the cart used to put the message in a red
// banner at the TOP of the page — while they were at the Place order button at
// the bottom — and nothing pointed at the box to fill. Now it scrolls to that
// field, focuses it, outlines it in red and shows the message right under it.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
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

const mandatory = { items: [], segment: 'restro', isOpen: true, opensAt: null, settings: { pwaCustomerCapture: 'mandatory' } };

function renderCart(overrides) {
  const ctx = buildCartCtx(overrides);
  ctxModule.__setCtx(ctx);
  render(<MemoryRouter><CartPage /></MemoryRouter>);
  return ctx;
}
const tapPlace = () => fireEvent.click(screen.getByRole('button', { name: /^place order/i }));

let scrolled;
beforeEach(() => {
  scrolled = [];
  Element.prototype.scrollIntoView = vi.fn(function () { scrolled.push(this); });
});

describe('Place order with details missing', () => {
  it('no name: scrolls to the name box, focuses it, outlines it and says why — and does not order', async () => {
    const ctx = renderCart({ menu: mandatory, customerName: '', customerPhone: '' });
    tapPlace();
    const name = screen.getByLabelText(/^name/i);
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name.className).toMatch(/border-red-500/);
    const msg = await screen.findByText('Enter your name to place the order.');
    expect(name.getAttribute('aria-describedby')).toBe(msg.id);
    await vi.waitFor(() => expect(scrolled).toContain(name));
    expect(document.activeElement).toBe(name);
    expect(ctx.handlePlaceOrder).not.toHaveBeenCalled();
    // the message sits under the field, not in the banner at the top
    expect(ctx.setError).not.toHaveBeenCalledWith('Enter your name to place the order.');
  });

  it('name given, no number: points at the phone box instead', async () => {
    renderCart({ menu: mandatory, customerName: 'Asha', customerPhone: '' });
    tapPlace();
    const phone = screen.getByLabelText(/^phone/i);
    expect(phone).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/^name/i)).not.toHaveAttribute('aria-invalid', 'true');
    expect(await screen.findByText('Enter your mobile number to place the order.')).toBeInTheDocument();
    await vi.waitFor(() => expect(scrolled).toContain(phone));
  });

  it('a short number opens the folded details box and points at it, even when details are optional', async () => {
    renderCart({ customerName: 'Asha', customerPhone: '98200' });
    expect(screen.queryByLabelText(/^phone/i)).toBeNull(); // folded: they already had details
    tapPlace();
    const phone = await screen.findByLabelText(/^phone/i);
    expect(phone).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Enter a valid 10-digit mobile number.')).toBeInTheDocument();
    await vi.waitFor(() => expect(scrolled).toContain(phone));
  });

  it('a bad delivery number points at the delivery phone box', async () => {
    renderCart({ orderType: 'delivery', customerName: 'Asha', deliveryPhone: '123' });
    tapPlace();
    const phone = screen.getByPlaceholderText('Phone *');
    expect(phone).toHaveAttribute('aria-invalid', 'true');
    expect(await screen.findByText('Enter a valid 10-digit delivery mobile number.')).toBeInTheDocument();
    await vi.waitFor(() => expect(scrolled).toContain(phone));
  });

  it('typing in the box clears its red outline and message', async () => {
    renderCart({ menu: mandatory, customerName: '', customerPhone: '' });
    tapPlace();
    const name = screen.getByLabelText(/^name/i);
    fireEvent.change(name, { target: { value: 'A' } });
    expect(name).not.toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('Enter your name to place the order.')).toBeNull();
  });

  it('every tap scrolls again, so a customer who scrolled away is brought back', async () => {
    renderCart({ menu: mandatory, customerName: '', customerPhone: '' });
    tapPlace();
    await vi.waitFor(() => expect(scrolled.length).toBe(1));
    tapPlace();
    await vi.waitFor(() => expect(scrolled.length).toBe(2));
  });

  it('with everything filled in, the order goes through untouched', () => {
    const ctx = renderCart({ menu: mandatory, customerName: 'Asha', customerPhone: '9820012345' });
    tapPlace();
    expect(ctx.handlePlaceOrder).toHaveBeenCalled();
    expect(scrolled).toHaveLength(0);
  });
});
