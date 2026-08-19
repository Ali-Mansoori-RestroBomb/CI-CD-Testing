// MenuTab publishes its category list + scroll-to-section fn so the bottom bar
// (which lives in CustomerSessionLayout, not here) can drive the jump sheet.
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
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
vi.mock('../../../components/menu/CategoryIconGrid.jsx', () => ({ default: () => null }));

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

function buildCtx(settings, extra = {}) {
  return {
    deliveryOnly: false,
    tableInfo: { restaurantId: 'RID', tableNumber: '5', restaurantName: 'Test Resto' },
    menu: { items: [BURGER, FRIES], segment: 'restro', isOpen: true, opensAt: null, settings },
    error: null, setError: vi.fn(),
    menuSearchQuery: '', setMenuSearchQuery: vi.fn(),
    restaurantName: 'Test Resto', restaurantRating: null, welcomeBackName: null,
    activeCategory: '__All__', setActiveCategory: vi.fn(),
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
    ...extra,
  };
}

const renderTab = (ctx) => {
  ctxModule.__setCtx(ctx);
  return render(<MemoryRouter><MenuTab /></MemoryRouter>);
};

describe('MenuTab — category jump registration', () => {
  const DRINK = { _id: 'i3', name: 'Cold Coffee', price: 150, category: 'Beverages', isAvailable: true };

  it('publishes every rendered category with its dish count', () => {
    const registerCategoryJump = vi.fn();
    renderTab(buildCtx({}, { registerCategoryJump, menu: { items: [BURGER, FRIES, DRINK], segment: 'restro', isOpen: true, opensAt: null } }));

    expect(registerCategoryJump).toHaveBeenCalled();
    const payload = registerCategoryJump.mock.calls.at(-1)[0];
    const byKey = Object.fromEntries(payload.categories.map((c) => [c.key, c.count]));
    expect(byKey).toEqual({ Food: 2, Beverages: 1 });
  });

  it('publishes categories in the same order the sections are rendered', () => {
    const registerCategoryJump = vi.fn();
    renderTab(buildCtx({}, { registerCategoryJump, menu: { items: [BURGER, FRIES, DRINK], segment: 'restro', isOpen: true, opensAt: null } }));

    const payload = registerCategoryJump.mock.calls.at(-1)[0];
    // Beverages sorts to 9, Food is unlisted and falls to 50 — same comparator the sections use.
    expect(payload.categories.map((c) => c.key)).toEqual(['Beverages', 'Food']);
  });

  it('publishes a jumpTo that scrolls the matching section into view', async () => {
    const registerCategoryJump = vi.fn();
    renderTab(buildCtx({}, { registerCategoryJump, menu: { items: [BURGER, FRIES, DRINK], segment: 'restro', isOpen: true, opensAt: null } }));

    const payload = registerCategoryJump.mock.calls.at(-1)[0];
    expect(typeof payload.jumpTo).toBe('function');

    const section = document.getElementById('section-Beverages');
    expect(section).toBeTruthy();
    const spy = vi.fn();
    section.scrollIntoView = spy;

    payload.jumpTo('Beverages');
    await new Promise((r) => setTimeout(r, 300));
    expect(spy).toHaveBeenCalled();
  });

  it('respects the veg filter, so it never offers a section that is not on screen', () => {
    const registerCategoryJump = vi.fn();
    const nonVegOnly = [{ ...DRINK, isVeg: false }, { ...BURGER, isVeg: true }];
    renderTab(buildCtx({}, { registerCategoryJump, menu: { items: nonVegOnly, segment: 'restro', isOpen: true, opensAt: null }, vegFilter: 'veg' }));

    const payload = registerCategoryJump.mock.calls.at(-1)[0];
    expect(payload.categories.map((c) => c.key)).toEqual(['Food']);
  });
});
