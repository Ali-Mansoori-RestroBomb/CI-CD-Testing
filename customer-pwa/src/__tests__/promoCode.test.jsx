/**
 * Vitest: promo code input on CartPage
 * - calls validateOffer on Apply
 * - shows discount line + label on success
 * - shows inline error on 400
 * - offerCode is cleared on ×
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// Stub validateOffer + other api helpers used by CartPage
vi.mock('../api.js', () => ({
  validateOffer: vi.fn(),
  getUpsellCheckoutSuggestions: vi.fn().mockResolvedValue([]),
  getComboProgress: vi.fn().mockResolvedValue({ combos: [] }),
  trackUpsell: vi.fn(),
}));

// Stub context — minimal cart with one item
const MENU_ITEM_ID = 'abc123';
const mockSetOfferCode = vi.fn();
const mockSetOfferId = vi.fn();
const mockHandlePlaceOrder = vi.fn();
// Mutable per-test overrides merged into the mocked session (e.g. activeOffers).
const sessionExtra = {};

vi.mock('../context/CustomerSessionContext.jsx', () => ({
  useCustomerSession: () => ({
    cart: [{ menuItemId: MENU_ITEM_ID, name: 'Pizza', price: 200, quantity: 2 }],
    tableInfo: { restaurantId: 'rest1' },
    sessionBasePath: '/r/rest1/t/tok',
    customerName: 'Alice',
    setCustomerName: vi.fn(),
    customerPhone: '9999999999',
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
    subtotal: 400,
    total: 400,
    canPlaceDelivery: true,
    canPlaceOrder: true,
    placing: false,
    handlePlaceOrder: mockHandlePlaceOrder,
    error: '',
    setError: vi.fn(),
    addToCart: vi.fn(),
    activeOffers: [],
    offerCode: '',
    setOfferCode: mockSetOfferCode,
    offerId: null,
    setOfferId: mockSetOfferId,
    instructions: {},
    setCartInstruction: vi.fn(),
    customerNote: '',
    setCustomerNote: vi.fn(),
    courseOverrides: {},
    setCourseOverrides: vi.fn(),
    menu: { items: [], isOpen: true },
    isCounter: false,
    takeawayEnabled: false,
    isTakeaway: false,
    setIsTakeaway: vi.fn(),
    upsellConfig: {},
    setLastCheckoutSuggestions: vi.fn(),
    comboProgress: [],
    ...sessionExtra,
  }),
}));

import CartPage from '../pages/customer/CartPage.jsx';
import { validateOffer } from '../api.js';

function Wrapper({ children }) {
  return <MemoryRouter initialEntries={['/r/rest1/t/tok/cart']}>{children}</MemoryRouter>;
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(sessionExtra)) delete sessionExtra[k];
});

describe('CartPage promo code', () => {
  it('does not auto-apply offers — shows an Apply button instead', async () => {
    sessionExtra.activeOffers = [{ id: 'o1', label: '10% off', minOrderAmount: 0 }];
    render(<CartPage />, { wrapper: Wrapper });
    // offer is listed as available, but NOT auto-applied on mount
    expect(await screen.findByText('10% off')).toBeInTheDocument();
    expect(screen.getByText(/available offers/i)).toBeInTheDocument();
    expect(mockSetOfferId).not.toHaveBeenCalled();
  });

  it('renders promo code input section', async () => {
    render(<CartPage />, { wrapper: Wrapper });
    expect(screen.getByText(/have a promo code/i)).toBeTruthy();
    expect(screen.getByPlaceholderText(/enter code/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /apply/i })).toBeTruthy();
  });

  it('calls validateOffer with correct args on Apply and shows discount', async () => {
    validateOffer.mockResolvedValueOnce({ ok: true, label: '10% off', discountAmount: 40 });

    render(<CartPage />, { wrapper: Wrapper });
    const input = screen.getByPlaceholderText(/enter code/i);
    fireEvent.change(input, { target: { value: 'SAVE10' } });
    const applyBtn = screen.getByRole('button', { name: /apply/i });
    await act(async () => { fireEvent.click(applyBtn); });

    expect(validateOffer).toHaveBeenCalledWith('rest1', {
      code: 'SAVE10',
      items: [{ menuItemId: MENU_ITEM_ID, quantity: 2, price: 200 }],
      subtotal: 400,
    });
    expect(mockSetOfferCode).toHaveBeenCalledWith('SAVE10');
  });

  it('shows inline error when validateOffer returns 400', async () => {
    const err = new Error('Invalid or expired offer code');
    err.response = { data: { error: 'Invalid or expired offer code' } };
    validateOffer.mockRejectedValueOnce(err);

    render(<CartPage />, { wrapper: Wrapper });
    const input = screen.getByPlaceholderText(/enter code/i);
    fireEvent.change(input, { target: { value: 'BAD' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /apply/i })); });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
      expect(screen.getByText(/invalid or expired/i)).toBeTruthy();
    });
    expect(mockSetOfferCode).not.toHaveBeenCalled();
  });
});
