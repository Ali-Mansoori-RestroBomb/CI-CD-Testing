import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, Outlet } from 'react-router-dom';

// Mock the heavy layouts — render children (Outlet) only
vi.mock('../layouts/CustomerSessionLayout.jsx', () => ({
  default: function MockCustomerSessionLayout() {
    return <Outlet />;
  },
}));

vi.mock('../layouts/KioskSessionLayout.jsx', () => ({
  default: function MockKioskSessionLayout() {
    return <Outlet />;
  },
}));

// Mock axios so MenuTab's api module doesn't fail on import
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

// Mock the CustomerSessionContext that MenuTab consumes
vi.mock('../context/CustomerSessionContext.jsx', () => ({
  useCustomerSession: () => ({
    tableInfo: { name: 'T1', tableType: 'counter', zone: null },
    menu: { categories: [], items: [], bestsellerIds: [], segment: 'qsr' },
    restaurant: {
      _id: 'RID',
      name: 'Test',
      segment: 'qsr',
      settings: {},
      flags: {},
    },
    cart: [],
    orders: [],
    addToCart: vi.fn(),
    removeFromCart: vi.fn(),
    updateCartItem: vi.fn(),
    loading: false,
    error: null,
    comboTemplates: [],
    customerSuggestions: [],
    bestsellers: [],
    chefSpecials: [],
    todaysSpecials: [],
    ltoItems: [],
    menuSearchQuery: '',
    setMenuSearchQuery: vi.fn(),
    vegFilter: false,
    setVegFilter: vi.fn(),
    smartBarExpanded: false,
    setSmartBarExpanded: vi.fn(),
    activeCategory: null,
    setActiveCategory: vi.fn(),
    handleVariantSelect: vi.fn(),
    handleAddToCart: vi.fn(),
    handleRemoveFromCart: vi.fn(),
  }),
}));

// Lazy-import SessionRoutesCounter after mocks are set up
let SessionRoutesCounter;
beforeEach(async () => {
  const mod = await import('../SessionRoutes.jsx');
  SessionRoutesCounter = mod.SessionRoutesCounter;
});

describe('SessionRoutesCounter', () => {
  it('renders MenuTab (not QsrStage) at /r/RID/counter/TOK/menu', async () => {
    render(
      <MemoryRouter initialEntries={['/r/RID/counter/TOK/menu']}>
        <Routes>
          <Route path="/r/:restaurantId/counter/:tableToken/*" element={<SessionRoutesCounter />} />
        </Routes>
      </MemoryRouter>
    );

    // SessionRoutesCounter now resolves the store's self-order experience
    // (useKioskConfig) before choosing between the standard menu and the
    // kiosk-style UI, rendering an aria-busy placeholder meanwhile — so the
    // menu arrives a tick later than it used to.
    expect(await screen.findByTestId('menu-tab')).toBeInTheDocument();
    expect(screen.queryByTestId('qsr-stage')).toBeNull();
  });
});
