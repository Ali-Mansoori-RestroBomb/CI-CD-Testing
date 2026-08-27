// MenuTab ↔ MenuItemCard wiring for flags.compactMenuRows.
// Deliberately does NOT mock MenuItemCard — the point is proving the flag actually
// reaches the card and changes its geometry, not that a prop was passed.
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

describe('MenuTab — compact rows', () => {
  it('renders compact rows when the store is opted in', () => {
    const { container } = renderTab(buildCtx({ compactMenuRows: true }));
    const media = container.querySelectorAll('[data-testid="item-media"]');
    expect(media.length).toBeGreaterThan(0);
    expect(media[0].className).toContain('h-24');
    expect(media[0].querySelector('button[aria-label="Add to cart"]')).toBeTruthy();
  });

  it('renders the roomy card when the store is not opted in', () => {
    const { container } = renderTab(buildCtx({ compactMenuRows: false }));
    const media = container.querySelectorAll('[data-testid="item-media"]');
    expect(media.length).toBeGreaterThan(0);
    expect(media[0].className).toContain('h-32');
    expect(media[0].querySelector('button[aria-label="Add to cart"]')).toBeNull();
  });

  it('renders the roomy card when the payload carries no settings at all', () => {
    const { container } = renderTab(buildCtx(undefined));
    const media = container.querySelectorAll('[data-testid="item-media"]');
    expect(media.length).toBeGreaterThan(0);
    expect(media[0].className).toContain('h-32');
  });

  it('drops the 20px gap between rows when compact, since rows carry their own divider', () => {
    const { container: compact } = renderTab(buildCtx({ compactMenuRows: true }));
    expect(compact.querySelector('.space-y-5')).toBeNull();

    const { container: roomy } = renderTab(buildCtx({ compactMenuRows: false }));
    expect(roomy.querySelector('.space-y-5')).toBeTruthy();
  });

  it('shrinks the Curated for you rail too when the store is opted in', () => {
    const suggestions = [{ _id: 'i1', name: 'Burger', price: 70, imageUrl: 'http://x/1.jpg' }];
    const { container } = renderTab(buildCtx({ compactMenuRows: true }, { customerSuggestions: suggestions }));
    const card = container.querySelector('[data-testid="curated-card"]');
    expect(card).toBeTruthy();
    expect(card.className).toContain('w-[140px]');
    expect(container.querySelector('[data-testid="curated-media"]').querySelector('button')).toBeTruthy();
  });

  it('leaves the Curated for you rail full-size when the store is not opted in', () => {
    const suggestions = [{ _id: 'i1', name: 'Burger', price: 70, imageUrl: 'http://x/1.jpg' }];
    const { container } = renderTab(buildCtx({ compactMenuRows: false }, { customerSuggestions: suggestions }));
    const card = container.querySelector('[data-testid="curated-card"]');
    expect(card).toBeTruthy();
    expect(card.className).toContain('w-[180px]');
  });
});
