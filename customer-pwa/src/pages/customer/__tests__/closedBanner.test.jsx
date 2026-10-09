import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// Mock axios so api module doesn't fail on import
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

// Mock all the components that MenuTab renders so we only test the banner
vi.mock('../../../components/menu/MenuHeader.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/MenuHeaderCompact.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/SmartBar.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/BannerCarousel.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/GroupOrderBanner.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/MenuItemCard.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/CategoryIconGrid.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/CuratedSection.jsx', () => ({ default: () => null }));

// Mock IntersectionObserver (not available in happy-dom)
global.IntersectionObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Mock the CustomerSessionContext to inject controlled values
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

function buildMenuCtx(overrides = {}) {
  return {
    deliveryOnly: false,
    tableInfo: { restaurantId: 'RID', tableNumber: '5', restaurantName: 'Test Resto' },
    menu: { items: [], segment: 'restro', isOpen: true, opensAt: null },
    error: null,
    setError: vi.fn(),
    menuSearchQuery: '',
    setMenuSearchQuery: vi.fn(),
    restaurantName: 'Test Resto',
    restaurantRating: null,
    welcomeBackName: null,
    activeCategory: 'All',
    setActiveCategory: vi.fn(),
    vegFilter: 'all',
    setVegFilter: vi.fn(),
    cart: [],
    instructions: {},
    customerSuggestions: [],
    dishSummaryMap: {},
    suggestionIds: new Set(),
    tablePriceZone: null,
    showVariantSelector: false,
    getShowVariantSelectorForItem: null,
    getEffectiveZoneForItem: null,
    selectedVariantByItem: {},
    setReviewModalDish: vi.fn(),
    setSelectedItemDetail: vi.fn(),
    setDetailSheetQty: vi.fn(),
    addToCart: vi.fn(),
    setCartInstruction: vi.fn(),
    handleVariantSelect: vi.fn(),
    getEffectivePrice: (item) => item?.price ?? 0,
    isGroupOrder: false,
    isGroupStarter: false,
    joinCode: null,
    copyJoinLink: vi.fn(),
    handleLeaveGroup: vi.fn(),
    groupMemberCount: 1,
    bestsellers: [],
    aiEnabled: false,
    menuChatMessages: [],
    menuChatLoading: false,
    sendMessage: vi.fn(),
    smartBarNudge: null,
    setSmartBarNudge: vi.fn(),
    smartBarExpanded: false,
    setSmartBarExpanded: vi.fn(),
    menuChatInput: '',
    setMenuChatInput: vi.fn(),
    suggestedItems: [],
    upsellItems: [],
    usualHistory: null,
    usualLoading: false,
    handleOrderUsual: vi.fn(),
    customerName: '',
    isCounter: false,
    comboTemplates: [],
    setComboBuilderTemplate: vi.fn(),
    ...overrides,
  };
}

