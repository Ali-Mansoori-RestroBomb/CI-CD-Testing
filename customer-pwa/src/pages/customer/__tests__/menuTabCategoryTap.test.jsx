// Tapping a category tile must bring that category into view EVERY time, not
// just the first (Dec 2026). After the first tap the menu shows only that
// category, and the old scroll looked for a section that was no longer there.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useState } from 'react';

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

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useNavigate: () => vi.fn() };
});

vi.mock('../../../components/menu/MenuHeader.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/MenuHeaderCompact.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/SmartBar.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/BannerCarousel.jsx', () => ({ default: () => null }));
vi.mock('../../../components/menu/GroupOrderBanner.jsx', () => ({ default: () => null }));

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

const ITEMS = [
  { _id: 'i1', name: 'Burger', price: 70, category: 'Food', isAvailable: true },
  { _id: 'i2', name: 'Cold Coffee', price: 150, category: 'Beverages', isAvailable: true },
  { _id: 'i3', name: 'Brownie', price: 120, category: 'Desserts', isAvailable: true },
];

function baseCtx() {
  return {
    deliveryOnly: false,
    tableInfo: { restaurantId: 'RID', tableNumber: '5', restaurantName: 'Test Resto' },
    menu: { items: ITEMS, segment: 'restro', isOpen: true, opensAt: null, settings: {} },
    error: null, setError: vi.fn(),
    menuSearchQuery: '', setMenuSearchQuery: vi.fn(),
    restaurantName: 'Test Resto', restaurantRating: null, welcomeBackName: null,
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
  };
}

// The real layout keeps activeCategory in state; so does this host.
function Host() {
  const [activeCategory, setActiveCategory] = useState('__All__');
  ctxModule.__setCtx({ ...baseCtx(), activeCategory, setActiveCategory });
  return <MenuTab />;
}

// jsdom lays nothing out: put every category section 500px down the page.
const SECTION_TOP = 500;
const STICKY_FALLBACK = 120; // MenuTab's height when the sticky header measures 0
const EXPECTED_TOP = SECTION_TOP - STICKY_FALLBACK - 8;

describe('MenuTab — tapping a category tile', () => {
  let scrollTo;
  let rectSpy;

  beforeEach(() => {
    scrollTo = vi.fn();
    window.scrollTo = scrollTo;
    rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect() {
      const top = this.id?.startsWith('section-') ? SECTION_TOP : 0;
      return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON() {} };
    });
  });
  afterEach(() => rectSpy.mockRestore());

  const tap = (label) => fireEvent.click(screen.getByRole('button', { name: `Jump to ${label}` }));
  const lastScroll = () => scrollTo.mock.calls.at(-1)?.[0];

  it('scrolls to the first category tapped', async () => {
    render(<MemoryRouter><Host /></MemoryRouter>);
    tap('Beverages');
    await waitFor(() => expect(lastScroll()).toEqual({ top: EXPECTED_TOP, behavior: 'smooth' }));
  });

  it('scrolls again when the customer goes back up and taps another category', async () => {
    render(<MemoryRouter><Host /></MemoryRouter>);
    tap('Beverages');
    await waitFor(() => expect(scrollTo).toHaveBeenCalled());

    scrollTo.mockClear();
    tap('Desserts');
    await waitFor(() => expect(lastScroll()).toEqual({ top: EXPECTED_TOP, behavior: 'smooth' }));
    expect(screen.getByRole('heading', { name: /Desserts/ })).toBeTruthy();
  });

  it('scrolls again when the same category is tapped twice', async () => {
    render(<MemoryRouter><Host /></MemoryRouter>);
    tap('Food');
    await waitFor(() => expect(scrollTo).toHaveBeenCalled());

    scrollTo.mockClear();
    tap('Food');
    await waitFor(() => expect(lastScroll()).toEqual({ top: EXPECTED_TOP, behavior: 'smooth' }));
  });
});
