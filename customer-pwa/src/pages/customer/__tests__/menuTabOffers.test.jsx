// MenuTab ↔ OffersStrip wiring (flags.offersOnMenu).
// The strip only earns its place if tapping a combo actually assembles it — the
// whole point is that a customer can take the deal without knowing which three
// dishes it needs.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('axios', () => ({
  default: {
    create: () => ({
      get: vi.fn().mockResolvedValue({ data: {} }),
      post: vi.fn().mockResolvedValue({ data: {} }),
      interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
    }),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  },
}));

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

vi.mock('../../../components/menu/MenuHeader.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/MenuHeaderCompact.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/SmartBar.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/BannerCarousel.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/GroupOrderBanner.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/MenuItemCard.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/CategoryIconGrid.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/CuratedSection.jsx', () => ({ default: () => null }));

global.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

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

import * as ctxModule from '../../../context/CustomerSessionContext.jsx';
import MenuTab from '../MenuTab.jsx';

const BURGER = { _id: 'i1', name: 'Burger', price: 70, category: 'Food', isAvailable: true };
const FRIES = { _id: 'i2', name: 'Fries', price: 90, category: 'Food', isAvailable: true };

const COMBO = {
  id: 'o1', kind: 'combo', label: 'Burger + Fries', price: 200, wasPrice: 250, savings: 50,
  available: true,
  items: [{ menuItemId: 'i1', name: 'Burger', qty: 1 }, { menuItemId: 'i2', name: 'Fries', qty: 2 }],
};
const CODE = {
  id: 'o3', kind: 'code', label: '10% off', offerType: 'percentage', value: 10,
  code: 'TEN', minOrderAmount: 0, available: true, items: [],
};

function buildCtx(overrides = {}) {
  return {
    deliveryOnly: false,
    tableInfo: { restaurantId: 'RID', tableNumber: '5', restaurantName: 'Test Resto' },
    menu: { items: [BURGER, FRIES], segment: 'restro', isOpen: true, opensAt: null },
    error: null, setError: vi.fn(),
    menuSearchQuery: '', setMenuSearchQuery: vi.fn(),
    restaurantName: 'Test Resto', restaurantRating: null, welcomeBackName: null,
    activeCategory: 'All', setActiveCategory: vi.fn(),
    vegFilter: 'all', setVegFilter: vi.fn(),
    cart: [], instructions: {}, customerSuggestions: [], dishSummaryMap: {},
    suggestionIds: new Set(), tablePriceZone: null, showVariantSelector: false,
    getShowVariantSelectorForItem: null, getEffectiveZoneForItem: null,
    selectedVariantByItem: {}, setReviewModalDish: vi.fn(), setSelectedItemDetail: vi.fn(),
    setDetailSheetQty: vi.fn(), addToCart: vi.fn(), setCartInstruction: vi.fn(),
    handleVariantSelect: vi.fn(), getEffectivePrice: (item) => item?.price ?? 0,
    isGroupOrder: false, isGroupStarter: false, joinCode: null, copyJoinLink: vi.fn(),
    handleLeaveGroup: vi.fn(), groupMemberCount: 1, bestsellers: [], aiEnabled: false,
    menuChatMessages: [], menuChatLoading: false, sendMessage: vi.fn(),
    smartBarNudge: null, setSmartBarNudge: vi.fn(), smartBarExpanded: false,
    setSmartBarExpanded: vi.fn(), menuChatInput: '', setMenuChatInput: vi.fn(),
    suggestedItems: [], upsellItems: [], usualHistory: null, usualLoading: false,
    handleOrderUsual: vi.fn(), customerName: '', isCounter: false,
    comboTemplates: [], setComboBuilderTemplate: vi.fn(),
    menuOffers: [], setOfferCode: vi.fn(), setOfferId: vi.fn(),
    sessionBasePath: '/r/RID/t/TOK',
    ...overrides,
  };
}

const renderTab = (ctx) => {
  ctxModule.__setCtx(ctx);
  return render(<MemoryRouter><MenuTab /></MemoryRouter>);
};

describe('MenuTab — offers strip', () => {
  it('renders no strip when the store is not opted in (no menuOffers)', () => {
    renderTab(buildCtx({ menuOffers: undefined }));
    expect(screen.queryByTestId('offers-strip')).toBeNull();
  });

  it('renders the strip when the server sends menu offers', () => {
    renderTab(buildCtx({ menuOffers: [COMBO] }));
    expect(screen.getByTestId('offers-strip')).toBeInTheDocument();
    expect(screen.getByText('Burger + Fries')).toBeInTheDocument();
  });

  it('assembles the whole combo on one tap', () => {
    const addToCart = vi.fn();
    renderTab(buildCtx({ menuOffers: [COMBO], addToCart }));

    fireEvent.click(screen.getByRole('button', { name: /add .*Burger \+ Fries/i }));

    expect(addToCart).toHaveBeenCalledTimes(2);
    // (item, qty, explicitPrice, variantKey, variantLabel, source)
    expect(addToCart.mock.calls[0][0]).toMatchObject({ _id: 'i1' });
    expect(addToCart.mock.calls[0][1]).toBe(1);
    expect(addToCart.mock.calls[1][0]).toMatchObject({ _id: 'i2' });
    expect(addToCart.mock.calls[1][1]).toBe(2);
  });

  it('tags combo additions so upsell reporting can tell them apart', () => {
    const addToCart = vi.fn();
    renderTab(buildCtx({ menuOffers: [COMBO], addToCart }));
    fireEvent.click(screen.getByRole('button', { name: /add .*Burger \+ Fries/i }));
    expect(addToCart.mock.calls[0][5]).toBe('offer_strip');
  });

  it('applies a promo code and sends the customer to the cart to see it', () => {
    const setOfferCode = vi.fn();
    const addToCart = vi.fn();
    renderTab(buildCtx({ menuOffers: [CODE], setOfferCode, addToCart, cart: [{ menuItemId: 'i1', quantity: 1, price: 70 }] }));

    fireEvent.click(screen.getByRole('button', { name: /apply/i }));

    expect(setOfferCode).toHaveBeenCalledWith('TEN');
    expect(addToCart).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/r/RID/t/TOK/cart');
  });

  it('keeps an empty-cart customer on the menu instead of a dead-end cart', () => {
    // The strip is the first thing on the page, so tapping a code before adding
    // anything is the common case. CartPage short-circuits to "Nothing here yet",
    // which reads as the tap having failed. The code is still set — it shows as
    // applied the moment a dish goes in.
    const setOfferCode = vi.fn();
    mockNavigate.mockClear();
    renderTab(buildCtx({ menuOffers: [CODE], setOfferCode, cart: [] }));

    fireEvent.click(screen.getByRole('button', { name: /apply/i }));

    expect(setOfferCode).toHaveBeenCalledWith('TEN');
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