describe('MenuTab closed banner', () => {
  it('shows closed banner with opensAt time when isOpen=false', () => {
    ctxModule.__setCtx(
      buildMenuCtx({
        menu: { items: [], segment: 'restro', isOpen: false, opensAt: '09:00' },
      })
    );

    render(
      <MemoryRouter>
        <MenuTab />
      </MemoryRouter>
    );

    expect(screen.getByText(/we're closed/i)).toBeInTheDocument();
    expect(screen.getByText(/opens at 09:00/i)).toBeInTheDocument();
  });

  it('shows closed banner without opens-at when opensAt is null', () => {
    ctxModule.__setCtx(
      buildMenuCtx({
        menu: { items: [], segment: 'restro', isOpen: false, opensAt: null },
      })
    );

    render(
      <MemoryRouter>
        <MenuTab />
      </MemoryRouter>
    );

    expect(screen.getByText(/we're closed/i)).toBeInTheDocument();
    expect(screen.queryByText(/opens at/i)).toBeNull();
  });

  it('shows no closed banner when isOpen=true', () => {
    ctxModule.__setCtx(
      buildMenuCtx({
        menu: { items: [], segment: 'restro', isOpen: true, opensAt: null },
      })
    );

    render(
      <MemoryRouter>
        <MenuTab />
      </MemoryRouter>
    );

    expect(screen.queryByText(/we're closed/i)).toBeNull();
  });

  it('shows no closed banner when isOpen is undefined (legacy payload)', () => {
    ctxModule.__setCtx(
      buildMenuCtx({
        menu: { items: [], segment: 'restro' },
      })
    );

    render(
      <MemoryRouter>
        <MenuTab />
      </MemoryRouter>
    );

    expect(screen.queryByText(/we're closed/i)).toBeNull();
  });
});

// CartPage closed-state test — import CartPage and check the place-order button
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

describe('CartPage place-order button when restaurant is closed', () => {
  it('shows disabled place-order button + closed message when isOpen=false', () => {
    ctxModule.__setCtx(
      buildCartCtx({
        canPlaceOrder: true, // even if group-order allows placing, closed wins
        menu: { items: [], segment: 'restro', isOpen: false, opensAt: '09:00' },
      })
    );

    render(
      <MemoryRouter>
        <CartPage />
      </MemoryRouter>
    );

    // The place order button must be present but disabled
    const placeOrderBtn = screen.getByRole('button', { name: /place order/i });
    expect(placeOrderBtn).toBeDisabled();

    // A closed message with opens-at time must also appear
    expect(screen.getByText(/we're closed/i)).toBeInTheDocument();
    expect(screen.getByText(/opens at 09:00/i)).toBeInTheDocument();
  });

  it('shows closed message without opens-at when opensAt is null', () => {
    ctxModule.__setCtx(
      buildCartCtx({
        canPlaceOrder: true,
        menu: { items: [], segment: 'restro', isOpen: false, opensAt: null },
      })
    );

    render(
      <MemoryRouter>
        <CartPage />
      </MemoryRouter>
    );

    expect(screen.getByText(/we're closed/i)).toBeInTheDocument();
    expect(screen.queryByText(/opens at/i)).toBeNull();
  });

  it('enables the place-order button when restaurant is open', () => {
    ctxModule.__setCtx(
      buildCartCtx({
        canPlaceOrder: true,
        menu: { items: [], segment: 'restro', isOpen: true, opensAt: null },
      })
    );

    render(
      <MemoryRouter>
        <CartPage />
      </MemoryRouter>
    );

    const placeOrderBtn = screen.getByRole('button', { name: /place order/i });
    expect(placeOrderBtn).not.toBeDisabled();
    expect(screen.queryByText(/we're closed/i)).toBeNull();
  });

  it('shows group-order restriction message when open but not group starter', () => {
    ctxModule.__setCtx(
      buildCartCtx({
        canPlaceOrder: false,
        menu: { items: [], segment: 'restro', isOpen: true, opensAt: null },
      })
    );

    render(
      <MemoryRouter>
        <CartPage />
      </MemoryRouter>
    );

    expect(screen.queryByRole('button', { name: /place order/i })).toBeNull();
    expect(screen.getByText(/only the person who started the group/i)).toBeInTheDocument();
  });
});

// Instant onboarding: a store goes live before its menu exists. MenuTab is the
// routed menu for dine-in, delivery and counter (SessionRoutes.jsx) — the gate
// once lived only in the unrouted MenuPage.jsx, so diners saw an empty shell.
describe('MenuTab day-zero store (menuPending)', () => {
  it('shows "Menu coming soon" instead of the empty menu', () => {
    ctxModule.__setCtx(buildMenuCtx({
      restaurantName: 'Walk Cafe',
      menu: { items: [], segment: null, isOpen: true, opensAt: null, menuPending: true, restaurantName: 'Walk Cafe' },
    }));
    render(<MemoryRouter><MenuTab /></MemoryRouter>);
    expect(screen.getByText(/menu coming soon/i)).toBeInTheDocument();
    expect(screen.getByText('Walk Cafe')).toBeInTheDocument();
    expect(screen.getByText(/order with staff/i)).toBeInTheDocument();
  });

  it('renders the normal menu once items exist', () => {
    ctxModule.__setCtx(buildMenuCtx({
      menu: { items: [], segment: 'restro', isOpen: true, opensAt: null, menuPending: false },
    }));
    render(<MemoryRouter><MenuTab /></MemoryRouter>);
    expect(screen.queryByText(/menu coming soon/i)).toBeNull();
  });
});
